import { useEffect, useState } from 'react';
import {
  Boxes,
  Plus,
  ArrowDownToLine,
  ArrowUpFromLine,
  RefreshCw,
  AlertTriangle,
  BookOpen,
  TrendingUp,
  Save,
  Trash2,
  SlidersHorizontal,
} from 'lucide-react';
import { formatMoney, getAdminKey, setAdminKey } from '@/lib/auth-storage';

type Item = {
  id: number;
  name: string;
  unit: string;
  quantity: number;
  minQuantity: number;
  unitCost: number;
  lowStock: boolean;
};

type Product = {
  id: number;
  name: string;
  price: number;
};

type RecipeRow = {
  itemId: number;
  itemName?: string;
  unit?: string;
  quantity: number;
};

type ProfitabilityRow = {
  id: number;
  name: string;
  price: number;
  unitCost: number;
  grossMargin: number;
  recipeItems: number;
};

type Draft = {
  name: string;
  unit: string;
  quantity: string;
  minQuantity: string;
  unitCost: string;
};

const blank: Draft = {
  name: '',
  unit: 'كيلوجرام',
  quantity: '0',
  minQuantity: '0',
  unitCost: '0',
};

export default function InventoryPage() {
  const [key, setKey] = useState(() => getAdminKey());
  const [input, setInput] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [profitability, setProfitability] = useState<ProfitabilityRow[]>([]);
  const [draft, setDraft] = useState(blank);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);

  // Movement inline modal state (replaces window.prompt)
  const [moveTarget, setMoveTarget] = useState<{ item: Item; type: 'in' | 'out' | 'adjustment' } | null>(null);
  const [moveQty, setMoveQty] = useState('1');
  const [moveNote, setMoveNote] = useState('');

  // Recipe editor state
  const [selectedProductId, setSelectedProductId] = useState('');
  const [recipeRows, setRecipeRows] = useState<RecipeRow[]>([]);
  const [newRecipeItemId, setNewRecipeItemId] = useState('');
  const [newRecipeQty, setNewRecipeQty] = useState('1');

  async function load(secret = key) {
    if (!secret) return;
    setBusy(true);
    setError('');
    try {
      const headers = { 'x-admin-key': secret };
      const [invRes, prodRes, profRes] = await Promise.all([
        fetch('/api/admin/inventory', { headers }),
        fetch('/api/admin/products', { headers }),
        fetch('/api/admin/inventory/profitability', { headers }),
      ]);
      const invData = await invRes.json().catch(() => ({}));
      if (!invRes.ok) throw Error(invData.error || 'تعذر تحميل المخزون');

      const prodData = await prodRes.json().catch(() => ({ products: [] }));
      const profData = await profRes.json().catch(() => ({ products: [] }));

      setItems(Array.isArray(invData.items) ? invData.items : []);
      setProducts(Array.isArray(prodData.products) ? prodData.products : []);
      setProfitability(Array.isArray(profData.products) ? profData.products : []);
      setKey(secret);
      setAdminKey(secret);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (key) void load(key);
  }, []);

  async function loadRecipe(productId: string) {
    setSelectedProductId(productId);
    setRecipeRows([]);
    if (!productId || !key) return;
    try {
      const r = await fetch(`/api/admin/inventory/recipes/${productId}`, {
        headers: { 'x-admin-key': key },
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw Error(d.error || 'تعذر تحميل الوصفة');
      setRecipeRows(Array.isArray(d.recipe) ? d.recipe : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذر تحميل الوصفة');
    }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const r = await fetch('/api/admin/inventory/items', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-admin-key': key },
        body: JSON.stringify({
          ...draft,
          quantity: Number(draft.quantity),
          minQuantity: Number(draft.minQuantity),
          unitCost: Number(draft.unitCost),
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw Error(d.error || 'تعذرت الإضافة');
      setDraft(blank);
      setSuccess('تمت إضافة المادة بنجاح.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ');
    } finally {
      setBusy(false);
    }
  }

  async function submitMovement(e: React.FormEvent) {
    e.preventDefault();
    if (!moveTarget) return;
    const quantity = Number(moveQty);
    const valid =
      moveTarget.type === 'adjustment'
        ? Number.isFinite(quantity) && quantity >= 0
        : Number.isFinite(quantity) && quantity > 0;
    if (!valid) {
      setError('أدخل كمية صحيحة.');
      return;
    }
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const r = await fetch(`/api/admin/inventory/items/${moveTarget.item.id}/movements`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-admin-key': key },
        body: JSON.stringify({ type: moveTarget.type, quantity, note: moveNote }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw Error(d.error || 'تعذر تسجيل الحركة');
      setMoveTarget(null);
      setMoveQty('1');
      setMoveNote('');
      setSuccess('تم تسجيل حركة المخزون بنجاح.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ');
    } finally {
      setBusy(false);
    }
  }

  function addRecipeIngredient() {
    const itemId = Number(newRecipeItemId);
    const quantity = Number(newRecipeQty);
    if (!Number.isInteger(itemId) || itemId < 1 || !Number.isFinite(quantity) || quantity <= 0) {
      setError('اختر مادة وكمية صحيحة للوصفة.');
      return;
    }
    const found = items.find((i) => Number(i.id) === itemId);
    if (!found) return;
    setError('');
    setRecipeRows((current) => {
      const existing = current.find((r) => Number(r.itemId) === itemId);
      if (existing) {
        return current.map((r) =>
          Number(r.itemId) === itemId ? { ...r, quantity } : r,
        );
      }
      return [...current, { itemId, itemName: found.name, unit: found.unit, quantity }];
    });
    setNewRecipeItemId('');
    setNewRecipeQty('1');
  }

  async function saveRecipe() {
    if (!selectedProductId) return;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const r = await fetch(`/api/admin/inventory/recipes/${selectedProductId}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-admin-key': key },
        body: JSON.stringify({
          ingredients: recipeRows.map((row) => ({
            itemId: Number(row.itemId),
            quantity: Number(row.quantity),
          })),
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw Error(d.error || 'تعذر حفظ الوصفة');
      setSuccess('تم حفظ وصفة الوجبة وتحديث الربحية بنجاح.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ');
    } finally {
      setBusy(false);
    }
  }

  if (!key) {
    return (
      <main className="admin-login" dir="rtl">
        <form
          className="admin-login-card"
          onSubmit={(e) => {
            e.preventDefault();
            void load(input);
          }}
        >
          <h1>مخزون المواد الخام</h1>
          <p>أدخل مفتاح الإدارة.</p>
          <input
            type="password"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="مفتاح الإدارة"
          />
          <button disabled={!input || busy}>دخول</button>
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
            <div className="admin-brand-icon">
              <Boxes />
            </div>
            <div>
              <span>ABOUD BROASTER</span>
              <h1>المخزون والوصفات والربحية</h1>
            </div>
          </div>
          <div className="admin-header-actions">
            <a className="admin-icon-button" href="/admin">
              لوحة الإدارة
            </a>
            <a className="admin-icon-button" href="/admin/products">
              المنتجات
            </a>
          </div>
        </div>
      </header>

      <div className="admin-content">
        <div className="admin-welcome">
          <div>
            <span className="admin-eyebrow">INVENTORY & RECIPES</span>
            <h2>إدارة المواد والوصفات وهامش الربح</h2>
            <p>يُخصم رصيد المواد تلقائياً عند بدء تجهيز الطلب ويُعاد تلقائياً عند الإلغاء.</p>
          </div>
          <div className="admin-date">
            {items.length} مادة · {items.filter((x) => x.lowStock).length} منخفضة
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

        <section className="admin-orders" style={{ marginBottom: 22 }}>
          <div className="admin-section-heading">
            <div>
              <span className="admin-eyebrow">ADD INGREDIENT</span>
              <h2>إضافة مادة للمخزون</h2>
            </div>
          </div>
          <form className="product-form" onSubmit={add}>
            <label>
              اسم المادة
              <input
                required
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder="دجاج، زيت، بطاطس..."
              />
            </label>
            <label>
              وحدة القياس
              <input
                required
                value={draft.unit}
                onChange={(e) => setDraft({ ...draft, unit: e.target.value })}
                placeholder="كيلوجرام، لتر، قطعة"
              />
            </label>
            <label>
              الرصيد الحالي
              <input
                type="number"
                min="0"
                step="0.001"
                value={draft.quantity}
                onChange={(e) => setDraft({ ...draft, quantity: e.target.value })}
              />
            </label>
            <label>
              حد التنبيه
              <input
                type="number"
                min="0"
                step="0.001"
                value={draft.minQuantity}
                onChange={(e) => setDraft({ ...draft, minQuantity: e.target.value })}
              />
            </label>
            <label>
              تكلفة الوحدة (ريال)
              <input
                type="number"
                min="0"
                step="1"
                value={draft.unitCost}
                onChange={(e) => setDraft({ ...draft, unitCost: e.target.value })}
              />
            </label>
            <div className="product-wide product-form-actions">
              <button className="admin-primary" disabled={busy}>
                <Plus size={16} /> إضافة المادة
              </button>
            </div>
          </form>
        </section>

        <section className="admin-orders" style={{ marginBottom: 22 }}>
          <div className="admin-section-heading">
            <div>
              <span className="admin-eyebrow">STOCK LEVELS</span>
              <h2>المواد المسجلة</h2>
              <p>الإضافة والصرف والتسوية الجردية تُسجّل في سجل حركات المخزون.</p>
            </div>
            <button className="admin-refresh" onClick={() => void load()} disabled={busy}>
              <RefreshCw size={15} /> تحديث
            </button>
          </div>
          {items.length === 0 ? (
            <div className="admin-empty">
              <Boxes size={36} />
              <h3>لا توجد مواد مسجلة</h3>
              <p>ابدأ بإضافة المواد الخام المستخدمة في الوجبات.</p>
            </div>
          ) : (
            <div className="product-grid">
              {items.map((i) => (
                <article className="product-card" key={i.id}>
                  <div className="product-card-body">
                    <div className="product-card-top">
                      <strong>{i.name}</strong>
                      <span className={i.lowStock ? 'product-off' : 'product-on'}>
                        {i.lowStock ? 'مخزون منخفض' : 'متوفر'}
                      </span>
                    </div>
                    <p style={{ fontSize: 24, fontWeight: 800, margin: '12px 0' }}>
                      {i.quantity} <small>{i.unit}</small>
                    </p>
                    <small>
                      حد التنبيه: {i.minQuantity} {i.unit} · تكلفة الوحدة: {formatMoney(i.unitCost)}
                    </small>
                    {i.lowStock && (
                      <p style={{ color: '#b45309', display: 'flex', gap: 6, alignItems: 'center' }}>
                        <AlertTriangle size={16} /> يحتاج إعادة تموين
                      </p>
                    )}
                    <div className="product-card-actions">
                      <button
                        onClick={() => {
                          setMoveTarget({ item: i, type: 'in' });
                          setMoveQty('1');
                          setMoveNote('');
                        }}
                      >
                        <ArrowDownToLine size={15} /> إضافة
                      </button>
                      <button
                        onClick={() => {
                          setMoveTarget({ item: i, type: 'out' });
                          setMoveQty('1');
                          setMoveNote('');
                        }}
                      >
                        <ArrowUpFromLine size={15} /> صرف
                      </button>
                      <button
                        onClick={() => {
                          setMoveTarget({ item: i, type: 'adjustment' });
                          setMoveQty(String(i.quantity));
                          setMoveNote('جرد فعلي');
                        }}
                      >
                        <SlidersHorizontal size={15} /> تسوية
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="admin-orders" style={{ marginBottom: 22 }}>
          <div className="admin-section-heading">
            <div>
              <span className="admin-eyebrow">PRODUCT RECIPES</span>
              <h2>
                <BookOpen size={20} style={{ verticalAlign: 'middle', marginLeft: 8 }} />
                وصفات مكونات الوجبات
              </h2>
              <p>اربط كل وجبة بالمواد الخام المطلوبة لتفعيل الخصم التلقائي وحساب التكلفة.</p>
            </div>
          </div>

          <div style={{ display: 'grid', gap: 14, marginTop: 14 }}>
            <label style={{ maxWidth: 420 }}>
              اختر الوجبة
              <select
                value={selectedProductId}
                onChange={(e) => void loadRecipe(e.target.value)}
                style={{ display: 'block', width: '100%', padding: 11, borderRadius: 10, border: '1px solid #ddd', marginTop: 6 }}
              >
                <option value="">-- اختر وجبة --</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({formatMoney(p.price)})
                  </option>
                ))}
              </select>
            </label>

            {selectedProductId && (
              <>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'end' }}>
                  <label>
                    المادة الخام
                    <select
                      value={newRecipeItemId}
                      onChange={(e) => setNewRecipeItemId(e.target.value)}
                      style={{ display: 'block', padding: 10, borderRadius: 9, border: '1px solid #ddd', minWidth: 180 }}
                    >
                      <option value="">اختر مادة</option>
                      {items.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} ({item.unit})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    الكمية للوجبة الواحدة
                    <input
                      type="number"
                      min="0.001"
                      step="0.001"
                      value={newRecipeQty}
                      onChange={(e) => setNewRecipeQty(e.target.value)}
                      style={{ display: 'block', padding: 10, borderRadius: 9, border: '1px solid #ddd', width: 150 }}
                    />
                  </label>
                  <button type="button" className="admin-refresh" onClick={addRecipeIngredient}>
                    <Plus size={16} /> إضافة للوصفة
                  </button>
                </div>

                {recipeRows.length === 0 ? (
                  <p style={{ color: '#777' }}>لا توجد مكونات مسجلة لهذه الوجبة بعد.</p>
                ) : (
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                      <thead>
                        <tr>
                          <th style={{ textAlign: 'right', padding: 10, borderBottom: '1px solid #ddd' }}>المادة</th>
                          <th style={{ textAlign: 'right', padding: 10, borderBottom: '1px solid #ddd' }}>الكمية</th>
                          <th style={{ textAlign: 'right', padding: 10, borderBottom: '1px solid #ddd' }}>إزالة</th>
                        </tr>
                      </thead>
                      <tbody>
                        {recipeRows.map((row) => (
                          <tr key={row.itemId}>
                            <td style={{ padding: 10, borderBottom: '1px solid #eee' }}>
                              {row.itemName || `#${row.itemId}`}
                            </td>
                            <td style={{ padding: 10, borderBottom: '1px solid #eee' }}>
                              {row.quantity} {row.unit || ''}
                            </td>
                            <td style={{ padding: 10, borderBottom: '1px solid #eee' }}>
                              <button
                                type="button"
                                aria-label="حذف المكون"
                                onClick={() =>
                                  setRecipeRows((current) =>
                                    current.filter((r) => r.itemId !== row.itemId),
                                  )
                                }
                              >
                                <Trash2 size={15} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div>
                  <button className="admin-primary" disabled={busy} onClick={() => void saveRecipe()}>
                    <Save size={16} /> حفظ وصفة الوجبة
                  </button>
                </div>
              </>
            )}
          </div>
        </section>

        <section className="admin-orders">
          <div className="admin-section-heading">
            <div>
              <span className="admin-eyebrow">PROFITABILITY</span>
              <h2>
                <TrendingUp size={20} style={{ verticalAlign: 'middle', marginLeft: 8 }} />
                تكلفة وربحية الوجبات
              </h2>
              <p>مقارنة سعر البيع بتكلفة المواد المسجلة في الوصفة.</p>
            </div>
          </div>

          {profitability.length === 0 ? (
            <p style={{ color: '#777', padding: 14 }}>لا توجد بيانات وجبات بعد.</p>
          ) : (
            <div style={{ overflowX: 'auto', marginTop: 12 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 560 }}>
                <thead>
                  <tr>
                    {['الوجبة', 'عدد المكونات', 'سعر البيع', 'تكلفة المواد', 'هامش الربح الإجمالي'].map((h) => (
                      <th key={h} style={{ textAlign: 'right', padding: 11, borderBottom: '1px solid #ddd' }}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {profitability.map((row) => {
                    const marginPct = row.price > 0 ? Math.round((row.grossMargin / row.price) * 100) : 0;
                    return (
                      <tr key={row.id}>
                        <td style={{ padding: 11, borderBottom: '1px solid #eee', fontWeight: 700 }}>{row.name}</td>
                        <td style={{ padding: 11, borderBottom: '1px solid #eee' }}>{row.recipeItems}</td>
                        <td style={{ padding: 11, borderBottom: '1px solid #eee' }}>{formatMoney(row.price)}</td>
                        <td style={{ padding: 11, borderBottom: '1px solid #eee' }}>{formatMoney(row.unitCost)}</td>
                        <td
                          style={{
                            padding: 11,
                            borderBottom: '1px solid #eee',
                            fontWeight: 700,
                            color: row.grossMargin >= 0 ? '#15803d' : '#dc2626',
                          }}
                        >
                          {formatMoney(row.grossMargin)} ({marginPct}%)
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <footer className="admin-footer">إدارة المخزون والوصفات · عبود بروستر</footer>
      </div>

      {moveTarget && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15,23,42,.6)',
            display: 'grid',
            placeItems: 'center',
            zIndex: 9999,
            padding: 20,
          }}
        >
          <form
            onSubmit={submitMovement}
            style={{
              background: '#fff',
              borderRadius: 16,
              padding: 24,
              width: '100%',
              maxWidth: 420,
              display: 'grid',
              gap: 12,
            }}
          >
            <h3 style={{ margin: 0 }}>
              {moveTarget.type === 'in'
                ? `إضافة رصيد: ${moveTarget.item.name}`
                : moveTarget.type === 'out'
                  ? `صرف رصيد: ${moveTarget.item.name}`
                  : `تسوية جردية: ${moveTarget.item.name}`}
            </h3>
            <label>
              {moveTarget.type === 'adjustment'
                ? `الرصيد الفعلي الجديد (${moveTarget.item.unit})`
                : `الكمية (${moveTarget.item.unit})`}
              <input
                required
                type="number"
                min={moveTarget.type === 'adjustment' ? '0' : '0.001'}
                step="0.001"
                value={moveQty}
                onChange={(e) => setMoveQty(e.target.value)}
                style={{ display: 'block', width: '100%', padding: 10, borderRadius: 9, border: '1px solid #ddd', marginTop: 6 }}
              />
            </label>
            <label>
              ملاحظة (اختياري)
              <input
                value={moveNote}
                onChange={(e) => setMoveNote(e.target.value)}
                placeholder="سبب الحركة..."
                style={{ display: 'block', width: '100%', padding: 10, borderRadius: 9, border: '1px solid #ddd', marginTop: 6 }}
              />
            </label>
            <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
              <button className="admin-primary" style={{ flex: 1 }} disabled={busy}>
                حفظ الحركة
              </button>
              <button
                type="button"
                className="admin-refresh"
                style={{ flex: 1 }}
                onClick={() => setMoveTarget(null)}
              >
                إلغاء
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
