import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Check,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Factory,
  KeyRound,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
  Truck,
  UserPen,
  X,
} from 'lucide-react';
import { apiFetch } from '../api.ts';
import { usePreferences } from '../i18n.tsx';
import { exportRowsToCSV, formatETB, hasModuleAccess, type AuthUser } from '../types.ts';
import { downloadDeliveryHandoverPdf } from '../utils/deliveryHandoverPdf.ts';
import { DeliveryReceivingPanel } from './DeliveryReceivingPanel.tsx';

type TabId = 'orders' | 'production' | 'delivery_receiving' | 'clients';

const DELIVERY_STATUS_OPTIONS = [
  'Pending',
  'Confirmed / In Production',
  'Ready for Delivery',
  'Delivered',
  'Cancelled',
] as const;

export function CreditOrdersView({ user }: { user: AuthUser }) {
  const { t } = usePreferences();
  const [tab, setTab] = useState<TabId>('orders');
  const [orders, setOrders] = useState<any[]>([]);
  const [clients, setClients] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');

  // Filters
  const [search, setSearch] = useState('');
  const [deliveryFilter, setDeliveryFilter] = useState('all');
  const [paymentFilter, setPaymentFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');
  const [summaryDate, setSummaryDate] = useState('');
  const [expandedOrderId, setExpandedOrderId] = useState<number | null>(null);

  // Credentials UI
  const [visiblePasswords, setVisiblePasswords] = useState<Record<number, boolean>>({});
  const [copiedKey, setCopiedKey] = useState('');

  // Modals
  const [showNewOrder, setShowNewOrder] = useState(false);
  const [newOrderForm, setNewOrderForm] = useState({
    customerId: '',
    branchId: '',
    deliveryDate: new Date().toISOString().slice(0, 10),
    notes: '',
  });
  const [newOrderItems, setNewOrderItems] = useState<Array<{ productId: string; qty: string }>>([
    { productId: '', qty: '10' },
  ]);

  const [payModal, setPayModal] = useState<any>(null);
  const [payForm, setPayForm] = useState({
    amount: '',
    paymentMethod: 'Bank Transfer',
    paymentAccountCode: '1010',
    referenceNo: '',
    notes: '',
  });

  const [profileModal, setProfileModal] = useState<any>(null);
  const [profileForm, setProfileForm] = useState({
    name: '',
    tinNumber: '',
    contactPerson: '',
    phone: '',
    email: '',
    address: '',
    creditLimit: '50000',
    isCreditClient: true,
    portalEnabled: true,
  });

  const canCreate = hasModuleAccess(user, 'credit_orders', 'create');
  const canEdit = hasModuleAccess(user, 'credit_orders', 'edit');
  const canApprovePayment = hasModuleAccess(user, 'credit_orders', 'approve');
  const canEditCustomers = hasModuleAccess(user, 'customers', 'edit');

  const portalUrl = typeof window !== 'undefined' ? `${window.location.origin}/client-portal` : '/client-portal';

  const loadAll = async (overrideSummaryDate?: string) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (deliveryFilter !== 'all') qs.set('deliveryStatus', deliveryFilter);
      if (paymentFilter !== 'all') qs.set('paymentStatus', paymentFilter);
      if (dateFilter) qs.set('deliveryDate', dateFilter);
      if (search.trim()) qs.set('search', search.trim());

      const sumDate = overrideSummaryDate !== undefined ? overrideSummaryDate : summaryDate;
      const sumQs = sumDate ? `?date=${encodeURIComponent(sumDate)}` : '';

      const [oList, cList, pList, bList, sum] = await Promise.all([
        apiFetch<any[]>(`/api/credit-orders${qs.toString() ? `?${qs.toString()}` : ''}`),
        apiFetch<any[]>('/api/customers'),
        apiFetch<any[]>('/api/products'),
        apiFetch<any[]>('/api/branches'),
        apiFetch<any>(`/api/credit-orders/production-summary${sumQs}`).catch(() => null),
      ]);
      setOrders(Array.isArray(oList) ? oList : []);
      setClients(Array.isArray(cList) ? cList : []);
      const finGoods = (Array.isArray(pList) ? pList : []).filter((p) => p.product_type === 'Finished Good' && p.is_active);
      setProducts(finGoods);
      setBranches(Array.isArray(bList) ? bList : []);
      setSummary(sum);

      const creditList = (Array.isArray(cList) ? cList : []).filter((c) => c.is_credit_client);
      setNewOrderForm((prev) => ({
        ...prev,
        customerId: prev.customerId || (creditList[0] ? String(creditList[0].id) : ''),
        branchId: prev.branchId || (bList[0] ? String(bList[0].id) : String(user.branch_id || 1)),
      }));
      setNewOrderItems((prev) => {
        if (prev.length === 1 && !prev[0].productId && finGoods[0]) {
          return [{ productId: String(finGoods[0].id), qty: '10' }];
        }
        return prev;
      });
    } catch (e: any) {
      setError(e?.message || 'Failed to load credit orders.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [deliveryFilter, paymentFilter, dateFilter]);

  const creditClients = useMemo(
    () => clients.filter((c) => c.is_credit_client || c.customer_type === 'Credit Client'),
    [clients]
  );

  const kpis = useMemo(() => {
    const activeOrders = orders.filter((o) => o.delivery_status !== 'Cancelled');
    const totalOrderedValue = activeOrders.reduce((s, o) => s + Number(o.total_amount || 0), 0);
    const totalCollected = activeOrders.reduce((s, o) => s + Number(o.paid_amount || 0), 0);
    const deliveredUnpaid = activeOrders
      .filter((o) => o.delivery_status === 'Delivered')
      .reduce((s, o) => s + Number(o.remaining_amount || 0), 0);
    return {
      clientCount: creditClients.length,
      activeOrderCount: activeOrders.length,
      totalOrderedValue,
      totalCollected,
      deliveredUnpaid,
    };
  }, [orders, creditClients]);

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((k) => (k === key ? '' : k)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDeliveryChange = async (order: any, nextStatus: string) => {
    setError('');
    setOkMsg('');
    try {
      await apiFetch(`/api/credit-orders/${order.id}/delivery`, {
        method: 'PATCH',
        body: JSON.stringify({ deliveryStatus: nextStatus }),
      });
      setOkMsg(`Order ${order.order_no} updated to "${nextStatus}".`);
      await loadAll();
    } catch (e: any) {
      setError(e?.message || 'Failed to update delivery status.');
    }
  };

  const openPaymentModal = (order: any) => {
    setPayModal(order);
    setPayForm({
      amount: String(order.remaining_amount || ''),
      paymentMethod: 'Bank Transfer',
      paymentAccountCode: '1010',
      referenceNo: '',
      notes: '',
    });
  };

  const submitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModal) return;
    setError('');
    setOkMsg('');
    try {
      const updated = await apiFetch<any>(`/api/credit-orders/${payModal.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          amount: Number(payForm.amount),
          paymentMethod: payForm.paymentMethod,
          paymentAccountCode: payForm.paymentAccountCode,
          referenceNo: payForm.referenceNo,
          notes: payForm.notes,
        }),
      });
      setPayModal(null);
      setOkMsg(`Payment recorded for ${updated.order_no}. Status: ${updated.payment_status} (Remaining: ${formatETB(updated.remaining_amount)}).`);
      await loadAll();
    } catch (e: any) {
      setError(e?.message || 'Failed to submit payment.');
    }
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setOkMsg('');
    try {
      const created = await apiFetch<any>('/api/credit-orders', {
        method: 'POST',
        body: JSON.stringify({
          customerId: Number(newOrderForm.customerId),
          branchId: newOrderForm.branchId ? Number(newOrderForm.branchId) : null,
          deliveryDate: newOrderForm.deliveryDate,
          notes: newOrderForm.notes,
          items: newOrderItems
            .filter((it) => it.productId && Number(it.qty) > 0)
            .map((it) => ({ productId: Number(it.productId), qty: Number(it.qty) })),
        }),
      });
      setShowNewOrder(false);
      setNewOrderForm((prev) => ({ ...prev, notes: '' }));
      setNewOrderItems([{ productId: products[0] ? String(products[0].id) : '', qty: '10' }]);
      setOkMsg(`Created credit order ${created.order_no} (${formatETB(created.total_amount)}).`);
      await loadAll();
    } catch (e: any) {
      setError(e?.message || 'Failed to create credit order.');
    }
  };

  const openProfileModal = (client: any) => {
    setProfileModal(client);
    setProfileForm({
      name: client.name || '',
      tinNumber: client.tin_number || '',
      contactPerson: client.contact_person || '',
      phone: client.phone || '',
      email: client.email || '',
      address: client.address || '',
      creditLimit: String(client.credit_limit ?? 50000),
      isCreditClient: Boolean(client.is_credit_client),
      portalEnabled: client.portal_enabled !== false,
    });
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileModal) return;
    setError('');
    setOkMsg('');
    try {
      await apiFetch(`/api/customers/${profileModal.id}/profile`, {
        method: 'PUT',
        body: JSON.stringify({
          ...profileForm,
          creditLimit: Number(profileForm.creditLimit || 0),
        }),
      });
      setProfileModal(null);
      setOkMsg(`Profile updated for ${profileForm.name}.`);
      await loadAll();
    } catch (e: any) {
      setError(e?.message || 'Failed to save client profile.');
    }
  };

  const resetPortalPassword = async (client: any) => {
    setError('');
    setOkMsg('');
    try {
      const res = await apiFetch<any>(`/api/customers/${client.id}/portal-credentials`, { method: 'POST' });
      setVisiblePasswords((prev) => ({ ...prev, [client.id]: true }));
      setOkMsg(`Portal password reset for ${res.name} (Username: ${res.portal_username} · Password: ${res.portal_password}).`);
      await loadAll();
    } catch (e: any) {
      setError(e?.message || 'Failed to reset portal password.');
    }
  };

  const deliveryBadge = (status: string) => {
    if (status === 'Delivered') return 'bg-[#DCFCE7] text-[#15803D] dark:bg-[#112618] dark:text-[#86EFAC]';
    if (status === 'Ready for Delivery') return 'bg-[#DBEAFE] text-[#1D4ED8] dark:bg-[#172554] dark:text-[#93C5FD]';
    if (status === 'Confirmed / In Production') return 'bg-[#FEF3C7] text-[#92400E] dark:bg-[#2A2110] dark:text-[#FDE68A]';
    if (status === 'Cancelled') return 'bg-[#FEE2E2] text-[#B91C1C] dark:bg-[#2B1414] dark:text-[#FCA5A5]';
    return 'bg-[#F3EFEA] text-[#4A2C1D] dark:bg-[#2A201A] dark:text-[#E5B966]';
  };

  const paymentBadge = (status: string) => {
    if (status === 'Paid') return 'bg-[#DCFCE7] text-[#15803D] dark:bg-[#112618] dark:text-[#86EFAC]';
    if (status === 'Partial') return 'bg-[#FEF3C7] text-[#92400E] dark:bg-[#2A2110] dark:text-[#FDE68A]';
    return 'bg-[#FEE2E2] text-[#B91C1C] dark:bg-[#2B1414] dark:text-[#FCA5A5]';
  };

  const printCreditOrderSignOff = (o: any) => {
    downloadDeliveryHandoverPdf({
      kind: 'CREDIT_CLIENT',
      docNumber: o.order_no || `ORD-${o.id}`,
      date: o.delivery_date || new Date().toISOString().slice(0, 10),
      status: o.delivery_status || 'Pending',
      originName: o.branch_name || 'Central Bakery Dispatch',
      destinationTitle: o.customer_name || 'B2B Client',
      destinationCode: o.customer_code || undefined,
      destinationSub: o.tin_number ? `TIN ${o.tin_number}` : undefined,
      destinationContact: o.contact_person || undefined,
      destinationPhone: o.customer_phone || undefined,
      destinationAddress: o.customer_address || undefined,
      notes: o.notes || undefined,
      totalAmount: Number(o.total_amount || 0),
      items: (o.items || []).map((it: any) => ({
        description: it.product_name,
        unit: it.unit || 'pcs',
        qtyDispatched: Number(it.qty || 0),
        unitPrice: Number(it.unit_price || 0),
        lineTotal: Number(it.line_total || 0),
      })),
    });
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
            {t('B2B Credit Orders & Client Portal')}
          </h2>
          <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
            Track finished goods credit orders, bakery production demand, delivery status, payments, and client TIN profiles.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => copyText(portalUrl, 'portal-url')}
            className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5"
          >
            {copiedKey === 'portal-url' ? <Check className="w-3.5 h-3.5 text-[#15803D]" /> : <Copy className="w-3.5 h-3.5 text-[#B47B2B]" />}
            {copiedKey === 'portal-url' ? 'Portal URL Copied' : 'Copy Portal URL'}
          </button>
          <a
            href="/client-portal"
            className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5 text-[#4A2C1D] dark:text-[#E5B966]"
          >
            <ExternalLink className="w-3.5 h-3.5" /> Open Client Portal
          </a>
          {canCreate && (
            <button
              type="button"
              onClick={() => setShowNewOrder(true)}
              className="px-3.5 py-1.5 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> New Credit Order
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">Credit Clients</div>
          <div className="font-mono-num text-lg font-bold text-[#1F1713] dark:text-[#F5EFE6] mt-0.5">{kpis.clientCount}</div>
        </div>
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">Active Orders</div>
          <div className="font-mono-num text-lg font-bold text-[#4A2C1D] dark:text-[#D9A441] mt-0.5">{kpis.activeOrderCount}</div>
        </div>
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">Total Ordered Value</div>
          <div className="font-mono-num text-base font-bold text-[#1F1713] dark:text-[#F5EFE6] mt-0.5">{formatETB(kpis.totalOrderedValue)}</div>
        </div>
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">Delivered Unpaid AR</div>
          <div className="font-mono-num text-base font-bold text-[#B91C1C] dark:text-[#FCA5A5] mt-0.5">{formatETB(kpis.deliveredUnpaid)}</div>
        </div>
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5 col-span-2 md:col-span-1">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">Total Collected</div>
          <div className="font-mono-num text-base font-bold text-[#15803D] dark:text-[#4ADE80] mt-0.5">{formatETB(kpis.totalCollected)}</div>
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

      {/* Tabs */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setTab('orders')}
          className={`px-4 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 ${
            tab === 'orders'
              ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
              : 'bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720]'
          }`}
        >
          <CreditCard className="w-3.5 h-3.5" /> Orders &amp; Payments ({orders.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('production')}
          className={`px-4 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 ${
            tab === 'production'
              ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
              : 'bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720]'
          }`}
        >
          <Factory className="w-3.5 h-3.5" /> Production Demand ({summary?.totalUnitsOrdered || 0} units)
        </button>
        <button
          type="button"
          onClick={() => setTab('delivery_receiving')}
          className={`px-4 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 ${
            tab === 'delivery_receiving'
              ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
              : 'bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720]'
          }`}
        >
          <Truck className="w-3.5 h-3.5" /> {t('Delivery & Receiving')}
        </button>
        <button
          type="button"
          onClick={() => setTab('clients')}
          className={`px-4 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 ${
            tab === 'clients'
              ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
              : 'bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720]'
          }`}
        >
          <Building2 className="w-3.5 h-3.5" /> Client Profiles &amp; Portal Access ({creditClients.length})
        </button>
      </div>

      {/* TAB 1: ORDERS & PAYMENTS */}
      {tab === 'orders' && (
        <div className="space-y-3">
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') loadAll(); }}
              placeholder="Search order #, client, TIN, contact..."
              className="flex-1 min-w-[180px] px-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
            />
            <select
              value={deliveryFilter}
              onChange={(e) => setDeliveryFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
            >
              <option value="all">All Delivery Statuses</option>
              {DELIVERY_STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
            >
              <option value="all">All Payment Statuses</option>
              <option value="Unpaid">Unpaid</option>
              <option value="Partial">Partial</option>
              <option value="Paid">Paid</option>
            </select>
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
            />
            <button
              type="button"
              onClick={() => loadAll()}
              className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg inline-flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Filter
            </button>
            <button
              type="button"
              onClick={() =>
                exportRowsToCSV(
                  'fikir-credit-orders.csv',
                  orders.map((o) => ({
                    OrderNo: o.order_no,
                    Client: o.customer_name,
                    TIN: o.tin_number || '',
                    ContactPerson: o.contact_person || '',
                    Phone: o.customer_phone || '',
                    DeliveryDate: o.delivery_date,
                    DeliveryStatus: o.delivery_status,
                    PaymentStatus: o.payment_status,
                    TotalETB: o.total_amount,
                    PaidETB: o.paid_amount,
                    RemainingETB: o.remaining_amount,
                    Items: (o.items || []).map((i: any) => `${i.product_name} x${i.qty} ${i.unit}`).join('; '),
                  }))
                )
              }
              disabled={orders.length === 0}
              className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg inline-flex items-center gap-1 disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" /> Export CSV
            </button>
          </div>

          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-b border-[#E8E2D9] dark:border-[#332720]">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Order / Date</th>
                  <th className="text-left px-4 py-3 font-semibold">Client / TIN / Contact</th>
                  <th className="text-left px-4 py-3 font-semibold">Items</th>
                  <th className="text-right px-4 py-3 font-semibold">Total / Paid / Rem.</th>
                  <th className="text-left px-4 py-3 font-semibold">Delivery</th>
                  <th className="text-left px-4 py-3 font-semibold">Payment</th>
                  <th className="text-right px-4 py-3 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                {loading && orders.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-[#6B5E53]">Loading credit orders...</td>
                  </tr>
                ) : orders.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-[#6B5E53]">
                      No credit orders yet. Clients can sign in at <span className="font-mono-num">/client-portal</span> to place orders, or click &ldquo;New Credit Order&rdquo;.
                    </td>
                  </tr>
                ) : (
                  orders.map((o) => {
                    const isOpen = expandedOrderId === o.id;
                    return (
                      <React.Fragment key={o.id}>
                        <tr className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17] align-top">
                          <td className="px-4 py-3">
                            <button
                              type="button"
                              onClick={() => setExpandedOrderId(isOpen ? null : o.id)}
                              className="font-mono-num font-bold text-[#4A2C1D] dark:text-[#D9A441] hover:underline"
                            >
                              {o.order_no}
                            </button>
                            <div className="text-[11px] font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">
                              Due: {o.delivery_date}
                            </div>
                            <div className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B]">Via {o.submitted_via}</div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{o.customer_name}</div>
                            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] font-mono-num">
                              TIN: {o.tin_number || 'Pending'}
                            </div>
                            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                              {o.contact_person || 'No contact'} · {o.customer_phone || '—'}
                            </div>
                          </td>
                          <td className="px-4 py-3 max-w-[220px]">
                            <div className="space-y-0.5 text-[11px]">
                              {(o.items || []).slice(0, 3).map((it: any) => (
                                <div key={it.id} className="truncate font-mono-num">
                                  {it.product_name} × {it.qty} {it.unit}
                                </div>
                              ))}
                              {(o.items || []).length > 3 && (
                                <div className="text-[#B47B2B]">+{o.items.length - 3} more items</div>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono-num whitespace-nowrap">
                            <div className="font-semibold">{formatETB(o.total_amount)}</div>
                            <div className="text-[11px] text-[#15803D] dark:text-[#4ADE80]">Paid: {formatETB(o.paid_amount)}</div>
                            {o.remaining_amount > 0 && (
                              <div className="text-[11px] text-[#B91C1C] dark:text-[#FCA5A5]">Rem: {formatETB(o.remaining_amount)}</div>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {canEdit && o.delivery_status !== 'Cancelled' ? (
                              <select
                                value={o.delivery_status}
                                onChange={(e) => handleDeliveryChange(o, e.target.value)}
                                className={`px-2 py-1 rounded-lg text-[11px] font-semibold border-0 cursor-pointer ${deliveryBadge(o.delivery_status)}`}
                              >
                                {DELIVERY_STATUS_OPTIONS.map((st) => (
                                  <option key={st} value={st} className="bg-white text-[#1F1713] dark:bg-[#1B1512] dark:text-[#F5EFE6]">
                                    {st}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span className={`px-2 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap ${deliveryBadge(o.delivery_status)}`}>
                                {o.delivery_status}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <span className={`px-2 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap ${paymentBadge(o.payment_status)}`}>
                              {o.payment_status}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                            {canApprovePayment && o.delivery_status !== 'Cancelled' && o.remaining_amount > 0 && (
                              <button
                                type="button"
                                onClick={() => openPaymentModal(o)}
                                className="px-2.5 py-1.5 text-[11px] font-semibold bg-[#15803D] hover:bg-[#166534] text-white rounded-lg inline-flex items-center gap-1"
                              >
                                <CreditCard className="w-3 h-3" /> Submit Payment
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => printCreditOrderSignOff(o)}
                              className="px-2 py-1.5 text-[11px] font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1 text-[#4A2C1D] dark:text-[#E5B966]"
                              title="Download printable Delivery & Receiver Sign-Off PDF"
                            >
                              <Printer className="w-3 h-3" /> Sign-Off PDF
                            </button>
                            <button
                              type="button"
                              onClick={() => setExpandedOrderId(isOpen ? null : o.id)}
                              className="px-2 py-1.5 text-[11px] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                            >
                              {isOpen ? 'Hide' : 'Details'}
                            </button>
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className="bg-[#FAF8F5] dark:bg-[#16110E]">
                            <td colSpan={7} className="px-6 py-4">
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                                <div>
                                  <div className="font-semibold text-[#4A2C1D] dark:text-[#E5B966] mb-1.5">Full Order Lines</div>
                                  <div className="space-y-1">
                                    {(o.items || []).map((it: any) => (
                                      <div key={it.id} className="flex justify-between font-mono-num">
                                        <span>{it.product_name} ({it.qty} {it.unit} @ {formatETB(it.unit_price)})</span>
                                        <span className="font-semibold">{formatETB(it.line_total)}</span>
                                      </div>
                                    ))}
                                  </div>
                                  {o.notes && <div className="mt-2 text-[11px] text-[#6B5E53]">Notes: {o.notes}</div>}
                                </div>
                                <div>
                                  <div className="font-semibold text-[#4A2C1D] dark:text-[#E5B966] mb-1.5">Payment History</div>
                                  {(o.payments || []).length === 0 ? (
                                    <div className="text-[11px] text-[#6B5E53]">No payments submitted yet.</div>
                                  ) : (
                                    <div className="space-y-1.5">
                                      {(o.payments || []).map((p: any) => (
                                        <div key={p.id} className="flex justify-between gap-2 text-[11px] border-b border-[#E8E2D9] dark:border-[#2A201A] pb-1">
                                          <div>
                                            <div className="font-medium">{p.payment_method}{p.reference_no ? ` · Ref: ${p.reference_no}` : ''}</div>
                                            <div className="text-[#6B5E53]">By {p.recorded_by_name} · {p.paid_at}</div>
                                          </div>
                                          <div className="font-mono-num font-bold text-[#15803D] dark:text-[#4ADE80] shrink-0">
                                            {formatETB(p.amount)}
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: PRODUCTION DEMAND SUMMARY */}
      {tab === 'production' && (
        <div className="space-y-3">
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                Total Production Demand from B2B Credit Orders
              </h3>
              <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                Aggregates all Pending, In Production, and Ready orders so bakers know exact total quantities to produce.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={summaryDate}
                onChange={(e) => { setSummaryDate(e.target.value); loadAll(e.target.value); }}
                className="px-2.5 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
              />
              {summaryDate && (
                <button
                  type="button"
                  onClick={() => { setSummaryDate(''); loadAll(''); }}
                  className="px-2.5 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                >
                  All Dates
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  exportRowsToCSV(
                    `production-demand-${summaryDate || 'all'}.csv`,
                    (summary?.products || []).map((p: any) => ({
                      Product: p.product_name,
                      Category: p.category_name,
                      TotalQtyToProduce: p.total_qty,
                      Unit: p.unit,
                      PendingQty: p.pending_qty,
                      InProductionQty: p.in_production_qty,
                      ReadyQty: p.ready_qty,
                      OrderCount: p.order_count,
                      ValueETB: p.total_value,
                      Clients: (p.clients || []).map((c: any) => `${c.customer_name} (${c.qty})`).join('; '),
                    }))
                  )
                }
                disabled={!summary?.products?.length}
                className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg inline-flex items-center gap-1 disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" /> Export Demand CSV
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-b border-[#E8E2D9] dark:border-[#332720]">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Finished Good</th>
                  <th className="text-right px-4 py-3 font-semibold">Pending</th>
                  <th className="text-right px-4 py-3 font-semibold">In Production</th>
                  <th className="text-right px-4 py-3 font-semibold">Ready</th>
                  <th className="text-right px-4 py-3 font-semibold">Total to Bake</th>
                  <th className="text-right px-4 py-3 font-semibold">Value</th>
                  <th className="text-left px-4 py-3 font-semibold">Client Breakdown</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                {!summary?.products?.length ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-[#6B5E53]">
                      No open B2B credit order demand for this date.
                    </td>
                  </tr>
                ) : (
                  summary.products.map((p: any) => (
                    <tr key={p.product_id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17] align-top">
                      <td className="px-4 py-3">
                        <div className="font-semibold">{p.product_name}</div>
                        <div className="text-[11px] text-[#6B5E53]">{p.category_name} · {p.order_count} order(s)</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num">{p.pending_qty} {p.unit}</td>
                      <td className="px-4 py-3 text-right font-mono-num text-[#B45309] dark:text-[#FBBF24]">{p.in_production_qty} {p.unit}</td>
                      <td className="px-4 py-3 text-right font-mono-num text-[#1D4ED8] dark:text-[#93C5FD]">{p.ready_qty} {p.unit}</td>
                      <td className="px-4 py-3 text-right font-mono-num font-bold text-[#4A2C1D] dark:text-[#D9A441]">{p.total_qty} {p.unit}</td>
                      <td className="px-4 py-3 text-right font-mono-num">{formatETB(p.total_value)}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {(p.clients || []).map((c: any, idx: number) => (
                            <span
                              key={`${c.order_no}-${idx}`}
                              className="px-2 py-0.5 rounded bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] text-[11px]"
                            >
                              {c.customer_name}: <strong className="font-mono-num">{c.qty}</strong>
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: CLIENT PROFILES & PORTAL ACCESS */}
      {tab === 'clients' && (
        <div className="space-y-3">
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                Credit Client Profiles &amp; Portal Credentials
              </h3>
              <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                Share each client&apos;s username, password, and <span className="font-mono-num">/client-portal</span> URL so they can submit their TIN profile and place orders.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                exportRowsToCSV(
                  'fikir-credit-client-portal-logins.csv',
                  creditClients.map((c) => ({
                    Code: c.code,
                    ClientName: c.name,
                    TIN: c.tin_number || '',
                    ContactPerson: c.contact_person || '',
                    Phone: c.phone || '',
                    CreditLimitETB: c.credit_limit,
                    DeliveredBalanceETB: c.balance,
                    PendingOrdersETB: c.pending_orders_total || 0,
                    PortalURL: portalUrl,
                    PortalUsername: c.portal_username || '',
                    PortalPassword: c.portal_password || '(hidden)',
                  }))
                )
              }
              disabled={creditClients.length === 0}
              className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> Export Credentials CSV
            </button>
          </div>

          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-b border-[#E8E2D9] dark:border-[#332720]">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Client</th>
                  <th className="text-left px-4 py-3 font-semibold">TIN / Contact / Phone</th>
                  <th className="text-right px-4 py-3 font-semibold">Credit Limit</th>
                  <th className="text-right px-4 py-3 font-semibold">Pending / Balance</th>
                  <th className="text-left px-4 py-3 font-semibold">Portal Login</th>
                  <th className="text-right px-4 py-3 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                {creditClients.map((c) => {
                  const pwVisible = Boolean(visiblePasswords[c.id]);
                  const profileDone = Boolean(c.tin_number && c.contact_person && c.phone);
                  return (
                    <tr key={c.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17] align-top">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{c.name}</div>
                        <div className="text-[11px] font-mono-num text-[#6B5E53]">{c.code} · {c.credit_order_count || 0} orders</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono-num">TIN: {c.tin_number || '—'}</span>
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${profileDone ? 'bg-[#DCFCE7] text-[#15803D] dark:bg-[#112618] dark:text-[#86EFAC]' : 'bg-[#FEF3C7] text-[#92400E] dark:bg-[#2A2110] dark:text-[#FDE68A]'}`}>
                            {profileDone ? 'Complete' : 'Incomplete'}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                          {c.contact_person || 'No contact person'} · {c.phone || 'No phone'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num">{Number(c.credit_limit || 0) > 0 ? formatETB(c.credit_limit) : 'No Limit'}</td>
                      <td className="px-4 py-3 text-right font-mono-num whitespace-nowrap">
                        <div className="text-[#B45309] dark:text-[#FBBF24]">Open: {formatETB(c.pending_orders_total || 0)}</div>
                        <div className="font-semibold text-[#B91C1C] dark:text-[#FCA5A5]">AR: {formatETB(c.balance)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-mono-num font-semibold">{c.portal_username || 'Not set'}</div>
                        {c.portal_password && (
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="font-mono-num text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                              {pwVisible ? c.portal_password : '••••••••'}
                            </span>
                            <button
                              type="button"
                              onClick={() => setVisiblePasswords((prev) => ({ ...prev, [c.id]: !pwVisible }))}
                              className="p-0.5 text-[#6B5E53] hover:text-[#4A2C1D]"
                              aria-label="Toggle password visibility"
                            >
                              {pwVisible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => copyText(`URL: ${portalUrl}\nUsername: ${c.portal_username}\nPassword: ${c.portal_password}`, `cred-${c.id}`)}
                              className="p-0.5 text-[#B47B2B]"
                              title="Copy portal credentials"
                            >
                              {copiedKey === `cred-${c.id}` ? <Check className="w-3.5 h-3.5 text-[#15803D]" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                        {canEditCustomers && (
                          <>
                            <button
                              type="button"
                              onClick={() => openProfileModal(c)}
                              className="px-2.5 py-1 text-[11px] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1"
                            >
                              <UserPen className="w-3 h-3" /> Edit Profile
                            </button>
                            <button
                              type="button"
                              onClick={() => resetPortalPassword(c)}
                              className="px-2.5 py-1 text-[11px] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1"
                            >
                              <KeyRound className="w-3 h-3" /> Reset PW
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: DELIVERY & RECEIVING (POS STATIONS + CREDIT CLIENTS) */}
      {tab === 'delivery_receiving' && (
        <DeliveryReceivingPanel
          user={user}
          defaultTarget="CREDIT_CLIENT"
          title={t('POS & Credit Client Delivery & Receiving')}
        />
      )}

      {/* MODAL: New Credit Order (on behalf of client) */}
      {showNewOrder && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleCreateOrder} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-6 w-full max-w-xl max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">New B2B Credit Order</h3>
              <button type="button" onClick={() => setShowNewOrder(false)}><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#6B5E53] mb-1">Credit Client *</label>
                <select
                  required
                  value={newOrderForm.customerId}
                  onChange={(e) => setNewOrderForm({ ...newOrderForm, customerId: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]"
                >
                  <option value="">Select client...</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>{c.name} ({c.code})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] mb-1">Delivery Date *</label>
                <input
                  type="date"
                  required
                  value={newOrderForm.deliveryDate}
                  onChange={(e) => setNewOrderForm({ ...newOrderForm, deliveryDate: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-[#6B5E53] mb-1">Fulfillment Branch / POS Station</label>
              <select
                value={newOrderForm.branchId}
                onChange={(e) => setNewOrderForm({ ...newOrderForm, branchId: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]"
              >
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#4A2C1D] dark:text-[#E5B966]">Finished Goods Items</span>
                <button
                  type="button"
                  onClick={() => setNewOrderItems([...newOrderItems, { productId: products[0] ? String(products[0].id) : '', qty: '10' }])}
                  className="text-[11px] text-[#B47B2B] hover:underline inline-flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" /> Add Item
                </button>
              </div>
              <div className="grid grid-cols-12 gap-2 text-[10px] font-medium text-[#6B5E53] dark:text-[#B5A89B] px-0.5">
                <span className="col-span-7">{t('Product')}</span>
                <span className="col-span-4">{t('Order Qty')}</span>
              </div>
              {newOrderItems.map((it, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <select
                    aria-label="Product"
                    required
                    value={it.productId}
                    onChange={(e) => {
                      const copy = [...newOrderItems];
                      copy[idx] = { ...copy[idx], productId: e.target.value };
                      setNewOrderItems(copy);
                    }}
                    className="col-span-7 px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>{p.name} ({formatETB(p.selling_price)}/{p.unit})</option>
                    ))}
                  </select>
                  <input
                    aria-label="Order Qty"
                    type="number"
                    min="1"
                    step="1"
                    required
                    value={it.qty}
                    onChange={(e) => {
                      const copy = [...newOrderItems];
                      copy[idx] = { ...copy[idx], qty: e.target.value };
                      setNewOrderItems(copy);
                    }}
                    className="col-span-4 px-2.5 py-2 text-xs font-mono-num border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]"
                  />
                  <button
                    type="button"
                    disabled={newOrderItems.length <= 1}
                    onClick={() => setNewOrderItems(newOrderItems.filter((_, i) => i !== idx))}
                    className="col-span-1 p-1.5 text-[#B91C1C] disabled:opacity-30"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Delivery Notes')}</label>
              <textarea
                rows={2}
                placeholder="Delivery instructions (optional)"
                value={newOrderForm.notes}
                onChange={(e) => setNewOrderForm({ ...newOrderForm, notes: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowNewOrder(false)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg">Create Credit Order</button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: Submit Payment */}
      {payModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={submitPayment} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-6 w-full max-w-md space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Submit Payment · {payModal.order_no}</h3>
              <button type="button" onClick={() => setPayModal(null)}><X className="w-4 h-4" /></button>
            </div>
            <div className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
              Client: <strong className="text-[#1F1713] dark:text-[#F5EFE6]">{payModal.customer_name}</strong><br />
              Remaining Balance: <strong className="font-mono-num text-[#B91C1C] dark:text-[#FCA5A5]">{formatETB(payModal.remaining_amount)}</strong>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-[#6B5E53] mb-1">Amount (ETB) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={payModal.remaining_amount}
                  required
                  value={payForm.amount}
                  onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                  className="w-full px-3 py-2 text-xs font-mono-num border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] mb-1">Payment Method</label>
                <select
                  value={payForm.paymentMethod}
                  onChange={(e) => {
                    const m = e.target.value;
                    const acc = m === 'Cash' ? '1000' : m === 'Telebirr' ? '1020' : m === 'CBE Birr' ? '1030' : '1010';
                    setPayForm({ ...payForm, paymentMethod: m, paymentAccountCode: acc });
                  }}
                  className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]"
                >
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Cash">Cash</option>
                  <option value="Telebirr">Telebirr</option>
                  <option value="CBE Birr">CBE Birr</option>
                  <option value="Check">Check</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-[#6B5E53] mb-1">Deposit Account</label>
                <select
                  value={payForm.paymentAccountCode}
                  onChange={(e) => setPayForm({ ...payForm, paymentAccountCode: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]"
                >
                  <option value="1010">1010 · Bank (CBE / Main)</option>
                  <option value="1000">1000 · Cash on Hand</option>
                  <option value="1020">1020 · Telebirr</option>
                  <option value="1030">1030 · CBE Birr</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] mb-1">Reference / Receipt #</label>
                <input
                  type="text"
                  placeholder="TXN / Slip #"
                  value={payForm.referenceNo}
                  onChange={(e) => setPayForm({ ...payForm, referenceNo: e.target.value })}
                  className="w-full px-3 py-2 text-xs font-mono-num border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]"
                />
              </div>
            </div>
            <textarea
              rows={2}
              placeholder="Payment notes (optional)"
              value={payForm.notes}
              onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setPayModal(null)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-[#15803D] text-white rounded-lg">Post Payment</button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: Edit / Submit Client Profile */}
      {profileModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={saveProfile} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-6 w-full max-w-lg space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Client Profile · {profileModal.code}</h3>
              <button type="button" onClick={() => setProfileModal(null)}><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#6B5E53] mb-1">Client Name *</label>
                <input required value={profileForm.name} onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] mb-1">TIN Number</label>
                <input value={profileForm.tinNumber} onChange={(e) => setProfileForm({ ...profileForm, tinNumber: e.target.value })} placeholder="e.g. 0012345678" className="w-full px-3 py-2 text-xs font-mono-num border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] mb-1">Contact Person</label>
                <input value={profileForm.contactPerson} onChange={(e) => setProfileForm({ ...profileForm, contactPerson: e.target.value })} placeholder="Authorized buyer name" className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] mb-1">Contact Phone</label>
                <input value={profileForm.phone} onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })} placeholder="+251..." className="w-full px-3 py-2 text-xs font-mono-num border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] mb-1">Email</label>
                <input type="email" value={profileForm.email} onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] mb-1">Credit Limit (ETB, 0 = No Limit)</label>
                <input type="number" step="0.01" value={profileForm.creditLimit} onChange={(e) => setProfileForm({ ...profileForm, creditLimit: e.target.value })} className="w-full px-3 py-2 text-xs font-mono-num border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]" />
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-[#6B5E53] mb-1">Address</label>
              <input value={profileForm.address} onChange={(e) => setProfileForm({ ...profileForm, address: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]" />
            </div>
            <div className="flex flex-wrap gap-4 text-xs pt-1">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={profileForm.isCreditClient} onChange={(e) => setProfileForm({ ...profileForm, isCreditClient: e.target.checked })} />
                <span>Credit Client</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={profileForm.portalEnabled} onChange={(e) => setProfileForm({ ...profileForm, portalEnabled: e.target.checked })} />
                <span>Client Portal Enabled</span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setProfileModal(null)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg">Save Profile</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
