import { Router, type IRouter } from "express";
import { pool } from "@workspace/db";
import { isAdminOrStaffWithPermission } from "../lib/auth";
import { ensureDatabaseSchema } from "../lib/db-bootstrap";

const router: IRouter = Router();

router.get("/admin/inventory", async (req, res) => {
  await ensureDatabaseSchema().catch(() => undefined);
  const auth = await isAdminOrStaffWithPermission(req, "inventory:read");
  if (!auth.ok) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const r = await pool.query(
      `SELECT i.id, i.name, i.unit, i.quantity::float, i.min_quantity::float AS "minQuantity",
              i.unit_cost AS "unitCost", i.updated_at AS "updatedAt",
              (i.quantity <= i.min_quantity) AS "lowStock"
       FROM inventory_items i
       ORDER BY i.name`,
    );
    res.json({ items: r.rows });
  } catch (e) {
    req.log.error({ err: e }, "Inventory load failed");
    res.status(500).json({ error: "تعذر تحميل المخزون" });
  }
});

router.post("/admin/inventory/items", async (req, res) => {
  await ensureDatabaseSchema().catch(() => undefined);
  const auth = await isAdminOrStaffWithPermission(req, "inventory:write");
  if (!auth.ok) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  const { name, unit = "قطعة", quantity = 0, minQuantity = 0, unitCost = 0 } = req.body ?? {};
  if (
    typeof name !== "string" ||
    !name.trim() ||
    typeof unit !== "string" ||
    !unit.trim() ||
    !Number.isFinite(Number(quantity)) ||
    Number(quantity) < 0 ||
    !Number.isFinite(Number(minQuantity)) ||
    Number(minQuantity) < 0 ||
    !Number.isInteger(Number(unitCost)) ||
    Number(unitCost) < 0
  ) {
    res.status(400).json({ error: "تحقق من اسم المادة والوحدة والكميات والتكلفة" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const r = await pool.query(
      `INSERT INTO inventory_items (name, unit, quantity, min_quantity, unit_cost)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, unit, quantity::float, min_quantity::float AS "minQuantity", unit_cost AS "unitCost"`,
      [name.trim(), unit.trim(), Number(quantity), Number(minQuantity), Number(unitCost)],
    );
    const item = r.rows[0];
    if (Number(quantity) > 0) {
      await pool.query(
        "INSERT INTO inventory_movements (item_id, movement_type, quantity, note) VALUES ($1, 'in', $2, 'رصيد افتتاحي')",
        [item.id, Number(quantity)],
      );
    }
    res.status(201).json(item);
  } catch (e) {
    req.log.error({ err: e }, "Inventory item create failed");
    res.status(500).json({ error: "تعذر إضافة المادة" });
  }
});

router.patch("/admin/inventory/items/:id", async (req, res) => {
  await ensureDatabaseSchema().catch(() => undefined);
  const auth = await isAdminOrStaffWithPermission(req, "inventory:write");
  if (!auth.ok) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  const id = Number(req.params.id);
  const { name, unit, minQuantity, unitCost } = req.body ?? {};
  if (
    !Number.isInteger(id) ||
    id < 1 ||
    typeof name !== "string" ||
    !name.trim() ||
    typeof unit !== "string" ||
    !unit.trim() ||
    !Number.isFinite(Number(minQuantity)) ||
    Number(minQuantity) < 0 ||
    !Number.isInteger(Number(unitCost)) ||
    Number(unitCost) < 0
  ) {
    res.status(400).json({ error: "بيانات المادة غير صحيحة" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const r = await pool.query(
      `UPDATE inventory_items
       SET name = $1, unit = $2, min_quantity = $3, unit_cost = $4, updated_at = NOW()
       WHERE id = $5
       RETURNING id, name, unit, quantity::float, min_quantity::float AS "minQuantity", unit_cost AS "unitCost"`,
      [name.trim(), unit.trim(), Number(minQuantity), Number(unitCost), id],
    );
    if (!r.rowCount) {
      res.status(404).json({ error: "المادة غير موجودة" });
      return;
    }
    res.json(r.rows[0]);
  } catch (e) {
    req.log.error({ err: e }, "Inventory item update failed");
    res.status(500).json({ error: "تعذر تحديث المادة" });
  }
});

router.post("/admin/inventory/items/:id/movements", async (req, res) => {
  await ensureDatabaseSchema().catch(() => undefined);
  const auth = await isAdminOrStaffWithPermission(req, "inventory:write");
  if (!auth.ok) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  const id = Number(req.params.id);
  const { type, quantity, note = "" } = req.body ?? {};
  const amount = Number(quantity);
  const validQty =
    type === "adjustment"
      ? Number.isFinite(amount) && amount >= 0
      : Number.isFinite(amount) && amount > 0;

  if (
    !Number.isInteger(id) ||
    id < 1 ||
    !["in", "out", "adjustment"].includes(type) ||
    !validQty ||
    typeof note !== "string"
  ) {
    res.status(400).json({ error: "بيانات حركة المخزون غير صحيحة" });
    return;
  }

  const client = await pool.connect();
  try {
    await ensureDatabaseSchema();
    await client.query("BEGIN");
    const found = await client.query("SELECT quantity FROM inventory_items WHERE id = $1 FOR UPDATE", [id]);
    if (!found.rowCount) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "المادة غير موجودة" });
      return;
    }
    const current = Number(found.rows[0].quantity);
    const next = type === "in" ? current + amount : type === "out" ? current - amount : amount;
    if (next < 0) {
      await client.query("ROLLBACK");
      res.status(409).json({ error: "الكمية غير كافية في المخزون" });
      return;
    }
    await client.query("UPDATE inventory_items SET quantity = $1, updated_at = NOW() WHERE id = $2", [
      next,
      id,
    ]);
    await client.query(
      "INSERT INTO inventory_movements (item_id, movement_type, quantity, note) VALUES ($1, $2, $3, $4)",
      [id, type, amount, note.trim().slice(0, 300)],
    );
    await client.query("COMMIT");
    res.json({ success: true, quantity: next });
  } catch (e) {
    await client.query("ROLLBACK");
    req.log.error({ err: e }, "Inventory movement failed");
    res.status(500).json({ error: "تعذر تسجيل حركة المخزون" });
  } finally {
    client.release();
  }
});

router.get("/admin/inventory/movements", async (req, res) => {
  await ensureDatabaseSchema().catch(() => undefined);
  const auth = await isAdminOrStaffWithPermission(req, "inventory:read");
  if (!auth.ok) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const r = await pool.query(
      `SELECT m.id, m.item_id AS "itemId", i.name AS "itemName",
              m.movement_type AS type, m.quantity::float, m.note, m.created_at AS "createdAt"
       FROM inventory_movements m
       JOIN inventory_items i ON i.id = m.item_id
       ORDER BY m.id DESC
       LIMIT 100`,
    );
    res.json({ movements: r.rows });
  } catch (e) {
    req.log.error({ err: e }, "Inventory movements load failed");
    res.status(500).json({ error: "تعذر تحميل سجل الحركات" });
  }
});

