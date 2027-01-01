import React, { useEffect, useState } from 'react';
import { Play, CheckCircle, Plus, Clock, Trash2, Download, Utensils, Printer, Pencil, PackagePlus } from 'lucide-react';
import { apiFetch } from '../api.ts';
import { getAmharicName, usePreferences } from '../i18n.tsx';
import { exportRowsToCSV, formatETB, hasModuleAccess, type AuthUser } from '../types.ts';
import { extractShopInfo, type ShopHeaderInfo } from '../utils/orderPdf.ts';
import type { PrintableReportConfig } from '../utils/reportPdf.ts';
import { ReportPrintModal } from './ReportPrintModal.tsx';

export function ProductionView({ mode, user }: { mode: 'production' | 'recipes' | 'production_planning'; user: AuthUser }) {
  const { t } = usePreferences();
  const [orders, setOrders] = useState<any[]>([]);
  const [recipes, setRecipes] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [inventory, setInventory] = useState<any[]>([]);
  const [consumptions, setConsumptions] = useState<any[]>([]);
  const [dailyProduced, setDailyProduced] = useState<any[]>([]);
  const [dailyProducedFilter, setDailyProducedFilter] = useState('');
  const [fgMatchDate, setFgMatchDate] = useState(new Date().toISOString().slice(0, 10));
  const [fgSearch, setFgSearch] = useState('');
  const [creditDemand, setCreditDemand] = useState<any>(null);
  const [demandDate, setDemandDate] = useState('');
  const [shopInfo, setShopInfo] = useState<ShopHeaderInfo>(() => extractShopInfo({}));
  const [printReport, setPrintReport] = useState<PrintableReportConfig | null>(null);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');

  const [orderForm, setOrderForm] = useState({
    recipeId: '1', branchId: '1', warehouseId: '1', plannedQty: '36',
    scheduledDate: new Date().toISOString().slice(0, 10), assignedStaff: 'Samuel Girma',
  });
  const [completeModal, setCompleteModal] = useState<any>(null);
  const [actualQty, setActualQty] = useState('');
  const [wastageQty, setWastageQty] = useState('0');
  const [rawWarehouseId, setRawWarehouseId] = useState('2');
  const [expiryDays, setExpiryDays] = useState('3');
  const [showRecipeModal, setShowRecipeModal] = useState(false);
  const [editingRecipe, setEditingRecipe] = useState<any | null>(null);
  const [confirmRemoveRecipe, setConfirmRemoveRecipe] = useState<any | null>(null);
  const [recForm, setRecForm] = useState({
    productId: '', name: '', expectedYield: '20', yieldUnit: 'pcs', unitWeightGrams: '150', unitWeightUnit: 'g', bakeTimeMin: '24',
  });
  const [recIngredients, setRecIngredients] = useState<{ ingredientProductId: string; qty: string; unit: string }[]>([
    { ingredientProductId: '1', qty: '5', unit: 'kg' },
  ]);
  const [recIngSearch, setRecIngSearch] = useState('');

  const todayIso = new Date().toISOString().slice(0, 10);
  const [showKcModal, setShowKcModal] = useState(false);
  const [showDailyProdModal, setShowDailyProdModal] = useState(false);
  const [dpSaving, setDpSaving] = useState(false);
  const [dpForm, setDpForm] = useState({
    productionDate: todayIso,
    warehouseId: '',
    branchId: String(user.branch_id || 1),
    productId: '',
    qtyProduced: '',
    wastageQty: '0',
    addToStock: true,
    recordedByName: user.full_name || 'Kitchen Staff',
    notes: '',
  });
  const [kcForm, setKcForm] = useState({
    consumptionDate: todayIso,
    warehouseId: '2',
    branchId: '1',
    kitchenSection: 'Bread & Viennoiserie Kitchen',
    recordedByName: user.full_name || 'Kitchen Staff',
    deductStock: true,
    notes: '',
  });
  const [kcItems, setKcItems] = useState<{ productId: string; qty: string; unit: string; unitCost: string; notes: string }[]>([
    { productId: '1', qty: '5', unit: 'kg', unitCost: '82', notes: '' },
  ]);
  const [kcSaving, setKcSaving] = useState(false);
  const [kcDateFilter, setKcDateFilter] = useState('');
  const [kcSearch, setKcSearch] = useState('');

  const refreshDemand = async (dateVal: string) => {
    const qs = dateVal ? `?date=${encodeURIComponent(dateVal)}` : '';
    const sum = await apiFetch(`/api/credit-orders/production-summary${qs}`).catch(() => null);
    setCreditDemand(sum);
  };

  const load = async () => {
    const [o, r, p, b, w, inv, kc, dp, cfg, sum] = await Promise.all([
      apiFetch('/api/production-orders'),
      apiFetch('/api/recipes'),
      apiFetch('/api/products'),
      apiFetch('/api/branches'),
      apiFetch('/api/warehouses'),
      apiFetch('/api/inventory'),
      apiFetch('/api/kitchen-consumptions').catch(() => []),
      apiFetch('/api/daily-production').catch(() => []),
      apiFetch('/api/settings').catch(() => ({})),
      apiFetch(`/api/credit-orders/production-summary${demandDate ? `?date=${encodeURIComponent(demandDate)}` : ''}`).catch(() => null),
    ]);
    setOrders(o);
    setRecipes(r);
    setProducts(p);
    setBranches(b);
    setWarehouses(w);
    setInventory(inv);
    setConsumptions(Array.isArray(kc) ? kc : []);
    setDailyProduced(Array.isArray(dp) ? dp : []);
    setCreditDemand(sum);
    setShopInfo(extractShopInfo(cfg || {}));

    const rawWh = (w as any[]).find((wh) => String(wh.type || '').toLowerCase().includes('raw')) || (w as any[])[0];
    const retailWh = (w as any[]).find((wh) => String(wh.type || '').toLowerCase().includes('retail')) || (w as any[])[0];
    const firstRaw = [...(p as any[])]
      .filter((pr) => pr.product_type !== 'Finished Good')
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))[0] || (p as any[])[0];
    const firstFin = [...(p as any[])]
      .filter((pr) => pr.product_type === 'Finished Good')
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))[0] || (p as any[])[0];
    if (rawWh) {
      setKcForm((prev) => ({
        ...prev,
        warehouseId: prev.warehouseId || String(rawWh.id),
        branchId: String(rawWh.branch_id || prev.branchId || 1),
      }));
    }
    if (retailWh) {
      setDpForm((prev) => ({
        ...prev,
        warehouseId: prev.warehouseId || String(retailWh.id),
        branchId: String(retailWh.branch_id || prev.branchId || 1),
      }));
    }
    if (firstFin) {
      setRecForm((prev) => (prev.productId ? prev : { ...prev, productId: String(firstFin.id) }));
      setDpForm((prev) => (prev.productId ? prev : { ...prev, productId: String(firstFin.id) }));
    }
    if (firstRaw) {
      setRecIngredients((prev) => {
        const validSet = new Set((p as any[]).map((x) => String(x.id)));
        return prev.map((ing) => (validSet.has(ing.ingredientProductId) ? ing : { ...ing, ingredientProductId: String(firstRaw.id), unit: firstRaw.unit || 'kg' }));
      });
      setKcItems((prev) => {
        const validSet = new Set((p as any[]).map((x) => String(x.id)));
        if (prev.length === 1 && !prev[0].notes && !validSet.has(prev[0].productId)) {
          return [{ productId: String(firstRaw.id), qty: '5', unit: firstRaw.unit || 'kg', unitCost: String(firstRaw.cost_price || 0), notes: '' }];
        }
        return prev;
      });
    }
  };

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [mode]);

  const scheduleOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    try {
      await apiFetch('/api/production-orders', {
        method: 'POST',
        body: JSON.stringify({
          ...orderForm,
          recipeId: Number(orderForm.recipeId),
          branchId: Number(orderForm.branchId),
          warehouseId: Number(orderForm.warehouseId),
          plannedQty: Number(orderForm.plannedQty),
        }),
      });
      setOkMsg('Production batch scheduled.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const startOrder = async (id: number) => {
    await apiFetch(`/api/production-orders/${id}/start`, { method: 'POST' });
    await load();
  };

  const confirmComplete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!completeModal) return;
    setError(''); setOkMsg('');
    try {
      const res = await apiFetch(`/api/production-orders/${completeModal.id}/complete`, {
        method: 'POST',
        body: JSON.stringify({
          actualQty: Number(actualQty),
          wastageQty: Number(wastageQty),
          rawWarehouseId: Number(rawWarehouseId),
          expiryDays: Number(expiryDays),
        }),
      });
      setCompleteModal(null);
      setOkMsg(`Batch completed: ${res.actualQty} finished goods added to stock, raw ingredients deducted FIFO (${formatETB(res.totalCost)}).`);
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const openCreateRecipe = () => {
    const firstFin = activeFinishedGoodsSorted[0] || finishedGoodsSorted[0] || products[0];
    const firstRaw = rawOnlyMaterials[0] || rawMaterials[0] || products[0];
    setEditingRecipe(null);
    setRecIngSearch('');
    setRecForm({
      productId: firstFin ? String(firstFin.id) : '',
      name: '',
      expectedYield: '20',
      yieldUnit: 'pcs',
      unitWeightGrams: '150',
      unitWeightUnit: 'g',
      bakeTimeMin: '24',
    });
    setRecIngredients([{ ingredientProductId: firstRaw ? String(firstRaw.id) : '', qty: '5', unit: firstRaw?.unit || 'kg' }]);
    setShowRecipeModal(true);
  };

  const openEditRecipe = (r: any) => {
    setEditingRecipe(r);
    setRecIngSearch('');
    setRecForm({
      productId: String(r.product_id),
      name: r.name || '',
      expectedYield: String(r.expected_yield ?? 20),
      yieldUnit: r.yield_unit || 'pcs',
      unitWeightGrams: String(r.unit_weight_grams ?? 0),
      unitWeightUnit: r.unit_weight_unit || 'g',
      bakeTimeMin: String(r.bake_time_min ?? 24),
    });
    setRecIngredients(
      (r.ingredients || []).length > 0
        ? (r.ingredients || []).map((i: any) => ({
            ingredientProductId: String(i.ingredient_product_id),
            qty: String(i.qty),
            unit: i.unit || 'kg',
          }))
        : [{ ingredientProductId: rawOnlyMaterials[0] ? String(rawOnlyMaterials[0].id) : '', qty: '1', unit: rawOnlyMaterials[0]?.unit || 'kg' }]
    );
    setShowRecipeModal(true);
  };

  const saveRecipe = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    try {
      const payload = {
        productId: Number(recForm.productId),
        name: recForm.name,
        expectedYield: Number(recForm.expectedYield),
        yieldUnit: recForm.yieldUnit,
        unitWeightGrams: Number(recForm.unitWeightGrams || 0),
        unitWeightUnit: recForm.unitWeightUnit || 'g',
        prepTimeMin: 0,
        bakeTimeMin: Number(recForm.bakeTimeMin || 0),
        instructions: '',
        ingredients: recIngredients.map((i) => ({
          ingredientProductId: Number(i.ingredientProductId),
          qty: Number(i.qty),
          unit: i.unit,
        })),
      };
      const saved = editingRecipe
        ? await apiFetch<any>(`/api/recipes/${editingRecipe.id}`, { method: 'PUT', body: JSON.stringify(payload) })
        : await apiFetch<any>('/api/recipes', { method: 'POST', body: JSON.stringify(payload) });
      setShowRecipeModal(false);
      setEditingRecipe(null);
      setOkMsg(`Recipe ${editingRecipe ? 'updated' : 'created'}. Single unit cost (${formatETB(saved?.unit_cost || 0)}) synced across product, inventory & open orders.`);
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const handleRemoveRecipe = async () => {
    if (!confirmRemoveRecipe) return;
    setError(''); setOkMsg('');
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>(`/api/recipes/${confirmRemoveRecipe.id}`, {
        method: 'DELETE',
      });
      setOkMsg(res.message || `Removed recipe "${confirmRemoveRecipe.name}".`);
      setConfirmRemoveRecipe(null);
      await load();
    } catch (e: any) {
      setError(e.message);
      setConfirmRemoveRecipe(null);
    }
  };

  const submitDailyProduction = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    setDpSaving(true);
    try {
      const created = await apiFetch<any>('/api/daily-production', {
        method: 'POST',
        body: JSON.stringify({
          productionDate: dpForm.productionDate,
          branchId: Number(dpForm.branchId),
          warehouseId: dpForm.warehouseId ? Number(dpForm.warehouseId) : undefined,
          productId: Number(dpForm.productId),
          qtyProduced: Number(dpForm.qtyProduced),
          wastageQty: Number(dpForm.wastageQty || 0),
          addToStock: dpForm.addToStock,
          recordedByName: dpForm.recordedByName,
          notes: dpForm.notes,
        }),
      });
      setShowDailyProdModal(false);
      setDpForm((prev) => ({ ...prev, qtyProduced: '', wastageQty: '0', notes: '' }));
      setOkMsg(`Recorded daily finished goods: ${created.product_name} × ${created.qty_produced} ${created.unit} (${created.record_no}).`);
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setDpSaving(false);
    }
  };

  const deleteDailyProduction = async (id: number, no: string) => {
    setError(''); setOkMsg('');
    try {
      await apiFetch(`/api/daily-production/${id}`, { method: 'DELETE' });
      setOkMsg(`Removed daily production record ${no}.`);
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const byNameAsc = (a: any, b: any) => String(a.name || '').localeCompare(String(b.name || ''));
  const rawOnlyMaterials = [...products].filter((p) => p.product_type === 'Raw Material').sort(byNameAsc);
  const packagingMaterials = [...products].filter((p) => p.product_type === 'Packaging').sort(byNameAsc);
  const consumableMaterials = [...products].filter((p) => p.product_type === 'Consumables').sort(byNameAsc);
  const otherMaterials = [...products]
    .filter((p) => !['Raw Material', 'Packaging', 'Consumables', 'Finished Good'].includes(String(p.product_type || '')))
    .sort(byNameAsc);
  const rawMaterials = [...rawOnlyMaterials, ...packagingMaterials, ...consumableMaterials, ...otherMaterials];
  const activeFinishedGoodsSorted = [...products]
    .filter((p) => p.product_type === 'Finished Good' && Boolean(p.is_active))
    .sort(byNameAsc);
  const inactiveFinishedGoodsSorted = [...products]
    .filter((p) => p.product_type === 'Finished Good' && !Boolean(p.is_active))
    .sort(byNameAsc);
  const finishedGoodsSorted = [...activeFinishedGoodsSorted, ...inactiveFinishedGoodsSorted];
  const allRecipeMaterials = [...rawMaterials, ...activeFinishedGoodsSorted];
  const materialChoices = rawMaterials.length > 0 ? rawMaterials : [...products].sort(byNameAsc);

  const renderGroupedMaterialOptions = (opts: { includeFinishedGoods?: boolean; selectedId?: string; search?: string; showCost?: boolean } = {}) => {
    const q = (opts.search || '').trim().toLowerCase();
    const matches = (p: any) => {
      if (opts.selectedId && String(p.id) === String(opts.selectedId)) return true;
      if (!q) return true;
      const en = String(p.name || '').toLowerCase();
      const am = String(t(p.name) || '').toLowerCase();
      const code = String(p.code || '').toLowerCase();
      const cat = String(p.category_name || '').toLowerCase();
      return en.includes(q) || am.includes(q) || code.includes(q) || cat.includes(q);
    };
    const groups = [
      { label: `${t('Raw Materials')}`, items: rawOnlyMaterials.filter(matches) },
      { label: `${t('Packaging')}`, items: packagingMaterials.filter(matches) },
      { label: `${t('Consumables')}`, items: consumableMaterials.filter(matches) },
      { label: `${t('Other Materials')}`, items: otherMaterials.filter(matches) },
      ...(opts.includeFinishedGoods
        ? [{ label: `${t('Finished Goods / Sub-Recipes')}`, items: activeFinishedGoodsSorted.filter(matches) }]
        : []),
    ].filter((g) => g.items.length > 0);
    // Keep currently selected inactive product visible if editing an older recipe
    const selectedMissing =
      opts.selectedId &&
      !groups.some((g) => g.items.some((i) => String(i.id) === String(opts.selectedId)))
        ? products.find((p) => String(p.id) === String(opts.selectedId))
        : null;
    return (
      <>
        {groups.map((g) => (
          <optgroup key={g.label} label={`${g.label} (${g.items.length})`}>
            {g.items.map((p) => (
              <option key={p.id} value={p.id}>
                {opts.showCost
                  ? `${t(p.name)} (${formatETB(p.cost_price)}/${p.unit})`
                  : `${t(p.name)} (${p.unit})`}
              </option>
            ))}
          </optgroup>
        ))}
        {selectedMissing && (
          <optgroup label={t('Selected Item')}>
            <option value={selectedMissing.id}>
              {opts.showCost
                ? `${t(selectedMissing.name)} (${formatETB(selectedMissing.cost_price)}/${selectedMissing.unit})`
                : `${t(selectedMissing.name)} (${selectedMissing.unit})`}
            </option>
          </optgroup>
        )}
      </>
    );
  };

  const recipeLiveBatchCost = recIngredients.reduce((sum, ing) => {
    const prod = allRecipeMaterials.find((m) => String(m.id) === ing.ingredientProductId) || products.find((m) => String(m.id) === ing.ingredientProductId);
    return sum + Number(prod?.cost_price || 0) * Number(ing.qty || 0);
  }, 0);
  const recipeLiveUnitCost = recipeLiveBatchCost / Math.max(0.01, Number(recForm.expectedYield || 1));

  const getStoreStock = (whIdStr: string, prodIdStr: string) => {
    const whId = Number(whIdStr);
    const prodId = Number(prodIdStr);
    return inventory
      .filter((r) => r.warehouse_id === whId && r.product_id === prodId)
      .reduce((s, r) => s + Number(r.qty_on_hand || 0), 0);
  };

  const addKcRow = () => {
    const first = materialChoices[0];
    setKcItems([
      ...kcItems,
      {
        productId: first ? String(first.id) : '',
        qty: '1',
        unit: first?.unit || 'kg',
        unitCost: String(first?.cost_price || 0),
        notes: '',
      },
    ]);
  };

  const submitKitchenConsumption = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setOkMsg('');
    setKcSaving(true);
    try {
      const created = await apiFetch('/api/kitchen-consumptions', {
        method: 'POST',
        body: JSON.stringify({
          branchId: Number(kcForm.branchId),
          warehouseId: Number(kcForm.warehouseId),
          consumptionDate: kcForm.consumptionDate,
          kitchenSection: kcForm.kitchenSection,
          recordedByName: kcForm.recordedByName,
          deductStock: kcForm.deductStock,
          notes: kcForm.notes,
          items: kcItems.map((it) => ({
            productId: Number(it.productId),
            qty: Number(it.qty),
            unit: it.unit,
            unitCost: Number(it.unitCost),
            notes: it.notes,
          })),
        }),
      });
      setOkMsg(`Daily kitchen expense ${created.consumption_no} recorded (${formatETB(created.total_cost)}). Dashboard Daily, Weekly & Monthly Expenses updated.`);
      setShowKcModal(false);
      setKcForm((prev) => ({ ...prev, notes: '' }));
      const first = materialChoices[0];
      if (first) {
        setKcItems([{ productId: String(first.id), qty: '1', unit: first.unit || 'kg', unitCost: String(first.cost_price || 0), notes: '' }]);
      }
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setKcSaving(false);
    }
  };

  const deleteKitchenConsumption = async (id: number, no: string) => {
    setError('');
    setOkMsg('');
    try {
      await apiFetch(`/api/kitchen-consumptions/${id}`, { method: 'DELETE' });
      setOkMsg(`Deleted kitchen consumption record ${no}.`);
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const kcLiveTotal = kcItems.reduce((sum, it) => sum + Number(it.qty || 0) * Number(it.unitCost || 0), 0);
  const todayKitchenTotal = consumptions
    .filter((c) => c.consumption_date === todayIso)
    .reduce((sum, c) => sum + Number(c.total_cost || 0), 0);
  const filteredConsumptions = consumptions.filter((c) => {
    if (kcDateFilter && c.consumption_date !== kcDateFilter) return false;
    if (kcSearch.trim()) {
      const q = kcSearch.trim().toLowerCase();
      const hay = `${c.consumption_no} ${c.kitchen_section} ${c.recorded_by_name} ${c.notes || ''} ${(c.items || []).map((i: any) => `${i.product_name} ${getAmharicName(i.product_name) || ''}`).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const filteredKitchenTotal = filteredConsumptions.reduce((sum, c) => sum + Number(c.total_cost || 0), 0);

  const openRecipesReport = () => {
    setPrintReport({
      reportKey: 'bakery-standard-recipes',
      title: 'Bakery & Pastry Standard Recipes Report',
      subtitle: 'Bill of Materials (BOM), Batch Yields & Standard Unit Costs',
      kpis: [
        { label: 'Active Recipes', value: String(recipes.length) },
      ],
      sections: [
        {
          title: 'Standard Recipes & Ingredient Costing',
          columns: [
            { key: 'code', label: 'Code' },
            { key: 'name', label: 'Recipe Name' },
            { key: 'yield', label: 'Expected Yield' },
            { key: 'ingredients', label: 'Bill of Materials' },
            { key: 'batchCost', label: 'Batch Cost', align: 'right' },
            { key: 'unitCost', label: 'Unit Cost', align: 'right' },
          ],
          rows: recipes.map((r) => ({
            code: `${r.code} v${r.version}`,
            name: r.name,
            yield: `${r.expected_yield} ${r.yield_unit}`,
            ingredients: (r.ingredients || []).map((i: any) => `${t(i.ingredient_name)}: ${i.qty} ${i.unit}`).join(', '),
            batchCost: formatETB(r.total_ingredient_cost),
            unitCost: formatETB(r.unit_cost),
          })),
        },
      ],
    });
  };

  const openProductionKitchenReport = () => {
    const totalBatchCost = orders.reduce((s, o) => s + Number(o.total_cost || 0), 0);
    const completedBatches = orders.filter((o) => o.status === 'Completed').length;
    setPrintReport({
      reportKey: 'production-and-kitchen-report',
      title: 'Bakery Production & Daily Kitchen Consumption Report',
      subtitle: kcDateFilter ? `Kitchen Filter Date: ${kcDateFilter}` : 'Production Batches & Daily Kitchen Material Usage',
      defaultOrientation: 'landscape',
      meta: [
        { label: 'Production Orders', value: String(orders.length) },
        { label: 'Kitchen Logs', value: String(filteredConsumptions.length) },
        { label: 'Date Filter', value: kcDateFilter || 'All Dates' },
      ],
      kpis: [
        { label: 'Total Batches', value: `${completedBatches} / ${orders.length}` },
        { label: 'Total Batch Cost', value: formatETB(totalBatchCost), tone: 'accent' },
        { label: "Today's Kitchen Expense", value: formatETB(todayKitchenTotal), tone: 'negative' },
        { label: 'Filtered Kitchen Total', value: formatETB(filteredKitchenTotal), tone: 'accent' },
      ],
      sections: [
        {
          title: 'Production Batch Schedule & Yields',
          columns: [
            { key: 'no', label: 'Order #' },
            { key: 'date', label: 'Date' },
            { key: 'product', label: 'Product / Branch' },
            { key: 'staff', label: 'Assigned Staff' },
            { key: 'planned', label: 'Planned', align: 'right' },
            { key: 'actual', label: 'Actual / Waste', align: 'right' },
            { key: 'cost', label: 'Batch Cost', align: 'right' },
            { key: 'status', label: 'Status' },
          ],
          rows: orders.map((o) => ({
            no: o.order_no,
            date: o.scheduled_date,
            product: `${t(o.product_name)} · ${o.branch_name}`,
            staff: o.assigned_staff,
            planned: `${o.planned_qty} ${o.unit}`,
            actual: `${o.actual_qty} / ${o.wastage_qty}`,
            cost: formatETB(o.total_cost),
            status: o.status,
          })),
          totalsRow: {
            no: `TOTAL (${orders.length})`,
            date: '',
            product: '',
            staff: '',
            planned: '',
            actual: '',
            cost: formatETB(totalBatchCost),
            status: '',
          },
        },
        {
          title: 'Daily Kitchen Material Consumption Logs',
          columns: [
            { key: 'no', label: 'Log #' },
            { key: 'date', label: 'Date' },
            { key: 'section', label: 'Section / Store' },
            { key: 'items', label: 'Materials Consumed' },
            { key: 'staff', label: 'Recorded By' },
            { key: 'cost', label: 'Expense (ETB)', align: 'right' },
          ],
          rows: filteredConsumptions.map((c) => ({
            no: c.consumption_no,
            date: c.consumption_date,
            section: `${c.kitchen_section} (${c.warehouse_name})`,
            items: (c.items || []).map((it: any) => `${t(it.product_name)} × ${it.qty} ${it.unit}`).join(', '),
            staff: c.recorded_by_name,
            cost: formatETB(c.total_cost),
          })),
          totalsRow: {
            no: `TOTAL (${filteredConsumptions.length})`,
            date: '',
            section: '',
            items: '',
            staff: '',
            cost: formatETB(filteredKitchenTotal),
          },
        },
      ],
    });
  };

  if (mode === 'recipes') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
          <div>
            <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Bakery & Pastry Standard Recipes')}</h2>
            <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">{t('Ingredients, gram/weight measurements, and auto-calculated single unit base cost synced system-wide')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openRecipesReport}
              className="px-3 py-2 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5 text-[#B47B2B]" /> {t('Print Preview')}
            </button>
            {hasModuleAccess(user, 'recipes', 'create') && (
              <button onClick={openCreateRecipe} className="px-3.5 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5" /> {t('New Recipe')}
              </button>
            )}
          </div>
        </div>
        {error && <div className="p-3 bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] rounded-lg text-xs text-[#B91C1C] dark:text-[#FCA5A5]">{error}</div>}
        {okMsg && <div className="p-3 bg-[#F0FDF4] dark:bg-[#112618] border border-[#BBF7D0] dark:border-[#166534] rounded-lg text-xs text-[#15803D] dark:text-[#86EFAC]">{okMsg}</div>}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {recipes.map((r) => (
            <div key={r.id} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs text-[#B47B2B] dark:text-[#E5B966] font-mono-num">{r.code} · v{r.version}</div>
                  <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6] mt-0.5">{r.name}</h3>
                  <div className="text-xs text-[#6B5E53] dark:text-[#B5A89B] mt-0.5 font-mono-num">
                    {t('Yield')}: {r.expected_yield} {r.yield_unit}
                    {Number(r.unit_weight_grams || 0) > 0 ? ` · ${r.unit_weight_grams} ${r.unit_weight_unit || 'g'} / ${r.yield_unit}` : ''}
                    {Number(r.bake_time_min || 0) > 0 ? ` · ${t('Bake')} ${r.bake_time_min}m` : ''}
                  </div>
                </div>
                <div className="flex items-start gap-2">
                  <div className="text-right">
                    <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Base Unit Cost')}</div>
                    <div className="font-mono-num text-sm font-bold text-[#4A2C1D] dark:text-[#E5B966]">{formatETB(r.unit_cost)}</div>
                  </div>
                  <div className="flex items-center gap-1">
                    {hasModuleAccess(user, 'recipes', 'edit') && (
                      <button
                        type="button"
                        onClick={() => openEditRecipe(r)}
                        title={t('Edit Recipe')}
                        className="p-1.5 rounded-lg border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#4A2C1D] dark:text-[#E5B966]"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {hasModuleAccess(user, 'recipes', 'delete') && (
                      <button
                        type="button"
                        onClick={() => setConfirmRemoveRecipe(r)}
                        title={t('Remove Recipe')}
                        className="p-1.5 rounded-lg border border-[#FECACA] dark:border-[#7F1D1D] bg-[#FEF2F2] dark:bg-[#2B1414] hover:bg-[#FEE2E2] text-[#B91C1C] dark:text-[#FCA5A5]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
              <div className="border-t border-[#F1ECE4] dark:border-[#2A201A] pt-2.5 text-xs">
                <div className="font-semibold text-[#4A2C1D] dark:text-[#E5B966] mb-1.5">
                  {t('Ingredients')} ({t('Batch Cost')}: {formatETB(r.total_ingredient_cost)})
                </div>
                <div className="grid grid-cols-2 gap-1.5 text-[#6B5E53] dark:text-[#B5A89B]">
                  {(r.ingredients || []).map((ing: any) => (
                    <div key={ing.id} className="font-mono-num flex items-center justify-between gap-2 bg-[#FAF8F5] dark:bg-[#241C17] px-2.5 py-1 rounded">
                      <span className="truncate">{t(ing.ingredient_name)}</span>
                      <span className="font-semibold whitespace-nowrap">{ing.qty} {ing.unit}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
        {confirmRemoveRecipe && (
          <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
            <div className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-sm space-y-3">
              <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Remove Recipe?')}</h3>
              <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                Are you sure you want to remove <strong>{confirmRemoveRecipe.name}</strong> ({confirmRemoveRecipe.code})?
                If used in past production orders, it will be archived safely to keep historical batch records intact.
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setConfirmRemoveRecipe(null)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">{t('Cancel')}</button>
                <button type="button" onClick={handleRemoveRecipe} className="px-4 py-2 text-xs bg-[#B91C1C] text-white rounded-lg inline-flex items-center gap-1.5">
                  <Trash2 className="w-3.5 h-3.5" /> {t('Remove Recipe')}
                </button>
              </div>
            </div>
          </div>
        )}
        {showRecipeModal && (
          <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
            <form onSubmit={saveRecipe} className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-lg space-y-3.5 max-h-[90vh] overflow-y-auto">
              <div>
                <h3 className="text-sm font-semibold">{editingRecipe ? `${t('Edit Recipe')} · ${editingRecipe.code}` : t('New Recipe')}</h3>
                <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                  {t('Enter ingredients and unit weight measurement. Calculated single unit cost becomes the base cost across products & inventory.')}
                </p>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Finished Product')}</label>
                <select value={recForm.productId} onChange={(e) => setRecForm({ ...recForm, productId: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                  <optgroup label={`${t('Active Products')} (${activeFinishedGoodsSorted.length})`}>
                    {activeFinishedGoodsSorted.map((p) => <option key={p.id} value={p.id}>{t(p.name)}</option>)}
                  </optgroup>
                  {inactiveFinishedGoodsSorted.length > 0 && (
                    <optgroup label={`${t('Inactive / Legacy')} (${inactiveFinishedGoodsSorted.length})`}>
                      {inactiveFinishedGoodsSorted.map((p) => <option key={p.id} value={p.id}>{t(p.name)}</option>)}
                    </optgroup>
                  )}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Recipe Title')}</label>
                <input required placeholder="e.g. Standard White Bread Batch" value={recForm.name} onChange={(e) => setRecForm({ ...recForm, name: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Batch Yield')}</label>
                  <input type="number" min="0.01" step="any" placeholder="e.g. 20" value={recForm.expectedYield} onChange={(e) => setRecForm({ ...recForm, expectedYield: e.target.value })} className="w-full px-3 py-2 text-xs font-mono-num border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Yield Unit')}</label>
                  <input placeholder="e.g. pcs" value={recForm.yieldUnit} onChange={(e) => setRecForm({ ...recForm, yieldUnit: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Weight / Qty (per unit)')}</label>
                  <input type="number" min="0" step="any" placeholder="e.g. 150" value={recForm.unitWeightGrams} onChange={(e) => setRecForm({ ...recForm, unitWeightGrams: e.target.value })} className="w-full px-3 py-2 text-xs font-mono-num border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Measure Unit')}</label>
                  <select value={recForm.unitWeightUnit} onChange={(e) => setRecForm({ ...recForm, unitWeightUnit: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                    <option value="g">g (grams)</option>
                    <option value="kg">kg</option>
                    <option value="ml">ml</option>
                    <option value="L">L</option>
                    <option value="pcs">pcs</option>
                  </select>
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[#4A2C1D] dark:text-[#E5B966]">
                  <span>
                    {t('Recipe Ingredients')}{' '}
                    <span className="font-mono-num text-[10px] font-normal text-[#6B5E53] dark:text-[#B5A89B]">
                      ({allRecipeMaterials.length} {t('materials available')})
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setRecIngredients([...recIngredients, { ingredientProductId: String(rawOnlyMaterials[0]?.id || rawMaterials[0]?.id || 1), qty: '1', unit: rawOnlyMaterials[0]?.unit || rawMaterials[0]?.unit || 'kg' }])}
                    className="text-[11px] text-[#B47B2B] dark:text-[#E5B966] hover:underline flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" /> {t('Add Ingredient')}
                  </button>
                </div>
                <input
                  type="search"
                  placeholder={t('Search all materials (raw, packaging, consumables, sub-recipes)...')}
                  value={recIngSearch}
                  onChange={(e) => setRecIngSearch(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                />
                <div className="grid grid-cols-12 gap-2 text-[10px] font-medium text-[#6B5E53] dark:text-[#B5A89B] px-0.5">
                  <span className="col-span-6">{t('Ingredient')}</span>
                  <span className="col-span-3">{t('Qty')}</span>
                  <span className="col-span-2">{t('Unit')}</span>
                </div>
                {recIngredients.map((ing, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <select
                      aria-label="Ingredient"
                      value={ing.ingredientProductId}
                      onChange={(e) => {
                        const prod = allRecipeMaterials.find((m) => String(m.id) === e.target.value) || products.find((m) => String(m.id) === e.target.value);
                        const copy = [...recIngredients];
                        copy[idx] = { ...copy[idx], ingredientProductId: e.target.value, unit: prod?.unit || copy[idx].unit };
                        setRecIngredients(copy);
                      }}
                      className="col-span-6 px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    >
                      {renderGroupedMaterialOptions({
                        includeFinishedGoods: true,
                        selectedId: ing.ingredientProductId,
                        search: recIngSearch,
                        showCost: true,
                      })}
                    </select>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      aria-label="Quantity"
                      placeholder="Qty"
                      value={ing.qty}
                      onChange={(e) => {
                        const copy = [...recIngredients];
                        copy[idx] = { ...copy[idx], qty: e.target.value };
                        setRecIngredients(copy);
                      }}
                      className="col-span-3 px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                    />
                    <input
                      aria-label="Unit"
                      placeholder="Unit"
                      value={ing.unit}
                      onChange={(e) => {
                        const copy = [...recIngredients];
                        copy[idx] = { ...copy[idx], unit: e.target.value };
                        setRecIngredients(copy);
                      }}
                      className="col-span-2 px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    />
                    <button
                      type="button"
                      disabled={recIngredients.length <= 1}
                      onClick={() => setRecIngredients(recIngredients.filter((_, i) => i !== idx))}
                      className="col-span-1 p-1.5 text-[#B91C1C] dark:text-[#F87171] disabled:opacity-30"
                      title={t('Remove')}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg p-3 flex items-center justify-between text-xs">
                <div>
                  <div className="text-[#6B5E53] dark:text-[#B5A89B]">{t('Batch Ingredient Cost')}</div>
                  <div className="font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{formatETB(recipeLiveBatchCost)}</div>
                </div>
                <div className="text-right">
                  <div className="text-[#6B5E53] dark:text-[#B5A89B]">{t('Single Unit Base Cost (synced)')}</div>
                  <div className="font-mono-num text-sm font-bold text-[#4A2C1D] dark:text-[#E5B966]">{formatETB(recipeLiveUnitCost)} / {recForm.yieldUnit || 'pcs'}</div>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => { setShowRecipeModal(false); setEditingRecipe(null); }} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">{t('Cancel')}</button>
                <button type="submit" className="px-4 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg">{t('Save Recipe')}</button>
              </div>
            </form>
          </div>
        )}
        <ReportPrintModal
          report={printReport}
          shop={shopInfo}
          userName={user.full_name}
          onClose={() => setPrintReport(null)}
        />
      </div>
    );
  }

  const visibleDailyProduced = dailyProduced.filter((d) => !dailyProducedFilter || d.production_date === dailyProducedFilter);
  const todayProducedQty = dailyProduced
    .filter((d) => d.production_date === todayIso)
    .reduce((sum, d) => sum + Number(d.qty_produced || 0), 0);

  // Map active recipe per finished product for authoritative recipe unit cost
  const recipeByProductId = new Map<number, any>();
  for (const r of recipes) {
    if (!recipeByProductId.has(Number(r.product_id))) {
      recipeByProductId.set(Number(r.product_id), r);
    }
  }
  const stockByProductId = new Map<number, number>();
  for (const invRow of inventory) {
    const pid = Number(invRow.product_id);
    stockByProductId.set(pid, (stockByProductId.get(pid) || 0) + Number(invRow.qty_on_hand || 0));
  }
  const matchDateProducedRows = dailyProduced.filter((d) => !fgMatchDate || d.production_date === fgMatchDate);
  const producedQtyByProduct = new Map<number, number>();
  const producedCostByProduct = new Map<number, number>();
  for (const dp of matchDateProducedRows) {
    const pid = Number(dp.product_id);
    const rec = recipeByProductId.get(pid);
    const prodObj = products.find((x) => Number(x.id) === pid);
    const unitCost = Number(rec?.unit_cost || dp.unit_cost || prodObj?.cost_price || 0);
    const qty = Number(dp.qty_produced || 0);
    producedQtyByProduct.set(pid, (producedQtyByProduct.get(pid) || 0) + qty);
    producedCostByProduct.set(pid, (producedCostByProduct.get(pid) || 0) + qty * unitCost);
  }
  // Also include completed production orders on the same date so nothing is missed
  const completedOrdersOnDate = orders.filter(
    (o) => o.status === 'Completed' && (!fgMatchDate || String(o.completed_at || o.scheduled_date || '').slice(0, 10) === fgMatchDate)
  );
  for (const ord of completedOrdersOnDate) {
    const pid = Number(ord.product_id);
    const rec = recipeByProductId.get(pid);
    const unitCost = Number(rec?.unit_cost || ord.unit_cost || 0);
    const qty = Number(ord.actual_qty || ord.planned_qty || 0);
    producedQtyByProduct.set(pid, (producedQtyByProduct.get(pid) || 0) + qty);
    producedCostByProduct.set(pid, (producedCostByProduct.get(pid) || 0) + qty * unitCost);
  }

  const finishedGoodsRows = products
    .filter((p) => p.product_type === 'Finished Good' && Boolean(p.is_active))
    .map((p) => {
      const pid = Number(p.id);
      const rec = recipeByProductId.get(pid);
      const recipeUnitCost = Number(rec?.unit_cost ?? 0);
      const effectiveUnitCost = recipeUnitCost > 0 ? recipeUnitCost : Number(p.cost_price || 0);
      const qtyProduced = producedQtyByProduct.get(pid) || 0;
      const totalProdCost = producedCostByProduct.get(pid) ?? qtyProduced * effectiveUnitCost;
      return {
        id: pid,
        code: p.code,
        name: p.name,
        category_name: p.category_name || '',
        unit: p.unit || 'pcs',
        hasRecipe: Boolean(rec),
        recipeName: rec?.name || '',
        recipeUnitCost: effectiveUnitCost,
        sellingPrice: Number(p.selling_price || 0),
        qtyProduced,
        totalProdCost,
        stockOnHand: stockByProductId.get(pid) || 0,
      };
    })
    .sort((a, b) => {
      // Produced items first, then alphabetical
      if ((b.qtyProduced > 0 ? 1 : 0) !== (a.qtyProduced > 0 ? 1 : 0)) {
        return (b.qtyProduced > 0 ? 1 : 0) - (a.qtyProduced > 0 ? 1 : 0);
      }
      return String(a.name || '').localeCompare(String(b.name || ''));
    });

  const visibleFinishedGoodsRows = finishedGoodsRows.filter((row) => {
    const q = fgSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      row.name.toLowerCase().includes(q) ||
      (getAmharicName(row.name) || '').toLowerCase().includes(q) ||
      row.code.toLowerCase().includes(q) ||
      row.category_name.toLowerCase().includes(q)
    );
  });

  const matchConsumptionsOnDate = consumptions.filter((c) => !fgMatchDate || c.consumption_date === fgMatchDate);
  const matchConsumptionCost = matchConsumptionsOnDate.reduce((sum, c) => sum + Number(c.total_cost || 0), 0);
  const matchTotalProducedQty = finishedGoodsRows.reduce((sum, r) => sum + r.qtyProduced, 0);
  const matchTotalProductionCost = finishedGoodsRows.reduce((sum, r) => sum + r.totalProdCost, 0);
  const matchVariance = matchTotalProductionCost - matchConsumptionCost;
  const matchStatusLabel =
    matchTotalProductionCost === 0 && matchConsumptionCost === 0
      ? t('No activity for date')
      : matchConsumptionCost === 0
      ? t('Log Kitchen Consumption')
      : matchTotalProductionCost === 0
      ? t('Log Finished Goods Produced')
      : Math.abs(matchVariance) <= Math.max(50, matchConsumptionCost * 0.05)
      ? t('Matched')
      : matchVariance > 0
      ? t('Output > Consumed')
      : t('Material Over-Use');

  return (
    <div className="space-y-5">
      <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
            {mode === 'production_planning' ? t('Daily Production Planning') : t('Bakery Production & Daily Kitchen Consumption')}
          </h2>
          <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
            {t('Finished goods catalog with recipe unit costs, daily production totals, and matching against daily kitchen consumption')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasModuleAccess(user, 'production', 'create') && (
            <>
              <button
                type="button"
                onClick={() => setShowDailyProdModal(true)}
                className="px-3.5 py-2 text-xs font-medium bg-[#15803D] hover:bg-[#166534] text-white rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <PackagePlus className="w-3.5 h-3.5" /> {t('Record Finished Good')}
              </button>
              <button
                type="button"
                onClick={() => setShowKcModal(true)}
                className="px-3.5 py-2 text-xs font-medium bg-[#B47B2B] hover:bg-[#9C6820] text-white rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Utensils className="w-3.5 h-3.5" /> {t('Add Daily Kitchen Expenses')}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={openProductionKitchenReport}
            className="px-3.5 py-2 text-xs font-medium bg-[#4A2C1D] hover:bg-[#3A2216] text-white rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" /> {t('Print Report')}
          </button>
        </div>
      </div>
      {error && <div className="p-3 bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] rounded-lg text-xs text-[#B91C1C] dark:text-[#FCA5A5]">{error}</div>}
      {okMsg && <div className="p-3 bg-[#F0FDF4] dark:bg-[#112618] border border-[#BBF7D0] dark:border-[#166534] rounded-lg text-xs text-[#15803D] dark:text-[#86EFAC]">{okMsg}</div>}

      {/* Finished Goods & Daily Kitchen Consumption Matching */}
      <section className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
              {t('Finished Goods & Daily Kitchen Consumption Match')}
            </h3>
            <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
              {t('Compare recipe unit costs and total produced finished goods value against materials consumed in the kitchen')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={fgSearch}
              onChange={(e) => setFgSearch(e.target.value)}
              placeholder={t('Search finished good...')}
              className="px-2.5 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg w-44"
            />
            <input
              type="date"
              value={fgMatchDate}
              onChange={(e) => {
                setFgMatchDate(e.target.value);
                setDailyProducedFilter(e.target.value);
                setKcDateFilter(e.target.value);
              }}
              className="px-2.5 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
            />
            {fgMatchDate && (
              <button
                type="button"
                onClick={() => {
                  setFgMatchDate('');
                  setDailyProducedFilter('');
                  setKcDateFilter('');
                }}
                className="px-2.5 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
              >
                {t('All Dates')}
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="bg-[#F0FDF4] dark:bg-[#12261B] border border-[#BBF7D0] dark:border-[#166534] rounded-xl p-3">
            <div className="text-[10px] uppercase tracking-wide text-[#166534] dark:text-[#86EFAC]">{t('Finished Goods Produced Cost')}</div>
            <div className="font-mono-num text-base font-bold text-[#15803D] dark:text-[#4ADE80] mt-1">{formatETB(matchTotalProductionCost)}</div>
            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mt-0.5 font-mono-num">{matchTotalProducedQty} {t('units produced')}</div>
          </div>
          <div className="bg-[#FFF7ED] dark:bg-[#2B1D12] border border-[#FED7AA] dark:border-[#9A3412] rounded-xl p-3">
            <div className="text-[10px] uppercase tracking-wide text-[#9A3412] dark:text-[#FDBA74]">{t('Kitchen Materials Consumed')}</div>
            <div className="font-mono-num text-base font-bold text-[#C2410C] dark:text-[#FB923C] mt-1">{formatETB(matchConsumptionCost)}</div>
            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mt-0.5 font-mono-num">{matchConsumptionsOnDate.length} {t('consumption log(s)')}</div>
          </div>
          <div className={`border rounded-xl p-3 ${matchVariance >= 0 ? 'bg-[#FAF8F5] dark:bg-[#241C17] border-[#E8E2D9] dark:border-[#332720]' : 'bg-[#FEF2F2] dark:bg-[#2B1414] border-[#FECACA] dark:border-[#7F1D1D]'}`}>
            <div className="text-[10px] uppercase tracking-wide text-[#6B5E53] dark:text-[#B5A89B]">{t('Variance (Produced − Consumed)')}</div>
            <div className={`font-mono-num text-base font-bold mt-1 ${matchVariance >= 0 ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#B91C1C] dark:text-[#F87171]'}`}>
              {matchVariance >= 0 ? '+' : ''}{formatETB(matchVariance)}
            </div>
            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">{fgMatchDate || t('All Dates')}</div>
          </div>
          <div className="bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3">
            <div className="text-[10px] uppercase tracking-wide text-[#6B5E53] dark:text-[#B5A89B]">{t('Reconciliation Status')}</div>
            <div className="text-sm font-bold text-[#4A2C1D] dark:text-[#E5B966] mt-1.5">{matchStatusLabel}</div>
            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">{finishedGoodsRows.length} {t('finished items')}</div>
          </div>
        </div>

        <div className="border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto max-h-[420px] overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F4EFE8] dark:bg-[#241C17] border-b border-[#E8E2D9] dark:border-[#332720] sticky top-0">
              <tr>
                <th className="text-left px-3 py-2.5">{t('SKU')}</th>
                <th className="text-left px-3 py-2.5">{t('Finished Product')}</th>
                <th className="text-right px-3 py-2.5">{t('Recipe Unit Cost')}</th>
                <th className="text-right px-3 py-2.5">{t('Selling Price')}</th>
                <th className="text-right px-3 py-2.5">{t('Total Produced')}</th>
                <th className="text-right px-3 py-2.5">{t('Total Production Cost')}</th>
                <th className="text-right px-3 py-2.5">{t('Stock On Hand')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
              {visibleFinishedGoodsRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-[#6B5E53] dark:text-[#B5A89B]">
                    {t('No finished goods match your search.')}
                  </td>
                </tr>
              ) : (
                visibleFinishedGoodsRows.map((row) => (
                  <tr key={row.id} className={row.qtyProduced > 0 ? 'bg-[#F0FDF4]/50 dark:bg-[#12261B]/40' : 'hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]'}>
                    <td className="px-3 py-2 font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">{row.code}</td>
                    <td className="px-3 py-2">
                      <div className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">{t(row.name)}</div>
                      <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                        {row.category_name}{row.hasRecipe ? ` · ${t('Recipe')}: ${row.recipeName}` : ` · ${t('No recipe linked')}`}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num font-medium text-[#4A2C1D] dark:text-[#E5B966]">
                      {formatETB(row.recipeUnitCost)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">
                      {formatETB(row.sellingPrice)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num font-semibold text-[#15803D] dark:text-[#4ADE80]">
                      {row.qtyProduced} {row.unit}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                      {formatETB(row.totalProdCost)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">
                      {row.stockOnHand} {row.unit}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot className="bg-[#F4EFE8] dark:bg-[#241C17] border-t-2 border-[#E8E2D9] dark:border-[#332720] font-semibold sticky bottom-0">
              <tr>
                <td colSpan={4} className="px-3 py-2.5">{t('Total')} ({visibleFinishedGoodsRows.length} {t('finished items')})</td>
                <td className="px-3 py-2.5 text-right font-mono-num text-[#15803D] dark:text-[#4ADE80]">{matchTotalProducedQty}</td>
                <td className="px-3 py-2.5 text-right font-mono-num text-[#1F1713] dark:text-[#F5EFE6]">{formatETB(matchTotalProductionCost)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {/* Daily Finished Goods Produced Record (Top of Production) */}
      <section className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
              {t('Daily Finished Goods Produced Record')}
            </h3>
            <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
              {t('Today Produced')}: <strong className="font-mono-num text-[#15803D] dark:text-[#4ADE80]">{todayProducedQty}</strong> {t('units')} · {visibleDailyProduced.length} {t('record(s)')}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={dailyProducedFilter}
              onChange={(e) => setDailyProducedFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
            />
            {dailyProducedFilter && (
              <button
                type="button"
                onClick={() => setDailyProducedFilter('')}
                className="px-2.5 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
              >
                {t('All Dates')}
              </button>
            )}
          </div>
        </div>
        <div className="border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F4EFE8] dark:bg-[#241C17] border-b border-[#E8E2D9] dark:border-[#332720]">
              <tr>
                <th className="text-left px-4 py-2.5">{t('Record #')}</th>
                <th className="text-left px-4 py-2.5">{t('Date')}</th>
                <th className="text-left px-4 py-2.5">{t('Finished Product')}</th>
                <th className="text-right px-4 py-2.5">{t('Qty Produced')}</th>
                <th className="text-right px-4 py-2.5">{t('Waste')}</th>
                <th className="text-right px-4 py-2.5">{t('Base Cost')}</th>
                <th className="text-left px-4 py-2.5">{t('Recorded By')}</th>
                {hasModuleAccess(user, 'production', 'delete') && <th className="text-right px-4 py-2.5">{t('Action')}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
              {visibleDailyProduced.length === 0 ? (
                <tr>
                  <td colSpan={hasModuleAccess(user, 'production', 'delete') ? 8 : 7} className="px-4 py-6 text-center text-[#6B5E53] dark:text-[#B5A89B]">
                    {t('No finished goods production recorded yet. Click "Record Finished Good" above to log daily output.')}
                  </td>
                </tr>
              ) : (
                visibleDailyProduced.map((dp) => (
                  <tr key={dp.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                    <td className="px-4 py-2.5 font-mono-num font-semibold text-[#4A2C1D] dark:text-[#E5B966]">{dp.record_no}</td>
                    <td className="px-4 py-2.5 font-mono-num whitespace-nowrap">{dp.production_date}</td>
                    <td className="px-4 py-2.5 font-medium text-[#1F1713] dark:text-[#F5EFE6]">
                      {t(dp.product_name)}
                      {dp.warehouse_name && <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{dp.warehouse_name}{dp.add_to_stock ? ' · Added to Stock' : ' · Record Only'}</div>}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-[#15803D] dark:text-[#4ADE80]">{dp.qty_produced} {dp.unit}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-[#B91C1C] dark:text-[#F87171]">{dp.wastage_qty || 0}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{formatETB(dp.total_cost)}</td>
                    <td className="px-4 py-2.5 text-[#6B5E53] dark:text-[#B5A89B]">{dp.recorded_by_name}</td>
                    {hasModuleAccess(user, 'production', 'delete') && (
                      <td className="px-4 py-2.5 text-right">
                        <button type="button" onClick={() => deleteDailyProduction(dp.id, dp.record_no)} className="p-1 text-[#B91C1C] dark:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#2B1414] rounded" title={t('Remove')}>
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* B2B Credit Order Demand for Production */}
      {creditDemand && (
        <section className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                B2B Credit Order Demand (Total to Produce)
              </h3>
              <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                {creditDemand.activeOrderCount} open order(s) from {creditDemand.clientCount} client(s) ·{' '}
                <strong className="font-mono-num text-[#4A2C1D] dark:text-[#D9A441]">{creditDemand.totalUnitsOrdered} total units</strong>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={demandDate}
                onChange={(e) => { setDemandDate(e.target.value); refreshDemand(e.target.value); }}
                className="px-2.5 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
              />
              {demandDate && (
                <button
                  type="button"
                  onClick={() => { setDemandDate(''); refreshDemand(''); }}
                  className="px-2.5 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                >
                  All Dates
                </button>
              )}
            </div>
          </div>

          {!creditDemand.products?.length ? (
            <div className="text-xs text-[#6B5E53] dark:text-[#B5A89B] py-2">
              No pending B2B credit orders for {demandDate || 'upcoming deliveries'}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966]">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Product</th>
                    <th className="text-right px-3 py-2 font-semibold">Pending</th>
                    <th className="text-right px-3 py-2 font-semibold">In Production</th>
                    <th className="text-right px-3 py-2 font-semibold">Ready</th>
                    <th className="text-right px-3 py-2 font-semibold">Total Ordered</th>
                    <th className="text-left px-3 py-2 font-semibold">Clients</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                  {creditDemand.products.map((p: any) => (
                    <tr key={p.product_id}>
                      <td className="px-3 py-2 font-medium">{p.product_name}</td>
                      <td className="px-3 py-2 text-right font-mono-num">{p.pending_qty} {p.unit}</td>
                      <td className="px-3 py-2 text-right font-mono-num">{p.in_production_qty} {p.unit}</td>
                      <td className="px-3 py-2 text-right font-mono-num">{p.ready_qty} {p.unit}</td>
                      <td className="px-3 py-2 text-right font-mono-num font-bold text-[#4A2C1D] dark:text-[#D9A441]">{p.total_qty} {p.unit}</td>
                      <td className="px-3 py-2 text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                        {(p.clients || []).map((c: any) => `${c.customer_name} (${c.qty})`).join(', ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <form onSubmit={scheduleOrder} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
        <div className="sm:col-span-2">
          <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Recipe')}</label>
          <select value={orderForm.recipeId} onChange={(e) => setOrderForm({ ...orderForm, recipeId: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
            {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Destination Store')}</label>
          <select value={orderForm.warehouseId} onChange={(e) => {
            const wh = warehouses.find((w) => String(w.id) === e.target.value);
            setOrderForm({ ...orderForm, warehouseId: e.target.value, branchId: String(wh?.branch_id || 1) });
          }} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
            {warehouses.filter((w) => w.type.includes('Retail')).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Planned Qty')}</label>
          <input type="number" value={orderForm.plannedQty} onChange={(e) => setOrderForm({ ...orderForm, plannedQty: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
        </div>
        <div>
          <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Schedule Date')}</label>
          <input type="date" value={orderForm.scheduledDate} onChange={(e) => setOrderForm({ ...orderForm, scheduledDate: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
        </div>
        <button type="submit" className="px-3 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg flex items-center justify-center gap-1.5">
          <Clock className="w-3.5 h-3.5" /> {t('Schedule Bake')}
        </button>
      </form>

      <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-[#F4EFE8] dark:bg-[#241C17] border-b border-[#E8E2D9] dark:border-[#332720]">
            <tr>
              <th className="text-left px-4 py-3">{t('Order #')}</th>
              <th className="text-left px-4 py-3">{t('Date')}</th>
              <th className="text-left px-4 py-3">{t('Product')}</th>
              <th className="text-left px-4 py-3">{t('Staff')}</th>
              <th className="text-right px-4 py-3">{t('Planned')}</th>
              <th className="text-right px-4 py-3">{t('Actual / Waste')}</th>
              <th className="text-right px-4 py-3">{t('Batch Cost')}</th>
              <th className="text-left px-4 py-3">{t('Status')}</th>
              <th className="text-right px-4 py-3">{t('Action')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
            {orders.map((o) => (
              <tr key={o.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                <td className="px-4 py-2.5 font-mono-num font-semibold">{o.order_no}</td>
                <td className="px-4 py-2.5 font-mono-num">{o.scheduled_date}</td>
                <td className="px-4 py-2.5 font-medium">{t(o.product_name)} <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{o.branch_name}</div></td>
                <td className="px-4 py-2.5 text-[#6B5E53] dark:text-[#B5A89B]">{o.assigned_staff}</td>
                <td className="px-4 py-2.5 text-right font-mono-num">{o.planned_qty} {o.unit}</td>
                <td className="px-4 py-2.5 text-right font-mono-num">{o.actual_qty} / <span className="text-[#B91C1C] dark:text-[#F87171]">{o.wastage_qty}</span></td>
                <td className="px-4 py-2.5 text-right font-mono-num">{formatETB(o.total_cost)}</td>
                <td className="px-4 py-2.5 font-medium">{o.status}</td>
                <td className="px-4 py-2.5 text-right space-x-2">
                  {o.status === 'Planned' && (
                    <button onClick={() => startOrder(o.id)} className="px-2.5 py-1 text-[11px] bg-[#B47B2B] text-white rounded inline-flex items-center gap-1">
                      <Play className="w-3 h-3" /> {t('Start')}
                    </button>
                  )}
                  {o.status !== 'Completed' && (
                    <button
                      onClick={() => { setCompleteModal(o); setActualQty(String(o.planned_qty)); setWastageQty('0'); }}
                      className="px-2.5 py-1 text-[11px] bg-[#15803D] text-white rounded inline-flex items-center gap-1"
                    >
                      <CheckCircle className="w-3 h-3" /> {t('Complete Batch')}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Daily Kitchen Material Consumption Section */}
      <section id="daily-kitchen-consumption" className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#F1ECE4] dark:border-[#2A201A] pb-4">
          <div>
            <h3 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Daily Kitchen Material Consumption')}</h3>
            <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">
              Record raw ingredients and supplies consumed in the kitchen each day. Totals feed directly into Dashboard Daily Kitchen Expense.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-right">
            <div>
              <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">Today ({todayIso})</div>
              <div className="font-mono-num text-base font-bold text-[#4A2C1D] dark:text-[#E5B966]">{formatETB(todayKitchenTotal)}</div>
            </div>
            <div className="h-7 w-px bg-[#E8E2D9] dark:bg-[#332720]" />
            <div>
              <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{kcDateFilter ? `Filtered (${kcDateFilter})` : t('All')}</div>
              <div className="font-mono-num text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{formatETB(filteredKitchenTotal)}</div>
            </div>
            <button
              type="button"
              onClick={() =>
                exportRowsToCSV(
                  `daily-kitchen-consumption-${todayIso}.csv`,
                  filteredConsumptions.flatMap((c) =>
                    (c.items || []).map((it: any) => ({
                      LogNo: c.consumption_no,
                      Date: c.consumption_date,
                      KitchenSection: c.kitchen_section,
                      Store: c.warehouse_name,
                      Material: it.product_name,
                      Qty: it.qty,
                      Unit: it.unit,
                      UnitCostETB: it.unit_cost,
                      LineTotalETB: it.line_total,
                      RecordedBy: c.recorded_by_name,
                    }))
                  )
                )
              }
              disabled={filteredConsumptions.length === 0}
              className="px-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" /> {t('Export CSV')}
            </button>
            <button
              type="button"
              onClick={openProductionKitchenReport}
              className="px-3 py-1.5 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" /> {t('Print Preview')}
            </button>
          </div>
        </div>

        {hasModuleAccess(user, 'production', 'create') && (
          <form onSubmit={submitKitchenConsumption} className="bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Consumption Date')}</label>
                <input
                  type="date"
                  required
                  value={kcForm.consumptionDate}
                  onChange={(e) => setKcForm({ ...kcForm, consumptionDate: e.target.value })}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Raw Store / Warehouse')}</label>
                <select
                  value={kcForm.warehouseId}
                  onChange={(e) => {
                    const wh = warehouses.find((w) => String(w.id) === e.target.value);
                    setKcForm({ ...kcForm, warehouseId: e.target.value, branchId: String(wh?.branch_id || kcForm.branchId) });
                  }}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                >
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Kitchen Section / Shift')}</label>
                <select
                  value={kcForm.kitchenSection}
                  onChange={(e) => setKcForm({ ...kcForm, kitchenSection: e.target.value })}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                >
                  <option value="Bread & Viennoiserie Kitchen">Bread &amp; Viennoiserie Kitchen</option>
                  <option value="Patisserie & Cake Station">Patisserie &amp; Cake Station</option>
                  <option value="Main Bakery Kitchen">Main Bakery Kitchen</option>
                  <option value="Packaging & Counter Prep">Packaging &amp; Counter Prep</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Recorded By (Baker / Chef)')}</label>
                <input
                  required
                  value={kcForm.recordedByName}
                  onChange={(e) => setKcForm({ ...kcForm, recordedByName: e.target.value })}
                  placeholder="Head Baker / Shift Lead"
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#4A2C1D] dark:text-[#E5B966]">{t('Materials Used for the Day')}</span>
                <button
                  type="button"
                  onClick={addKcRow}
                  className="px-2.5 py-1 text-xs bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#4A2C1D] dark:text-[#E5B966] rounded-lg inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" /> {t('Add Material')}
                </button>
              </div>

              <div className="space-y-2">
                {kcItems.map((it, idx) => {
                  const avail = getStoreStock(kcForm.warehouseId, it.productId);
                  const lineTotal = Number(it.qty || 0) * Number(it.unitCost || 0);
                  return (
                    <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg p-2.5">
                      <div className="sm:col-span-4">
                        <label className="block text-[10px] text-[#6B5E53] dark:text-[#B5A89B] mb-0.5">
                          Material / Ingredient · In store: <span className="font-mono-num font-semibold">{avail} {it.unit}</span>
                        </label>
                        <select
                          value={it.productId}
                          onChange={(e) => {
                            const prod = materialChoices.find((m) => String(m.id) === e.target.value);
                            const copy = [...kcItems];
                            copy[idx] = {
                              ...copy[idx],
                              productId: e.target.value,
                              unit: prod?.unit || copy[idx].unit,
                              unitCost: String(prod?.cost_price ?? copy[idx].unitCost),
                            };
                            setKcItems(copy);
                          }}
                          className="w-full px-2.5 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                        >
                          {renderGroupedMaterialOptions({
                            includeFinishedGoods: false,
                            selectedId: it.productId,
                            showCost: false,
                          })}
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[10px] text-[#6B5E53] dark:text-[#B5A89B] mb-0.5">Qty Used</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          required
                          value={it.qty}
                          onChange={(e) => {
                            const copy = [...kcItems];
                            copy[idx] = { ...copy[idx], qty: e.target.value };
                            setKcItems(copy);
                          }}
                          className="w-full px-2.5 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[10px] text-[#6B5E53] dark:text-[#B5A89B] mb-0.5">Unit Cost (ETB)</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          required
                          value={it.unitCost}
                          onChange={(e) => {
                            const copy = [...kcItems];
                            copy[idx] = { ...copy[idx], unitCost: e.target.value };
                            setKcItems(copy);
                          }}
                          className="w-full px-2.5 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[10px] text-[#6B5E53] dark:text-[#B5A89B] mb-0.5">Note</label>
                        <input
                          placeholder="e.g. Morning mix"
                          value={it.notes}
                          onChange={(e) => {
                            const copy = [...kcItems];
                            copy[idx] = { ...copy[idx], notes: e.target.value };
                            setKcItems(copy);
                          }}
                          className="w-full px-2.5 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                        />
                      </div>
                      <div className="sm:col-span-2 flex items-center justify-between sm:justify-end gap-2 pt-3 sm:pt-0">
                        <span className="font-mono-num text-xs font-semibold text-[#4A2C1D] dark:text-[#E5B966]">{formatETB(lineTotal)}</span>
                        <button
                          type="button"
                          disabled={kcItems.length <= 1}
                          onClick={() => setKcItems(kcItems.filter((_, i) => i !== idx))}
                          title="Remove row"
                          className="p-1.5 text-[#B91C1C] dark:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#2B1414] rounded disabled:opacity-30"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-2 text-xs text-[#1F1713] dark:text-[#F5EFE6] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={kcForm.deductStock}
                    onChange={(e) => setKcForm({ ...kcForm, deductStock: e.target.checked })}
                    className="rounded border-[#E8E2D9] accent-[#4A2C1D]"
                  />
                  Deduct from selected store inventory (FIFO &amp; post kitchen expense)
                </label>
                <input
                  value={kcForm.notes}
                  onChange={(e) => setKcForm({ ...kcForm, notes: e.target.value })}
                  placeholder="Optional shift or daily summary note..."
                  className="px-3 py-1.5 text-xs bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg min-w-[220px]"
                />
              </div>
              <div className="flex items-center gap-4">
                <div className="text-right">
                  <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Estimated Daily Expense')}</div>
                  <div className="font-mono-num text-sm font-bold text-[#4A2C1D] dark:text-[#E5B966]">{formatETB(kcLiveTotal)}</div>
                </div>
                <button
                  type="submit"
                  disabled={kcSaving}
                  className="px-4 py-2 text-xs font-medium bg-[#4A2C1D] hover:bg-[#3A2216] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {kcSaving ? t('Saving...') : t('Record Daily Consumption')}
                </button>
              </div>
            </div>
          </form>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Daily Consumption Records')} ({filteredConsumptions.length})</div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={kcDateFilter}
              onChange={(e) => setKcDateFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
            />
            {kcDateFilter && (
              <button
                type="button"
                onClick={() => setKcDateFilter('')}
                className="px-2.5 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6]"
              >
                {t('All Dates')}
              </button>
            )}
            <input
              placeholder="Search material, section, staff..."
              value={kcSearch}
              onChange={(e) => setKcSearch(e.target.value)}
              className="px-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg w-56"
            />
          </div>
        </div>

        <div className="border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F4EFE8] dark:bg-[#241C17] border-b border-[#E8E2D9] dark:border-[#332720]">
              <tr>
                <th className="text-left px-4 py-2.5">{t('Log #')}</th>
                <th className="text-left px-4 py-2.5">{t('Date')}</th>
                <th className="text-left px-4 py-2.5">{t('Kitchen Section / Store')}</th>
                <th className="text-left px-4 py-2.5">{t('Materials Consumed')}</th>
                <th className="text-left px-4 py-2.5">{t('Recorded By')}</th>
                <th className="text-right px-4 py-2.5">{t('Daily Expense')}</th>
                {hasModuleAccess(user, 'production', 'delete') && <th className="text-right px-4 py-2.5">{t('Action')}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
              {filteredConsumptions.length === 0 ? (
                <tr>
                  <td colSpan={hasModuleAccess(user, 'production', 'delete') ? 7 : 6} className="px-4 py-8 text-center text-[#6B5E53] dark:text-[#B5A89B]">
                    No kitchen material consumption records found for the selected filter.
                  </td>
                </tr>
              ) : (
                filteredConsumptions.map((c) => (
                  <tr key={c.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17] align-top">
                    <td className="px-4 py-2.5 font-mono-num font-semibold text-[#4A2C1D] dark:text-[#E5B966] whitespace-nowrap">{c.consumption_no}</td>
                    <td className="px-4 py-2.5 font-mono-num whitespace-nowrap">{c.consumption_date}</td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">{c.kitchen_section}</div>
                      <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                        {c.warehouse_name} · {c.deduct_stock ? 'FIFO Stock Deducted' : 'Usage Log Only'}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="space-y-0.5">
                        {(c.items || []).map((it: any) => (
                          <div key={it.id} className="flex items-center justify-between gap-3">
                            <span className="text-[#1F1713] dark:text-[#F5EFE6]">
                              {t(it.product_name)} <span className="font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">× {it.qty} {it.unit}</span>
                            </span>
                            <span className="font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">{formatETB(it.line_total)}</span>
                          </div>
                        ))}
                      </div>
                      {c.notes && <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mt-1">{c.notes}</div>}
                    </td>
                    <td className="px-4 py-2.5 text-[#6B5E53] dark:text-[#B5A89B]">{c.recorded_by_name}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6] whitespace-nowrap">
                      {formatETB(c.total_cost)}
                    </td>
                    {hasModuleAccess(user, 'production', 'delete') && (
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => deleteKitchenConsumption(c.id, c.consumption_no)}
                          title="Delete consumption log"
                          className="p-1 text-[#B91C1C] dark:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#2B1414] rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {completeModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={confirmComplete} className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-sm space-y-3">
            <h3 className="text-sm font-semibold">{t('Complete Batch')} · {completeModal.order_no}</h3>
            <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">Confirming deducts raw materials FIFO from the selected raw store and adds finished goods to stock.</p>
            <div>
              <label className="block text-xs text-[#6B5E53] dark:text-[#B5A89B] mb-1">Raw Materials Warehouse</label>
              <select value={rawWarehouseId} onChange={(e) => setRawWarehouseId(e.target.value)} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs text-[#6B5E53] dark:text-[#B5A89B] mb-1">Actual Yield ({completeModal.unit})</label>
                <input type="number" required value={actualQty} onChange={(e) => setActualQty(e.target.value)} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
              </div>
              <div>
                <label className="block text-xs text-[#6B5E53] dark:text-[#B5A89B] mb-1">Wastage Qty</label>
                <input type="number" required value={wastageQty} onChange={(e) => setWastageQty(e.target.value)} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
              </div>
            </div>
            <div>
              <label className="block text-xs text-[#6B5E53] dark:text-[#B5A89B] mb-1">Shelf Life (Days)</label>
              <input type="number" min="1" required value={expiryDays} onChange={(e) => setExpiryDays(e.target.value)} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCompleteModal(null)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">{t('Cancel')}</button>
              <button type="submit" className="px-4 py-2 text-xs bg-[#15803D] text-white rounded-lg">{t('Confirm & Post Stock')}</button>
            </div>
          </form>
        </div>
      )}
      {showDailyProdModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={submitDailyProduction} className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-md space-y-3">
            <div>
              <h3 className="text-sm font-semibold">{t('Record Daily Finished Goods Produced')}</h3>
              <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Log finished breads, cakes, or pastries produced today. Uses recipe base cost automatically.')}</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Production Date')}</label>
                <input type="date" required value={dpForm.productionDate} onChange={(e) => setDpForm({ ...dpForm, productionDate: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Destination Store')}</label>
                <select value={dpForm.warehouseId} onChange={(e) => {
                  const wh = warehouses.find((w) => String(w.id) === e.target.value);
                  setDpForm({ ...dpForm, warehouseId: e.target.value, branchId: String(wh?.branch_id || dpForm.branchId) });
                }} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Finished Product')}</label>
              <select required value={dpForm.productId} onChange={(e) => setDpForm({ ...dpForm, productId: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                {finishedGoodsSorted.map((p) => <option key={p.id} value={p.id}>{t(p.name)} ({p.unit})</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Qty Produced')}</label>
                <input type="number" step="0.01" min="0.01" required placeholder="e.g. 120" value={dpForm.qtyProduced} onChange={(e) => setDpForm({ ...dpForm, qtyProduced: e.target.value })} className="w-full px-3 py-2 text-xs font-mono-num border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Wastage Qty')}</label>
                <input type="number" step="0.01" min="0" value={dpForm.wastageQty} onChange={(e) => setDpForm({ ...dpForm, wastageQty: e.target.value })} className="w-full px-3 py-2 text-xs font-mono-num border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Recorded By')}</label>
              <input required value={dpForm.recordedByName} onChange={(e) => setDpForm({ ...dpForm, recordedByName: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            </div>
            <div>
              <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Notes')}</label>
              <input placeholder="Shift or batch note..." value={dpForm.notes} onChange={(e) => setDpForm({ ...dpForm, notes: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-[#1F1713] dark:text-[#F5EFE6]">
              <input type="checkbox" checked={dpForm.addToStock} onChange={(e) => setDpForm({ ...dpForm, addToStock: e.target.checked })} className="accent-[#15803D]" />
              {t('Add produced quantity to finished goods stock')}
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowDailyProdModal(false)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">{t('Cancel')}</button>
              <button type="submit" disabled={dpSaving} className="px-4 py-2 text-xs bg-[#15803D] text-white rounded-lg disabled:opacity-50">
                {dpSaving ? t('Saving...') : t('Save Record')}
              </button>
            </div>
          </form>
        </div>
      )}

      {showKcModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={submitKitchenConsumption} className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-5 w-full max-w-2xl space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">{t('Add All Daily Kitchen Expenses')}</h3>
                <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                  {t('Record all kitchen materials & supplies used today in one place. Totals feed Dashboard Daily, Weekly & Monthly Expenses.')}
                </p>
              </div>
              <button type="button" onClick={() => setShowKcModal(false)} className="text-xs px-2 py-1 border border-[#E8E2D9] dark:border-[#332720] rounded-lg">{t('Close')}</button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Expense Date')}</label>
                <input type="date" required value={kcForm.consumptionDate} onChange={(e) => setKcForm({ ...kcForm, consumptionDate: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Raw Store / Warehouse')}</label>
                <select value={kcForm.warehouseId} onChange={(e) => {
                  const wh = warehouses.find((w) => String(w.id) === e.target.value);
                  setKcForm({ ...kcForm, warehouseId: e.target.value, branchId: String(wh?.branch_id || kcForm.branchId) });
                }} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Kitchen Section')}</label>
                <select value={kcForm.kitchenSection} onChange={(e) => setKcForm({ ...kcForm, kitchenSection: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                  <option value="Main Bakery Kitchen">Main Bakery Kitchen</option>
                  <option value="Bread & Viennoiserie Kitchen">Bread &amp; Viennoiserie Kitchen</option>
                  <option value="Patisserie & Cake Station">Patisserie &amp; Cake Station</option>
                  <option value="Packaging & Counter Prep">Packaging &amp; Counter Prep</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Recorded By')}</label>
                <input required value={kcForm.recordedByName} onChange={(e) => setKcForm({ ...kcForm, recordedByName: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              </div>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#4A2C1D] dark:text-[#E5B966]">{t('Daily Expense Items')}</span>
                <button type="button" onClick={addKcRow} className="px-2.5 py-1 text-xs border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1">
                  <Plus className="w-3.5 h-3.5" /> {t('Add Item')}
                </button>
              </div>
              {kcItems.map((it, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <select
                    value={it.productId}
                    onChange={(e) => {
                      const prod = materialChoices.find((m) => String(m.id) === e.target.value);
                      const copy = [...kcItems];
                      copy[idx] = { ...copy[idx], productId: e.target.value, unit: prod?.unit || copy[idx].unit, unitCost: String(prod?.cost_price ?? copy[idx].unitCost) };
                      setKcItems(copy);
                    }}
                    className="col-span-5 px-2.5 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  >
                    {renderGroupedMaterialOptions({
                      includeFinishedGoods: false,
                      selectedId: it.productId,
                      showCost: false,
                    })}
                  </select>
                  <input type="number" step="0.01" min="0.01" required placeholder={t('Qty')} value={it.qty} onChange={(e) => { const copy = [...kcItems]; copy[idx] = { ...copy[idx], qty: e.target.value }; setKcItems(copy); }} className="col-span-2 px-2.5 py-1.5 text-xs font-mono-num border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
                  <input type="number" step="0.01" min="0" required placeholder={t('Cost')} value={it.unitCost} onChange={(e) => { const copy = [...kcItems]; copy[idx] = { ...copy[idx], unitCost: e.target.value }; setKcItems(copy); }} className="col-span-2 px-2.5 py-1.5 text-xs font-mono-num border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
                  <span className="col-span-2 text-right font-mono-num text-xs font-semibold">{formatETB(Number(it.qty || 0) * Number(it.unitCost || 0))}</span>
                  <button type="button" disabled={kcItems.length <= 1} onClick={() => setKcItems(kcItems.filter((_, i) => i !== idx))} className="col-span-1 p-1 text-[#B91C1C] disabled:opacity-30 flex justify-center">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E8E2D9] dark:border-[#332720]">
              <label className="inline-flex items-center gap-2 text-xs">
                <input type="checkbox" checked={kcForm.deductStock} onChange={(e) => setKcForm({ ...kcForm, deductStock: e.target.checked })} className="accent-[#4A2C1D]" />
                {t('Deduct from store inventory (FIFO)')}
              </label>
              <div className="flex items-center gap-3">
                <div className="text-right">
                  <div className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Total Daily Expense')}</div>
                  <div className="font-mono-num text-sm font-bold text-[#4A2C1D] dark:text-[#E5B966]">{formatETB(kcLiveTotal)}</div>
                </div>
                <button type="submit" disabled={kcSaving} className="px-4 py-2 text-xs font-medium bg-[#B47B2B] text-white rounded-lg disabled:opacity-50">
                  {kcSaving ? t('Saving...') : t('Save Daily Expenses')}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      <ReportPrintModal
        report={printReport}
        shop={shopInfo}
        userName={user.full_name}
        onClose={() => setPrintReport(null)}
      />
    </div>
  );
}
