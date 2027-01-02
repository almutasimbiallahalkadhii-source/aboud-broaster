import { Router, type IRouter } from "express";
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { pool } from "@workspace/db";
import type { PoolClient } from "pg";
import {
  extractBearerToken,
  getStaffPermissions,
  getStaffSession,
  hashToken,
  isAdminAuthorized,
  isAdminOrStaffWithPermission,
  JOB_TITLES,
  RESTAURANT_TIMEZONE,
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

async function writeAuditLog(
  client: PoolClient,
  staffId: number | null,
  action: string,
  details: Record<string, unknown> = {},
): Promise<void> {
  await client.query(
    `INSERT INTO staff_audit_log (staff_id, action, details)
     VALUES ($1, $2, $3::jsonb)`,
    [staffId, action, JSON.stringify(details)],
  );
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
      `SELECT id, name, username, password_hash, role,
              COALESCE(job_title, 'موظف') AS job_title
       FROM restaurant_staff
       WHERE username = $1 AND active = TRUE`,
      [username],
    );

    if (!found.rowCount || !(await verifyPassword(password, found.rows[0].password_hash))) {
      res.status(401).json({ error: "بيانات الدخول غير صحيحة" });
      return;
    }

    const staffId = Number(found.rows[0].id);
    const role = found.rows[0].role as StaffRole;
    const permissions = await getStaffPermissions(staffId, role);
    const token = randomBytes(32).toString("base64url");
    const client = await pool.connect();

    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO staff_sessions (staff_id, token_hash, expires_at)
         VALUES ($1, $2, NOW() + INTERVAL '12 hours')`,
        [staffId, hashToken(token)],
      );
      await writeAuditLog(client, staffId, "login", { username });
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }

    const { password_hash: _secret, ...safe } = found.rows[0];
    res.json({ token, expiresIn: 43200, employee: { ...safe, permissions } });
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
  const token = extractBearerToken(req);
  if (!token) {
    res.json({ success: true });
    return;
  }

  const client = await pool.connect();
  try {
    await ensureDatabaseSchema();
    await client.query("BEGIN");
    const deleted = await client.query(
      "DELETE FROM staff_sessions WHERE token_hash = $1 RETURNING staff_id",
      [hashToken(token)],
    );
    if (deleted.rowCount) {
      await writeAuditLog(client, Number(deleted.rows[0].staff_id), "logout", {});
    }
    await client.query("COMMIT");
    res.json({ success: true });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    req.log.error({ err: error }, "Staff logout failed");
    res.status(500).json({ error: "تعذر إنهاء الجلسة" });
  } finally {
    client.release();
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

  const client = await pool.connect();
  try {
    await ensureDatabaseSchema();
    await client.query("BEGIN");
    const result = await client.query(
      `INSERT INTO restaurant_staff (name, username, password_hash, role, job_title)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, username, role, job_title, active, created_at`,
      [name, username, await passwordHash(password), role, jobTitle],
    );
    const employee = result.rows[0];
    await writeAuditLog(client, Number(employee.id), "staff_created", {
      name, username, role, jobTitle,
    });
    await client.query("COMMIT");
    res.status(201).json({ employee });
  } catch (error: unknown) {
    await client.query("ROLLBACK").catch(() => undefined);
    if ((error as { code?: string })?.code === "23505") {
      res.status(409).json({ error: "اسم المستخدم مستخدم بالفعل" });
      return;
    }
    req.log.error({ err: error }, "Staff creation failed");
    res.status(500).json({ error: "تعذر إنشاء حساب الموظف" });
  } finally {
    client.release();
  }
});

router.patch("/admin/staff/:id", async (req, res): Promise<void> => {
  if (!isAdminAuthorized(req)) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  const id = Number(req.params.id);
  const active = req.body?.active;
  const role = req.body?.role;
  const jobTitle = req.body?.jobTitle;
  if (
    !Number.isInteger(id) || id < 1 ||
    (active === undefined && role === undefined && jobTitle === undefined) ||
    (active !== undefined && typeof active !== "boolean") ||
    (role !== undefined && !(STAFF_ROLES as readonly string[]).includes(role)) ||
    (jobTitle !== undefined && !(JOB_TITLES as readonly string[]).includes(jobTitle))
  ) {
    res.status(400).json({ error: "بيانات التعديل غير صحيحة" });
    return;
  }

  const client = await pool.connect();
  try {
    await ensureDatabaseSchema();
    await client.query("BEGIN");
    const beforeResult = await client.query(
      `SELECT id, name, username, role, job_title, active
       FROM restaurant_staff WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (!beforeResult.rowCount) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "الموظف غير موجود" });
      return;
    }
    const before = beforeResult.rows[0];
    const updated = await client.query(
      `UPDATE restaurant_staff
       SET active = COALESCE($1, active),
           role = COALESCE($2, role),
           job_title = COALESCE($3, job_title),
           updated_at = NOW()
       WHERE id = $4
       RETURNING id, name, username, role, job_title, active`,
      [active === undefined ? null : active, role ?? null, jobTitle ?? null, id],
    );
    const employee = updated.rows[0];
    const accessChanged = before.active !== employee.active || before.role !== employee.role;
    if (accessChanged) {
      await client.query("DELETE FROM staff_sessions WHERE staff_id = $1", [id]);
    }
    await writeAuditLog(client, id, "staff_updated", {
      before: { role: before.role, jobTitle: before.job_title, active: before.active },
      after: { role: employee.role, jobTitle: employee.job_title, active: employee.active },
      sessionsRevoked: accessChanged,
    });
    await client.query("COMMIT");
    res.json({ employee });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    req.log.error({ err: error }, "Staff update failed");
    res.status(500).json({ error: "تعذر تعديل الموظف" });
  } finally {
    client.release();
  }
});

