import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  date,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  unique,
  index,
} from "drizzle-orm/pg-core";

export const restaurantSettingsTable = pgTable(
  "restaurant_settings",
  {
    id: smallint("id").primaryKey().default(1),
    deliveryFee: integer("delivery_fee").notNull().default(500),
    currency: text("currency").notNull().default("ر.ي"),
    timezone: text("timezone").notNull().default("Asia/Aden"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    singletonCheck: check("restaurant_settings_singleton_check", sql`${table.id} = 1`),
    deliveryFeeCheck: check("restaurant_settings_delivery_fee_check", sql`${table.deliveryFee} >= 0`),
  }),
);

export const restaurantProductsTable = pgTable(
  "restaurant_products",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    name: text("name").notNull(),
    category: text("category").notNull().default("عام"),
    description: text("description").notNull().default(""),
    price: integer("price").notNull(),
    stock: integer("stock").notNull().default(0),
    imageUrl: text("image_url").notNull().default(""),
    active: boolean("active").notNull().default(true),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    priceCheck: check("restaurant_products_price_check", sql`${table.price} >= 0`),
    stockCheck: check("restaurant_products_stock_check", sql`${table.stock} >= 0`),
    activeCategoryIdx: index("restaurant_products_active_category_idx").on(table.active, table.category),
  }),
);

export const restaurantStaffTable = pgTable(
  "restaurant_staff",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    name: text("name").notNull(),
    username: text("username").notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    role: text("role").notNull(),
    jobTitle: text("job_title").notNull().default("موظف"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    roleCheck: check(
      "restaurant_staff_role_check",
      sql`${table.role} IN ('manager', 'cashier', 'kitchen', 'delivery')`,
    ),
  }),
);

export const staffSessionsTable = pgTable(
  "staff_sessions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    staffId: bigint("staff_id", { mode: "number" })
      .notNull()
      .references(() => restaurantStaffTable.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    staffIdIdx: index("staff_sessions_staff_id_idx").on(table.staffId),
    expiresAtIdx: index("staff_sessions_expires_at_idx").on(table.expiresAt),
  }),
);

export const staffAuditLogTable = pgTable("staff_audit_log", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  staffId: bigint("staff_id", { mode: "number" }).references(() => restaurantStaffTable.id, {
    onDelete: "set null",
  }),
  action: text("action").notNull(),
  details: jsonb("details").notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const staffAttendanceTable = pgTable(
  "staff_attendance",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    staffId: bigint("staff_id", { mode: "number" })
      .notNull()
      .references(() => restaurantStaffTable.id, { onDelete: "cascade" }),
    checkIn: timestamp("check_in", { withTimezone: true }).notNull().defaultNow(),
    checkOut: timestamp("check_out", { withTimezone: true }),
    note: text("note"),
  },
  (table) => ({
    staffCheckInIdx: index("staff_attendance_staff_check_in_idx").on(table.staffId, table.checkIn),
  }),
);

export const hrSettingsTable = pgTable(
  "hr_settings",
  {
    id: smallint("id").primaryKey().default(1),
    shiftStart: time("shift_start").notNull().default("09:00"),
    graceMinutes: integer("grace_minutes").notNull().default(10),
    workDaysPerMonth: integer("work_days_per_month").notNull().default(26),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    singletonCheck: check("hr_settings_singleton_check", sql`${table.id} = 1`),
    graceCheck: check("hr_settings_grace_check", sql`${table.graceMinutes} BETWEEN 0 AND 180`),
    workDaysCheck: check("hr_settings_work_days_check", sql`${table.workDaysPerMonth} BETWEEN 1 AND 31`),
  }),
);

export const restaurantExpensesTable = pgTable(
  "restaurant_expenses",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    title: text("title").notNull(),
    category: text("category").notNull().default("عام"),
    amount: integer("amount").notNull(),
    notes: text("notes").notNull().default(""),
    expenseDate: date("expense_date").notNull().default(sql`CURRENT_DATE`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    amountCheck: check("restaurant_expenses_amount_check", sql`${table.amount} > 0`),
    expenseDateIdx: index("restaurant_expenses_date_idx").on(table.expenseDate),
  }),
);

