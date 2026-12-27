import { eq, sql } from "drizzle-orm";
import { Router, type IRouter } from "express";
import { CreateOrderBody, CreateOrderResponse } from "@workspace/api-zod";
import { db, orderCountersTable, ordersTable, pool } from "@workspace/db";
import { DEFAULT_DELIVERY_FEE, ensureDatabaseSchema, getDeliveryFee } from "../lib/db-bootstrap";
import { menuCatalog } from "../lib/menu-catalog";
import { emitNewOrder } from "../lib/order-events";
import { isInsideSanaaDeliveryZone } from "../lib/sanaa-boundary";

const router: IRouter = Router();
const COUNTER_KEY = "restaurant";
const MAX_ITEM_QUANTITY = 20;
const oneLine = (value: string) => value.replace(/[\r\n\t]+/g, " ").trim();
const normalizePhone = (value: string) => value.replace(/[^\d]/g, "");

// Public storefront configuration (editable delivery fee from DB).
router.get("/settings/public", async (_req, res): Promise<void> => {
  const deliveryFee = await getDeliveryFee();
  res.setHeader("Cache-Control", "no-store");
  res.json({
    deliveryFee,
    currency: "ر.ي",
    timezone: "Asia/Aden",
  });
});

// Public customer tracking: order number + the phone used at checkout are both required.
router.get("/orders/:orderNumber/status", async (req, res): Promise<void> => {
  const orderNumber = Number(req.params.orderNumber);
  const phone = typeof req.query.phone === "string" ? req.query.phone.trim() : "";
  const normalizedPhone = normalizePhone(phone);

  if (!Number.isSafeInteger(orderNumber) || orderNumber < 1001 || normalizedPhone.length < 7 || phone.length > 20) {
    res.status(400).json({ error: "بيانات متابعة الطلب غير صحيحة." });
    return;
  }

  try {
    const result = await pool.query(
      `SELECT order_number AS "orderNumber", status, updated_at
       FROM (
         SELECT order_number, status, created_at AS updated_at,
                regexp_replace(customer_phone, '[^0-9]', '', 'g') AS normalized_phone
         FROM orders
         WHERE order_number = $1
         LIMIT 1
       ) o
       WHERE o.normalized_phone = $2`,
      [orderNumber, normalizedPhone],
    );

    const order = result.rows[0];
    res.setHeader("Cache-Control", "no-store");
    if (!order) {
      // Do not reveal whether an order number exists for a different phone.
      res.status(404).json({ error: "لم يتم العثور على الطلب بهذه البيانات." });
      return;
    }

    res.json({ orderNumber: order.orderNumber, status: order.status });
  } catch (error) {
    req.log.error({ err: error }, "Could not load public order status");
    res.status(500).json({ error: "تعذر تحديث حالة الطلب حالياً." });
  }
});

