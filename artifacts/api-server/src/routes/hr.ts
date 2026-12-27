import { Router, type IRouter } from "express";
import { pool } from "@workspace/db";
import {
  getRestaurantToday,
  isAdminAuthorized,
  isAdminOrStaffWithPermission,
  isValidMonthString,
  RESTAURANT_TIMEZONE,
} from "../lib/auth";
import { ensureDatabaseSchema } from "../lib/db-bootstrap";

const router: IRouter = Router();

// Dashboard combines operational and HR indicators without exposing customer details.
router.get("/admin/dashboard", async (req, res) => {
  await ensureDatabaseSchema().catch(() => undefined);
  const auth = await isAdminOrStaffWithPermission(req, "hr:read");
  if (!auth.ok) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const today = getRestaurantToday();
    const currentMonth = `${today.slice(0, 7)}-01`;
    const [orders, staff, attendance, payroll, finance] = await Promise.all([
      pool.query(
        `SELECT COUNT(*) FILTER (WHERE status IN ('received','preparing','ready'))::int AS active,
                COUNT(*) FILTER (WHERE status = 'delivered' AND (created_at AT TIME ZONE $1)::date = $2::date)::int AS delivered_today,
                COALESCE(SUM(total) FILTER (WHERE status = 'delivered' AND (created_at AT TIME ZONE $1)::date = $2::date), 0)::int AS sales_today
         FROM orders`,
        [RESTAURANT_TIMEZONE, today],
      ),
      pool.query(
        "SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE active)::int AS active FROM restaurant_staff",
      ),
      pool.query(
        "SELECT COUNT(DISTINCT staff_id)::int AS present FROM staff_attendance WHERE (check_in AT TIME ZONE $1)::date = $2::date",
        [RESTAURANT_TIMEZONE, today],
      ),
      pool.query(
        `SELECT COALESCE(SUM(base_salary + bonuses - deductions - advances) FILTER (WHERE status = 'unpaid'), 0)::int AS unpaid
         FROM staff_payroll WHERE pay_month = $1::date`,
        [currentMonth],
      ),
      pool.query(
        "SELECT COALESCE(SUM(amount), 0)::int AS expenses FROM restaurant_expenses WHERE expense_date = $1::date",
        [today],
      ),
    ]);
    res.json({
      date: today,
      orders: orders.rows[0],
      staff: { ...staff.rows[0], present: Number(attendance.rows[0]?.present || 0) },
      payroll: payroll.rows[0],
      expensesToday: Number(finance.rows[0]?.expenses || 0),
    });
  } catch (error) {
    req.log.error({ err: error }, "HR dashboard failed");
    res.status(500).json({ error: "تعذر تحميل لوحة المؤشرات" });
  }
});

router.get("/admin/hr/settings", async (req, res) => {
  await ensureDatabaseSchema().catch(() => undefined);
  const auth = await isAdminOrStaffWithPermission(req, "hr:read");
  if (!auth.ok) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const r = await pool.query(
      'SELECT shift_start::text AS "shiftStart", grace_minutes AS "graceMinutes", work_days_per_month AS "workDaysPerMonth" FROM hr_settings WHERE id = 1',
    );
    res.json(r.rows[0]);
  } catch (error) {
    req.log.error({ err: error }, "HR settings read failed");
    res.status(500).json({ error: "تعذر تحميل إعدادات الدوام" });
  }
});

