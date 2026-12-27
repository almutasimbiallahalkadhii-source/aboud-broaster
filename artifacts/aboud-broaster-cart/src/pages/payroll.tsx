import { useEffect, useState } from 'react';
import { ArrowRight, Banknote, CalendarDays, CheckCircle, Plus, Wallet } from 'lucide-react';
import { formatMoney, getAdminKey, getYemenMonth, getYemenToday, setAdminKey } from '@/lib/auth-storage';

type Employee = { id: number; name: string; username: string; role: string; active: boolean };
type Pay = {
  id: number;
  staffId: number;
  name: string;
  role: string;
  baseSalary: number;
  bonuses: number;
  deductions: number;
  advances: number;
  net: number;
  status: 'paid' | 'unpaid';
  paidAt?: string;
};
type PayrollTx = {
  id: number;
  staffId: number;
  name: string;
  kind: 'advance' | 'deduction' | 'bonus';
  amount: number;
  note: string;
  date: string;
};
type Data = {
  employees: Employee[];
  payroll: Pay[];
  totals: { gross: number; deductions: number; net: number; paid: number; unpaid: number };
};

const roles: Record<string, string> = {
  manager: 'مدير',
  cashier: 'كاشير',
  kitchen: 'مطبخ',
  delivery: 'توصيل',
};

const txKinds: Record<PayrollTx['kind'], string> = {
  advance: 'سلفة',
  deduction: 'خصم',
  bonus: 'مكافأة',
};

