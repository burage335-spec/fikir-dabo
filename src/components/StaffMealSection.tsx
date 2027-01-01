import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Plus,
  Printer,
  Save,
  Search,
  Trash2,
  UtensilsCrossed,
} from 'lucide-react';
import { apiFetch } from '../api.ts';
import { usePreferences } from '../i18n.tsx';
import { exportRowsToCSV, formatETB, hasModuleAccess, type AuthUser } from '../types.ts';
import type { PrintableReportConfig } from '../utils/reportPdf.ts';

interface StaffMealIngredient {
  id: number;
  code: string;
  name_en: string;
  name_am: string;
  category_group: string;
  default_unit: string;
  default_unit_cost: number;
  is_active: number;
  sort_order: number;
}

interface StaffMealConsumptionItem {
  id: number;
  ingredient_id: number | null;
  ingredient_name_en: string;
  ingredient_name_am: string;
  qty: number;
  unit: string;
  unit_cost: number;
  line_total: number;
  notes?: string | null;
}

interface StaffMealConsumption {
  id: number;
  meal_no: string;
  branch_id: number;
  branch_name: string;
  meal_date: string;
  meal_type: string;
  headcount: number;
  total_amount: number;
  payment_account_code: string;
  expense_id: number | null;
  expense_no?: string | null;
  recorded_by_name?: string | null;
  created_by_name?: string | null;
  notes?: string | null;
  status: string;
  items: StaffMealConsumptionItem[];
}

interface DraftLine {
  key: string;
  ingredientId: number;
  nameEn: string;
  nameAm: string;
  qty: string;
  unit: string;
  unitCost: string;
  notes: string;
}

const MEAL_GROUPS = [
  'All',
  'Protein & Meat',
  'Grains, Legumes & Pasta',
  'Produce & Vegetables',
  'Oils & Fats',
  'Spices & Seasonings',
  'Beverages & Sweeteners',
  'General',
] as const;

const MEAL_TYPES = ['Breakfast', 'Lunch', 'Dinner', 'Tea & Coffee', 'All Day'] as const;
const UNIT_OPTIONS = ['kg', 'g', 'L', 'ml', 'pcs', 'pack', 'bundle', 'can', 'jar', 'cup'] as const;
const PAYMENT_ACCOUNTS = [
  { code: '1000', label: '1000 Cash Register' },
  { code: '1010', label: '1010 CBE Bank' },
  { code: '1030', label: '1030 Telebirr' },
];

