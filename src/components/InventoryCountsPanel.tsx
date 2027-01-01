import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Download,
  Loader2,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  Trash2,
  ArrowLeft,
} from 'lucide-react';
import { apiFetch } from '../api.ts';
import { usePreferences } from '../i18n.tsx';
import { exportRowsToCSV, formatETB, hasModuleAccess, type AuthUser } from '../types.ts';
import { extractShopInfo } from '../utils/orderPdf.ts';
import type { PrintableReportConfig } from '../utils/reportPdf.ts';
import { downloadMaterialsCountSheetPdf, type CountSheetMaterialRow } from '../utils/inventoryCountSheetPdf.ts';
import { ReportPrintModal } from './ReportPrintModal.tsx';

type CountType = 'Daily' | 'Weekly' | 'Monthly';

interface InventoryCountsPanelProps {
  user: AuthUser;
  warehouses?: any[];
  onStockChanged?: () => void | Promise<void>;
  settings?: Record<string, string>;
  materialsOnly?: boolean;
  defaultCountType?: CountType;
}

function roundQty(v: number): number {
  return Math.round(v * 10000) / 10000;
}

function roundMoney(v: number): number {
  return Math.round(v * 100) / 100;
}

export function InventoryCountsPanel({
  user,
  warehouses: externalWarehouses,
  onStockChanged,
  settings: externalSettings,
  materialsOnly = false,
  defaultCountType = 'Daily',
}: InventoryCountsPanelProps) {
  const { t } = usePreferences();
  const [activeType, setActiveType] = useState<CountType>(defaultCountType);
  const [warehouses, setWarehouses] = useState<any[]>(externalWarehouses || []);
  const [settings, setSettings] = useState<Record<string, string>>(externalSettings || {});
  const [counts, setCounts] = useState<any[]>([]);
  const [selectedCount, setSelectedCount] = useState<any | null>(null);
  const [draftItems, setDraftItems] = useState<Record<number, { countedQty: string; notes: string }>>({});
  const [draftNotes, setDraftNotes] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [applying, setApplying] = useState(false);
  const [confirmApply, setConfirmApply] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<any | null>(null);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const [printReport, setPrintReport] = useState<PrintableReportConfig | null>(null);
  const [printingSheet, setPrintingSheet] = useState(false);

  const [genForm, setGenForm] = useState<{
    countDate: string;
    warehouseId: string;
    productType: string;
    notes: string;
  }>({
    countDate: new Date().toISOString().slice(0, 10),
    warehouseId: 'all',
    productType: materialsOnly ? 'all_materials' : 'all',
    notes: '',
  });

  useEffect(() => {
    if (externalWarehouses && externalWarehouses.length > 0) setWarehouses(externalWarehouses);
  }, [externalWarehouses]);

  useEffect(() => {
    if (externalSettings) setSettings(externalSettings);
  }, [externalSettings]);

  const loadList = async (typeFilter: CountType = activeType) => {
    setLoading(true);
    try {
      const [list, whs, cfg] = await Promise.all([
        apiFetch(`/api/inventory/counts?type=${encodeURIComponent(typeFilter)}`),
        externalWarehouses && externalWarehouses.length > 0 ? Promise.resolve(externalWarehouses) : apiFetch('/api/warehouses'),
        externalSettings && Object.keys(externalSettings).length > 0
          ? Promise.resolve(externalSettings)
          : apiFetch('/api/settings').catch(() => ({})),
      ]);
      setCounts(Array.isArray(list) ? list : []);
      if (Array.isArray(whs)) setWarehouses(whs);
      if (cfg) setSettings(cfg);
    } catch (e: any) {
      setError(e.message || 'Failed to load inventory counts.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadList(activeType);
  }, [activeType]);

  const hydrateDraft = (detail: any) => {
    const map: Record<number, { countedQty: string; notes: string }> = {};
    for (const item of detail.items || []) {
      map[item.id] = {
        countedQty: String(item.counted_qty ?? item.system_qty ?? 0),
        notes: String(item.notes || ''),
      };
    }
    setDraftItems(map);
    setDraftNotes(String(detail.notes || ''));
    setSelectedCount(detail);
    setSearch('');
  };

  const openCount = async (id: number) => {
    setError('');
    setOkMsg('');
    setLoading(true);
    try {
      const detail = await apiFetch(`/api/inventory/counts/${id}`);
      hydrateDraft(detail);
    } catch (e: any) {
      setError(e.message || 'Failed to open inventory count.');
    } finally {
      setLoading(false);
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setOkMsg('');
    setGenerating(true);
    try {
      const created = await apiFetch('/api/inventory/counts/generate', {
        method: 'POST',
        body: JSON.stringify({
          countType: activeType,
          countDate: genForm.countDate,
          warehouseId: genForm.warehouseId,
          productType: genForm.productType,
          notes: genForm.notes,
        }),
      });
      setGenForm((prev) => ({ ...prev, notes: '' }));
      hydrateDraft(created);
      setOkMsg(`${activeType} inventory count ${created.count_no} generated (${created.items?.length || 0} items).`);
      await loadList(activeType);
    } catch (err: any) {
      setError(err.message || 'Failed to generate inventory count.');
    } finally {
      setGenerating(false);
    }
  };

  const persistDraft = async (silent = false): Promise<any | null> => {
    if (!selectedCount) return null;
    const payloadItems = (selectedCount.items || []).map((item: any) => {
      const d = draftItems[item.id];
      const val = d ? Number(d.countedQty) : Number(item.counted_qty || 0);
      return {
        id: item.id,
        countedQty: Number.isFinite(val) && val >= 0 ? val : 0,
        notes: d?.notes ?? item.notes ?? '',
      };
    });
    const updated = await apiFetch(`/api/inventory/counts/${selectedCount.id}`, {
      method: 'PUT',
      body: JSON.stringify({ items: payloadItems, notes: draftNotes }),
    });
    hydrateDraft(updated);
    if (!silent) setOkMsg(`Saved ${updated.count_no} draft.`);
    await loadList(activeType);
    return updated;
  };

  const handleSaveDraft = async () => {
    if (!selectedCount) return;
    setError('');
    setOkMsg('');
    setSaving(true);
    try {
      await persistDraft(false);
    } catch (err: any) {
      setError(err.message || 'Failed to save draft.');
    } finally {
      setSaving(false);
    }
  };

  const handleApplyToStock = async () => {
    if (!selectedCount) return;
    setError('');
    setOkMsg('');
    setApplying(true);
    try {
      await persistDraft(true);
      const res = await apiFetch<{ ok: boolean; message: string; count: any }>(
        `/api/inventory/counts/${selectedCount.id}/apply`,
        { method: 'POST' }
      );
      hydrateDraft(res.count);
      setConfirmApply(false);
      setOkMsg(res.message || 'Inventory count applied to live stock.');
      await loadList(activeType);
      if (onStockChanged) await onStockChanged();
    } catch (err: any) {
      setError(err.message || 'Failed to apply inventory count.');
      setConfirmApply(false);
    } finally {
      setApplying(false);
    }
  };

  const handleDeleteCount = async () => {
    if (!confirmDelete) return;
    setError('');
    setOkMsg('');
    try {
      await apiFetch(`/api/inventory/counts/${confirmDelete.id}`, { method: 'DELETE' });
      setOkMsg(`Deleted draft count ${confirmDelete.count_no}.`);
      if (selectedCount?.id === confirmDelete.id) {
        setSelectedCount(null);
      }
      setConfirmDelete(null);
      await loadList(activeType);
    } catch (err: any) {
      setError(err.message || 'Failed to delete count.');
      setConfirmDelete(null);
    }
  };

  const handleFillSystem = () => {
    if (!selectedCount || selectedCount.status === 'Applied') return;
    const next: Record<number, { countedQty: string; notes: string }> = { ...draftItems };
    for (const item of selectedCount.items || []) {
      next[item.id] = {
        countedQty: String(item.system_qty ?? 0),
        notes: next[item.id]?.notes ?? item.notes ?? '',
      };
    }
    setDraftItems(next);
  };

  const computedRows = useMemo(() => {
    if (!selectedCount) return [];
    const q = search.trim().toLowerCase();
    return (selectedCount.items || [])
      .map((item: any) => {
        const draft = draftItems[item.id];
        const rawStr = draft ? draft.countedQty : String(item.counted_qty ?? item.system_qty ?? 0);
        const parsed = rawStr === '' ? 0 : Number(rawStr);
        const countedQty = Number.isFinite(parsed) && parsed >= 0 ? roundQty(parsed) : 0;
        const sysQty = roundQty(Number(item.system_qty || 0));
        const varianceQty = roundQty(countedQty - sysQty);
        const unitCost = roundMoney(Number(item.unit_cost || 0));
        const varianceValue = roundMoney(varianceQty * unitCost);
        return {
          ...item,
          rawCountedStr: rawStr,
          countedQty,
          varianceQty,
          varianceValue,
          itemNotes: draft ? draft.notes : String(item.notes || ''),
        };
      })
      .filter((r: any) => {
        if (!q) return true;
        return (
          String(r.product_code || '').toLowerCase().includes(q) ||
          String(r.product_name || '').toLowerCase().includes(q) ||
          String(r.category_name || '').toLowerCase().includes(q) ||
          String(r.warehouse_name || '').toLowerCase().includes(q)
        );
      });
  }, [selectedCount, draftItems, search]);

  const liveTotals = useMemo(() => {
    if (!selectedCount) return { sysQty: 0, cntQty: 0, varQty: 0, varVal: 0, diffCount: 0 };
    let sysQty = 0;
    let cntQty = 0;
    let varQty = 0;
    let varVal = 0;
    let diffCount = 0;
    for (const item of selectedCount.items || []) {
      const draft = draftItems[item.id];
      const parsed = draft ? (draft.countedQty === '' ? 0 : Number(draft.countedQty)) : Number(item.counted_qty || 0);
      const cnt = Number.isFinite(parsed) && parsed >= 0 ? roundQty(parsed) : 0;
      const sys = roundQty(Number(item.system_qty || 0));
      const vq = roundQty(cnt - sys);
      const vv = roundMoney(vq * Number(item.unit_cost || 0));
      sysQty = roundQty(sysQty + sys);
      cntQty = roundQty(cntQty + cnt);
      varQty = roundQty(varQty + vq);
      varVal = roundMoney(varVal + vv);
      if (vq !== 0) diffCount += 1;
    }
    return { sysQty, cntQty, varQty, varVal, diffCount };
  }, [selectedCount, draftItems]);

  const openPrintForCount = (detail: any) => {
    const items = detail.items || [];
    const totalSys = items.reduce((s: number, it: any) => s + Number(it.system_qty || 0), 0);
    const totalCnt = items.reduce((s: number, it: any) => {
      const d = selectedCount?.id === detail.id ? draftItems[it.id] : null;
      const val = d ? Number(d.countedQty || 0) : Number(it.counted_qty || 0);
      return s + (Number.isFinite(val) ? val : 0);
    }, 0);
    const totalVarQty = roundQty(totalCnt - totalSys);
    const totalVarVal = roundMoney(
      items.reduce((s: number, it: any) => {
        const d = selectedCount?.id === detail.id ? draftItems[it.id] : null;
        const val = d ? Number(d.countedQty || 0) : Number(it.counted_qty || 0);
        const vq = (Number.isFinite(val) ? val : 0) - Number(it.system_qty || 0);
        return s + vq * Number(it.unit_cost || 0);
      }, 0)
    );

    setPrintReport({
      reportKey: `inventory-count-${detail.count_no}`,
      title: `${detail.count_type} Inventory Count Sheet`,
      subtitle: `Count #: ${detail.count_no} | Period: ${detail.period_start} to ${detail.period_end}`,
      defaultOrientation: 'landscape',
      meta: [
        { label: 'Count Type', value: detail.count_type },
        { label: 'Status', value: detail.status },
        { label: 'Warehouse', value: detail.warehouse_name || 'All Warehouses' },
        { label: 'Period', value: `${detail.period_start} to ${detail.period_end}` },
      ],
      kpis: [
        { label: 'Items Counted', value: String(items.length) },
        { label: 'System Qty', value: roundQty(totalSys).toLocaleString() },
        { label: 'Counted Qty', value: roundQty(totalCnt).toLocaleString() },
        {
          label: 'Net Variance (ETB)',
          value: `${totalVarVal >= 0 ? '+' : ''}${formatETB(totalVarVal)}`,
          tone: totalVarVal < 0 ? 'negative' : totalVarVal > 0 ? 'positive' : 'default',
        },
      ],
      sections: [
        {
          title: `${detail.count_type} Stock Count Details`,
          columns: [
            { key: 'code', label: 'SKU' },
            { key: 'name', label: 'Product' },
            { key: 'wh', label: 'Store' },
            { key: 'inQty', label: 'In', align: 'right' },
            { key: 'outQty', label: 'Out', align: 'right' },
            { key: 'sysQty', label: 'System Qty', align: 'right' },
            { key: 'cntQty', label: 'Counted Qty', align: 'right' },
            { key: 'varQty', label: 'Variance', align: 'right' },
            { key: 'cost', label: 'Unit Cost', align: 'right' },
            { key: 'varVal', label: 'Var Value', align: 'right' },
          ],
          rows: items.map((it: any) => {
            const d = selectedCount?.id === detail.id ? draftItems[it.id] : null;
            const cnt = d ? Number(d.countedQty || 0) : Number(it.counted_qty || 0);
            const vq = roundQty(cnt - Number(it.system_qty || 0));
            const vv = roundMoney(vq * Number(it.unit_cost || 0));
            return {
              code: it.product_code,
              name: `${it.product_name} (${it.unit})`,
              wh: it.warehouse_name,
              inQty: Number(it.period_in_qty || 0),
              outQty: Number(it.period_out_qty || 0),
              sysQty: Number(it.system_qty || 0),
              cntQty: cnt,
              varQty: vq >= 0 ? `+${vq}` : String(vq),
              cost: formatETB(it.unit_cost),
              varVal: `${vv >= 0 ? '+' : ''}${formatETB(vv)}`,
            };
          }),
          totalsRow: {
            code: 'TOTAL',
            name: `${items.length} item(s)`,
            wh: '',
            inQty: '',
            outQty: '',
            sysQty: roundQty(totalSys),
            cntQty: roundQty(totalCnt),
            varQty: totalVarQty >= 0 ? `+${totalVarQty}` : String(totalVarQty),
            cost: '',
            varVal: `${totalVarVal >= 0 ? '+' : ''}${formatETB(totalVarVal)}`,
          },
        },
      ],
      notes: detail.notes || undefined,
    });
  };

  const handlePrintMaterialsSheetPdf = async (blindCount: boolean, sourceCount?: any) => {
    setError('');
    setPrintingSheet(true);
    try {
      const shop = extractShopInfo(settings);
      if (sourceCount && Array.isArray(sourceCount.items)) {
        const rows: CountSheetMaterialRow[] = sourceCount.items
          .filter((it: any) => !materialsOnly || it.product_type !== 'Finished Good')
          .map((it: any) => {
            const d = selectedCount?.id === sourceCount.id ? draftItems[it.id] : null;
            const hasDraft = Boolean(d && d.countedQty !== '');
            return {
              code: String(it.product_code || ''),
              name: String(it.product_name || ''),
              productType: String(it.product_type || 'Other Materials'),
              unit: String(it.unit || 'pcs'),
              categoryName: String(it.category_name || ''),
              systemQty: Number(it.system_qty || 0),
              countedQty: blindCount ? null : hasDraft ? Number(d!.countedQty) : null,
              notes: String(d?.notes ?? it.notes ?? ''),
            };
          });
        downloadMaterialsCountSheetPdf(rows, shop, {
          countType: sourceCount.count_type || activeType,
          countDate: sourceCount.count_date || genForm.countDate,
          warehouseName: sourceCount.warehouse_name || 'All Warehouses',
          sheetNo: sourceCount.count_no,
          blindCount,
          includeWriteInRows: true,
          preparedBy: user.full_name,
          notes: sourceCount.notes || '',
        });
        setOkMsg(`Downloaded printable ${blindCount ? 'blind ' : ''}materials count sheet PDF (${rows.length} items).`);
        return;
      }

      const [prods, inv] = await Promise.all([
        apiFetch<any[]>('/api/products'),
        apiFetch<any[]>('/api/inventory'),
      ]);
      const selectedWhId = genForm.warehouseId !== 'all' ? Number(genForm.warehouseId) : null;
      const whObj = selectedWhId ? warehouses.find((w) => Number(w.id) === selectedWhId) : null;
      const stockMap = new Map<number, number>();
      for (const row of Array.isArray(inv) ? inv : []) {
        if (selectedWhId && Number(row.warehouse_id) !== selectedWhId) continue;
        const pid = Number(row.product_id);
        stockMap.set(pid, (stockMap.get(pid) || 0) + Number(row.qty_on_hand || 0));
      }

      const materialProducts = (Array.isArray(prods) ? prods : []).filter((p) => {
        if (!p.is_active) return false;
        if (p.product_type === 'Finished Good') return false;
        if (genForm.productType === 'Raw Material' || genForm.productType === 'Packaging' || genForm.productType === 'Consumables') {
          return p.product_type === genForm.productType;
        }
        if (genForm.productType === 'Other Materials') {
          return !['Raw Material', 'Packaging', 'Consumables'].includes(String(p.product_type || ''));
        }
        return true;
      });

      const rows: CountSheetMaterialRow[] = materialProducts.map((p) => ({
        code: String(p.code || ''),
        name: String(p.name || ''),
        productType: String(p.product_type || 'Other Materials'),
        unit: String(p.unit || 'pcs'),
        categoryName: String(p.category_name || ''),
        systemQty: Number(stockMap.get(Number(p.id)) || 0),
        countedQty: null,
        notes: '',
      }));

      downloadMaterialsCountSheetPdf(rows, shop, {
        countType: activeType,
        countDate: genForm.countDate,
        warehouseName: whObj?.name || 'All Warehouses',
        blindCount,
        includeWriteInRows: true,
        preparedBy: user.full_name,
        notes: genForm.notes || '',
      });
      setOkMsg(`Downloaded printable ${blindCount ? 'blind ' : ''}materials count sheet PDF (${rows.length} items across Raw, Packaging, Consumables & Other).`);
    } catch (err: any) {
      setError(err.message || 'Failed to generate printable count sheet PDF.');
    } finally {
      setPrintingSheet(false);
    }
  };

  const handleExportCsv = () => {
    if (!selectedCount) return;
    exportRowsToCSV(
      `${selectedCount.count_no.toLowerCase()}.csv`,
      computedRows.map((r: any) => ({
        CountNo: selectedCount.count_no,
        Type: selectedCount.count_type,
        PeriodStart: selectedCount.period_start,
        PeriodEnd: selectedCount.period_end,
        SKU: r.product_code,
        ProductName: r.product_name,
        Unit: r.unit,
        Store: r.warehouse_name,
        PeriodIn: r.period_in_qty,
        PeriodOut: r.period_out_qty,
        SystemQty: r.system_qty,
        CountedQty: r.countedQty,
        VarianceQty: r.varianceQty,
        UnitCostETB: r.unit_cost,
        VarianceValueETB: r.varianceValue,
        Notes: r.itemNotes,
      }))
    );
  };

  const canCreate = hasModuleAccess(user, 'inventory', 'create');
  const canEdit = hasModuleAccess(user, 'inventory', 'edit');
  const canApprove = hasModuleAccess(user, 'inventory', 'approve');
  const canDelete = hasModuleAccess(user, 'inventory', 'delete');
  const isLocked = selectedCount?.status === 'Applied' || !canEdit;

  return (
    <div className="space-y-4">
      {/* Header & Frequency Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
        <div>
          <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6] flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-[#B47B2B]" />
            {t('Daily, Weekly & Monthly Inventory Count')}
          </h2>
          <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
            {t('Generate physical stock count sheets, enter counted quantities, review variance cost, and reconcile live inventory')}
          </p>
        </div>
        <div className="inline-flex rounded-lg border border-[#E8E2D9] dark:border-[#332720] bg-[#FAF8F5] dark:bg-[#140F0D] p-1">
          {(['Daily', 'Weekly', 'Monthly'] as CountType[]).map((ct) => (
            <button
              key={ct}
              type="button"
              onClick={() => {
                setActiveType(ct);
                setSelectedCount(null);
                setError('');
                setOkMsg('');
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                activeType === ct
                  ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                  : 'text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6]'
              }`}
            >
              {t(`${ct} Count`)}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="p-3 bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] rounded-lg text-xs text-[#B91C1C] dark:text-[#FCA5A5]">
          {error}
        </div>
      )}
      {okMsg && (
        <div className="p-3 bg-[#F0FDF4] dark:bg-[#112618] border border-[#BBF7D0] dark:border-[#166534] rounded-lg text-xs text-[#15803D] dark:text-[#86EFAC]">
          {okMsg}
        </div>
      )}

      {!selectedCount ? (
        <>
          {/* Generator Card */}
          {canCreate && (
            <form
              onSubmit={handleGenerate}
              className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#4A2C1D] dark:text-[#E5B966]">
                  <CalendarDays className="w-3.5 h-3.5" />
                  {t(`Generate New ${activeType} Count Sheet`)}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={printingSheet}
                    onClick={() => handlePrintMaterialsSheetPdf(false)}
                    className="px-3 py-1.5 text-xs font-medium bg-[#4A2C1D] hover:bg-[#3A2216] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    {printingSheet ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5" />}
                    {t('Print Count Sheet (PDF)')}
                  </button>
                  <button
                    type="button"
                    disabled={printingSheet}
                    onClick={() => handlePrintMaterialsSheetPdf(true)}
                    className="px-3 py-1.5 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] bg-[#FAF8F5] dark:bg-[#241C17] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
                    title={t('Hides System Qty so staff record unbiased physical counts')}
                  >
                    <Printer className="w-3.5 h-3.5 text-[#B47B2B]" />
                    {t('Print Blind Count Sheet')}
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
                <div>
                  <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">
                    {activeType === 'Daily' ? t('Count Date') : activeType === 'Weekly' ? t('Week Ending Date') : t('Month Reference Date')}
                  </label>
                  <input
                    type="date"
                    required
                    value={genForm.countDate}
                    onChange={(e) => setGenForm({ ...genForm, countDate: e.target.value })}
                    className="w-full px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Warehouse / Store')}</label>
                  <select
                    value={genForm.warehouseId}
                    onChange={(e) => setGenForm({ ...genForm, warehouseId: e.target.value })}
                    className="w-full px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  >
                    <option value="all">{t('All Warehouses')}</option>
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>{w.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Product Type')}</label>
                  <select
                    value={genForm.productType}
                    onChange={(e) => setGenForm({ ...genForm, productType: e.target.value })}
                    className="w-full px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  >
                    {!materialsOnly && <option value="all">{t('All Types')}</option>}
                    <option value="all_materials">{t('All Materials (Raw, Packaging, Consumables, Other)')}</option>
                    {!materialsOnly && <option value="Finished Good">{t('Finished Good')}</option>}
                    <option value="Raw Material">{t('Raw Material')}</option>
                    <option value="Packaging">{t('Packaging')}</option>
                    <option value="Consumables">{t('Consumables')}</option>
                    <option value="Other Materials">{t('Other Materials')}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Notes')}</label>
                  <input
                    value={genForm.notes}
                    onChange={(e) => setGenForm({ ...genForm, notes: e.target.value })}
                    placeholder={t('Shift or audit note...')}
                    className="w-full px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  disabled={generating}
                  className="px-4 py-2 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] hover:opacity-95 text-white rounded-lg inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                >
                  {generating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  {t(`Generate ${activeType}`)}
                </button>
              </div>
            </form>
          )}

          {/* History Table */}
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
            <div className="px-4 py-3 border-b border-[#E8E2D9] dark:border-[#332720] flex items-center justify-between">
              <span className="text-xs font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                {t(`${activeType} Count History`)} ({counts.length})
              </span>
              {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#B47B2B]" />}
            </div>
            <table className="w-full text-xs">
              <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-b border-[#E8E2D9] dark:border-[#332720]">
                <tr>
                  <th className="text-left px-4 py-2.5 font-semibold">{t('Count #')}</th>
                  <th className="text-left px-4 py-2.5 font-semibold">{t('Period')}</th>
                  <th className="text-left px-4 py-2.5 font-semibold">{t('Warehouse')}</th>
                  <th className="text-right px-4 py-2.5 font-semibold">{t('Items')}</th>
                  <th className="text-right px-4 py-2.5 font-semibold">{t('Variance Qty')}</th>
                  <th className="text-right px-4 py-2.5 font-semibold">{t('Variance Value')}</th>
                  <th className="text-center px-4 py-2.5 font-semibold">{t('Status')}</th>
                  <th className="text-right px-4 py-2.5 font-semibold">{t('Action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                {counts.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-[#6B5E53] dark:text-[#B5A89B]">
                      {t(`No ${activeType.toLowerCase()} inventory counts generated yet.`)}
                    </td>
                  </tr>
                ) : (
                  counts.map((c) => {
                    const varQty = Number(c.total_variance_qty || 0);
                    const varVal = Number(c.total_variance_value || 0);
                    return (
                      <tr key={c.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                        <td className="px-4 py-2.5 font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                          {c.count_no}
                        </td>
                        <td className="px-4 py-2.5 text-[#6B5E53] dark:text-[#B5A89B] font-mono-num">
                          {c.period_start === c.period_end ? c.period_start : `${c.period_start} → ${c.period_end}`}
                        </td>
                        <td className="px-4 py-2.5 text-[#6B5E53] dark:text-[#B5A89B]">
                          {c.warehouse_name || t('All Warehouses')}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num">{c.item_count}</td>
                        <td
                          className={`px-4 py-2.5 text-right font-mono-num font-semibold ${
                            varQty < 0 ? 'text-[#B91C1C] dark:text-[#FCA5A5]' : varQty > 0 ? 'text-[#15803D] dark:text-[#86EFAC]' : ''
                          }`}
                        >
                          {varQty > 0 ? `+${varQty}` : varQty}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-mono-num font-semibold ${
                            varVal < 0 ? 'text-[#B91C1C] dark:text-[#FCA5A5]' : varVal > 0 ? 'text-[#15803D] dark:text-[#86EFAC]' : ''
                          }`}
                        >
                          {varVal > 0 ? `+${formatETB(varVal)}` : formatETB(varVal)}
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          <span
                            className={`text-[11px] font-medium px-2 py-0.5 rounded ${
                              c.status === 'Applied'
                                ? 'bg-[#F0FDF4] dark:bg-[#112618] text-[#15803D] dark:text-[#86EFAC]'
                                : 'bg-[#FEF3C7] dark:bg-[#33260F] text-[#B45309] dark:text-[#FBBF24]'
                            }`}
                          >
                            {t(c.status)}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openCount(c.id)}
                              className="px-2.5 py-1 text-[11px] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded"
                            >
                              {c.status === 'Applied' ? t('View') : t('Count / Edit')}
                            </button>
                            {c.status !== 'Applied' && canDelete && (
                              <button
                                type="button"
                                onClick={() => setConfirmDelete(c)}
                                title={t('Delete draft')}
                                className="p-1 text-[#B91C1C] dark:text-[#FCA5A5] border border-[#FECACA] dark:border-[#7F1D1D] rounded hover:bg-[#FEF2F2] dark:hover:bg-[#2B1414]"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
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
        </>
      ) : (
        /* Active Count Sheet Editor */
        <div className="space-y-4">
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setSelectedCount(null)}
                  className="p-1.5 border border-[#E8E2D9] dark:border-[#332720] rounded-lg hover:border-[#B47B2B]"
                  title={t('Back to list')}
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold font-mono-num text-[#1F1713] dark:text-[#F5EFE6]">
                      {selectedCount.count_no}
                    </h3>
                    <span
                      className={`text-[11px] font-medium px-2 py-0.5 rounded ${
                        selectedCount.status === 'Applied'
                          ? 'bg-[#F0FDF4] dark:bg-[#112618] text-[#15803D] dark:text-[#86EFAC]'
                          : 'bg-[#FEF3C7] dark:bg-[#33260F] text-[#B45309] dark:text-[#FBBF24]'
                      }`}
                    >
                      {t(selectedCount.status)}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                    {selectedCount.count_type} · {selectedCount.period_start === selectedCount.period_end
                      ? selectedCount.period_start
                      : `${selectedCount.period_start} → ${selectedCount.period_end}`} · {selectedCount.warehouse_name || t('All Warehouses')}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" /> {t('Export CSV')}
                </button>
                <button
                  type="button"
                  onClick={() => openPrintForCount(selectedCount)}
                  className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" /> {t('Print / PDF')}
                </button>
                <button
                  type="button"
                  disabled={printingSheet}
                  onClick={() => handlePrintMaterialsSheetPdf(false, selectedCount)}
                  className="px-3 py-1.5 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  <Printer className="w-3.5 h-3.5" /> {t('Printable Count Sheet PDF')}
                </button>
                <button
                  type="button"
                  disabled={printingSheet}
                  onClick={() => handlePrintMaterialsSheetPdf(true, selectedCount)}
                  className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  <Printer className="w-3.5 h-3.5 text-[#B47B2B]" /> {t('Blind Sheet PDF')}
                </button>
                {!isLocked && (
                  <>
                    <button
                      type="button"
                      onClick={handleFillSystem}
                      className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5"
                      title={t('Reset counted quantities to match system stock')}
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> {t('Match System')}
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveDraft}
                      disabled={saving}
                      className="px-3 py-1.5 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
                    >
                      {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                      {t('Save Draft')}
                    </button>
                    {canApprove && (
                      <button
                        type="button"
                        onClick={() => setConfirmApply(true)}
                        disabled={applying}
                        className="px-3 py-1.5 text-xs font-medium bg-[#15803D] hover:bg-[#166534] text-white rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> {t('Apply to Stock')}
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Live KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5">
              <div className="p-2.5 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720]">
                <div className="text-[10px] uppercase text-[#6B5E53] dark:text-[#B5A89B]">{t('System Qty')}</div>
                <div className="text-sm font-bold font-mono-num">{liveTotals.sysQty.toLocaleString()}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720]">
                <div className="text-[10px] uppercase text-[#6B5E53] dark:text-[#B5A89B]">{t('Counted Qty')}</div>
                <div className="text-sm font-bold font-mono-num">{liveTotals.cntQty.toLocaleString()}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720]">
                <div className="text-[10px] uppercase text-[#6B5E53] dark:text-[#B5A89B]">{t('Items With Variance')}</div>
                <div className="text-sm font-bold font-mono-num">{liveTotals.diffCount}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720]">
                <div className="text-[10px] uppercase text-[#6B5E53] dark:text-[#B5A89B]">{t('Net Variance Qty')}</div>
                <div
                  className={`text-sm font-bold font-mono-num ${
                    liveTotals.varQty < 0 ? 'text-[#B91C1C] dark:text-[#FCA5A5]' : liveTotals.varQty > 0 ? 'text-[#15803D] dark:text-[#86EFAC]' : ''
                  }`}
                >
                  {liveTotals.varQty > 0 ? `+${liveTotals.varQty}` : liveTotals.varQty}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720]">
                <div className="text-[10px] uppercase text-[#6B5E53] dark:text-[#B5A89B]">{t('Variance Value')}</div>
                <div
                  className={`text-sm font-bold font-mono-num ${
                    liveTotals.varVal < 0 ? 'text-[#B91C1C] dark:text-[#FCA5A5]' : liveTotals.varVal > 0 ? 'text-[#15803D] dark:text-[#86EFAC]' : ''
                  }`}
                >
                  {liveTotals.varVal > 0 ? `+${formatETB(liveTotals.varVal)}` : formatETB(liveTotals.varVal)}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6B5E53] dark:text-[#B5A89B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t('Filter items by name, SKU, store...')}
                  className="pl-8 pr-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg w-60"
                />
              </div>
              <input
                disabled={isLocked}
                value={draftNotes}
                onChange={(e) => setDraftNotes(e.target.value)}
                placeholder={t('Count sheet notes (optional)...')}
                className="px-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg flex-1 min-w-[200px] max-w-md disabled:opacity-60"
              />
            </div>
          </div>

          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-b border-[#E8E2D9] dark:border-[#332720]">
                <tr>
                  <th className="text-left px-3 py-2.5 font-semibold">SKU</th>
                  <th className="text-left px-3 py-2.5 font-semibold">{t('Product Name')}</th>
                  <th className="text-left px-3 py-2.5 font-semibold">{t('Store')}</th>
                  <th className="text-right px-3 py-2.5 font-semibold">{t('In')}</th>
                  <th className="text-right px-3 py-2.5 font-semibold">{t('Out')}</th>
                  <th className="text-right px-3 py-2.5 font-semibold">{t('System Qty')}</th>
                  <th className="text-right px-3 py-2.5 font-semibold w-28">{t('Counted Qty')}</th>
                  <th className="text-right px-3 py-2.5 font-semibold">{t('Variance')}</th>
                  <th className="text-right px-3 py-2.5 font-semibold">{t('Unit Cost')}</th>
                  <th className="text-right px-3 py-2.5 font-semibold">{t('Variance Value')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                {computedRows.map((row: any) => (
                  <tr
                    key={row.id}
                    className={`hover:bg-[#FAF8F5] dark:hover:bg-[#241C17] ${
                      row.varianceQty !== 0 ? 'bg-[#FFFBEB]/60 dark:bg-[#2A2112]/40' : ''
                    }`}
                  >
                    <td className="px-3 py-2 font-mono-num">{row.product_code}</td>
                    <td className="px-3 py-2">
                      <div className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">{t(row.product_name)}</div>
                      <div className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B]">{row.product_type} · {row.unit}</div>
                    </td>
                    <td className="px-3 py-2 text-[#6B5E53] dark:text-[#B5A89B]">{row.warehouse_name}</td>
                    <td className="px-3 py-2 text-right font-mono-num text-[#15803D] dark:text-[#86EFAC]">
                      {row.period_in_qty > 0 ? `+${row.period_in_qty}` : '0'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num text-[#B91C1C] dark:text-[#FCA5A5]">
                      {row.period_out_qty > 0 ? `-${row.period_out_qty}` : '0'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num font-medium">{row.system_qty}</td>
                    <td className="px-3 py-2 text-right">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        disabled={isLocked}
                        value={row.rawCountedStr}
                        onChange={(e) => {
                          setDraftItems((prev) => ({
                            ...prev,
                            [row.id]: {
                              countedQty: e.target.value,
                              notes: prev[row.id]?.notes ?? row.itemNotes ?? '',
                            },
                          }));
                        }}
                        className="w-24 px-2 py-1 text-right text-xs font-mono-num bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded focus:border-[#B47B2B] focus:outline-none disabled:opacity-60"
                      />
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-mono-num font-semibold ${
                        row.varianceQty < 0 ? 'text-[#B91C1C] dark:text-[#FCA5A5]' : row.varianceQty > 0 ? 'text-[#15803D] dark:text-[#86EFAC]' : 'text-[#6B5E53]'
                      }`}
                    >
                      {row.varianceQty > 0 ? `+${row.varianceQty}` : row.varianceQty}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num">{formatETB(row.unit_cost)}</td>
                    <td
                      className={`px-3 py-2 text-right font-mono-num font-semibold ${
                        row.varianceValue < 0 ? 'text-[#B91C1C] dark:text-[#FCA5A5]' : row.varianceValue > 0 ? 'text-[#15803D] dark:text-[#86EFAC]' : 'text-[#6B5E53]'
                      }`}
                    >
                      {row.varianceValue > 0 ? `+${formatETB(row.varianceValue)}` : formatETB(row.varianceValue)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Confirm Apply Modal */}
      {confirmApply && selectedCount && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-md space-y-3">
            <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
              {t('Apply Inventory Count to Live Stock?')}
            </h3>
            <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
              This will reconcile <strong>{liveTotals.diffCount}</strong> item(s) with variance in <strong>{selectedCount.count_no}</strong>.
              Net variance: <strong>{liveTotals.varQty > 0 ? `+${liveTotals.varQty}` : liveTotals.varQty}</strong> qty ({liveTotals.varVal > 0 ? `+${formatETB(liveTotals.varVal)}` : formatETB(liveTotals.varVal)}).
              Once applied, this count sheet will be locked.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmApply(false)}
                className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
              >
                {t('Cancel')}
              </button>
              <button
                type="button"
                onClick={handleApplyToStock}
                disabled={applying}
                className="px-4 py-2 text-xs bg-[#15803D] hover:bg-[#166534] text-white rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                {applying && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {t('Confirm & Reconcile')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Modal */}
      {confirmDelete && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-sm space-y-3">
            <h3 className="text-sm font-semibold">{t('Delete Draft Count?')}</h3>
            <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
              Delete draft <strong>{confirmDelete.count_no}</strong>? Live stock will not be changed.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
              >
                {t('Cancel')}
              </button>
              <button
                type="button"
                onClick={handleDeleteCount}
                className="px-4 py-2 text-xs bg-[#B91C1C] text-white rounded-lg"
              >
                {t('Delete')}
              </button>
            </div>
          </div>
        </div>
      )}

      {printReport && (
        <ReportPrintModal
          report={printReport}
          shop={extractShopInfo(settings)}
          userName={user.full_name}
          onClose={() => setPrintReport(null)}
        />
      )}
    </div>
  );
}
