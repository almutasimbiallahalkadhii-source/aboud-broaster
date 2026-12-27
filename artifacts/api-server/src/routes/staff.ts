import { Router, type IRouter } from "express";
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { pool } from "@workspace/db";
import {
  extractBearerToken,
  getStaffSession,
  hashToken,
  isAdminAuthorized,
  isAdminOrStaffWithPermission,
  JOB_TITLES,
  RESTAURANT_TIMEZONE,
  ROLE_PERMISSIONS,
  STAFF_ROLES,
  type StaffRole,
} from "../lib/auth";
import { ensureDatabaseSchema } from "../lib/db-bootstrap";

const router: IRouter = Router();
const scrypt = promisify(scryptCallback);

async function passwordHash(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  return `${salt}:${derived.toString("hex")}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  const expected = Buffer.from(hash, "hex");
  return expected.length === derived.length && timingSafeEqual(expected, derived);
}

router.post("/staff/login", async (req, res): Promise<void> => {
  try {
    await ensureDatabaseSchema();
    const username = String(req.body?.username || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    if (!username || !password) {
      res.status(400).json({ error: "أدخل اسم المستخدم وكلمة المرور" });
      return;
    }

    const found = await pool.query(
      "SELECT id, name, username, password_hash, role, COALESCE(job_title, 'موظف') AS job_title FROM restaurant_staff WHERE username = $1 AND active = TRUE",
      [username],
    );

    if (!found.rowCount || !(await verifyPassword(password, found.rows[0].password_hash))) {
      res.status(401).json({ error: "بيانات الدخول غير صحيحة" });
      return;
    }

    const token = randomBytes(32).toString("base64url");
    await pool.query(
      "INSERT INTO staff_sessions (staff_id, token_hash, expires_at) VALUES ($1, $2, NOW() + INTERVAL '12 hours')",
      [found.rows[0].id, hashToken(token)],
    );
    await pool.query(
      "INSERT INTO staff_audit_log (staff_id, action) VALUES ($1, 'login')",
      [found.rows[0].id],
    );

    const { password_hash: _secret, ...safe } = found.rows[0];
    res.json({
      token,
      expiresIn: 43200,
      employee: {
        ...safe,
        permissions: ROLE_PERMISSIONS[safe.role as StaffRole],
      },
    });
  } catch (error) {
    req.log.error({ err: error }, "Staff login failed");
    res.status(500).json({ error: "تعذر تسجيل الدخول" });
  }
});

router.get("/staff/me", async (req, res): Promise<void> => {
  try {
    await ensureDatabaseSchema();
    const current = await getStaffSession(req);
    if (!current) {
      res.status(401).json({ error: "انتهت الجلسة، سجل الدخول مجدداً" });
      return;
    }
    res.json({ employee: current });
  } catch (error) {
    req.log.error({ err: error }, "Staff profile failed");
    res.status(500).json({ error: "تعذر تحميل الحساب" });
  }
});

router.post("/staff/logout", async (req, res): Promise<void> => {
  try {
    await ensureDatabaseSchema();
    const token = extractBearerToken(req);
    if (token) {
      await pool.query("DELETE FROM staff_sessions WHERE token_hash = $1", [hashToken(token)]);
    }
    res.json({ success: true });
  } catch (error) {
    req.log.error({ err: error }, "Staff logout failed");
    res.status(500).json({ error: "تعذر إنهاء الجلسة" });
  }
});

router.get("/admin/staff", async (req, res): Promise<void> => {
  await ensureDatabaseSchema().catch(() => undefined);
  const auth = await isAdminOrStaffWithPermission(req, "staff:read");
  if (!auth.ok) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const rows = await pool.query(
      "SELECT id, name, username, role, job_title, active, created_at FROM restaurant_staff ORDER BY id DESC",
    );
    res.json({ employees: rows.rows, roles: STAFF_ROLES, jobTitles: JOB_TITLES });
  } catch (error) {
    req.log.error({ err: error }, "Staff list failed");
    res.status(500).json({ error: "تعذر تحميل الموظفين" });
  }
});

router.post("/admin/staff", async (req, res): Promise<void> => {
  if (!isAdminAuthorized(req)) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const name = String(req.body?.name || "").trim();
    const username = String(req.body?.username || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    const role = String(req.body?.role || "");
    const jobTitle = String(req.body?.jobTitle || "").trim();

    if (
      name.length < 2 ||
      !/^[a-zA-Z0-9_.-]{3,32}$/.test(username) ||
      password.length < 10 ||
      !(STAFF_ROLES as readonly string[]).includes(role) ||
      !(JOB_TITLES as readonly string[]).includes(jobTitle)
    ) {
      res.status(400).json({
        error: "تحقق من الاسم واسم المستخدم (3-32 حرفاً) وكلمة المرور (10 أحرف على الأقل) والصلاحية والمسمى الوظيفي",
      });
      return;
    }

    const result = await pool.query(
      `INSERT INTO restaurant_staff (name, username, password_hash, role, job_title)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, username, role, job_title, active, created_at`,
      [name, username, await passwordHash(password), role, jobTitle],
    );
    res.status(201).json({ employee: result.rows[0] });
  } catch (error: unknown) {
    if ((error as { code?: string })?.code === "23505") {
      res.status(409).json({ error: "اسم المستخدم مستخدم بالفعل" });
      return;
    }
    req.log.error({ err: error }, "Staff creation failed");
    res.status(500).json({ error: "تعذر إنشاء حساب الموظف" });
  }
});

router.patch("/admin/staff/:id", async (req, res): Promise<void> => {
  if (!isAdminAuthorized(req)) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const id = Number(req.params.id);
    const active = req.body?.active;
    const role = req.body?.role;
    const jobTitle = req.body?.jobTitle;

    if (
      !Number.isInteger(id) ||
      id < 1 ||
      (active === undefined && role === undefined && jobTitle === undefined) ||
      (role !== undefined && !(STAFF_ROLES as readonly string[]).includes(role)) ||
      (jobTitle !== undefined && !(JOB_TITLES as readonly string[]).includes(jobTitle))
    ) {
      res.status(400).json({ error: "بيانات التعديل غير صحيحة" });
      return;
    }

    const result = await pool.query(
      `UPDATE restaurant_staff
       SET active = COALESCE($1, active),
           role = COALESCE($2, role),
           job_title = COALESCE($3, job_title),
           updated_at = NOW()
       WHERE id = $4
       RETURNING id, name, username, role, job_title, active`,
      [typeof active === "boolean" ? active : null, role || null, jobTitle || null, id],
    );

    if (!result.rowCount) {
      res.status(404).json({ error: "الموظف غير موجود" });
      return;
    }

    if (active === false) {
      await pool.query("DELETE FROM staff_sessions WHERE staff_id = $1", [id]);
    }
    res.json({ employee: result.rows[0] });
  } catch (error) {
    req.log.error({ err: error }, "Staff update failed");
    res.status(500).json({ error: "تعذر تعديل الموظف" });
  }
});

router.get("/staff/attendance/today", async (req, res): Promise<void> => {
  try {
    await ensureDatabaseSchema();
    const current = await getStaffSession(req);
    if (!current) {
      res.status(401).json({ error: "سجل الدخول أولاً" });
      return;
    }
    const rows = await pool.query(
      `SELECT id, check_in, check_out, note
       FROM staff_attendance
       WHERE staff_id = $1
         AND (check_in AT TIME ZONE $2)::date = (NOW() AT TIME ZONE $2)::date
       ORDER BY id DESC
       LIMIT 1`,
      [current.id, RESTAURANT_TIMEZONE],
    );
    res.json({ attendance: rows.rows[0] || null });
  } catch (error) {
    req.log.error({ err: error }, "Attendance read failed");
    res.status(500).json({ error: "تعذر تحميل سجل الحضور" });
  }
});

router.post("/staff/attendance/check-in", async (req, res): Promise<void> => {
  try {
    await ensureDatabaseSchema();
    const current = await getStaffSession(req);
    if (!current) {
      res.status(401).json({ error: "سجل الدخول أولاً" });
      return;
    }
    const open = await pool.query(
      "SELECT id FROM staff_attendance WHERE staff_id = $1 AND check_out IS NULL LIMIT 1",
      [current.id],
    );
    if (open.rowCount) {
      res.status(409).json({ error: "لديك حضور مفتوح بالفعل" });
      return;
    }
    const result = await pool.query(
      "INSERT INTO staff_attendance (staff_id, note) VALUES ($1, $2) RETURNING id, check_in, check_out, note",
      [current.id, String(req.body?.note || "").slice(0, 300)],
    );
    await pool.query(
      "INSERT INTO staff_audit_log (staff_id, action) VALUES ($1, 'attendance_check_in')",
      [current.id],
    );
    res.status(201).json({ attendance: result.rows[0] });
  } catch (error) {
    req.log.error({ err: error }, "Attendance check-in failed");
    res.status(500).json({ error: "تعذر تسجيل الحضور" });
  }
});

router.post("/staff/attendance/check-out", async (req, res): Promise<void> => {
  try {
    await ensureDatabaseSchema();
    const current = await getStaffSession(req);
    if (!current) {
      res.status(401).json({ error: "سجل الدخول أولاً" });
      return;
    }
    const result = await pool.query(
      `UPDATE staff_attendance
       SET check_out = NOW()
       WHERE id = (
         SELECT id FROM staff_attendance
         WHERE staff_id = $1 AND check_out IS NULL
         ORDER BY id DESC LIMIT 1
       )
       RETURNING id, check_in, check_out, note`,
      [current.id],
    );
    if (!result.rowCount) {
      res.status(409).json({ error: "لا يوجد حضور مفتوح لإنهائه" });
      return;
    }
    await pool.query(
      "INSERT INTO staff_audit_log (staff_id, action) VALUES ($1, 'attendance_check_out')",
      [current.id],
    );
    res.json({ attendance: result.rows[0] });
  } catch (error) {
    req.log.error({ err: error }, "Attendance check-out failed");
    res.status(500).json({ error: "تعذر تسجيل الانصراف" });
  }
});

router.get("/admin/staff/attendance", async (req, res): Promise<void> => {
  await ensureDatabaseSchema().catch(() => undefined);
  const auth = await isAdminOrStaffWithPermission(req, "staff:read");
  if (!auth.ok) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const rows = await pool.query(
      `SELECT a.id, s.name, s.username, a.check_in, a.check_out, a.note
       FROM staff_attendance a
       JOIN restaurant_staff s ON s.id = a.staff_id
       ORDER BY a.check_in DESC
       LIMIT 200`,
    );
    res.json({ attendance: rows.rows });
  } catch (error) {
    req.log.error({ err: error }, "Attendance report failed");
    res.status(500).json({ error: "تعذر تحميل تقرير الحضور" });
  }
});

export default router;