router.get("/admin/inventory/recipes/:productId", async (req, res) => {
  await ensureDatabaseSchema().catch(() => undefined);
  const auth = await isAdminOrStaffWithPermission(req, "inventory:read");
  if (!auth.ok) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  const productId = Number(req.params.productId);
  if (!Number.isInteger(productId) || productId < 1) {
    res.status(400).json({ error: "رقم الوجبة غير صحيح" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const r = await pool.query(
      `SELECT pr.item_id AS "itemId", i.name AS "itemName", i.unit, pr.quantity::float
       FROM product_recipes pr
       JOIN inventory_items i ON i.id = pr.item_id
       WHERE pr.product_id = $1
       ORDER BY i.name`,
      [productId],
    );
    res.json({ recipe: r.rows });
  } catch (e) {
    req.log.error({ err: e }, "Recipe load failed");
    res.status(500).json({ error: "تعذر تحميل مكونات الوجبة" });
  }
});

router.put("/admin/inventory/recipes/:productId", async (req, res) => {
  await ensureDatabaseSchema().catch(() => undefined);
  const auth = await isAdminOrStaffWithPermission(req, "inventory:write");
  if (!auth.ok) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  const productId = Number(req.params.productId);
  const ingredients = req.body?.ingredients;
  if (
    !Number.isInteger(productId) ||
    productId < 1 ||
    !Array.isArray(ingredients) ||
    ingredients.some(
      (x: { itemId?: unknown; quantity?: unknown }) =>
        !Number.isInteger(Number(x.itemId)) ||
        Number(x.itemId) < 1 ||
        !Number.isFinite(Number(x.quantity)) ||
        Number(x.quantity) <= 0,
    )
  ) {
    res.status(400).json({ error: "قائمة مكونات الوجبة غير صحيحة" });
    return;
  }

  const client = await pool.connect();
  try {
    await ensureDatabaseSchema();
    await client.query("BEGIN");
    const p = await client.query("SELECT id FROM restaurant_products WHERE id = $1", [productId]);
    if (!p.rowCount) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "الوجبة غير موجودة" });
      return;
    }
    await client.query("DELETE FROM product_recipes WHERE product_id = $1", [productId]);
    for (const x of ingredients as Array<{ itemId: number; quantity: number }>) {
      await client.query(
        "INSERT INTO product_recipes (product_id, item_id, quantity) VALUES ($1, $2, $3)",
        [productId, Number(x.itemId), Number(x.quantity)],
      );
    }
    await client.query("COMMIT");
    res.json({ success: true });
  } catch (e) {
    await client.query("ROLLBACK");
    req.log.error({ err: e }, "Recipe save failed");
    res.status(500).json({ error: "تعذر حفظ مكونات الوجبة" });
  } finally {
    client.release();
  }
});

router.get("/admin/inventory/profitability", async (req, res) => {
  await ensureDatabaseSchema().catch(() => undefined);
  const auth = await isAdminOrStaffWithPermission(req, "inventory:read");
  if (!auth.ok) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const result = await pool.query(
      `SELECT p.id, p.name, p.price,
              COALESCE(SUM(pr.quantity * i.unit_cost), 0)::int AS "unitCost",
              (p.price - COALESCE(SUM(pr.quantity * i.unit_cost), 0))::int AS "grossMargin",
              COUNT(pr.item_id)::int AS "recipeItems"
       FROM restaurant_products p
       LEFT JOIN product_recipes pr ON pr.product_id = p.id
       LEFT JOIN inventory_items i ON i.id = pr.item_id
       GROUP BY p.id, p.name, p.price
       ORDER BY p.name`,
    );
    res.json({ products: result.rows });
  } catch (e) {
    req.log.error({ err: e }, "Product profitability failed");
    res.status(500).json({ error: "تعذر حساب تكلفة وربحية الوجبات" });
  }
});

export default router;
