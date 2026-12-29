import React, { useEffect, useState } from 'react';
import { Check, Plus, Trash2, X } from 'lucide-react';
import { apiFetch } from '../api.ts';
import { usePreferences } from '../i18n.tsx';
import { formatETB, type AuthUser } from '../types.ts';

export function StoreRequestsPanel({
  user,
  warehouses: externalWarehouses,
  products: externalProducts,
  branches: externalBranches,
}: {
  user: AuthUser;
  warehouses?: any[];
  products?: any[];
  branches?: any[];
}) {
  const { t } = usePreferences();
  const [requests, setRequests] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>(externalWarehouses || []);
  const [products, setProducts] = useState<any[]>(externalProducts || []);
  const [branches, setBranches] = useState<any[]>(externalBranches || []);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const [saving, setSaving] = useState(false);

  const todayIso = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState({
    branchId: String(user.branch_id || 1),
    warehouseId: '',
    departmentName: 'Artisan Bread Production',
    requestedByName: user.full_name || '',
    requestDate: todayIso,
    neededByDate: todayIso,
    notes: '',
  });
  const [items, setItems] = useState<{ productId: string; qty: string; unit: string; notes: string }[]>([
    { productId: '', qty: '5', unit: 'kg', notes: '' },
  ]);

  const sortedItems = [...products]
    .filter((p) => p.product_type !== 'Finished Good')
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  const itemChoices = sortedItems.length > 0
    ? sortedItems
    : [...products].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));

  const load = async () => {
    const [reqs, whs, prods, brs] = await Promise.all([
      apiFetch('/api/store-requests'),
      externalWarehouses && externalWarehouses.length ? Promise.resolve(externalWarehouses) : apiFetch('/api/warehouses'),
      externalProducts && externalProducts.length ? Promise.resolve(externalProducts) : apiFetch('/api/products'),
      externalBranches && externalBranches.length ? Promise.resolve(externalBranches) : apiFetch('/api/branches'),
    ]);
    setRequests(Array.isArray(reqs) ? reqs : []);
    if (Array.isArray(whs)) {
      setWarehouses(whs);
      const rawWh = whs.find((w) => String(w.type || '').toLowerCase().includes('raw')) || whs[0];
      if (rawWh) {
        setForm((prev) => (prev.warehouseId ? prev : { ...prev, warehouseId: String(rawWh.id), branchId: String(rawWh.branch_id || prev.branchId) }));
      }
    }
    if (Array.isArray(prods)) {
      setProducts(prods);
      const rawChoices = prods
        .filter((p) => p.product_type !== 'Finished Good')
        .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
      const first = rawChoices[0] || prods[0];
      if (first) {
        setItems((prev) =>
          prev.map((it) => (it.productId ? it : { ...it, productId: String(first.id), unit: first.unit || 'kg' }))
        );
      }
    }
    if (Array.isArray(brs)) setBranches(brs);
  };

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, []);

  const addLine = () => {
    const first = itemChoices[0];
    setItems([...items, { productId: first ? String(first.id) : '', qty: '1', unit: first?.unit || 'kg', notes: '' }]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setOkMsg('');
    setSaving(true);
    try {
      await apiFetch('/api/store-requests', {
        method: 'POST',
        body: JSON.stringify({
          branchId: Number(form.branchId),
          warehouseId: Number(form.warehouseId),
          departmentName: form.departmentName,
          requestedByName: form.requestedByName,
          requestDate: form.requestDate,
          neededByDate: form.neededByDate || null,
          notes: form.notes,
          items: items.map((it) => ({
            productId: Number(it.productId),
            qty: Number(it.qty),
            unit: it.unit,
            notes: it.notes,
          })),
        }),
      });
      setForm((prev) => ({ ...prev, notes: '' }));
      const first = itemChoices[0];
      setItems([{ productId: first ? String(first.id) : '', qty: '5', unit: first?.unit || 'kg', notes: '' }]);
      setOkMsg('Store request submitted successfully.');
      await load();
    } catch (err: any) {
      setError(err.message || 'Failed to create store request.');
    } finally {
      setSaving(false);
    }
  };

  const updateStatus = async (id: number, action: 'approve' | 'reject') => {
    setError('');
    setOkMsg('');
    try {
      await apiFetch(`/api/store-requests/${id}/${action}`, { method: 'POST' });
      setOkMsg(action === 'approve' ? 'Store request approved.' : 'Store request rejected.');
      await load();
    } catch (err: any) {
      setError(err.message || 'Action failed.');
    }
  };

  const deleteRequest = async (id: number) => {
    setError('');
    setOkMsg('');
    try {
      await apiFetch(`/api/store-requests/${id}`, { method: 'DELETE' });
      setOkMsg('Store request removed.');
      await load();
    } catch (err: any) {
      setError(err.message || 'Failed to remove request.');
    }
  };

  return (
    <div className="space-y-4">
      {error && <div className="p-3 bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] rounded-lg text-xs text-[#B91C1C] dark:text-[#FCA5A5]">{error}</div>}
      {okMsg && <div className="p-3 bg-[#F0FDF4] dark:bg-[#112618] border border-[#BBF7D0] dark:border-[#166534] rounded-lg text-xs text-[#15803D] dark:text-[#86EFAC]">{okMsg}</div>}

      <form onSubmit={handleSubmit} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('New Store Request')}</h3>
          <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
            {t('Request raw materials, packaging, or consumables from the store (items listed alphabetically)')}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Branch')}</label>
            <select value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Warehouse / Store')}</label>
            <select value={form.warehouseId} onChange={(e) => setForm({ ...form, warehouseId: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Department')}</label>
            <select value={form.departmentName} onChange={(e) => setForm({ ...form, departmentName: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
              <option>Artisan Bread Production</option>
              <option>Patisserie &amp; Cake Station</option>
              <option>Main Bakery Kitchen</option>
              <option>Packaging &amp; Dispatch</option>
              <option>Retail &amp; Point of Sale</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Requested By')}</label>
            <input required value={form.requestedByName} onChange={(e) => setForm({ ...form, requestedByName: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
          </div>
          <div>
            <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Needed By')}</label>
            <input type="date" value={form.neededByDate} onChange={(e) => setForm({ ...form, neededByDate: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
          </div>
        </div>

        <div className="space-y-2 border-t border-[#F1ECE4] dark:border-[#2A201A] pt-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-[#6B5E53] dark:text-[#B5A89B]">{t('Requested Items')} ({items.length})</span>
            <button type="button" onClick={addLine} className="text-[11px] text-[#B47B2B] dark:text-[#E5B966] font-medium hover:underline inline-flex items-center gap-1">
              <Plus className="w-3 h-3" /> {t('Add Item')}
            </button>
          </div>
          {items.map((line, idx) => (
            <div key={idx} className="grid grid-cols-12 gap-2 items-center">
              <select
                required
                aria-label="Item"
                value={line.productId}
                onChange={(e) => {
                  const prod = itemChoices.find((p) => String(p.id) === e.target.value);
                  setItems(items.map((x, i) => (i === idx ? { ...x, productId: e.target.value, unit: prod?.unit || x.unit } : x)));
                }}
                className="col-span-6 px-2.5 py-1.5 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
              >
                {itemChoices.map((p) => (
                  <option key={p.id} value={p.id}>{t(p.name)} ({p.product_type} · {p.unit})</option>
                ))}
              </select>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder={t('Qty')}
                value={line.qty}
                onChange={(e) => setItems(items.map((x, i) => (i === idx ? { ...x, qty: e.target.value } : x)))}
                className="col-span-2 px-2.5 py-1.5 text-xs font-mono-num bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
              />
              <input
                placeholder={t('Notes')}
                value={line.notes}
                onChange={(e) => setItems(items.map((x, i) => (i === idx ? { ...x, notes: e.target.value } : x)))}
                className="col-span-3 px-2.5 py-1.5 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
              />
              <button
                type="button"
                disabled={items.length <= 1}
                onClick={() => setItems(items.filter((_, i) => i !== idx))}
                className="col-span-1 p-1.5 text-[#B91C1C] dark:text-[#F87171] disabled:opacity-30 flex justify-center"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-end justify-between gap-2 pt-1">
          <div className="flex-1 min-w-[200px]">
            <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Notes')}</label>
            <input placeholder="Reason or shift note..." value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
          </div>
          <button type="submit" disabled={saving} className="px-4 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50">
            <Plus className="w-3.5 h-3.5" /> {saving ? t('Saving...') : t('Submit Store Request')}
          </button>
        </div>
      </form>

      <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
        <div className="px-4 py-3 border-b border-[#E8E2D9] dark:border-[#332720] text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
          {t('Store Requests')} ({requests.length})
        </div>
        <table className="w-full text-xs">
          <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-b border-[#E8E2D9] dark:border-[#332720]">
            <tr>
              <th className="text-left px-4 py-3">{t('Request #')}</th>
              <th className="text-left px-4 py-3">{t('Department / Staff')}</th>
              <th className="text-left px-4 py-3">{t('Items Requested')}</th>
              <th className="text-left px-4 py-3">{t('Date')}</th>
              <th className="text-right px-4 py-3">{t('Est. Cost')}</th>
              <th className="text-left px-4 py-3">{t('Status')}</th>
              <th className="text-right px-4 py-3">{t('Action')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
            {requests.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-[#6B5E53] dark:text-[#B5A89B]">
                  {t('No store requests submitted yet.')}
                </td>
              </tr>
            ) : (
              requests.map((r) => (
                <tr key={r.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                  <td className="px-4 py-2.5 font-mono-num font-semibold">{r.request_no}</td>
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">{r.department_name}</div>
                    <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{r.requested_by_name} · {r.warehouse_name}</div>
                  </td>
                  <td className="px-4 py-2.5 text-[#6B5E53] dark:text-[#B5A89B]">
                    {(r.items || []).map((it: any) => `${t(it.product_name)} × ${it.qty} ${it.unit}`).join(', ')}
                  </td>
                  <td className="px-4 py-2.5 font-mono-num whitespace-nowrap">{r.request_date}</td>
                  <td className="px-4 py-2.5 text-right font-mono-num">{formatETB(r.total_est_cost)}</td>
                  <td className="px-4 py-2.5 font-medium">
                    <span className={
                      r.status === 'Approved'
                        ? 'text-[#15803D] dark:text-[#4ADE80]'
                        : r.status === 'Rejected'
                          ? 'text-[#B91C1C] dark:text-[#F87171]'
                          : 'text-[#B45309] dark:text-[#FBBF24]'
                    }>
                      {t(r.status)}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      {r.status === 'Pending' && (
                        <>
                          <button type="button" onClick={() => updateStatus(r.id, 'approve')} className="px-2 py-1 text-[11px] bg-[#15803D] text-white rounded inline-flex items-center gap-1">
                            <Check className="w-3 h-3" /> {t('Approve')}
                          </button>
                          <button type="button" onClick={() => updateStatus(r.id, 'reject')} className="px-2 py-1 text-[11px] bg-[#B91C1C] text-white rounded inline-flex items-center gap-1">
                            <X className="w-3 h-3" /> {t('Reject')}
                          </button>
                        </>
                      )}
                      <button type="button" onClick={() => deleteRequest(r.id)} className="p-1 text-[#B91C1C] dark:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#2B1414] rounded" title={t('Remove')}>
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
