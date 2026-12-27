
-- ============================================================================
-- Aboud Broaster — Production Schema Hardening & Supabase RLS Migration
-- ============================================================================
-- IMPORTANT:
--   Prepared for review. Do not execute before reviewing the migration
--   and confirming that a full database backup is available.
--   Existing business data is preserved. No tables or business records
--   are intentionally deleted.
-- ============================================================================

BEGIN;


-- 1. Restaurant settings
CREATE TABLE IF NOT EXISTS public.restaurant_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1,
  delivery_fee INTEGER NOT NULL DEFAULT 500,
  currency TEXT NOT NULL DEFAULT 'ر.ي',
  timezone TEXT NOT NULL DEFAULT 'Asia/Aden',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT restaurant_settings_singleton_check
    CHECK (id = 1),

  CONSTRAINT restaurant_settings_delivery_fee_check
    CHECK (delivery_fee >= 0)
);

INSERT INTO public.restaurant_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

-- 2. HR settings
CREATE TABLE IF NOT EXISTS public.hr_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1,
  shift_start TIME NOT NULL DEFAULT '09:00',
  grace_minutes INTEGER NOT NULL DEFAULT 10,
  work_days_per_month INTEGER NOT NULL DEFAULT 26,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT hr_settings_singleton_check
    CHECK (id = 1),

  CONSTRAINT hr_settings_grace_check
    CHECK (grace_minutes BETWEEN 0 AND 180),

  CONSTRAINT hr_settings_work_days_check
    CHECK (work_days_per_month BETWEEN 1 AND 31)
);

INSERT INTO public.hr_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;


-- 3. Add driver assignment column
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS assigned_staff_id BIGINT
  REFERENCES public.restaurant_staff(id)
  ON DELETE SET NULL;


-- 4. Fix default order status
ALTER TABLE public.orders
  ALTER COLUMN status SET DEFAULT 'received';


-- 5. Add order status constraint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'orders_status_check'
      AND conrelid = 'public.orders'::regclass
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_status_check
      CHECK (
        status IN (
          'received',
          'preparing',
          'ready',
          'sending',
          'delivered',
          'cancelled',
          'failed',
          'unknown'
        )
      )
      NOT VALID;
  END IF;
END $$;


-- 6. Allow zero quantity in inventory movements
ALTER TABLE public.inventory_movements
  DROP CONSTRAINT IF EXISTS inventory_movements_quantity_check;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'inventory_movements_qty_nonneg_check'
      AND conrelid = 'public.inventory_movements'::regclass
  ) THEN
    ALTER TABLE public.inventory_movements
      ADD CONSTRAINT inventory_movements_qty_nonneg_check
      CHECK (quantity >= 0)
      NOT VALID;
  END IF;
END $$;

-- 7. Performance indexes
CREATE INDEX IF NOT EXISTS orders_status_idx
  ON public.orders (status);

CREATE INDEX IF NOT EXISTS orders_created_at_idx
  ON public.orders (created_at DESC);

CREATE INDEX IF NOT EXISTS orders_customer_phone_idx
  ON public.orders (customer_phone);

CREATE INDEX IF NOT EXISTS orders_assigned_staff_id_idx
  ON public.orders (assigned_staff_id);

CREATE INDEX IF NOT EXISTS restaurant_products_active_category_idx
  ON public.restaurant_products (active, category);

CREATE INDEX IF NOT EXISTS staff_sessions_staff_id_idx
  ON public.staff_sessions (staff_id);

CREATE INDEX IF NOT EXISTS staff_sessions_expires_at_idx
  ON public.staff_sessions (expires_at);

CREATE INDEX IF NOT EXISTS staff_attendance_staff_check_in_idx
  ON public.staff_attendance (staff_id, check_in DESC);

CREATE INDEX IF NOT EXISTS restaurant_expenses_date_idx
  ON public.restaurant_expenses (expense_date DESC);

CREATE INDEX IF NOT EXISTS inventory_movements_item_id_idx
  ON public.inventory_movements (item_id);

CREATE INDEX IF NOT EXISTS staff_payroll_tx_date_idx
  ON public.staff_payroll_transactions (transaction_date DESC);


-- 8. Enable Row Level Security
-- The Express backend uses the privileged PostgreSQL role.
-- Verify its privileges before relying on RLS bypass.

ALTER TABLE public.order_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hr_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_recipes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_inventory_deductions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_payroll ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_payroll_transactions ENABLE ROW LEVEL SECURITY;


-- 9. Revoke direct table access from Supabase API roles
REVOKE ALL ON TABLE
  public.order_counters,
  public.orders,
  public.restaurant_settings,
  public.restaurant_products,
  public.restaurant_staff,
  public.staff_sessions,
  public.staff_audit_log,
  public.staff_attendance,
  public.hr_settings,
  public.restaurant_expenses,
  public.inventory_items,
  public.inventory_movements,
  public.product_recipes,
  public.order_inventory_deductions,
  public.staff_payroll,
  public.staff_payroll_transactions
FROM anon, authenticated;


COMMIT;


-- ============================================================================
-- OPTIONAL VALIDATION
-- Run these only after checking existing records for invalid values.
-- ============================================================================
--
-- ALTER TABLE public.orders
--   VALIDATE CONSTRAINT orders_status_check;
--
-- ALTER TABLE public.inventory_movements
--   VALIDATE CONSTRAINT inventory_movements_qty_nonneg_check;