// The database is the source of truth. Telegram is an optional notification channel.
router.post("/orders", async (req, res): Promise<void> => {
  const parsed = CreateOrderBody.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: "بيانات الطلب غير مكتملة أو غير صحيحة." });
    return;
  }

  const { customer, location, items, idempotencyKey } = parsed.data;

  // Enforce Sanaa delivery zone on the server (never trust client-only geofencing).
  if (!isInsideSanaaDeliveryZone(location.latitude, location.longitude)) {
    res.status(400).json({ error: "موقع التوصيل خارج نطاق التوصيل المتاح حالياً في صنعاء." });
    return;
  }

  await ensureDatabaseSchema().catch((error) => {
    req.log.warn({ err: error }, "Database schema check skipped during order creation");
  });

  const verifiedItems: Array<{
    productId: string;
    name: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }> = [];

  for (const item of items) {
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_ITEM_QUANTITY) {
      res.status(400).json({ error: "توجد وجبة غير متاحة أو كمية غير صحيحة." });
      return;
    }

    let product: { id: string; name: string; price: number } | null = null;

    // 1. Database is always the primary source of truth for numeric IDs.
    if (/^\d+$/.test(item.productId)) {
      const result = await pool.query(
        "SELECT id, name, price FROM restaurant_products WHERE id = $1 AND active = TRUE LIMIT 1",
        [Number(item.productId)],
      );
      if (result.rows[0]) {
        product = {
          id: String(result.rows[0].id),
          name: String(result.rows[0].name),
          price: Number(result.rows[0].price),
        };
      }
    } else {
      // 2. For legacy slug IDs (fallback catalog), prefer a matching row in DB
      //    so admin price changes or deactivation take effect immediately.
      const fallback = menuCatalog[item.productId];
      if (fallback) {
        const dbMatch = await pool.query(
          "SELECT id, name, price, active FROM restaurant_products WHERE name = $1 LIMIT 1",
          [fallback.name],
        );
        if (dbMatch.rows[0]) {
          if (dbMatch.rows[0].active) {
            product = {
              id: String(dbMatch.rows[0].id),
              name: String(dbMatch.rows[0].name),
              price: Number(dbMatch.rows[0].price),
            };
          } else {
            product = null; // Explicitly disabled by admin.
          }
        } else {
          product = {
            id: item.productId,
            name: fallback.name,
            price: fallback.price,
          };
        }
      }
    }

    if (!product) {
      res.status(400).json({
        error: "توجد وجبة غير متاحة حالياً أو تم إيقافها.",
      });
      return;
    }

    verifiedItems.push({
      productId: product.id,
      name: product.name,
      quantity: item.quantity,
      unitPrice: product.price,
      lineTotal: product.price * item.quantity,
    });
  }

  const deliveryFee = (await getDeliveryFee()) ?? DEFAULT_DELIVERY_FEE;
  const subtotal = verifiedItems.reduce((sum, item) => sum + item.lineTotal, 0);
  const total = subtotal + deliveryFee;

  let order: typeof ordersTable.$inferSelect;
  let isNewOrder = false;

  try {
    order = await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${idempotencyKey}, 0))`,
      );

      const [existing] = await tx
        .select()
        .from(ordersTable)
        .where(eq(ordersTable.idempotencyKey, idempotencyKey))
        .for("update")
        .limit(1);

      if (existing) return existing;

      await tx
        .insert(orderCountersTable)
        .values({
          key: COUNTER_KEY,
          nextOrderNumber: 1001,
        })
        .onConflictDoNothing();

      const [counter] = await tx
        .select()
        .from(orderCountersTable)
        .where(eq(orderCountersTable.key, COUNTER_KEY))
        .for("update")
        .limit(1);

      if (!counter) {
        throw new Error("Order counter unavailable");
      }

      const orderNumber = counter.nextOrderNumber;

      await tx
        .update(orderCountersTable)
        .set({ nextOrderNumber: orderNumber + 1 })
        .where(eq(orderCountersTable.key, COUNTER_KEY));

      const [created] = await tx
        .insert(ordersTable)
        .values({
          orderNumber,
          idempotencyKey,
          status: "received",
          customerName: customer.name.trim(),
          customerPhone: customer.phone.trim(),
          address: customer.address?.trim() ?? "",
          notes: customer.notes?.trim() ?? "",
          latitude: location.latitude,
          longitude: location.longitude,
          items: verifiedItems,
          subtotal,
          deliveryFee,
          total,
        })
        .returning();

      if (!created) {
        throw new Error("Order insert failed");
      }

      isNewOrder = true;
      return created;
    });
  } catch (error) {
    req.log.error({ err: error }, "Could not save order");
    res.status(500).json({
      error: "تعذر حفظ الطلب الآن. حاول مرة أخرى.",
    });
    return;
  }

  // Notify admin/kitchen listeners only when a genuinely new order was created.
  if (isNewOrder) {
    emitNewOrder({
      orderId: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
    });
  }

  // Best-effort Telegram alert.
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (botToken && chatId && !order.telegramMessageId) {
    const price = (n: number) => new Intl.NumberFormat("en-US").format(n);

    const message = [
      `🍗 طلب جديد — مطعم عبود بروستر #${order.orderNumber}`,
      `الاسم: ${oneLine(customer.name)}`,
      `الهاتف: ${oneLine(customer.phone)}`,
      `العنوان: ${oneLine(customer.address ?? "") || "العنوان على الخريطة"}`,
      "",
      "الوجبات:",
      ...verifiedItems.map(
        (i) => `• ${i.name} × ${i.quantity} = ${price(i.lineTotal)} ر.ي`,
      ),
      "",
      `الإجمالي: ${price(total)} ر.ي`,
      `رسوم التوصيل: ${price(deliveryFee)} ر.ي`,
      `الموقع: https://www.google.com/maps?q=${location.latitude},${location.longitude}`,
      `ملاحظات: ${customer.notes?.trim() || "لا توجد"}`,
    ].join("\n");

    try {
      const response = await fetch(
        `https://api.telegram.org/bot${botToken}/sendMessage`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            chat_id: chatId,
            text: message,
            disable_web_page_preview: true,
          }),
          signal: AbortSignal.timeout(8000),
        },
      );

      const result = (await response.json()) as {
        ok?: boolean;
        result?: { message_id?: number };
      };

      if (result.ok && result.result?.message_id) {
        await db
          .update(ordersTable)
          .set({ telegramMessageId: result.result.message_id })
          .where(eq(ordersTable.id, order.id));
      }
    } catch (error) {
      req.log.warn(
        { err: error, orderNumber: order.orderNumber },
        "Telegram notification failed; order remains saved in website",
      );
    }
  }

  res.status(201).json(
    CreateOrderResponse.parse({
      orderNumber: order.orderNumber ?? order.id,
      message: "تم استلام طلبك بنجاح، وسيتم التواصل معك لتأكيده.",
    }),
  );
});

export default router;
