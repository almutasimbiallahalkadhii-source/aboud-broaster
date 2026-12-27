import { Router, type IRouter } from "express";
import { pool } from "@workspace/db";
import {
  isAdminOrStaffWithPermission,
  isValidDateString,
  RESTAURANT_TIMEZONE,
} from "../lib/auth";
import { ensureDatabaseSchema } from "../lib/db-bootstrap";

const router: IRouter = Router();

router.get("/admin/analytics", async (req, res) => {
  await ensureDatabaseSchema().catch(() => undefined);
  const auth = await isAdminOrStaffWithPermission(req, "analytics:read");
  if (!auth.ok) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  const from = req.query.from;
  const to = req.query.to;
  if (!isValidDateString(from) || !isValidDateString(to) || from > to) {
    res.status(400).json({ error: "حدد فترة صحيحة من وإلى" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const span = Math.max(
      1,
      Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1,
    );
    const prevTo = new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    const prevFrom = new Date(Date.parse(`${prevTo}T00:00:00Z`) - (span - 1) * 86_400_000)
      .toISOString()
      .slice(0, 10);

    const [summary, previous, daily, products, hours, lowStock] = await Promise.all([
      pool.query(
        `SELECT COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered,
                COUNT(*) FILTER (WHERE status IN ('received','preparing','ready','sending'))::int AS active,
                COALESCE(SUM(total) FILTER (WHERE status = 'delivered'), 0)::int AS revenue,
                COALESCE(AVG(total) FILTER (WHERE status = 'delivered'), 0)::numeric(12,2) AS average_order
         FROM orders
         WHERE (created_at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date`,
        [from, to, RESTAURANT_TIMEZONE],
      ),
      pool.query(
        `SELECT COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered,
                COALESCE(SUM(total) FILTER (WHERE status = 'delivered'), 0)::int AS revenue
         FROM orders
         WHERE (created_at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date`,
        [prevFrom, prevTo, RESTAURANT_TIMEZONE],
      ),
      pool.query(
        `SELECT to_char(d.day, 'YYYY-MM-DD') AS date,
                COALESCE(SUM(o.total) FILTER (WHERE o.status = 'delivered'), 0)::int AS revenue,
                COUNT(o.id) FILTER (WHERE o.status = 'delivered')::int AS orders
         FROM generate_series($1::date, $2::date, interval '1 day') d(day)
         LEFT JOIN orders o
           ON (o.created_at AT TIME ZONE $3)::date = d.day::date
         GROUP BY d.day
         ORDER BY d.day`,
        [from, to, RESTAURANT_TIMEZONE],
      ),
      pool.query(
        `SELECT item->>'name' AS name,
                SUM((item->>'quantity')::int)::int AS quantity,
                SUM((item->>'lineTotal')::numeric)::int AS revenue
         FROM orders o CROSS JOIN LATERAL jsonb_array_elements(o.items) item
         WHERE o.status = 'delivered'
           AND (o.created_at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date
         GROUP BY item->>'name'
         ORDER BY quantity DESC, revenue DESC
         LIMIT 10`,
        [from, to, RESTAURANT_TIMEZONE],
      ),
      pool.query(
        `SELECT EXTRACT(HOUR FROM (created_at AT TIME ZONE $3))::int AS hour,
                COUNT(*)::int AS orders
         FROM orders
         WHERE status = 'delivered'
           AND (created_at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date
         GROUP BY 1
         ORDER BY orders DESC, hour
         LIMIT 6`,
        [from, to, RESTAURANT_TIMEZONE],
      ),
      pool.query(
        "SELECT COUNT(*)::int AS count FROM restaurant_products WHERE active = TRUE AND stock <= 5",
      ),
    ]);

    const now = summary.rows[0] || {};
    const before = previous.rows[0] || {};
    const revenue = Number(now.revenue || 0);
    const previousRevenue = Number(before.revenue || 0);
    const percentChange =
      previousRevenue === 0
        ? null
        : Math.round(((revenue - previousRevenue) / previousRevenue) * 1000) / 10;

    res.json({
      from,
      to,
      previousFrom: prevFrom,
      previousTo: prevTo,
      summary: {
        delivered: Number(now.delivered || 0),
        active: Number(now.active || 0),
        revenue,
        averageOrder: Number(now.average_order || 0),
        previousRevenue,
        previousDelivered: Number(before.delivered || 0),
        percentChange,
      },
      daily: daily.rows,
      topProducts: products.rows,
      peakHours: hours.rows,
      alerts: { lowStock: Number(lowStock.rows[0]?.count || 0) },
      note: "الإيرادات محسوبة من الطلبات المسلّمة فقط حسب توقيت صنعاء (Asia/Aden). لا تمثل صافي الربح قبل احتساب تكلفة المكونات والمصروفات.",
    });
  } catch (error) {
    req.log.error({ err: error }, "Analytics report failed");
    res.status(500).json({ error: "تعذر تحميل التحليلات حالياً" });
  }
});

export default router;
