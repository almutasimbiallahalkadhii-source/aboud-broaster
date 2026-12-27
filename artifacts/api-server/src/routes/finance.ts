import { Router, type IRouter } from "express";
import { pool } from "@workspace/db";
import {
  getRestaurantMonth,
  getRestaurantToday,
  isAdminAuthorized,
  isAdminOrStaffWithPermission,
  isValidDateString,
  RESTAURANT_TIMEZONE,
} from "../lib/auth";
import { ensureDatabaseSchema } from "../lib/db-bootstrap";

const router: IRouter = Router();

router.get("/admin/finance", async (req, res) => {
  await ensureDatabaseSchema().catch(() => undefined);
  const auth = await isAdminOrStaffWithPermission(req, "finance:read");
  if (!auth.ok) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const from =
      typeof req.query.from === "string" ? req.query.from : `${getRestaurantMonth()}-01`;
    const to = typeof req.query.to === "string" ? req.query.to : getRestaurantToday();

    if (!isValidDateString(from) || !isValidDateString(to) || from > to) {
      res.status(400).json({ error: "حدد فترة زمنية صحيحة بصيغة YYYY-MM-DD" });
      return;
    }

    const [sales, costs, expenses] = await Promise.all([
      pool.query(
        `SELECT COALESCE(SUM(total), 0)::int AS revenue, COUNT(*)::int AS orders
         FROM orders
         WHERE status = 'delivered'
           AND (created_at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date`,
        [from, to, RESTAURANT_TIMEZONE],
      ),
      pool.query(
        `SELECT COALESCE(SUM(amount), 0)::int AS expenses
         FROM restaurant_expenses
         WHERE expense_date BETWEEN $1::date AND $2::date`,
        [from, to],
      ),
      pool.query(
        `SELECT id, title, category, amount, notes, expense_date AS "expenseDate", created_at AS "createdAt"
         FROM restaurant_expenses
         WHERE expense_date BETWEEN $1::date AND $2::date
         ORDER BY expense_date DESC, id DESC
         LIMIT 200`,
        [from, to],
      ),
    ]);

    const revenue = Number(sales.rows[0]?.revenue || 0);
    const expenseTotal = Number(costs.rows[0]?.expenses || 0);
    res.json({
      from,
      to,
      summary: {
        revenue,
        orders: Number(sales.rows[0]?.orders || 0),
        expenses: expenseTotal,
        net: revenue - expenseTotal,
      },
      expenses: expenses.rows,
    });
  } catch (e) {
    req.log.error({ err: e }, "Finance report failed");
    res.status(500).json({ error: "تعذر تحميل التقرير المالي" });
  }
});

router.post("/admin/finance/expenses", async (req, res) => {
  if (!isAdminAuthorized(req)) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  const { title, category = "عام", amount, notes = "", expenseDate } = req.body ?? {};
  const finalDate = expenseDate ? String(expenseDate) : getRestaurantToday();
  if (
    typeof title !== "string" ||
    !title.trim() ||
    !Number.isInteger(Number(amount)) ||
    Number(amount) <= 0 ||
    !isValidDateString(finalDate)
  ) {
    res.status(400).json({ error: "أدخل وصف المصروف ومبلغاً وتاريخاً صحيحاً" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const result = await pool.query(
      `INSERT INTO restaurant_expenses (title, category, amount, notes, expense_date)
       VALUES ($1, $2, $3, $4, $5::date)
       RETURNING id, title, category, amount, notes, expense_date AS "expenseDate"`,
      [
        title.trim().slice(0, 150),
        String(category).slice(0, 80),
        Number(amount),
        String(notes).slice(0, 500),
        finalDate,
      ],
    );
    res.status(201).json(result.rows[0]);
  } catch (e) {
    req.log.error({ err: e }, "Expense create failed");
    res.status(500).json({ error: "تعذر حفظ المصروف" });
  }
});

router.delete("/admin/finance/expenses/:id", async (req, res) => {
  if (!isAdminAuthorized(req)) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    res.status(400).json({ error: "رقم المصروف غير صحيح" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const result = await pool.query("DELETE FROM restaurant_expenses WHERE id = $1", [id]);
    if (!result.rowCount) {
      res.status(404).json({ error: "المصروف غير موجود" });
      return;
    }
    res.json({ success: true });
  } catch (e) {
    req.log.error({ err: e }, "Expense delete failed");
    res.status(500).json({ error: "تعذر حذف المصروف" });
  }
});

export default router;