export const inventoryItemsTable = pgTable(
  "inventory_items",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    name: text("name").notNull(),
    unit: text("unit").notNull().default("قطعة"),
    quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull().default("0"),
    minQuantity: numeric("min_quantity", { precision: 12, scale: 3 }).notNull().default("0"),
    unitCost: integer("unit_cost").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    qtyCheck: check("inventory_items_qty_check", sql`${table.quantity} >= 0`),
    minQtyCheck: check("inventory_items_min_qty_check", sql`${table.minQuantity} >= 0`),
    unitCostCheck: check("inventory_items_unit_cost_check", sql`${table.unitCost} >= 0`),
  }),
);

export const inventoryMovementsTable = pgTable(
  "inventory_movements",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    itemId: bigint("item_id", { mode: "number" })
      .notNull()
      .references(() => inventoryItemsTable.id),
    movementType: text("movement_type").notNull(),
    quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
    note: text("note").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    typeCheck: check(
      "inventory_movements_type_check",
      sql`${table.movementType} IN ('in', 'out', 'adjustment')`,
    ),
    qtyCheck: check("inventory_movements_qty_check", sql`${table.quantity} >= 0`),
    itemIdx: index("inventory_movements_item_id_idx").on(table.itemId),
  }),
);

export const productRecipesTable = pgTable(
  "product_recipes",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    productId: bigint("product_id", { mode: "number" })
      .notNull()
      .references(() => restaurantProductsTable.id, { onDelete: "cascade" }),
    itemId: bigint("item_id", { mode: "number" })
      .notNull()
      .references(() => inventoryItemsTable.id, { onDelete: "cascade" }),
    quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
  },
  (table) => ({
    qtyCheck: check("product_recipes_qty_check", sql`${table.quantity} > 0`),
    uniqueProductItem: unique("product_recipes_product_item_unique").on(table.productId, table.itemId),
  }),
);

export const orderInventoryDeductionsTable = pgTable(
  "order_inventory_deductions",
  {
    orderId: bigint("order_id", { mode: "number" }).notNull(),
    itemId: bigint("item_id", { mode: "number" })
      .notNull()
      .references(() => inventoryItemsTable.id),
    quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.orderId, table.itemId] }),
  }),
);

export const staffPayrollTable = pgTable(
  "staff_payroll",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    staffId: bigint("staff_id", { mode: "number" })
      .notNull()
      .references(() => restaurantStaffTable.id, { onDelete: "restrict" }),
    payMonth: date("pay_month").notNull(),
    baseSalary: integer("base_salary").notNull(),
    bonuses: integer("bonuses").notNull().default(0),
    deductions: integer("deductions").notNull().default(0),
    advances: integer("advances").notNull().default(0),
    notes: text("notes").notNull().default(""),
    status: text("status").notNull().default("unpaid"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    uniqueStaffMonth: unique("staff_payroll_staff_month_unique").on(table.staffId, table.payMonth),
    statusCheck: check("staff_payroll_status_check", sql`${table.status} IN ('unpaid', 'paid')`),
  }),
);

export const staffPayrollTransactionsTable = pgTable(
  "staff_payroll_transactions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    staffId: bigint("staff_id", { mode: "number" })
      .notNull()
      .references(() => restaurantStaffTable.id, { onDelete: "restrict" }),
    kind: text("kind").notNull(),
    amount: integer("amount").notNull(),
    note: text("note").notNull().default(""),
    transactionDate: date("transaction_date").notNull().default(sql`CURRENT_DATE`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    kindCheck: check(
      "staff_payroll_tx_kind_check",
      sql`${table.kind} IN ('advance', 'deduction', 'bonus')`,
    ),
    amountCheck: check("staff_payroll_tx_amount_check", sql`${table.amount} > 0`),
    txDateIdx: index("staff_payroll_tx_date_idx").on(table.transactionDate),
  }),
);
