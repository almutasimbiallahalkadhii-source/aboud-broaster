import { pool } from "@workspace/db";
import { menuCatalog } from "./menu-catalog";

export const DEFAULT_DELIVERY_FEE = 500;

let activeBootstrap: Promise<void> | null = null;
let schemaReady = false;

function categoryForMenuKey(id: string): string {
  if (id.includes("broast")) return "broast";
  if (id.includes("grilled") || id.includes("rice")) return "grill";
  if (id.includes("shawarma") || id.includes("moka")) return "shawarma";
  if (id.includes("falafel") || id.includes("taameya")) return "falafel";
  if (id.includes("pizza") || id.includes("pie")) return "pizza";
  if (
    id.includes("juice") ||
    id.includes("mango") ||
    id.includes("strawberry") ||
    id.includes("lemon") ||
    id.includes("drink")
  ) {
    return "juice";
  }
  if (id.includes("burger") || id.includes("zinger")) return "burger";
  return "snacks";
}

async function runBootstrap(): Promise<void> {
  // Create tables in strict foreign-key dependency order (idempotent only).
  await pool.query(`
    CREATE TABLE IF NOT EXISTS restaurant_settings (
      id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      delivery_fee INTEGER NOT NULL DEFAULT 500 CHECK (delivery_fee >= 0),
      currency TEXT NOT NULL DEFAULT 'ر.ي',
      timezone TEXT NOT NULL DEFAULT 'Asia/Aden',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`INSERT INTO restaurant_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);
  try {
    await pool.query(`ALTER TABLE public.restaurant_settings ENABLE ROW LEVEL SECURITY`);
  } catch {
    // Non-owner roles can ignore RLS management errors safely.
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS restaurant_products (
      id BIGSERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'عام',
      description TEXT NOT NULL DEFAULT '',
      price INTEGER NOT NULL CHECK (price >= 0),
      stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
      image_url TEXT NOT NULL DEFAULT '',
      active BOOLEAN NOT NULL DEFAULT TRUE,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const count = await pool.query("SELECT COUNT(*)::int AS count FROM restaurant_products");
  if (Number(count.rows[0]?.count || 0) === 0) {
    for (const [key, product] of Object.entries(menuCatalog)) {
      await pool.query(
        `INSERT INTO restaurant_products (name, category, description, price, stock, image_url, active)
         VALUES ($1, $2, '', $3, 999, '', TRUE)`,
        [product.name, categoryForMenuKey(key), product.price],
      );
    }
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS restaurant_staff (
      id BIGSERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('manager','cashier','kitchen','delivery')),
      job_title TEXT NOT NULL DEFAULT 'موظف',
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(
    "ALTER TABLE restaurant_staff ADD COLUMN IF NOT EXISTS job_title TEXT NOT NULL DEFAULT 'موظف'",
  );

   await pool.query(`
    CREATE TABLE IF NOT EXISTS staff_roles (
      id BIGSERIAL PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      department TEXT NOT NULL DEFAULT 'general',
      description TEXT NOT NULL DEFAULT '',
      is_system BOOLEAN NOT NULL DEFAULT FALSE,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT staff_roles_code_check
        CHECK (code ~ '^[a-z0-9_-]{2,50}$')
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS staff_permissions (
      id BIGSERIAL PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      module TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS staff_role_permissions (
      role_id BIGINT NOT NULL REFERENCES staff_roles(id) ON DELETE CASCADE,
      permission_id BIGINT NOT NULL REFERENCES staff_permissions(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (role_id, permission_id)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS staff_role_assignments (
      id BIGSERIAL PRIMARY KEY,
      staff_id BIGINT NOT NULL UNIQUE REFERENCES restaurant_staff(id) ON DELETE CASCADE,
      role_id BIGINT NOT NULL REFERENCES staff_roles(id) ON DELETE RESTRICT,
      assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS staff_permission_overrides (
      id BIGSERIAL PRIMARY KEY,
      staff_id BIGINT NOT NULL REFERENCES restaurant_staff(id) ON DELETE CASCADE,
      permission_id BIGINT NOT NULL REFERENCES staff_permissions(id) ON DELETE CASCADE,
      effect TEXT NOT NULL CHECK (effect IN ('grant', 'deny')),
      reason TEXT NOT NULL DEFAULT '',
      expires_at TIMESTAMPTZ,
      created_by BIGINT REFERENCES restaurant_staff(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

    await pool.query(`
    ALTER TABLE staff_permission_overrides
      ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS revoked_reason TEXT;
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS staff_permission_overrides_active_idx
      ON staff_permission_overrides(staff_id, permission_id)
      WHERE revoked_at IS NULL;
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS staff_roles_name_idx ON staff_roles(name);
    CREATE INDEX IF NOT EXISTS staff_permissions_module_idx ON staff_permissions(module);
    CREATE INDEX IF NOT EXISTS staff_role_assignments_role_idx ON staff_role_assignments(role_id);
    CREATE INDEX IF NOT EXISTS staff_permission_overrides_staff_permission_idx
      ON staff_permission_overrides(staff_id, permission_id);
    CREATE INDEX IF NOT EXISTS staff_permission_overrides_expires_idx
      ON staff_permission_overrides(expires_at);
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS staff_sessions (
      id BIGSERIAL PRIMARY KEY,
      staff_id BIGINT NOT NULL REFERENCES restaurant_staff(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS staff_audit_log (
      id BIGSERIAL PRIMARY KEY,
      staff_id BIGINT REFERENCES restaurant_staff(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      details JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS staff_attendance (
      id BIGSERIAL PRIMARY KEY,
      staff_id BIGINT NOT NULL REFERENCES restaurant_staff(id) ON DELETE CASCADE,
      check_in TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      check_out TIMESTAMPTZ,
      note TEXT
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS hr_settings (
      id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      shift_start TIME NOT NULL DEFAULT '09:00',
      grace_minutes INTEGER NOT NULL DEFAULT 10 CHECK (grace_minutes BETWEEN 0 AND 180),
      work_days_per_month INTEGER NOT NULL DEFAULT 26 CHECK (work_days_per_month BETWEEN 1 AND 31),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query("INSERT INTO hr_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS restaurant_expenses (
      id BIGSERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'عام',
      amount INTEGER NOT NULL CHECK (amount > 0),
      notes TEXT NOT NULL DEFAULT '',
      expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS inventory_items (
      id BIGSERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      unit TEXT NOT NULL DEFAULT 'قطعة',
      quantity NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
      min_quantity NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (min_quantity >= 0),
      unit_cost INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS inventory_movements (
      id BIGSERIAL PRIMARY KEY,
      item_id BIGINT NOT NULL REFERENCES inventory_items(id),
      movement_type TEXT NOT NULL CHECK (movement_type IN ('in','out','adjustment')),
      quantity NUMERIC(12,3) NOT NULL CHECK (quantity >= 0),
      note TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS product_recipes (
      id BIGSERIAL PRIMARY KEY,
      product_id BIGINT NOT NULL REFERENCES restaurant_products(id) ON DELETE CASCADE,
      item_id BIGINT NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
      quantity NUMERIC(12,3) NOT NULL CHECK (quantity > 0),
      UNIQUE (product_id, item_id)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS order_inventory_deductions (
      order_id BIGINT NOT NULL,
      item_id BIGINT NOT NULL REFERENCES inventory_items(id),
      quantity NUMERIC(12,3) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (order_id, item_id)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS staff_payroll (
      id BIGSERIAL PRIMARY KEY,
      staff_id BIGINT NOT NULL REFERENCES restaurant_staff(id) ON DELETE RESTRICT,
      pay_month DATE NOT NULL,
      base_salary INTEGER NOT NULL CHECK (base_salary >= 0),
      bonuses INTEGER NOT NULL DEFAULT 0 CHECK (bonuses >= 0),
      deductions INTEGER NOT NULL DEFAULT 0 CHECK (deductions >= 0),
      advances INTEGER NOT NULL DEFAULT 0 CHECK (advances >= 0),
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid','paid')),
      paid_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (staff_id, pay_month)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS staff_payroll_transactions (
      id BIGSERIAL PRIMARY KEY,
      staff_id BIGINT NOT NULL REFERENCES restaurant_staff(id) ON DELETE RESTRICT,
      kind TEXT NOT NULL CHECK (kind IN ('advance','deduction','bonus')),
      amount INTEGER NOT NULL CHECK (amount > 0),
      note TEXT NOT NULL DEFAULT '',
      transaction_date DATE NOT NULL DEFAULT CURRENT_DATE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // Older databases created `orders` before driver assignment existed. Additive and
  // nullable, so existing rows are left untouched.
  await pool.query("ALTER TABLE IF EXISTS orders ADD COLUMN IF NOT EXISTS assigned_staff_id BIGINT");

   // Seed default system roles without overwriting customized role names.
  await pool.query(`
    INSERT INTO staff_roles (code, name, department, description, is_system, active)
    VALUES
      ('manager', 'Manager', 'management', 'Restaurant management', TRUE, TRUE),
      ('cashier', 'Cashier', 'sales', 'Cashier operations', TRUE, TRUE),
      ('kitchen', 'Kitchen', 'kitchen', 'Kitchen operations', TRUE, TRUE),
      ('delivery', 'Delivery', 'delivery', 'Delivery operations', TRUE, TRUE)
    ON CONFLICT (code) DO NOTHING
  `);

  // Seed the permissions currently used by the API.
  await pool.query(`
    INSERT INTO staff_permissions (code, name, module, description)
    VALUES
      ('orders:read', 'View orders', 'orders', 'View restaurant orders'),
      ('orders:update', 'Update orders', 'orders', 'Update order status'),
      ('products:read', 'View products', 'products', 'View products'),
      ('products:write', 'Manage products', 'products', 'Create and edit products'),
      ('inventory:read', 'View inventory', 'inventory', 'View inventory'),
      ('inventory:write', 'Manage inventory', 'inventory', 'Manage inventory'),
      ('finance:read', 'View finance', 'finance', 'View financial data'),
      ('staff:read', 'View staff', 'staff', 'View employee data'),
      ('hr:read', 'View HR', 'hr', 'View human resources data'),
      ('analytics:read', 'View analytics', 'analytics', 'View reports and analytics'),
      ('assistant:read', 'Use assistant', 'assistant', 'Use restaurant assistant'),
      ('settings:write', 'Manage settings', 'settings', 'Manage restaurant settings')
    ON CONFLICT (code) DO NOTHING
  `);

  // Assign the existing default permissions to each system role.
  await pool.query(`
    INSERT INTO staff_role_permissions (role_id, permission_id)
    SELECT r.id, p.id
    FROM (
      VALUES
        ('manager', 'orders:read'),
        ('manager', 'orders:update'),
        ('manager', 'products:read'),
        ('manager', 'products:write'),
        ('manager', 'inventory:read'),
        ('manager', 'inventory:write'),
        ('manager', 'finance:read'),
        ('manager', 'staff:read'),
        ('manager', 'hr:read'),
        ('manager', 'analytics:read'),
        ('manager', 'assistant:read'),
        ('manager', 'settings:write'),

        ('cashier', 'orders:read'),
        ('cashier', 'orders:update'),
        ('cashier', 'products:read'),

        ('kitchen', 'orders:read'),
        ('kitchen', 'orders:update'),
        ('kitchen', 'inventory:read'),

        ('delivery', 'orders:read'),
        ('delivery', 'orders:update')
    ) AS defaults(role_code, permission_code)
    JOIN staff_roles r ON r.code = defaults.role_code
    JOIN staff_permissions p ON p.code = defaults.permission_code
    ON CONFLICT (role_id, permission_id) DO NOTHING
  `);

  // Link existing employees to their current system roles.
  // Existing customized assignments are preserved.
  await pool.query(`
    INSERT INTO staff_role_assignments (staff_id, role_id)
    SELECT s.id, r.id
    FROM restaurant_staff s
    JOIN staff_roles r ON r.code = s.role
    WHERE s.role IN ('manager', 'cashier', 'kitchen', 'delivery')
    ON CONFLICT (staff_id) DO NOTHING
  `);

  schemaReady = true;
}

/**
 * Ensures all runtime tables exist in dependency order.
 * Unlike the previous route-local Promises, a failed attempt is NOT permanently cached.
 */
export async function ensureDatabaseSchema(): Promise<void> {
  if (schemaReady) return;
  if (!activeBootstrap) {
    activeBootstrap = runBootstrap().catch((error) => {
      activeBootstrap = null;
      throw error;
    });
  }
  await activeBootstrap;
}

export async function getDeliveryFee(): Promise<number> {
  try {
    const result = await pool.query(
      "SELECT delivery_fee FROM restaurant_settings WHERE id = 1 LIMIT 1",
    );
    const fee = Number(result.rows[0]?.delivery_fee);
    return Number.isInteger(fee) && fee >= 0 ? fee : DEFAULT_DELIVERY_FEE;
  } catch {
    return DEFAULT_DELIVERY_FEE;
  }
}
