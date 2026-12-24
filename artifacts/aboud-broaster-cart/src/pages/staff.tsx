

import { useEffect, useState } from "react";
import {
  Users, UserPlus, RefreshCw, Clock3, UserCog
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
  const [tab, setTab] = useState<"staff" | "attendance">("staff");
  const [draft, setDraft] = useState({
    name: "",
    username: "",
    password: "",
    role: "cashier" as Role,
    jobTitle: "كاشير"
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load(secret = key) {
    if (!secret) return;

    setBusy(true);
    setError("");

    try {
      const headers = { "x-admin-key": secret };

      const [staffResponse, attendanceResponse] = await Promise.all([
        fetch("/api/admin/staff", { headers }),
        fetch("/api/admin/staff/attendance", { headers })
      ]);

      const staffData = await staffResponse.json();
      const attendanceData = await attendanceResponse.json();

      if (!staffResponse.ok) {
        throw new Error(staffData.error || "تعذر تحميل الموظفين");
      }

      if (!attendanceResponse.ok) {
        throw new Error(attendanceData.error || "تعذر تحميل الحضور");
      }

      setStaff(staffData.employees || []);
      setAttendance(attendanceData.attendance || []);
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

  if (!key) {
    return (
      <main className="admin-login" dir="rtl">
        <form
          className="admin-login-card"
          onSubmit={(e) => {
            e.preventDefault();
            void load(keyInput);
          }}
        >
          <div className="admin-brand-icon"><Users /></div>
          <h1>إدارة الموظفين</h1>
          <p>أدخل مفتاح المدير لإدارة الحسابات والحضور.</p>
          <input
            type="password"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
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

  return (
    <main className="admin-page" dir="rtl">
      <header className="admin-header">
        <div className="admin-header-inner">
          <div className="admin-brand">
            <div className="admin-brand-icon"><Users /></div>
            <div>
              <span>ABOUD BROASTER</span>
              <h1>الموظفون والحضور</h1>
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
            <p>أنشئ حسابات مستقلة وتابع الحضور والانصراف.</p>
          </div>
          <div className="admin-date">
            {staff.length} موظف · {staff.filter(x => x.active).length} نشط
          </div>
        </div>

        {error && (
          <div className="admin-error admin-inline-error">{error}</div>
        )}

        <nav style={{ display: "flex", gap: 10, marginBottom: 20, flexWrap: "wrap" }}>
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
                  صلاحية الدخول إلى النظام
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
                        صلاحية النظام
                        <select
                          value={s.role}
                          onChange={e => void patch(s.id, { role: e.target.value as Role })}
                        >
                          {Object.entries(roleNames).map(([value, name]) => (
                            <option value={value} key={value}>{name}</option>
                          ))}
                        </select>
                      </label>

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
        ) : (
          <section className="admin-orders">
            <div className="admin-section-heading">
              <div>
                <span className="admin-eyebrow">ATTENDANCE LOG</span>
                <h2>سجل الحضور والانصراف</h2>
                <p>آخر 200 حركة مسجلة.</p>
              </div>
            </div>

            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", minWidth: 600, textAlign: "right", borderCollapse: "collapse" }}>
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
        )}

        <footer className="admin-footer">
          إدارة الفريق · عبود بروستر
        </footer>
      </div>
    </main>
  );
}
 
