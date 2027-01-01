import React, { useEffect, useRef, useState } from 'react';
import { Search, ScanBarcode, Trash2, Plus, Minus, CreditCard, X, ReceiptText, FileSpreadsheet, UserCheck, Camera, Truck } from 'lucide-react';
import { apiFetch } from '../api.ts';
import { getAmharicName, usePreferences } from '../i18n.tsx';
import { formatETB, type AuthUser } from '../types.ts';
import { extractShopInfo, type ShopHeaderInfo } from '../utils/orderPdf.ts';
import type { PrintableReportConfig } from '../utils/reportPdf.ts';
import { ReceiptBillSlip, normalizeTransactionToSlip, type BillSlipData } from './ReceiptBillSlip.tsx';
import { PosReportsModal } from './PosReportsModal.tsx';
import { ReportPrintModal } from './ReportPrintModal.tsx';
import { BarcodeScannerModal } from './BarcodeScannerModal.tsx';
import { DeliveryReceivingPanel } from './DeliveryReceivingPanel.tsx';

interface PosWorkspaceProps {
  user: AuthUser;
}

interface CartItem {
  productId: number;
  name: string;
  code: string;
  unit: string;
  unitPrice: number;
  taxRate: number;
  taxInclusive: boolean;
  qty: number;
  isWeightBased: boolean;
  maxStock: number;
}