// ========================================
// إدارة الأدوار والصلاحيات
// ========================================

// عرض الأدوار والصلاحيات
router.get("/admin/staff/roles", async (req, res): Promise<void> => {
  if (!isAdminAuthorized(req)) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }

  try {
    await ensureDatabaseSchema();
const [roles, permissions] = await Promise.all([
  pool.query(`
    SELECT r.*,
      COUNT(DISTINCT rp.permission_id)::int AS permission_count,
      ARRAY_REMOVE(ARRAY_AGG(DISTINCT rp.permission_id), NULL) AS permission_ids
    FROM staff_roles r
    LEFT JOIN staff_role_permissions rp ON rp.role_id = r.id
    GROUP BY r.id
    ORDER BY r.id
  `),
      pool.query(`
        SELECT id, code, name, module, description
        FROM staff_permissions
        ORDER BY module, code
      `),
    ]);

    res.json({
      roles: roles.rows,
      permissions: permissions.rows,
    });
  } catch (error) {
    req.log.error({ err: error }, "Roles list failed");
    res.status(500).json({ error: "تعذر تحميل الأدوار والصلاحيات" });
  }
});

// إنشاء دور جديد
router.post("/admin/staff/roles", async (req, res): Promise<void> => {
  if (!isAdminAuthorized(req)) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  const code = String(req.body?.code || "").trim().toLowerCase();
  const name = String(req.body?.name || "").trim();
  const department = String(req.body?.department || "general").trim();
  const description = String(req.body?.description || "").trim();
  if (
    !/^[a-z][a-z0-9_-]{2,39}$/.test(code) || name.length < 2 || name.length > 100 ||
    department.length > 60 || description.length > 500
  ) {
    res.status(400).json({ error: "بيانات الدور غير صحيحة" });
    return;
  }

  const client = await pool.connect();
  try {
    await ensureDatabaseSchema();
    await client.query("BEGIN");
    const result = await client.query(
      `INSERT INTO staff_roles (code, name, department, description)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [code, name, department, description],
    );
    const role = result.rows[0];
    await writeAuditLog(client, null, "staff_role_created", {
      roleId: role.id, code, name, department, description,
    });
    await client.query("COMMIT");
    res.status(201).json({ role });
  } catch (error: unknown) {
    await client.query("ROLLBACK").catch(() => undefined);
    if ((error as { code?: string })?.code === "23505") {
      res.status(409).json({ error: "رمز الدور مستخدم بالفعل" });
      return;
    }
    req.log.error({ err: error }, "Role creation failed");
    res.status(500).json({ error: "تعذر إنشاء الدور" });
  } finally {
    client.release();
  }
});

router.patch("/admin/staff/roles/:id", async (req, res): Promise<void> => {
  if (!isAdminAuthorized(req)) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  const id = Number(req.params.id);
  const { name, department, description, active } = req.body || {};
  if (
    !Number.isInteger(id) || id < 1 ||
    (name === undefined && department === undefined && description === undefined && active === undefined) ||
    (name !== undefined && (typeof name !== "string" || name.trim().length < 2 || name.length > 100)) ||
    (department !== undefined && (typeof department !== "string" || department.length > 60)) ||
    (description !== undefined && (typeof description !== "string" || description.length > 500)) ||
    (active !== undefined && typeof active !== "boolean")
  ) {
    res.status(400).json({ error: "بيانات التعديل غير صحيحة" });
    return;
  }

  const client = await pool.connect();
  try {
    await ensureDatabaseSchema();
    await client.query("BEGIN");
    const beforeResult = await client.query(
      "SELECT * FROM staff_roles WHERE id = $1 FOR UPDATE", [id],
    );
    if (!beforeResult.rowCount) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "الدور غير موجود" });
      return;
    }
    const before = beforeResult.rows[0];
    const result = await client.query(
      `UPDATE staff_roles
       SET name = COALESCE($1, name), department = COALESCE($2, department),
           description = COALESCE($3, description), active = COALESCE($4, active),
           updated_at = NOW()
       WHERE id = $5 RETURNING *`,
      [name === undefined ? null : name.trim(), department === undefined ? null : department.trim(),
       description === undefined ? null : description.trim(), active === undefined ? null : active, id],
    );
    if (before.active !== result.rows[0].active) {
      await client.query(
        `DELETE FROM staff_sessions
         WHERE staff_id IN (SELECT staff_id FROM staff_role_assignments WHERE role_id = $1)`,
        [id],
      );
    }
    await writeAuditLog(client, null, "staff_role_updated", {
      roleId: id,
      before: { name: before.name, department: before.department, description: before.description, active: before.active },
      after: { name: result.rows[0].name, department: result.rows[0].department,
        description: result.rows[0].description, active: result.rows[0].active },
    });
    await client.query("COMMIT");
    res.json({ role: result.rows[0] });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    req.log.error({ err: error }, "Role update failed");
    res.status(500).json({ error: "تعذر تعديل الدور" });
  } finally {
    client.release();
  }
});

// تحديد صلاحيات الدور
router.put("/admin/staff/roles/:id/permissions", async (req, res): Promise<void> => {
  if (!isAdminAuthorized(req)) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  const roleId = Number(req.params.id);
  const permissionIds = req.body?.permissionIds;
  if (
    !Number.isInteger(roleId) || roleId < 1 || !Array.isArray(permissionIds) ||
    permissionIds.some((id: unknown) => !Number.isInteger(id) || Number(id) < 1)
  ) {
    res.status(400).json({ error: "قائمة الصلاحيات غير صحيحة" });
    return;
  }
  const uniqueIds = [...new Set(permissionIds as number[])];
  const client = await pool.connect();
  try {
    await ensureDatabaseSchema();
    await client.query("BEGIN");
    const role = await client.query(
      "SELECT id FROM staff_roles WHERE id = $1 AND active = TRUE FOR UPDATE", [roleId],
    );
    if (!role.rowCount) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "الدور غير موجود أو موقوف" });
      return;
    }
    const valid = await client.query(
      "SELECT id FROM staff_permissions WHERE id = ANY($1::bigint[])", [uniqueIds],
    );
    if (valid.rowCount !== uniqueIds.length) {
      await client.query("ROLLBACK");
      res.status(400).json({ error: "توجد صلاحيات غير معروفة" });
      return;
    }
    const old = await client.query(
      "SELECT permission_id FROM staff_role_permissions WHERE role_id = $1 ORDER BY permission_id", [roleId],
    );
    const oldIds = old.rows.map((row) => Number(row.permission_id));
    await client.query("DELETE FROM staff_role_permissions WHERE role_id = $1", [roleId]);
    for (const permissionId of uniqueIds) {
      await client.query(
        "INSERT INTO staff_role_permissions (role_id, permission_id) VALUES ($1, $2)",
        [roleId, permissionId],
      );
    }
    await client.query(
      `DELETE FROM staff_sessions
       WHERE staff_id IN (SELECT staff_id FROM staff_role_assignments WHERE role_id = $1)`,
      [roleId],
    );
    await writeAuditLog(client, null, "staff_role_permissions_updated", {
      roleId, beforePermissionIds: oldIds, afterPermissionIds: uniqueIds,
    });
    await client.query("COMMIT");
    res.json({ success: true, permissionIds: uniqueIds });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    req.log.error({ err: error }, "Role permissions update failed");
    res.status(500).json({ error: "تعذر تحديث صلاحيات الدور" });
  } finally {
    client.release();
  }
});

router.put("/admin/staff/:id/role", async (req, res): Promise<void> => {
  if (!isAdminAuthorized(req)) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  const staffId = Number(req.params.id);
  const roleId = Number(req.body?.roleId);
  if (!Number.isInteger(staffId) || staffId < 1 || !Number.isInteger(roleId) || roleId < 1) {
    res.status(400).json({ error: "بيانات التعيين غير صحيحة" });
    return;
  }
  const client = await pool.connect();
  try {
    await ensureDatabaseSchema();
    await client.query("BEGIN");
    const staff = await client.query(
      "SELECT id FROM restaurant_staff WHERE id = $1 AND active = TRUE FOR UPDATE", [staffId],
    );
    const targetRole = await client.query(
      "SELECT id, code FROM staff_roles WHERE id = $1 AND active = TRUE", [roleId],
    );
    if (!staff.rowCount || !targetRole.rowCount) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "الموظف أو الدور غير موجود أو غير نشط" });
      return;
    }
    const previous = await client.query(
      `SELECT a.role_id, r.code FROM staff_role_assignments a
       JOIN staff_roles r ON r.id = a.role_id WHERE a.staff_id = $1`, [staffId],
    );
    const result = await client.query(
      `INSERT INTO staff_role_assignments (staff_id, role_id)
       VALUES ($1, $2)
       ON CONFLICT (staff_id) DO UPDATE
       SET role_id = EXCLUDED.role_id, updated_at = NOW()
       RETURNING *`, [staffId, roleId],
    );
    await client.query("DELETE FROM staff_sessions WHERE staff_id = $1", [staffId]);
    await writeAuditLog(client, staffId, "role_assigned", {
      previousRoleId: previous.rows[0]?.role_id ?? null,
      previousRoleCode: previous.rows[0]?.code ?? null,
      newRoleId: roleId,
      newRoleCode: targetRole.rows[0].code,
    });
    await client.query("COMMIT");
    res.json({ assignment: result.rows[0] });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    req.log.error({ err: error }, "Staff role assignment failed");
    res.status(500).json({ error: "تعذر تعيين الدور" });
  } finally {
    client.release();
  }
});

// منح أو منع صلاحية لموظف
router.post("/admin/staff/:id/overrides", async (req, res): Promise<void> => {
  if (!isAdminAuthorized(req)) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  const staffId = Number(req.params.id);
  const permissionId = Number(req.body?.permissionId);
  const effect = req.body?.effect;
  const reason = String(req.body?.reason || "").trim();
  const expiresAt = req.body?.expiresAt || null;
  if (
    !Number.isInteger(staffId) || staffId < 1 ||
    !Number.isInteger(permissionId) || permissionId < 1 ||
    !["grant", "deny"].includes(effect) || !reason || reason.length > 500 ||
    (expiresAt !== null && (typeof expiresAt !== "string" ||
      !Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now()))
  ) {
    res.status(400).json({ error: "بيانات الاستثناء غير صحيحة" });
    return;
  }

  const client = await pool.connect();
  try {
    await ensureDatabaseSchema();
    await client.query("BEGIN");
    const staff = await client.query(
      "SELECT id FROM restaurant_staff WHERE id = $1 AND active = TRUE FOR UPDATE", [staffId],
    );
    const permission = await client.query(
      "SELECT id, code FROM staff_permissions WHERE id = $1", [permissionId],
    );
    if (!staff.rowCount || !permission.rowCount) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "الموظف أو الصلاحية غير موجود" });
      return;
    }

    // استبدال أي تخصيص سابق لا يزال سارياً مع الاحتفاظ بسجله التاريخي.
    const replaced = await client.query(
      `UPDATE staff_permission_overrides
       SET revoked_at = NOW(), revoked_reason = $3
       WHERE staff_id = $1 AND permission_id = $2
         AND revoked_at IS NULL
         AND (expires_at IS NULL OR expires_at > NOW())
       RETURNING id, effect, reason`,
      [staffId, permissionId, "استُبدل بتخصيص أحدث"],
    );
    const createdResult = await client.query(
      `INSERT INTO staff_permission_overrides
         (staff_id, permission_id, effect, reason, expires_at)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [staffId, permissionId, effect, reason, expiresAt],
    );
    const created = createdResult.rows[0];
    await writeAuditLog(client, staffId, "permission_override_created", {
      overrideId: created.id, permissionId, permissionCode: permission.rows[0].code,
      effect, reason, expiresAt: created.expires_at,
      replacedOverrides: replaced.rows,
    });
    await client.query("DELETE FROM staff_sessions WHERE staff_id = $1", [staffId]);
    await client.query("COMMIT");
    res.status(201).json({ override: created });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    req.log.error({ err: error }, "Permission override failed");
    res.status(500).json({ error: "تعذر تعديل صلاحية الموظف" });
  } finally {
    client.release();
  }
});

