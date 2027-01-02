import { useEffect, useState } from "react";
import {
  Users,
  UserPlus,
  RefreshCw,
  Clock3,
  UserCog,
  ShieldCheck,
  Plus,
  Save
} from "lucide-react";

type Role = "manager" | "cashier" | "kitchen" | "delivery";

type Staff = {
  id: number;
  name: string;
  username: string;
  role: Role;
  job_title: string;
  active: boolean;
  created_at: string;
};

type Attendance = {
  id: number;
  name: string;
  username: string;
  check_in: string;
  check_out: string | null;
  note: string | null;
};

type Permission = {
  id: number;
  code: string;
  name: string;
  module: string;
  description: string | null;
};

type PermissionOverride = {
  id: number;
  staff_id: number;
  permission_id: number;
  permission_code: string;
  effect: "grant" | "deny";
  reason: string;
  expires_at: string | null;
  created_at: string;
  revoked_at: string | null;
  revoked_reason: string | null;
};

type CustomRole = {
  id: number;
  code: string;
  name: string;
  department: string;
  description: string | null;
  active: boolean;
  permission_count: number;
  permission_ids: number[];
};

const roleNames: Record<Role, string> = {
  manager: "مدير النظام",
  cashier: "كاشير",
  kitchen: "المطبخ",
  delivery: "التوصيل"
};

const jobTitles = [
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
  "مسؤول الاستلام"
];

const moduleNames: Record<string, string> = {
  orders: "الطلبات",
  products: "المنتجات",
  inventory: "المخزون",
  finance: "المالية",
  staff: "الموظفون",
  hr: "الموارد البشرية",
  analytics: "التقارير والتحليلات",
  assistant: "المساعد",
  settings: "الإعدادات"
};

const fmt = (value: string) =>
  new Intl.DateTimeFormat("ar-YE", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(value));

