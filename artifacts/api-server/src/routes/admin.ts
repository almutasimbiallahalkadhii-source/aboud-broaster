import { Router, type IRouter } from "express";
import { pool } from "@workspace/db";
import {
  getStaffByRole,
  hasPotentialAuthHeader,
  isAdminAuthorized,
  isAdminOrStaffWithPermission,
} from "../lib/auth";
import { ensureDatabaseSchema } from "../lib/db-bootstrap";
import { emitOrderUpdated, orderEvents, type OrderEventPayload } from "../lib/order-events";

const router: IRouter = Router();

const ALLOWED_STATUSES = [
  "received",
  "preparing",
  "ready",
  "sending",
  "delivered",
  "cancelled",
] as const;

const ADMIN_ALLOWED_TRANSITIONS: Record<string, string[]> = {
  received: ["preparing", "ready", "sending", "delivered", "cancelled"],
  preparing: ["ready", "sending", "delivered", "cancelled"],
  ready: ["sending", "delivered", "cancelled"],
  sending: ["delivered", "cancelled"],
  sending_legacy: ["delivered", "cancelled"],
  unknown: ["received", "preparing", "ready", "sending", "delivered", "cancelled"],
  failed: ["received", "cancelled"],
  delivered: [],
  cancelled: [],
};

