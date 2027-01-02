import React, { useEffect, useState } from 'react';
import { ListFilter, CheckCircle2, AlertCircle } from 'lucide-react';
import { apiFetch } from '../api.ts';
import { usePreferences } from '../i18n.tsx';
import { ActionButton } from './ActionButton.tsx';

interface DropdownOptionItem {
  id: number;
  list_key: string;
  value: string;
  label_en: string;
  label_am: string;
  sort_order: number;
  is_active: number;
}

const LIST_LABELS: Array<{ key: string; en: string; am: string }> = [
  { key: 'department', en: 'Departments', am: 'ክፍሎች' },
  { key: 'kitchen_section', en: 'Kitchen Sections', am: 'የኩሽና ክፍሎች' },
  { key: 'payment_method', en: 'Payment Methods', am: 'የክፍያ መንገዶች' },
  { key: 'expense_category', en: 'Expense Categories', am: 'የወጪ ምድቦች' },
  { key: 'adjustment_reason', en: 'Stock Adjustment Reasons', am: 'የክምችት ማስተካከያ ምክንያቶች' },
  { key: 'request_priority', en: 'Request Priorities', am: 'የጥያቄ ቅድሚያ ደረጃዎች' },
  { key: 'dispatch_status', en: 'Dispatch Statuses', am: 'የርክክብ ሁኔታዎች' },
  { key: 'document_type', en: 'Document Types', am: 'የሰነድ ዓይነቶች' },
  { key: 'unit_of_measure', en: 'Units of Measure', am: 'መለኪያዎች' },
  { key: 'request_status', en: 'Request Statuses', am: 'የጥያቄ ሁኔታዎች' },
];

