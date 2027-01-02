import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  History,
  PackageCheck,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Store,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { apiFetch } from '../api.ts';
import { usePreferences } from '../i18n.tsx';
import { formatETB, type AuthUser } from '../types.ts';
import { downloadDeliveryHandoverPdf } from '../utils/deliveryHandoverPdf.ts';

interface DeliveryReceivingPanelProps {
  user: AuthUser;
  defaultTarget?: 'POS' | 'CREDIT_CLIENT';
  filterBranchId?: number;
  title?: string;
}

const STATUS_BADGE: Record<string, string> = {
  Pending: 'bg-[#FFFBEB] dark:bg-[#2A2110] text-[#B45309] dark:text-[#FBBF24] border-[#FDE68A] dark:border-[#78350F]',
  Dispatched: 'bg-[#FAF8F5] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-[#D6CEC3] dark:border-[#523E33]',
  Delivered: 'bg-[#FEF3C7] dark:bg-[#2E220D] text-[#92400E] dark:text-[#FCD34D] border-[#FCD34D] dark:border-[#92400E]',
  Received: 'bg-[#F0FDF4] dark:bg-[#112618] text-[#15803D] dark:text-[#86EFAC] border-[#BBF7D0] dark:border-[#166534]',
  Discrepancy: 'bg-[#FEF2F2] dark:bg-[#2B1414] text-[#B91C1C] dark:text-[#FCA5A5] border-[#FECACA] dark:border-[#7F1D1D]',
  Cancelled: 'bg-[#F4EFE8] dark:bg-[#241C17] text-[#6B5E53] dark:text-[#B5A89B] border-[#E8E2D9] dark:border-[#332720]',
};