let assignedColumnSupported: boolean | null = null;
let assignedColumnCheckedAt = 0;
async function hasAssignedStaffColumn(): Promise<boolean> {
  if (assignedColumnSupported === true) return true;
  if (assignedColumnSupported === false && Date.now() - assignedColumnCheckedAt < 60_000) {
    return false;
  }
  try {
    const res = await pool.query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'assigned_staff_id'
       LIMIT 1`,
    );
    assignedColumnSupported = Boolean(res.rowCount);
    assignedColumnCheckedAt = Date.now();
    return assignedColumnSupported;
  } catch {
    return false;
  }
}

// Editable restaurant settings (delivery fee).
router.get("/admin/settings", async (req, res): Promise<void> => {
  if (!hasPotentialAuthHeader(req)) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  try {
    const auth = await isAdminOrStaffWithPermission(req, "orders:read");
    if (!auth.ok) {
      res.status(401).json({ error: "غير مصرح بالدخول" });
      return;
    }
    await ensureDatabaseSchema();
    const result = await pool.query(
      `SELECT delivery_fee AS "deliveryFee", currency, timezone, updated_at AS "updatedAt"
       FROM restaurant_settings WHERE id = 1 LIMIT 1`,
    );
    res.json(result.rows[0] || { deliveryFee: 500, currency: "ر.ي", timezone: "Asia/Aden" });
  } catch (error) {
    req.log.error({ err: error }, "Restaurant settings load failed");
    res.status(500).json({ error: "تعذر تحميل إعدادات المطعم" });
  }
});

router.patch("/admin/settings", async (req, res): Promise<void> => {
  if (!hasPotentialAuthHeader(req)) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  try {
    const auth = await isAdminOrStaffWithPermission(req, "settings:write");
    if (!auth.ok) {
      res.status(401).json({ error: "غير مصرح بتعديل إعدادات المطعم" });
      return;
    }
    const deliveryFee = Number(req.body?.deliveryFee);
    if (!Number.isInteger(deliveryFee) || deliveryFee < 0 || deliveryFee > 50_000) {
      res.status(400).json({ error: "أدخل رسوم توصيل صحيحة (0 إلى 50,000)." });
      return;
    }
    await ensureDatabaseSchema();
    const result = await pool.query(
      `UPDATE restaurant_settings
       SET delivery_fee = $1, updated_at = NOW()
       WHERE id = 1
       RETURNING delivery_fee AS "deliveryFee", currency, timezone, updated_at AS "updatedAt"`,
      [deliveryFee],
    );
    res.json(result.rows[0]);
  } catch (error) {
    req.log.error({ err: error }, "Restaurant settings update failed");
    res.status(500).json({ error: "تعذر حفظ إعدادات المطعم" });
  }
});

// List active delivery drivers so admin/manager can assign orders directly.
router.get("/admin/drivers", async (req, res): Promise<void> => {
  if (!hasPotentialAuthHeader(req)) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  try {
    const auth = await isAdminOrStaffWithPermission(req, "orders:read");
    if (!auth.ok || (!auth.isAdmin && !["manager", "cashier"].includes(auth.staff.role))) {
      res.status(401).json({ error: "غير مصرح بالدخول" });
      return;
    }
    await ensureDatabaseSchema();
    const result = await pool.query(
      `SELECT id, name, username
       FROM restaurant_staff
       WHERE role = 'delivery' AND active = TRUE
       ORDER BY name ASC`,
    );
    res.json({ drivers: result.rows });
  } catch (error) {
    req.log.error({ err: error }, "Drivers list failed");
    res.status(500).json({ error: "تعذر تحميل قائمة مندوبي التوصيل" });
  }
});

// Assign or unassign a delivery driver to an order (admin or manager only).
router.patch("/admin/orders/:id/assign", async (req, res): Promise<void> => {
  if (!hasPotentialAuthHeader(req)) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  try {
    const auth = await isAdminOrStaffWithPermission(req, "orders:update");
    if (!auth.ok || (!auth.isAdmin && auth.staff.role !== "manager")) {
      res.status(403).json({ error: "لا تملك صلاحية إسناد الطلبات لمندوب التوصيل" });
      return;
    }
    const orderId = Number(req.params.id);
    const rawStaffId = req.body?.staffId;
    const staffId = rawStaffId === null || rawStaffId === "" || rawStaffId === undefined ? null : Number(rawStaffId);

    if (!Number.isInteger(orderId) || orderId < 1) {
      res.status(400).json({ error: "رقم الطلب غير صحيح" });
      return;
    }
    if (staffId !== null && (!Number.isInteger(staffId) || staffId < 1)) {
      res.status(400).json({ error: "رقم المندوب غير صحيح" });
      return;
    }

    const supportsAssign = await hasAssignedStaffColumn();
    if (!supportsAssign) {
      res.status(409).json({ error: "عمود إسناد المندوب غير متاح في قاعدة البيانات حالياً." });
      return;
    }

    let driverName: string | null = null;
    if (staffId !== null) {
      const driver = await pool.query(
        "SELECT id, name FROM restaurant_staff WHERE id = $1 AND role = 'delivery' AND active = TRUE LIMIT 1",
        [staffId],
      );
      if (!driver.rowCount) {
        res.status(404).json({ error: "مندوب التوصيل غير موجود أو موقوف" });
        return;
      }
      driverName = String(driver.rows[0].name);
    }

    const updated = await pool.query(
      `UPDATE orders
       SET assigned_staff_id = $1
       WHERE id = $2
       RETURNING id, order_number AS "orderNumber", status, assigned_staff_id AS "assignedStaffId"`,
      [staffId, orderId],
    );

    if (!updated.rowCount) {
      res.status(404).json({ error: "الطلب غير موجود" });
      return;
    }

    if (auth.staff) {
      await pool.query(
        "INSERT INTO staff_audit_log (staff_id, action, details) VALUES ($1, 'order_driver_assign', $2::jsonb)",
        [auth.staff.id, JSON.stringify({ orderId, assignedStaffId: staffId })],
      );
    }

    emitOrderUpdated({
      orderId,
      orderNumber: updated.rows[0].orderNumber,
      status: updated.rows[0].status,
    });

    res.json({
      ...updated.rows[0],
      assignedStaffName: driverName,
    });
  } catch (error) {
    req.log.error({ err: error }, "Order driver assign failed");
    res.status(500).json({ error: "تعذر إسناد الطلب للمندوب" });
  }
});

// Real-time notifications (SSE) for the admin dashboard.
router.get("/admin/events", (req, res) => {
  if (!isAdminAuthorized(req)) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }

  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");

  res.flushHeaders();

  const onNewOrder = (event: OrderEventPayload) => {
    if (!res.writableEnded && !res.destroyed) {
      res.write("event: new-order\n");
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    }
  };

  const onOrderUpdated = (event: OrderEventPayload) => {
    if (!res.writableEnded && !res.destroyed) {
      res.write("event: order-updated\n");
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    }
  };

  orderEvents.on("new-order", onNewOrder);
  orderEvents.on("order-updated", onOrderUpdated);

  const heartbeat = setInterval(() => {
    if (!res.writableEnded && !res.destroyed) {
      res.write(": heartbeat\n\n");
    }
  }, 25_000);
  heartbeat.unref?.();

  res.on("close", () => {
    clearInterval(heartbeat);
    orderEvents.removeListener("new-order", onNewOrder);
    orderEvents.removeListener("order-updated", onOrderUpdated);
  });
});

// Admin summary: admin key OR manager/cashier with orders:read permission.
router.get("/admin/summary", async (req, res): Promise<void> => {
  try {
    // Reject unauthenticated requests before touching the database.
    if (!isAdminAuthorized(req)) {
      if (!req.header("authorization")?.startsWith("Bearer ")) {
        res.status(401).json({ error: "غير مصرح بالدخول" });
        return;
      }
      await ensureDatabaseSchema();
      const auth = await isAdminOrStaffWithPermission(req, "orders:read");
      if (!auth.ok || (!auth.isAdmin && !["manager", "cashier"].includes(auth.staff.role))) {
        res.status(401).json({ error: "غير مصرح بالدخول" });
        return;
      }
    } else {
      await ensureDatabaseSchema();
    }

    const totalsRes = await pool.query(`
      SELECT
        COUNT(*)::int AS "orderCount",
        COALESCE(SUM(total) FILTER (WHERE status NOT IN ('cancelled','failed')), 0)::int AS revenue,
        COUNT(*) FILTER (WHERE status IN ('received','preparing','ready','sending','unknown'))::int AS "pendingCount"
      FROM orders
    `);

    const supportsAssign = await hasAssignedStaffColumn();
    const recentOrdersRes = supportsAssign
      ? await pool.query(`
          SELECT
            o.id,
            o.order_number AS "orderNumber",
            o.status,
            o.customer_name AS "customerName",
            o.customer_phone AS "customerPhone",
            o.address,
            o.notes,
            o.latitude,
            o.longitude,
            o.items,
            o.subtotal,
            o.delivery_fee AS "deliveryFee",
            o.total,
            o.assigned_staff_id AS "assignedStaffId",
            s.name AS "assignedStaffName",
            o.created_at AS "createdAt"
          FROM orders o
          LEFT JOIN restaurant_staff s ON s.id = o.assigned_staff_id
          ORDER BY o.created_at DESC
          LIMIT 200
        `)
      : await pool.query(`
          SELECT
            id,
            order_number AS "orderNumber",
            status,
            customer_name AS "customerName",
            customer_phone AS "customerPhone",
            address,
            notes,
            latitude,
            longitude,
            items,
            subtotal,
            delivery_fee AS "deliveryFee",
            total,
            NULL::bigint AS "assignedStaffId",
            NULL::text AS "assignedStaffName",
            created_at AS "createdAt"
          FROM orders
          ORDER BY created_at DESC
          LIMIT 200
        `);

    res.json({
      totals: totalsRes.rows[0] || { orderCount: 0, revenue: 0, pendingCount: 0 },
      recentOrders: recentOrdersRes.rows,
    });
  } catch (error) {
    req.log.error({ err: error }, "Admin summary failed");
    res.status(500).json({ error: "تعذر تحميل بيانات لوحة التحكم" });
  }
});

// Kitchen: active orders filtered directly in SQL so older active orders never vanish.
router.get("/kitchen/orders", async (req, res): Promise<void> => {
  if (!hasPotentialAuthHeader(req)) {
    res.status(401).json({ error: "انتهت الجلسة أو لا تملك صلاحية المطبخ" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const employee = await getStaffByRole(req, ["kitchen", "manager"]);

    if (!employee) {
      res.status(401).json({ error: "انتهت الجلسة أو لا تملك صلاحية المطبخ" });
      return;
    }

    const result = await pool.query(`
      SELECT
        id,
        order_number AS "orderNumber",
        status,
        customer_name AS "customerName",
        customer_phone AS "customerPhone",
        address,
        notes,
        items,
        total,
        created_at AS "createdAt"
      FROM orders
      WHERE status IN ('received', 'preparing', 'ready')
      ORDER BY created_at ASC
    `);

    res.setHeader("Cache-Control", "no-store");
    res.json({ recentOrders: result.rows });
  } catch (error) {
    req.log.error({ err: error }, "Kitchen orders failed");
    res.status(500).json({ error: "تعذر تحميل طلبات المطبخ" });
  }
});

// Delivery: ready & sending orders filtered directly in SQL, including coordinates
// so drivers can open the exact customer pin on Google Maps.
// Sending orders assigned to another driver are hidden from other drivers.
router.get("/delivery/orders", async (req, res): Promise<void> => {
  if (!hasPotentialAuthHeader(req)) {
    res.status(401).json({ error: "غير مصرح لموظف التوصيل" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const employee = await getStaffByRole(req, ["delivery", "manager"]);

    if (!employee) {
      res.status(401).json({ error: "غير مصرح لموظف التوصيل" });
      return;
    }

    const supportsAssign = await hasAssignedStaffColumn();
    const result = supportsAssign && employee.role === "delivery"
      ? await pool.query(
          `SELECT
            o.id,
            o.order_number AS "orderNumber",
            o.status,
            o.customer_name AS "customerName",
            o.customer_phone AS "customerPhone",
            o.address,
            o.notes,
            o.latitude,
            o.longitude,
            o.items,
            o.total,
            o.assigned_staff_id AS "assignedStaffId",
            s.name AS "assignedStaffName",
            o.created_at AS "createdAt"
          FROM orders o
          LEFT JOIN restaurant_staff s ON s.id = o.assigned_staff_id
          WHERE o.status = 'ready'
             OR (o.status = 'sending' AND (o.assigned_staff_id IS NULL OR o.assigned_staff_id = $1))
          ORDER BY o.created_at ASC`,
          [employee.id],
        )
      : await pool.query(`
          SELECT
            id,
            order_number AS "orderNumber",
            status,
            customer_name AS "customerName",
            customer_phone AS "customerPhone",
            address,
            notes,
            latitude,
            longitude,
            items,
            total,
            ${supportsAssign ? 'assigned_staff_id AS "assignedStaffId"' : 'NULL::bigint AS "assignedStaffId"'},
            NULL::text AS "assignedStaffName",
            created_at AS "createdAt"
          FROM orders
          WHERE status IN ('ready', 'sending')
          ORDER BY created_at ASC
        `);

    res.setHeader("Cache-Control", "no-store");
    res.json({ recentOrders: result.rows });
  } catch (error) {
    req.log.error({ err: error }, "Delivery orders failed");
    res.status(500).json({ error: "تعذر تحميل طلبات التوصيل" });
  }
});

// Update order status with strict role rules, atomic driver assignment,
// single-shot ingredient deduction, and automatic restoration on cancellation.
router.patch("/admin/orders/:id/status", async (req, res): Promise<void> => {
  let isAdmin = isAdminAuthorized(req);
  let staffUser: Awaited<ReturnType<typeof getStaffByRole>> = null;

  if (!isAdmin && !req.header("authorization")?.startsWith("Bearer ")) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }

  try {
    await ensureDatabaseSchema();
  } catch (error) {
    req.log.error({ err: error }, "Schema bootstrap failed before status update");
    res.status(500).json({ error: "تعذر تهيئة قاعدة البيانات لتحديث الطلب" });
    return;
  }

  if (!isAdmin) {
    try {
      staffUser = await getStaffByRole(req, ["manager", "cashier", "kitchen", "delivery"]);
    } catch (error) {
      req.log.error({ err: error }, "Employee authentication failed");
      res.status(500).json({ error: "تعذر التحقق من جلسة الموظف" });
      return;
    }

    if (!staffUser) {
      res.status(401).json({ error: "غير مصرح بالدخول" });
      return;
    }
    if (staffUser.role === "manager") {
      isAdmin = true;
    }
  }

  const id = Number(req.params.id);
  const status = (req.body as { status?: string }).status;

  if (
    !Number.isInteger(id) ||
    id < 1 ||
    !status ||
    !(ALLOWED_STATUSES as readonly string[]).includes(status)
  ) {
    res.status(400).json({ error: "حالة الطلب غير صحيحة" });
    return;
  }

  const supportsAssign = await hasAssignedStaffColumn();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const found = await client.query(
      supportsAssign
        ? "SELECT id, order_number, status, items, assigned_staff_id FROM orders WHERE id = $1 FOR UPDATE"
        : "SELECT id, order_number, status, items, NULL::bigint AS assigned_staff_id FROM orders WHERE id = $1 FOR UPDATE",
      [id],
    );

    if (!found.rowCount) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "الطلب غير موجود" });
      return;
    }

    const row = found.rows[0];
    const oldStatus = String(row.status);
    const displayOrderNumber = row.order_number ?? row.id;
    const assignedStaffId = row.assigned_staff_id !== null && row.assigned_staff_id !== undefined
      ? Number(row.assigned_staff_id)
      : null;

    if (oldStatus === status) {
      await client.query("COMMIT");
      res.json({ id, status });
      return;
    }

    // Role-based and state-machine transition guards.
    if (isAdmin) {
      const allowedNext = ADMIN_ALLOWED_TRANSITIONS[oldStatus] ?? [];
      if (!allowedNext.includes(status)) {
        await client.query("ROLLBACK");
        res.status(409).json({
          error: `لا يمكن تحويل الطلب من الحالة "${oldStatus}" إلى "${status}".`,
        });
        return;
      }
    } else if (staffUser?.role === "kitchen") {
      const validKitchenTransition =
        (oldStatus === "received" && status === "preparing") ||
        (oldStatus === "preparing" && status === "ready");
      if (!validKitchenTransition) {
        await client.query("ROLLBACK");
        res.status(403).json({ error: "لا تملك صلاحية تنفيذ هذا التغيير" });
        return;
      }
    } else if (staffUser?.role === "cashier") {
      const validCashierTransition =
        (oldStatus === "received" && (status === "preparing" || status === "cancelled")) ||
        (oldStatus === "ready" && status === "delivered");
      if (!validCashierTransition) {
        await client.query("ROLLBACK");
        res.status(403).json({ error: "لا تملك صلاحية تنفيذ هذا التغيير" });
        return;
      }
    } else if (staffUser?.role === "delivery") {
      const validDeliveryTransition =
        (oldStatus === "ready" && status === "sending") ||
        (oldStatus === "sending" && status === "delivered");

      if (!validDeliveryTransition) {
        await client.query("ROLLBACK");
        res.status(403).json({ error: "لا تملك صلاحية تنفيذ هذا التغيير" });
        return;
      }

      if (
        oldStatus === "sending" &&
        status === "delivered" &&
        assignedStaffId !== null &&
        assignedStaffId !== staffUser.id
      ) {
        await client.query("ROLLBACK");
        res.status(403).json({ error: "هذا الطلب مسند إلى مندوب توصيل آخر." });
        return;
      }
    }

    // Deduct recipe ingredients exactly once when preparation starts.
    if (status === "preparing" && oldStatus !== "preparing") {
      const orderItems = Array.isArray(row.items) ? row.items : [];
      const requirements = new Map<number, number>();

      for (const line of orderItems as Array<{ productId?: string | number; quantity?: number }>) {
        const productId = Number(line.productId);
        const quantity = Number(line.quantity);
        if (!Number.isInteger(productId) || productId < 1 || !Number.isInteger(quantity) || quantity < 1) {
          continue;
        }

        const recipe = await client.query(
          "SELECT item_id, quantity FROM product_recipes WHERE product_id = $1",
          [productId],
        );
        for (const ingredient of recipe.rows) {
          const itemId = Number(ingredient.item_id);
          requirements.set(
            itemId,
            (requirements.get(itemId) || 0) + Number(ingredient.quantity) * quantity,
          );
        }
      }

      for (const [itemId, required] of requirements) {
        const alreadyDeducted = await client.query(
          "SELECT 1 FROM order_inventory_deductions WHERE order_id = $1 AND item_id = $2 LIMIT 1",
          [id, itemId],
        );
        if (alreadyDeducted.rowCount) continue;

        const stock = await client.query(
          "SELECT name, unit, quantity FROM inventory_items WHERE id = $1 FOR UPDATE",
          [itemId],
        );

        if (!stock.rowCount || Number(stock.rows[0].quantity) < required) {
          await client.query("ROLLBACK");
          res.status(409).json({
            error: `المخزون غير كافٍ من ${stock.rows[0]?.name || "إحدى المواد"}. المطلوب ${required} ${stock.rows[0]?.unit || ""}.`,
          });
          return;
        }

        await client.query(
          "UPDATE inventory_items SET quantity = quantity - $1, updated_at = NOW() WHERE id = $2",
          [required, itemId],
        );

        await client.query(
          "INSERT INTO inventory_movements (item_id, movement_type, quantity, note) VALUES ($1, 'out', $2, $3)",
          [itemId, required, `صرف تلقائي للطلب #${displayOrderNumber}`],
        );

        await client.query(
          "INSERT INTO order_inventory_deductions (order_id, item_id, quantity) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
          [id, itemId, required],
        );
      }
    }

    // Restore previously deducted ingredients if an order is cancelled.
    if (status === "cancelled" && oldStatus !== "cancelled") {
      const deducted = await client.query(
        "SELECT item_id, quantity FROM order_inventory_deductions WHERE order_id = $1 FOR UPDATE",
        [id],
      );
      for (const d of deducted.rows) {
        const itemId = Number(d.item_id);
        const qty = Number(d.quantity);
        if (qty <= 0) continue;

        await client.query(
          "UPDATE inventory_items SET quantity = quantity + $1, updated_at = NOW() WHERE id = $2",
          [qty, itemId],
        );
        await client.query(
          "INSERT INTO inventory_movements (item_id, movement_type, quantity, note) VALUES ($1, 'in', $2, $3)",
          [itemId, qty, `إرجاع تلقائي بسبب إلغاء الطلب #${displayOrderNumber}`],
        );
      }
      if (deducted.rowCount) {
        await client.query("DELETE FROM order_inventory_deductions WHERE order_id = $1", [id]);
      }
    }

    let updated;
    if (supportsAssign && staffUser?.role === "delivery" && status === "sending") {
      updated = await client.query(
        "UPDATE orders SET status = $1, assigned_staff_id = $2 WHERE id = $3 RETURNING id, status, assigned_staff_id AS \"assignedStaffId\"",
        [status, staffUser.id, id],
      );
    } else {
      updated = await client.query(
        "UPDATE orders SET status = $1 WHERE id = $2 RETURNING id, status",
        [status, id],
      );
    }

    if (staffUser) {
      await client.query(
        "INSERT INTO staff_audit_log (staff_id, action, details) VALUES ($1, 'order_status_change', $2::jsonb)",
        [staffUser.id, JSON.stringify({ orderId: id, from: oldStatus, to: status })],
      );
    }

    await client.query("COMMIT");

    emitOrderUpdated({
      orderId: id,
      orderNumber: row.order_number,
      status,
    });

    res.json(updated.rows[0]);
  } catch (error) {
    await client.query("ROLLBACK");
    req.log.error({ err: error }, "Order status update failed");
    res.status(500).json({ error: "تعذر تحديث الطلب" });
  } finally {
    client.release();
  }
});

export default router;
