import { Router, type IRouter } from "express";
import { pool } from "@workspace/db";
import { isAdminOrStaffWithPermission, isSafeImageUrl } from "../lib/auth";
import { ensureDatabaseSchema } from "../lib/db-bootstrap";

const router: IRouter = Router();

// Public storefront feed: only active products are visible to customers.
router.get("/products", async (_req, res) => {
  try {
    await ensureDatabaseSchema();
    const result = await pool.query(
      'SELECT id, name, category, description, price, image_url AS "imageUrl" FROM restaurant_products WHERE active = TRUE ORDER BY category, name',
    );
    res.setHeader("Cache-Control", "no-store");
    res.json({ products: result.rows });
  } catch {
    res.status(500).json({ error: "تعذر تحميل قائمة الطعام" });
  }
});

router.get("/admin/products", async (req, res) => {
  await ensureDatabaseSchema().catch(() => undefined);
  const auth = await isAdminOrStaffWithPermission(req, "products:read");
  if (!auth.ok) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const result = await pool.query(
      'SELECT id, name, category, description, price, stock, image_url AS "imageUrl", active FROM restaurant_products ORDER BY id DESC',
    );
    res.json({ products: result.rows });
  } catch (e) {
    req.log.error({ err: e }, "Products load failed");
    res.status(500).json({ error: "تعذر تحميل المنتجات" });
  }
});

router.post("/admin/products", async (req, res) => {
  await ensureDatabaseSchema().catch(() => undefined);
  const auth = await isAdminOrStaffWithPermission(req, "products:write");
  if (!auth.ok) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  const { name, category = "عام", description = "", price, stock = 0, imageUrl = "", active = true } =
    req.body ?? {};
  if (
    typeof name !== "string" ||
    !name.trim() ||
    !Number.isInteger(Number(price)) ||
    Number(price) < 0 ||
    !Number.isInteger(Number(stock)) ||
    Number(stock) < 0 ||
    !isSafeImageUrl(imageUrl)
  ) {
    res.status(400).json({ error: "أدخل اسم المنتج وسعراً ومخزوناً ورابط صورة صحيحين" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const r = await pool.query(
      `INSERT INTO restaurant_products (name, category, description, price, stock, image_url, active)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, name, category, description, price, stock, image_url AS "imageUrl", active`,
      [
        name.trim().slice(0, 120),
        String(category || "عام").trim().slice(0, 80),
        String(description || "").trim().slice(0, 500),
        Number(price),
        Number(stock),
        String(imageUrl || "").trim(),
        Boolean(active),
      ],
    );
    res.status(201).json(r.rows[0]);
  } catch (e) {
    req.log.error({ err: e }, "Product create failed");
    res.status(500).json({ error: "تعذر حفظ المنتج" });
  }
});

router.patch("/admin/products/:id", async (req, res) => {
  await ensureDatabaseSchema().catch(() => undefined);
  const auth = await isAdminOrStaffWithPermission(req, "products:write");
  if (!auth.ok) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  const id = Number(req.params.id);
  const { name, category, description, price, stock, imageUrl, active } = req.body ?? {};
  if (
    !Number.isInteger(id) ||
    id < 1 ||
    typeof name !== "string" ||
    !name.trim() ||
    !Number.isInteger(Number(price)) ||
    Number(price) < 0 ||
    !Number.isInteger(Number(stock)) ||
    Number(stock) < 0 ||
    !isSafeImageUrl(imageUrl)
  ) {
    res.status(400).json({ error: "بيانات المنتج غير صحيحة" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const r = await pool.query(
      `UPDATE restaurant_products
       SET name = $1, category = $2, description = $3, price = $4, stock = $5, image_url = $6, active = $7, updated_at = NOW()
       WHERE id = $8
       RETURNING id, name, category, description, price, stock, image_url AS "imageUrl", active`,
      [
        name.trim().slice(0, 120),
        String(category || "عام").trim().slice(0, 80),
        String(description || "").trim().slice(0, 500),
        Number(price),
        Number(stock),
        String(imageUrl || "").trim(),
        Boolean(active),
        id,
      ],
    );
    if (!r.rowCount) {
      res.status(404).json({ error: "المنتج غير موجود" });
      return;
    }
    res.json(r.rows[0]);
  } catch (e) {
    req.log.error({ err: e }, "Product update failed");
    res.status(500).json({ error: "تعذر تحديث المنتج" });
  }
});

router.delete("/admin/products/:id", async (req, res) => {
  await ensureDatabaseSchema().catch(() => undefined);
  const auth = await isAdminOrStaffWithPermission(req, "products:write");
  if (!auth.ok) {
    res.status(401).json({ error: "غير مصرح بالدخول" });
    return;
  }
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    res.status(400).json({ error: "رقم المنتج غير صحيح" });
    return;
  }
  try {
    await ensureDatabaseSchema();
    const r = await pool.query("DELETE FROM restaurant_products WHERE id = $1", [id]);
    if (!r.rowCount) {
      res.status(404).json({ error: "المنتج غير موجود" });
      return;
    }
    res.json({ success: true });
  } catch (e) {
    req.log.error({ err: e }, "Product delete failed");
    res.status(500).json({ error: "تعذر حذف المنتج" });
  }
});

export default router;