export function PosWorkspace({ user }: PosWorkspaceProps) {
  const { t, lang } = usePreferences();
  const [branchId, setBranchId] = useState(user.branch_id);
  const [branches, setBranches] = useState<any[]>([]);
  const [catalog, setCatalog] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [activeShift, setActiveShift] = useState<any>(null);
  const [warehouseId, setWarehouseId] = useState(1);

  const [selectedCat, setSelectedCat] = useState<number | 'all'>('all');
  const [search, setSearch] = useState('');
  const [barcodeInput, setBarcodeInput] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [customerId, setCustomerId] = useState<number>(1);
  const [discountAmount, setDiscountAmount] = useState<number>(0);
  const [authCode, setAuthCode] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [splitCash, setSplitCash] = useState(0);
  const [splitDigital, setSplitDigital] = useState(0);

  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [recentReceipts, setRecentReceipts] = useState<BillSlipData[]>([]);
  const [selectedReceiptNo, setSelectedReceiptNo] = useState<string>('');
  const [slipMode, setSlipMode] = useState<'draft' | 'receipt'>('receipt');
  const [shiftModal, setShiftModal] = useState<'open' | 'close' | null>(null);
  const [shiftCash, setShiftCash] = useState('5000');
  const [shiftStaffId, setShiftStaffId] = useState<string>(String(user.id));
  const [shiftCashierEmpId, setShiftCashierEmpId] = useState<string>('');
  const [cashierEmployees, setCashierEmployees] = useState<any[]>([]);
  const [selectedCashierEmpId, setSelectedCashierEmpId] = useState<string>('');
  const [openShifts, setOpenShifts] = useState<any[]>([]);
  const [staffList, setStaffList] = useState<any[]>([]);
  const [reportsOpen, setReportsOpen] = useState(false);
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [printReport, setPrintReport] = useState<PrintableReportConfig | null>(null);
  const [shopInfo, setShopInfo] = useState<ShopHeaderInfo>(() => extractShopInfo({}));
  const [weightPrompt, setWeightPrompt] = useState<any>(null);
  const [weightVal, setWeightVal] = useState('1.0');

  const barcodeRef = useRef<HTMLInputElement | null>(null);

  const loadCatalog = async (bId: number, preserveSelectedReceipt = false, empIdOverride?: string) => {
    const targetEmpId = empIdOverride !== undefined ? empIdOverride : selectedCashierEmpId;
    const empQs = targetEmpId ? `&cashierEmployeeId=${encodeURIComponent(targetEmpId)}` : '';
    const [res, salesList] = await Promise.all([
      apiFetch(`/api/pos/catalog?branchId=${bId}${empQs}`),
      apiFetch(`/api/sales?branchId=${bId}`).catch(() => []),
    ]);
    const cashiersList: any[] = res.cashierEmployees || [];
    setCatalog(res.products || []);
    setCategories(res.categories || []);
    setCustomers(res.customers || []);
    setCashierEmployees(cashiersList);
    setActiveShift(res.activeShift || null);
    setOpenShifts(res.openShifts || []);
    setStaffList(res.staffList || []);
    setWarehouseId(res.warehouseId || 1);

    if (!targetEmpId && cashiersList.length > 0) {
      const firstId = String(cashiersList[0].id);
      setSelectedCashierEmpId(firstId);
      setShiftCashierEmpId(firstId);
    }

    const normalized = (Array.isArray(salesList) ? salesList : [])
      .slice(0, 20)
      .map((s: any) => normalizeTransactionToSlip(s));
    setRecentReceipts(normalized);
    if (!preserveSelectedReceipt && normalized.length > 0) {
      setSelectedReceiptNo(normalized[0].receiptNo);
    }
  };

  useEffect(() => {
    apiFetch('/api/branches').then(setBranches).catch(() => {});
    apiFetch('/api/settings')
      .then((s) => setShopInfo(extractShopInfo(s)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadCatalog(branchId).catch((e) => setMessage({ type: 'err', text: e.message }));
  }, [branchId]);

  const addToCart = (prod: any, qtyToAdd = 1) => {
    if (prod.branch_stock <= 0) {
      setMessage({ type: 'err', text: `${prod.name} is out of stock at this branch.` });
      return;
    }
    if (prod.is_weight_based && qtyToAdd === 1 && !weightPrompt) {
      setWeightPrompt(prod);
      setWeightVal('1.0');
      return;
    }
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.productId === prod.id);
      if (idx >= 0) {
        const nextQty = Number((prev[idx].qty + qtyToAdd).toFixed(2));
        if (nextQty > prod.branch_stock) {
          setMessage({ type: 'err', text: `Maximum available stock for ${prod.name} is ${prod.branch_stock}` });
          return prev;
        }
        const copy = [...prev];
        copy[idx] = { ...copy[idx], qty: nextQty };
        return copy;
      }
      return [
        ...prev,
        {
          productId: prod.id,
          name: prod.name,
          code: prod.code,
          unit: prod.unit,
          unitPrice: prod.selling_price,
          taxRate: prod.tax_rate,
          taxInclusive: Boolean(prod.tax_inclusive),
          qty: qtyToAdd,
          isWeightBased: Boolean(prod.is_weight_based),
          maxStock: prod.branch_stock,
        },
      ];
    });
    setSlipMode('draft');
    setMessage(null);
  };

  const processBarcodeValue = (rawVal: string): { ok: boolean; product?: any; message: string } => {
    const val = rawVal.trim();
    if (!val) {
      return { ok: false, message: 'No barcode entered.' };
    }
    const found = catalog.find(
      (p) => p.barcode.toLowerCase() === val.toLowerCase() || p.code.toLowerCase() === val.toLowerCase()
    );
    if (!found) {
      const msg = `No saleable product matched barcode "${val}".`;
      setMessage({ type: 'err', text: msg });
      return { ok: false, message: msg };
    }
    if (found.branch_stock <= 0) {
      const msg = `${found.name} is out of stock at this branch.`;
      setMessage({ type: 'err', text: msg });
      return { ok: false, product: found, message: msg };
    }
    addToCart(found, 1);
    return { ok: true, product: found, message: `Added ${found.name} (${found.selling_price.toLocaleString()} ETB) to order.` };
  };

  const handleBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const val = barcodeInput.trim();
    if (!val) {
      setScannerOpen(true);
      return;
    }
    const res = processBarcodeValue(val);
    if (res.ok) {
      setBarcodeInput('');
    }
  };

  const calcCartLine = (i: CartItem) => {
    const gross = i.qty * i.unitPrice;
    if (i.taxInclusive && i.taxRate > 0) {
      const net = Number((gross / (1 + i.taxRate / 100)).toFixed(2));
      const tax = Number((gross - net).toFixed(2));
      return { net, tax, total: Number(gross.toFixed(2)) };
    }
    const net = gross;
    const tax = Number(((net * i.taxRate) / 100).toFixed(2));
    return { net, tax, total: Number((net + tax).toFixed(2)) };
  };
  const subtotal = Number(cart.reduce((s, i) => s + calcCartLine(i).net, 0).toFixed(2));
  const taxTotal = Number(cart.reduce((s, i) => s + calcCartLine(i).tax, 0).toFixed(2));
  const grandTotal = Number(Math.max(0, subtotal - discountAmount + taxTotal).toFixed(2));

  const activeBranchName =
    branches.find((b) => b.id === branchId)?.name || user.branch_name || 'FBP Gonder Sefer';
  const activeCustomerName =
    customers.find((c) => c.id === customerId)?.name || 'Walk-in Guest';
  const selectedCashierEmp =
    cashierEmployees.find((e) => String(e.id) === selectedCashierEmpId) || null;
  const activeCashierDisplayName =
    selectedCashierEmp?.full_name || activeShift?.cashier_name || user.full_name;

  const handleCheckout = async () => {
    if (cart.length === 0) return;
    setMessage(null);
    try {
      const res = await apiFetch('/api/pos/checkout', {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          warehouseId,
          customerId,
          cashierEmployeeId: selectedCashierEmpId ? Number(selectedCashierEmpId) : null,
          items: cart.map((i) => ({ productId: i.productId, qty: i.qty })),
          discountAmount,
          paymentMethod,
          splitDetails: paymentMethod === 'Split' ? { cash: splitCash, digital: splitDigital } : undefined,
          authCode,
        }),
      });
      const completedSlip = normalizeTransactionToSlip(
        { ...res.transaction, items: res.items },
        {
          branchName: activeBranchName,
          cashierName: res.transaction?.cashier_name || activeCashierDisplayName,
          customerName: activeCustomerName,
        }
      );
      setCart([]);
      setDiscountAmount(0);
      setAuthCode('');
      setSelectedReceiptNo(completedSlip.receiptNo);
      setSlipMode('receipt');
      await loadCatalog(branchId, true);
      setRecentReceipts((prev) => {
        const withoutDup = prev.filter((r) => r.receiptNo !== completedSlip.receiptNo);
        return [completedSlip, ...withoutDup].slice(0, 20);
      });
      setMessage({ type: 'ok', text: `Sale ${res.transaction.receipt_no} completed. Bill slip & QR code ready.` });
    } catch (err: any) {
      setMessage({ type: 'err', text: err.message });
    }
  };

  const handleShiftSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (shiftModal === 'open') {
        const chosenEmpId = shiftCashierEmpId || selectedCashierEmpId;
        await apiFetch('/api/pos/shifts/open', {
          method: 'POST',
          body: JSON.stringify({
            branchId,
            openingCash: Number(shiftCash),
            cashierId: user.role_slug === 'pos_cashier' ? user.id : Number(shiftStaffId || user.id),
            cashierEmployeeId: chosenEmpId ? Number(chosenEmpId) : null,
          }),
        });
        if (chosenEmpId) setSelectedCashierEmpId(chosenEmpId);
        await loadCatalog(branchId, true, chosenEmpId);
      } else if (shiftModal === 'close' && activeShift) {
        await apiFetch(`/api/pos/shifts/${activeShift.id}/close`, {
          method: 'POST',
          body: JSON.stringify({ countedCash: Number(shiftCash) }),
        });
        await loadCatalog(branchId, true);
      }
      setShiftModal(null);
    } catch (err: any) {
      setMessage({ type: 'err', text: err.message });
    }
  };

  const filtered = catalog.filter((p) => {
    const matchCat = selectedCat === 'all' || p.category_id === selectedCat;
    const q = search.trim().toLowerCase();
    const amName = (getAmharicName(p.name) || '').toLowerCase();
    const matchQ = !q || p.name.toLowerCase().includes(q) || amName.includes(q) || p.code.toLowerCase().includes(q) || p.barcode.toLowerCase().includes(q);
    return matchCat && matchQ;
  });

  const draftSlip: BillSlipData | null =
    cart.length > 0
      ? {
          receiptNo: 'DRAFT-PREVIEW',
          status: 'Draft',
          branchName: activeBranchName,
          cashierName: activeCashierDisplayName,
          customerName: activeCustomerName,
          timestamp: new Date().toLocaleString(),
          paymentMethod,
          subtotal,
          discountAmount,
          taxAmount: taxTotal,
          totalAmount: grandTotal,
          splitDetails: paymentMethod === 'Split' ? { cash: splitCash, digital: splitDigital } : null,
          items: cart.map((i) => {
            const line = calcCartLine(i);
            return {
              name: i.name,
              qty: i.qty,
              unit: i.unit,
              unitPrice: i.unitPrice,
              lineTotal: line.total,
            };
          }),
        }
      : null;

  const selectedCompletedSlip =
    recentReceipts.find((r) => r.receiptNo === selectedReceiptNo) || recentReceipts[0] || null;

  const displayedSlip =
    slipMode === 'draft' && draftSlip ? draftSlip : selectedCompletedSlip || draftSlip;

  return (
    <div className="space-y-4">
      {/* Top Shift & Scanner Strip */}
      <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Select Branch"
            value={branchId}
            onChange={(e) => setBranchId(Number(e.target.value))}
            className="px-3 py-2 text-xs font-semibold bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]"
          >
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>

          <div className="flex items-center gap-1.5 px-2.5 py-1.5 bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
            <UserCheck className="w-3.5 h-3.5 text-[#B47B2B] shrink-0" />
            <span className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] font-medium">{t('Cashier')}:</span>
            <select
              aria-label="Select Cashier Name"
              value={selectedCashierEmpId}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedCashierEmpId(nextId);
                setShiftCashierEmpId(nextId);
                loadCatalog(branchId, true, nextId).catch((err) => setMessage({ type: 'err', text: err.message }));
              }}
              className="bg-transparent text-xs font-semibold text-[#1F1713] dark:text-[#F5EFE6] focus:outline-none"
            >
              {cashierEmployees.length === 0 ? (
                <option value="">{user.full_name}</option>
              ) : (
                cashierEmployees.map((emp) => (
                  <option key={emp.id} value={String(emp.id)}>
                    {lang === 'am' && emp.full_name_am ? emp.full_name_am : emp.full_name}
                  </option>
                ))
              )}
            </select>
          </div>

          {activeShift ? (
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <span className="text-[#15803D] dark:text-[#4ADE80] font-semibold">
                {t('Shift Open')} · {activeShift.shift_no}
                {activeShift.cashier_name ? ` (${activeShift.cashier_name})` : ''}
              </span>
              <span className="text-[#6B5E53] dark:text-[#B5A89B] font-mono-num">{formatETB(activeShift.expected_cash)}</span>
              {openShifts.length > 1 && (
                <span className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                  · {openShifts.length} {t('Active Staff Shifts')}
                </span>
              )}
              <button
                type="button"
                onClick={() => { setShiftCash(String(activeShift.expected_cash)); setShiftModal('close'); }}
                className="px-3 py-1.5 border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg font-medium text-[#1F1713] dark:text-[#F5EFE6]"
              >
                {t('Close & Reconcile Shift')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShiftCash('5000');
                  setShiftStaffId(String(user.id));
                  setShiftCashierEmpId(selectedCashierEmpId || (cashierEmployees[0] ? String(cashierEmployees[0].id) : ''));
                  setShiftModal('open');
                }}
                className="px-2.5 py-1.5 border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg font-medium text-[#6B5E53] dark:text-[#B5A89B]"
              >
                + {t('Open Staff Shift')}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setShiftCash('5000');
                setShiftStaffId(String(user.id));
                setShiftCashierEmpId(selectedCashierEmpId || (cashierEmployees[0] ? String(cashierEmployees[0].id) : ''));
                setShiftModal('open');
              }}
              className="px-3 py-1.5 bg-[#4A2C1D] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg text-xs font-medium"
            >
              {t('Open Cashier Shift')}
            </button>
          )}
          <button
            type="button"
            onClick={() => setReportsOpen(true)}
            className="px-3 py-1.5 bg-[#FAF8F5] dark:bg-[#241C17] border border-[#B47B2B]/60 hover:border-[#B47B2B] text-[#4A2C1D] dark:text-[#E5B966] rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#B47B2B]" />
            <span>{t('Daily Sales / X & Z Reports')}</span>
          </button>
          <button
            type="button"
            onClick={() => setDeliveryOpen(true)}
            className="px-3 py-1.5 bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#4A2C1D] dark:text-[#E5B966] rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors"
          >
            <Truck className="w-3.5 h-3.5 text-[#B47B2B]" />
            <span>{t('Delivery & Receiving')}</span>
          </button>
        </div>

        <form onSubmit={handleBarcodeSubmit} className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <ScanBarcode className="w-4 h-4 text-[#B47B2B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              ref={barcodeRef}
              type="text"
              value={barcodeInput}
              onChange={(e) => setBarcodeInput(e.target.value)}
              placeholder={t('Scan EAN-13 / Code-128 & press Enter')}
              className="pl-9 pr-3 py-2 w-60 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg focus:outline-none focus:border-[#B47B2B] font-mono-num"
            />
          </div>
          <button
            type="submit"
            title={t('Add typed barcode or open 1D Barcode Scanner')}
            className="px-3 py-2 text-xs font-medium bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg"
          >
            {t('Add')}
          </button>
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="px-3 py-2 text-xs font-semibold bg-[#4A2C1D] dark:bg-[#B47B2B] hover:bg-[#382115] dark:hover:bg-[#9C6820] text-white rounded-lg inline-flex items-center gap-1.5 transition-colors"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>{t('1D Barcode Scanner')}</span>
          </button>
        </form>
      </div>

      {message && (
        <div className={`px-4 py-2.5 rounded-lg text-xs border flex items-center justify-between no-print ${
          message.type === 'ok'
            ? 'bg-[#F0FDF4] dark:bg-[#112618] border-[#BBF7D0] dark:border-[#166534] text-[#15803D] dark:text-[#86EFAC]'
            : 'bg-[#FEF2F2] dark:bg-[#2B1414] border-[#FECACA] dark:border-[#7F1D1D] text-[#B91C1C] dark:text-[#FCA5A5]'
        }`}>
          <span>{message.text}</span>
          <button type="button" onClick={() => setMessage(null)}><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* Main Workspace: Products (Left) | Order & Payment + Live QR Bill Slip (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_618px] gap-4 items-start">
        {/* Left: Visual Touchscreen Product Grid */}
        <div className="space-y-4 no-print">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedCat('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  selectedCat === 'all'
                    ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                    : 'bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] text-[#1F1713] dark:text-[#F5EFE6]'
                }`}
              >
                {t('All Items')}
              </button>
              {categories.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCat(c.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    selectedCat === c.id
                      ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                      : 'bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] text-[#1F1713] dark:text-[#F5EFE6]'
                  }`}
                >
                  {t(c.name)}
                </button>
              ))}
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#6B5E53] dark:text-[#B5A89B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('Search pastry or bread...')}
                className="pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg w-52 focus:outline-none focus:border-[#B47B2B]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 2xl:grid-cols-4 gap-3">
            {filtered.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => addToCart(p, 1)}
                className="text-left bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] dark:hover:border-[#D9A441] rounded-xl overflow-hidden transition-all active:scale-[0.99] flex flex-col"
              >
                <div className="aspect-[4/3] w-full bg-[#F4EFE8] dark:bg-[#241C17] relative overflow-hidden">
                  {p.image_url ? (
                    <img
                      src={p.image_url}
                      alt={p.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-xs text-[#6B5E53] dark:text-[#B5A89B] font-medium px-3 text-center">
                      {t(p.category_name)}
                    </div>
                  )}
                </div>
                <div className="p-3 flex-1 flex flex-col justify-between">
                  <div>
                    <div className="text-xs font-semibold text-[#1F1713] dark:text-[#F5EFE6] line-clamp-2">{t(p.name)}</div>
                    <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mt-0.5 font-mono-num">
                      {p.code} · {p.branch_stock} {p.unit}
                    </div>
                  </div>
                  <div className="mt-2 pt-2 border-t border-[#F4EFE8] dark:border-[#2A201A] flex items-center justify-between gap-1">
                    <span className="font-mono-num text-sm font-semibold text-[#4A2C1D] dark:text-[#E5B966]">
                      {p.selling_price.toLocaleString()} ETB
                    </span>
                    <span className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                      /{p.unit}{Number(p.tax_rate || 0) === 0 ? ` · ${t('VAT free')}` : p.tax_inclusive ? ` · ${t('VAT incl.')}` : ` · +${p.tax_rate}% VAT`}
                    </span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Right Side Area: Counter Order Panel + Persistent Bill Slip with QR Code */}
        <div className="grid grid-cols-1 xl:grid-cols-[310px_292px] gap-4 items-start">
          {/* Order Cart & Payment Controls */}
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 space-y-3.5 no-print">
            <div className="flex items-center justify-between border-b border-[#F1ECE4] dark:border-[#2A201A] pb-2.5">
              <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Counter Order')}</h3>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setCart([]);
                    if (recentReceipts.length > 0) setSlipMode('receipt');
                  }}
                  className="text-xs text-[#B91C1C] dark:text-[#F87171] hover:underline"
                >
                  {t('Clear Cart')}
                </button>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Customer Account')}</label>
              <select
                value={customerId}
                onChange={(e) => setCustomerId(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
              >
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.customer_type}) {c.loyalty_points > 0 ? `· ${c.loyalty_points} pts` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="max-h-56 overflow-y-auto divide-y divide-[#F4EFE8] dark:divide-[#2A201A]">
              {cart.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                  {t('Tap a product image or scan a barcode to start a sale.')}
                </div>
              ) : (
                cart.map((item) => (
                  <div key={item.productId} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-[#1F1713] dark:text-[#F5EFE6] truncate">{t(item.name)}</div>
                      <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] font-mono-num">
                        {item.unitPrice.toLocaleString()} ETB × {item.qty} {item.unit}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setCart((prev) =>
                            prev
                              .map((x) => (x.productId === item.productId ? { ...x, qty: Number((x.qty - 1).toFixed(2)) } : x))
                              .filter((x) => x.qty > 0)
                          )
                        }
                        className="p-1 rounded border border-[#E8E2D9] dark:border-[#332720] hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="font-mono-num text-xs w-7 text-center">{item.qty}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setCart((prev) =>
                            prev.map((x) =>
                              x.productId === item.productId && x.qty + 1 <= x.maxStock
                                ? { ...x, qty: Number((x.qty + 1).toFixed(2)) }
                                : x
                            )
                          )
                        }
                        className="p-1 rounded border border-[#E8E2D9] dark:border-[#332720] hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setCart((prev) => prev.filter((x) => x.productId !== item.productId))}
                        className="p-1 text-[#B91C1C] dark:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#2B1414] rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="border-t border-[#F1ECE4] dark:border-[#2A201A] pt-3 space-y-2 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Discount (ETB)')}</label>
                  <input
                    type="number"
                    min={0}
                    value={discountAmount}
                    onChange={(e) => setDiscountAmount(Math.max(0, Number(e.target.value)))}
                    className="w-full px-2.5 py-1.5 bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                  />
                </div>
                {discountAmount > 500 && (
                  <div>
                    <label className="block text-[11px] text-[#B45309] dark:text-[#FBBF24] mb-1">Manager Auth Code</label>
                    <input
                      type="text"
                      value={authCode}
                      onChange={(e) => setAuthCode(e.target.value)}
                      placeholder="FIKIR-AUTH"
                      className="w-full px-2.5 py-1.5 bg-[#FAF8F5] dark:bg-[#241C17] border border-[#F59E0B] rounded-lg font-mono-num"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Payment Method')}</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {['Cash', 'Card', 'Mobile (Telebirr)', 'Bank Transfer', 'Split', 'Credit'].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setPaymentMethod(m)}
                      className={`px-2 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                        paymentMethod === m
                          ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white border-[#4A2C1D] dark:border-[#B47B2B]'
                          : 'bg-[#FAF8F5] dark:bg-[#241C17] text-[#1F1713] dark:text-[#F5EFE6] border-[#E8E2D9] dark:border-[#332720]'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              {paymentMethod === 'Split' && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">Cash Portion</label>
                    <input
                      type="number"
                      value={splitCash}
                      onChange={(e) => setSplitCash(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">Digital / Card</label>
                    <input
                      type="number"
                      value={splitDigital}
                      onChange={(e) => setSplitDigital(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                    />
                  </div>
                </div>
              )}

              <div className="pt-2 space-y-1 border-t border-[#F1ECE4] dark:border-[#2A201A]">
                <div className="flex justify-between text-[#6B5E53] dark:text-[#B5A89B]">
                  <span>{t('Subtotal')}</span>
                  <span className="font-mono-num">{formatETB(subtotal)}</span>
                </div>
                <div className="flex justify-between text-[#6B5E53] dark:text-[#B5A89B]">
                  <span>{t('Ethiopian VAT (15% / Exempt)')}</span>
                  <span className="font-mono-num">{formatETB(taxTotal)}</span>
                </div>
                {discountAmount > 0 && (
                  <div className="flex justify-between text-[#B45309] dark:text-[#FBBF24]">
                    <span>{t('Discount')}</span>
                    <span className="font-mono-num">-{formatETB(discountAmount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-base font-bold text-[#1F1713] dark:text-[#F5EFE6] pt-1">
                  <span>{t('Total Due')}</span>
                  <span className="font-mono-num">{formatETB(grandTotal)}</span>
                </div>
              </div>

              <button
                type="button"
                disabled={cart.length === 0}
                onClick={handleCheckout}
                className="w-full py-2.5 bg-[#B47B2B] hover:bg-[#9C6820] text-white font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-40"
              >
                <CreditCard className="w-4 h-4" />
                <span>{t('Complete Sale & Issue Slip')}</span>
              </button>
            </div>
          </div>

          {/* Right Side of Screen: Persistent Bill Slip with QR Code */}
          <div className="space-y-2.5 xl:sticky xl:top-20">
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3 space-y-2 no-print">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                  <ReceiptText className="w-3.5 h-3.5 text-[#B47B2B]" />
                  <span>{t('Bill Slip')}</span>
                </div>
                {draftSlip && (
                  <div className="flex items-center gap-1 bg-[#FAF8F5] dark:bg-[#241C17] p-0.5 rounded-lg border border-[#E8E2D9] dark:border-[#332720]">
                    <button
                      type="button"
                      onClick={() => setSlipMode('draft')}
                      className={`px-2 py-0.5 text-[11px] rounded font-medium transition-colors ${
                        slipMode === 'draft' ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white' : 'text-[#6B5E53] dark:text-[#B5A89B]'
                      }`}
                    >
                      {t('Live Draft')}
                    </button>
                    {recentReceipts.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSlipMode('receipt')}
                        className={`px-2 py-0.5 text-[11px] rounded font-medium transition-colors ${
                          slipMode === 'receipt' ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white' : 'text-[#6B5E53] dark:text-[#B5A89B]'
                        }`}
                      >
                        {t('Last Receipt')}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {recentReceipts.length > 0 && (
                <div>
                  <select
                    aria-label="Select Receipt"
                    value={selectedReceiptNo}
                    onChange={(e) => {
                      setSelectedReceiptNo(e.target.value);
                      setSlipMode('receipt');
                    }}
                    className="w-full px-2.5 py-1.5 text-[11px] bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]"
                  >
                    {recentReceipts.map((r) => (
                      <option key={r.receiptNo} value={r.receiptNo}>
                        {r.receiptNo} · {r.totalAmount.toLocaleString()} ETB ({r.status})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <ReceiptBillSlip
              slip={displayedSlip}
              onPrint={displayedSlip ? () => window.print() : undefined}
              compact
            />
          </div>
        </div>
      </div>

      {/* Weight-Based Quantity Modal */}
      {weightPrompt && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 no-print">
          <div className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-sm space-y-4">
            <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">Weight / Custom Quantity: {weightPrompt.name}</h3>
            <div>
              <label className="block text-xs text-[#6B5E53] dark:text-[#B5A89B] mb-1">Quantity ({weightPrompt.unit})</label>
              <input
                type="number"
                step="0.25"
                min="0.25"
                value={weightVal}
                onChange={(e) => setWeightVal(e.target.value)}
                className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setWeightPrompt(null)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">{t('Cancel')}</button>
              <button
                type="button"
                onClick={() => {
                  const p = weightPrompt;
                  setWeightPrompt(null);
                  addToCart(p, Math.max(0.25, Number(weightVal)));
                }}
                className="px-4 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg"
              >
                {t('Add')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Open / Close Shift Modal */}
      {shiftModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 no-print">
          <form onSubmit={handleShiftSubmit} className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-sm space-y-4">
            <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
              {shiftModal === 'open' ? t('Open Cashier Shift') : t('Close & Reconcile Shift')}
            </h3>
            {shiftModal === 'open' && cashierEmployees.length > 0 && (
              <div>
                <label className="block text-xs text-[#6B5E53] dark:text-[#B5A89B] mb-1">
                  {t('Cashier Name (Employee List)')}
                </label>
                <select
                  value={shiftCashierEmpId}
                  onChange={(e) => setShiftCashierEmpId(e.target.value)}
                  className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-xs bg-[#FAF8F5] dark:bg-[#241C17]"
                >
                  {cashierEmployees.map((emp) => (
                    <option key={emp.id} value={String(emp.id)}>
                      {lang === 'am' && emp.full_name_am ? emp.full_name_am : emp.full_name} ({emp.emp_code} · {t(emp.position)})
                    </option>
                  ))}
                </select>
              </div>
            )}
            {shiftModal === 'open' && cashierEmployees.length === 0 && user.role_slug !== 'pos_cashier' && staffList.length > 0 && (
              <div>
                <label className="block text-xs text-[#6B5E53] dark:text-[#B5A89B] mb-1">
                  {t('Assign Staff / Salesperson')}
                </label>
                <select
                  value={shiftStaffId}
                  onChange={(e) => setShiftStaffId(e.target.value)}
                  className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-xs bg-[#FAF8F5] dark:bg-[#241C17]"
                >
                  {staffList.map((st) => (
                    <option key={st.id} value={String(st.id)}>
                      {st.full_name} ({st.role_name})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs text-[#6B5E53] dark:text-[#B5A89B] mb-1">
                {shiftModal === 'open' ? 'Opening Cash Drawer Float (ETB)' : 'Counted Cash in Drawer (ETB)'}
              </label>
              <input
                type="number"
                value={shiftCash}
                onChange={(e) => setShiftCash(e.target.value)}
                className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-sm"
                required
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShiftModal(null)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">{t('Cancel')}</button>
              <button type="submit" className="px-4 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg">{t('Confirm')}</button>
            </div>
          </form>
        </div>
      )}

      {/* POS Daily Sales Report, X-Report & Z-Report Modal */}
      <PosReportsModal
        open={reportsOpen}
        onClose={() => setReportsOpen(false)}
        branchId={branchId}
        branchName={activeBranchName}
        user={user}
        shop={shopInfo}
        activeShift={activeShift}
        onShiftChanged={() => {
          loadCatalog(branchId, true).catch(() => {});
        }}
        onPrintReport={(report) => setPrintReport(report)}
      />

      {/* Live Print Preview & Connected Printer Selector Modal */}
      <ReportPrintModal
        report={printReport}
        shop={shopInfo}
        userName={user.full_name}
        onClose={() => setPrintReport(null)}
      />

      {/* 1D Barcode Scanner Modal */}
      <BarcodeScannerModal
        open={scannerOpen}
        products={catalog}
        onClose={() => setScannerOpen(false)}
        onDetected={(code) => processBarcodeValue(code)}
      />

      {/* POS Station & Credit Client Delivery & Receiving Modal */}
      {deliveryOpen && (
        <div className="fixed inset-0 bg-black/55 z-50 flex items-center justify-center p-4 overflow-y-auto no-print">
          <div className="bg-[#FAF8F5] dark:bg-[#120E0C] border border-[#E8E2D9] dark:border-[#332720] rounded-xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden my-2">
            <div className="px-4 py-3 border-b border-[#E8E2D9] dark:border-[#332720] bg-white dark:bg-[#1B1512] flex items-center justify-between">
              <div className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                {t('POS Station Delivery & Receiving')} · {activeBranchName}
              </div>
              <button
                type="button"
                onClick={() => setDeliveryOpen(false)}
                className="p-1.5 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto flex-1">
              <DeliveryReceivingPanel
                user={user}
                defaultTarget="POS"
                title={t('Delivery & Receiving for All POS Stations & Credit Clients')}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