export default function StaffPage() {
  const [key, setKey] = useState(
    () => sessionStorage.getItem("aboud-admin-key") || ""
  );

  const [keyInput, setKeyInput] = useState("");
  const [staff, setStaff] = useState<Staff[]>([]);
  const [attendance, setAttendance] = useState<Attendance[]>([]);
  const [roles, setRoles] = useState<CustomRole[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [employeeOverrides, setEmployeeOverrides] = useState<Record<number, PermissionOverride[]>>({});
  const [loadingOverrides, setLoadingOverrides] = useState<Record<number, boolean>>({});
  const [revokingOverride, setRevokingOverride] = useState<number | null>(null);

  const [tab, setTab] = useState<
    "staff" | "attendance" | "roles"
  >("staff");

  const [draft, setDraft] = useState({
    name: "",
    username: "",
    password: "",
    role: "cashier" as Role,
    jobTitle: "كاشير"
  });

  const [roleDraft, setRoleDraft] = useState({
    code: "",
    name: "",
    department: "general",
    description: ""
  });

  const [selectedRole, setSelectedRole] = useState<number | null>(null);
  const [selectedPermissions, setSelectedPermissions] = useState<number[]>([]);
  const [overrideDrafts, setOverrideDrafts] = useState<Record<number, {
    permissionId: string;
    effect: "grant" | "deny";
    reason: string;
    expiresAt: string;
  }>>({});


  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load(secret = key) {
    if (!secret) return;

    setBusy(true);
    setError("");

    try {
      const headers = { "x-admin-key": secret };

      const [
        staffResponse,
        attendanceResponse,
        rolesResponse
      ] = await Promise.all([
        fetch("/api/admin/staff", { headers }),
        fetch("/api/admin/staff/attendance", { headers }),
        fetch("/api/admin/staff/roles", { headers })
      ]);

      const staffData = await staffResponse.json();
      const attendanceData = await attendanceResponse.json();
      const rolesData = await rolesResponse.json();

      if (!staffResponse.ok) {
        throw new Error(staffData.error || "تعذر تحميل الموظفين");
      }

      if (!attendanceResponse.ok) {
        throw new Error(attendanceData.error || "تعذر تحميل الحضور");
      }

      if (!rolesResponse.ok) {
        throw new Error(rolesData.error || "تعذر تحميل الأدوار والصلاحيات");
      }

      setStaff(staffData.employees || []);
      setAttendance(attendanceData.attendance || []);
      setRoles(rolesData.roles || []);
      setPermissions(rolesData.permissions || []);

      setKey(secret);
      sessionStorage.setItem("aboud-admin-key", secret);
    } catch (e) {
      setError(e instanceof Error ? e.message : "حدث خطأ");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (key) void load(key);
  }, []);

  async function loadEmployeeOverrides(staffId: number) {
    setLoadingOverrides(current => ({ ...current, [staffId]: true }));
    try {
      const response = await fetch(`/api/admin/staff/${staffId}/overrides`, {
        headers: { "x-admin-key": key }
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "تعذر تحميل سجل تخصيص الصلاحيات");
      }
      setEmployeeOverrides(current => ({
        ...current,
        [staffId]: data.overrides || []
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "حدث خطأ أثناء تحميل سجل الصلاحيات");
    } finally {
      setLoadingOverrides(current => ({ ...current, [staffId]: false }));
    }
  }

  async function revokeEmployeeOverride(staffId: number, overrideId: number) {
    const reason = window.prompt("اكتب سبب إلغاء تخصيص الصلاحية:");
    if (reason === null) return;
    if (!reason.trim()) {
      setError("يجب كتابة سبب إلغاء التخصيص");
      return;
    }
    if (reason.trim().length > 500) {
      setError("سبب الإلغاء يجب ألا يتجاوز 500 حرف");
      return;
    }

    setRevokingOverride(overrideId);
    setError("");
    try {
      const response = await fetch(
        `/api/admin/staff/${staffId}/overrides/${overrideId}`,
        {
          method: "DELETE",
          headers: {
            "content-type": "application/json",
            "x-admin-key": key
          },
          body: JSON.stringify({ reason: reason.trim() })
        }
      );
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "تعذر إلغاء تخصيص الصلاحية");
      }
      await loadEmployeeOverrides(staffId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "حدث خطأ أثناء إلغاء التخصيص");
    } finally {
      setRevokingOverride(null);
    }
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");

    try {
      const response = await fetch("/api/admin/staff", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-admin-key": key
        },
        body: JSON.stringify(draft)
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "تعذر إنشاء حساب الموظف");
      }

      setDraft({
        name: "",
        username: "",
        password: "",
        role: "cashier",
        jobTitle: "كاشير"
      });

      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "حدث خطأ");
    } finally {
      setBusy(false);
    }
  }

  async function patch(
    id: number,
    body: {
      active?: boolean;
      role?: Role;
      jobTitle?: string;
    }
  ) {
    setError("");

    try {
      const response = await fetch(`/api/admin/staff/${id}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          "x-admin-key": key
        },
        body: JSON.stringify(body)
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "تعذر تعديل الموظف");
      }

      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "حدث خطأ");
    }
  }

  async function createRole(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");

    try {
      const response = await fetch("/api/admin/staff/roles", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-admin-key": key
        },
        body: JSON.stringify(roleDraft)
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "تعذر إنشاء الدور");
      }

      setRoleDraft({
        code: "",
        name: "",
        department: "general",
        description: ""
      });

      await load();

      if (data.role?.id) {
        setSelectedRole(data.role.id);
        setSelectedPermissions([]);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "حدث خطأ");
    } finally {
      setBusy(false);
    }
  }

  function selectRole(role: CustomRole) {
    setSelectedRole(role.id);
    setSelectedPermissions(role.permission_ids || []);
  }

  async function saveRolePermissions() {
    if (!selectedRole) {
      setError("اختر دوراً أولاً");
      return;
    }

    setBusy(true);
    setError("");

    try {
      const response = await fetch(
        `/api/admin/staff/roles/${selectedRole}/permissions`,
        {
          method: "PUT",
          headers: {
            "content-type": "application/json",
            "x-admin-key": key
          },
          body: JSON.stringify({
            permissionIds: selectedPermissions
          })
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "تعذر حفظ الصلاحيات");
      }

      await load();

      const updatedRole = roles.find(r => r.id === selectedRole);

      if (updatedRole) {
        setSelectedPermissions([...selectedPermissions]);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "حدث خطأ");
    } finally {
      setBusy(false);
    }
  }

  async function assignRole(staffId: number, roleId: number) {
    setError("");

    try {
      const response = await fetch(
        `/api/admin/staff/${staffId}/role`,
        {
          method: "PUT",
          headers: {
            "content-type": "application/json",
            "x-admin-key": key
          },
          body: JSON.stringify({ roleId })
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "تعذر تعيين الدور");
      }

      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "حدث خطأ");
    }
  }

  async function addEmployeeOverride(staffId: number) {
    const draft = overrideDrafts[staffId];

    if (!draft?.permissionId) {
      setError("اختر الصلاحية أولاً");
      return;
    }

    if (!draft.reason.trim()) {
      setError("اكتب سبب التخصيص");
      return;
    }

    let expiresAt: string | null = null;

    if (draft.expiresAt) {
      const parsedExpiry = new Date(draft.expiresAt);

      if (Number.isNaN(parsedExpiry.getTime()) || parsedExpiry.getTime() <= Date.now()) {
        setError("تاريخ الانتهاء يجب أن يكون في المستقبل");
        return;
      }

      expiresAt = parsedExpiry.toISOString();
    }

    setBusy(true);
    setError("");

    try {
      const response = await fetch(
        `/api/admin/staff/${staffId}/overrides`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-admin-key": key
          },
          body: JSON.stringify({
            permissionId: Number(draft.permissionId),
            effect: draft.effect,
            reason: draft.reason.trim(),
            expiresAt
          })
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "تعذر حفظ تخصيص الصلاحية");
      }

      setOverrideDrafts(current => ({
        ...current,
        [staffId]: {
          permissionId: "",
          effect: "grant",
          reason: "",
          expiresAt: ""
        }
      }));

      alert("تم حفظ تخصيص الصلاحية بنجاح");
      await loadEmployeeOverrides(staffId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "حدث خطأ");
    } finally {
      setBusy(false);
    }
  }

  function updateOverrideDraft(
    staffId: number,
    changes: Partial<{
      permissionId: string;
      effect: "grant" | "deny";
      reason: string;
      expiresAt: string;
    }>
  ) {
    setOverrideDrafts(current => ({
      ...current,
      [staffId]: {
        permissionId: current[staffId]?.permissionId || "",
        effect: current[staffId]?.effect || "grant",
        reason: current[staffId]?.reason || "",
        expiresAt: current[staffId]?.expiresAt || "",
        ...changes
      }
    }));
  }

  function togglePermission(id: number) {
    setSelectedPermissions(current =>
      current.includes(id)
        ? current.filter(x => x !== id)
        : [...current, id]
    );
  }

  if (!key) {
    return (
      <main className="admin-login" dir="rtl">
        <form
          className="admin-login-card"
          onSubmit={e => {
            e.preventDefault();
            void load(keyInput);
          }}
        >
          <div className="admin-brand-icon"><Users /></div>
          <h1>إدارة الموظفين</h1>
          <p>أدخل مفتاح المدير لإدارة الحسابات والحضور والصلاحيات.</p>

          <input
            type="password"
            value={keyInput}
            onChange={e => setKeyInput(e.target.value)}
            placeholder="مفتاح الإدارة"
          />

          <button disabled={!keyInput || busy}>
            دخول الإدارة
          </button>

          {error && <p className="admin-error">{error}</p>}
        </form>
      </main>
    );
  }

  const selectedRoleData = roles.find(r => r.id === selectedRole);

  const groupedPermissions = permissions.reduce<
    Record<string, Permission[]>
  >((groups, permission) => {
    const module = permission.module || "other";
    if (!groups[module]) groups[module] = [];
    groups[module].push(permission);
    return groups;
  }, {});

  return (
    <main className="admin-page" dir="rtl">
      <header className="admin-header">
        <div className="admin-header-inner">
          <div className="admin-brand">
            <div className="admin-brand-icon"><Users /></div>
            <div>
              <span>ABOUD BROASTER</span>
              <h1>الموظفون والحضور والصلاحيات</h1>
            </div>
          </div>

          <div className="admin-header-actions">
            <a className="admin-icon-button" href="/admin">
              لوحة الإدارة
            </a>

            <button
              className="admin-icon-button"
              onClick={() => void load()}
              disabled={busy}
            >
              <RefreshCw size={15} /> تحديث
            </button>
          </div>
        </div>
      </header>

      <div className="admin-content">
        <div className="admin-welcome">
          <div>
            <span className="admin-eyebrow">TEAM MANAGEMENT</span>
            <h2>فريق عبود بروستر</h2>
            <p>إدارة الموظفين والأدوار الوظيفية وصلاحيات الوصول.</p>
          </div>

          <div className="admin-date">
            {staff.length} موظف · {staff.filter(x => x.active).length} نشط
          </div>
        </div>

        {error && (
          <div className="admin-error admin-inline-error">{error}</div>
        )}

        <nav
          style={{
            display: "flex",
            gap: 10,
            marginBottom: 20,
            flexWrap: "wrap"
          }}
        >
          <button
            className={tab === "staff" ? "admin-primary" : "admin-icon-button"}
            onClick={() => setTab("staff")}
          >
            <UserCog size={16} /> الموظفون
          </button>

          <button
            className={tab === "attendance" ? "admin-primary" : "admin-icon-button"}
            onClick={() => setTab("attendance")}
          >
            <Clock3 size={16} /> الحضور والانصراف
          </button>

          <button
            className={tab === "roles" ? "admin-primary" : "admin-icon-button"}
            onClick={() => setTab("roles")}
          >
            <ShieldCheck size={16} /> الأدوار والصلاحيات
          </button>
        </nav>

        {tab === "staff" ? (
          <>
            <section className="admin-orders" style={{ marginBottom: 22 }}>
              <div className="admin-section-heading">
                <div>
                  <span className="admin-eyebrow">NEW TEAM MEMBER</span>
                  <h2>إضافة موظف</h2>
                </div>
              </div>

              <form className="product-form" onSubmit={create}>
                <label>
                  اسم الموظف
                  <input
                    required
                    minLength={2}
                    value={draft.name}
                    onChange={e => setDraft({ ...draft, name: e.target.value })}
                    placeholder="الاسم الكامل"
                  />
                </label>

                <label>
                  اسم المستخدم
                  <input
                    required
                    minLength={3}
                    value={draft.username}
                    onChange={e => setDraft({ ...draft, username: e.target.value })}
                    placeholder="مثال: ahmed01"
                    dir="ltr"
                  />
                </label>

                <label>
                  كلمة المرور
                  <input
                    required
                    minLength={10}
                    type="password"
                    value={draft.password}
                    onChange={e => setDraft({ ...draft, password: e.target.value })}
                    placeholder="10 أحرف على الأقل"
                  />
                </label>

                <label>
                  المسمى الوظيفي
                  <select
                    value={draft.jobTitle}
                    onChange={e => setDraft({ ...draft, jobTitle: e.target.value })}
                  >
                    {jobTitles.map(title => (
                      <option value={title} key={title}>{title}</option>
                    ))}
                  </select>
                </label>

                <label>
                  صلاحية الدخول الأساسية
                  <select
                    value={draft.role}
                    onChange={e => setDraft({ ...draft, role: e.target.value as Role })}
                  >
                    {Object.entries(roleNames).map(([value, name]) => (
                      <option value={value} key={value}>{name}</option>
                    ))}
                  </select>
                </label>

                <div className="product-wide product-form-actions">
                  <button className="admin-primary" disabled={busy}>
                    <UserPlus size={16} /> إنشاء حساب الموظف
                  </button>
                </div>
              </form>

              <p className="admin-footer">
                كلمات المرور تخزن مشفرة باستخدام scrypt. لا تشارك حساب المدير مع الموظفين.
              </p>
            </section>

            <section className="admin-orders">
              <div className="admin-section-heading">
                <div>
                  <span className="admin-eyebrow">TEAM DIRECTORY</span>
                  <h2>قائمة الموظفين</h2>
                </div>
              </div>

              <div className="product-grid">
                {staff.map(s => (
                  <article className="product-card" key={s.id}>
                    <div className="product-card-body">
                      <div className="product-card-top">
                        <strong>{s.name}</strong>
                        <span className={s.active ? "product-on" : "product-off"}>
                          {s.active ? "نشط" : "موقوف"}
                        </span>
                      </div>

                      <p dir="ltr" style={{ textAlign: "right", margin: "8px 0" }}>
                        @{s.username}
                      </p>

                      <label>
                        المسمى الوظيفي
                        <select
                          value={s.job_title || "كاشير"}
                          onChange={e => void patch(s.id, { jobTitle: e.target.value })}
                        >
                          {jobTitles.map(title => (
                            <option value={title} key={title}>{title}</option>
                          ))}
                        </select>
                      </label>

                      <label>
                        صلاحية الدخول الأساسية
                        <select
                          value={s.role}
                          onChange={e => void patch(s.id, { role: e.target.value as Role })}
                        >
                          {Object.entries(roleNames).map(([value, name]) => (
                            <option value={value} key={value}>{name}</option>
                          ))}
                        </select>
                      </label>

                      <label>
                        الدور الوظيفي المخصص
                        <select
                          defaultValue=""
                          onChange={e => {
                            if (e.target.value) {
                              void assignRole(s.id, Number(e.target.value));
                            }
                          }}
                        >
                          <option value="">اختر دوراً مخصصاً</option>
                          {roles.filter(r => r.active).map(role => (
                            <option value={role.id} key={role.id}>
                              {role.name}
                            </option>
                          ))}
                        </select>
                      </label>

                      <div
                        style={{
                          borderTop: "1px solid var(--admin-border, #ddd)",
                          marginTop: 18,
                          paddingTop: 16
                        }}
                      >
                        <h3 style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <ShieldCheck size={17} />
                          تخصيص صلاحيات الموظف
                        </h3>

                        <p style={{ fontSize: 13 }}>
                          يمكنك منح أو منع صلاحية لهذا الموظف بشكل مستقل عن صلاحيات دوره.
                        </p>

                        <label>
                          الصلاحية
                          <select
                            value={overrideDrafts[s.id]?.permissionId || ""}
                            onChange={e => updateOverrideDraft(s.id, {
                              permissionId: e.target.value
                            })}
                          >
                            <option value="">اختر الصلاحية</option>
                            {permissions.map(permission => (
                              <option value={permission.id} key={permission.id}>
                                {permission.name} ({permission.code})
                              </option>
                            ))}
                          </select>
                        </label>

                        <label>
                          نوع التخصيص
                          <select
                            value={overrideDrafts[s.id]?.effect || "grant"}
                            onChange={e => updateOverrideDraft(s.id, {
                              effect: e.target.value as "grant" | "deny"
                            })}
                          >
                            <option value="grant">منح الصلاحية</option>
                            <option value="deny">منع الصلاحية</option>
                          </select>
                        </label>

                        <label>
                          سبب التخصيص
                          <input
                            value={overrideDrafts[s.id]?.reason || ""}
                            onChange={e => updateOverrideDraft(s.id, {
                              reason: e.target.value
                            })}
                            placeholder="اكتب سبب منح أو منع الصلاحية"
                          />
                        </label>

                        <label>
                          تاريخ انتهاء الصلاحية
                          <input
                            type="datetime-local"
                            min={new Date(Date.now() + 60000).toISOString().slice(0, 16)}
                            value={overrideDrafts[s.id]?.expiresAt || ""}
                            onChange={e => updateOverrideDraft(s.id, {
                              expiresAt: e.target.value
                            })}
                          />
                        </label>

                        <small style={{ display: "block", marginTop: 6 }}>
                          اترك تاريخ الانتهاء فارغاً إذا أردت أن يكون التخصيص دائماً.
                        </small>

                        <button
                          type="button"
                          className="admin-primary"
                          style={{ marginTop: 12 }}
                          disabled={busy || !permissions.length}
                          onClick={() => void addEmployeeOverride(s.id)}
                        >
                          <Save size={15} /> حفظ تخصيص الصلاحية
                        </button>

                        <div style={{ marginTop: 18, borderTop: "1px solid var(--admin-border, #ddd)", paddingTop: 14 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                            <h4 style={{ margin: 0 }}>سجل تخصيصات الصلاحيات</h4>
                            <button
                              type="button"
                              className="admin-icon-button"
                              onClick={() => void loadEmployeeOverrides(s.id)}
                              disabled={loadingOverrides[s.id]}
                            >
                              <RefreshCw size={14} /> تحديث السجل
                            </button>
                          </div>

                          {loadingOverrides[s.id] ? (
                            <p>جارٍ تحميل سجل الصلاحيات...</p>
                          ) : (employeeOverrides[s.id] || []).length === 0 ? (
                            <p style={{ fontSize: 13 }}>لا توجد تخصيصات مسجلة لهذا الموظف.</p>
                          ) : (
                            <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
                              {(employeeOverrides[s.id] || []).map(item => {
                                const revoked = Boolean(item.revoked_at);
                                const expired = Boolean(item.expires_at && new Date(item.expires_at).getTime() <= Date.now());
                                return (
                                  <div
                                    key={item.id}
                                    style={{
                                      border: "1px solid var(--admin-border, #ddd)",
                                      borderRadius: 10,
                                      padding: 12,
                                      background: revoked || expired ? "rgba(120,120,120,.06)" : "transparent"
                                    }}
                                  >
                                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                                      <strong>{permissions.find(p => p.id === item.permission_id)?.name || item.permission_code}</strong>
                                      <span className={revoked || expired ? "product-off" : item.effect === "grant" ? "product-on" : "product-off"}>
                                        {revoked ? "ملغاة" : expired ? "منتهية" : item.effect === "grant" ? "ممنوحة" : "ممنوعة"}
                                      </span>
                                    </div>
                                    <p style={{ margin: "7px 0", fontSize: 13 }}>
                                      {item.effect === "grant" ? "منح الصلاحية" : "منع الصلاحية"} · {item.reason}
                                    </p>
                                    <small style={{ display: "block" }}>
                                      تاريخ الإضافة: {fmt(item.created_at)}
                                    </small>
                                    <small style={{ display: "block" }}>
                                      {item.expires_at ? `تنتهي: ${fmt(item.expires_at)}` : "دائمة حتى الإلغاء"}
                                    </small>
                                    {revoked && (
                                      <>
                                        <small style={{ display: "block", marginTop: 4 }}>
                                          تاريخ الإلغاء: {fmt(item.revoked_at!)}
                                        </small>
                                        <small style={{ display: "block" }}>
                                          سبب الإلغاء: {item.revoked_reason || "—"}
                                        </small>
                                      </>
                                    )}
                                    {!revoked && !expired && (
                                      <button
                                        type="button"
                                        style={{ marginTop: 10 }}
                                        disabled={revokingOverride === item.id}
                                        onClick={() => void revokeEmployeeOverride(s.id, item.id)}
                                      >
                                        {revokingOverride === item.id ? "جارٍ الإلغاء..." : "إلغاء هذا التخصيص"}
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="product-card-actions">
                        <button onClick={() => void patch(s.id, { active: !s.active })}>
                          {s.active ? "إيقاف الحساب" : "تفعيل الحساب"}
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>

              {!staff.length && (
                <div className="admin-empty">
                  <Users size={32} />
                  <p>لا يوجد موظفون بعد. أنشئ أول حساب من النموذج أعلاه.</p>
                </div>
              )}
            </section>
          </>
        ) : tab === "attendance" ? (
          <section className="admin-orders">
            <div className="admin-section-heading">
              <div>
                <span className="admin-eyebrow">ATTENDANCE LOG</span>
                <h2>سجل الحضور والانصراف</h2>
                <p>آخر 200 حركة مسجلة.</p>
              </div>
            </div>

            <div style={{ overflowX: "auto" }}>
              <table
                style={{
                  width: "100%",
                  minWidth: 600,
                  textAlign: "right",
                  borderCollapse: "collapse"
                }}
              >
                <thead>
                  <tr>
                    <th>الموظف</th>
                    <th>الحضور</th>
                    <th>الانصراف</th>
                    <th>الحالة</th>
                  </tr>
                </thead>

                <tbody>
                  {attendance.map(a => (
                    <tr key={a.id}>
                      <td style={{ padding: 12 }}>
                        {a.name}
                        <small style={{ display: "block" }}>@{a.username}</small>
                      </td>
                      <td>{fmt(a.check_in)}</td>
                      <td>{a.check_out ? fmt(a.check_out) : "—"}</td>
                      <td>
                        <span className={a.check_out ? "product-on" : "product-off"}>
                          {a.check_out ? "انصرف" : "على رأس العمل"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {!attendance.length && (
                <div className="admin-empty">
                  <Clock3 size={32} />
                  <p>لا توجد سجلات حضور حتى الآن.</p>
                </div>
              )}
            </div>
          </section>
        ) : (
          <>
            <section className="admin-orders" style={{ marginBottom: 22 }}>
              <div className="admin-section-heading">
                <div>
                  <span className="admin-eyebrow">CREATE CUSTOM ROLE</span>
                  <h2>إنشاء دور وظيفي جديد</h2>
                  <p>أنشئ وظيفة جديدة وحدد لها صلاحيات مستقلة.</p>
                </div>
              </div>

              <form className="product-form" onSubmit={createRole}>
                <label>
                  اسم الدور
                  <input
                    required
                    minLength={2}
                    value={roleDraft.name}
                    onChange={e => setRoleDraft({
                      ...roleDraft,
                      name: e.target.value
                    })}
                    placeholder="مثال: مشرف الصالة"
                  />
                </label>

                <label>
                  رمز الدور باللغة الإنجليزية
                  <input
                    required
                    minLength={2}
                    pattern="[a-z][a-z0-9_-]*"
                    dir="ltr"
                    value={roleDraft.code}
                    onChange={e => setRoleDraft({
                      ...roleDraft,
                      code: e.target.value.toLowerCase()
                    })}
                    placeholder="مثال: floor_supervisor"
                  />
                </label>

                <label>
                  القسم
                  <select
                    value={roleDraft.department}
                    onChange={e => setRoleDraft({
                      ...roleDraft,
                      department: e.target.value
                    })}
                  >
                    <option value="general">عام</option>
                    <option value="management">الإدارة</option>
                    <option value="finance">المالية</option>
                    <option value="kitchen">المطبخ</option>
                    <option value="delivery">التوصيل</option>
                    <option value="operations">التشغيل</option>
                    <option value="hr">الموارد البشرية</option>
                    <option value="inventory">المخزون</option>
                  </select>
                </label>

                <label>
                  وصف الدور
                  <input
                    value={roleDraft.description}
                    onChange={e => setRoleDraft({
                      ...roleDraft,
                      description: e.target.value
                    })}
                    placeholder="وصف مهام ومسؤوليات الوظيفة"
                  />
                </label>

                <div className="product-wide product-form-actions">
                  <button className="admin-primary" disabled={busy}>
                    <Plus size={16} /> إنشاء الدور
                  </button>
                </div>
              </form>
            </section>

            <section className="admin-orders" style={{ marginBottom: 22 }}>
              <div className="admin-section-heading">
                <div>
                  <span className="admin-eyebrow">CUSTOM ROLES</span>
                  <h2>الأدوار الوظيفية</h2>
                </div>
                <strong>{roles.length} دور</strong>
              </div>

              <div className="product-grid">
                {roles.map(role => (
                  <article className="product-card" key={role.id}>
                    <div className="product-card-body">
                      <div className="product-card-top">
                        <strong>{role.name}</strong>
                        <span className={role.active ? "product-on" : "product-off"}>
                          {role.active ? "نشط" : "موقوف"}
                        </span>
                      </div>

                      <p>{role.description || "لا يوجد وصف"}</p>

                      <p dir="ltr" style={{ textAlign: "right" }}>
                        {role.code}
                      </p>

                      <p>
                        القسم: {role.department}
                      </p>

                      <p>
                        عدد الصلاحيات: {role.permission_count || 0}
                      </p>

                      <button
                        className="admin-primary"
                        onClick={() => selectRole(role)}
                      >
                        <ShieldCheck size={15} /> إدارة الصلاحيات
                      </button>
                    </div>
                  </article>
                ))}
              </div>

              {!roles.length && (
                <div className="admin-empty">
                  <ShieldCheck size={32} />
                  <p>لا توجد أدوار حتى الآن.</p>
                </div>
              )}
            </section>

            {selectedRoleData && (
              <section className="admin-orders">
                <div className="admin-section-heading">
                  <div>
                    <span className="admin-eyebrow">ROLE PERMISSIONS</span>
                    <h2>صلاحيات: {selectedRoleData.name}</h2>
                    <p>
                      حدد ما يستطيع الموظف الوصول إليه وتنفيذه.
                    </p>
                  </div>
                </div>

                <div style={{ marginBottom: 16 }}>
                  <strong>
                    الصلاحيات المحددة: {selectedPermissions.length}
                  </strong>
                </div>

                {Object.entries(groupedPermissions).map(([module, items]) => (
                  <div
                    key={module}
                    style={{
                      border: "1px solid var(--admin-border, #ddd)",
                      borderRadius: 12,
                      padding: 16,
                      marginBottom: 14
                    }}
                  >
                    <h3 style={{ marginTop: 0 }}>
                      {moduleNames[module] || module}
                    </h3>

                    <div className="product-grid">
                      {items.map(permission => (
                        <label
                          key={permission.id}
                          className="product-card"
                          style={{
                            padding: 14,
                            display: "flex",
                            alignItems: "flex-start",
                            gap: 10,
                            cursor: "pointer"
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={selectedPermissions.includes(permission.id)}
                            onChange={() => togglePermission(permission.id)}
                          />

                          <span>
                            <strong>{permission.name}</strong>
                            <small style={{ display: "block", marginTop: 5 }}>
                              {permission.description || permission.code}
                            </small>
                            <small dir="ltr" style={{ display: "block" }}>
                              {permission.code}
                            </small>
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}

                {!permissions.length && (
                  <div className="admin-empty">
                    <ShieldCheck size={32} />
                    <p>لا توجد صلاحيات معرفة في النظام.</p>
                  </div>
                )}

                <div className="product-form-actions">
                  <button
                    className="admin-primary"
                    onClick={() => void saveRolePermissions()}
                    disabled={busy}
                  >
                    <Save size={16} /> حفظ صلاحيات الدور
                  </button>
                </div>
              </section>
            )}
          </>
        )}

        <footer className="admin-footer">
          إدارة الفريق · عبود بروستر
        </footer>
      </div>
    </main>
  );
}