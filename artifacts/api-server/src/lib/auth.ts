import { createHash, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import { pool } from "@workspace/db";

export const RESTAURANT_TIMEZONE = "Asia/Aden";

export const STAFF_ROLES = ["manager", "cashier", "kitchen", "delivery"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const JOB_TITLES = [
  "مدير المطعم",
  "نائب المدير",
  "مدير التشغيل",
  "مشرف الصالة",
  "كاشير",
  "محاسب",
  "مسؤول المشتريات",
  "أمين المخزن",
  "مراقب الجودة",
  "طباخ",
  "مساعد طباخ",
  "مسؤول البروست",
  "مسؤول الشواية",
  "مسؤول الشاورما",
  "مسؤول التجهيز والتغليف",
  "مندوب توصيل",
  "مشرف التوصيل",
  "مسؤول خدمة العملاء",
  "مسؤول الموارد البشرية",
  "مسؤول النظافة",
  "مسؤول التسويق",
  "مسؤول الاستلام",
] as const;

export const ROLE_PERMISSIONS: Record<StaffRole, string[]> = {
  manager: [
    "orders:read",
    "orders:update",
    "products:read",
    "products:write",
    "inventory:read",
    "inventory:write",
    "finance:read",
    "staff:read",
    "hr:read",
    "analytics:read",
    "assistant:read",
    "settings:write",
  ],
  cashier: ["orders:read", "orders:update", "products:read"],
  kitchen: ["orders:read", "orders:update", "inventory:read"],
  delivery: ["orders:read", "orders:update"],
};

export interface AuthenticatedStaff {
  id: number;
  name: string;
  username: string;
  role: StaffRole;
  job_title: string;
  permissions: string[];
}

export function timingSafeStringEqual(expected: string, actual: string): boolean {
  if (!expected || !actual) return false;
  // Hash both values to fixed-length digests so even length mismatch does not leak timing info.
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  const actualDigest = createHash("sha256").update(actual, "utf8").digest();
  return timingSafeEqual(expectedDigest, actualDigest);
}

export function isAdminAuthorized(req: Request): boolean {
  const configuredKey = process.env.ADMIN_API_KEY || "";
  const suppliedKey = req.header("x-admin-key") || "";
  return timingSafeStringEqual(configuredKey, suppliedKey);
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function extractBearerToken(req: Request): string {
  const header = req.header("authorization") || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

export async function getStaffPermissions(
  staffId: number,
  legacyRole: StaffRole,
): Promise<string[]> {
  const assignment = await pool.query(
    `SELECT r.id, r.active
     FROM staff_role_assignments a
     JOIN staff_roles r ON r.id = a.role_id
     WHERE a.staff_id = $1
     LIMIT 1`,
    [staffId],
  );

  let basePermissions: string[];

  if (!assignment.rowCount) {
    // الموظف الذي لا يملك دوراً مخصصاً يستخدم صلاحيات دوره القديم
    basePermissions = [...ROLE_PERMISSIONS[legacyRole]];
  } else {
    // الدور الموقوف لا يمنح صلاحيات
    if (!assignment.rows[0].active) {
      return [];
    }

    const rolePermissions = await pool.query(
      `SELECT p.code
       FROM staff_role_permissions rp
       JOIN staff_permissions p ON p.id = rp.permission_id
       WHERE rp.role_id = $1`,
      [assignment.rows[0].id],
    );

    basePermissions = rolePermissions.rows.map(
      (row) => String(row.code),
    );
  }

  // تحميل التخصيصات الفردية السارية
  const overrides = await pool.query(
    `SELECT p.code, o.effect
     FROM staff_permission_overrides o
     JOIN staff_permissions p ON p.id = o.permission_id
     WHERE o.staff_id = $1
       AND o.revoked_at IS NULL
       AND (o.expires_at IS NULL OR o.expires_at > NOW())`,
    [staffId],
  );

  const permissions = new Set<string>(basePermissions);

  // تطبيق المنح أولاً
  for (const item of overrides.rows) {
    if (item.effect === "grant") {
      permissions.add(String(item.code));
    }
  }

  // تطبيق المنع أخيراً حتى ينتصر عند التعارض
  for (const item of overrides.rows) {
    if (item.effect === "deny") {
      permissions.delete(String(item.code));
    }
  }

  return [...permissions];
}
export async function getStaffSession(req: Request): Promise<AuthenticatedStaff | null> {
  const token = extractBearerToken(req);
  if (!token) return null;

  const result = await pool.query(
    `SELECT s.id, s.name, s.username, s.role, COALESCE(s.job_title, 'موظف') AS job_title
     FROM restaurant_staff s
     JOIN staff_sessions x ON x.staff_id = s.id
     WHERE x.token_hash = $1
       AND x.expires_at > NOW()
       AND s.active = TRUE
     LIMIT 1`,
    [hashToken(token)],
  );

  const row = result.rows[0];
  if (!row || !STAFF_ROLES.includes(row.role as StaffRole)) {
    return null;
  }

   const role = row.role as StaffRole;
const permissions = await getStaffPermissions(Number(row.id), role);

return {
  id: Number(row.id),
  name: String(row.name),
  username: String(row.username),
  role,
  job_title: String(row.job_title || "موظف"),
  permissions,
};
}

export async function getStaffByRole(
  req: Request,
  allowedRoles: readonly StaffRole[],
): Promise<AuthenticatedStaff | null> {
  const staff = await getStaffSession(req);
  if (!staff || !allowedRoles.includes(staff.role)) {
    return null;
  }
  return staff;
}

export function hasPotentialAuthHeader(req: Request): boolean {
  return isAdminAuthorized(req) || Boolean(extractBearerToken(req));
}

export async function isAdminOrStaffWithPermission(
  req: Request,
  permission: string,
): Promise<{ ok: true; isAdmin: true; staff: null } | { ok: true; isAdmin: false; staff: AuthenticatedStaff } | { ok: false }> {
  if (isAdminAuthorized(req)) {
    return { ok: true, isAdmin: true, staff: null };
  }
  if (!extractBearerToken(req)) {
    return { ok: false };
  }
  const staff = await getStaffSession(req);
  if (staff && staff.permissions.includes(permission)) {
    return { ok: true, isAdmin: false, staff };
  }
  return { ok: false };
}

export function isValidDateString(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function isValidMonthString(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

export function isSafeImageUrl(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return true;
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (trimmed.length > 1000) return false;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function getRestaurantToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: RESTAURANT_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function getRestaurantMonth(): string {
  return getRestaurantToday().slice(0, 7);
}