export function StaffMealSection({
  user,
  branches,
  onOpenPrintReport,
  onDataChanged,
}: {
  user: AuthUser;
  branches: any[];
  onOpenPrintReport: (cfg: PrintableReportConfig) => void;
  onDataChanged: () => void;
}) {
  const { lang, t } = usePreferences();
  const [subTab, setSubTab] = useState<'record' | 'history' | 'catalog'>('record');
  const [ingredients, setIngredients] = useState<StaffMealIngredient[]>([]);
  const [consumptions, setConsumptions] = useState<StaffMealConsumption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');

  // Filters
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerGroup, setPickerGroup] = useState<string>('All');
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogGroup, setCatalogGroup] = useState<string>('All');
  const [historyBranch, setHistoryBranch] = useState('all');
  const [historyDateFrom, setHistoryDateFrom] = useState('');
  const [historyDateTo, setHistoryDateTo] = useState('');
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  // Record form
  const [form, setForm] = useState({
    branchId: String(branches[0]?.id || 1),
    mealDate: new Date().toISOString().slice(0, 10),
    mealType: 'Lunch' as (typeof MEAL_TYPES)[number],
    headcount: '12',
    paymentAccountCode: '1000',
    recordedByName: user.full_name || '',
    notes: '',
    postToExpenseLedger: true,
  });
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [savingMeal, setSavingMeal] = useState(false);

  // Catalog inline edits & add form
  const [ingDrafts, setIngDrafts] = useState<Record<number, { unit: string; cost: string }>>({});
  const [savingIngId, setSavingIngId] = useState<number | null>(null);
  const [newIng, setNewIng] = useState({
    nameEn: '',
    nameAm: '',
    categoryGroup: 'General',
    defaultUnit: 'kg',
    defaultUnitCost: '',
  });
  const [addingIng, setAddingIng] = useState(false);

  const canCreate = hasModuleAccess(user, 'expenses', 'create');
  const canEdit = hasModuleAccess(user, 'expenses', 'edit');
  const canApprove = hasModuleAccess(user, 'expenses', 'approve');
  const canDelete = hasModuleAccess(user, 'expenses', 'delete');

  const flashOk = (msg: string) => {
    setOkMsg(msg);
    setError('');
    setTimeout(() => setOkMsg(''), 3500);
  };

  const loadData = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (historyBranch !== 'all') params.set('branchId', historyBranch);
      if (historyDateFrom) params.set('dateFrom', historyDateFrom);
      if (historyDateTo) params.set('dateTo', historyDateTo);
      const query = params.toString() ? `?${params.toString()}` : '';
      const [ingRows, consRows] = await Promise.all([
        apiFetch<StaffMealIngredient[]>('/api/staff-meal/ingredients'),
        apiFetch<StaffMealConsumption[]>(`/api/staff-meal/consumptions${query}`),
      ]);
      setIngredients(ingRows);
      setConsumptions(consRows);
      const draftMap: Record<number, { unit: string; cost: string }> = {};
      for (const ing of ingRows) {
        draftMap[ing.id] = { unit: ing.default_unit, cost: String(ing.default_unit_cost ?? 0) };
      }
      setIngDrafts(draftMap);
      setError('');
    } catch (err: any) {
      setError(err.message || 'Failed to load staff meal data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyBranch, historyDateFrom, historyDateTo]);

  useEffect(() => {
    if (branches.length > 0 && !branches.some((b) => String(b.id) === form.branchId)) {
      setForm((prev) => ({ ...prev, branchId: String(branches[0].id) }));
    }
  }, [branches, form.branchId]);

  const filteredPickerIngredients = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    return ingredients.filter((ing) => {
      if (pickerGroup !== 'All' && ing.category_group !== pickerGroup) return false;
      if (!q) return true;
      return (
        ing.name_en.toLowerCase().includes(q) ||
        ing.name_am.toLowerCase().includes(q) ||
        ing.code.toLowerCase().includes(q)
      );
    });
  }, [ingredients, pickerSearch, pickerGroup]);

  const filteredCatalogIngredients = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    return ingredients.filter((ing) => {
      if (catalogGroup !== 'All' && ing.category_group !== catalogGroup) return false;
      if (!q) return true;
      return (
        ing.name_en.toLowerCase().includes(q) ||
        ing.name_am.toLowerCase().includes(q) ||
        ing.code.toLowerCase().includes(q)
      );
    });
  }, [ingredients, catalogSearch, catalogGroup]);

  const addIngredientLine = (ing: StaffMealIngredient) => {
    setLines((prev) => {
      if (prev.some((l) => l.ingredientId === ing.id)) return prev;
      return [
        ...prev,
        {
          key: `${ing.id}-${Date.now()}`,
          ingredientId: ing.id,
          nameEn: ing.name_en,
          nameAm: ing.name_am,
          qty: '1',
          unit: ing.default_unit || 'kg',
          unitCost: ing.default_unit_cost > 0 ? String(ing.default_unit_cost) : '',
          notes: '',
        },
      ];
    });
  };

  const removeLine = (key: string) => {
    setLines((prev) => prev.filter((l) => l.key !== key));
  };

  const updateLine = (key: string, field: keyof DraftLine, value: string) => {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, [field]: value } : l)));
  };

  const draftTotal = useMemo(
    () =>
      lines.reduce((sum, l) => {
        const q = Number(l.qty || 0);
        const c = Number(l.unitCost || 0);
        if (!Number.isFinite(q) || !Number.isFinite(c) || q <= 0 || c < 0) return sum;
        return sum + q * c;
      }, 0),
    [lines]
  );

  const headcountNum = Math.max(1, Math.round(Number(form.headcount || 1)));
  const costPerPerson = draftTotal / headcountNum;

  const totalSpent = useMemo(
    () => consumptions.reduce((s, c) => s + Number(c.total_amount || 0), 0),
    [consumptions]
  );
  const totalHeadcountServed = useMemo(
    () => consumptions.reduce((s, c) => s + Number(c.headcount || 0), 0),
    [consumptions]
  );
  const avgPerStaff = totalHeadcountServed > 0 ? totalSpent / totalHeadcountServed : 0;

  const handleSaveConsumption = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lines.length === 0) {
      setError('Select at least one ingredient from the list to record staff meal consumption.');
      return;
    }
    setSavingMeal(true);
    setError('');
    try {
      const payload = {
        branchId: Number(form.branchId),
        mealDate: form.mealDate,
        mealType: form.mealType,
        headcount: headcountNum,
        paymentAccountCode: form.paymentAccountCode,
        recordedByName: form.recordedByName.trim() || user.full_name,
        notes: form.notes.trim(),
        postToExpenseLedger: form.postToExpenseLedger,
        items: lines.map((l) => ({
          ingredientId: l.ingredientId,
          qty: Number(l.qty),
          unit: l.unit,
          unitCost: l.unitCost === '' ? 0 : Number(l.unitCost),
          notes: l.notes.trim(),
        })),
      };
      const created = await apiFetch<StaffMealConsumption>('/api/staff-meal/consumptions', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setLines([]);
      setForm((prev) => ({ ...prev, notes: '' }));
      flashOk(
        `Recorded ${created.meal_no} (${created.items.length} items · ${formatETB(created.total_amount)})${
          created.expense_no ? ` · Posted as ${created.expense_no}` : ''
        }.`
      );
      await loadData();
      onDataChanged();
      setSubTab('history');
      setExpandedId(created.id);
    } catch (err: any) {
      setError(err.message || 'Could not save staff meal consumption.');
    } finally {
      setSavingMeal(false);
    }
  };

  const handleApprove = async (id: number) => {
    try {
      await apiFetch(`/api/staff-meal/consumptions/${id}/approve`, { method: 'POST' });
      flashOk('Staff meal consumption approved and posted to General Ledger.');
      await loadData();
      onDataChanged();
    } catch (err: any) {
      setError(err.message || 'Failed to approve staff meal consumption.');
    }
  };

  const handleDeleteConsumption = async (id: number) => {
    try {
      await apiFetch(`/api/staff-meal/consumptions/${id}`, { method: 'DELETE' });
      setConfirmDeleteId(null);
      flashOk('Staff meal consumption record deleted.');
      await loadData();
      onDataChanged();
    } catch (err: any) {
      setError(err.message || 'Failed to delete staff meal consumption.');
    }
  };

  const handleSaveIngredient = async (ing: StaffMealIngredient) => {
    const draft = ingDrafts[ing.id];
    if (!draft) return;
    setSavingIngId(ing.id);
    try {
      await apiFetch(`/api/staff-meal/ingredients/${ing.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          defaultUnit: draft.unit,
          defaultUnitCost: Number(draft.cost || 0),
        }),
      });
      flashOk(`Updated ${ing.name_en} (${draft.unit} · ${formatETB(Number(draft.cost || 0))}).`);
      await loadData();
    } catch (err: any) {
      setError(err.message || 'Failed to update ingredient.');
    } finally {
      setSavingIngId(null);
    }
  };

  const handleAddIngredient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newIng.nameEn.trim()) return;
    setAddingIng(true);
    try {
      await apiFetch('/api/staff-meal/ingredients', {
        method: 'POST',
        body: JSON.stringify({
          nameEn: newIng.nameEn.trim(),
          nameAm: newIng.nameAm.trim(),
          categoryGroup: newIng.categoryGroup,
          defaultUnit: newIng.defaultUnit,
          defaultUnitCost: Number(newIng.defaultUnitCost || 0),
        }),
      });
      setNewIng({ nameEn: '', nameAm: '', categoryGroup: 'General', defaultUnit: 'kg', defaultUnitCost: '' });
      flashOk('Added new staff meal ingredient.');
      await loadData();
    } catch (err: any) {
      setError(err.message || 'Failed to add ingredient.');
    } finally {
      setAddingIng(false);
    }
  };

  const handleExportCsv = () => {
    const rows = consumptions.flatMap((c) =>
      c.items.map((it) => ({
        MealNo: c.meal_no,
        Date: c.meal_date,
        Branch: c.branch_name,
        MealType: c.meal_type,
        Headcount: c.headcount,
        Status: c.status,
        IngredientEN: it.ingredient_name_en,
        IngredientAM: it.ingredient_name_am,
        Qty: it.qty,
        Unit: it.unit,
        UnitCostETB: it.unit_cost,
        LineTotalETB: it.line_total,
        ExpenseNo: c.expense_no || '',
      }))
    );
    exportRowsToCSV(`staff-meal-consumption-${new Date().toISOString().slice(0, 10)}.csv`, rows);
  };

  const handlePrintReport = () => {
    onOpenPrintReport({
      reportKey: 'staff-meal-consumption-report',
      title: 'Staff Meal Expense & Consumption Report',
      subtitle: 'Ingredient-level Staff Meal Tracking (English & አማርኛ)',
      meta: [
        { label: 'Records', value: String(consumptions.length) },
        { label: 'Total Staff Served', value: String(totalHeadcountServed) },
      ],
      kpis: [
        { label: 'Active Ingredients', value: String(ingredients.length) },
        { label: 'Recorded Meals', value: String(consumptions.length) },
        { label: 'Total Spend', value: formatETB(totalSpent), tone: 'negative' },
        { label: 'Avg / Staff Meal', value: formatETB(avgPerStaff), tone: 'accent' },
      ],
      sections: [
        {
          title: 'Staff Meal Consumption Log',
          columns: [
            { key: 'mealNo', label: 'Ref #' },
            { key: 'date', label: 'Date' },
            { key: 'branch', label: 'Branch' },
            { key: 'mealType', label: 'Meal' },
            { key: 'staff', label: 'Staff', align: 'right' },
            { key: 'items', label: 'Items', align: 'right' },
            { key: 'status', label: 'Status' },
            { key: 'amount', label: 'Total (ETB)', align: 'right' },
          ],
          rows: consumptions.map((c) => ({
            mealNo: c.meal_no,
            date: c.meal_date,
            branch: c.branch_name,
            mealType: c.meal_type,
            staff: String(c.headcount),
            items: String(c.items.length),
            status: c.status,
            amount: formatETB(c.total_amount),
          })),
          totalsRow: {
            mealNo: 'TOTAL',
            date: '',
            branch: '',
            mealType: '',
            staff: String(totalHeadcountServed),
            items: '',
            status: '',
            amount: formatETB(totalSpent),
          },
        },
      ],
    });
  };

  return (
    <div className="space-y-4">
      {error && (
        <div className="px-4 py-2.5 rounded-lg bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] text-xs text-[#B91C1C] dark:text-[#FCA5A5]">
          {error}
        </div>
      )}
      {okMsg && (
        <div className="px-4 py-2.5 rounded-lg bg-[#F0FDF4] dark:bg-[#112618] border border-[#BBF7D0] dark:border-[#166534] text-xs text-[#15803D] dark:text-[#86EFAC]">
          {okMsg}
        </div>
      )}

      {/* Summary KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
            {lang === 'am' ? 'የሰራተኛ ምግብ ግብዓቶች' : 'Staff Meal Ingredients'}
          </div>
          <div className="mt-1 font-mono-num text-xl font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
            {ingredients.length}
          </div>
        </div>
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
            {lang === 'am' ? 'የተመዘገቡ ምግቦች' : 'Recorded Meals'}
          </div>
          <div className="mt-1 font-mono-num text-xl font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
            {consumptions.length}
          </div>
        </div>
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
            {lang === 'am' ? 'ጠቅላላ የምግብ ወጪ' : 'Total Meal Spend'}
          </div>
          <div className="mt-1 font-mono-num text-xl font-semibold text-[#B91C1C] dark:text-[#F87171]">
            {formatETB(totalSpent)}
          </div>
        </div>
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
            {lang === 'am' ? 'አማካይ ወጪ በሰራተኛ' : 'Avg / Staff Served'}
          </div>
          <div className="mt-1 font-mono-num text-xl font-semibold text-[#4A2C1D] dark:text-[#E5B966]">
            {formatETB(avgPerStaff)}
          </div>
        </div>
      </div>

      {/* Sub-navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-2 no-print">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'record', label: lang === 'am' ? 'የምግብ ፍጆታ መዝግብ' : 'Record Consumption' },
              { id: 'history', label: lang === 'am' ? `የፍጆታ ታሪክ (${consumptions.length})` : `Consumption History (${consumptions.length})` },
              { id: 'catalog', label: lang === 'am' ? `ግብዓቶች (${ingredients.length})` : `Ingredients Catalog (${ingredients.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                subTab === tab.id
                  ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                  : 'text-[#6B5E53] dark:text-[#B5A89B] hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={consumptions.length === 0}
            className="px-2.5 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg inline-flex items-center gap-1 text-[#1F1713] dark:text-[#F5EFE6] disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5 text-[#B47B2B]" /> {t('Export CSV')}
          </button>
          <button
            type="button"
            onClick={handlePrintReport}
            className="px-2.5 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg inline-flex items-center gap-1 text-[#1F1713] dark:text-[#F5EFE6]"
          >
            <Printer className="w-3.5 h-3.5 text-[#B47B2B]" /> {t('Print Report')}
          </button>
        </div>
      </div>

      {/* RECORD CONSUMPTION TAB */}
      {subTab === 'record' && (
        <form onSubmit={handleSaveConsumption} className="space-y-4">
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 space-y-4">
            <div className="flex items-center gap-2 border-b border-[#E8E2D9] dark:border-[#332720] pb-2.5">
              <UtensilsCrossed className="w-4 h-4 text-[#B47B2B]" />
              <div>
                <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                  {lang === 'am' ? 'የሰራተኛ ምግብ ወጪና ፍጆታ መመዝገቢያ' : 'Record Staff Meal Consumption'}
                </h3>
                <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                  {lang === 'am'
                    ? 'ከታች ያሉትን ግብዓቶች በመምረጥ ብዛትና ዋጋ ያስገቡ'
                    : 'Pick ingredients below, enter quantities and ETB unit prices, and optionally post directly to the Staff Meal Expense Ledger.'}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Branch')}</label>
                <select
                  value={form.branchId}
                  onChange={(e) => setForm({ ...form, branchId: e.target.value })}
                  className="w-full px-2.5 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Date')}</label>
                <input
                  type="date"
                  required
                  value={form.mealDate}
                  onChange={(e) => setForm({ ...form, mealDate: e.target.value })}
                  className="w-full px-2.5 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17] font-mono-num"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">
                  {lang === 'am' ? 'የምግብ ዓይነት' : 'Meal Type'}
                </label>
                <select
                  value={form.mealType}
                  onChange={(e) => setForm({ ...form, mealType: e.target.value as any })}
                  className="w-full px-2.5 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]"
                >
                  {MEAL_TYPES.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">
                  {lang === 'am' ? 'የሰራተኞች ብዛት' : 'Staff Headcount'}
                </label>
                <input
                  type="number"
                  min="1"
                  max="500"
                  required
                  value={form.headcount}
                  onChange={(e) => setForm({ ...form, headcount: e.target.value })}
                  className="w-full px-2.5 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17] font-mono-num"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Paid From')}</label>
                <select
                  value={form.paymentAccountCode}
                  onChange={(e) => setForm({ ...form, paymentAccountCode: e.target.value })}
                  className="w-full px-2.5 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]"
                >
                  {PAYMENT_ACCOUNTS.map((a) => (
                    <option key={a.code} value={a.code}>{a.label}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Bilingual Ingredient Picker */}
            <div className="border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3 bg-[#FAF8F5] dark:bg-[#140F0D] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-3.5 h-3.5 text-[#6B5E53] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={pickerSearch}
                    onChange={(e) => setPickerSearch(e.target.value)}
                    placeholder={lang === 'am' ? 'ግብዓት ፈልግ (በእንግሊዝኛ ወይም በአማርኛ)...' : 'Search ingredient in English or አማርኛ...'}
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  />
                </div>
                <select
                  value={pickerGroup}
                  onChange={(e) => setPickerGroup(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                >
                  {MEAL_GROUPS.map((g) => (
                    <option key={g} value={g}>{g}</option>
                  ))}
                </select>
              </div>

              {loading ? (
                <div className="text-xs text-[#6B5E53] py-3 text-center">Loading ingredients...</div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2 max-h-60 overflow-y-auto pr-1">
                  {filteredPickerIngredients.map((ing) => {
                    const selected = lines.some((l) => l.ingredientId === ing.id);
                    return (
                      <button
                        key={ing.id}
                        type="button"
                        onClick={() => addIngredientLine(ing)}
                        disabled={selected}
                        className={`text-left px-2.5 py-2 rounded-lg border text-xs transition-colors flex items-center justify-between gap-2 ${
                          selected
                            ? 'bg-[#F0FDF4] dark:bg-[#112618] border-[#BBF7D0] dark:border-[#166534] text-[#15803D] dark:text-[#86EFAC]'
                            : 'bg-white dark:bg-[#1B1512] border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-medium truncate">{ing.name_en}</div>
                          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] truncate">
                            {ing.name_am} · {ing.default_unit}
                            {ing.default_unit_cost > 0 ? ` · ${formatETB(ing.default_unit_cost)}` : ''}
                          </div>
                        </div>
                        {selected ? (
                          <Check className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <Plus className="w-3.5 h-3.5 text-[#B47B2B] shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Selected Ingredient Lines Table */}
            <div className="border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-hidden">
              <div className="px-3.5 py-2 bg-[#F4EFE8] dark:bg-[#241C17] border-b border-[#E8E2D9] dark:border-[#332720] flex items-center justify-between text-xs">
                <span className="font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                  {lang === 'am' ? 'የተመረጡ ግብዓቶች' : 'Selected Ingredients'} ({lines.length})
                </span>
                {lines.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setLines([])}
                    className="text-[11px] text-[#B91C1C] dark:text-[#F87171] hover:underline"
                  >
                    {lang === 'am' ? 'ሁሉንም አጽዳ' : 'Clear all'}
                  </button>
                )}
              </div>
              {lines.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                  {lang === 'am'
                    ? 'ከላይ ያሉትን ግብዓቶች ጠቅ በማድረግ ወደ ዝርዝሩ ያክሉ'
                    : 'Click any ingredient above to add it to this staff meal consumption record.'}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-[#FAF8F5] dark:bg-[#140F0D] border-b border-[#E8E2D9] dark:border-[#332720]">
                      <tr>
                        <th className="text-left px-3 py-2">{lang === 'am' ? 'ግብዓት' : 'Ingredient (EN / አማርኛ)'}</th>
                        <th className="text-right px-3 py-2 w-24">{t('Qty')}</th>
                        <th className="text-left px-3 py-2 w-24">{t('Unit')}</th>
                        <th className="text-right px-3 py-2 w-32">{lang === 'am' ? 'ነጠላ ዋጋ (ETB)' : 'Unit Cost (ETB)'}</th>
                        <th className="text-right px-3 py-2 w-32">{t('Total')}</th>
                        <th className="text-right px-3 py-2 w-12" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                      {lines.map((line) => {
                        const rowTotal = Math.max(0, Number(line.qty || 0)) * Math.max(0, Number(line.unitCost || 0));
                        return (
                          <tr key={line.key}>
                            <td className="px-3 py-2">
                              <div className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">{line.nameEn}</div>
                              <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{line.nameAm}</div>
                            </td>
                            <td className="px-3 py-2 text-right">
                              <input
                                type="number"
                                min="0.001"
                                step="0.001"
                                required
                                value={line.qty}
                                onChange={(e) => updateLine(line.key, 'qty', e.target.value)}
                                className="w-20 px-2 py-1 text-right border border-[#E8E2D9] dark:border-[#332720] rounded bg-white dark:bg-[#1B1512] font-mono-num"
                              />
                            </td>
                            <td className="px-3 py-2">
                              <select
                                value={line.unit}
                                onChange={(e) => updateLine(line.key, 'unit', e.target.value)}
                                className="w-20 px-1.5 py-1 border border-[#E8E2D9] dark:border-[#332720] rounded bg-white dark:bg-[#1B1512]"
                              >
                                {UNIT_OPTIONS.map((u) => (
                                  <option key={u} value={u}>{u}</option>
                                ))}
                              </select>
                            </td>
                            <td className="px-3 py-2 text-right">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                placeholder="0.00"
                                value={line.unitCost}
                                onChange={(e) => updateLine(line.key, 'unitCost', e.target.value)}
                                className="w-28 px-2 py-1 text-right border border-[#E8E2D9] dark:border-[#332720] rounded bg-white dark:bg-[#1B1512] font-mono-num"
                              />
                            </td>
                            <td className="px-3 py-2 text-right font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                              {formatETB(rowTotal)}
                            </td>
                            <td className="px-3 py-2 text-right">
                              <button
                                type="button"
                                onClick={() => removeLine(line.key)}
                                className="p-1 text-[#B91C1C] dark:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#2B1414] rounded"
                                aria-label={`Remove ${line.nameEn}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-center pt-1">
              <div className="space-y-2">
                <input
                  type="text"
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder={lang === 'am' ? 'ተጨማሪ ማስታወሻ (አማራጭ)' : 'Notes (e.g. Friday lunch shiro & key wat, tea break...)'}
                  className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]"
                />
                <label className="inline-flex items-center gap-2 text-xs text-[#1F1713] dark:text-[#F5EFE6] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.postToExpenseLedger}
                    onChange={(e) => setForm({ ...form, postToExpenseLedger: e.target.checked })}
                    className="rounded border-[#E8E2D9]"
                  />
                  <span>
                    {lang === 'am'
                      ? 'በወጪ መዝገብ ውስጥ እንደ "የሰራተኛ ምግብ" መዝግብ'
                      : 'Post total automatically to Expense Ledger under Staff Meal'}
                  </span>
                </label>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-4">
                <div className="text-right">
                  <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                    {lang === 'am' ? 'ጠቅላላ / በሰራተኛ' : 'Total / Per Staff'}
                  </div>
                  <div className="font-mono-num text-base font-bold text-[#4A2C1D] dark:text-[#E5B966]">
                    {formatETB(draftTotal)}
                    <span className="text-xs font-normal text-[#6B5E53] dark:text-[#B5A89B]">
                      {' '}· {formatETB(costPerPerson)}/staff
                    </span>
                  </div>
                </div>
                {canCreate && (
                  <button
                    type="submit"
                    disabled={savingMeal || lines.length === 0}
                    className="px-4 py-2.5 text-xs font-medium bg-[#4A2C1D] hover:bg-[#382115] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingMeal
                      ? (lang === 'am' ? 'በመመዝገብ ላይ...' : 'Saving...')
                      : (lang === 'am' ? 'ፍጆታ መዝግብ' : 'Save Consumption')}
                  </button>
                )}
              </div>
            </div>
          </div>
        </form>
      )}

      {/* HISTORY TAB */}
      {subTab === 'history' && (
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E8E2D9] dark:border-[#332720] bg-[#FAF8F5] dark:bg-[#241C17] flex flex-wrap items-center justify-between gap-2 text-xs">
            <h3 className="font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
              {lang === 'am' ? 'የሰራተኛ ምግብ ፍጆታ ታሪክ' : 'Staff Meal Consumption History'} ({consumptions.length})
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={historyBranch}
                onChange={(e) => setHistoryBranch(e.target.value)}
                className="px-2.5 py-1.5 border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-white dark:bg-[#1B1512]"
              >
                <option value="all">{t('All Branches')}</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
              <input
                type="date"
                value={historyDateFrom}
                onChange={(e) => setHistoryDateFrom(e.target.value)}
                className="px-2 py-1.5 border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-white dark:bg-[#1B1512] font-mono-num"
              />
              <input
                type="date"
                value={historyDateTo}
                onChange={(e) => setHistoryDateTo(e.target.value)}
                className="px-2 py-1.5 border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-white dark:bg-[#1B1512] font-mono-num"
              />
            </div>
          </div>

          {consumptions.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-[#6B5E53] dark:text-[#B5A89B]">
              {lang === 'am'
                ? 'እስካሁን የተመዘገበ የሰራተኛ ምግብ ፍጆታ የለም።'
                : 'No staff meal consumption records yet. Use "Record Consumption" to log today’s meal.'}
            </div>
          ) : (
            <div className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
              {consumptions.map((c) => {
                const isOpen = expandedId === c.id;
                return (
                  <div key={c.id} className="text-xs">
                    <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                      <button
                        type="button"
                        onClick={() => setExpandedId(isOpen ? null : c.id)}
                        className="flex items-center gap-2 text-left min-w-0 flex-1"
                      >
                        {isOpen ? (
                          <ChevronUp className="w-4 h-4 text-[#B47B2B] shrink-0" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-[#6B5E53] shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                            <span className="font-mono-num">{c.meal_no}</span> · {c.meal_type} · {c.branch_name}
                          </div>
                          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                            <span className="font-mono-num">{c.meal_date}</span> · {c.headcount} staff · {c.items.length} ingredients
                            {c.expense_no ? ` · Ledger ${c.expense_no}` : ''}
                          </div>
                        </div>
                      </button>
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-2 py-0.5 text-[10px] font-medium rounded border ${
                            c.status === 'Approved'
                              ? 'bg-[#F0FDF4] dark:bg-[#112618] text-[#15803D] dark:text-[#86EFAC] border-[#BBF7D0] dark:border-[#166534]'
                              : 'bg-[#FEF3C7] dark:bg-[#3A280A] text-[#92400E] dark:text-[#FCD34D] border-[#FDE68A] dark:border-[#92400E]'
                          }`}
                        >
                          {t(c.status)}
                        </span>
                        <span className="font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6] min-w-[90px] text-right">
                          {formatETB(c.total_amount)}
                        </span>
                        {c.status === 'Pending' && canApprove && (
                          <button
                            type="button"
                            onClick={() => handleApprove(c.id)}
                            className="px-2.5 py-1 text-[11px] bg-[#15803D] text-white rounded inline-flex items-center gap-1"
                          >
                            <Check className="w-3 h-3" /> {t('Approve')}
                          </button>
                        )}
                        {canDelete && (
                          confirmDeleteId === c.id ? (
                            <button
                              type="button"
                              onClick={() => handleDeleteConsumption(c.id)}
                              className="px-2 py-1 text-[11px] bg-[#B91C1C] text-white rounded"
                            >
                              {t('Confirm')}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(c.id)}
                              className="p-1 text-[#B91C1C] dark:text-[#F87171] border border-[#E8E2D9] dark:border-[#332720] rounded"
                              aria-label={`Delete ${c.meal_no}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )
                        )}
                      </div>
                    </div>

                    {isOpen && (
                      <div className="px-4 pb-3 bg-[#FAF8F5] dark:bg-[#140F0D] border-t border-[#F1ECE4] dark:border-[#2A201A]">
                        {c.notes && (
                          <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] pt-2 pb-1">
                            {t('Notes')}: {c.notes}
                          </p>
                        )}
                        <div className="overflow-x-auto pt-2">
                          <table className="w-full text-[11px]">
                            <thead>
                              <tr className="text-[#6B5E53] dark:text-[#B5A89B] border-b border-[#E8E2D9] dark:border-[#332720]">
                                <th className="text-left py-1.5 pr-3">Ingredient (EN)</th>
                                <th className="text-left py-1.5 pr-3">አማርኛ</th>
                                <th className="text-right py-1.5 px-2">Qty</th>
                                <th className="text-right py-1.5 px-2">Unit Cost</th>
                                <th className="text-right py-1.5 pl-2">Line Total</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#EFEAE2] dark:divide-[#2A201A]">
                              {c.items.map((it) => (
                                <tr key={it.id}>
                                  <td className="py-1.5 pr-3 font-medium text-[#1F1713] dark:text-[#F5EFE6]">{it.ingredient_name_en}</td>
                                  <td className="py-1.5 pr-3 text-[#6B5E53] dark:text-[#B5A89B]">{it.ingredient_name_am}</td>
                                  <td className="py-1.5 px-2 text-right font-mono-num">{it.qty} {it.unit}</td>
                                  <td className="py-1.5 px-2 text-right font-mono-num">{formatETB(it.unit_cost)}</td>
                                  <td className="py-1.5 pl-2 text-right font-mono-num font-semibold">{formatETB(it.line_total)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* INGREDIENTS CATALOG TAB */}
      {subTab === 'catalog' && (
        <div className="space-y-4">
          {canCreate && (
            <form
              onSubmit={handleAddIngredient}
              className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 grid grid-cols-1 sm:grid-cols-6 gap-2.5 items-end text-xs"
            >
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">Name (English)</label>
                <input
                  required
                  value={newIng.nameEn}
                  onChange={(e) => setNewIng({ ...newIng, nameEn: e.target.value })}
                  placeholder="e.g. Cabbage"
                  className="w-full px-2.5 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">ስም (አማርኛ)</label>
                <input
                  value={newIng.nameAm}
                  onChange={(e) => setNewIng({ ...newIng, nameAm: e.target.value })}
                  placeholder="ምሳሌ፡ ጥቅል ጎመን"
                  className="w-full px-2.5 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">Group</label>
                <select
                  value={newIng.categoryGroup}
                  onChange={(e) => setNewIng({ ...newIng, categoryGroup: e.target.value })}
                  className="w-full px-2.5 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]"
                >
                  {MEAL_GROUPS.filter((g) => g !== 'All').map((g) => (
                    <option key={g} value={g}>{g}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">Default Unit</label>
                <select
                  value={newIng.defaultUnit}
                  onChange={(e) => setNewIng({ ...newIng, defaultUnit: e.target.value })}
                  className="w-full px-2.5 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]"
                >
                  {UNIT_OPTIONS.map((u) => (
                    <option key={u} value={u}>{u}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">Default Cost (ETB)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={newIng.defaultUnitCost}
                  onChange={(e) => setNewIng({ ...newIng, defaultUnitCost: e.target.value })}
                  placeholder="0.00"
                  className="w-full px-2.5 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17] font-mono-num"
                />
              </div>
              <button
                type="submit"
                disabled={addingIng}
                className="px-3 py-2 bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg inline-flex items-center justify-center gap-1 disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" /> {addingIng ? 'Adding...' : 'Add Item'}
              </button>
            </form>
          )}

          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E8E2D9] dark:border-[#332720] bg-[#FAF8F5] dark:bg-[#241C17] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                {lang === 'am' ? 'የሰራተኛ ምግብ ግብዓቶች ዝርዝር' : 'Staff Meal Ingredients Catalog'} ({filteredCatalogIngredients.length})
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#6B5E53] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)}
                    placeholder="Filter EN / አማርኛ..."
                    className="pl-8 pr-3 py-1.5 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  />
                </div>
                <select
                  value={catalogGroup}
                  onChange={(e) => setCatalogGroup(e.target.value)}
                  className="px-2.5 py-1.5 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                >
                  {MEAL_GROUPS.map((g) => (
                    <option key={g} value={g}>{g}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F4EFE8] dark:bg-[#241C17] border-b border-[#E8E2D9] dark:border-[#332720]">
                  <tr>
                    <th className="text-left px-4 py-2.5">Code</th>
                    <th className="text-left px-4 py-2.5">Ingredient (English)</th>
                    <th className="text-left px-4 py-2.5">ስም (አማርኛ)</th>
                    <th className="text-left px-4 py-2.5">Group</th>
                    <th className="text-left px-4 py-2.5">Default Unit</th>
                    <th className="text-right px-4 py-2.5">Default Cost (ETB)</th>
                    <th className="text-right px-4 py-2.5">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                  {filteredCatalogIngredients.map((ing) => {
                    const draft = ingDrafts[ing.id] || { unit: ing.default_unit, cost: String(ing.default_unit_cost ?? 0) };
                    return (
                      <tr key={ing.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                        <td className="px-4 py-2 font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">{ing.code}</td>
                        <td className="px-4 py-2 font-medium text-[#1F1713] dark:text-[#F5EFE6]">{ing.name_en}</td>
                        <td className="px-4 py-2 text-[#4A2C1D] dark:text-[#E5B966]">{ing.name_am}</td>
                        <td className="px-4 py-2 text-[#6B5E53] dark:text-[#B5A89B]">{ing.category_group}</td>
                        <td className="px-4 py-2">
                          <select
                            disabled={!canEdit}
                            value={draft.unit}
                            onChange={(e) =>
                              setIngDrafts({ ...ingDrafts, [ing.id]: { ...draft, unit: e.target.value } })
                            }
                            className="px-2 py-1 border border-[#E8E2D9] dark:border-[#332720] rounded bg-white dark:bg-[#1B1512]"
                          >
                            {UNIT_OPTIONS.map((u) => (
                              <option key={u} value={u}>{u}</option>
                            ))}
                          </select>
                        </td>
                        <td className="px-4 py-2 text-right">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            disabled={!canEdit}
                            value={draft.cost}
                            onChange={(e) =>
                              setIngDrafts({ ...ingDrafts, [ing.id]: { ...draft, cost: e.target.value } })
                            }
                            className="w-24 px-2 py-1 text-right border border-[#E8E2D9] dark:border-[#332720] rounded bg-white dark:bg-[#1B1512] font-mono-num"
                          />
                        </td>
                        <td className="px-4 py-2 text-right">
                          {canEdit && (
                            <button
                              type="button"
                              disabled={savingIngId === ing.id}
                              onClick={() => handleSaveIngredient(ing)}
                              className="px-2.5 py-1 text-[11px] bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded inline-flex items-center gap-1 disabled:opacity-50"
                            >
                              <Save className="w-3 h-3" /> {savingIngId === ing.id ? '...' : t('Save')}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
