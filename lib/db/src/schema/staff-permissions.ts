import { sql } from "drizzle-orm";
import {
  bigserial,
  bigint,
  boolean,
  check,
  pgTable,
  primaryKey,
  text,
  timestamp,
  index,
} from "drizzle-orm/pg-core";
import { restaurantStaffTable } from "./restaurant";

export const staffRolesTable = pgTable(
  "staff_roles",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    code: text("code").notNull().unique(),
    name: text("name").notNull(),
    department: text("department").notNull().default("general"),
    description: text("description").notNull().default(""),
    isSystem: boolean("is_system").notNull().default(false),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    codeCheck: check(
      "staff_roles_code_check",
      sql`${table.code} ~ '^[a-z0-9_-]{2,50}$'`,
    ),
    nameIdx: index("staff_roles_name_idx").on(table.name),
  }),
);

export const staffPermissionsTable = pgTable(
  "staff_permissions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    code: text("code").notNull().unique(),
    name: text("name").notNull(),
    module: text("module").notNull(),
    description: text("description").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    moduleIdx: index("staff_permissions_module_idx").on(table.module),
  }),
);

export const staffRolePermissionsTable = pgTable(
  "staff_role_permissions",
  {
    roleId: bigint("role_id", { mode: "number" })
      .notNull()
      .references(() => staffRolesTable.id, { onDelete: "cascade" }),
    permissionId: bigint("permission_id", { mode: "number" })
      .notNull()
      .references(() => staffPermissionsTable.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.roleId, table.permissionId] }),
  }),
);

export const staffRoleAssignmentsTable = pgTable(
  "staff_role_assignments",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    staffId: bigint("staff_id", { mode: "number" })
      .notNull()
      .references(() => restaurantStaffTable.id, { onDelete: "cascade" })
      .unique(),
    roleId: bigint("role_id", { mode: "number" })
      .notNull()
      .references(() => staffRolesTable.id, { onDelete: "restrict" }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    roleIdx: index("staff_role_assignments_role_idx").on(table.roleId),
  }),
);

export const staffPermissionOverridesTable = pgTable(
  "staff_permission_overrides",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    staffId: bigint("staff_id", { mode: "number" })
      .notNull()
      .references(() => restaurantStaffTable.id, { onDelete: "cascade" }),
    permissionId: bigint("permission_id", { mode: "number" })
      .notNull()
      .references(() => staffPermissionsTable.id, { onDelete: "cascade" }),
    effect: text("effect").notNull(),
    reason: text("reason").notNull().default(""),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdBy: bigint("created_by", { mode: "number" })
      .references(() => restaurantStaffTable.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedReason: text("revoked_reason"),
  },
  (table) => ({
    effectCheck: check(
      "staff_permission_overrides_effect_check",
      sql`${table.effect} IN ('grant', 'deny')`,
    ),
    staffPermissionIdx: index("staff_permission_overrides_staff_permission_idx").on(
      table.staffId,
      table.permissionId,
    ),
    expiresIdx: index("staff_permission_overrides_expires_idx").on(table.expiresAt),
    activeIdx: index("staff_permission_overrides_active_idx")
      .on(table.staffId, table.permissionId)
      .where(sql`${table.revokedAt} IS NULL`),
  }),
);