export function DeliveryReceivingPanel({
  user,
  defaultTarget = 'POS',
  filterBranchId,
  title,
}: DeliveryReceivingPanelProps) {
  const { t } = usePreferences();
  const [viewType, setViewType] = useState<'POS' | 'CREDIT_CLIENT'>(defaultTarget);
  const [records, setRecords] = useState<any[]>([]);
  const [posStations, setPosStations] = useState<any[]>([]);
  const [creditClients, setCreditClients] = useState<any[]>([]);
  const [finishedGoods, setFinishedGoods] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const [busy, setBusy] = useState(false);

  // Create Dispatch Modal
  const [createTarget, setCreateTarget] = useState<{
    targetType: 'POS' | 'CREDIT_CLIENT';
    id: number;
    label: string;
  } | null>(null);
  const [lineItems, setLineItems] = useState<
    Array<{ productId: string; qty: string; unitPrice: string }>
  >([{ productId: '', qty: '1', unitPrice: '' }]);
  const [form, setForm] = useState({
    dispatchDate: new Date().toISOString().slice(0, 10),
    itemSummary: '',
    totalQty: '',
    totalAmount: '',
    driverName: '',
    vehicleNo: '',
    notes: '',
    initialStatus: 'Pending' as 'Pending' | 'Dispatched',
  });

  // Status Transition / Receive Modal
  const [statusModal, setStatusModal] = useState<{
    record: any;
    nextStatus: 'Dispatched' | 'Delivered' | 'Received' | 'Discrepancy' | 'Cancelled';
  } | null>(null);
  const [receivedByName, setReceivedByName] = useState(user.full_name || '');
  const [statusDriverName, setStatusDriverName] = useState('');
  const [statusNotes, setStatusNotes] = useState('');

  // Audit Trail Modal
  const [auditModal, setAuditModal] = useState<{ dispatchNo: string; logs: any[] } | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (search.trim()) qs.set('search', search.trim());
      const res = await apiFetch<any>(`/api/dispatches${qs.toString() ? `?${qs.toString()}` : ''}`);
      setRecords(res.records || []);
      setPosStations(res.posStations || []);
      setCreditClients(res.creditClients || []);
      setSummary(res.summary || null);
    } catch (e: any) {
      setError(e?.message || 'Failed to load delivery and receiving records.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [statusFilter]);

  useEffect(() => {
    apiFetch<any[]>('/api/products')
      .then((list) => {
        const fin = (Array.isArray(list) ? list : []).filter(
          (p) => p.product_type === 'Finished Good' && Number(p.is_active ?? 1) === 1
        );
        fin.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
        setFinishedGoods(fin);
      })
      .catch(() => {});
  }, []);

  const lineItemsComputed = useMemo(() => {
    return lineItems.map((row) => {
      const prod = finishedGoods.find((p) => String(p.id) === String(row.productId));
      const qty = Number(row.qty || 0);
      const unitPrice =
        row.unitPrice !== ''
          ? Number(row.unitPrice || 0)
          : Number(prod?.selling_price || 0);
      const lineTotal =
        prod && Number.isFinite(qty) && qty > 0 && Number.isFinite(unitPrice) && unitPrice >= 0
          ? Number((qty * unitPrice).toFixed(2))
          : 0;
      return { ...row, prod, qty, unitPrice, lineTotal };
    });
  }, [lineItems, finishedGoods]);

  const validLineItems = useMemo(
    () => lineItemsComputed.filter((r) => r.prod && Number.isFinite(r.qty) && r.qty > 0),
    [lineItemsComputed]
  );

  const computedTotalQty = useMemo(
    () => Number(validLineItems.reduce((s, r) => s + r.qty, 0).toFixed(2)),
    [validLineItems]
  );

  const computedTotalAmount = useMemo(
    () => Number(validLineItems.reduce((s, r) => s + r.lineTotal, 0).toFixed(2)),
    [validLineItems]
  );

  const updateLineItem = (
    idx: number,
    patch: Partial<{ productId: string; qty: string; unitPrice: string }>
  ) => {
    setLineItems((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const next = { ...row, ...patch };
        if (patch.productId !== undefined) {
          const prod = finishedGoods.find((p) => String(p.id) === String(patch.productId));
          next.unitPrice = prod ? String(prod.selling_price ?? 0) : '';
        }
        return next;
      })
    );
  };

  const addLineItem = () => {
    setLineItems((prev) => [...prev, { productId: '', qty: '1', unitPrice: '' }]);
  };

  const removeLineItem = (idx: number) => {
    setLineItems((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : [{ productId: '', qty: '1', unitPrice: '' }]));
  };

  const openCreateModal = (targetType: 'POS' | 'CREDIT_CLIENT', id: number, label: string) => {
    setCreateTarget({ targetType, id, label });
    setLineItems([{ productId: '', qty: '1', unitPrice: '' }]);
    setForm({
      dispatchDate: new Date().toISOString().slice(0, 10),
      itemSummary: '',
      totalQty: '',
      totalAmount: '',
      driverName: '',
      vehicleNo: '',
      notes: '',
      initialStatus: 'Pending',
    });
    setError('');
  };

  const handleCreateDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createTarget) return;
    if (validLineItems.length === 0 && !form.itemSummary.trim()) {
      setError('Please select at least one finished good from the dropdown (or enter an item summary note).');
      return;
    }
    setBusy(true);
    setError('');
    setOkMsg('');
    try {
      const created = await apiFetch<any>('/api/dispatches', {
        method: 'POST',
        body: JSON.stringify({
          targetType: createTarget.targetType,
          branchId: createTarget.targetType === 'POS' ? createTarget.id : undefined,
          customerId: createTarget.targetType === 'CREDIT_CLIENT' ? createTarget.id : undefined,
          dispatchDate: form.dispatchDate,
          items: validLineItems.map((r) => ({
            productId: Number(r.prod.id),
            qty: Number(r.qty),
            unitPrice: Number(r.unitPrice || 0),
          })),
          itemSummary: form.itemSummary.trim() || undefined,
          totalQty: validLineItems.length > 0 ? computedTotalQty : Number(form.totalQty || 0),
          totalAmount: validLineItems.length > 0 ? computedTotalAmount : Number(form.totalAmount || 0),
          driverName: form.driverName,
          vehicleNo: form.vehicleNo,
          notes: form.notes,
          initialStatus: form.initialStatus,
        }),
      });
      setCreateTarget(null);
      setOkMsg(`Created dispatch ${created.dispatch_no} for ${createTarget.label}.`);
      await loadData();
    } catch (e: any) {
      setError(e?.message || 'Failed to create dispatch.');
    } finally {
      setBusy(false);
    }
  };

  const openStatusModal = (
    record: any,
    nextStatus: 'Dispatched' | 'Delivered' | 'Received' | 'Discrepancy' | 'Cancelled'
  ) => {
    setStatusModal({ record, nextStatus });
    setReceivedByName(user.full_name || '');
    setStatusDriverName(record.driver_name || '');
    setStatusNotes('');
    setError('');
  };

  const handleConfirmStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusModal) return;
    setBusy(true);
    setError('');
    setOkMsg('');
    try {
      await apiFetch(`/api/dispatches/${statusModal.record.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: statusModal.nextStatus,
          receivedByName: statusModal.nextStatus === 'Received' ? receivedByName : undefined,
          driverName: statusDriverName || undefined,
          notes: statusNotes || undefined,
        }),
      });
      setOkMsg(`Dispatch ${statusModal.record.dispatch_no} updated to "${statusModal.nextStatus}".`);
      setStatusModal(null);
      await loadData();
    } catch (e: any) {
      setError(e?.message || 'Failed to update dispatch status.');
    } finally {
      setBusy(false);
    }
  };

  const openAuditHistory = async (record: any) => {
    setError('');
    try {
      const res = await apiFetch<{ dispatchNo: string; logs: any[] }>(`/api/dispatches/${record.id}/audit`);
      setAuditModal(res);
    } catch (e: any) {
      setError(e?.message || 'Failed to load audit log.');
    }
  };

  const printDispatchPdf = (r: any) => {
    const isPos = r.target_type === 'POS';
    downloadDeliveryHandoverPdf({
      kind: isPos ? 'POS' : 'CREDIT_CLIENT',
      docNumber: r.dispatch_no || (isPos ? 'POS-DSP' : 'B2B-DSP'),
      date: r.dispatch_date || new Date().toISOString().slice(0, 10),
      status: r.status || 'Pending',
      destinationTitle: isPos ? r.branch_name || 'POS Branch' : r.customer_name || 'B2B Client',
      destinationCode: isPos ? r.branch_code : r.customer_code,
      destinationSub: !isPos && r.tin_number ? `TIN ${r.tin_number}` : undefined,
      destinationContact: r.contact_person || undefined,
      destinationPhone: r.customer_phone || r.branch_phone || undefined,
      destinationAddress: r.customer_address || r.branch_address || undefined,
      driverName: r.driver_name || undefined,
      vehicleNo: r.vehicle_no || undefined,
      dispatchedByName: r.dispatched_by_name || undefined,
      dispatchedAt: r.dispatched_at || undefined,
      receivedByName: r.received_by_name || undefined,
      receivedAt: r.received_at || undefined,
      notes: r.notes || undefined,
      totalQty: Number(r.total_qty || 0) || undefined,
      totalAmount: Number(r.total_amount || 0) || undefined,
      items:
        Array.isArray(r.items) && r.items.length > 0
          ? r.items.map((it: any) => ({
              description: it.productName || it.product_name || it.description || 'Item',
              unit: it.unit || 'pcs',
              qtyDispatched: Number(it.qty || 0),
              qtyReceived: r.status === 'Received' ? Number(it.qty || 0) : '',
              unitPrice: Number(it.unitPrice || it.unit_price || 0) || undefined,
              lineTotal: Number(it.lineTotal || it.line_total || 0) || undefined,
            }))
          : r.item_summary
            ? [
                {
                  description: r.item_summary,
                  unit: 'lot',
                  qtyDispatched: Number(r.total_qty || 0) || '',
                  qtyReceived: r.status === 'Received' ? Number(r.total_qty || 0) : '',
                  lineTotal: Number(r.total_amount || 0) || undefined,
                },
              ]
            : [],
    });
  };

  const printBlankStationPdf = (st: any) => {
    if (st.latest) {
      printDispatchPdf({
        ...st.latest,
        target_type: 'POS',
        branch_name: st.name,
        branch_code: st.code,
        branch_phone: st.phone,
        branch_address: st.address,
      });
      return;
    }
    downloadDeliveryHandoverPdf({
      kind: 'POS',
      docNumber: `DSP-${st.code}`,
      date: new Date().toISOString().slice(0, 10),
      status: 'Blank Sign-Off Sheet',
      destinationTitle: st.name,
      destinationCode: st.code,
      destinationContact: st.manager_name || undefined,
      destinationPhone: st.phone || undefined,
      destinationAddress: st.address || undefined,
      items: [],
    });
  };

  const printBlankClientPdf = (cl: any) => {
    if (cl.latest) {
      printDispatchPdf({
        ...cl.latest,
        target_type: 'CREDIT_CLIENT',
        customer_name: cl.name,
        customer_code: cl.code,
        tin_number: cl.tin_number,
        contact_person: cl.contact_person,
        customer_phone: cl.phone,
        customer_address: cl.address,
      });
      return;
    }
    downloadDeliveryHandoverPdf({
      kind: 'CREDIT_CLIENT',
      docNumber: `B2B-${cl.code}`,
      date: new Date().toISOString().slice(0, 10),
      status: 'Blank Sign-Off Sheet',
      destinationTitle: cl.name,
      destinationCode: cl.code,
      destinationSub: cl.tin_number ? `TIN ${cl.tin_number}` : undefined,
      destinationContact: cl.contact_person || undefined,
      destinationPhone: cl.phone || undefined,
      destinationAddress: cl.address || undefined,
      items: [],
    });
  };

  const visibleStations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return posStations.filter((st) => {
      if (filterBranchId && viewType === 'POS' && Number(st.id) !== Number(filterBranchId)) {
        // When scoped to a specific POS station, still allow searching all stations via button
        return false;
      }
      if (!q) return true;
      return `${st.code} ${st.name} ${st.manager_name || ''}`.toLowerCase().includes(q);
    });
  }, [posStations, search, filterBranchId, viewType]);

  const visibleClients = useMemo(() => {
    const q = search.trim().toLowerCase();
    return creditClients.filter((cl) => {
      if (!q) return true;
      return `${cl.code} ${cl.name} ${cl.tin_number || ''} ${cl.contact_person || ''}`.toLowerCase().includes(q);
    });
  }, [creditClients, search]);

  const visibleRecords = useMemo(() => {
    return records.filter((r) => {
      if (r.target_type !== viewType) return false;
      if (filterBranchId && viewType === 'POS' && Number(r.branch_id) !== Number(filterBranchId)) return false;
      return true;
    });
  }, [records, viewType, filterBranchId]);

  const s = summary || { pending: 0, dispatched: 0, delivered: 0, received: 0, discrepancy: 0, posStationCount: 0, creditClientCount: 0 };

  return (
    <div className="space-y-4">
      {/* Header & Mode Switch */}
      <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6] flex items-center gap-2">
            <Truck className="w-4 h-4 text-[#B47B2B]" />
            {title || t('Delivery & Receiving Workflows')}
          </h3>
          <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">
            {t('Auditable dispatch, delivery, and receipt confirmation for every POS station and B2B credit client.')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setViewType('POS')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors ${
              viewType === 'POS'
                ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                : 'bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6]'
            }`}
          >
            <Store className="w-3.5 h-3.5" /> {t('POS Stations')} ({posStations.length})
          </button>
          <button
            type="button"
            onClick={() => setViewType('CREDIT_CLIENT')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors ${
              viewType === 'CREDIT_CLIENT'
                ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                : 'bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6]'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" /> {t('Credit Clients')} ({creditClients.length})
          </button>
          <button
            type="button"
            onClick={loadData}
            className="px-2.5 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> {t('Refresh')}
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] flex items-center gap-1">
            <Clock className="w-3.5 h-3.5 text-[#B45309]" /> {t('Pending Dispatch')}
          </div>
          <div className="font-mono-num text-lg font-bold text-[#B45309] dark:text-[#FBBF24] mt-0.5">{s.pending}</div>
        </div>
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] flex items-center gap-1">
            <Truck className="w-3.5 h-3.5 text-[#4A2C1D] dark:text-[#E5B966]" /> {t('In Transit / Dispatched')}
          </div>
          <div className="font-mono-num text-lg font-bold text-[#4A2C1D] dark:text-[#E5B966] mt-0.5">{s.dispatched}</div>
        </div>
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] flex items-center gap-1">
            <PackageCheck className="w-3.5 h-3.5 text-[#B47B2B]" /> {t('Delivered Awaiting Receipt')}
          </div>
          <div className="font-mono-num text-lg font-bold text-[#92400E] dark:text-[#FCD34D] mt-0.5">{s.delivered}</div>
        </div>
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-[#15803D]" /> {t('Received / Confirmed')}
          </div>
          <div className="font-mono-num text-lg font-bold text-[#15803D] dark:text-[#4ADE80] mt-0.5">{s.received}</div>
        </div>
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5 col-span-2 sm:col-span-1">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] flex items-center gap-1">
            <AlertTriangle className="w-3.5 h-3.5 text-[#B91C1C]" /> {t('Discrepancies')}
          </div>
          <div className="font-mono-num text-lg font-bold text-[#B91C1C] dark:text-[#FCA5A5] mt-0.5">{s.discrepancy}</div>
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

      {/* Search & Status Filter */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-[#6B5E53] dark:text-[#B5A89B] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={viewType === 'POS' ? t('Search POS station code or name...') : t('Search credit client name, code, TIN...')}
            className="w-full pl-8 pr-3 py-2 text-xs bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 text-xs bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
        >
          <option value="all">{t('All Statuses')}</option>
          <option value="Pending">Pending</option>
          <option value="Dispatched">Dispatched</option>
          <option value="Delivered">Delivered</option>
          <option value="Received">Received</option>
          <option value="Discrepancy">Discrepancy</option>
          <option value="Cancelled">Cancelled</option>
        </select>
      </div>

      {/* Station / Credit Client Delivery & Receiving Cards */}
      {viewType === 'POS' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {visibleStations.map((st) => {
            const latest = st.latest;
            return (
              <div
                key={st.id}
                className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-mono-num font-semibold text-[#B47B2B] dark:text-[#E5B966]">
                        {st.code}
                      </div>
                      <div className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{st.name}</div>
                    </div>
                    {latest ? (
                      <span className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${STATUS_BADGE[latest.status] || STATUS_BADGE.Pending}`}>
                        {latest.status}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 text-[10px] font-medium rounded border bg-[#FAF8F5] dark:bg-[#241C17] border-[#E8E2D9] dark:border-[#332720] text-[#6B5E53] dark:text-[#B5A89B]">
                        {t('Ready')}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-4 gap-1.5 text-center pt-1">
                    <div className="p-1.5 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]">
                      <div className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B]">Pend</div>
                      <div className="font-mono-num text-xs font-bold text-[#B45309] dark:text-[#FBBF24]">{st.counts.pending}</div>
                    </div>
                    <div className="p-1.5 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]">
                      <div className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B]">Transit</div>
                      <div className="font-mono-num text-xs font-bold text-[#4A2C1D] dark:text-[#E5B966]">{st.counts.dispatched}</div>
                    </div>
                    <div className="p-1.5 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]">
                      <div className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B]">Deliv</div>
                      <div className="font-mono-num text-xs font-bold text-[#92400E] dark:text-[#FCD34D]">{st.counts.delivered}</div>
                    </div>
                    <div className="p-1.5 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]">
                      <div className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B]">Rcvd</div>
                      <div className="font-mono-num text-xs font-bold text-[#15803D] dark:text-[#4ADE80]">{st.counts.received}</div>
                    </div>
                  </div>

                  {latest && (
                    <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] border-t border-[#F1ECE4] dark:border-[#2A201A] pt-2 space-y-0.5">
                      <div className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">
                        {latest.dispatch_no} · {latest.item_summary}
                      </div>
                      <div>
                        Qty <strong className="font-mono-num">{latest.total_qty}</strong> · {latest.dispatch_date}
                      </div>
                      {latest.dispatched_by_name && <div>Dispatched by: {latest.dispatched_by_name}</div>}
                      {latest.received_by_name && <div>Received by: {latest.received_by_name}</div>}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#F1ECE4] dark:border-[#2A201A]">
                  <button
                    type="button"
                    onClick={() => openCreateModal('POS', st.id, `${st.code} · ${st.name}`)}
                    className="px-2.5 py-1.5 text-[11px] font-semibold bg-[#4A2C1D] hover:bg-[#382115] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg inline-flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" /> {t('Dispatch')}
                  </button>
                  {latest && latest.status === 'Pending' && (
                    <button
                      type="button"
                      onClick={() => openStatusModal(latest, 'Dispatched')}
                      className="px-2.5 py-1.5 text-[11px] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg"
                    >
                      {t('Mark Dispatched')}
                    </button>
                  )}
                  {latest && latest.status === 'Dispatched' && (
                    <button
                      type="button"
                      onClick={() => openStatusModal(latest, 'Delivered')}
                      className="px-2.5 py-1.5 text-[11px] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg"
                    >
                      {t('Mark Delivered')}
                    </button>
                  )}
                  {latest && (latest.status === 'Dispatched' || latest.status === 'Delivered' || latest.status === 'Discrepancy') && (
                    <button
                      type="button"
                      onClick={() => openStatusModal(latest, 'Received')}
                      className="px-2.5 py-1.5 text-[11px] font-semibold bg-[#15803D] hover:bg-[#166534] text-white rounded-lg"
                    >
                      {t('Confirm Received')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => printBlankStationPdf(st)}
                    className="px-2.5 py-1.5 text-[11px] font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1 text-[#4A2C1D] dark:text-[#E5B966]"
                    title={t('Download printable Delivery & Receiver Sign-Off PDF')}
                  >
                    <Printer className="w-3 h-3" /> {t('Sign-Off PDF')}
                  </button>
                  {latest && (
                    <button
                      type="button"
                      onClick={() => openAuditHistory(latest)}
                      className="ml-auto p-1.5 border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg text-[#6B5E53] dark:text-[#B5A89B]"
                      title={t('View audit trail')}
                    >
                      <History className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {visibleClients.map((cl) => {
            const latest = cl.latest;
            return (
              <div
                key={cl.id}
                className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-mono-num font-semibold text-[#B47B2B] dark:text-[#E5B966]">
                        {cl.code}{cl.tin_number ? ` · TIN ${cl.tin_number}` : ''}
                      </div>
                      <div className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{cl.name}</div>
                      {(cl.contact_person || cl.phone) && (
                        <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                          {[cl.contact_person, cl.phone].filter(Boolean).join(' · ')}
                        </div>
                      )}
                    </div>
                    {latest ? (
                      <span className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${STATUS_BADGE[latest.status] || STATUS_BADGE.Pending}`}>
                        {latest.status}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 text-[10px] font-medium rounded border bg-[#FAF8F5] dark:bg-[#241C17] border-[#E8E2D9] dark:border-[#332720] text-[#6B5E53] dark:text-[#B5A89B]">
                        {t('Ready')}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-4 gap-1.5 text-center pt-1">
                    <div className="p-1.5 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]">
                      <div className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B]">Orders</div>
                      <div className="font-mono-num text-xs font-bold text-[#1F1713] dark:text-[#F5EFE6]">{cl.openOrders}</div>
                    </div>
                    <div className="p-1.5 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]">
                      <div className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B]">Transit</div>
                      <div className="font-mono-num text-xs font-bold text-[#4A2C1D] dark:text-[#E5B966]">{cl.counts.dispatched}</div>
                    </div>
                    <div className="p-1.5 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]">
                      <div className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B]">Deliv</div>
                      <div className="font-mono-num text-xs font-bold text-[#92400E] dark:text-[#FCD34D]">{cl.counts.delivered}</div>
                    </div>
                    <div className="p-1.5 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17]">
                      <div className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B]">Rcvd</div>
                      <div className="font-mono-num text-xs font-bold text-[#15803D] dark:text-[#4ADE80]">{cl.counts.received}</div>
                    </div>
                  </div>

                  {latest && (
                    <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] border-t border-[#F1ECE4] dark:border-[#2A201A] pt-2 space-y-0.5">
                      <div className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">
                        {latest.dispatch_no} · {latest.item_summary}
                      </div>
                      <div>
                        Qty <strong className="font-mono-num">{latest.total_qty}</strong> · {formatETB(latest.total_amount)}
                      </div>
                      {latest.dispatched_by_name && <div>Dispatched by: {latest.dispatched_by_name}</div>}
                      {latest.received_by_name && <div>Received by: {latest.received_by_name}</div>}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#F1ECE4] dark:border-[#2A201A]">
                  <button
                    type="button"
                    onClick={() => openCreateModal('CREDIT_CLIENT', cl.id, `${cl.code} · ${cl.name}`)}
                    className="px-2.5 py-1.5 text-[11px] font-semibold bg-[#4A2C1D] hover:bg-[#382115] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg inline-flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" /> {t('Deliver')}
                  </button>
                  {latest && latest.status === 'Pending' && (
                    <button
                      type="button"
                      onClick={() => openStatusModal(latest, 'Dispatched')}
                      className="px-2.5 py-1.5 text-[11px] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg"
                    >
                      {t('Mark Dispatched')}
                    </button>
                  )}
                  {latest && latest.status === 'Dispatched' && (
                    <button
                      type="button"
                      onClick={() => openStatusModal(latest, 'Delivered')}
                      className="px-2.5 py-1.5 text-[11px] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg"
                    >
                      {t('Mark Delivered')}
                    </button>
                  )}
                  {latest && (latest.status === 'Dispatched' || latest.status === 'Delivered' || latest.status === 'Discrepancy') && (
                    <button
                      type="button"
                      onClick={() => openStatusModal(latest, 'Received')}
                      className="px-2.5 py-1.5 text-[11px] font-semibold bg-[#15803D] hover:bg-[#166534] text-white rounded-lg"
                    >
                      {t('Confirm Received')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => printBlankClientPdf(cl)}
                    className="px-2.5 py-1.5 text-[11px] font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1 text-[#4A2C1D] dark:text-[#E5B966]"
                    title={t('Download printable Delivery & Receiver Sign-Off PDF')}
                  >
                    <Printer className="w-3 h-3" /> {t('Sign-Off PDF')}
                  </button>
                  {latest && (
                    <button
                      type="button"
                      onClick={() => openAuditHistory(latest)}
                      className="ml-auto p-1.5 border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg text-[#6B5E53] dark:text-[#B5A89B]"
                      title={t('View audit trail')}
                    >
                      <History className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Auditable Dispatch & Receiving Log Table */}
      <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E8E2D9] dark:border-[#332720] bg-[#FAF8F5] dark:bg-[#241C17] flex items-center justify-between">
          <div className="text-xs font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
            {viewType === 'POS' ? t('POS Station Delivery & Receiving Log') : t('Credit Client Delivery & Receiving Log')} ({visibleRecords.length})
          </div>
        </div>
        {visibleRecords.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#6B5E53] dark:text-[#B5A89B]">
            {t('No delivery records yet. Use the Dispatch / Deliver button on any station or credit client card above to record a delivery.')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F4EFE8] dark:bg-[#241C17] border-b border-[#E8E2D9] dark:border-[#332720]">
                <tr>
                  <th className="text-left px-3 py-2.5">Ref #</th>
                  <th className="text-left px-3 py-2.5">{viewType === 'POS' ? t('POS Station') : t('Credit Client')}</th>
                  <th className="text-left px-3 py-2.5">{t('Items')}</th>
                  <th className="text-right px-3 py-2.5">{t('Qty')}</th>
                  <th className="text-right px-3 py-2.5">{t('Amount')}</th>
                  <th className="text-left px-3 py-2.5">{t('Status')}</th>
                  <th className="text-left px-3 py-2.5">{t('Attribution')}</th>
                  <th className="text-right px-3 py-2.5">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                {visibleRecords.map((r) => (
                  <tr key={r.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                    <td className="px-3 py-2.5 font-mono-num font-semibold text-[#4A2C1D] dark:text-[#E5B966]">
                      <div>{r.dispatch_no}</div>
                      <div className="text-[10px] font-normal text-[#6B5E53] dark:text-[#B5A89B]">{r.dispatch_date}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                        {r.target_type === 'POS' ? r.branch_name : r.customer_name}
                      </div>
                      <div className="text-[10px] font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">
                        {r.target_type === 'POS' ? r.branch_code : r.customer_code}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 max-w-[220px]">
                      <div className="truncate">{r.item_summary}</div>
                      {r.driver_name && <div className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B]">Driver: {r.driver_name}{r.vehicle_no ? ` (${r.vehicle_no})` : ''}</div>}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono-num">{r.total_qty}</td>
                    <td className="px-3 py-2.5 text-right font-mono-num">{formatETB(r.total_amount)}</td>
                    <td className="px-3 py-2.5">
                      <span className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${STATUS_BADGE[r.status] || STATUS_BADGE.Pending}`}>
                        {r.status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                      {r.dispatched_by_name && <div>Out: <strong className="text-[#1F1713] dark:text-[#F5EFE6]">{r.dispatched_by_name}</strong></div>}
                      {r.received_by_name && <div>In: <strong className="text-[#15803D] dark:text-[#4ADE80]">{r.received_by_name}</strong></div>}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        {r.status === 'Pending' && (
                          <button type="button" onClick={() => openStatusModal(r, 'Dispatched')} className="px-2 py-1 text-[10px] font-semibold bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded">
                            Dispatch
                          </button>
                        )}
                        {r.status === 'Dispatched' && (
                          <button type="button" onClick={() => openStatusModal(r, 'Delivered')} className="px-2 py-1 text-[10px] border border-[#E8E2D9] dark:border-[#332720] rounded">
                            Deliver
                          </button>
                        )}
                        {(r.status === 'Dispatched' || r.status === 'Delivered' || r.status === 'Discrepancy') && (
                          <button type="button" onClick={() => openStatusModal(r, 'Received')} className="px-2 py-1 text-[10px] font-semibold bg-[#15803D] text-white rounded">
                            Receive
                          </button>
                        )}
                        {(r.status === 'Dispatched' || r.status === 'Delivered') && (
                          <button type="button" onClick={() => openStatusModal(r, 'Discrepancy')} className="px-2 py-1 text-[10px] border border-[#FECACA] text-[#B91C1C] dark:text-[#FCA5A5] rounded">
                            Flag
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => printDispatchPdf(r)}
                          className="p-1 border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded text-[#4A2C1D] dark:text-[#E5B966]"
                          title={t('Print Delivery & Receiver Sign-Off PDF')}
                        >
                          <Printer className="w-3 h-3" />
                        </button>
                        <button type="button" onClick={() => openAuditHistory(r)} className="p-1 border border-[#E8E2D9] dark:border-[#332720] rounded" title="Audit trail">
                          <History className="w-3 h-3" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Dispatch Modal */}
      {createTarget && (
        <div className="fixed inset-0 bg-black/55 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleCreateDispatch} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl w-full max-w-2xl max-h-[92vh] overflow-y-auto p-5 space-y-3.5">
            <div className="flex items-center justify-between border-b border-[#E8E2D9] dark:border-[#332720] pb-2.5">
              <div>
                <h4 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                  {createTarget.targetType === 'POS' ? t('New POS Station Dispatch') : t('New Credit Client Delivery')}
                </h4>
                <div className="text-[11px] text-[#B47B2B] dark:text-[#E5B966] font-medium">{createTarget.label}</div>
              </div>
              <button type="button" onClick={() => setCreateTarget(null)} className="p-1 rounded hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Dispatch Date')}</label>
                <input type="date" required value={form.dispatchDate} onChange={(e) => setForm({ ...form, dispatchDate: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-white dark:bg-[#241C17]" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Initial Status')}</label>
                <select value={form.initialStatus} onChange={(e) => setForm({ ...form, initialStatus: e.target.value as 'Pending' | 'Dispatched' })} className="w-full px-2.5 py-1.5 border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-white dark:bg-[#241C17]">
                  <option value="Pending">Pending (Staged)</option>
                  <option value="Dispatched">Dispatched (In Transit)</option>
                </select>
              </div>
            </div>

            {/* Finished Goods Multi-Item Builder */}
            <div className="space-y-2 border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3 bg-[#FAF8F5] dark:bg-[#241C17]/60">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-semibold text-[#4A2C1D] dark:text-[#E5B966]">
                  {t('Finished Goods Items')} *
                </label>
                <button
                  type="button"
                  onClick={addLineItem}
                  className="px-2.5 py-1 text-[11px] font-semibold bg-[#4A2C1D] hover:bg-[#382115] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg inline-flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" /> {t('Add Item')}
                </button>
              </div>

              <div className="space-y-2">
                {lineItemsComputed.map((row, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-12 gap-1.5 items-end bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg p-2 text-xs"
                  >
                    <div className="col-span-12 sm:col-span-5">
                      <label className="block text-[10px] text-[#6B5E53] dark:text-[#B5A89B] mb-0.5">
                        {t('Finished Good')}
                      </label>
                      <select
                        value={row.productId}
                        onChange={(e) => updateLineItem(idx, { productId: e.target.value })}
                        className="w-full px-2 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-white dark:bg-[#241C17]"
                      >
                        <option value="">{t('— Select finished good —')}</option>
                        {finishedGoods.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.unit} · {formatETB(p.selling_price)})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-span-4 sm:col-span-2">
                      <label className="block text-[10px] text-[#6B5E53] dark:text-[#B5A89B] mb-0.5">
                        {t('Qty')}{row.prod ? ` (${row.prod.unit})` : ''}
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={row.qty}
                        onChange={(e) => updateLineItem(idx, { qty: e.target.value })}
                        className="w-full px-2 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num bg-white dark:bg-[#241C17]"
                      />
                    </div>
                    <div className="col-span-4 sm:col-span-2">
                      <label className="block text-[10px] text-[#6B5E53] dark:text-[#B5A89B] mb-0.5">
                        {t('Unit Price')}
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={row.unitPrice}
                        onChange={(e) => updateLineItem(idx, { unitPrice: e.target.value })}
                        placeholder="0.00"
                        className="w-full px-2 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num bg-white dark:bg-[#241C17]"
                      />
                    </div>
                    <div className="col-span-3 sm:col-span-2 text-right pb-1.5">
                      <div className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Total')}</div>
                      <div className="font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6] text-[11px]">
                        {formatETB(row.lineTotal)}
                      </div>
                    </div>
                    <div className="col-span-1 flex justify-end pb-1">
                      <button
                        type="button"
                        onClick={() => removeLineItem(idx)}
                        className="p-1.5 text-[#B91C1C] dark:text-[#FCA5A5] hover:bg-[#FEF2F2] dark:hover:bg-[#2B1414] rounded-lg"
                        title={t('Remove item')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs border-t border-[#E8E2D9] dark:border-[#332720]">
                <span className="text-[#6B5E53] dark:text-[#B5A89B]">
                  {validLineItems.length} {t('item(s) selected')} · {t('Total Qty')}:{' '}
                  <strong className="font-mono-num text-[#1F1713] dark:text-[#F5EFE6]">{computedTotalQty}</strong>
                </span>
                <span className="font-mono-num font-bold text-[#4A2C1D] dark:text-[#E5B966]">
                  {formatETB(computedTotalAmount)}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="col-span-2">
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">
                  {t('Item Summary / Custom Note')} ({validLineItems.length > 0 ? t('optional — auto-filled from items above') : t('optional if selecting items above')})
                </label>
                <input
                  placeholder="Leave blank to auto-generate from selected finished goods"
                  value={form.itemSummary}
                  onChange={(e) => setForm({ ...form, itemSummary: e.target.value })}
                  className="w-full px-2.5 py-1.5 border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-white dark:bg-[#241C17]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Driver / Courier')}</label>
                <input placeholder="Driver name" value={form.driverName} onChange={(e) => setForm({ ...form, driverName: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-white dark:bg-[#241C17]" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Vehicle / Plate')}</label>
                <input placeholder="e.g. GMB-1234" value={form.vehicleNo} onChange={(e) => setForm({ ...form, vehicleNo: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-white dark:bg-[#241C17]" />
              </div>
              <div className="col-span-2">
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Notes')}</label>
                <textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-white dark:bg-[#241C17]" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCreateTarget(null)} className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">{t('Cancel')}</button>
              <button type="submit" disabled={busy} className="px-4 py-1.5 text-xs font-semibold bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg disabled:opacity-60">
                {busy ? t('Saving...') : t('Create Dispatch')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Status Transition / Receipt Modal */}
      {statusModal && (
        <div className="fixed inset-0 bg-black/55 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleConfirmStatus} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl w-full max-w-md p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-[#E8E2D9] dark:border-[#332720] pb-2.5">
              <div>
                <h4 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                  {statusModal.record.dispatch_no} → {statusModal.nextStatus}
                </h4>
                <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{statusModal.record.item_summary}</div>
              </div>
              <button type="button" onClick={() => setStatusModal(null)} className="p-1 rounded"><X className="w-4 h-4" /></button>
            </div>
            <div className="space-y-2.5 text-xs">
              {statusModal.nextStatus === 'Received' && (
                <div>
                  <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Received By (Full Name)')} *</label>
                  <input required value={receivedByName} onChange={(e) => setReceivedByName(e.target.value)} className="w-full px-2.5 py-1.5 border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
                </div>
              )}
              {(statusModal.nextStatus === 'Dispatched' || statusModal.nextStatus === 'Delivered') && (
                <div>
                  <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Driver / Courier Name')}</label>
                  <input value={statusDriverName} onChange={(e) => setStatusDriverName(e.target.value)} className="w-full px-2.5 py-1.5 border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
                </div>
              )}
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">
                  {statusModal.nextStatus === 'Discrepancy' ? `${t('Discrepancy Reason')} *` : t('Confirmation Note')}
                </label>
                <textarea required={statusModal.nextStatus === 'Discrepancy'} rows={2} value={statusNotes} onChange={(e) => setStatusNotes(e.target.value)} className="w-full px-2.5 py-1.5 border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setStatusModal(null)} className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">{t('Cancel')}</button>
              <button
                type="submit"
                disabled={busy}
                className={`px-4 py-1.5 text-xs font-semibold text-white rounded-lg disabled:opacity-60 ${
                  statusModal.nextStatus === 'Received' ? 'bg-[#15803D]' : statusModal.nextStatus === 'Discrepancy' ? 'bg-[#B91C1C]' : 'bg-[#4A2C1D] dark:bg-[#B47B2B]'
                }`}
              >
                {busy ? t('Updating...') : `${t('Confirm')} ${statusModal.nextStatus}`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Audit History Modal */}
      {auditModal && (
        <div className="fixed inset-0 bg-black/55 z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl w-full max-w-lg max-h-[80vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E8E2D9] dark:border-[#332720] bg-[#FAF8F5] dark:bg-[#241C17] flex items-center justify-between">
              <div className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                {t('Audit Trail')} · {auditModal.dispatchNo}
              </div>
              <button type="button" onClick={() => setAuditModal(null)} className="p-1 rounded"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-4 overflow-y-auto divide-y divide-[#F1ECE4] dark:divide-[#2A201A] text-xs">
              {auditModal.logs.length === 0 ? (
                <div className="text-[#6B5E53] dark:text-[#B5A89B] py-4 text-center">{t('No audit entries found.')}</div>
              ) : (
                auditModal.logs.map((l) => (
                  <div key={l.id} className="py-2.5 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{l.action}</span>
                      <span className="font-mono-num text-[10px] text-[#6B5E53] dark:text-[#B5A89B]">{l.created_at}</span>
                    </div>
                    <div className="text-[#6B5E53] dark:text-[#B5A89B]">
                      By <strong className="font-mono-num">{l.username}</strong>{l.details ? ` · ${l.details}` : ''}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
