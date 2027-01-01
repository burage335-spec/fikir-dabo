import React, { useEffect, useRef, useState } from 'react';
import { Plus, Minus, Upload, Trash2, Printer, ScanBarcode, Pencil, Search, Image as ImageIcon, X, Equal, RefreshCw, ClipboardList } from 'lucide-react';
import { apiFetch } from '../api.ts';
import { getAmharicName, usePreferences } from '../i18n.tsx';
import { formatETB, hasModuleAccess, type AuthUser } from '../types.ts';
import { BarcodeSvg } from './BarcodeSvg.tsx';
import { InventoryCountsPanel } from './InventoryCountsPanel.tsx';
import { InventoryAndPurchasingView } from './InventoryAndPurchasingView.tsx';
import { StoreRequestsPanel } from './StoreRequestsPanel.tsx';

export function CatalogAndBarcodesView({ mode, user }: { mode: 'products' | 'categories' | 'product_images' | 'barcodes'; user: AuthUser }) {
  const { lang, t } = usePreferences();
  const [products, setProducts] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [barcodes, setBarcodes] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [showArchived, setShowArchived] = useState(false);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const [showProdModal, setShowProdModal] = useState(false);
  const [productSubTab, setProductSubTab] = useState<'catalog' | 'store_request' | 'purchase_request' | 'issuing' | 'receiving' | 'daily_report'>('catalog');
  const [skuManual, setSkuManual] = useState(false);
  const [skuLoading, setSkuLoading] = useState(false);
  const [skuMeta, setSkuMeta] = useState<{ prefix: string; lastCode: string | null }>({ prefix: '', lastCode: null });
  const skuReqSeq = useRef(0);
  const [editingProduct, setEditingProduct] = useState<any>(null);
  const [confirmRemoveProduct, setConfirmRemoveProduct] = useState<any>(null);
  const [stockModalProduct, setStockModalProduct] = useState<any>(null);
  const [stockForm, setStockForm] = useState<{
    warehouseId: string;
    mode: 'add' | 'deduct' | 'set';
    qty: string;
    reason: string;
    notes: string;
  }>({ warehouseId: '', mode: 'add', qty: '', reason: 'New Production / Bake', notes: '' });
  const [stockSaving, setStockSaving] = useState(false);
  const [stockErr, setStockErr] = useState('');
  const [showCatModal, setShowCatModal] = useState(false);
  const [confirmRemoveCategory, setConfirmRemoveCategory] = useState<any>(null);
  const [catForm, setCatForm] = useState({ name: '', type: 'Finished Good', description: '' });
  const [prodForm, setProdForm] = useState({
    code: '', barcode: '', barcodeFormat: 'EAN13', name: '', categoryId: '1', productType: 'Finished Good',
    unit: 'pcs', costPrice: '0', sellingPrice: '0', taxRate: '15', taxInclusive: false, reorderLevel: '15', isWeightBased: false, isActive: true,
    imageUrl: '', clearImage: false, initialQty: '0', editQty: '', warehouseId: '',
  });
  const [barForm, setBarForm] = useState({ productId: '1', format: 'CODE128', batchNumber: '', expiryDate: '' });

  const pickDefaultWarehouseId = (productType: string, whList: any[]) => {
    if (!whList.length) return '';
    if (productType === 'Finished Good') {
      const branchRetail = whList.find((w) => w.branch_id === user.branch_id && String(w.type || '').toLowerCase().includes('retail'));
      if (branchRetail) return String(branchRetail.id);
      const anyRetail = whList.find((w) => String(w.type || '').toLowerCase().includes('retail'));
      if (anyRetail) return String(anyRetail.id);
    } else {
      const rawWh = whList.find((w) => String(w.type || '').toLowerCase().includes('raw'));
      if (rawWh) return String(rawWh.id);
    }
    return String(whList[0].id);
  };

  const load = async () => {
    const [p, c, w] = await Promise.all([
      apiFetch('/api/products'),
      apiFetch('/api/categories'),
      apiFetch('/api/warehouses'),
    ]);
    setProducts(p);
    setCategories(c);
    setWarehouses(Array.isArray(w) ? w : []);
    if (mode === 'barcodes') {
      setBarcodes(await apiFetch('/api/barcodes'));
    }
  };

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [mode]);

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    try {
      await apiFetch('/api/categories', { method: 'POST', body: JSON.stringify(catForm) });
      setShowCatModal(false);
      setCatForm({ name: '', type: 'Finished Good', description: '' });
      setOkMsg('Category created.');
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const handleRemoveCategory = async () => {
    if (!confirmRemoveCategory) return;
    setError(''); setOkMsg('');
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>(`/api/categories/${confirmRemoveCategory.id}`, {
        method: 'DELETE',
      });
      setOkMsg(res.message || 'Category removed.');
      setConfirmRemoveCategory(null);
      await load();
    } catch (e: any) {
      setError(e.message);
      setConfirmRemoveCategory(null);
    }
  };

  const fetchNextSku = async (productType: string, categoryId: string) => {
    const seq = ++skuReqSeq.current;
    setSkuLoading(true);
    try {
      const qs = new URLSearchParams({
        productType: productType || 'Finished Good',
        categoryId: categoryId || '',
      });
      const res = await apiFetch<{ code: string; prefix?: string; lastCode?: string | null }>(`/api/products/next-sku?${qs.toString()}`);
      if (seq !== skuReqSeq.current) return;
      if (res?.code) {
        setProdForm((prev) => ({ ...prev, code: res.code }));
        setSkuMeta({ prefix: res.prefix || '', lastCode: res.lastCode || null });
      }
    } catch {
      // Server will auto-generate on submit if fetch fails
    } finally {
      if (seq === skuReqSeq.current) setSkuLoading(false);
    }
  };

  const openCreateProduct = () => {
    const defaultType = 'Raw Material';
    const matchingCat = categories.find((c) => String(c.type || '').toLowerCase() === defaultType.toLowerCase()) || categories[0];
    const defaultCatId = String(matchingCat?.id || 1);
    setEditingProduct(null);
    setSkuManual(false);
    setSkuMeta({ prefix: '', lastCode: null });
    setProdForm({
      code: '', barcode: '', barcodeFormat: 'EAN13', name: '', categoryId: defaultCatId,
      productType: defaultType, unit: 'pcs', costPrice: '0', sellingPrice: '0', taxRate: '15', taxInclusive: false, reorderLevel: '15',
      isWeightBased: false, isActive: true, imageUrl: '', clearImage: false,
      initialQty: '0', editQty: '', warehouseId: pickDefaultWarehouseId(defaultType, warehouses),
    });
    setShowProdModal(true);
    void fetchNextSku(defaultType, defaultCatId);
  };

  const openEditProduct = (p: any) => {
    const defaultWh = pickDefaultWarehouseId(p.product_type, warehouses);
    const whQty = getProductWhQty(p, defaultWh);
    setEditingProduct(p);
    setSkuManual(false);
    setProdForm({
      code: p.code,
      barcode: p.barcode || '',
      barcodeFormat: p.barcode_format || 'EAN13',
      name: p.name,
      categoryId: String(p.category_id),
      productType: p.product_type,
      unit: p.unit,
      costPrice: String(p.cost_price),
      sellingPrice: String(p.selling_price),
      taxRate: String(p.tax_rate),
      taxInclusive: Boolean(p.tax_inclusive),
      reorderLevel: String(p.reorder_level),
      isWeightBased: Boolean(p.is_weight_based),
      isActive: Boolean(p.is_active),
      imageUrl: p.image_url || '',
      clearImage: false,
      initialQty: String(p.total_stock ?? 0),
      editQty: String(whQty),
      warehouseId: defaultWh,
    });
    setShowProdModal(true);
  };

  const openStockModal = (p: any, initialMode: 'add' | 'deduct' | 'set' = 'add') => {
    setStockErr('');
    const defaultWh = pickDefaultWarehouseId(p.product_type, warehouses);
    const defaultReason =
      initialMode === 'deduct'
        ? 'Damaged / Spoilage'
        : initialMode === 'set'
          ? 'Manual Count Correction'
          : p.product_type === 'Finished Good'
            ? 'New Production / Bake'
            : 'Restock / Delivery';
    setStockModalProduct(p);
    setStockForm({
      warehouseId: defaultWh,
      mode: initialMode,
      qty: '',
      reason: defaultReason,
      notes: '',
    });
  };

  const getProductWhQty = (p: any, whIdStr: string): number => {
    const whId = Number(whIdStr);
    const entry = (p?.warehouse_stock || []).find((w: any) => Number(w.warehouse_id) === whId);
    return Number(entry?.qty_on_hand || 0);
  };

  const handleStockAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stockModalProduct) return;
    setStockErr('');
    setError('');
    setOkMsg('');
    const parsedQty = Number(stockForm.qty);
    if (!Number.isFinite(parsedQty)) {
      setStockErr(t('Enter a valid quantity.'));
      return;
    }
    if ((stockForm.mode === 'add' || stockForm.mode === 'deduct') && parsedQty <= 0) {
      setStockErr(t('Quantity must be greater than zero.'));
      return;
    }
    if (stockForm.mode === 'set' && parsedQty < 0) {
      setStockErr(t('Quantity cannot be negative.'));
      return;
    }
    setStockSaving(true);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>(`/api/products/${stockModalProduct.id}/stock`, {
        method: 'POST',
        body: JSON.stringify({
          warehouseId: stockForm.warehouseId ? Number(stockForm.warehouseId) : undefined,
          mode: stockForm.mode,
          qty: parsedQty,
          reason: stockForm.reason,
          notes: stockForm.notes,
        }),
      });
      setOkMsg(res.message || `Updated stock for ${stockModalProduct.name}.`);
      setStockModalProduct(null);
      await load();
    } catch (err: any) {
      setStockErr(err.message || 'Failed to update quantity.');
    } finally {
      setStockSaving(false);
    }
  };

  const handleProdFormImageSelect = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setProdForm((prev) => ({ ...prev, imageUrl: reader.result as string, clearImage: false }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    try {
      if (editingProduct) {
        const isNewImage = prodForm.imageUrl && prodForm.imageUrl !== (editingProduct.image_url || '');
        const qtyToSend = prodForm.editQty.trim() !== '' ? Number(prodForm.editQty) : undefined;
        if (qtyToSend !== undefined && (!Number.isFinite(qtyToSend) || qtyToSend < 0)) {
          setError(t('Quantity cannot be negative.'));
          return;
        }
        const res = await apiFetch<any>(`/api/products/${editingProduct.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: prodForm.name,
            barcode: prodForm.barcode,
            categoryId: Number(prodForm.categoryId),
            unit: prodForm.unit,
            costPrice: Number(prodForm.costPrice),
            sellingPrice: Number(prodForm.sellingPrice),
            taxRate: Number(prodForm.taxRate),
            taxInclusive: prodForm.taxInclusive ? 1 : 0,
            reorderLevel: Number(prodForm.reorderLevel),
            isWeightBased: prodForm.isWeightBased ? 1 : 0,
            isActive: prodForm.isActive ? 1 : 0,
            qty: qtyToSend,
            warehouseId: prodForm.warehouseId ? Number(prodForm.warehouseId) : undefined,
            imageUrl: isNewImage ? prodForm.imageUrl : undefined,
            clearImage: prodForm.clearImage,
          }),
        });
        const syncParts: string[] = [];
        if (res?.costPropagation?.updatedInventoryRows > 0) {
          syncParts.push(`${res.costPropagation.updatedInventoryRows} stock batch(es)`);
        }
        if (res?.costPropagation?.updatedRecipes > 0) {
          syncParts.push(`${res.costPropagation.updatedRecipes} recipe(s)`);
        }
        if (res?.costPropagation?.updatedProducts > 0) {
          syncParts.push(`${res.costPropagation.updatedProducts} finished item(s)`);
        }
        if (res?.costPropagation?.updatedOpenOrders > 0) {
          syncParts.push(`${res.costPropagation.updatedOpenOrders} open production order(s)`);
        }
        const qtyNote =
          res?.stockAdjustment && res.stockAdjustment.delta !== 0
            ? ` · Qty ${res.stockAdjustment.previousWarehouseQty} → ${res.stockAdjustment.warehouseQty} ${prodForm.unit}`
            : '';
        setOkMsg(
          `Updated ${prodForm.name}${qtyNote}${syncParts.length ? ` · Cost synced to ${syncParts.join(', ')}` : ''}.`
        );
      } else {
        const created = await apiFetch<any>('/api/products', {
          method: 'POST',
          body: JSON.stringify({
            ...prodForm,
            autoSku: !skuManual || !prodForm.code.trim(),
            code: skuManual && prodForm.code.trim() ? prodForm.code.trim().toUpperCase() : undefined,
            categoryId: Number(prodForm.categoryId),
            costPrice: Number(prodForm.costPrice),
            sellingPrice: Number(prodForm.sellingPrice),
            taxRate: Number(prodForm.taxRate),
            taxInclusive: prodForm.taxInclusive ? 1 : 0,
            reorderLevel: Number(prodForm.reorderLevel),
            initialQty: prodForm.initialQty === '' ? 0 : Number(prodForm.initialQty),
            warehouseId: prodForm.warehouseId ? Number(prodForm.warehouseId) : undefined,
            imageUrl: prodForm.imageUrl || undefined,
          }),
        });
        setOkMsg(`Created ${prodForm.name} (SKU: ${created?.code || prodForm.code}).`);
      }
      setShowProdModal(false);
      setEditingProduct(null);
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const handleRemoveProduct = async () => {
    if (!confirmRemoveProduct) return;
    setError(''); setOkMsg('');
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>(`/api/products/${confirmRemoveProduct.id}`, {
        method: 'DELETE',
      });
      setOkMsg(res.message || `${confirmRemoveProduct.name} removed from list.`);
      setConfirmRemoveProduct(null);
      await load();
    } catch (e: any) {
      setError(e.message);
      setConfirmRemoveProduct(null);
    }
  };

  const handleImageUpload = (productId: number, file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        await apiFetch(`/api/products/${productId}/images`, {
          method: 'POST',
          body: JSON.stringify({ imageUrl: reader.result, caption: file.name, setPrimary: true }),
        });
        setOkMsg('Product photo updated.');
        await load();
      } catch (e: any) {
        setError(e.message);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleDeleteImage = async (productId: number, imgId: number) => {
    try {
      await apiFetch(`/api/products/${productId}/images/${imgId}`, { method: 'DELETE' });
      setOkMsg('Product photo removed.');
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const handleGenerateBarcode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    try {
      await apiFetch('/api/barcodes/generate', {
        method: 'POST',
        body: JSON.stringify({ ...barForm, productId: Number(barForm.productId) }),
      });
      setOkMsg('Unique barcode label generated.');
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  if (mode === 'categories') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
          <div>
            <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Product Categories')}</h2>
            <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">{t('Organize finished bakery goods, raw ingredients, packaging, and consumables')}</p>
          </div>
          {hasModuleAccess(user, 'categories', 'create') && (
            <button onClick={() => setShowCatModal(true)} className="px-3.5 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5" /> {t('Add Category')}
            </button>
          )}
        </div>
        {error && <div className="p-3 bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] rounded-lg text-xs text-[#B91C1C] dark:text-[#FCA5A5]">{error}</div>}
        {okMsg && <div className="p-3 bg-[#F0FDF4] dark:bg-[#112618] border border-[#BBF7D0] dark:border-[#166534] rounded-lg text-xs text-[#15803D] dark:text-[#86EFAC]">{okMsg}</div>}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {categories.map((c) => (
            <div key={c.id} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5 flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs text-[#B47B2B] dark:text-[#E5B966] font-medium">{t(c.type)}</div>
                    <div className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6] mt-1">{t(c.name)}</div>
                  </div>
                  {hasModuleAccess(user, 'categories', 'delete') && (
                    <button
                      type="button"
                      onClick={() => setConfirmRemoveCategory(c)}
                      title="Remove category"
                      aria-label={`Remove ${c.name}`}
                      className="p-1.5 text-[#B91C1C] dark:text-[#FCA5A5] border border-[#FECACA] dark:border-[#7F1D1D] bg-[#FEF2F2] dark:bg-[#2B1414] hover:bg-[#FEE2E2] dark:hover:bg-[#3B1B1B] rounded-lg inline-flex items-center justify-center shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B] mt-1.5">{c.description || 'No description'}</p>
              </div>
              <div className="mt-4 pt-3 border-t border-[#F1ECE4] dark:border-[#2A201A] flex items-center justify-between text-xs font-mono-num text-[#4A2C1D] dark:text-[#E5B966]">
                <span>{c.product_count} registered products</span>
                {hasModuleAccess(user, 'categories', 'delete') && (
                  <button
                    type="button"
                    onClick={() => setConfirmRemoveCategory(c)}
                    className="text-[11px] font-sans text-[#B91C1C] dark:text-[#F87171] hover:underline"
                  >
                    {t('Remove')}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        {showCatModal && (
          <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
            <form onSubmit={handleAddCategory} className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-sm space-y-3">
              <h3 className="text-sm font-semibold">{t('Add Category')}</h3>
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Category Name')}</label>
                <input required placeholder="e.g. Artisan Breads" value={catForm.name} onChange={(e) => setCatForm({ ...catForm, name: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Product Type')}</label>
                <select value={catForm.type} onChange={(e) => setCatForm({ ...catForm, type: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                  <option value="Finished Good">Finished Good</option>
                  <option value="Raw Material">Raw Material</option>
                  <option value="Packaging">Packaging</option>
                  <option value="Consumables">Consumables</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Description')}</label>
                <textarea placeholder="Brief description of items in this category" value={catForm.description} onChange={(e) => setCatForm({ ...catForm, description: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" rows={2} />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowCatModal(false)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">{t('Cancel')}</button>
                <button type="submit" className="px-4 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg">{t('Save Category')}</button>
              </div>
            </form>
          </div>
        )}
        {confirmRemoveCategory && (
          <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
            <div className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-sm space-y-3">
              <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Remove Category?')}</h3>
              <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                Are you sure you want to remove <strong>{confirmRemoveCategory.name}</strong>?
                {confirmRemoveCategory.product_count > 0 && ` Note: ${confirmRemoveCategory.product_count} product(s) are currently assigned to this category.`}
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setConfirmRemoveCategory(null)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">{t('Cancel')}</button>
                <button type="button" onClick={handleRemoveCategory} className="px-4 py-2 text-xs bg-[#B91C1C] text-white rounded-lg inline-flex items-center gap-1.5">
                  <Trash2 className="w-3.5 h-3.5" /> {t('Remove')}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (mode === 'product_images') {
    return (
      <div className="space-y-4">
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
          <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Product Image Gallery & POS Visuals')}</h2>
          <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">{t('Upload, replace, or delete touchscreen product pictures displayed on POS terminals')}</p>
        </div>
        {error && <div className="p-3 bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] rounded-lg text-xs text-[#B91C1C] dark:text-[#FCA5A5]">{error}</div>}
        {okMsg && <div className="p-3 bg-[#F0FDF4] dark:bg-[#112618] border border-[#BBF7D0] dark:border-[#166534] rounded-lg text-xs text-[#15803D] dark:text-[#86EFAC]">{okMsg}</div>}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {products.filter((p) => p.product_type === 'Finished Good' && Boolean(p.is_active)).map((p) => (
            <div key={p.id} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-hidden flex flex-col">
              <div className="aspect-[4/3] bg-[#F4EFE8] dark:bg-[#241C17] relative">
                {p.image_url ? (
                  <img src={p.image_url} alt={p.name} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-xs text-[#6B5E53] dark:text-[#B5A89B]">{t('No image uploaded')}</div>
                )}
              </div>
              <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                <div>
                  <div className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t(p.name)}</div>
                  <div className="text-xs text-[#6B5E53] dark:text-[#B5A89B] font-mono-num">{p.code} · {formatETB(p.selling_price)}</div>
                </div>
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#F1ECE4] dark:border-[#2A201A]">
                  <label className="cursor-pointer px-3 py-1.5 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg inline-flex items-center gap-1.5">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{t('Upload / Replace')}</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleImageUpload(p.id, f);
                      }}
                    />
                  </label>
                  {p.images?.[0] && (
                    <button
                      type="button"
                      onClick={() => handleDeleteImage(p.id, p.images[0].id)}
                      className="px-2.5 py-1.5 text-xs text-[#B91C1C] dark:text-[#F87171] border border-[#E8E2D9] dark:border-[#332720] rounded-lg inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> {t('Delete')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (mode === 'barcodes') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 no-print">
          <div>
            <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Barcode Management & Label Printing')}</h2>
            <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">{t('Generate unique EAN-13 & Code-128 labels with batch & expiry details')}</p>
          </div>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3.5 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg flex items-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" /> {t('Print All Labels')}
          </button>
        </div>

        {error && <div className="p-3 bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] rounded-lg text-xs text-[#B91C1C] dark:text-[#FCA5A5]">{error}</div>}
        {okMsg && <div className="p-3 bg-[#F0FDF4] dark:bg-[#112618] border border-[#BBF7D0] dark:border-[#166534] rounded-lg text-xs text-[#15803D] dark:text-[#86EFAC]">{okMsg}</div>}

        <form onSubmit={handleGenerateBarcode} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end no-print">
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Product')}</label>
            <select value={barForm.productId} onChange={(e) => setBarForm({ ...barForm, productId: e.target.value })} className="w-full px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
              {products.map((p) => (
                <option key={p.id} value={p.id}>{t(p.name)} ({p.code})</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Format')}</label>
            <select value={barForm.format} onChange={(e) => setBarForm({ ...barForm, format: e.target.value })} className="w-full px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
              <option value="CODE128">Code 128</option>
              <option value="EAN13">EAN-13</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Batch Number')}</label>
            <input value={barForm.batchNumber} onChange={(e) => setBarForm({ ...barForm, batchNumber: e.target.value })} className="w-full px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
          </div>
          <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#B47B2B] text-white rounded-lg flex items-center justify-center gap-1.5">
            <ScanBarcode className="w-3.5 h-3.5" /> {t('Generate Label')}
          </button>
        </form>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {barcodes.map((b) => (
            <div key={b.id} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 flex flex-col items-center text-center">
              <div className="text-xs font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t(b.product_name)}</div>
              <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] font-mono-num mt-0.5">
                {b.product_code} {b.batch_number ? `· ${b.batch_number}` : ''} {b.expiry_date ? `· Exp ${b.expiry_date}` : ''}
              </div>
              <div className="my-2 bg-white p-2 rounded-lg">
                <BarcodeSvg value={b.barcode_value} format={b.format} />
              </div>
              {b.selling_price > 0 && (
                <div className="text-xs font-mono-num font-bold text-[#4A2C1D] dark:text-[#E5B966]">{formatETB(b.selling_price)}</div>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  }

  const filteredProducts = products
    .filter((p) => {
      if (p.product_type === 'Finished Good') return false;
      const matchActive = showArchived ? true : Boolean(p.is_active);
      const matchType = typeFilter === 'all' || p.product_type === typeFilter;
      const q = search.trim().toLowerCase();
      const amName = (getAmharicName(p.name) || '').toLowerCase();
      const matchQ = !q || p.name.toLowerCase().includes(q) || amName.includes(q) || p.code.toLowerCase().includes(q) || String(p.barcode).toLowerCase().includes(q);
      return matchActive && matchType && matchQ;
    })
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));

  const showCatalogTable = productSubTab === 'catalog';

  // Products Master Catalog & Store Workflow Hub (Raw Materials, Packaging & Consumables only; Finished Goods live in Production)
  const rawCount = products.filter((p) => p.product_type === 'Raw Material' && p.is_active).length;
  const packCount = products.filter((p) => p.product_type === 'Packaging' && p.is_active).length;
  const consCount = products.filter((p) => p.product_type === 'Consumables' && p.is_active).length;
  const activeMaterialsTotal = products.filter((p) => p.product_type !== 'Finished Good' && p.is_active).length;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Active Store Items')}</div>
          <div className="font-mono-num text-lg font-bold text-[#1F1713] dark:text-[#F5EFE6] mt-0.5">{activeMaterialsTotal}</div>
        </div>
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Raw Materials')}</div>
          <div className="font-mono-num text-lg font-bold text-[#4A2C1D] dark:text-[#E5B966] mt-0.5">{rawCount}</div>
        </div>
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Packaging')}</div>
          <div className="font-mono-num text-lg font-bold text-[#B47B2B] dark:text-[#E5B966] mt-0.5">{packCount}</div>
        </div>
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Consumables')}</div>
          <div className="font-mono-num text-lg font-bold text-[#15803D] dark:text-[#4ADE80] mt-0.5">{consCount}</div>
        </div>
      </div>
      <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-2 flex flex-wrap items-center gap-1.5">
        {[
          { id: 'catalog', label: t('Materials & Store Items') },
          { id: 'store_request', label: t('Store Request') },
          { id: 'purchase_request', label: t('Purchase Request') },
          { id: 'issuing', label: t('Issuing (SIV)') },
          { id: 'receiving', label: t('Receiving (GRN)') },
          { id: 'daily_report', label: t('Daily Store Report') },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setProductSubTab(tab.id as any)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
              productSubTab === tab.id
                ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                : 'bg-[#FAF8F5] dark:bg-[#241C17] text-[#1F1713] dark:text-[#F5EFE6] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {productSubTab === 'store_request' && (
        <StoreRequestsPanel user={user} warehouses={warehouses} products={products} />
      )}
      {productSubTab === 'purchase_request' && (
        <InventoryAndPurchasingView mode="purchasing" user={user} embedded={true} />
      )}
      {productSubTab === 'issuing' && (
        <InventoryAndPurchasingView mode="stock_issuing" user={user} embedded={true} />
      )}
      {productSubTab === 'receiving' && (
        <InventoryAndPurchasingView mode="stock_receiving" user={user} embedded={true} />
      )}
      {productSubTab === 'daily_report' && (
        <InventoryCountsPanel user={user} warehouses={warehouses} defaultCountType="Daily" materialsOnly={true} onStockChanged={load} />
      )}

      {showCatalogTable && (
      <>
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
        <div>
          <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
            {t('Materials, Packaging & Consumables Catalog')}
          </h2>
          <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
            {t('Raw materials, packaging, and consumables listed alphabetically. Finished goods are tracked in Production alongside daily consumption and recipe costs.')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#6B5E53] dark:text-[#B5A89B] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('Search name, SKU, barcode...')}
              className="pl-8 pr-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg w-48"
            />
          </div>
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="px-2.5 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
            <option value="all">{t('All Materials')}</option>
            <option value="Consumables">Consumables</option>
            <option value="Packaging">Packaging</option>
            <option value="Raw Material">Raw Material</option>
          </select>
          <label className="inline-flex items-center gap-1.5 text-xs text-[#6B5E53] dark:text-[#B5A89B] px-2">
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} className="accent-[#4A2C1D]" />
            {t('Show Archived')}
          </label>
          {hasModuleAccess(user, 'products', 'create') && (
            <button onClick={openCreateProduct} className="px-3.5 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5" /> {t('Add Product')}
            </button>
          )}
        </div>
      </div>
      {error && <div className="p-3 bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] rounded-lg text-xs text-[#B91C1C] dark:text-[#FCA5A5]">{error}</div>}
      {okMsg && <div className="p-3 bg-[#F0FDF4] dark:bg-[#112618] border border-[#BBF7D0] dark:border-[#166534] rounded-lg text-xs text-[#15803D] dark:text-[#86EFAC]">{okMsg}</div>}
      <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-b border-[#E8E2D9] dark:border-[#332720]">
            <tr>
              <th className="text-left px-4 py-3 font-semibold">{t('Code')}</th>
              <th className="text-left px-4 py-3 font-semibold">{t('Product Name')}</th>
              <th className="text-left px-4 py-3 font-semibold">{t('Category / Type')}</th>
              <th className="text-right px-4 py-3 font-semibold">{t('Cost')}</th>
              <th className="text-right px-4 py-3 font-semibold">{t('Selling Price')}</th>
              <th className="text-right px-4 py-3 font-semibold">{t('Profit / Margin')}</th>
              <th className="text-right px-4 py-3 font-semibold">{t('VAT')}</th>
              <th className="text-right px-4 py-3 font-semibold">{t('Total Stock')}</th>
              <th className="text-right px-4 py-3 font-semibold">{t('Action')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
            {filteredProducts.map((p) => {
              const costVal = Number(p.cost_price || 0);
              const sellVal = Number(p.selling_price || 0);
              const profitVal = sellVal - costVal;
              const marginPct = sellVal > 0 ? (profitVal / sellVal) * 100 : 0;
              return (
              <tr key={p.id} className={`hover:bg-[#FAF8F5] dark:hover:bg-[#241C17] ${!p.is_active ? 'opacity-50' : ''}`}>
                <td className="px-4 py-2.5 font-mono-num font-medium">{p.code}</td>
                <td className="px-4 py-2.5">
                  <div className="flex items-center gap-2.5">
                    {p.image_url ? (
                      <img src={p.image_url} alt={p.name} referrerPolicy="no-referrer" className="w-8 h-8 rounded object-cover border border-[#E8E2D9] dark:border-[#332720] shrink-0" />
                    ) : (
                      <div className="w-8 h-8 rounded bg-[#F4EFE8] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] flex items-center justify-center text-[#A89B8E] shrink-0">
                        <ImageIcon className="w-3.5 h-3.5" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">{t(p.name)}</div>
                      {(() => {
                        const am = getAmharicName(p.name);
                        const alt = lang === 'en' ? am : (am && am !== p.name ? p.name : undefined);
                        return alt ? <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{alt}</div> : null;
                      })()}
                    </div>
                  </div>
                </td>
                <td className="px-4 py-2.5 text-[#6B5E53] dark:text-[#B5A89B]">{t(p.category_name)} · {t(p.product_type)}</td>
                <td className="px-4 py-2.5 text-right font-mono-num">{formatETB(costVal)}</td>
                <td className="px-4 py-2.5 text-right font-mono-num font-semibold">{sellVal > 0 ? formatETB(sellVal) : '—'}</td>
                <td className="px-4 py-2.5 text-right font-mono-num whitespace-nowrap">
                  {sellVal > 0 ? (
                    <div className={profitVal < 0 ? 'text-[#B91C1C] dark:text-[#FCA5A5]' : 'text-[#15803D] dark:text-[#4ADE80]'}>
                      <div className="font-semibold">{profitVal >= 0 ? '+' : ''}{formatETB(profitVal)}</div>
                      <div className="text-[10px] opacity-80">{marginPct.toFixed(1)}% {t('margin')}</div>
                    </div>
                  ) : (
                    <span className="text-[#A89B8E]">—</span>
                  )}
                </td>
                <td className="px-4 py-2.5 text-right font-mono-num">
                  {Number(p.tax_rate || 0) === 0 ? t('VAT free') : `${p.tax_rate}%${p.tax_inclusive ? ` (${t('VAT incl.')})` : ' (+VAT)'}`}
                </td>
                <td className="px-4 py-2.5 text-right whitespace-nowrap">
                  <div className="inline-flex items-center justify-end gap-1.5">
                    {hasModuleAccess(user, 'products', 'edit') && (
                      <button
                        type="button"
                        onClick={() => openStockModal(p, 'deduct')}
                        title={t('Deduct Quantity')}
                        aria-label={`Deduct quantity for ${p.name}`}
                        className="w-6 h-6 rounded border border-[#FECACA] dark:border-[#7F1D1D] bg-[#FEF2F2] dark:bg-[#2B1414] hover:bg-[#FEE2E2] text-[#B91C1C] dark:text-[#FCA5A5] inline-flex items-center justify-center transition-colors"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={!hasModuleAccess(user, 'products', 'edit')}
                      onClick={() => openStockModal(p, 'add')}
                      title={hasModuleAccess(user, 'products', 'edit') ? t('Click to add, deduct, or set quantity') : undefined}
                      className={`font-mono-num font-semibold min-w-[68px] text-center px-1.5 py-0.5 rounded transition-colors ${
                        p.total_stock <= p.reorder_level
                          ? 'text-[#B45309] dark:text-[#FBBF24]'
                          : 'text-[#15803D] dark:text-[#4ADE80]'
                      } ${hasModuleAccess(user, 'products', 'edit') ? 'hover:bg-[#F4EFE8] dark:hover:bg-[#2A201A] cursor-pointer' : 'cursor-default'}`}
                    >
                      {p.total_stock} {p.unit}
                    </button>
                    {hasModuleAccess(user, 'products', 'edit') && (
                      <button
                        type="button"
                        onClick={() => openStockModal(p, 'add')}
                        title={t('Add Quantity')}
                        aria-label={`Add quantity for ${p.name}`}
                        className="w-6 h-6 rounded border border-[#BBF7D0] dark:border-[#166534] bg-[#F0FDF4] dark:bg-[#112618] hover:bg-[#DCFCE7] text-[#15803D] dark:text-[#86EFAC] inline-flex items-center justify-center transition-colors"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </td>
                <td className="px-4 py-2.5 text-right whitespace-nowrap">
                  <div className="inline-flex items-center gap-1.5">
                    {hasModuleAccess(user, 'products', 'edit') && (
                      <button
                        type="button"
                        onClick={() => openEditProduct(p)}
                        title="Edit product"
                        className="px-2 py-1 text-[11px] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded inline-flex items-center gap-1"
                      >
                        <Pencil className="w-3 h-3" /> {t('Edit')}
                      </button>
                    )}
                    {hasModuleAccess(user, 'products', 'delete') && (
                      <button
                        type="button"
                        onClick={() => setConfirmRemoveProduct(p)}
                        title="Remove item from list"
                        aria-label={`Remove ${p.name}`}
                        className="p-1.5 text-[#B91C1C] dark:text-[#FCA5A5] border border-[#FECACA] dark:border-[#7F1D1D] bg-[#FEF2F2] dark:bg-[#2B1414] hover:bg-[#FEE2E2] rounded inline-flex items-center justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      </>
      )}

      {confirmRemoveProduct && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-sm space-y-3">
            <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Remove Product from List?')}</h3>
            <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
              Are you sure you want to remove <strong>{confirmRemoveProduct.name}</strong> ({confirmRemoveProduct.code})?
              Items with past sales or recipe history are archived safely so financial reports stay accurate.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setConfirmRemoveProduct(null)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                {t('Cancel')}
              </button>
              <button type="button" onClick={handleRemoveProduct} className="px-4 py-2 text-xs bg-[#B91C1C] text-white rounded-lg inline-flex items-center gap-1.5">
                <Trash2 className="w-3.5 h-3.5" /> {t('Remove Item')}
              </button>
            </div>
          </div>
        </div>
      )}

      {showProdModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-2 sm:p-4">
          <form onSubmit={handleSaveProduct} className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-4 sm:p-6 w-full max-w-lg space-y-3 max-h-[92vh] overflow-y-auto overflow-x-hidden">
            <h3 className="text-sm font-semibold">{editingProduct ? `${t('Edit')} · ${editingProduct.code}` : t('Create Product')}</h3>
            <div className="flex items-center gap-3 p-3 bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
              {prodForm.imageUrl ? (
                <img src={prodForm.imageUrl} alt="Preview" className="w-14 h-14 rounded-lg object-cover border border-[#E8E2D9] dark:border-[#332720] shrink-0" />
              ) : (
                <div className="w-14 h-14 rounded-lg bg-[#F4EFE8] dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] flex items-center justify-center text-[#A89B8E] shrink-0">
                  <ImageIcon className="w-5 h-5" />
                </div>
              )}
              <div className="flex-1 min-w-0 space-y-1">
                <div className="text-xs font-medium text-[#1F1713] dark:text-[#F5EFE6]">Product Photo (optional)</div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="cursor-pointer px-2.5 py-1 text-[11px] bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded inline-flex items-center gap-1">
                    <Upload className="w-3 h-3" /> {prodForm.imageUrl ? 'Change Image' : 'Add Image'}
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleProdFormImageSelect(f);
                      }}
                    />
                  </label>
                  {prodForm.imageUrl && (
                    <button
                      type="button"
                      onClick={() => setProdForm({ ...prodForm, imageUrl: '', clearImage: true })}
                      className="px-2 py-1 text-[11px] text-[#B91C1C] dark:text-[#F87171] border border-[#FECACA] dark:border-[#7F1D1D] rounded inline-flex items-center gap-1"
                    >
                      <X className="w-3 h-3" /> {t('Remove')}
                    </button>
                  )}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="min-w-0">
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                    {t('SKU Code')} {!editingProduct && !skuManual && <span className="text-[#B47B2B]">({t('Auto')})</span>}
                  </label>
                  {!editingProduct && (
                    <button
                      type="button"
                      onClick={() => {
                        if (skuManual) {
                          setSkuManual(false);
                          void fetchNextSku(prodForm.productType, prodForm.categoryId);
                        } else {
                          setSkuManual(true);
                        }
                      }}
                      className="text-[10px] font-medium text-[#B47B2B] dark:text-[#E5B966] hover:underline"
                    >
                      {skuManual ? t('Use Auto') : t('Custom')}
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5 min-w-0">
                  <input
                    readOnly={!editingProduct && !skuManual}
                    disabled={Boolean(editingProduct)}
                    placeholder={skuLoading ? t('Generating...') : t('Auto if blank')}
                    value={prodForm.code}
                    onChange={(e) => {
                      if (skuManual) {
                        setProdForm({ ...prodForm, code: e.target.value.toUpperCase() });
                      }
                    }}
                    className={`w-full min-w-0 px-3 py-2 text-xs font-mono-num font-semibold border border-[#E8E2D9] dark:border-[#332720] rounded-lg ${
                      editingProduct || !skuManual
                        ? 'bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966]'
                        : 'bg-white dark:bg-[#1B1512]'
                    }`}
                  />
                  {!editingProduct && (
                    <button
                      type="button"
                      onClick={() => {
                        setSkuManual(false);
                        void fetchNextSku(prodForm.productType, prodForm.categoryId);
                      }}
                      title={t('Generate next SKU code')}
                      aria-label={t('Generate next SKU code')}
                      className="px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg shrink-0 inline-flex items-center justify-center"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${skuLoading ? 'animate-spin' : ''}`} />
                    </button>
                  )}
                </div>
                {!editingProduct && !skuManual && prodForm.code && (
                  <p className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B] mt-1 font-mono-num">
                    {skuMeta.lastCode
                      ? `${t('Next after last code')} ${skuMeta.lastCode}`
                      : t('First code in this series')}
                  </p>
                )}
              </div>
              <div className="min-w-0">
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Barcode')}</label>
                <input placeholder="Barcode (auto if blank)" value={prodForm.barcode} onChange={(e) => setProdForm({ ...prodForm, barcode: e.target.value })} className="w-full min-w-0 px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Product Name')}</label>
              <input required placeholder="Product Name" value={prodForm.name} onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })} className="w-full min-w-0 px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="min-w-0">
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Category')}</label>
                <select
                  value={prodForm.categoryId}
                  onChange={(e) => {
                    const nextCatId = e.target.value;
                    const chosenCat = categories.find((c) => String(c.id) === nextCatId);
                    const nextType = !editingProduct && chosenCat?.type ? String(chosenCat.type) : prodForm.productType;
                    setProdForm({
                      ...prodForm,
                      categoryId: nextCatId,
                      productType: nextType,
                      warehouseId: !editingProduct && chosenCat?.type && chosenCat.type !== prodForm.productType
                        ? pickDefaultWarehouseId(nextType, warehouses)
                        : prodForm.warehouseId,
                    });
                    if (!editingProduct && !skuManual) {
                      void fetchNextSku(nextType, nextCatId);
                    }
                  }}
                  className="w-full min-w-0 px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                >
                  {categories.map((c) => <option key={c.id} value={c.id}>{t(c.name)}</option>)}
                </select>
              </div>
              <div className="min-w-0">
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Product Type')}</label>
                <select
                  disabled={Boolean(editingProduct)}
                  value={prodForm.productType}
                  onChange={(e) => {
                    const nextType = e.target.value;
                    const currentCat = categories.find((c) => String(c.id) === prodForm.categoryId);
                    const nextCat =
                      currentCat && String(currentCat.type || '').toLowerCase() === nextType.toLowerCase()
                        ? currentCat
                        : categories.find((c) => String(c.type || '').toLowerCase() === nextType.toLowerCase()) || currentCat;
                    const nextCatId = nextCat ? String(nextCat.id) : prodForm.categoryId;
                    setProdForm({
                      ...prodForm,
                      productType: nextType,
                      categoryId: nextCatId,
                      warehouseId: pickDefaultWarehouseId(nextType, warehouses),
                    });
                    if (!editingProduct && !skuManual) {
                      void fetchNextSku(nextType, nextCatId);
                    }
                  }}
                  className="w-full min-w-0 px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg disabled:bg-[#F4EFE8] dark:disabled:bg-[#241C17]"
                >
                  <option value="Finished Good">Finished Good</option>
                  <option value="Raw Material">Raw Material</option>
                  <option value="Packaging">Packaging</option>
                  <option value="Consumables">Consumables</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              <div className="min-w-0">
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Unit')}</label>
                <input required placeholder="Unit" value={prodForm.unit} onChange={(e) => setProdForm({ ...prodForm, unit: e.target.value })} className="w-full min-w-0 px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              </div>
              <div className="min-w-0">
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Cost ETB')}</label>
                <input type="number" min="0" step="0.01" value={prodForm.costPrice} onChange={(e) => setProdForm({ ...prodForm, costPrice: e.target.value })} className="w-full min-w-0 px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
              </div>
              <div className="min-w-0">
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Sell ETB')}</label>
                <input type="number" min="0" step="0.01" value={prodForm.sellingPrice} onChange={(e) => setProdForm({ ...prodForm, sellingPrice: e.target.value })} className="w-full min-w-0 px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
              </div>
              <div className="min-w-0">
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('VAT %')}</label>
                <input type="number" min="0" step="0.1" value={prodForm.taxRate} onChange={(e) => setProdForm({ ...prodForm, taxRate: e.target.value })} className="w-full min-w-0 px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
              </div>
              <div className="min-w-0 col-span-2 sm:col-span-1">
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Reorder')}</label>
                <input type="number" min="0" step="0.1" value={prodForm.reorderLevel} onChange={(e) => setProdForm({ ...prodForm, reorderLevel: e.target.value })} className="w-full min-w-0 px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
              </div>
            </div>
            {(() => {
              const cVal = Number(prodForm.costPrice || 0);
              const sVal = Number(prodForm.sellingPrice || 0);
              const prof = sVal - cVal;
              const marg = sVal > 0 ? (prof / sVal) * 100 : 0;
              return (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] text-[11px]">
                  <span className="text-[#6B5E53] dark:text-[#B5A89B]">
                    {t('Cost updates sync to inventory valuation, recipes & finished unit costs.')}
                  </span>
                  {sVal > 0 && (
                    <span className={`font-mono-num font-semibold ${prof < 0 ? 'text-[#B91C1C] dark:text-[#FCA5A5]' : 'text-[#15803D] dark:text-[#4ADE80]'}`}>
                      {t('Profit')}: {prof >= 0 ? '+' : ''}{formatETB(prof)} ({marg.toFixed(1)}%)
                    </span>
                  )}
                </div>
              );
            })()}
            {!editingProduct ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                <div>
                  <label className="block text-[11px] font-medium text-[#4A2C1D] dark:text-[#E5B966] mb-1">{t('Initial Quantity')} ({prodForm.unit || 'pcs'})</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={prodForm.initialQty}
                    onChange={(e) => setProdForm({ ...prodForm, initialQty: e.target.value })}
                    placeholder="0"
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#4A2C1D] dark:text-[#E5B966] mb-1">{t('Warehouse / Store')}</label>
                  <select
                    value={prodForm.warehouseId}
                    onChange={(e) => setProdForm({ ...prodForm, warehouseId: e.target.value })}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  >
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>{w.name}</option>
                    ))}
                  </select>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5 p-3 bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-[#4A2C1D] dark:text-[#E5B966] mb-1">
                      {t('Quantity')} ({prodForm.unit || 'pcs'})
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={prodForm.editQty}
                      onChange={(e) => setProdForm({ ...prodForm, editQty: e.target.value })}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#4A2C1D] dark:text-[#E5B966] mb-1">{t('Warehouse / Store')}</label>
                    <select
                      value={prodForm.warehouseId}
                      onChange={(e) => {
                        const nextWh = e.target.value;
                        const whQty = getProductWhQty(editingProduct, nextWh);
                        setProdForm({ ...prodForm, warehouseId: nextWh, editQty: String(whQty) });
                      }}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    >
                      {warehouses.map((w) => (
                        <option key={w.id} value={w.id}>{w.name}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-[#6B5E53] dark:text-[#B5A89B]">
                    {t('Current Total Stock')}: <strong className="font-mono-num text-[#1F1713] dark:text-[#F5EFE6]">{editingProduct.total_stock ?? 0} {editingProduct.unit}</strong>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const target = editingProduct;
                        setShowProdModal(false);
                        setEditingProduct(null);
                        openStockModal(target, 'add');
                      }}
                      className="px-2 py-1 text-[11px] font-medium bg-[#15803D] hover:bg-[#166534] text-white rounded inline-flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" /> {t('Add Qty')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const target = editingProduct;
                        setShowProdModal(false);
                        setEditingProduct(null);
                        openStockModal(target, 'deduct');
                      }}
                      className="px-2 py-1 text-[11px] font-medium bg-[#B91C1C] hover:bg-[#991B1B] text-white rounded inline-flex items-center gap-1"
                    >
                      <Minus className="w-3 h-3" /> {t('Deduct Qty')}
                    </button>
                  </div>
                </div>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-5 text-xs pt-1">
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={prodForm.taxInclusive} onChange={(e) => setProdForm({ ...prodForm, taxInclusive: e.target.checked })} className="accent-[#4A2C1D]" />
                {t('VAT incl.')}
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={prodForm.isWeightBased} onChange={(e) => setProdForm({ ...prodForm, isWeightBased: e.target.checked })} className="accent-[#4A2C1D]" />
                Weight / Custom Qty Prompt
              </label>
              {editingProduct && (
                <label className="inline-flex items-center gap-1.5">
                  <input type="checkbox" checked={prodForm.isActive} onChange={(e) => setProdForm({ ...prodForm, isActive: e.target.checked })} className="accent-[#4A2C1D]" />
                  Active in Catalog
                </label>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowProdModal(false)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">{t('Cancel')}</button>
              <button type="submit" className="px-4 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg">
                {editingProduct ? t('Save Changes') : t('Save Product')}
              </button>
            </div>
          </form>
        </div>
      )}

      {stockModalProduct && (() => {
        const currentWhQty = getProductWhQty(stockModalProduct, stockForm.warehouseId);
        const currentTotalQty = Number(stockModalProduct.total_stock || 0);
        const entered = stockForm.qty === '' ? null : Number(stockForm.qty);
        const validEntered = entered !== null && Number.isFinite(entered);
        const delta = !validEntered
          ? 0
          : stockForm.mode === 'add'
            ? entered
            : stockForm.mode === 'deduct'
              ? -entered
              : Math.round((entered - currentWhQty) * 10000) / 10000;
        const previewWhQty = Math.round((currentWhQty + delta) * 10000) / 10000;
        const previewTotalQty = Math.round((currentTotalQty + delta) * 10000) / 10000;
        const wouldGoNegative = validEntered && (stockForm.mode === 'set' ? entered < 0 : previewWhQty < 0);
        const reasons =
          stockForm.mode === 'deduct'
            ? ['Damaged / Spoilage', 'Expired / Wastage', 'Manual Count Correction', 'Internal Use', 'Other']
            : stockForm.mode === 'set'
              ? ['Manual Count Correction', 'Opening Stock', 'Stock Take Audit', 'Other']
              : ['New Production / Bake', 'Restock / Delivery', 'Opening Stock', 'Manual Count Correction', 'Customer Return', 'Other'];

        return (
          <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={() => !stockSaving && setStockModalProduct(null)}>
            <form
              onSubmit={handleStockAdjustSubmit}
              onClick={(e) => e.stopPropagation()}
              className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-md space-y-4"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                    {t('Edit Product Quantity')}
                  </h3>
                  <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">
                    {t(stockModalProduct.name)} · <span className="font-mono-num">{stockModalProduct.code}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setStockModalProduct(null)}
                  className="p-1 rounded hover:bg-[#FAF8F5] dark:hover:bg-[#241C17] text-[#6B5E53]"
                  aria-label={t('Close')}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5 p-1 bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                <button
                  type="button"
                  onClick={() => setStockForm((prev) => ({ ...prev, mode: 'add', reason: 'New Production / Bake' }))}
                  className={`px-2 py-2 text-xs font-medium rounded-md inline-flex items-center justify-center gap-1 transition-colors ${
                    stockForm.mode === 'add'
                      ? 'bg-[#15803D] text-white'
                      : 'text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6]'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" /> {t('Add')}
                </button>
                <button
                  type="button"
                  onClick={() => setStockForm((prev) => ({ ...prev, mode: 'deduct', reason: 'Damaged / Spoilage' }))}
                  className={`px-2 py-2 text-xs font-medium rounded-md inline-flex items-center justify-center gap-1 transition-colors ${
                    stockForm.mode === 'deduct'
                      ? 'bg-[#B91C1C] text-white'
                      : 'text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6]'
                  }`}
                >
                  <Minus className="w-3.5 h-3.5" /> {t('Deduct')}
                </button>
                <button
                  type="button"
                  onClick={() => setStockForm((prev) => ({ ...prev, mode: 'set', reason: 'Manual Count Correction' }))}
                  className={`px-2 py-2 text-xs font-medium rounded-md inline-flex items-center justify-center gap-1 transition-colors ${
                    stockForm.mode === 'set'
                      ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                      : 'text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6]'
                  }`}
                >
                  <Equal className="w-3.5 h-3.5" /> {t('Set Exact')}
                </button>
              </div>

              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Warehouse / Store')}</label>
                <select
                  value={stockForm.warehouseId}
                  onChange={(e) => setStockForm({ ...stockForm, warehouseId: e.target.value })}
                  className="w-full px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                >
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({getProductWhQty(stockModalProduct, String(w.id))} {stockModalProduct.unit})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                    {stockForm.mode === 'add'
                      ? t('Quantity to Add')
                      : stockForm.mode === 'deduct'
                        ? t('Quantity to Deduct')
                        : t('New Exact Quantity')}{' '}
                    ({stockModalProduct.unit})
                  </label>
                  {stockForm.mode !== 'set' && (
                    <div className="flex items-center gap-1">
                      {[10, 50, 100].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setStockForm((prev) => ({ ...prev, qty: String((Number(prev.qty) || 0) + preset) }))}
                          className="px-1.5 py-0.5 text-[10px] font-mono-num border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded bg-[#FAF8F5] dark:bg-[#241C17]"
                        >
                          +{preset}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <input
                  type="number"
                  required
                  autoFocus
                  min={stockForm.mode === 'set' ? '0' : '0.0001'}
                  step="any"
                  value={stockForm.qty}
                  onChange={(e) => setStockForm({ ...stockForm, qty: e.target.value })}
                  placeholder={stockForm.mode === 'set' ? String(currentWhQty) : 'Enter quantity'}
                  className="w-full px-3 py-2.5 text-sm font-mono-num font-semibold border border-[#E8E2D9] dark:border-[#332720] rounded-lg focus:outline-none focus:border-[#B47B2B]"
                />
              </div>

              <div className={`p-3 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                wouldGoNegative
                  ? 'bg-[#FEF2F2] dark:bg-[#2B1414] border-[#FECACA] dark:border-[#7F1D1D] text-[#B91C1C] dark:text-[#FCA5A5]'
                  : 'bg-[#FAF8F5] dark:bg-[#241C17] border-[#E8E2D9] dark:border-[#332720]'
              }`}>
                <div>
                  <div className="text-[11px] opacity-80">{t('Selected Store Stock')}</div>
                  <div className="font-mono-num font-bold">
                    {currentWhQty} {stockModalProduct.unit} → {wouldGoNegative ? t('Invalid') : `${previewWhQty} ${stockModalProduct.unit}`}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] opacity-80">{t('Total Across Stores')}</div>
                  <div className={`font-mono-num font-bold ${
                    !wouldGoNegative && delta > 0
                      ? 'text-[#15803D] dark:text-[#4ADE80]'
                      : !wouldGoNegative && delta < 0
                        ? 'text-[#B91C1C] dark:text-[#FCA5A5]'
                        : ''
                  }`}>
                    {wouldGoNegative ? '—' : `${previewTotalQty} ${stockModalProduct.unit}`}
                    {!wouldGoNegative && validEntered && delta !== 0 && (
                      <span className="ml-1 text-[11px]">({delta > 0 ? `+${delta}` : delta})</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3">
                <div>
                  <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Reason')}</label>
                  <select
                    value={stockForm.reason}
                    onChange={(e) => setStockForm({ ...stockForm, reason: e.target.value })}
                    className="w-full px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  >
                    {reasons.map((r) => (
                      <option key={r} value={r}>{t(r)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Notes (optional)')}</label>
                  <input
                    value={stockForm.notes}
                    onChange={(e) => setStockForm({ ...stockForm, notes: e.target.value })}
                    placeholder={t('e.g. Morning bake handover or damaged loaves')}
                    className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  />
                </div>
              </div>

              {(stockErr || wouldGoNegative) && (
                <div className="p-2.5 bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] rounded-lg text-xs text-[#B91C1C] dark:text-[#FCA5A5]">
                  {stockErr || `Cannot deduct more than available store stock (${currentWhQty} ${stockModalProduct.unit}).`}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={stockSaving}
                  onClick={() => setStockModalProduct(null)}
                  className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                >
                  {t('Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={stockSaving || wouldGoNegative}
                  className={`px-4 py-2 text-xs font-medium text-white rounded-lg disabled:opacity-50 ${
                    stockForm.mode === 'deduct'
                      ? 'bg-[#B91C1C] hover:bg-[#991B1B]'
                      : stockForm.mode === 'add'
                        ? 'bg-[#15803D] hover:bg-[#166534]'
                        : 'bg-[#4A2C1D] dark:bg-[#B47B2B]'
                  }`}
                >
                  {stockSaving
                    ? t('Saving...')
                    : stockForm.mode === 'add'
                      ? t('Add Stock')
                      : stockForm.mode === 'deduct'
                        ? t('Deduct Stock')
                        : t('Update Quantity')}
                </button>
              </div>
            </form>
          </div>
        );
      })()}
    </div>
  );
}
