import React, { useEffect, useState } from 'react';
import { RotateCcw, Plus, Download, Wallet, QrCode, X, Printer, UserPen, ExternalLink } from 'lucide-react';
import { apiFetch } from '../api.ts';
import { usePreferences } from '../i18n.tsx';
import { exportRowsToCSV, formatETB, hasModuleAccess, type AuthUser } from '../types.ts';
import { extractShopInfo, type ShopHeaderInfo } from '../utils/orderPdf.ts';
import type { PrintableReportConfig } from '../utils/reportPdf.ts';
import { ReceiptBillSlip, normalizeTransactionToSlip, type BillSlipData } from './ReceiptBillSlip.tsx';
import { ReportPrintModal } from './ReportPrintModal.tsx';

export function SalesAndCustomersView({ mode, user }: { mode: 'sales' | 'customers'; user: AuthUser }) {
  const { t } = usePreferences();
  const [sales, setSales] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [showNewCust, setShowNewCust] = useState(false);
  const [custForm, setCustForm] = useState({
    name: '',
    customerType: 'Credit Client',
    tinNumber: '',
    contactPerson: '',
    phone: '',
    email: '',
    address: '',
    creditLimit: '50000',
    isCreditClient: true,
  });
  const [editProfile, setEditProfile] = useState<any>(null);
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
  const [payModal, setPayModal] = useState<any>(null);
  const [payAmount, setPayAmount] = useState('');
  const [slipModal, setSlipModal] = useState<BillSlipData | null>(null);
  const [shopInfo, setShopInfo] = useState<ShopHeaderInfo>(() => extractShopInfo({}));
  const [printReport, setPrintReport] = useState<PrintableReportConfig | null>(null);

  const load = async () => {
    const cfgPromise = apiFetch('/api/settings').catch(() => ({}));
    if (mode === 'sales') {
      const [sList, cfg] = await Promise.all([apiFetch('/api/sales'), cfgPromise]);
      setSales(sList);
      setShopInfo(extractShopInfo(cfg || {}));
    } else {
      const [cList, cfg] = await Promise.all([apiFetch('/api/customers'), cfgPromise]);
      setCustomers(cList);
      setShopInfo(extractShopInfo(cfg || {}));
    }
  };

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [mode]);

  const handleReturn = async (id: number, receiptNo: string) => {
    setError('');
    try {
      await apiFetch(`/api/sales/${id}/return`, { method: 'POST', body: JSON.stringify({ reason: `Customer return for ${receiptNo}` }) });
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const handleAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/customers', {
        method: 'POST',
        body: JSON.stringify({ ...custForm, creditLimit: Number(custForm.creditLimit) }),
      });
      setShowNewCust(false);
      setCustForm({
        name: '',
        customerType: 'Credit Client',
        tinNumber: '',
        contactPerson: '',
        phone: '',
        email: '',
        address: '',
        creditLimit: '50000',
        isCreditClient: true,
      });
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const openEditProfile = (c: any) => {
    setEditProfile(c);
    setProfileForm({
      name: c.name || '',
      tinNumber: c.tin_number || '',
      contactPerson: c.contact_person || '',
      phone: c.phone || '',
      email: c.email || '',
      address: c.address || '',
      creditLimit: String(c.credit_limit ?? 50000),
      isCreditClient: Boolean(c.is_credit_client),
      portalEnabled: c.portal_enabled !== false,
    });
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editProfile) return;
    setError('');
    try {
      await apiFetch(`/api/customers/${editProfile.id}/profile`, {
        method: 'PUT',
        body: JSON.stringify({ ...profileForm, creditLimit: Number(profileForm.creditLimit || 0) }),
      });
      setEditProfile(null);
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModal) return;
    setError('');
    try {
      await apiFetch(`/api/customers/${payModal.id}/payment`, {
        method: 'POST',
        body: JSON.stringify({ amount: Number(payAmount), paymentAccountCode: '1010' }),
      });
      setPayModal(null);
      setPayAmount('');
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  if (mode === 'sales') {
    const filtered = sales.filter((s) =>
      !search || s.receipt_no.toLowerCase().includes(search.toLowerCase()) || s.customer_name.toLowerCase().includes(search.toLowerCase())
    );
    const completedSales = filtered.filter((s) => s.status === 'Completed');
    const completedTotal = completedSales.reduce((sum, s) => sum + Number(s.total_amount || 0), 0);
    const vatTotal = completedSales.reduce((sum, s) => sum + Number(s.tax_amount || 0), 0);
    const returnedCount = filtered.length - completedSales.length;
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 no-print">
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Total Receipts')}</div>
            <div className="font-mono-num text-lg font-bold text-[#1F1713] dark:text-[#F5EFE6] mt-0.5">{filtered.length}</div>
          </div>
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Completed Sales')}</div>
            <div className="font-mono-num text-base font-bold text-[#15803D] dark:text-[#4ADE80] mt-0.5">{formatETB(completedTotal)}</div>
          </div>
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('VAT Collected')}</div>
            <div className="font-mono-num text-base font-bold text-[#B47B2B] dark:text-[#E5B966] mt-0.5">{formatETB(vatTotal)}</div>
          </div>
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Returns')}</div>
            <div className={`font-mono-num text-lg font-bold mt-0.5 ${returnedCount > 0 ? 'text-[#B91C1C] dark:text-[#FCA5A5]' : 'text-[#1F1713] dark:text-[#F5EFE6]'}`}>{returnedCount}</div>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 no-print">
          <div>
            <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Sales Transactions & Returns')}</h2>
            <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
              {t('Real-time POS receipts, QR bill slips, payment breakdowns, and authorized inventory returns')}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('Search receipt or customer...')}
              className="px-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
            />
            <button
              type="button"
              onClick={() => exportRowsToCSV('fikir-sales.csv', filtered)}
              className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg flex items-center gap-1.5 hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6]"
            >
              <Download className="w-3.5 h-3.5" /> {t('Export CSV')}
            </button>
            <button
              type="button"
              onClick={() => {
                const completed = filtered.filter((s) => s.status === 'Completed');
                const completedTotal = completed.reduce((sum, s) => sum + Number(s.total_amount || 0), 0);
                const vatTotal = completed.reduce((sum, s) => sum + Number(s.tax_amount || 0), 0);
                const returnedCount = filtered.length - completed.length;
                setPrintReport({
                  reportKey: 'sales-transactions-report',
                  title: 'Sales Transactions & Returns Report',
                  subtitle: search ? `Filtered by "${search}"` : 'POS Receipts, Payment Methods & VAT Summary',
                  defaultOrientation: 'landscape',
                  meta: [
                    { label: 'Total Receipts', value: String(filtered.length) },
                    { label: 'Search Filter', value: search || 'All' },
                  ],
                  kpis: [
                    { label: 'Total Receipts', value: String(filtered.length) },
                    { label: 'Completed Sales', value: formatETB(completedTotal), tone: 'positive' },
                    { label: 'VAT Collected', value: formatETB(vatTotal), tone: 'accent' },
                    { label: 'Returns', value: String(returnedCount), tone: returnedCount > 0 ? 'negative' : 'default' },
                  ],
                  sections: [
                    {
                      title: 'Sales Transactions Register',
                      columns: [
                        { key: 'receipt', label: 'Receipt #' },
                        { key: 'date', label: 'Date & Time' },
                        { key: 'branch', label: 'Branch / Cashier' },
                        { key: 'customer', label: 'Customer' },
                        { key: 'method', label: 'Payment' },
                        { key: 'vat', label: 'VAT (ETB)', align: 'right' },
                        { key: 'total', label: 'Total (ETB)', align: 'right' },
                        { key: 'status', label: 'Status' },
                      ],
                      rows: filtered.map((s) => ({
                        receipt: s.receipt_no,
                        date: s.created_at,
                        branch: `${s.branch_name.split(' ')[0]} · ${s.cashier_name}`,
                        customer: s.customer_name,
                        method: s.payment_method,
                        vat: formatETB(s.tax_amount),
                        total: formatETB(s.total_amount),
                        status: s.status,
                      })),
                      totalsRow: {
                        receipt: `TOTAL (${filtered.length})`,
                        date: '',
                        branch: '',
                        customer: '',
                        method: '',
                        vat: formatETB(vatTotal),
                        total: formatETB(completedTotal),
                        status: '',
                      },
                    },
                  ],
                });
              }}
              className="px-3.5 py-1.5 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" /> {t('Print Sales Report')}
            </button>
          </div>
        </div>
        {error && (
          <div className="p-3 bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] rounded-lg text-xs text-[#B91C1C] dark:text-[#FCA5A5] no-print">
            {error}
          </div>
        )}
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto no-print">
          <table className="w-full text-xs">
            <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-b border-[#E8E2D9] dark:border-[#332720]">
              <tr>
                <th className="text-left px-4 py-3 font-semibold">{t('Receipt')}</th>
                <th className="text-left px-4 py-3 font-semibold">{t('Date & Time')}</th>
                <th className="text-left px-4 py-3 font-semibold">{t('Branch / Cashier')}</th>
                <th className="text-left px-4 py-3 font-semibold">{t('Customer')}</th>
                <th className="text-left px-4 py-3 font-semibold">{t('Payment')}</th>
                <th className="text-right px-4 py-3 font-semibold">{t('VAT')}</th>
                <th className="text-right px-4 py-3 font-semibold">{t('Total')}</th>
                <th className="text-left px-4 py-3 font-semibold">{t('Status')}</th>
                <th className="text-right px-4 py-3 font-semibold">{t('Action')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
              {filtered.map((s) => (
                <tr key={s.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                  <td className="px-4 py-2.5 font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{s.receipt_no}</td>
                  <td className="px-4 py-2.5 font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">{s.created_at}</td>
                  <td className="px-4 py-2.5">{s.branch_name.split(' ')[0]} · {s.cashier_name}</td>
                  <td className="px-4 py-2.5">{s.customer_name}</td>
                  <td className="px-4 py-2.5">{s.payment_method}</td>
                  <td className="px-4 py-2.5 text-right font-mono-num">{formatETB(s.tax_amount)}</td>
                  <td className="px-4 py-2.5 text-right font-mono-num font-semibold">{formatETB(s.total_amount)}</td>
                  <td className="px-4 py-2.5 font-medium">
                    <span className={s.status === 'Completed' ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#B91C1C] dark:text-[#F87171]'}>
                      {t(s.status)}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSlipModal(normalizeTransactionToSlip(s))}
                        className="px-2.5 py-1 text-[11px] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#4A2C1D] dark:text-[#E5B966] rounded inline-flex items-center gap-1"
                      >
                        <QrCode className="w-3 h-3" /> {t('Bill Slip')}
                      </button>
                      {s.status === 'Completed' && hasModuleAccess(user, 'sales', 'approve') && (
                        <button
                          type="button"
                          onClick={() => handleReturn(s.id, s.receipt_no)}
                          className="px-2.5 py-1 text-[11px] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B91C1C] text-[#B91C1C] dark:text-[#F87171] rounded inline-flex items-center gap-1"
                        >
                          <RotateCcw className="w-3 h-3" /> {t('Return')}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {slipModal && (
          <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
            <div className="w-full max-w-xs space-y-2">
              <div className="flex justify-end no-print">
                <button
                  type="button"
                  onClick={() => setSlipModal(null)}
                  className="p-1.5 bg-white dark:bg-[#1B1512] rounded-full border border-[#E8E2D9] dark:border-[#332720] text-[#1F1713] dark:text-[#F5EFE6] hover:border-[#B47B2B]"
                  aria-label="Close Bill Slip"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ReceiptBillSlip slip={slipModal} onPrint={() => window.print()} />
            </div>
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

  // Customers View
  const totalCustomers = customers.length;
  const creditClientsCount = customers.filter((c) => c.is_credit_client || c.customer_type === 'Credit Client').length;
  const totalReceivable = customers.reduce((s, c) => s + Number(c.balance || 0), 0);
  const portalEnabledCount = customers.filter((c) => c.portal_enabled).length;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Total Accounts')}</div>
          <div className="font-mono-num text-lg font-bold text-[#1F1713] dark:text-[#F5EFE6] mt-0.5">{totalCustomers}</div>
        </div>
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Credit Clients')}</div>
          <div className="font-mono-num text-lg font-bold text-[#4A2C1D] dark:text-[#E5B966] mt-0.5">{creditClientsCount}</div>
        </div>
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Portal Enabled')}</div>
          <div className="font-mono-num text-lg font-bold text-[#B47B2B] dark:text-[#E5B966] mt-0.5">{portalEnabledCount}</div>
        </div>
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Outstanding Receivables')}</div>
          <div className={`font-mono-num text-base font-bold mt-0.5 ${totalReceivable > 0 ? 'text-[#B91C1C] dark:text-[#FCA5A5]' : 'text-[#15803D] dark:text-[#4ADE80]'}`}>{formatETB(totalReceivable)}</div>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
        <div>
          <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Customers & Accounts Receivable')}</h2>
          <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
            {t('Corporate hotel accounts, VIP retail loyalty points, credit limits, and collections')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const totalLimit = customers.reduce((s, c) => s + Number(c.credit_limit || 0), 0);
              const totalBal = customers.reduce((s, c) => s + Number(c.balance || 0), 0);
              setPrintReport({
                reportKey: 'customers-receivables-report',
                title: 'Customers & Accounts Receivable Report',
                subtitle: 'Corporate & Retail Accounts, Credit Limits & Outstanding Balances',
                kpis: [
                  { label: 'Total Accounts', value: String(customers.length) },
                  { label: 'Total Credit Limit', value: formatETB(totalLimit), tone: 'accent' },
                  { label: 'Outstanding Receivables', value: formatETB(totalBal), tone: totalBal > 0 ? 'negative' : 'positive' },
                ],
                sections: [
                  {
                    title: 'Customer Accounts & Receivable Balances',
                    columns: [
                      { key: 'code', label: 'Code' },
                      { key: 'name', label: 'Customer Name' },
                      { key: 'type', label: 'Type' },
                      { key: 'phone', label: 'Phone' },
                      { key: 'limit', label: 'Credit Limit', align: 'right' },
                      { key: 'balance', label: 'Outstanding Balance', align: 'right' },
                      { key: 'pts', label: 'Loyalty Pts', align: 'right' },
                    ],
                    rows: customers.map((c) => ({
                      code: c.code,
                      name: c.name,
                      type: c.customer_type,
                      phone: c.phone || '—',
                      limit: Number(c.credit_limit || 0) > 0 ? formatETB(c.credit_limit) : (c.is_credit_client ? 'No Limit' : formatETB(0)),
                      balance: formatETB(c.balance),
                      pts: c.loyalty_points ?? 0,
                    })),
                    totalsRow: {
                      code: 'TOTAL',
                      name: `${customers.length} customers`,
                      type: '',
                      phone: '',
                      limit: formatETB(totalLimit),
                      balance: formatETB(totalBal),
                      pts: '',
                    },
                  },
                ],
              });
            }}
            className="px-3 py-2 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg flex items-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5 text-[#B47B2B]" /> {t('Print Receivables Report')}
          </button>
          <a
            href="/client-portal"
            className="px-3 py-2 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#4A2C1D] dark:text-[#E5B966] rounded-lg flex items-center gap-1.5"
          >
            <ExternalLink className="w-3.5 h-3.5" /> Client Portal
          </a>
          {hasModuleAccess(user, 'customers', 'create') && (
            <button
              type="button"
              onClick={() => setShowNewCust(true)}
              className="px-3.5 py-2 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> {t('Add Customer')}
            </button>
          )}
        </div>
      </div>
      {error && (
        <div className="p-3 bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] rounded-lg text-xs text-[#B91C1C] dark:text-[#FCA5A5]">
          {error}
        </div>
      )}
      <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-b border-[#E8E2D9] dark:border-[#332720]">
            <tr>
              <th className="text-left px-4 py-3 font-semibold">{t('Code')}</th>
              <th className="text-left px-4 py-3 font-semibold">{t('Customer Name')}</th>
              <th className="text-left px-4 py-3 font-semibold">TIN / Contact</th>
              <th className="text-left px-4 py-3 font-semibold">{t('Type')}</th>
              <th className="text-left px-4 py-3 font-semibold">{t('Phone')}</th>
              <th className="text-right px-4 py-3 font-semibold">{t('Credit Limit')}</th>
              <th className="text-right px-4 py-3 font-semibold">Pending Orders</th>
              <th className="text-right px-4 py-3 font-semibold">{t('Outstanding Balance')}</th>
              <th className="text-right px-4 py-3 font-semibold">{t('Action')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
            {customers.map((c) => (
              <tr key={c.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                <td className="px-4 py-2.5 font-mono-num">{c.code}</td>
                <td className="px-4 py-2.5 font-medium text-[#1F1713] dark:text-[#F5EFE6]">
                  {c.name}
                  {c.portal_enabled && (
                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] text-[10px] text-[#B47B2B]">
                      Portal
                    </span>
                  )}
                </td>
                <td className="px-4 py-2.5 text-[11px]">
                  <div className="font-mono-num">TIN: {c.tin_number || '—'}</div>
                  <div className="text-[#6B5E53] dark:text-[#B5A89B]">{c.contact_person || 'No contact'}</div>
                </td>
                <td className="px-4 py-2.5">{c.customer_type}</td>
                <td className="px-4 py-2.5 font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">{c.phone || '—'}</td>
                <td className="px-4 py-2.5 text-right font-mono-num">{Number(c.credit_limit || 0) > 0 ? formatETB(c.credit_limit) : (c.is_credit_client ? 'No Limit' : formatETB(0))}</td>
                <td className="px-4 py-2.5 text-right font-mono-num text-[#B45309] dark:text-[#FBBF24]">
                  {formatETB(c.pending_orders_total || 0)}
                </td>
                <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-[#B45309] dark:text-[#FBBF24]">{formatETB(c.balance)}</td>
                <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1.5">
                  {hasModuleAccess(user, 'customers', 'edit') && (
                    <button
                      type="button"
                      onClick={() => openEditProfile(c)}
                      className="px-2 py-1 text-[11px] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded inline-flex items-center gap-1"
                    >
                      <UserPen className="w-3 h-3" /> Profile
                    </button>
                  )}
                  {c.balance > 0 && (
                    <button
                      type="button"
                      onClick={() => { setPayModal(c); setPayAmount(String(c.balance)); }}
                      className="px-2.5 py-1 text-[11px] bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded inline-flex items-center gap-1"
                    >
                      <Wallet className="w-3 h-3" /> {t('Collect Payment')}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showNewCust && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleAddCustomer} className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-md space-y-3">
            <h3 className="text-sm font-semibold">{t('New Customer Account')}</h3>
            <div>
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Full Name or Company')}</label>
              <input required placeholder="e.g. Gambella University" value={custForm.name} onChange={(e) => setCustForm({ ...custForm, name: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Customer Type')}</label>
                <select value={custForm.customerType} onChange={(e) => setCustForm({ ...custForm, customerType: e.target.value, isCreditClient: e.target.value === 'Credit Client' })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                  <option value="Credit Client">Credit Client</option>
                  <option value="Corporate">Corporate</option>
                  <option value="VIP Retail">VIP Retail</option>
                  <option value="Retail">Retail</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Phone')}</label>
                <input required placeholder="+251..." value={custForm.phone} onChange={(e) => setCustForm({ ...custForm, phone: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('TIN Number')}</label>
                <input placeholder="e.g. 0012345678" value={custForm.tinNumber} onChange={(e) => setCustForm({ ...custForm, tinNumber: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Contact Person')}</label>
                <input placeholder="Full name" value={custForm.contactPerson} onChange={(e) => setCustForm({ ...custForm, contactPerson: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Email (optional)')}</label>
              <input type="email" placeholder="client@email.com" value={custForm.email} onChange={(e) => setCustForm({ ...custForm, email: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Credit Limit (ETB)')}</label>
              <input type="number" min="0" placeholder="0 (leave 0 for cash only)" value={custForm.creditLimit} onChange={(e) => setCustForm({ ...custForm, creditLimit: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowNewCust(false)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">{t('Cancel')}</button>
              <button type="submit" className="px-4 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg">{t('Save Customer')}</button>
            </div>
          </form>
        </div>
      )}

      {editProfile && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveProfile} className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-lg space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Edit Client Profile · {editProfile.code}</h3>
              <button type="button" onClick={() => setEditProfile(null)}><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-[#6B5E53] mb-1">Client Name *</label>
                <input required value={profileForm.name} onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] mb-1">TIN Number</label>
                <input value={profileForm.tinNumber} onChange={(e) => setProfileForm({ ...profileForm, tinNumber: e.target.value })} className="w-full px-3 py-2 text-xs font-mono-num border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] mb-1">Contact Person</label>
                <input value={profileForm.contactPerson} onChange={(e) => setProfileForm({ ...profileForm, contactPerson: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] mb-1">Contact Phone</label>
                <input value={profileForm.phone} onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })} className="w-full px-3 py-2 text-xs font-mono-num border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] mb-1">Email</label>
                <input type="email" value={profileForm.email} onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] mb-1">Credit Limit (ETB)</label>
                <input type="number" step="0.01" value={profileForm.creditLimit} onChange={(e) => setProfileForm({ ...profileForm, creditLimit: e.target.value })} className="w-full px-3 py-2 text-xs font-mono-num border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-[#6B5E53] mb-1">Address</label>
              <input value={profileForm.address} onChange={(e) => setProfileForm({ ...profileForm, address: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            </div>
            <div className="flex gap-4 text-xs pt-1">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={profileForm.isCreditClient} onChange={(e) => setProfileForm({ ...profileForm, isCreditClient: e.target.checked })} />
                <span>Credit Client</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={profileForm.portalEnabled} onChange={(e) => setProfileForm({ ...profileForm, portalEnabled: e.target.checked })} />
                <span>Portal Enabled</span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditProfile(null)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">{t('Cancel')}</button>
              <button type="submit" className="px-4 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg">Save Profile</button>
            </div>
          </form>
        </div>
      )}

      {payModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleRecordPayment} className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-sm space-y-3">
            <h3 className="text-sm font-semibold">{t('Collect Payment')} · {payModal.name}</h3>
            <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">Balance: {formatETB(payModal.balance)}</p>
            <div>
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Payment Amount (ETB)')}</label>
              <input type="number" step="0.01" min="0.01" required placeholder="0.00" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPayModal(null)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">{t('Cancel')}</button>
              <button type="submit" className="px-4 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg">{t('Post Collection')}</button>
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
