import React, { useEffect, useState } from 'react';
import { Plus, Upload, Trash2, Printer, ScanBarcode, Pencil, Search, Image as ImageIcon, X } from 'lucide-react';
import { apiFetch } from '../api.ts';
import { getAmharicName, usePreferences } from '../i18n.tsx';
import { formatETB, hasModuleAccess, type AuthUser } from '../types.ts';
import { BarcodeSvg } from './BarcodeSvg.tsx';

export function CatalogAndBarcodesView({ mode, user }: { mode: 'products' | 'categories' | 'product_images' | 'barcodes'; user: AuthUser }) {
  const { lang, t } = usePreferences();
  const [products, setProducts] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [barcodes, setBarcodes] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [showArchived, setShowArchived] = useState(false);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const [showProdModal, setShowProdModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState<any>(null);
  const [confirmRemoveProduct, setConfirmRemoveProduct] = useState<any>(null);
  const [showCatModal, setShowCatModal] = useState(false);
  const [confirmRemoveCategory, setConfirmRemoveCategory] = useState<any>(null);
  const [catForm, setCatForm] = useState({ name: '', type: 'Finished Good', description: '' });
  const [prodForm, setProdForm] = useState({
    code: '', barcode: '', barcodeFormat: 'EAN13', name: '', categoryId: '1', productType: 'Finished Good',
    unit: 'pcs', costPrice: '0', sellingPrice: '0', taxRate: '15', reorderLevel: '15', isWeightBased: false, isActive: true,
    imageUrl: '', clearImage: false,
  });
  const [barForm, setBarForm] = useState({ productId: '1', format: 'CODE128', batchNumber: 'BATCH-2026', expiryDate: '2026-12-20' });

  const load = async () => {
    const [p, c] = await Promise.all([apiFetch('/api/products'), apiFetch('/api/categories')]);
    setProducts(p);
    setCategories(c);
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

  const openCreateProduct = () => {
    setEditingProduct(null);
    setProdForm({
      code: '', barcode: '', barcodeFormat: 'EAN13', name: '', categoryId: String(categories[0]?.id || 1),
      productType: 'Finished Good', unit: 'pcs', costPrice: '0', sellingPrice: '0', taxRate: '15', reorderLevel: '15',
      isWeightBased: false, isActive: true, imageUrl: '', clearImage: false,
    });
    setShowProdModal(true);
  };

  const openEditProduct = (p: any) => {
    setEditingProduct(p);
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
      reorderLevel: String(p.reorder_level),
      isWeightBased: Boolean(p.is_weight_based),
      isActive: Boolean(p.is_active),
      imageUrl: p.image_url || '',
      clearImage: false,
    });
    setShowProdModal(true);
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
        await apiFetch(`/api/products/${editingProduct.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: prodForm.name,
            barcode: prodForm.barcode,
            categoryId: Number(prodForm.categoryId),
            unit: prodForm.unit,
            costPrice: Number(prodForm.costPrice),
            sellingPrice: Number(prodForm.sellingPrice),
            taxRate: Number(prodForm.taxRate),
            reorderLevel: Number(prodForm.reorderLevel),
            isWeightBased: prodForm.isWeightBased ? 1 : 0,
            isActive: prodForm.isActive ? 1 : 0,
            imageUrl: isNewImage ? prodForm.imageUrl : undefined,
            clearImage: prodForm.clearImage,
          }),
        });
        setOkMsg(`Updated ${prodForm.name}.`);
      } else {
        await apiFetch('/api/products', {
          method: 'POST',
          body: JSON.stringify({
            ...prodForm,
            categoryId: Number(prodForm.categoryId),
            costPrice: Number(prodForm.costPrice),
            sellingPrice: Number(prodForm.sellingPrice),
            taxRate: Number(prodForm.taxRate),
            reorderLevel: Number(prodForm.reorderLevel),
            imageUrl: prodForm.imageUrl || undefined,
          }),
        });
        setOkMsg(`Created ${prodForm.name}.`);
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
              <input required placeholder="Category Name" value={catForm.name} onChange={(e) => setCatForm({ ...catForm, name: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              <select value={catForm.type} onChange={(e) => setCatForm({ ...catForm, type: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                <option value="Finished Good">Finished Good</option>
                <option value="Raw Material">Raw Material</option>
                <option value="Packaging">Packaging</option>
                <option value="Consumables">Consumables</option>
              </select>
              <textarea placeholder="Description" value={catForm.description} onChange={(e) => setCatForm({ ...catForm, description: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" rows={2} />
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

  const filteredProducts = products.filter((p) => {
    const matchActive = showArchived ? true : Boolean(p.is_active);
    const matchType = typeFilter === 'all' || p.product_type === typeFilter;
    const q = search.trim().toLowerCase();
    const amName = (getAmharicName(p.name) || '').toLowerCase();
    const matchQ = !q || p.name.toLowerCase().includes(q) || amName.includes(q) || p.code.toLowerCase().includes(q) || String(p.barcode).toLowerCase().includes(q);
    return matchActive && matchType && matchQ;
  });

  // Products Master Catalog
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
        <div>
          <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Master Product & Material Catalog')}</h2>
          <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">{t('Create, edit, and remove finished pastries, breads, cakes, raw materials, packaging, and pricing')}</p>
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
            <option value="all">{t('All Types')}</option>
            <option value="Finished Good">Finished Good</option>
            <option value="Raw Material">Raw Material</option>
            <option value="Packaging">Packaging</option>
            <option value="Consumables">Consumables</option>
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
              <th className="text-left px-4 py-3 font-semibold">{t('Barcode')}</th>
              <th className="text-right px-4 py-3 font-semibold">{t('Cost')}</th>
              <th className="text-right px-4 py-3 font-semibold">{t('Selling Price')}</th>
              <th className="text-right px-4 py-3 font-semibold">{t('VAT')}</th>
              <th className="text-right px-4 py-3 font-semibold">{t('Total Stock')}</th>
              <th className="text-right px-4 py-3 font-semibold">{t('Action')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
            {filteredProducts.map((p) => (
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
                <td className="px-4 py-2.5 font-mono-num">{p.barcode}</td>
                <td className="px-4 py-2.5 text-right font-mono-num">{formatETB(p.cost_price)}</td>
                <td className="px-4 py-2.5 text-right font-mono-num font-semibold">{p.selling_price > 0 ? formatETB(p.selling_price) : '—'}</td>
                <td className="px-4 py-2.5 text-right font-mono-num">{p.tax_rate}%</td>
                <td className={`px-4 py-2.5 text-right font-mono-num font-semibold ${p.total_stock <= p.reorder_level ? 'text-[#B45309] dark:text-[#FBBF24]' : 'text-[#15803D] dark:text-[#4ADE80]'}`}>
                  {p.total_stock} {p.unit}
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
            ))}
          </tbody>
        </table>
      </div>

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
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveProduct} className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-lg space-y-3 max-h-[90vh] overflow-y-auto">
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
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">SKU Code</label>
                <input required disabled={Boolean(editingProduct)} placeholder="SKU Code (e.g. FP-ECL-09)" value={prodForm.code} onChange={(e) => setProdForm({ ...prodForm, code: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg disabled:bg-[#F4EFE8] dark:disabled:bg-[#241C17]" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Barcode')}</label>
                <input placeholder="Barcode (auto if blank)" value={prodForm.barcode} onChange={(e) => setProdForm({ ...prodForm, barcode: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Product Name')}</label>
              <input required placeholder="Product Name" value={prodForm.name} onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Category')}</label>
                <select value={prodForm.categoryId} onChange={(e) => setProdForm({ ...prodForm, categoryId: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                  {categories.map((c) => <option key={c.id} value={c.id}>{t(c.name)}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">Product Type</label>
                <select disabled={Boolean(editingProduct)} value={prodForm.productType} onChange={(e) => setProdForm({ ...prodForm, productType: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg disabled:bg-[#F4EFE8] dark:disabled:bg-[#241C17]">
                  <option value="Finished Good">Finished Good</option>
                  <option value="Raw Material">Raw Material</option>
                  <option value="Packaging">Packaging</option>
                  <option value="Consumables">Consumables</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-5 gap-2">
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">Unit</label>
                <input placeholder="Unit" value={prodForm.unit} onChange={(e) => setProdForm({ ...prodForm, unit: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">Cost ETB</label>
                <input type="number" step="0.01" value={prodForm.costPrice} onChange={(e) => setProdForm({ ...prodForm, costPrice: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">Sell ETB</label>
                <input type="number" step="0.01" value={prodForm.sellingPrice} onChange={(e) => setProdForm({ ...prodForm, sellingPrice: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">VAT %</label>
                <input type="number" step="0.1" value={prodForm.taxRate} onChange={(e) => setProdForm({ ...prodForm, taxRate: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">Reorder</label>
                <input type="number" step="0.1" value={prodForm.reorderLevel} onChange={(e) => setProdForm({ ...prodForm, reorderLevel: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
              </div>
            </div>
            <div className="flex items-center gap-5 text-xs pt-1">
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
    </div>
  );
}