export function DropdownManagerSection() {
  const { t, lang } = usePreferences();
  const [selectedList, setSelectedList] = useState<string>('department');
  const [rows, setRows] = useState<DropdownOptionItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [newVal, setNewVal] = useState('');
  const [newEn, setNewEn] = useState('');
  const [newAm, setNewAm] = useState('');
  const [newSort, setNewSort] = useState('0');

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editEn, setEditEn] = useState('');
  const [editAm, setEditAm] = useState('');
  const [editSort, setEditSort] = useState('0');

  const load = async (key = selectedList) => {
    setLoading(true);
    try {
      const data = await apiFetch(`/api/dropdown-options?listKey=${encodeURIComponent(key)}&includeInactive=1`);
      setRows(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message || 'Failed to load options.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(selectedList);
  }, [selectedList]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (!newEn.trim()) {
      setMsg({ type: 'err', text: t('English label is required.') });
      return;
    }
    try {
      await apiFetch('/api/dropdown-options', {
        method: 'POST',
        body: JSON.stringify({
          listKey: selectedList,
          value: newVal.trim() || newEn.trim(),
          labelEn: newEn.trim(),
          labelAm: newAm.trim(),
          sortOrder: Number(newSort) || 0,
        }),
      });
      setNewVal('');
      setNewEn('');
      setNewAm('');
      setNewSort('0');
      setMsg({ type: 'ok', text: t('Dropdown option saved.') });
      await load(selectedList);
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message || 'Failed to add option.' });
    }
  };

  const handleSaveEdit = async (id: number) => {
    setMsg(null);
    try {
      await apiFetch(`/api/dropdown-options/${id}`, {
        method: 'PUT',
        body: JSON.stringify({
          labelEn: editEn.trim(),
          labelAm: editAm.trim(),
          sortOrder: Number(editSort) || 0,
        }),
      });
      setEditingId(null);
      setMsg({ type: 'ok', text: t('Option updated.') });
      await load(selectedList);
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message || 'Failed to update option.' });
    }
  };

  const handleToggleActive = async (row: DropdownOptionItem) => {
    setMsg(null);
    try {
      await apiFetch(`/api/dropdown-options/${row.id}`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: row.is_active ? 0 : 1 }),
      });
      await load(selectedList);
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message || 'Failed to update status.' });
    }
  };

  const handleDelete = async (row: DropdownOptionItem) => {
    setMsg(null);
    try {
      await apiFetch(`/api/dropdown-options/${row.id}`, { method: 'DELETE' });
      setMsg({ type: 'ok', text: t('Option removed.') });
      await load(selectedList);
    } catch (err: any) {
      setMsg({ type: 'err', text: err?.message || 'Failed to delete option.' });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6] flex items-center gap-2">
            <ListFilter className="w-4 h-4 text-[#B47B2B]" />
            {t('Dropdown Options Manager')}
          </h3>
          <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
            {t('Add, edit, and translate system-wide dropdown options in English and Amharic.')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={selectedList}
            onChange={(e) => setSelectedList(e.target.value)}
            className="px-3 py-1.5 text-xs rounded-lg border border-[#E8E2D9] dark:border-[#3A2C24] bg-white dark:bg-[#241C17]"
          >
            {LIST_LABELS.map((l) => (
              <option key={l.key} value={l.key}>
                {lang === 'am' ? `${l.am} (${l.en})` : l.en}
              </option>
            ))}
          </select>
          <ActionButton action="refresh" label={t('Refresh')} size="xs" spinning={loading} onClick={() => load(selectedList)} />
        </div>
      </div>

      {msg && (
        <div
          className={`px-3 py-2 rounded-lg text-xs flex items-center gap-2 border ${
            msg.type === 'ok'
              ? 'bg-[#F0FDF4] dark:bg-[#112618] border-[#BBF7D0] dark:border-[#166534] text-[#15803D] dark:text-[#86EFAC]'
              : 'bg-[#FEF2F2] dark:bg-[#2B1414] border-[#FECACA] dark:border-[#7F1D1D] text-[#B91C1C] dark:text-[#FCA5A5]'
          }`}
        >
          {msg.type === 'ok' ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
          <span>{msg.text}</span>
        </div>
      )}

      {/* Add new option form */}
      <form
        onSubmit={handleAdd}
        className="bg-[#FAF8F5] dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
      >
        <div className="sm:col-span-3">
          <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('English Label')} *</label>
          <input
            type="text"
            value={newEn}
            onChange={(e) => setNewEn(e.target.value)}
            placeholder="e.g. Bakery Packaging"
            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-[#E8E2D9] dark:border-[#3A2C24] bg-white dark:bg-[#241C17]"
          />
        </div>
        <div className="sm:col-span-3">
          <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Amharic Label')}</label>
          <input
            type="text"
            value={newAm}
            onChange={(e) => setNewAm(e.target.value)}
            placeholder="ለምሳሌ፡ የዳቦ ማሸጊያ"
            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-[#E8E2D9] dark:border-[#3A2C24] bg-white dark:bg-[#241C17]"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Code / Value')}</label>
          <input
            type="text"
            value={newVal}
            onChange={(e) => setNewVal(e.target.value)}
            placeholder={t('Auto from label')}
            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-[#E8E2D9] dark:border-[#3A2C24] bg-white dark:bg-[#241C17]"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Sort Order')}</label>
          <input
            type="number"
            value={newSort}
            onChange={(e) => setNewSort(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-[#E8E2D9] dark:border-[#3A2C24] bg-white dark:bg-[#241C17] font-mono-num"
          />
        </div>
        <div className="sm:col-span-2">
          <ActionButton type="submit" action="add" label={t('Add Option')} className="w-full" />
        </div>
      </form>

      {/* Options table */}
      <div className="overflow-x-auto bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl">
        <table className="w-full text-xs">
          <thead className="bg-[#FAF8F5] dark:bg-[#140F0D] border-b border-[#E8E2D9] dark:border-[#332720] text-[#6B5E53] dark:text-[#B5A89B]">
            <tr>
              <th className="text-left px-3 py-2 font-medium">{t('Code / Value')}</th>
              <th className="text-left px-3 py-2 font-medium">{t('English Label')}</th>
              <th className="text-left px-3 py-2 font-medium">{t('Amharic Label')}</th>
              <th className="text-right px-3 py-2 font-medium">{t('Order')}</th>
              <th className="text-center px-3 py-2 font-medium">{t('Status')}</th>
              <th className="text-right px-3 py-2 font-medium">{t('Actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2C221C]">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-[#6B5E53] dark:text-[#B5A89B]">
                  {loading ? t('Loading...') : t('No dropdown options configured for this list.')}
                </td>
              </tr>
            ) : (
              rows.map((r) => {
                const isEdit = editingId === r.id;
                return (
                  <tr key={r.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                    <td className="px-3 py-2 font-mono-num text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{r.value}</td>
                    <td className="px-3 py-2">
                      {isEdit ? (
                        <input
                          type="text"
                          value={editEn}
                          onChange={(e) => setEditEn(e.target.value)}
                          className="w-full px-2 py-1 text-xs rounded border border-[#E8E2D9] dark:border-[#3A2C24]"
                        />
                      ) : (
                        <span className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">{r.label_en}</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {isEdit ? (
                        <input
                          type="text"
                          value={editAm}
                          onChange={(e) => setEditAm(e.target.value)}
                          className="w-full px-2 py-1 text-xs rounded border border-[#E8E2D9] dark:border-[#3A2C24]"
                        />
                      ) : (
                        <span className="text-[#1F1713] dark:text-[#F5EFE6]">{r.label_am || '—'}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num">
                      {isEdit ? (
                        <input
                          type="number"
                          value={editSort}
                          onChange={(e) => setEditSort(e.target.value)}
                          className="w-16 px-2 py-1 text-xs rounded border border-[#E8E2D9] dark:border-[#3A2C24] text-right"
                        />
                      ) : (
                        r.sort_order
                      )}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <button
                        type="button"
                        onClick={() => handleToggleActive(r)}
                        className={`text-[11px] font-medium underline decoration-dotted cursor-pointer ${
                          r.is_active ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#8C7E72]'
                        }`}
                      >
                        {r.is_active ? t('Active') : t('Hidden')}
                      </button>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center justify-end gap-1.5">
                        {isEdit ? (
                          <>
                            <ActionButton action="save" label={t('Save')} size="xs" onClick={() => handleSaveEdit(r.id)} />
                            <ActionButton action="cancel" label={t('Cancel')} size="xs" onClick={() => setEditingId(null)} />
                          </>
                        ) : (
                          <>
                            <ActionButton
                              action="edit"
                              label={t('Edit')}
                              size="xs"
                              onClick={() => {
                                setEditingId(r.id);
                                setEditEn(r.label_en);
                                setEditAm(r.label_am || '');
                                setEditSort(String(r.sort_order || 0));
                              }}
                            />
                            <ActionButton action="delete" label={t('Delete')} size="xs" onClick={() => handleDelete(r)} />
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