// عرض سجل تخصيصات صلاحيات الموظف
router.get("/admin/staff/:id/overrides", async (req, res): Promise<void> => {
  if (!isAdminAuthorized(req)) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }

  try {
    await ensureDatabaseSchema();

    const staffId = Number(req.params.id);

    if (!Number.isInteger(staffId) || staffId < 1) {
      res.status(400).json({ error: "رقم الموظف غير صحيح" });
      return;
    }

    const result = await pool.query(
      `SELECT
         o.id,
         o.staff_id,
         o.permission_id,
         p.code AS permission_code,
         o.effect,
         o.reason,
         o.expires_at,
         o.created_at,
         o.revoked_at,
         o.revoked_reason
       FROM staff_permission_overrides o
       JOIN staff_permissions p ON p.id = o.permission_id
       WHERE o.staff_id = $1
       ORDER BY o.created_at DESC, o.id DESC`,
      [staffId],
    );

    res.json({ overrides: result.rows });
  } catch (error) {
    req.log.error({ err: error }, "Permission overrides history failed");
    res.status(500).json({ error: "تعذر تحميل سجل الصلاحيات" });
  }
});


// إلغاء تخصيص صلاحية مع الاحتفاظ بالسجل
router.delete(
  "/admin/staff/:id/overrides/:overrideId",
  async (req, res): Promise<void> => {
    if (!isAdminAuthorized(req)) {
      res.status(401).json({ error: "غير مصرح بالدخول" });
      return;
    }
    const staffId = Number(req.params.id);
    const overrideId = Number(req.params.overrideId);
    const reason = String(req.body?.reason || "").trim();
    if (!Number.isInteger(staffId) || staffId < 1 || !Number.isInteger(overrideId) ||
        overrideId < 1 || !reason || reason.length > 500) {
      res.status(400).json({ error: "رقم الموظف أو التخصيص أو سبب الإلغاء غير صحيح" });
      return;
    }

    const client = await pool.connect();
    try {
      await ensureDatabaseSchema();
      await client.query("BEGIN");
      const result = await client.query(
        `UPDATE staff_permission_overrides
         SET revoked_at = NOW(), revoked_reason = $3
         WHERE id = $1 AND staff_id = $2 AND revoked_at IS NULL
         RETURNING id, staff_id, permission_id, effect, reason,
                   expires_at, created_at, revoked_at, revoked_reason`,
        [overrideId, staffId, reason],
      );
      if (!result.rowCount) {
        await client.query("ROLLBACK");
        res.status(404).json({ error: "التخصيص غير موجود أو سبق إلغاؤه" });
        return;
      }
      const revoked = result.rows[0];
      await writeAuditLog(client, staffId, "permission_override_revoked", {
        overrideId, permissionId: revoked.permission_id, effect: revoked.effect,
        originalReason: revoked.reason, revokedReason: reason, revokedAt: revoked.revoked_at,
      });
      await client.query("DELETE FROM staff_sessions WHERE staff_id = $1", [staffId]);
      await client.query("COMMIT");
      res.json({
        success: true,
        message: "تم إلغاء التخصيص مع الاحتفاظ بسجله",
        override: revoked,
      });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      req.log.error({ err: error }, "Permission override revocation failed");
      res.status(500).json({ error: "تعذر إلغاء التخصيص" });
    } finally {
      client.release();
    }
  },
);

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
