import React, { useEffect, useState } from 'react';
import { Plus, Check, ArrowRightLeft, PackageCheck, Trash2, FileText, Download, ClipboardCheck, Printer } from 'lucide-react';
import { apiFetch } from '../api.ts';
import { usePreferences } from '../i18n.tsx';
import { formatETB, hasModuleAccess, type AuthUser, type PageId } from '../types.ts';
import { downloadOrderPdf, extractShopInfo, type OrderPdfDocument } from '../utils/orderPdf.ts';
import type { PrintableReportConfig } from '../utils/reportPdf.ts';
import { downloadMaterialsCountSheetPdf } from '../utils/inventoryCountSheetPdf.ts';
import { OrderDocumentModal } from './OrderDocumentModal.tsx';
import { ReportPrintModal } from './ReportPrintModal.tsx';
import { InventoryCountsPanel } from './InventoryCountsPanel.tsx';

type Mode =
  | 'inventory'
  | 'warehouses'
  | 'stock_receiving'
  | 'stock_issuing'
  | 'stock_transfers'
  | 'stock_adjustments'
  | 'purchasing'
  | 'suppliers';

export function InventoryAndPurchasingView({
  mode,
  user,
  onNavigate,
  embedded = false,
}: {
  mode: Mode;
  user: AuthUser;
  onNavigate?: (page: PageId) => void;
  embedded?: boolean;
}) {
  const { t } = usePreferences();
  const [inventory, setInventory] = useState<any[]>([]);
  const [movements, setMovements] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [transfers, setTransfers] = useState<any[]>([]);
  const [adjustments, setAdjustments] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [pos, setPos] = useState<any[]>([]);
  const [grns, setGrns] = useState<any[]>([]);
  const [issueOrders, setIssueOrders] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const [pdfModalDoc, setPdfModalDoc] = useState<OrderPdfDocument | null>(null);
  const [printReport, setPrintReport] = useState<PrintableReportConfig | null>(null);

  // Form states
  const [whFilter, setWhFilter] = useState('all');
  const [invItemFilter, setInvItemFilter] = useState('all');
  const [invTypeFilter, setInvTypeFilter] = useState<'all' | 'Raw Material' | 'Packaging' | 'Consumables'>('all');
  const [inventoryTab, setInventoryTab] = useState<'batches' | 'counts'>('batches');
  const [showWhModal, setShowWhModal] = useState(false);
  const [whForm, setWhForm] = useState({ branchId: '1', code: '', name: '', type: 'Retail & Finished' });
  const [trForm, setTrForm] = useState({ fromWarehouseId: '1', toWarehouseId: '3', productId: '1', batchNumber: 'ITM-001-01', qty: '5', notes: '' });
  const [adjForm, setAdjForm] = useState({ warehouseId: '1', productId: '1', batchNumber: 'ITM-001-01', reason: 'Spoilage / Stale', qtyChange: '-2', notes: '' });

  // Purchase Order Form
  const [poForm, setPoForm] = useState({
    supplierId: '1',
    branchId: '1',
    warehouseId: '2',
    expectedDate: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
    notes: '',
  });
  const [poItems, setPoItems] = useState<{ productId: string; qtyOrdered: string; unitCost: string; taxRate: string }[]>([
    { productId: '1', qtyOrdered: '100', unitCost: '82', taxRate: '15' },
  ]);

  // Receiving Order (GRN from PO + Direct Receiving Order)
  const [grnModalPo, setGrnModalPo] = useState<any | null>(null);
  const [grnForm, setGrnForm] = useState({
    batchPrefix: 'GRN26',
    expiryDate: new Date(Date.now() + 180 * 86400000).toISOString().slice(0, 10),
    notes: '',
    generateBarcodes: true,
  });
  const [showDirectGrn, setShowDirectGrn] = useState(false);
  const [directGrnForm, setDirectGrnForm] = useState({
    supplierId: '1',
    branchId: '1',
    warehouseId: '2',
    receivedDate: new Date().toISOString().slice(0, 10),
    batchPrefix: 'GRN26',
    expiryDate: new Date(Date.now() + 180 * 86400000).toISOString().slice(0, 10),
    notes: '',
    generateBarcodes: true,
  });
  const [directGrnItems, setDirectGrnItems] = useState<{ productId: string; qtyReceived: string; unitCost: string; taxRate: string }[]>([
    { productId: '1', qtyReceived: '50', unitCost: '82', taxRate: '15' },
  ]);

  // Stock Issuing Order (SIV) Form
  const [issForm, setIssForm] = useState({
    branchId: '1',
    warehouseId: '2',
    departmentName: 'Artisan Bread Production',
    recipientName: 'Samuel Girma (Head Baker)',
    issueDate: new Date().toISOString().slice(0, 10),
    notes: '',
  });
  const [issItems, setIssItems] = useState<{ productId: string; batchNumber: string; qty: string }[]>([
    { productId: '1', batchNumber: '', qty: '10' },
  ]);

  const [supForm, setSupForm] = useState({ name: '', contactPerson: '', phone: '', email: '', paymentTerms: 'Net 30' });
  const [showSupModal, setShowSupModal] = useState(false);

  const load = async () => {
    const [whs, prods, brs, cfg] = await Promise.all([
      apiFetch('/api/warehouses'),
      apiFetch('/api/products'),
      apiFetch('/api/branches'),
      apiFetch('/api/settings').catch(() => ({})),
    ]);
    setWarehouses(whs);
    setProducts(prods);
    setBranches(brs);
    setSettings(cfg || {});

    const firstProd = (prods as any[]).find((p) => p.product_type === 'Raw Material') || (prods as any[])[0];
    if (firstProd) {
      const fId = String(firstProd.id);
      const validSet = new Set((prods as any[]).map((p) => String(p.id)));
      setTrForm((prev) => (validSet.has(prev.productId) ? prev : { ...prev, productId: fId }));
      setAdjForm((prev) => (validSet.has(prev.productId) ? prev : { ...prev, productId: fId }));
      setPoItems((prev) => prev.map((it) => (validSet.has(it.productId) ? it : { ...it, productId: fId, unitCost: String(firstProd.cost_price || 0) })));
      setDirectGrnItems((prev) => prev.map((it) => (validSet.has(it.productId) ? it : { ...it, productId: fId, unitCost: String(firstProd.cost_price || 0) })));
      setIssItems((prev) => prev.map((it) => (validSet.has(it.productId) ? it : { ...it, productId: fId })));
    }

    if (mode === 'inventory') {
      const [inv, mov] = await Promise.all([
        apiFetch(`/api/inventory?warehouseId=${whFilter}&materialsOnly=1`),
        apiFetch('/api/inventory/movements'),
      ]);
      setInventory(Array.isArray(inv) ? inv : []);
      setMovements(Array.isArray(mov) ? mov : []);
    } else if (mode === 'stock_transfers') {
      setTransfers(await apiFetch('/api/transfers'));
    } else if (mode === 'stock_adjustments') {
      setAdjustments(await apiFetch('/api/adjustments'));
    } else if (mode === 'purchasing' || mode === 'stock_receiving') {
      const [pList, gList, sList] = await Promise.all([apiFetch('/api/purchase-orders'), apiFetch('/api/grns'), apiFetch('/api/suppliers')]);
      setPos(pList);
      setGrns(gList);
      setSuppliers(sList);
    } else if (mode === 'stock_issuing') {
      const [issList, invList] = await Promise.all([
        apiFetch('/api/issue-orders'),
        apiFetch('/api/inventory?warehouseId=all').catch(() => []),
      ]);
      setIssueOrders(issList);
      setInventory(invList);
    } else if (mode === 'suppliers') {
      const [sList, invList] = await Promise.all([apiFetch('/api/suppliers'), apiFetch('/api/supplier-invoices')]);
      setSuppliers(sList);
      setInvoices(invList);
    }
  };

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [mode, whFilter]);

  const shopInfo = extractShopInfo(settings);

  const poToPdfDoc = (po: any): OrderPdfDocument => ({
    kind: 'purchase_order',
    docTitle: 'Purchase Order',
    docNumber: po.po_number,
    date: po.order_date,
    status: po.status,
    branchName: po.branch_name || 'Gonder sefer',
    warehouseName: po.warehouse_name || 'Central Store',
    partyLabel: 'Supplier',
    partyValue: po.supplier_name,
    partySub: [po.supplier_tin ? `TIN: ${po.supplier_tin}` : '', po.supplier_phone || ''].filter(Boolean).join(' · ') || undefined,
    referenceLabel: 'Expected Delivery',
    referenceValue: po.expected_date || '-',
    preparedBy: po.created_by_name || user.full_name,
    approvedBy: po.approved_by_name || undefined,
    notes: po.notes || undefined,
    subtotal: Number(po.subtotal || 0),
    taxAmount: Number(po.tax_amount || 0),
    totalAmount: Number(po.total_amount || 0),
    items: (po.items || []).map((it: any) => {
      const qty = Number(it.qty_ordered || 0);
      const cost = Number(it.unit_cost || 0);
      const tax = (qty * cost * Number(it.tax_rate ?? 15)) / 100;
      return {
        code: it.product_code || '-',
        name: it.product_name || 'Item',
        unit: it.unit || 'pcs',
        qty,
        unitCost: cost,
        taxRate: Number(it.tax_rate ?? 15),
        lineTotal: Number((qty * cost + tax).toFixed(2)),
      };
    }),
  });

  const grnToPdfDoc = (g: any): OrderPdfDocument => {
    const items = (g.items || []).map((it: any) => {
      const qty = Number(it.qty_received || it.qty_ordered || 0);
      const cost = Number(it.unit_cost || 0);
      const tax = (qty * cost * Number(it.tax_rate ?? 15)) / 100;
      return {
        code: it.product_code || '-',
        name: it.product_name || 'Item',
        unit: it.unit || 'pcs',
        batch: it.batch_number || '-',
        qty,
        unitCost: cost,
        taxRate: Number(it.tax_rate ?? 15),
        lineTotal: Number((qty * cost + tax).toFixed(2)),
      };
    });
    const total = Number(g.total_value ?? g.total_amount ?? 0);
    const sub = Number(g.subtotal ?? items.reduce((s: number, it: any) => s + it.qty * it.unitCost, 0));
    const vat = Number(g.tax_amount ?? Math.max(0, total - sub));
    return {
      kind: 'receiving_order',
      docTitle: 'Receiving Order (GRN)',
      docNumber: g.grn_number,
      date: g.received_date,
      status: 'Received',
      branchName: g.branch_name || 'Gonder sefer',
      warehouseName: g.warehouse_name || 'Central Store',
      partyLabel: 'Supplier',
      partyValue: g.supplier_name,
      partySub: [g.supplier_tin ? `TIN: ${g.supplier_tin}` : '', g.supplier_phone || ''].filter(Boolean).join(' · ') || undefined,
      referenceLabel: 'PO Reference',
      referenceValue: g.po_number || '-',
      preparedBy: g.received_by_name || user.full_name,
      approvedBy: g.approved_by_name || undefined,
      notes: g.notes || undefined,
      subtotal: sub,
      taxAmount: vat,
      totalAmount: total,
      items,
    };
  };

  const issueToPdfDoc = (iss: any): OrderPdfDocument => ({
    kind: 'issuing_order',
    docTitle: 'Stock Issuing Order (SIV)',
    docNumber: iss.issue_number,
    date: iss.issue_date,
    status: iss.status,
    branchName: iss.branch_name || 'Gonder sefer',
    warehouseName: iss.warehouse_name || 'Central Store',
    partyLabel: 'Department',
    partyValue: iss.department_name,
    partySub: `Recipient: ${iss.recipient_name}`,
    referenceLabel: 'Issued At',
    referenceValue: iss.issued_at || 'Awaiting Approval',
    preparedBy: iss.requested_by_name || user.full_name,
    approvedBy: iss.approved_by_name || undefined,
    notes: iss.notes || undefined,
    subtotal: Number(iss.total_cost || 0),
    taxAmount: 0,
    totalAmount: Number(iss.total_cost || 0),
    items: (iss.items || []).map((it: any) => ({
      code: it.product_code || '-',
      name: it.product_name || 'Item',
      unit: it.unit || 'pcs',
      batch: it.batch_number || 'AUTO-FIFO',
      qty: Number(it.qty || 0),
      unitCost: Number(it.unit_cost || 0),
      lineTotal: Number(it.line_total || 0),
    })),
  });

  const createWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    try {
      await apiFetch('/api/warehouses', {
        method: 'POST',
        body: JSON.stringify({
          branchId: Number(whForm.branchId),
          code: whForm.code,
          name: whForm.name,
          type: whForm.type,
        }),
      });
      setShowWhModal(false);
      setWhForm({ branchId: branches[0]?.id ? String(branches[0].id) : '1', code: '', name: '', type: 'Retail & Finished' });
      setOkMsg('Warehouse created and ready for inventory control.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const submitTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    try {
      await apiFetch('/api/transfers', { method: 'POST', body: JSON.stringify({ ...trForm, qty: Number(trForm.qty) }) });
      setOkMsg('Stock transfer dispatched.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const receiveTransfer = async (id: number) => {
    try {
      await apiFetch(`/api/transfers/${id}/receive`, { method: 'POST' });
      setOkMsg('Transfer received into destination warehouse.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const submitAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    try {
      await apiFetch('/api/adjustments', { method: 'POST', body: JSON.stringify({ ...adjForm, qtyChange: Number(adjForm.qtyChange) }) });
      setOkMsg('Adjustment submitted for approval.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const approveAdjustment = async (id: number) => {
    try {
      await apiFetch(`/api/adjustments/${id}/approve`, { method: 'POST' });
      setOkMsg('Adjustment approved & posted to inventory/GL.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const addPoLine = () => {
    const defaultProd = products.find((p) => p.product_type === 'Raw Material') || products[0];
    setPoItems([...poItems, {
      productId: defaultProd ? String(defaultProd.id) : '9',
      qtyOrdered: '10',
      unitCost: defaultProd ? String(defaultProd.cost_price || 50) : '50',
      taxRate: '15',
    }]);
  };

  const updatePoLine = (idx: number, patch: Partial<{ productId: string; qtyOrdered: string; unitCost: string; taxRate: string }>) => {
    setPoItems(poItems.map((line, i) => (i === idx ? { ...line, ...patch } : line)));
  };

  const removePoLine = (idx: number) => {
    if (poItems.length <= 1) return;
    setPoItems(poItems.filter((_, i) => i !== idx));
  };

  const createPO = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    try {
      await apiFetch('/api/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: Number(poForm.supplierId),
          branchId: Number(poForm.branchId),
          warehouseId: Number(poForm.warehouseId),
          expectedDate: poForm.expectedDate,
          notes: poForm.notes,
          items: poItems.map((it) => ({
            productId: Number(it.productId),
            qtyOrdered: Number(it.qtyOrdered),
            unitCost: Number(it.unitCost),
            taxRate: Number(it.taxRate ?? 15),
          })),
        }),
      });
      setPoForm({ ...poForm, notes: '' });
      setOkMsg('Purchase Order submitted for approval.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const approvePO = async (id: number) => {
    try {
      await apiFetch(`/api/purchase-orders/${id}/approve`, { method: 'POST' });
      setOkMsg('Purchase Order approved.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const openReceiveGRN = (po: any) => {
    setGrnModalPo(po);
    setGrnForm({
      batchPrefix: 'GRN26',
      expiryDate: new Date(Date.now() + 180 * 86400000).toISOString().slice(0, 10),
      notes: '',
      generateBarcodes: true,
    });
  };

  const submitReceiveGRN = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grnModalPo) return;
    setError(''); setOkMsg('');
    try {
      const res = await apiFetch(`/api/purchase-orders/${grnModalPo.id}/receive`, {
        method: 'POST',
        body: JSON.stringify({
          batchPrefix: grnForm.batchPrefix,
          expiryDate: grnForm.expiryDate || null,
          notes: grnForm.notes,
          generateBarcodes: grnForm.generateBarcodes,
        }),
      });
      setGrnModalPo(null);
      setOkMsg(`Receiving Order ${res.grnNumber} posted to Inventory, Barcodes & Accounts Payable.`);
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const submitDirectGRN = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    try {
      const res = await apiFetch('/api/grns/direct', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: Number(directGrnForm.supplierId),
          branchId: Number(directGrnForm.branchId),
          warehouseId: Number(directGrnForm.warehouseId),
          receivedDate: directGrnForm.receivedDate,
          batchPrefix: directGrnForm.batchPrefix,
          expiryDate: directGrnForm.expiryDate || null,
          notes: directGrnForm.notes,
          generateBarcodes: directGrnForm.generateBarcodes,
          items: directGrnItems.map((it) => ({
            productId: Number(it.productId),
            qtyReceived: Number(it.qtyReceived),
            unitCost: Number(it.unitCost),
            taxRate: Number(it.taxRate ?? 15),
          })),
        }),
      });
      setShowDirectGrn(false);
      setDirectGrnForm({ ...directGrnForm, notes: '' });
      setOkMsg(`Receiving Order ${res.grnNumber} created and posted to Inventory & Accounts Payable.`);
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const addIssueLine = () => {
    const defaultProd = products.find((p) => p.product_type === 'Raw Material') || products[0];
    setIssItems([...issItems, { productId: defaultProd ? String(defaultProd.id) : '9', batchNumber: '', qty: '5' }]);
  };

  const createIssueOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    try {
      const res = await apiFetch('/api/issue-orders', {
        method: 'POST',
        body: JSON.stringify({
          branchId: Number(issForm.branchId),
          warehouseId: Number(issForm.warehouseId),
          departmentName: issForm.departmentName,
          recipientName: issForm.recipientName,
          issueDate: issForm.issueDate,
          notes: issForm.notes,
          items: issItems.map((it) => ({
            productId: Number(it.productId),
            batchNumber: it.batchNumber || undefined,
            qty: Number(it.qty),
          })),
        }),
      });
      setIssForm({ ...issForm, notes: '' });
      setOkMsg(`Issuing Order ${res.issue_number} submitted for approval.`);
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const approveIssueOrder = async (id: number) => {
    setError(''); setOkMsg('');
    try {
      await apiFetch(`/api/issue-orders/${id}/approve`, { method: 'POST' });
      setOkMsg('Issuing Order approved and stock deducted from warehouse.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const paySupplierInvoice = async (invoiceId: number, balance: number) => {
    try {
      await apiFetch('/api/supplier-payments', { method: 'POST', body: JSON.stringify({ invoiceId, amount: balance, paymentAccountCode: '1010' }) });
      setOkMsg('Supplier invoice settled and posted to Accounting.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const createSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    try {
      await apiFetch('/api/suppliers', { method: 'POST', body: JSON.stringify(supForm) });
      setShowSupModal(false);
      setSupForm({ name: '', contactPerson: '', phone: '', email: '', paymentTerms: 'Net 30' });
      setOkMsg('Supplier added.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const poPreviewTotals = poItems.reduce(
    (acc, it) => {
      const sub = Number(it.qtyOrdered || 0) * Number(it.unitCost || 0);
      const vat = (sub * Number(it.taxRate || 0)) / 100;
      return { sub: acc.sub + sub, vat: acc.vat + vat, total: acc.total + sub + vat };
    },
    { sub: 0, vat: 0, total: 0 }
  );

  const directGrnTotals = directGrnItems.reduce(
    (acc, it) => {
      const sub = Number(it.qtyReceived || 0) * Number(it.unitCost || 0);
      const vat = (sub * Number(it.taxRate || 0)) / 100;
      return { sub: acc.sub + sub, vat: acc.vat + vat, total: acc.total + sub + vat };
    },
    { sub: 0, vat: 0, total: 0 }
  );

  const getAvailableStockForWh = (whIdStr: string, prodIdStr: string) => {
    const whId = Number(whIdStr);
    const prodId = Number(prodIdStr);
    return inventory
      .filter((r) => r.warehouse_id === whId && r.product_id === prodId)
      .reduce((s, r) => s + Number(r.qty_on_hand || 0), 0);
  };

  const allOrderHubTabs: { id: Mode; label: string }[] = [
    { id: 'purchasing', label: 'Purchase Orders (PO)' },
    { id: 'stock_receiving', label: 'Receiving Orders (GRN)' },
    { id: 'stock_issuing', label: 'Issuing Orders (SIV)' },
    { id: 'inventory', label: 'Inventory Stock' },
  ];
  const orderHubTabs = allOrderHubTabs.filter((tab) => hasModuleAccess(user, tab.id, 'view'));

  const showOrderHub = !embedded && ['inventory', 'purchasing', 'stock_receiving', 'stock_issuing'].includes(mode) && onNavigate && orderHubTabs.length > 1;

  // Materials-only list (Raw Material, Packaging, Consumables) sorted alphabetically A→Z
  const materialProducts = [...products]
    .filter((p) => p.product_type === 'Raw Material' || p.product_type === 'Packaging' || p.product_type === 'Consumables')
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  const sortedProductsAlpha = [...products].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  const dropdownMaterials = materialProducts.length > 0 ? materialProducts : sortedProductsAlpha;
  const visibleInventory = inventory.filter((i) => {
    if (i.product_type === 'Finished Good') return false;
    if (invTypeFilter !== 'all' && i.product_type !== invTypeFilter) return false;
    if (invItemFilter !== 'all' && String(i.product_id) !== invItemFilter) return false;
    return true;
  });

  const invTotalValue = inventory.reduce((s, r) => s + Number(r.total_value || (Number(r.qty_on_hand || 0) * Number(r.cost_price || 0))), 0);
  const lowStockCount = inventory.filter((r) => Number(r.reorder_level || 0) > 0 && Number(r.qty_on_hand || 0) <= Number(r.reorder_level || 0)).length;
  const openPoCount = pos.filter((p) => p.status !== 'Received' && p.status !== 'Cancelled').length;
  return (
    <>
      <div className={`space-y-4 ${pdfModalDoc ? 'no-print' : ''}`}>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Inventory Records')}</div>
            <div className="font-mono-num text-lg font-bold text-[#1F1713] dark:text-[#F5EFE6] mt-0.5">{inventory.length}</div>
          </div>
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Inventory Valuation')}</div>
            <div className="font-mono-num text-base font-bold text-[#4A2C1D] dark:text-[#E5B966] mt-0.5">{formatETB(invTotalValue)}</div>
          </div>
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Low Stock Alerts')}</div>
            <div className={`font-mono-num text-lg font-bold mt-0.5 ${lowStockCount > 0 ? 'text-[#B91C1C] dark:text-[#FCA5A5]' : 'text-[#15803D] dark:text-[#4ADE80]'}`}>{lowStockCount}</div>
          </div>
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Open Purchase Orders')}</div>
            <div className="font-mono-num text-lg font-bold text-[#B47B2B] dark:text-[#E5B966] mt-0.5">{openPoCount}</div>
          </div>
        </div>
        {showOrderHub && (
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {orderHubTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onNavigate(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    mode === tab.id
                      ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                      : 'bg-[#FAF8F5] dark:bg-[#241C17] text-[#1F1713] dark:text-[#F5EFE6] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B]'
                  }`}
                >
                  {t(tab.label)}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
              PDF sign-off sheets include Shop TIN, Tel, Email &amp; 3-role approval footer
            </span>
          </div>
        )}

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

        {mode === 'warehouses' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
              <div>
                <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Warehouses & Storage Locations')}</h2>
                <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">Raw ingredient stores, cold chains, and finished pastry stockrooms across branches</p>
              </div>
              {hasModuleAccess(user, 'warehouses', 'create') && (
                <button
                  onClick={() => setShowWhModal(true)}
                  className="px-3.5 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" /> {t('Add Warehouse')}
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {warehouses.map((w) => (
                <div key={w.id} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5">
                  <div className="text-xs text-[#B47B2B] dark:text-[#E5B966] font-medium">{w.code} · {w.type} · {w.branch_name}</div>
                  <div className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6] mt-1">{w.name}</div>
                  <div className="mt-4 pt-3 border-t border-[#F1ECE4] dark:border-[#2A201A] flex justify-between text-xs">
                    <span className="text-[#6B5E53] dark:text-[#B5A89B]">Active SKUs: <strong className="font-mono-num text-[#1F1713] dark:text-[#F5EFE6]">{w.sku_count}</strong></span>
                    <span className="text-[#6B5E53] dark:text-[#B5A89B]">Stock Value: <strong className="font-mono-num text-[#4A2C1D] dark:text-[#E5B966]">{formatETB(w.total_valuation)}</strong></span>
                  </div>
                </div>
              ))}
            </div>
            {showWhModal && (
              <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
                <form onSubmit={createWarehouse} className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-md space-y-3">
                  <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Add Warehouse')}</h3>
                  <div>
                    <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Branch')}</label>
                    <select value={whForm.branchId} onChange={(e) => setWhForm({ ...whForm, branchId: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                      {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Warehouse Code')}</label>
                      <input required placeholder="e.g. WH-GD-COLD" value={whForm.code} onChange={(e) => setWhForm({ ...whForm, code: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Storage Type')}</label>
                      <select value={whForm.type} onChange={(e) => setWhForm({ ...whForm, type: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                        <option>Retail &amp; Finished</option>
                        <option>Raw Materials</option>
                        <option>Cold Chain</option>
                        <option>Dry Storage</option>
                        <option>General</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Warehouse Name')}</label>
                    <input required placeholder="e.g. Main Finished Goods Store" value={whForm.name} onChange={(e) => setWhForm({ ...whForm, name: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" />
                  </div>
                  <div className="flex justify-end gap-2 pt-2">
                    <button type="button" onClick={() => setShowWhModal(false)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">{t('Cancel')}</button>
                    <button type="submit" className="px-4 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg">{t('Save Warehouse')}</button>
                  </div>
                </form>
              </div>
            )}
          </div>
        )}

        {mode === 'inventory' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-2">
              <div className="inline-flex rounded-lg bg-[#FAF8F5] dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] p-1">
                <button
                  type="button"
                  onClick={() => setInventoryTab('batches')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    inventoryTab === 'batches'
                      ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                      : 'text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6]'
                  }`}
                >
                  {t('Stock Batches & Ledger')}
                </button>
                <button
                  type="button"
                  onClick={() => setInventoryTab('counts')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    inventoryTab === 'counts'
                      ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                      : 'text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6]'
                  }`}
                >
                  {t('Daily / Weekly / Monthly Counts')}
                </button>
              </div>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const [prods, inv] = await Promise.all([
                      apiFetch<any[]>('/api/products'),
                      apiFetch<any[]>('/api/inventory'),
                    ]);
                    const stockMap = new Map<number, number>();
                    for (const row of Array.isArray(inv) ? inv : []) {
                      const pid = Number(row.product_id);
                      stockMap.set(pid, (stockMap.get(pid) || 0) + Number(row.qty_on_hand || 0));
                    }
                    const rows = (Array.isArray(prods) ? prods : [])
                      .filter((p) => p.is_active && p.product_type !== 'Finished Good')
                      .map((p) => ({
                        code: String(p.code || ''),
                        name: String(p.name || ''),
                        productType: String(p.product_type || 'Other Materials'),
                        unit: String(p.unit || 'pcs'),
                        categoryName: String(p.category_name || ''),
                        systemQty: Number(stockMap.get(Number(p.id)) || 0),
                        countedQty: null,
                      }));
                    downloadMaterialsCountSheetPdf(rows, extractShopInfo(settings || {}), {
                      countType: 'Daily',
                      countDate: new Date().toISOString().slice(0, 10),
                      warehouseName: 'All Warehouses',
                      blindCount: false,
                      includeWriteInRows: true,
                      preparedBy: user.full_name,
                    });
                  } catch (err: any) {
                    setError(err.message || 'Failed to print count sheet.');
                  }
                }}
                className="px-3 py-1.5 text-xs font-medium bg-[#4A2C1D] hover:bg-[#3A2216] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg inline-flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" /> {t('Print Count Sheet (PDF)')}
              </button>
            </div>
            {inventoryTab === 'counts' ? (
              <InventoryCountsPanel
                user={user}
                warehouses={warehouses}
                settings={settings}
                materialsOnly={true}
                onStockChanged={load}
              />
            ) : (
            <>
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
              <div>
                <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Raw Material, Packaging & Consumables Inventory')}</h2>
                <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">{t('Finished goods are managed separately under Products. Items below are listed alphabetically.')}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select value={invTypeFilter} onChange={(e) => { setInvTypeFilter(e.target.value as any); setInvItemFilter('all'); }} className="px-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                  <option value="all">{t('All Materials (Raw, Packaging, Consumables)')}</option>
                  <option value="Consumables">{t('Consumables')}</option>
                  <option value="Packaging">{t('Packaging')}</option>
                  <option value="Raw Material">{t('Raw Material')}</option>
                </select>
                <select value={invItemFilter} onChange={(e) => setInvItemFilter(e.target.value)} className="px-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6] max-w-[230px]">
                  <option value="all">{t('All Items (A–Z)')}</option>
                  {dropdownMaterials
                    .filter((p) => invTypeFilter === 'all' || p.product_type === invTypeFilter)
                    .map((p) => (
                      <option key={p.id} value={String(p.id)}>{t(p.name)} ({p.product_type})</option>
                    ))}
                </select>
                <select value={whFilter} onChange={(e) => setWhFilter(e.target.value)} className="px-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                  <option value="all">{t('All Warehouses')}</option>
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    const whName = whFilter === 'all' ? 'All Warehouses' : warehouses.find((w) => String(w.id) === String(whFilter))?.name || 'Warehouse';
                    const totalVal = inventory.reduce((s, it) => s + Number(it.qty_on_hand || 0) * Number(it.unit_cost || 0), 0);
                    const totalQty = inventory.reduce((s, it) => s + Number(it.qty_on_hand || 0), 0);
                    setPrintReport({
                      reportKey: 'inventory-fifo-valuation',
                      title: 'Inventory Batches & FIFO Valuation Report',
                      subtitle: `Warehouse Scope: ${whName}`,
                      defaultOrientation: 'landscape',
                      meta: [
                        { label: 'Warehouse', value: whName },
                        { label: 'Batch Lots', value: String(inventory.length) },
                      ],
                      kpis: [
                        { label: 'Batch Lots', value: String(inventory.length) },
                        { label: 'Total Quantity', value: totalQty.toLocaleString('en-US', { maximumFractionDigits: 2 }) },
                        { label: 'Total Inventory Valuation', value: formatETB(totalVal), tone: 'accent' },
                      ],
                      sections: [
                        {
                          title: 'Live FIFO Stock Batches',
                          columns: [
                            { key: 'product', label: 'Product' },
                            { key: 'wh', label: 'Warehouse' },
                            { key: 'batch', label: 'Batch #' },
                            { key: 'expiry', label: 'Expiry Date' },
                            { key: 'qty', label: 'Qty On Hand', align: 'right' },
                            { key: 'cost', label: 'Unit Cost', align: 'right' },
                            { key: 'val', label: 'Valuation (ETB)', align: 'right' },
                          ],
                          rows: inventory.map((i) => ({
                            product: `${t(i.product_name)} (${i.product_code})`,
                            wh: i.warehouse_name,
                            batch: i.batch_number,
                            expiry: i.expiry_date || 'Non-perishable',
                            qty: `${i.qty_on_hand} ${i.unit}`,
                            cost: formatETB(i.unit_cost),
                            val: formatETB(Number(i.qty_on_hand || 0) * Number(i.unit_cost || 0)),
                          })),
                          totalsRow: {
                            product: `TOTAL (${inventory.length} lots)`,
                            wh: '',
                            batch: '',
                            expiry: '',
                            qty: totalQty.toLocaleString('en-US', { maximumFractionDigits: 2 }),
                            cost: '',
                            val: formatETB(totalVal),
                          },
                        },
                        {
                          title: 'Recent Stock Movement Ledger',
                          columns: [
                            { key: 'product', label: 'Product' },
                            { key: 'type', label: 'Movement Type' },
                            { key: 'ref', label: 'Reference' },
                            { key: 'change', label: 'Qty Change', align: 'right' },
                          ],
                          rows: movements.slice(0, 20).map((m) => ({
                            product: t(m.product_name),
                            type: m.movement_type,
                            ref: m.reference_id,
                            change: `${m.qty_change >= 0 ? `+${m.qty_change}` : m.qty_change} ${m.unit}`,
                          })),
                        },
                      ],
                    });
                  }}
                  className="px-3.5 py-1.5 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg inline-flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" /> {t('Print Stock Report')}
                </button>
              </div>
            </div>
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-b border-[#E8E2D9] dark:border-[#332720]">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold">{t('Product')}</th>
                    <th className="text-left px-4 py-3 font-semibold">{t('Warehouse')}</th>
                    <th className="text-left px-4 py-3 font-semibold">{t('Batch')}</th>
                    <th className="text-left px-4 py-3 font-semibold">{t('Expiry Date')}</th>
                    <th className="text-right px-4 py-3 font-semibold">{t('Qty On Hand')}</th>
                    <th className="text-right px-4 py-3 font-semibold">{t('Unit Cost')}</th>
                    <th className="text-right px-4 py-3 font-semibold">{t('Valuation')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                  {visibleInventory.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-[#6B5E53] dark:text-[#B5A89B]">
                        {t('No raw material, packaging, or consumable batches match the selected filter.')}
                      </td>
                    </tr>
                  ) : visibleInventory.map((i) => (
                    <tr key={i.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                      <td className="px-4 py-2.5 font-medium text-[#1F1713] dark:text-[#F5EFE6]">
                        {t(i.product_name)} <span className="text-[#6B5E53] dark:text-[#B5A89B] font-mono-num">({i.product_code})</span>
                        <div className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B]">{t(i.product_type)}</div>
                      </td>
                      <td className="px-4 py-2.5 text-[#6B5E53] dark:text-[#B5A89B]">{i.warehouse_name}</td>
                      <td className="px-4 py-2.5 font-mono-num text-[#1F1713] dark:text-[#F5EFE6]">{i.batch_number}</td>
                      <td className={`px-4 py-2.5 font-mono-num ${i.expiry_date && i.expiry_date <= new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10) ? 'text-[#B91C1C] dark:text-[#F87171] font-semibold' : 'text-[#1F1713] dark:text-[#F5EFE6]'}`}>
                        {i.expiry_date || 'Non-perishable'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{i.qty_on_hand} {i.unit}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-[#1F1713] dark:text-[#F5EFE6]">{formatETB(i.unit_cost)}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{formatETB(i.qty_on_hand * i.unit_cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
              <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6] mb-3">{t('Recent Stock Movement Ledger')}</h3>
              <div className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A] text-xs max-h-60 overflow-y-auto">
                {movements.slice(0, 15).map((m) => (
                  <div key={m.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">{t(m.product_name)}</span> · <span className="text-[#6B5E53] dark:text-[#B5A89B]">{m.movement_type} ({m.reference_id})</span>
                    </div>
                    <span className={`font-mono-num font-semibold ${m.qty_change >= 0 ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#B91C1C] dark:text-[#F87171]'}`}>
                      {m.qty_change >= 0 ? `+${m.qty_change}` : m.qty_change} {m.unit}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            </>
            )}
          </div>
        )}

        {mode === 'stock_transfers' && (
          <div className="space-y-4">
            <form onSubmit={submitTransfer} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('From Warehouse')}</label>
                <select value={trForm.fromWarehouseId} onChange={(e) => setTrForm({ ...trForm, fromWarehouseId: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('To Warehouse')}</label>
                <select value={trForm.toWarehouseId} onChange={(e) => setTrForm({ ...trForm, toWarehouseId: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Product')}</label>
                <select value={trForm.productId} onChange={(e) => setTrForm({ ...trForm, productId: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                  {dropdownMaterials.map((p) => <option key={p.id} value={p.id}>{t(p.name)} ({p.product_type})</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Batch')}</label>
                <input value={trForm.batchNumber} onChange={(e) => setTrForm({ ...trForm, batchNumber: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Qty')}</label>
                <input type="number" value={trForm.qty} onChange={(e) => setTrForm({ ...trForm, qty: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]" />
              </div>
              <button type="submit" className="px-3 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg flex items-center justify-center gap-1.5">
                <ArrowRightLeft className="w-3.5 h-3.5" /> {t('Dispatch')}
              </button>
            </form>
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-b border-[#E8E2D9] dark:border-[#332720]">
                  <tr>
                    <th className="text-left px-4 py-3">{t('Transfer #')}</th>
                    <th className="text-left px-4 py-3">{t('From → To')}</th>
                    <th className="text-left px-4 py-3">{t('Product / Batch')}</th>
                    <th className="text-right px-4 py-3">{t('Qty')}</th>
                    <th className="text-left px-4 py-3">{t('Status')}</th>
                    <th className="text-right px-4 py-3">{t('Action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                  {transfers.map((tr) => (
                    <tr key={tr.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                      <td className="px-4 py-2.5 font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{tr.transfer_no}</td>
                      <td className="px-4 py-2.5 text-[#1F1713] dark:text-[#F5EFE6]">{tr.from_warehouse} → {tr.to_warehouse}</td>
                      <td className="px-4 py-2.5 text-[#1F1713] dark:text-[#F5EFE6]">{t(tr.product_name)} ({tr.batch_number})</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-[#1F1713] dark:text-[#F5EFE6]">{tr.qty} {tr.unit}</td>
                      <td className="px-4 py-2.5 text-[#6B5E53] dark:text-[#B5A89B]">{tr.status}</td>
                      <td className="px-4 py-2.5 text-right">
                        {tr.status === 'In Transit' && (
                          <button onClick={() => receiveTransfer(tr.id)} className="px-2.5 py-1 text-[11px] bg-[#15803D] text-white rounded">{t('Confirm Receipt')}</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {mode === 'stock_adjustments' && (
          <div className="space-y-4">
            <form onSubmit={submitAdjustment} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Warehouse')}</label>
                <select value={adjForm.warehouseId} onChange={(e) => setAdjForm({ ...adjForm, warehouseId: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Product')}</label>
                <select value={adjForm.productId} onChange={(e) => setAdjForm({ ...adjForm, productId: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                  {dropdownMaterials.map((p) => <option key={p.id} value={p.id}>{t(p.name)} ({p.product_type})</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Batch')}</label>
                <input placeholder="e.g. BATCH-001" value={adjForm.batchNumber} onChange={(e) => setAdjForm({ ...adjForm, batchNumber: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Reason')}</label>
                <select value={adjForm.reason} onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                  <option>Spoilage / Stale</option>
                  <option>Damaged Packaging</option>
                  <option>Stock Count Variance</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Qty Change (+/-)')}</label>
                <input type="number" step="0.5" placeholder="-2 or +5" value={adjForm.qtyChange} onChange={(e) => setAdjForm({ ...adjForm, qtyChange: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]" />
              </div>
              <button type="submit" className="px-3 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg">{t('Submit Adjustment')}</button>
            </form>
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-b border-[#E8E2D9] dark:border-[#332720]">
                  <tr>
                    <th className="text-left px-4 py-3">{t('Adjustment #')}</th>
                    <th className="text-left px-4 py-3">{t('Warehouse / Product')}</th>
                    <th className="text-left px-4 py-3">{t('Reason')}</th>
                    <th className="text-right px-4 py-3">{t('Qty Change')}</th>
                    <th className="text-left px-4 py-3">{t('Status')}</th>
                    <th className="text-right px-4 py-3">{t('Action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                  {adjustments.map((a) => (
                    <tr key={a.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                      <td className="px-4 py-2.5 font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{a.adjustment_no}</td>
                      <td className="px-4 py-2.5 text-[#1F1713] dark:text-[#F5EFE6]">{a.warehouse_name} · {t(a.product_name)}</td>
                      <td className="px-4 py-2.5 text-[#6B5E53] dark:text-[#B5A89B]">{a.reason}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-[#1F1713] dark:text-[#F5EFE6]">{a.qty_change} {a.unit}</td>
                      <td className="px-4 py-2.5 text-[#6B5E53] dark:text-[#B5A89B]">{a.status}</td>
                      <td className="px-4 py-2.5 text-right">
                        {a.status === 'Pending' && hasModuleAccess(user, 'stock_adjustments', 'approve') && (
                          <button onClick={() => approveAdjustment(a.id)} className="px-2.5 py-1 text-[11px] bg-[#15803D] text-white rounded">{t('Approve')}</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {(mode === 'purchasing' || mode === 'stock_receiving') && (
          <div className="space-y-5">
            {mode === 'purchasing' && (
              <form onSubmit={createPO} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Create Multi-Item Purchase Order')}</h2>
                    <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">Add raw materials, packaging, or resale supplies, route for approval, and export signed PDF</p>
                  </div>
                  <div className="text-xs font-mono-num text-[#4A2C1D] dark:text-[#E5B966] font-semibold">
                    Est. Total (incl. VAT): {formatETB(poPreviewTotals.total)}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Supplier')}</label>
                    <select value={poForm.supplierId} onChange={(e) => setPoForm({ ...poForm, supplierId: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                      {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Branch')}</label>
                    <select value={poForm.branchId} onChange={(e) => setPoForm({ ...poForm, branchId: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                      {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Receiving Warehouse')}</label>
                    <select value={poForm.warehouseId} onChange={(e) => setPoForm({ ...poForm, warehouseId: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                      {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Expected Delivery')}</label>
                    <input type="date" value={poForm.expectedDate} onChange={(e) => setPoForm({ ...poForm, expectedDate: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" />
                  </div>
                </div>

                <div className="space-y-2 border-t border-[#F1ECE4] dark:border-[#2A201A] pt-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-[#6B5E53] dark:text-[#B5A89B]">Line Items ({poItems.length})</span>
                    <button type="button" onClick={addPoLine} className="text-[11px] text-[#B47B2B] dark:text-[#E5B966] font-medium hover:underline">+ Add Line Item</button>
                  </div>
                  <div className="grid grid-cols-12 gap-2 text-[10px] font-medium text-[#6B5E53] dark:text-[#B5A89B] px-0.5">
                    <span className="col-span-5">{t('Product')}</span>
                    <span className="col-span-2">{t('Order Qty')}</span>
                    <span className="col-span-2">{t('Unit Cost (ETB)')}</span>
                    <span className="col-span-2">{t('VAT %')}</span>
                  </div>
                  {poItems.map((line, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                      <select
                        aria-label="Product"
                        value={line.productId}
                        onChange={(e) => {
                          const prod = products.find((p) => String(p.id) === e.target.value);
                          updatePoLine(idx, {
                            productId: e.target.value,
                            unitCost: prod ? String(prod.cost_price || 0) : line.unitCost,
                            taxRate: prod ? String(prod.tax_rate ?? 15) : line.taxRate,
                          });
                        }}
                        className="col-span-5 px-2.5 py-1.5 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]"
                      >
                        {dropdownMaterials.map((p) => <option key={p.id} value={p.id}>{t(p.name)} ({p.unit})</option>)}
                      </select>
                      <input type="number" step="0.1" min="0.1" aria-label="Order Qty" placeholder={t('Qty')} value={line.qtyOrdered} onChange={(e) => updatePoLine(idx, { qtyOrdered: e.target.value })} className="col-span-2 px-2.5 py-1.5 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]" />
                      <input type="number" step="0.01" aria-label="Unit Cost" placeholder={t('Unit Cost')} value={line.unitCost} onChange={(e) => updatePoLine(idx, { unitCost: e.target.value })} className="col-span-2 px-2.5 py-1.5 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]" />
                      <input type="number" step="0.1" aria-label="VAT %" placeholder="VAT %" value={line.taxRate} onChange={(e) => updatePoLine(idx, { taxRate: e.target.value })} className="col-span-2 px-2.5 py-1.5 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]" />
                      <button type="button" onClick={() => removePoLine(idx)} disabled={poItems.length <= 1} className="col-span-1 p-1.5 text-[#B91C1C] dark:text-[#F87171] disabled:opacity-30 flex justify-center">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-end justify-between gap-2 pt-1">
                  <div className="flex-1 min-w-[200px]">
                    <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('PO Notes')}</label>
                    <input placeholder="Delivery instructions, payment terms..." value={poForm.notes} onChange={(e) => setPoForm({ ...poForm, notes: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" />
                  </div>
                  <button type="submit" className="px-4 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg flex items-center gap-1.5">
                    <Plus className="w-3.5 h-3.5" /> {t('Create Purchase Order')}
                  </button>
                </div>
              </form>
            )}

            {mode === 'stock_receiving' && (
              <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Receiving Orders (Goods Received Notes)')}</h2>
                    <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">Receive stock from approved Purchase Orders or log a direct Receiving Order with signed PDF</p>
                  </div>
                  {hasModuleAccess(user, 'stock_receiving', 'create') && (
                    <button
                      type="button"
                      onClick={() => setShowDirectGrn(!showDirectGrn)}
                      className="px-3.5 py-2 text-xs font-medium bg-[#15803D] hover:bg-[#166534] text-white rounded-lg flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {showDirectGrn ? 'Hide Direct Receiving Form' : t('New Direct Receiving Order')}
                    </button>
                  )}
                </div>

                {showDirectGrn && (
                  <form onSubmit={submitDirectGRN} className="border-t border-[#E8E2D9] dark:border-[#332720] pt-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#1F1713] dark:text-[#F5EFE6]">Direct Receiving Order Details</span>
                      <span className="text-xs font-mono-num font-semibold text-[#15803D] dark:text-[#4ADE80]">{t('Total')}: {formatETB(directGrnTotals.total)}</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                      <div>
                        <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Supplier')}</label>
                        <select value={directGrnForm.supplierId} onChange={(e) => setDirectGrnForm({ ...directGrnForm, supplierId: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Branch')}</label>
                        <select value={directGrnForm.branchId} onChange={(e) => setDirectGrnForm({ ...directGrnForm, branchId: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Warehouse')}</label>
                        <select value={directGrnForm.warehouseId} onChange={(e) => setDirectGrnForm({ ...directGrnForm, warehouseId: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                          {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Received Date')}</label>
                        <input type="date" value={directGrnForm.receivedDate} onChange={(e) => setDirectGrnForm({ ...directGrnForm, receivedDate: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Batch Prefix')}</label>
                        <input required value={directGrnForm.batchPrefix} onChange={(e) => setDirectGrnForm({ ...directGrnForm, batchPrefix: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]" />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Expiry Date')}</label>
                        <input type="date" value={directGrnForm.expiryDate} onChange={(e) => setDirectGrnForm({ ...directGrnForm, expiryDate: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-[#6B5E53] dark:text-[#B5A89B]">Received Items ({directGrnItems.length})</span>
                        <button
                          type="button"
                          onClick={() => {
                            const dp = products.find((p) => p.product_type === 'Raw Material') || products[0];
                            setDirectGrnItems([...directGrnItems, { productId: dp ? String(dp.id) : '9', qtyReceived: '10', unitCost: dp ? String(dp.cost_price || 50) : '50', taxRate: '15' }]);
                          }}
                          className="text-[11px] text-[#B47B2B] dark:text-[#E5B966] font-medium hover:underline"
                        >
                          + Add Received Item
                        </button>
                      </div>
                      <div className="grid grid-cols-12 gap-2 text-[10px] font-medium text-[#6B5E53] dark:text-[#B5A89B] px-0.5">
                        <span className="col-span-5">{t('Product')}</span>
                        <span className="col-span-2">{t('Received Qty')}</span>
                        <span className="col-span-2">{t('Unit Cost (ETB)')}</span>
                        <span className="col-span-2">{t('VAT %')}</span>
                      </div>
                      {directGrnItems.map((line, idx) => (
                        <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                          <select
                            aria-label="Product"
                            value={line.productId}
                            onChange={(e) => {
                              const prod = products.find((p) => String(p.id) === e.target.value);
                              setDirectGrnItems(directGrnItems.map((x, i) => i === idx ? {
                                ...x,
                                productId: e.target.value,
                                unitCost: prod ? String(prod.cost_price || 0) : x.unitCost,
                                taxRate: prod ? String(prod.tax_rate ?? 15) : x.taxRate,
                              } : x));
                            }}
                            className="col-span-5 px-2.5 py-1.5 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]"
                          >
                            {dropdownMaterials.map((p) => <option key={p.id} value={p.id}>{t(p.name)} ({p.unit})</option>)}
                          </select>
                          <input type="number" step="0.1" min="0.1" aria-label="Received Qty" placeholder={t('Qty')} value={line.qtyReceived} onChange={(e) => setDirectGrnItems(directGrnItems.map((x, i) => i === idx ? { ...x, qtyReceived: e.target.value } : x))} className="col-span-2 px-2.5 py-1.5 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]" />
                          <input type="number" step="0.01" aria-label="Unit Cost" placeholder={t('Unit Cost')} value={line.unitCost} onChange={(e) => setDirectGrnItems(directGrnItems.map((x, i) => i === idx ? { ...x, unitCost: e.target.value } : x))} className="col-span-2 px-2.5 py-1.5 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]" />
                          <input type="number" step="0.1" aria-label="VAT %" placeholder="VAT %" value={line.taxRate} onChange={(e) => setDirectGrnItems(directGrnItems.map((x, i) => i === idx ? { ...x, taxRate: e.target.value } : x))} className="col-span-2 px-2.5 py-1.5 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]" />
                          <button type="button" onClick={() => directGrnItems.length > 1 && setDirectGrnItems(directGrnItems.filter((_, i) => i !== idx))} disabled={directGrnItems.length <= 1} className="col-span-1 p-1.5 text-[#B91C1C] dark:text-[#F87171] disabled:opacity-30 flex justify-center">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-end justify-between gap-2">
                      <div className="flex-1 min-w-[200px]">
                        <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Receiving Notes')}</label>
                        <input placeholder="Delivery vehicle, inspection note..." value={directGrnForm.notes} onChange={(e) => setDirectGrnForm({ ...directGrnForm, notes: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" />
                      </div>
                      <label className="flex items-center gap-1.5 text-xs text-[#6B5E53] dark:text-[#B5A89B] pb-2">
                        <input type="checkbox" checked={directGrnForm.generateBarcodes} onChange={(e) => setDirectGrnForm({ ...directGrnForm, generateBarcodes: e.target.checked })} />
                        Auto-generate barcodes
                      </label>
                      <button type="submit" className="px-4 py-2 text-xs bg-[#15803D] text-white rounded-lg">Post Receiving Order (GRN)</button>
                    </div>
                  </form>
                )}
              </div>
            )}

            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
              <div className="px-4 py-3 border-b border-[#E8E2D9] dark:border-[#332720] text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                {mode === 'purchasing' ? t('Purchase Orders (PO)') : t('Purchase Orders Ready for Receiving')}
              </div>
              <table className="w-full text-xs">
                <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-b border-[#E8E2D9] dark:border-[#332720]">
                  <tr>
                    <th className="text-left px-4 py-3">{t('PO Number')}</th>
                    <th className="text-left px-4 py-3">{t('Supplier & Items')}</th>
                    <th className="text-left px-4 py-3">{t('Warehouse')}</th>
                    <th className="text-right px-4 py-3">{t('Total (Incl. VAT)')}</th>
                    <th className="text-left px-4 py-3">{t('Status')}</th>
                    <th className="text-right px-4 py-3">{t('Actions & Signed PDF')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                  {pos.map((po) => (
                    <tr key={po.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                      <td className="px-4 py-2.5 font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{po.po_number}</td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">{po.supplier_name}</div>
                        {(po.items || []).length > 0 && (
                          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                            {po.items.map((it: any) => `${t(it.product_name)} × ${it.qty_ordered} ${it.unit}`).join(', ')}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-[#6B5E53] dark:text-[#B5A89B]">{po.warehouse_name}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{formatETB(po.total_amount)}</td>
                      <td className="px-4 py-2.5 font-medium text-[#1F1713] dark:text-[#F5EFE6]">{po.status}</td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {po.status === 'Pending Approval' && hasModuleAccess(user, 'purchasing', 'approve') && (
                            <button onClick={() => approvePO(po.id)} className="px-2.5 py-1 text-[11px] bg-[#B47B2B] text-white rounded inline-flex items-center gap-1">
                              <Check className="w-3 h-3" /> {t('Approve PO')}
                            </button>
                          )}
                          {po.status === 'Approved' && hasModuleAccess(user, 'stock_receiving', 'create') && (
                            <button onClick={() => openReceiveGRN(po)} className="px-2.5 py-1 text-[11px] bg-[#15803D] text-white rounded inline-flex items-center gap-1">
                              <PackageCheck className="w-3 h-3" /> {t('Receive GRN')}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setPdfModalDoc(poToPdfDoc(po))}
                            className="px-2.5 py-1 text-[11px] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#4A2C1D] dark:text-[#E5B966] rounded inline-flex items-center gap-1"
                            title="Preview & Print PO for Signing"
                          >
                            <FileText className="w-3 h-3" /> {t('Sign Sheet')}
                          </button>
                          <button
                            type="button"
                            onClick={() => downloadOrderPdf(poToPdfDoc(po), shopInfo)}
                            className="px-2.5 py-1 text-[11px] bg-[#4A2C1D] dark:bg-[#B47B2B] hover:bg-[#382115] dark:hover:bg-[#9C6820] text-white rounded inline-flex items-center gap-1"
                            title="Download Purchase Order PDF"
                          >
                            <Download className="w-3 h-3" /> {t('PDF')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
              <div className="px-4 py-3 border-b border-[#E8E2D9] dark:border-[#332720] text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Receiving Orders (GRN) History')}</div>
              <table className="w-full text-xs">
                <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-b border-[#E8E2D9] dark:border-[#332720]">
                  <tr>
                    <th className="text-left px-4 py-3">{t('GRN Number')}</th>
                    <th className="text-left px-4 py-3">{t('Supplier & PO Ref')}</th>
                    <th className="text-left px-4 py-3">{t('Warehouse')}</th>
                    <th className="text-left px-4 py-3">{t('Date')}</th>
                    <th className="text-right px-4 py-3">{t('Total Value')}</th>
                    <th className="text-right px-4 py-3">{t('Signed PDF')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                  {grns.map((g) => (
                    <tr key={g.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                      <td className="px-4 py-2.5 font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{g.grn_number}</td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">{g.supplier_name} <span className="text-[#6B5E53] dark:text-[#B5A89B] font-mono-num">({g.po_number})</span></div>
                        {(g.items || []).length > 0 && (
                          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                            {g.items.map((it: any) => `${t(it.product_name)} × ${it.qty_received || it.qty_ordered} ${it.unit}`).join(', ')}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-[#6B5E53] dark:text-[#B5A89B]">{g.warehouse_name}</td>
                      <td className="px-4 py-2.5 font-mono-num text-[#1F1713] dark:text-[#F5EFE6]">{g.received_date}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-[#15803D] dark:text-[#4ADE80]">{formatETB(g.total_value)}</td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPdfModalDoc(grnToPdfDoc(g))}
                            className="px-2.5 py-1 text-[11px] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#4A2C1D] dark:text-[#E5B966] rounded inline-flex items-center gap-1"
                          >
                            <FileText className="w-3 h-3" /> {t('Sign Sheet')}
                          </button>
                          <button
                            type="button"
                            onClick={() => downloadOrderPdf(grnToPdfDoc(g), shopInfo)}
                            className="px-2.5 py-1 text-[11px] bg-[#4A2C1D] dark:bg-[#B47B2B] hover:bg-[#382115] dark:hover:bg-[#9C6820] text-white rounded inline-flex items-center gap-1"
                          >
                            <Download className="w-3 h-3" /> {t('PDF')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {grnModalPo && (
              <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
                <form onSubmit={submitReceiveGRN} className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-md space-y-3">
                  <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">Receive Goods (GRN) · {grnModalPo.po_number}</h3>
                  <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">{grnModalPo.supplier_name} → {grnModalPo.warehouse_name} ({formatETB(grnModalPo.total_amount)})</p>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Batch Prefix')}</label>
                      <input required value={grnForm.batchPrefix} onChange={(e) => setGrnForm({ ...grnForm, batchPrefix: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]" />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">Batch Expiry Date</label>
                      <input type="date" value={grnForm.expiryDate} onChange={(e) => setGrnForm({ ...grnForm, expiryDate: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">Receiving Inspection Notes</label>
                    <input placeholder="Quality check / delivery vehicle / seal..." value={grnForm.notes} onChange={(e) => setGrnForm({ ...grnForm, notes: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-[#1F1713] dark:text-[#F5EFE6]">
                    <input type="checkbox" checked={grnForm.generateBarcodes} onChange={(e) => setGrnForm({ ...grnForm, generateBarcodes: e.target.checked })} />
                    Auto-generate CODE128 batch barcode labels on receipt
                  </label>
                  <div className="flex justify-end gap-2 pt-2">
                    <button type="button" onClick={() => setGrnModalPo(null)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">{t('Cancel')}</button>
                    <button type="submit" className="px-4 py-2 text-xs bg-[#15803D] text-white rounded-lg">Post GRN &amp; Update Stock</button>
                  </div>
                </form>
              </div>
            )}
          </div>
        )}

        {mode === 'stock_issuing' && (
          <div className="space-y-5">
            {hasModuleAccess(user, 'stock_issuing', 'create') && (
              <form onSubmit={createIssueOrder} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Create Stock Issuing Order (Issue Voucher)')}</h2>
                    <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">Issue raw ingredients, packaging, or supplies from warehouse to bakery kitchen, patisserie, or branch counter</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Branch')}</label>
                    <select value={issForm.branchId} onChange={(e) => setIssForm({ ...issForm, branchId: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                      {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Source Warehouse')}</label>
                    <select value={issForm.warehouseId} onChange={(e) => setIssForm({ ...issForm, warehouseId: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                      {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Destination Department')}</label>
                    <select value={issForm.departmentName} onChange={(e) => setIssForm({ ...issForm, departmentName: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                      <option>Artisan Bread Production</option>
                      <option>Patisserie &amp; Celebration Cakes</option>
                      <option>Retail &amp; Point of Sale</option>
                      <option>Packaging &amp; Dispatch</option>
                      <option>Gonder sefer Branch</option>
                      <option>Gilo adebabay Branch</option>
                      <option>Gambella Branch</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Recipient / Requested By')}</label>
                    <input required placeholder="Staff Name" value={issForm.recipientName} onChange={(e) => setIssForm({ ...issForm, recipientName: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Issue Date')}</label>
                    <input type="date" value={issForm.issueDate} onChange={(e) => setIssForm({ ...issForm, issueDate: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" />
                  </div>
                </div>

                <div className="space-y-2 border-t border-[#F1ECE4] dark:border-[#2A201A] pt-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-[#6B5E53] dark:text-[#B5A89B]">Items to Issue ({issItems.length})</span>
                    <button type="button" onClick={addIssueLine} className="text-[11px] text-[#B47B2B] dark:text-[#E5B966] font-medium hover:underline">+ Add Item</button>
                  </div>
                  <div className="grid grid-cols-12 gap-2 text-[10px] font-medium text-[#6B5E53] dark:text-[#B5A89B] px-0.5">
                    <span className="col-span-6">{t('Product')}</span>
                    <span className="col-span-3">{t('Batch (optional)')}</span>
                    <span className="col-span-2">{t('Issue Qty')}</span>
                  </div>
                  {issItems.map((line, idx) => {
                    const avail = getAvailableStockForWh(issForm.warehouseId, line.productId);
                    return (
                      <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                        <select
                          aria-label="Product"
                          value={line.productId}
                          onChange={(e) => setIssItems(issItems.map((x, i) => i === idx ? { ...x, productId: e.target.value } : x))}
                          className="col-span-6 px-2.5 py-1.5 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]"
                        >
                          {dropdownMaterials.map((p) => (
                            <option key={p.id} value={p.id}>
                              {t(p.name)} ({p.unit}) — Avail: {getAvailableStockForWh(issForm.warehouseId, String(p.id))}
                            </option>
                          ))}
                        </select>
                        <input
                          aria-label="Batch"
                          placeholder="Auto FIFO"
                          value={line.batchNumber}
                          onChange={(e) => setIssItems(issItems.map((x, i) => i === idx ? { ...x, batchNumber: e.target.value } : x))}
                          className="col-span-3 px-2.5 py-1.5 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]"
                        />
                        <input
                          type="number"
                          step="0.1"
                          min="0.1"
                          max={avail > 0 ? avail : undefined}
                          aria-label="Issue Qty"
                          placeholder={t('Qty')}
                          value={line.qty}
                          onChange={(e) => setIssItems(issItems.map((x, i) => i === idx ? { ...x, qty: e.target.value } : x))}
                          className="col-span-2 px-2.5 py-1.5 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]"
                        />
                        <button
                          type="button"
                          onClick={() => issItems.length > 1 && setIssItems(issItems.filter((_, i) => i !== idx))}
                          disabled={issItems.length <= 1}
                          className="col-span-1 p-1.5 text-[#B91C1C] dark:text-[#F87171] disabled:opacity-30 flex justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-end justify-between gap-2 pt-1">
                  <div className="flex-1 min-w-[200px]">
                    <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Issuing Remarks')}</label>
                    <input placeholder="Shift or production batch reference..." value={issForm.notes} onChange={(e) => setIssForm({ ...issForm, notes: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" />
                  </div>
                  <button type="submit" className="px-4 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg flex items-center gap-1.5">
                    <ClipboardCheck className="w-3.5 h-3.5" /> {t('Create Issuing Order')}
                  </button>
                </div>
              </form>
            )}

            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
              <div className="px-4 py-3 border-b border-[#E8E2D9] dark:border-[#332720] text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Stock Issuing Orders (SIV)')}</div>
              <table className="w-full text-xs">
                <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-b border-[#E8E2D9] dark:border-[#332720]">
                  <tr>
                    <th className="text-left px-4 py-3">{t('Issue #')}</th>
                    <th className="text-left px-4 py-3">{t('Department & Recipient')}</th>
                    <th className="text-left px-4 py-3">{t('Source Warehouse')}</th>
                    <th className="text-left px-4 py-3">{t('Date')}</th>
                    <th className="text-right px-4 py-3">{t('Est. Cost')}</th>
                    <th className="text-left px-4 py-3">{t('Status')}</th>
                    <th className="text-right px-4 py-3">{t('Action & Signed PDF')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                  {issueOrders.map((iss) => (
                    <tr key={iss.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                      <td className="px-4 py-2.5 font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{iss.issue_number}</td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">{iss.department_name} · <span className="text-[#6B5E53] dark:text-[#B5A89B]">{iss.recipient_name}</span></div>
                        {(iss.items || []).length > 0 && (
                          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                            {iss.items.map((it: any) => `${t(it.product_name)} × ${it.qty} ${it.unit}`).join(', ')}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-[#6B5E53] dark:text-[#B5A89B]">{iss.warehouse_name}</td>
                      <td className="px-4 py-2.5 font-mono-num text-[#1F1713] dark:text-[#F5EFE6]">{iss.issue_date}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{formatETB(iss.total_cost)}</td>
                      <td className="px-4 py-2.5 font-medium">
                        <span className={iss.status === 'Issued' ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#B45309] dark:text-[#FBBF24]'}>{iss.status}</span>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {iss.status === 'Pending Approval' && hasModuleAccess(user, 'stock_issuing', 'approve') && (
                            <button
                              type="button"
                              onClick={() => approveIssueOrder(iss.id)}
                              className="px-2.5 py-1 text-[11px] bg-[#15803D] text-white rounded inline-flex items-center gap-1"
                            >
                              <Check className="w-3 h-3" /> {t('Approve & Issue')}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setPdfModalDoc(issueToPdfDoc(iss))}
                            className="px-2.5 py-1 text-[11px] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#4A2C1D] dark:text-[#E5B966] rounded inline-flex items-center gap-1"
                          >
                            <FileText className="w-3 h-3" /> {t('Sign Sheet')}
                          </button>
                          <button
                            type="button"
                            onClick={() => downloadOrderPdf(issueToPdfDoc(iss), shopInfo)}
                            className="px-2.5 py-1 text-[11px] bg-[#4A2C1D] dark:bg-[#B47B2B] hover:bg-[#382115] dark:hover:bg-[#9C6820] text-white rounded inline-flex items-center gap-1"
                          >
                            <Download className="w-3 h-3" /> {t('PDF')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {mode === 'suppliers' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
              <div>
                <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Suppliers & Accounts Payable')}</h2>
                <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">Flour mills, dairy producers, patisserie importers, and invoice settlements</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const totalPayable = suppliers.reduce((s, sp) => s + Number(sp.balance || 0), 0);
                    const openInvBal = invoices.reduce((s, inv) => s + Math.max(0, Number(inv.total_amount || 0) - Number(inv.paid_amount || 0)), 0);
                    setPrintReport({
                      reportKey: 'suppliers-payables-report',
                      title: 'Suppliers & Accounts Payable Report',
                      subtitle: 'Vendor Balances & Open Supplier Invoices',
                      kpis: [
                        { label: 'Active Suppliers', value: String(suppliers.length) },
                        { label: 'Total Payable Balance', value: formatETB(totalPayable), tone: 'negative' },
                        { label: 'Open Invoice Balance', value: formatETB(openInvBal), tone: 'accent' },
                      ],
                      sections: [
                        {
                          title: 'Suppliers Directory & Balances',
                          columns: [
                            { key: 'code', label: 'Code' },
                            { key: 'name', label: 'Supplier Name' },
                            { key: 'contact', label: 'Contact' },
                            { key: 'terms', label: 'Terms' },
                            { key: 'bal', label: 'Payable Balance', align: 'right' },
                          ],
                          rows: suppliers.map((s) => ({
                            code: s.code,
                            name: s.name,
                            contact: `${s.contact_person || ''} ${s.phone || ''}`.trim() || '—',
                            terms: s.payment_terms || 'Net 30',
                            bal: formatETB(s.balance),
                          })),
                          totalsRow: {
                            code: 'TOTAL',
                            name: `${suppliers.length} suppliers`,
                            contact: '',
                            terms: '',
                            bal: formatETB(totalPayable),
                          },
                        },
                        {
                          title: 'Open Supplier Invoices',
                          columns: [
                            { key: 'no', label: 'Invoice #' },
                            { key: 'sup', label: 'Supplier' },
                            { key: 'due', label: 'Due Date' },
                            { key: 'tot', label: 'Total', align: 'right' },
                            { key: 'bal', label: 'Balance', align: 'right' },
                          ],
                          rows: invoices.map((inv) => ({
                            no: inv.invoice_no,
                            sup: inv.supplier_name,
                            due: inv.due_date,
                            tot: formatETB(inv.total_amount),
                            bal: formatETB(Number(inv.total_amount || 0) - Number(inv.paid_amount || 0)),
                          })),
                        },
                      ],
                    });
                  }}
                  className="px-3 py-2 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5 text-[#B47B2B]" /> {t('Print Preview')}
                </button>
                <button onClick={() => setShowSupModal(true)} className="px-3.5 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5" /> {t('Add Supplier')}
                </button>
              </div>
            </div>
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-b border-[#E8E2D9] dark:border-[#332720]">
                  <tr>
                    <th className="text-left px-4 py-3">{t('Code')}</th>
                    <th className="text-left px-4 py-3">{t('Supplier Name')}</th>
                    <th className="text-left px-4 py-3">{t('Contact')}</th>
                    <th className="text-left px-4 py-3">{t('Terms')}</th>
                    <th className="text-right px-4 py-3">{t('Payable Balance')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                  {suppliers.map((s) => (
                    <tr key={s.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                      <td className="px-4 py-2.5 font-mono-num text-[#1F1713] dark:text-[#F5EFE6]">{s.code}</td>
                      <td className="px-4 py-2.5 font-medium text-[#1F1713] dark:text-[#F5EFE6]">{s.name}</td>
                      <td className="px-4 py-2.5 text-[#6B5E53] dark:text-[#B5A89B]">{s.contact_person} · {s.phone}</td>
                      <td className="px-4 py-2.5 text-[#1F1713] dark:text-[#F5EFE6]">{s.payment_terms}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-[#B45309] dark:text-[#FBBF24]">{formatETB(s.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
              <div className="px-4 py-3 border-b border-[#E8E2D9] dark:border-[#332720] text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Open Supplier Invoices')}</div>
              <table className="w-full text-xs">
                <thead className="bg-[#FAF8F5] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-b border-[#E8E2D9] dark:border-[#332720]">
                  <tr>
                    <th className="text-left px-4 py-2.5">{t('Invoice #')}</th>
                    <th className="text-left px-4 py-2.5">{t('Supplier')}</th>
                    <th className="text-left px-4 py-2.5">{t('Due Date')}</th>
                    <th className="text-right px-4 py-2.5">{t('Total')}</th>
                    <th className="text-right px-4 py-2.5">{t('Balance')}</th>
                    <th className="text-right px-4 py-2.5">{t('Action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                  {invoices.map((inv) => {
                    const bal = inv.total_amount - inv.paid_amount;
                    return (
                      <tr key={inv.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                        <td className="px-4 py-2.5 font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{inv.invoice_no}</td>
                        <td className="px-4 py-2.5 text-[#1F1713] dark:text-[#F5EFE6]">{inv.supplier_name}</td>
                        <td className="px-4 py-2.5 font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">{inv.due_date}</td>
                        <td className="px-4 py-2.5 text-right font-mono-num text-[#1F1713] dark:text-[#F5EFE6]">{formatETB(inv.total_amount)}</td>
                        <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{formatETB(bal)}</td>
                        <td className="px-4 py-2.5 text-right">
                          {bal > 0 && (
                            <button onClick={() => paySupplierInvoice(inv.id, bal)} className="px-2.5 py-1 text-[11px] bg-[#4A2C1D] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded">
                              {t('Pay via CBE')}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {showSupModal && (
              <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
                <form onSubmit={createSupplier} className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-md space-y-3">
                  <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Add Supplier')}</h3>
                  <div>
                    <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Company Name')}</label>
                    <input required placeholder="e.g. Gambella Flour Mill" value={supForm.name} onChange={(e) => setSupForm({ ...supForm, name: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Contact Person')}</label>
                    <input required placeholder="Full name" value={supForm.contactPerson} onChange={(e) => setSupForm({ ...supForm, contactPerson: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Phone')}</label>
                      <input required placeholder="+251..." value={supForm.phone} onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Email (optional)')}</label>
                      <input type="email" placeholder="supplier@email.com" value={supForm.email} onChange={(e) => setSupForm({ ...supForm, email: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Payment Terms')}</label>
                    <select value={supForm.paymentTerms} onChange={(e) => setSupForm({ ...supForm, paymentTerms: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                      <option>Net 30</option>
                      <option>Net 15</option>
                      <option>Net 7</option>
                      <option>Cash on Delivery</option>
                    </select>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setShowSupModal(false)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">{t('Cancel')}</button>
                    <button type="submit" className="px-4 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg">{t('Save Supplier')}</button>
                  </div>
                </form>
              </div>
            )}
          </div>
        )}
      </div>

      {pdfModalDoc && (
        <OrderDocumentModal
          docData={pdfModalDoc}
          shop={shopInfo}
          onClose={() => setPdfModalDoc(null)}
        />
      )}

      <ReportPrintModal
        report={printReport}
        shop={shopInfo}
        userName={user.full_name}
        onClose={() => setPrintReport(null)}
      />
    </>
  );
}