router.put("/admin/hr/settings", async (req, res) => {
  if (!isAdminAuthorized(req)) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  const shiftStart = String(req.body?.shiftStart || "");
  const grace = Number(req.body?.graceMinutes);
  const days = Number(req.body?.workDaysPerMonth);
  if (
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(shiftStart) ||
    !Number.isInteger(grace) ||
    grace < 0 ||
    grace > 180 ||
    !Number.isInteger(days) ||
    days < 1 ||
    days > 31
  ) {
    res.status(400).json({ error: "تحقق من وقت الدوام وفترة السماح وأيام العمل الشهرية" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    await pool.query(
      "UPDATE hr_settings SET shift_start = $1::time, grace_minutes = $2, work_days_per_month = $3, updated_at = NOW() WHERE id = 1",
      [shiftStart, grace, days],
    );
    res.json({ success: true });
  } catch (error) {
    req.log.error({ err: error }, "HR settings update failed");
    res.status(500).json({ error: "تعذر حفظ إعدادات الدوام" });
  }
});

router.get("/admin/hr/attendance-summary", async (req, res) => {
  await ensureDatabaseSchema().catch(() => undefined);
  const auth = await isAdminOrStaffWithPermission(req, "hr:read");
  if (!auth.ok) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  const month = req.query.month;
  if (!isValidMonthString(month)) {
    res.status(400).json({ error: "حدد الشهر بصيغة YYYY-MM" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const [settings, rows] = await Promise.all([
      pool.query(
        'SELECT shift_start::text AS "shiftStart", grace_minutes AS "graceMinutes", work_days_per_month AS "workDaysPerMonth" FROM hr_settings WHERE id = 1',
      ),
      pool.query(
        `WITH cfg AS (
           SELECT shift_start, grace_minutes FROM hr_settings WHERE id = 1
         )
         SELECT s.id AS "staffId", s.name, s.role,
                COUNT(DISTINCT (a.check_in AT TIME ZONE $2)::date)::int AS "daysPresent",
                COUNT(*) FILTER (WHERE a.check_out IS NULL AND a.id IS NOT NULL)::int AS "openShifts",
                COALESCE(SUM(GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (a.check_out - a.check_in)) / 60))) FILTER (WHERE a.check_out IS NOT NULL), 0)::int AS "minutesWorked",
                COUNT(*) FILTER (
                  WHERE a.id IS NOT NULL
                    AND (a.check_in AT TIME ZONE $2)::time > (SELECT shift_start + grace_minutes * INTERVAL '1 minute' FROM cfg)
                )::int AS "lateShifts",
                COALESCE(SUM(
                  GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (
                    (a.check_in AT TIME ZONE $2)::time - (SELECT shift_start + grace_minutes * INTERVAL '1 minute' FROM cfg)
                  )) / 60))
                ) FILTER (WHERE a.id IS NOT NULL), 0)::int AS "lateMinutes"
         FROM restaurant_staff s
         LEFT JOIN staff_attendance a
           ON a.staff_id = s.id
          AND to_char(a.check_in AT TIME ZONE $2, 'YYYY-MM') = $1
         WHERE s.active = TRUE
         GROUP BY s.id, s.name, s.role
         ORDER BY s.name`,
        [month, RESTAURANT_TIMEZONE],
      ),
    ]);
    const settingsRow = settings.rows[0];
    const result = rows.rows.map((r) => ({
      ...r,
      daysAbsent: Math.max(0, Number(settingsRow.workDaysPerMonth) - Number(r.daysPresent)),
      lateMinutes: Number(r.lateMinutes || 0),
    }));
    res.json({ month, settings: settingsRow, attendance: result });
  } catch (error) {
    req.log.error({ err: error }, "Attendance summary failed");
    res.status(500).json({ error: "تعذر حساب ملخص الحضور" });
  }
});

// Preview only: manager reviews attendance-based deductions before generating payroll.
router.post("/admin/hr/payroll-preview", async (req, res) => {
  await ensureDatabaseSchema().catch(() => undefined);
  const auth = await isAdminOrStaffWithPermission(req, "hr:read");
  if (!auth.ok) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  const month = String(req.body?.month || "");
  if (!isValidMonthString(month)) {
    res.status(400).json({ error: "حدد الشهر بصيغة YYYY-MM" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const [settings, staff] = await Promise.all([
      pool.query("SELECT work_days_per_month AS days FROM hr_settings WHERE id = 1"),
      pool.query(
        `SELECT s.id, s.name, s.role, p.base_salary, p.bonuses, p.deductions, p.advances, p.status,
                COUNT(DISTINCT (a.check_in AT TIME ZONE $3)::date)::int AS present_days
         FROM restaurant_staff s
         LEFT JOIN staff_payroll p ON p.staff_id = s.id AND p.pay_month = $1::date
         LEFT JOIN staff_attendance a
           ON a.staff_id = s.id
          AND to_char(a.check_in AT TIME ZONE $3, 'YYYY-MM') = $2
         WHERE s.active = TRUE
         GROUP BY s.id, s.name, s.role, p.base_salary, p.bonuses, p.deductions, p.advances, p.status
         ORDER BY s.name`,
        [`${month}-01`, month, RESTAURANT_TIMEZONE],
      ),
    ]);
    const workDays = Number(settings.rows[0]?.days || 26);
    const preview = staff.rows.map((r) => {
      const base = Number(r.base_salary || 0);
      const present = Number(r.present_days || 0);
      const absent = Math.max(0, workDays - present);
      const absenceDeduction = base > 0 ? Math.round((base * absent) / workDays) : 0;
      const net = Math.max(
        0,
        base + Number(r.bonuses || 0) - Number(r.deductions || 0) - Number(r.advances || 0) - absenceDeduction,
      );
      return {
        staffId: Number(r.id),
        name: r.name,
        role: r.role,
        baseSalary: base,
        presentDays: present,
        workDays,
        absentDays: absent,
        absenceDeduction,
        bonuses: Number(r.bonuses || 0),
        otherDeductions: Number(r.deductions || 0),
        advances: Number(r.advances || 0),
        net,
        status: r.status || "not_created",
      };
    });
    res.json({
      month,
      workDays,
      preview,
      note: "الحساب تقديري على أساس أيام العمل المحددة والراتب الأساسي وتوقيت صنعاء. راجع الإجازات والغياب المبرر قبل اعتماد المسير.",
    });
  } catch (error) {
    req.log.error({ err: error }, "Payroll preview failed");
    res.status(500).json({ error: "تعذر إعداد معاينة الرواتب" });
  }
});

export default router;
