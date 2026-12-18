import { useEffect, useState } from 'react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import { Line, Doughnut } from 'react-chartjs-2';
import { AlertTriangle, Calendar, ArrowUpRight, Printer } from 'lucide-react';
import { apiFetch } from '../api.ts';
import { usePreferences } from '../i18n.tsx';
import { formatETB, type PageId } from '../types.ts';
import { extractShopInfo, type ShopHeaderInfo } from '../utils/orderPdf.ts';
import type { PrintableReportConfig } from '../utils/reportPdf.ts';
import { ReportPrintModal } from './ReportPrintModal.tsx';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, BarElement, ArcElement, Tooltip, Legend, Filler);

interface DashboardViewProps {
  onNavigate: (page: PageId) => void;
  userName?: string;
}

export function DashboardView({ onNavigate, userName }: DashboardViewProps) {
  const { theme, t } = usePreferences();
  const isDark = theme === 'dark';

  const [branchId, setBranchId] = useState('all');
  const [dateFrom, setDateFrom] = useState(() => new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10));
  const [dateTo, setDateTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [branches, setBranches] = useState<any[]>([]);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [shopInfo, setShopInfo] = useState<ShopHeaderInfo>(() => extractShopInfo({}));
  const [printReport, setPrintReport] = useState<PrintableReportConfig | null>(null);

  useEffect(() => {
    apiFetch('/api/branches').then(setBranches).catch(() => {});
    apiFetch('/api/settings').then((cfg) => setShopInfo(extractShopInfo(cfg || {}))).catch(() => {});
  }, []);

  useEffect(() => {
    setLoading(true);
    apiFetch(`/api/dashboard?branchId=${branchId}&dateFrom=${dateFrom}&dateTo=${dateTo}`)
      .then(setData)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [branchId, dateFrom, dateTo]);

  if (loading && !data) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {[...Array(8)].map((_, i) => (
          <div key={i} className="h-24 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl animate-pulse" />
        ))}
      </div>
    );
  }

  const k = data?.kpis || {};
  const salesChartData = {
    labels: (data?.salesChart || []).map((r: any) => r.day.slice(5)),
    datasets: [
      {
        label: 'Daily Revenue (ETB)',
        data: (data?.salesChart || []).map((r: any) => r.revenue),
        borderColor: isDark ? '#D9A441' : '#4A2C1D',
        backgroundColor: isDark ? 'rgba(217, 164, 65, 0.16)' : 'rgba(180, 123, 43, 0.14)',
        fill: true,
        tension: 0.32,
        pointRadius: 3,
      },
    ],
  };

  const invChartData = {
    labels: (data?.inventoryMovementChart || []).slice(0, 6).map((c: any) => t(c.category)),
    datasets: [
      {
        data: (data?.inventoryMovementChart || []).slice(0, 6).map((c: any) => c.value),
        backgroundColor: isDark
          ? ['#D9A441', '#B47B2B', '#E5B966', '#8C5B32', '#6E4B3A', '#A68A64']
          : ['#4A2C1D', '#B47B2B', '#7C5338', '#D9A441', '#261B16', '#A68A64'],
        borderWidth: 0,
      },
    ],
  };

  return (
    <div className="space-y-6">
      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl px-5 py-3.5">
        <div>
          <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Executive Operations Overview')}</h2>
          <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
            {t('Real-time consolidated bakery metrics across sales, production, inventory, and finance')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
            className="px-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]"
          >
            <option value="all">{t('All Branches (Consolidated)')}</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
          <div className="flex items-center gap-1.5 text-xs text-[#6B5E53] dark:text-[#B5A89B] bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg px-2.5 py-1">
            <Calendar className="w-3.5 h-3.5" />
            <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="bg-transparent text-xs focus:outline-none dark:text-[#F5EFE6]" />
            <span>-</span>
            <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="bg-transparent text-xs focus:outline-none dark:text-[#F5EFE6]" />
          </div>
          <button
            type="button"
            disabled={!data}
            onClick={() => {
              const branchLabel =
                branchId === 'all'
                  ? 'All Branches (Consolidated)'
                  : branches.find((b) => String(b.id) === String(branchId))?.name || `Branch ${branchId}`;
              setPrintReport({
                reportKey: 'executive-operations-summary',
                title: 'Executive Operations Summary Report',
                subtitle: `${branchLabel} · Period: ${dateFrom} to ${dateTo}`,
                defaultOrientation: 'portrait',
                meta: [
                  { label: 'Branch Scope', value: branchLabel },
                  { label: 'Date Range', value: `${dateFrom} to ${dateTo}` },
                ],
                kpis: [
                  { label: "Today's Total Sales", value: formatETB(k.todaySales), tone: 'positive' },
                  { label: 'Daily Kitchen Expense', value: formatETB(k.todayKitchenExpense), tone: 'accent' },
                  { label: 'Net Profit', value: formatETB(k.netProfit), tone: Number(k.netProfit || 0) >= 0 ? 'positive' : 'negative' },
                  { label: 'Cash & Bank', value: formatETB(k.cashBankBalance), tone: 'accent' },
                ],
                sections: [
                  {
                    title: 'Financial & Operational KPIs',
                    columns: [
                      { key: 'metric', label: 'Indicator' },
                      { key: 'detail', label: 'Details' },
                      { key: 'amount', label: 'Value (ETB)', align: 'right' },
                    ],
                    rows: [
                      { metric: "Today's Total Sales", detail: `${k.todayTransactions || 0} receipts`, amount: formatETB(k.todaySales) },
                      { metric: 'Period Kitchen Expense', detail: `${k.todayKitchenEntries || 0} today logs`, amount: formatETB(k.periodKitchenExpense) },
                      { metric: 'Monthly Sales', detail: 'Incl. VAT & corporate', amount: formatETB(k.monthSales) },
                      { metric: 'Gross Profit', detail: 'Net sales minus COGS', amount: formatETB(k.grossProfit) },
                      { metric: 'Net Profit', detail: `After ${formatETB(k.totalExpenses)} expenses`, amount: formatETB(k.netProfit) },
                      { metric: 'Cash & Bank Balances', detail: 'Cash, CBE, Dashen & Telebirr', amount: formatETB(k.cashBankBalance) },
                      { metric: 'Current Inventory Valuation', detail: 'FIFO warehouse valuation', amount: formatETB(k.inventoryValue) },
                      { metric: 'Receivables / Payables', detail: `Payable: ${formatETB(k.supplierBalances)}`, amount: formatETB(k.customerBalances) },
                    ],
                  },
                  {
                    title: 'Daily Sales Performance Trend',
                    columns: [
                      { key: 'day', label: 'Date' },
                      { key: 'revenue', label: 'Daily Revenue (ETB)', align: 'right' },
                    ],
                    rows: (data?.salesChart || []).map((r: any) => ({
                      day: r.day,
                      revenue: formatETB(r.revenue),
                    })),
                  },
                  {
                    title: 'Top Selling Products',
                    columns: [
                      { key: 'name', label: 'Product' },
                      { key: 'qty', label: 'Units Sold', align: 'right' },
                      { key: 'rev', label: 'Revenue (ETB)', align: 'right' },
                    ],
                    rows: (data?.bestSellers || []).map((b: any) => ({
                      name: t(b.name),
                      qty: b.total_qty,
                      rev: formatETB(b.total_revenue),
                    })),
                  },
                  {
                    title: 'Daily Kitchen Material Consumption',
                    columns: [
                      { key: 'date', label: 'Date / Log #' },
                      { key: 'section', label: 'Section & Staff' },
                      { key: 'items', label: 'Materials Used' },
                      { key: 'cost', label: 'Expense (ETB)', align: 'right' },
                    ],
                    rows: (data?.dailyKitchenConsumptions || []).map((kc: any) => ({
                      date: `${kc.consumption_date} (${kc.consumption_no})`,
                      section: `${kc.kitchen_section} · ${kc.recorded_by_name}`,
                      items: kc.items_summary || `${kc.item_count} items`,
                      cost: formatETB(kc.total_cost),
                    })),
                  },
                ],
              });
            }}
            className="px-3.5 py-1.5 text-xs font-medium bg-[#4A2C1D] hover:bg-[#3A2216] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Printer className="w-3.5 h-3.5" /> {t('Print Executive Summary')}
          </button>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {[
          { label: t("Today's Total Sales"), value: formatETB(k.todaySales), sub: `${k.todayTransactions || 0} completed receipts`, target: 'sales' as PageId },
          { label: t('Daily Kitchen Expense'), value: formatETB(k.todayKitchenExpense), sub: `${k.todayKitchenEntries || 0} kitchen logs · ${formatETB(k.periodKitchenExpense)}`, target: 'production' as PageId },
          { label: t('Monthly Sales (Dec)'), value: formatETB(k.monthSales), sub: 'Incl. 15% VAT & retail', target: 'business_reports' as PageId },
          { label: t('Gross Profit'), value: formatETB(k.grossProfit), sub: 'Net sales minus COGS', target: 'financial_reports' as PageId },
          { label: t('Net Profit'), value: formatETB(k.netProfit), sub: `After ${formatETB(k.totalExpenses)} expenses`, target: 'financial_reports' as PageId },
          { label: t('Cash & Bank Balances'), value: formatETB(k.cashBankBalance), sub: 'Cash, CBE, Dashen & Telebirr', target: 'accounting' as PageId },
          { label: t('Current Inventory Value'), value: formatETB(k.inventoryValue), sub: 'FIFO warehouse valuation', target: 'inventory' as PageId },
          { label: t('Pending Purchases'), value: formatETB(k.pendingPurchasesValue), sub: `${k.pendingPurchasesCount || 0} open POs`, target: 'purchasing' as PageId },
          { label: t('Receivables / Payables'), value: formatETB(k.customerBalances), sub: `Payable: ${formatETB(k.supplierBalances)}`, target: 'customers' as PageId },
        ].map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={() => onNavigate(card.target)}
            className="text-left bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] dark:hover:border-[#D9A441] rounded-xl p-4 transition-colors group"
          >
            <div className="flex items-center justify-between text-xs text-[#6B5E53] dark:text-[#B5A89B]">
              <span>{card.label}</span>
              <ArrowUpRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 text-[#B47B2B] dark:text-[#E5B966] transition-opacity" />
            </div>
            <div className="font-mono-num text-xl font-semibold text-[#1F1713] dark:text-[#F5EFE6] mt-1.5">{card.value}</div>
            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mt-1">{card.sub}</div>
          </button>
        ))}
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Sales Performance Trend')}</h3>
              <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">{t('Daily POS & corporate revenue in ETB')}</p>
            </div>
            <button onClick={() => onNavigate('business_reports')} className="text-xs font-medium text-[#B47B2B] dark:text-[#E5B966] hover:underline whitespace-nowrap">
              {t('Full Sales Report')}
            </button>
          </div>
          <div className="h-64">
            <Line
              data={salesChartData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                  y: {
                    beginAtZero: true,
                    grid: { color: isDark ? '#2A201A' : '#F1ECE4' },
                    ticks: { color: isDark ? '#B5A89B' : '#6B5E53' },
                  },
                  x: {
                    grid: { display: false },
                    ticks: { color: isDark ? '#B5A89B' : '#6B5E53' },
                  },
                },
              }}
            />
          </div>
        </div>

        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Inventory Valuation Mix')}</h3>
              <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">{t('Stock value by category')}</p>
            </div>
            <button onClick={() => onNavigate('inventory')} className="text-xs font-medium text-[#B47B2B] dark:text-[#E5B966] hover:underline whitespace-nowrap">
              {t('View Stock')}
            </button>
          </div>
          <div className="h-64 flex items-center justify-center">
            <Doughnut
              data={invChartData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                  legend: {
                    position: 'bottom',
                    labels: {
                      boxWidth: 10,
                      font: { size: 11 },
                      color: isDark ? '#B5A89B' : '#4A2C1D',
                    },
                  },
                },
              }}
            />
          </div>
        </div>
      </div>

      {/* Operational Alerts & Live Feeds */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Low Stock & Expiring Batches */}
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Low-Stock & Expiring Alerts')}</h3>
            <AlertTriangle className="w-4 h-4 text-[#B45309] dark:text-[#FBBF24]" />
          </div>
          <div className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A] text-xs">
            {(data?.expiringProducts || []).slice(0, 3).map((ex: any) => (
              <div key={`exp-${ex.id}`} className="py-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">{t(ex.name)}</div>
                  <div className="text-[#B91C1C] dark:text-[#F87171]">Expires {ex.expiry_date} · Batch {ex.batch_number}</div>
                </div>
                <span className="font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6] whitespace-nowrap">{ex.qty_on_hand} {ex.unit}</span>
              </div>
            ))}
            {(data?.lowStockAlerts || []).slice(0, 3).map((ls: any) => (
              <div key={`ls-${ls.id}`} className="py-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">{t(ls.name)}</div>
                  <div className="text-[#B45309] dark:text-[#FBBF24]">Low stock · Reorder at {ls.reorder_level} {ls.unit}</div>
                </div>
                <span className="font-mono-num font-semibold text-[#B45309] dark:text-[#FBBF24] whitespace-nowrap">{ls.qty_on_hand} {ls.unit}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Best-Selling Products & Daily Production */}
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Best-Selling & Daily Bake')}</h3>
            <button onClick={() => onNavigate('production')} className="text-xs text-[#B47B2B] dark:text-[#E5B966] hover:underline">{t('Production')}</button>
          </div>
          <div className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A] text-xs">
            {(data?.bestSellers || []).slice(0, 4).map((b: any) => (
              <div key={b.id} className="py-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">{t(b.name)}</div>
                  <div className="text-[#6B5E53] dark:text-[#B5A89B]">{b.total_qty} units sold</div>
                </div>
                <span className="font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{formatETB(b.total_revenue)}</span>
              </div>
            ))}
            <div className="pt-3 mt-1">
              <div className="text-[11px] font-semibold text-[#6B5E53] dark:text-[#B5A89B] mb-1.5">{t("Today's Bake Schedule")}</div>
              {(data?.dailyProduction || []).slice(0, 3).map((p: any) => (
                <div key={p.order_no} className="flex items-center justify-between py-1">
                  <span className="text-[#1F1713] dark:text-[#F5EFE6] truncate">{t(p.product_name)}</span>
                  <span className="font-mono-num text-[#4A2C1D] dark:text-[#E5B966] whitespace-nowrap">{p.actual_qty || p.planned_qty} pcs · {p.status}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Recent Transactions & Attendance */}
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Recent POS & Attendance')}</h3>
            <button onClick={() => onNavigate('sales')} className="text-xs text-[#B47B2B] dark:text-[#E5B966] hover:underline">{t('All Sales')}</button>
          </div>
          <div className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A] text-xs">
            {(data?.recentTransactions || []).slice(0, 4).map((tx: any) => (
              <div key={tx.id} className="py-2 flex items-center justify-between gap-2">
                <div>
                  <div className="font-mono-num font-medium text-[#1F1713] dark:text-[#F5EFE6]">{tx.receipt_no}</div>
                  <div className="text-[#6B5E53] dark:text-[#B5A89B]">{tx.payment_method} · {tx.branch_name.split(' ')[0]}</div>
                </div>
                <span className="font-mono-num font-semibold text-[#15803D] dark:text-[#4ADE80]">{formatETB(tx.total_amount)}</span>
              </div>
            ))}
          </div>
          <div className="mt-4 pt-3 border-t border-[#F1ECE4] dark:border-[#2A201A] flex items-center justify-between text-xs">
            <span className="text-[#6B5E53] dark:text-[#B5A89B]">{t('Staff Attendance Today:')}</span>
            <div className="flex items-center gap-3 font-medium">
              {(data?.attendanceSummary || []).map((a: any) => (
                <span key={a.status} className="text-[#1F1713] dark:text-[#F5EFE6]">
                  {a.status}: <span className="font-mono-num">{a.count}</span>
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Daily Kitchen Expense & Material Consumption */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Daily Kitchen Expense')}</h3>
              <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                Today: <span className="font-mono-num font-semibold text-[#4A2C1D] dark:text-[#E5B966]">{formatETB(k.todayKitchenExpense)}</span> · Period:{' '}
                <span className="font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{formatETB(k.periodKitchenExpense)}</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('production')}
              className="px-3 py-1.5 text-xs font-medium bg-[#4A2C1D] hover:bg-[#3A2216] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg whitespace-nowrap shrink-0"
            >
              {t('Log Kitchen Usage')}
            </button>
          </div>
          {(data?.dailyKitchenConsumptions || []).length === 0 ? (
            <div className="py-8 text-center text-xs text-[#6B5E53] dark:text-[#B5A89B] border border-dashed border-[#E8E2D9] dark:border-[#332720] rounded-lg">
              No daily kitchen material consumption logged for {dateFrom} to {dateTo}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="border-b border-[#E8E2D9] dark:border-[#332720] text-[#6B5E53] dark:text-[#B5A89B]">
                  <tr>
                    <th className="text-left py-2 pr-3 font-medium">{t('Date')} / {t('Log #')}</th>
                    <th className="text-left py-2 pr-3 font-medium">{t('Kitchen Section')}</th>
                    <th className="text-left py-2 pr-3 font-medium">{t('Materials Used')}</th>
                    <th className="text-right py-2 font-medium">{t('Daily Expense')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                  {(data?.dailyKitchenConsumptions || []).map((kc: any) => (
                    <tr key={kc.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        <div className="font-mono-num font-medium text-[#1F1713] dark:text-[#F5EFE6]">{kc.consumption_date}</div>
                        <div className="font-mono-num text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{kc.consumption_no}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">{kc.kitchen_section}</div>
                        <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{kc.recorded_by_name} · {kc.branch_name}</div>
                      </td>
                      <td className="py-2.5 pr-3 text-[#6B5E53] dark:text-[#B5A89B] max-w-xs truncate" title={kc.items_summary || ''}>
                        {kc.items_summary || `${kc.item_count} items`}
                      </td>
                      <td className="py-2.5 text-right font-mono-num font-semibold text-[#4A2C1D] dark:text-[#E5B966] whitespace-nowrap">
                        {formatETB(kc.total_cost)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Top Kitchen Materials Used')}</h3>
              <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">{t('Total')}: <span className="font-mono-num font-semibold">{formatETB(k.periodKitchenExpense)}</span></p>
            </div>
            <button onClick={() => onNavigate('production')} className="text-xs font-medium text-[#B47B2B] dark:text-[#E5B966] hover:underline whitespace-nowrap shrink-0">
              {t('View Log')}
            </button>
          </div>
          {(data?.kitchenMaterialsSummary || []).length === 0 ? (
            <div className="py-8 text-center text-xs text-[#6B5E53] dark:text-[#B5A89B]">
              Material breakdown appears once daily consumption is logged.
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              {(data?.kitchenMaterialsSummary || []).map((mat: any) => {
                const pct = Number(k.periodKitchenExpense) > 0
                  ? Math.min(100, Math.round((Number(mat.total_cost) / Number(k.periodKitchenExpense)) * 100))
                  : 0;
                return (
                  <div key={`${mat.id}-${mat.unit}`} className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[#1F1713] dark:text-[#F5EFE6] truncate">{t(mat.product_name)}</span>
                      <span className="font-mono-num font-semibold text-[#4A2C1D] dark:text-[#E5B966] whitespace-nowrap">{formatETB(mat.total_cost)}</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                      <span className="font-mono-num">{Number(mat.total_qty).toLocaleString('en-US', { maximumFractionDigits: 2 })} {mat.unit}</span>
                      <span className="font-mono-num">{pct}%</span>
                    </div>
                    <div className="h-1.5 bg-[#F1ECE4] dark:bg-[#2A201A] rounded-full overflow-hidden">
                      <div className="h-full bg-[#B47B2B] dark:bg-[#D9A441]" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      <ReportPrintModal
        report={printReport}
        shop={shopInfo}
        userName={userName}
        onClose={() => setPrintReport(null)}
      />
    </div>
  );
}