export default function PayrollPage() {
  const [key, setKey] = useState(() => getAdminKey());
  const [input, setInput] = useState('');
  const [month, setMonth] = useState(() => getYemenMonth());
  const [data, setData] = useState<Data | null>(null);
  const [transactions, setTransactions] = useState<PayrollTx[]>([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);

  const [staffId, setStaffId] = useState('');
  const [base, setBase] = useState('');
  const [bonus, setBonus] = useState('0');
  const [deduction, setDeduction] = useState('0');
  const [advance, setAdvance] = useState('0');
  const [notes, setNotes] = useState('');

  const [txStaffId, setTxStaffId] = useState('');
  const [txKind, setTxKind] = useState<PayrollTx['kind']>('advance');
  const [txAmount, setTxAmount] = useState('');
  const [txDate, setTxDate] = useState(() => getYemenToday());
  const [txNote, setTxNote] = useState('');

  async function load(secret = key) {
    if (!secret) return;
    setBusy(true);
    setError('');
    try {
      const headers = { 'x-admin-key': secret };
      const [payRes, txRes] = await Promise.all([
        fetch(`/api/admin/payroll?month=${month}`, { headers }),
        fetch(`/api/admin/payroll/transactions?month=${month}`, { headers }),
      ]);
      const j = await payRes.json().catch(() => ({}));
      if (!payRes.ok) throw new Error(j.error || 'تعذر التحميل');
      const txData = await txRes.json().catch(() => ({ transactions: [] }));

      setData(j);
      setTransactions(Array.isArray(txData.transactions) ? txData.transactions : []);
      setKey(secret);
      setAdminKey(secret);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ');
      setData(null);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (key) void load(key);
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      const r = await fetch('/api/admin/payroll', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-admin-key': key },
        body: JSON.stringify({
          staffId: Number(staffId),
          month,
          baseSalary: Number(base),
          bonuses: Number(bonus),
          deductions: Number(deduction),
          advances: Number(advance),
          notes,
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'تعذر الحفظ');
      setBase('');
      setBonus('0');
      setDeduction('0');
      setAdvance('0');
      setNotes('');
      setSuccess('تم حفظ مسير الراتب بنجاح.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ');
    }
  }

  async function saveTransaction(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      const r = await fetch('/api/admin/payroll/transactions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-admin-key': key },
        body: JSON.stringify({
          staffId: Number(txStaffId),
          kind: txKind,
          amount: Number(txAmount),
          transactionDate: txDate,
          note: txNote,
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'تعذر تسجيل الحركة');
      setTxAmount('');
      setTxNote('');
      setSuccess('تم تسجيل حركة الراتب بنجاح.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ');
    }
  }

  async function markPaid(id: number) {
    if (!confirm('تأكيد صرف الراتب؟ لا يمكن تعديله بعد تسجيل الصرف.')) return;
    try {
      const r = await fetch(`/api/admin/payroll/${id}/pay`, {
        method: 'PATCH',
        headers: { 'x-admin-key': key },
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'تعذر تسجيل الصرف');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ');
    }
  }

  if (!key || !data) {
    return (
      <main className="admin-login" dir="rtl">
        <form
          className="admin-login-card"
          onSubmit={(e) => {
            e.preventDefault();
            void load(input);
          }}
        >
          <div className="admin-logo">
            <Wallet />
          </div>
          <h1>رواتب الموظفين</h1>
          <p>أدخل مفتاح الإدارة لإدارة الرواتب والسلف والخصومات.</p>
          <input
            type="password"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="مفتاح دخول الإدارة"
          />
          <button disabled={busy || !input}>دخول</button>
          {error && <div className="admin-error">{error}</div>}
          <a href="/admin/staff">إدارة الموظفين</a>
        </form>
      </main>
    );
  }

  return (
    <main className="admin-page" dir="rtl">
      <header className="admin-header">
        <div className="admin-header-inner">
          <div className="admin-brand">
            <div className="admin-brand-icon">
              <Wallet />
            </div>
            <div>
              <span>ABOUD BROASTER</span>
              <h1>الرواتب والسلف والموارد البشرية</h1>
            </div>
          </div>
          <div className="admin-header-actions">
            <a className="admin-icon-button" href="/admin/hr">
              الموارد البشرية
            </a>
            <a className="admin-icon-button" href="/admin/staff">
              <ArrowRight size={16} /> الموظفون
            </a>
          </div>
        </div>
      </header>

      <div className="admin-content">
        <div className="admin-welcome">
          <div>
            <span className="admin-eyebrow">PAYROLL MANAGEMENT</span>
            <h2>مسير الرواتب والسلف</h2>
            <p>سجّل الراتب الأساسي والبدلات والسلف والخصومات، ثم وثّق الصرف.</p>
          </div>
        </div>

        {error && <div className="admin-error admin-inline-error">{error}</div>}
        {success && (
          <div
            style={{
              padding: '12px 16px',
              borderRadius: 12,
              background: '#eafaf0',
              color: '#16834b',
              marginBottom: 16,
              fontWeight: 700,
            }}
          >
            {success}
          </div>
        )}

        <section
          className="admin-orders"
          style={{ padding: 18, marginBottom: 20, display: 'flex', gap: 12, alignItems: 'end', flexWrap: 'wrap' }}
        >
          <label>
            شهر الراتب
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              style={{ display: 'block', padding: 10, border: '1px solid #ddd', borderRadius: 9 }}
            />
          </label>
          <button className="admin-refresh" onClick={() => void load()} disabled={busy}>
            <CalendarDays size={16} /> تحديث
          </button>
        </section>

        <section className="admin-stats">
          <article className="admin-stat">
            <div className="admin-stat-icon green">
              <Banknote />
            </div>
            <span>إجمالي المستحقات</span>
            <strong>{formatMoney(data.totals.net)}</strong>
          </article>
          <article className="admin-stat">
            <div className="admin-stat-icon blue">
              <CheckCircle />
            </div>
            <span>تم صرفه</span>
            <strong>{formatMoney(data.totals.paid)}</strong>
          </article>
          <article className="admin-stat">
            <div className="admin-stat-icon orange">
              <Wallet />
            </div>
            <span>متبقي للصرف</span>
            <strong>{formatMoney(data.totals.unpaid)}</strong>
          </article>
        </section>

        <section className="admin-orders" style={{ padding: 20, margin: '20px 0' }}>
          <h2>إعداد راتب موظف</h2>
          <form
            onSubmit={save}
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))',
              gap: 12,
              marginTop: 15,
            }}
          >
            <select required value={staffId} onChange={(e) => setStaffId(e.target.value)}>
              <option value="">اختر الموظف</option>
              {data.employees
                .filter((x) => x.active)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name} — {roles[x.role] || x.role}
                  </option>
                ))}
            </select>
            <input required type="number" min="0" step="1" value={base} onChange={(e) => setBase(e.target.value)} placeholder="الراتب الأساسي" />
            <input type="number" min="0" value={bonus} onChange={(e) => setBonus(e.target.value)} placeholder="مكافآت" />
            <input type="number" min="0" value={deduction} onChange={(e) => setDeduction(e.target.value)} placeholder="خصومات" />
            <input type="number" min="0" value={advance} onChange={(e) => setAdvance(e.target.value)} placeholder="سلف" />
            <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="ملاحظات" />
            <button className="admin-refresh" disabled={busy}>
              <Plus size={16} /> حفظ مسير الراتب
            </button>
          </form>
          <small style={{ display: 'block', marginTop: 10, color: '#777' }}>
            الصافي = الأساسي + المكافآت − الخصومات − السلف. لا يمكن أن يكون الصافي سالباً.
          </small>
        </section>

        <section className="admin-orders" style={{ padding: 20, margin: '20px 0' }}>
          <h2>السلف والخصومات والمكافآت — {month}</h2>
          <form
            onSubmit={saveTransaction}
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))',
              gap: 12,
              marginTop: 15,
              marginBottom: 18,
            }}
          >
            <select required value={txStaffId} onChange={(e) => setTxStaffId(e.target.value)}>
              <option value="">اختر الموظف</option>
              {data.employees.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
            <select value={txKind} onChange={(e) => setTxKind(e.target.value as PayrollTx['kind'])}>
              <option value="advance">سلفة</option>
              <option value="deduction">خصم</option>
              <option value="bonus">مكافأة</option>
            </select>
            <input required type="number" min="1" step="1" value={txAmount} onChange={(e) => setTxAmount(e.target.value)} placeholder="المبلغ بالريال" />
            <input type="date" value={txDate} onChange={(e) => setTxDate(e.target.value)} />
            <input value={txNote} onChange={(e) => setTxNote(e.target.value)} placeholder="البيان / السبب" />
            <button className="admin-refresh" disabled={busy}>
              <Plus size={16} /> تسجيل الحركة
            </button>
          </form>

          {transactions.length === 0 ? (
            <p style={{ color: '#777' }}>لا توجد سلف أو خصومات أو مكافآت مسجلة لهذا الشهر.</p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    {['التاريخ', 'الموظف', 'النوع', 'المبلغ', 'البيان'].map((h) => (
                      <th key={h} style={{ textAlign: 'right', padding: 10, borderBottom: '1px solid #ddd' }}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {transactions.map((tx) => (
                    <tr key={tx.id}>
                      <td style={{ padding: 10, borderBottom: '1px solid #eee' }}>{String(tx.date).slice(0, 10)}</td>
                      <td style={{ padding: 10, borderBottom: '1px solid #eee' }}>{tx.name}</td>
                      <td style={{ padding: 10, borderBottom: '1px solid #eee' }}>{txKinds[tx.kind] || tx.kind}</td>
                      <td style={{ padding: 10, borderBottom: '1px solid #eee', fontWeight: 700 }}>{formatMoney(tx.amount)}</td>
                      <td style={{ padding: 10, borderBottom: '1px solid #eee' }}>{tx.note || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="admin-orders" style={{ padding: 20 }}>
          <h2>كشف رواتب {month}</h2>
          {data.payroll.length === 0 ? (
            <p style={{ padding: 18 }}>لا توجد رواتب مسجلة لهذا الشهر.</p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 12 }}>
                <thead>
                  <tr>
                    {['الموظف', 'الأساسي', 'مكافآت', 'خصومات', 'سلف', 'الصافي', 'الحالة', 'إجراء'].map((x) => (
                      <th key={x} style={{ textAlign: 'right', padding: 11, borderBottom: '1px solid #ddd' }}>
                        {x}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.payroll.map((x) => (
                    <tr key={x.id}>
                      {[
                        x.name,
                        formatMoney(x.baseSalary),
                        formatMoney(x.bonuses),
                        formatMoney(x.deductions),
                        formatMoney(x.advances),
                        formatMoney(x.net),
                        x.status === 'paid' ? 'مدفوع' : 'غير مدفوع',
                      ].map((v, i) => (
                        <td key={i} style={{ padding: 11, borderBottom: '1px solid #eee' }}>
                          {v}
                        </td>
                      ))}
                      <td>
                        {x.status === 'unpaid' ? (
                          <button className="admin-refresh" onClick={() => void markPaid(x.id)}>
                            تسجيل الصرف
                          </button>
                        ) : (
                          <span style={{ color: 'green' }}>✓ تم الصرف</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <footer className="admin-footer">
          عبود بروستر · مسير الرواتب · سجلات الرواتب المدفوعة مقفلة لمنع التعديل غير المقصود.
        </footer>
      </div>
    </main>
  );
}
