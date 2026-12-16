import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Printer,
  FileSpreadsheet,
  Clock,
  Lock,
  Calendar,
  UserCheck,
  History,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { apiFetch } from '../api.ts';
import { usePreferences } from '../i18n.tsx';
import { formatETB, type AuthUser } from '../types.ts';
import type { ShopHeaderInfo } from '../utils/orderPdf.ts';
import type { PrintableReportConfig } from '../utils/reportPdf.ts';

interface PosReportsModalProps {
  open: boolean;
  onClose: () => void;
  branchId: number;
  branchName: string;
  user: AuthUser;
  shop: ShopHeaderInfo;
  activeShift: any;
  onShiftChanged: () => void;
  onPrintReport: (report: PrintableReportConfig) => void;
}

type ReportTab = 'daily' | 'x_report' | 'z_report';

export function PosReportsModal({
  open,
  onClose,
  branchId,
  branchName,
  user,
  activeShift,
  onShiftChanged,
  onPrintReport,
}: PosReportsModalProps) {
  const { t } = usePreferences();
  const todayStr = new Date().toISOString().slice(0, 10);

  const [activeTab, setActiveTab] = useState<ReportTab>('daily');
  const [date, setDate] = useState<string>(todayStr);
  const [cashierId, setCashierId] = useState<string>(
    user.role_slug === 'pos_cashier' ? `user:${user.id}` : 'all'
  );
  const [shiftId, setShiftId] = useState<string>('all');

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Z-Report controls
  const [zScope, setZScope] = useState<'shift' | 'day'>(
    user.role_slug === 'pos_cashier' ? 'shift' : 'day'
  );
  const [zShiftId, setZShiftId] = useState<string>(activeShift?.id ? String(activeShift.id) : '');
  const [countedCash, setCountedCash] = useState<string>('');
  const [zNotes, setZNotes] = useState<string>('');
  const [closeOpenShifts, setCloseOpenShifts] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const isCashierOnly = user.role_slug === 'pos_cashier';

  const loadSummary = async (
    opts?: { nextDate?: string; nextCashier?: string; nextShift?: string }
  ) => {
    const d = opts?.nextDate ?? date;
    const c = opts?.nextCashier ?? cashierId;
    const s = opts?.nextShift ?? shiftId;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        branchId: String(branchId),
        date: d,
        cashierId: c || 'all',
        shiftId: s || 'all',
      });
      const res = await apiFetch(`/api/pos/reports/summary?${qs.toString()}`);
      setData(res);

      // Keep zShiftId synced to a valid shift
      const shiftsList: any[] = res?.shifts || [];
      if (shiftsList.length > 0) {
        const stillValid = shiftsList.some((sh) => String(sh.id) === zShiftId);
        if (!stillValid) {
          const preferred =
            shiftsList.find((sh) => sh.status === 'Open' && sh.cashier_id === user.id) ||
            shiftsList.find((sh) => sh.status === 'Open') ||
            shiftsList[0];
          if (preferred) setZShiftId(String(preferred.id));
        }
      } else {
        setZShiftId(activeShift?.id ? String(activeShift.id) : '');
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load POS report data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setStatusMsg(null);
    setError(null);
    loadSummary();
  }, [open, branchId, date, cashierId, shiftId]);

  // Update default counted cash when switching tab/scope/shift
  const selectedZShift =
    (data?.shifts || []).find((sh: any) => String(sh.id) === zShiftId) ||
    (activeShift && String(activeShift.id) === zShiftId ? activeShift : null);

  const zExpectedCash =
    zScope === 'shift' && selectedZShift
      ? Number(selectedZShift.expected_cash || 0)
      : Number(data?.totals?.expectedCashInDrawer || 0);

  useEffect(() => {
    if (!open) return;
    setCountedCash(String(zExpectedCash));
  }, [open, zScope, zShiftId, zExpectedCash]);

  if (!open) return null;

  const totals = data?.totals || {
    completedCount: 0,
    returnedCount: 0,
    grossSubtotal: 0,
    discountTotal: 0,
    taxTotal: 0,
    netSalesTotal: 0,
    returnsTotal: 0,
    openingFloat: 0,
    cashSales: 0,
    nonCashSales: 0,
    expectedCashInDrawer: 0,
    countedCash: null,
    variance: null,
  };
  const bySalesperson: any[] = data?.bySalesperson || [];
  const paymentBreakdown: any[] = data?.paymentBreakdown || [];
  const itemSummary: any[] = data?.itemSummary || [];
  const transactions: any[] = data?.transactions || [];
  const shifts: any[] = data?.shifts || [];
  const staffList: any[] = data?.staffList || [];
  const availableDates: string[] = data?.availableDates || [];
  const zHistory: any[] = data?.zHistory || [];

  const activeBranchLabel = data?.branch?.name || branchName;
  const selectedStaffName =
    cashierId === 'all'
      ? 'All Salespersons (Separated)'
      : staffList.find((u) => (u.key || String(u.id)) === cashierId)?.full_name || user.full_name;

  // Build Printable Report Configurations
  const buildDailySalesPrintable = (focusStaff?: any): PrintableReportConfig => {
    const isSingleStaff = Boolean(focusStaff) || cashierId !== 'all';
    const targetStaffRow = focusStaff || (cashierId !== 'all' ? bySalesperson[0] : null);
    const staffTransactions = focusStaff
      ? transactions.filter(
          (tx) =>
            (tx.cashier_employee_id ? `emp:${tx.cashier_employee_id}` : `user:${tx.cashier_id}`) ===
            (focusStaff.cashier_key || `user:${focusStaff.cashier_id}`)
        )
      : transactions;

    const kpiSubtotal = focusStaff ? focusStaff.subtotal : totals.grossSubtotal;
    const kpiTax = focusStaff ? focusStaff.tax_total : totals.taxTotal;
    const kpiNet = focusStaff ? focusStaff.net_sales : totals.netSalesTotal;
    const kpiCount = focusStaff ? focusStaff.completed_count : totals.completedCount;
    const kpiReturns = focusStaff ? focusStaff.returns_total : totals.returnsTotal;

    const sections: PrintableReportConfig['sections'] = [];

    if (!focusStaff) {
      sections.push({
        title: 'Sales Summary by Salesperson (Staff Breakdown)',
        subtitle: 'Each staff member separated cleanly for accountability & shift reconciliation',
        columns: [
          { key: 'staff', label: 'Salesperson' },
          { key: 'shift', label: 'Shift #' },
          { key: 'bills', label: 'Bills', align: 'right' },
          { key: 'cash', label: 'Cash', align: 'right' },
          { key: 'card', label: 'Card', align: 'right' },
          { key: 'telebirr', label: 'Telebirr', align: 'right' },
          { key: 'bankCredit', label: 'Bank / Credit', align: 'right' },
          { key: 'netSales', label: 'Net Sales (ETB)', align: 'right' },
        ],
        rows: bySalesperson.map((sp) => ({
          staff: sp.cashier_name,
          shift: sp.shift_no || '-',
          bills: sp.completed_count,
          cash: sp.cash_total.toLocaleString(undefined, { minimumFractionDigits: 2 }),
          card: sp.card_total.toLocaleString(undefined, { minimumFractionDigits: 2 }),
          telebirr: sp.telebirr_total.toLocaleString(undefined, { minimumFractionDigits: 2 }),
          bankCredit: (sp.bank_total + sp.credit_total + sp.split_digital_total).toLocaleString(undefined, { minimumFractionDigits: 2 }),
          netSales: sp.net_sales.toLocaleString(undefined, { minimumFractionDigits: 2 }),
        })),
        totalsRow: {
          staff: `TOTAL (${bySalesperson.length} Staff)`,
          shift: '',
          bills: totals.completedCount,
          cash: totals.cashSales.toLocaleString(undefined, { minimumFractionDigits: 2 }),
          card: bySalesperson.reduce((s, r) => s + r.card_total, 0).toLocaleString(undefined, { minimumFractionDigits: 2 }),
          telebirr: bySalesperson.reduce((s, r) => s + r.telebirr_total, 0).toLocaleString(undefined, { minimumFractionDigits: 2 }),
          bankCredit: bySalesperson.reduce((s, r) => s + r.bank_total + r.credit_total + r.split_digital_total, 0).toLocaleString(undefined, { minimumFractionDigits: 2 }),
          netSales: totals.netSalesTotal.toLocaleString(undefined, { minimumFractionDigits: 2 }),
        },
      });
    } else {
      sections.push({
        title: `Salesperson Summary — ${focusStaff.cashier_name}`,
        columns: [
          { key: 'metric', label: 'Tender / Metric' },
          { key: 'amount', label: 'Amount (ETB)', align: 'right' },
        ],
        rows: [
          { metric: 'Shift Reference', amount: focusStaff.shift_no || '-' },
          { metric: 'Opening Drawer Float', amount: formatETB(focusStaff.opening_cash) },
          { metric: 'Cash Sales', amount: formatETB(focusStaff.cash_total) },
          { metric: 'Card Sales', amount: formatETB(focusStaff.card_total) },
          { metric: 'Mobile (Telebirr)', amount: formatETB(focusStaff.telebirr_total) },
          { metric: 'Bank Transfer & Credit', amount: formatETB(focusStaff.bank_total + focusStaff.credit_total + focusStaff.split_digital_total) },
          { metric: 'Discounts Granted', amount: formatETB(focusStaff.discount_total) },
          { metric: '15% VAT Collected', amount: formatETB(focusStaff.tax_total) },
          { metric: 'Expected Cash in Drawer', amount: formatETB(focusStaff.expected_cash) },
        ],
        totalsRow: {
          metric: `TOTAL NET SALES (${focusStaff.completed_count} Bills)`,
          amount: formatETB(focusStaff.net_sales),
        },
      });
    }

    if (!focusStaff && paymentBreakdown.length > 0) {
      sections.push({
        title: 'Tender / Payment Method Summary',
        columns: [
          { key: 'method', label: 'Payment Method' },
          { key: 'count', label: 'Receipts', align: 'right' },
          { key: 'total', label: 'Total Collected (ETB)', align: 'right' },
        ],
        rows: paymentBreakdown.map((p) => ({
          method: p.method,
          count: p.count,
          total: p.total.toLocaleString(undefined, { minimumFractionDigits: 2 }),
        })),
        totalsRow: {
          method: 'Total Net Collections',
          count: totals.completedCount,
          total: totals.netSalesTotal.toLocaleString(undefined, { minimumFractionDigits: 2 }),
        },
      });
    }

    if (!focusStaff && itemSummary.length > 0) {
      sections.push({
        title: 'Items Sold Breakdown',
        columns: [
          { key: 'code', label: 'Code' },
          { key: 'name', label: 'Item Name' },
          { key: 'qty', label: 'Qty Sold', align: 'right' },
          { key: 'tax', label: 'VAT (ETB)', align: 'right' },
          { key: 'total', label: 'Total (ETB)', align: 'right' },
        ],
        rows: itemSummary.map((it) => ({
          code: it.code,
          name: it.name,
          qty: `${it.qty_sold} ${it.unit}`,
          tax: Number(it.tax_amount).toLocaleString(undefined, { minimumFractionDigits: 2 }),
          total: Number(it.line_total).toLocaleString(undefined, { minimumFractionDigits: 2 }),
        })),
      });
    }

    sections.push({
      title: 'Itemized POS Receipts Register',
      columns: [
        { key: 'receiptNo', label: 'Receipt #' },
        { key: 'time', label: 'Date / Time' },
        { key: 'cashier', label: 'Salesperson' },
        { key: 'customer', label: 'Customer' },
        { key: 'method', label: 'Payment' },
        { key: 'tax', label: 'VAT', align: 'right' },
        { key: 'total', label: 'Total (ETB)', align: 'right' },
        { key: 'status', label: 'Status' },
      ],
      rows: staffTransactions.map((tx) => ({
        receiptNo: tx.receipt_no,
        time: String(tx.created_at || '').slice(0, 16),
        cashier: tx.cashier_name,
        customer: tx.customer_name,
        method: tx.payment_method,
        tax: Number(tx.tax_amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 }),
        total: Number(tx.total_amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 }),
        status: tx.status,
      })),
    });

    return {
      reportKey: `pos-daily-sales-${branchId}-${date}-${targetStaffRow?.cashier_id || 'all'}`,
      title: isSingleStaff && targetStaffRow
        ? `POS Daily Sales Report — ${targetStaffRow.cashier_name}`
        : 'POS Daily Sales Report (All Salespersons)',
      subtitle: `${activeBranchLabel} · Report Date: ${date}`,
      defaultOrientation: 'landscape',
      meta: [
        { label: 'Branch', value: activeBranchLabel },
        { label: 'Report Date', value: date },
        { label: 'Salesperson Scope', value: focusStaff ? focusStaff.cashier_name : selectedStaffName },
        { label: 'Shift Scope', value: shiftId === 'all' ? 'All Shifts' : `Shift #${shiftId}` },
      ],
      kpis: [
        { label: 'Completed Bills', value: String(kpiCount), tone: 'default' },
        { label: 'Gross Subtotal', value: formatETB(kpiSubtotal), tone: 'default' },
        { label: '15% VAT Collected', value: formatETB(kpiTax), tone: 'accent' },
        { label: 'Net Sales Total', value: formatETB(kpiNet), tone: 'positive' },
        { label: 'Returns / Refunds', value: formatETB(kpiReturns), tone: kpiReturns > 0 ? 'negative' : 'default' },
      ],
      sections,
      notes: `Generated from FIKIR POS Register on ${new Date().toLocaleString()}.`,
    };
  };

  const handleGenerateXReport = async () => {
    setError(null);
    setStatusMsg(null);
    try {
      const targetShiftObj =
        shiftId !== 'all'
          ? shifts.find((s) => String(s.id) === shiftId)
          : shifts.find((s) => s.status === 'Open');

      await apiFetch('/api/pos/reports/x-report/log', {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          date,
          cashierId,
          shiftId: targetShiftObj?.id || null,
          netSales: totals.netSalesTotal,
          expectedCash: totals.expectedCashInDrawer,
        }),
      });

      const report: PrintableReportConfig = {
        reportKey: `pos-x-report-${branchId}-${date}-${cashierId}-${Date.now()}`,
        title: 'POS X-REPORT — INTERIM SHIFT / DRAWER READING',
        subtitle: `Non-Resetting Mid-Shift Audit · ${activeBranchLabel} · ${date}`,
        defaultOrientation: 'portrait',
        meta: [
          { label: 'Report Type', value: 'X-REPORT (Interim / Non-Resetting)' },
          { label: 'Branch', value: activeBranchLabel },
          { label: 'Date', value: date },
          { label: 'Salesperson', value: selectedStaffName },
          { label: 'Shift Status', value: targetShiftObj ? `${targetShiftObj.shift_no} (${targetShiftObj.status})` : `${shifts.length} Shift(s) in Period` },
          { label: 'Generated At', value: new Date().toLocaleString() },
        ],
        kpis: [
          { label: 'Opening Float', value: formatETB(totals.openingFloat), tone: 'default' },
          { label: 'Cash Sales', value: formatETB(totals.cashSales), tone: 'positive' },
          { label: 'Expected Drawer Cash', value: formatETB(totals.expectedCashInDrawer), tone: 'accent' },
          { label: 'Total Net Sales', value: formatETB(totals.netSalesTotal), tone: 'positive' },
        ],
        sections: [
          {
            title: 'Drawer & Tax Reading',
            columns: [
              { key: 'line', label: 'Reading Line Item' },
              { key: 'value', label: 'Amount / Count', align: 'right' },
            ],
            rows: [
              { line: 'Completed Transactions', value: String(totals.completedCount) },
              { line: 'Returned / Voided Transactions', value: `${totals.returnedCount} (${formatETB(totals.returnsTotal)})` },
              { line: 'Gross Sales Subtotal', value: formatETB(totals.grossSubtotal) },
              { line: 'Total Discounts Granted', value: formatETB(totals.discountTotal) },
              { line: 'Ethiopian 15% VAT Collected', value: formatETB(totals.taxTotal) },
              { line: 'Opening Drawer Float', value: formatETB(totals.openingFloat) },
              { line: 'Cash Collected (incl. Split Cash)', value: formatETB(totals.cashSales) },
              { line: 'Non-Cash Tenders (Card/Telebirr/Bank/Credit)', value: formatETB(totals.nonCashSales) },
            ],
            totalsRow: {
              line: 'EXPECTED CASH IN DRAWER (FLOAT + CASH SALES)',
              value: formatETB(totals.expectedCashInDrawer),
            },
          },
          {
            title: 'Tender Breakdown',
            columns: [
              { key: 'method', label: 'Payment Method' },
              { key: 'count', label: 'Count', align: 'right' },
              { key: 'total', label: 'Amount (ETB)', align: 'right' },
            ],
            rows: paymentBreakdown.map((p) => ({
              method: p.method,
              count: p.count,
              total: p.total.toLocaleString(undefined, { minimumFractionDigits: 2 }),
            })),
          },
          {
            title: 'Salesperson Breakdown',
            columns: [
              { key: 'staff', label: 'Salesperson' },
              { key: 'shift', label: 'Shift #' },
              { key: 'bills', label: 'Bills', align: 'right' },
              { key: 'cash', label: 'Cash (ETB)', align: 'right' },
              { key: 'net', label: 'Net Sales (ETB)', align: 'right' },
            ],
            rows: bySalesperson.map((sp) => ({
              staff: sp.cashier_name,
              shift: sp.shift_no || '-',
              bills: sp.completed_count,
              cash: sp.cash_total.toLocaleString(undefined, { minimumFractionDigits: 2 }),
              net: sp.net_sales.toLocaleString(undefined, { minimumFractionDigits: 2 }),
            })),
          },
        ],
        notes: 'X-Report is an interim inspection reading. Open POS shifts remain active and unclosed.',
      };

      setStatusMsg('X-Report ready for print preview.');
      onPrintReport(report);
    } catch (err: any) {
      setError(err.message || 'Failed to generate X-Report.');
    }
  };

  const buildZReportPrintable = (zRec: any, parsedPayload?: any): PrintableReportConfig => {
    const snapTotals = parsedPayload?.totals || totals;
    const snapPayments: any[] = parsedPayload?.paymentBreakdown || paymentBreakdown;
    const snapStaff: any[] = parsedPayload?.bySalesperson || bySalesperson;
    const snapItems: any[] = parsedPayload?.itemSummary || itemSummary;

    const zVariance = Number(zRec.variance ?? 0);
    const varianceTone: 'positive' | 'negative' | 'default' =
      zVariance === 0 ? 'positive' : zVariance < 0 ? 'negative' : 'default';

    return {
      reportKey: `pos-z-report-${zRec.z_report_no}`,
      title: `POS Z-REPORT — ${String(zRec.scope_type || 'End of Day').toUpperCase()}`,
      subtitle: `Fiscal Closing #${zRec.z_report_no} · ${zRec.branch_name || activeBranchLabel} · ${zRec.report_date}`,
      defaultOrientation: 'portrait',
      meta: [
        { label: 'Z-Report Number', value: zRec.z_report_no },
        { label: 'Closing Scope', value: zRec.scope_type },
        { label: 'Branch', value: zRec.branch_name || activeBranchLabel },
        { label: 'Report Date', value: zRec.report_date },
        { label: 'Staff / Shift', value: zRec.shift_no ? `${zRec.cashier_name || ''} (${zRec.shift_no})` : zRec.cashier_name || 'All Staff & Shifts' },
        { label: 'Closed By', value: zRec.generated_by_name || user.full_name },
      ],
      kpis: [
        { label: 'Net Sales Total', value: formatETB(zRec.net_sales), tone: 'positive' },
        { label: '15% VAT Total', value: formatETB(zRec.tax_amount), tone: 'accent' },
        { label: 'Expected Drawer', value: formatETB(zRec.expected_cash), tone: 'default' },
        { label: 'Counted Cash', value: formatETB(zRec.counted_cash), tone: 'default' },
        { label: 'Cash Variance', value: formatETB(zVariance), tone: varianceTone },
      ],
      sections: [
        {
          title: 'Cash Drawer Reconciliation & Fiscal Totals',
          columns: [
            { key: 'item', label: 'Fiscal / Drawer Line' },
            { key: 'val', label: 'Amount / Count', align: 'right' },
          ],
          rows: [
            { item: 'Completed Sales Receipts', value: String(zRec.transaction_count) },
            { item: 'Gross Sales Subtotal', value: formatETB(zRec.gross_sales) },
            { item: 'Discounts Granted', value: formatETB(zRec.discounts) },
            { item: 'Ethiopian 15% VAT Collected', value: formatETB(zRec.tax_amount) },
            { item: 'Sales Returns / Refunds', value: formatETB(zRec.returns_total) },
            { item: 'Net Sales Revenue (incl. VAT)', value: formatETB(zRec.net_sales) },
            { item: 'Opening Drawer Float', value: formatETB(zRec.opening_cash) },
            { item: 'Cash Sales Collected', value: formatETB(snapTotals.cashSales ?? 0) },
            { item: 'Expected Cash in Drawer', value: formatETB(zRec.expected_cash) },
            { item: 'Physical Counted Cash', value: formatETB(zRec.counted_cash) },
          ],
          totalsRow: {
            item: 'CASH OVER / (SHORT) VARIANCE',
            value: formatETB(zVariance),
          },
        },
        {
          title: 'Salesperson / Staff Breakdown',
          columns: [
            { key: 'staff', label: 'Salesperson' },
            { key: 'shift', label: 'Shift #' },
            { key: 'bills', label: 'Bills', align: 'right' },
            { key: 'cash', label: 'Cash', align: 'right' },
            { key: 'digital', label: 'Card/Telebirr/Bank', align: 'right' },
            { key: 'net', label: 'Net Sales (ETB)', align: 'right' },
          ],
          rows: snapStaff.map((sp) => ({
            staff: sp.cashier_name,
            shift: sp.shift_no || '-',
            bills: sp.completed_count,
            cash: Number(sp.cash_total || 0).toLocaleString(undefined, { minimumFractionDigits: 2 }),
            digital: Number(
              (sp.card_total || 0) + (sp.telebirr_total || 0) + (sp.bank_total || 0) + (sp.credit_total || 0) + (sp.split_digital_total || 0)
            ).toLocaleString(undefined, { minimumFractionDigits: 2 }),
            net: Number(sp.net_sales || 0).toLocaleString(undefined, { minimumFractionDigits: 2 }),
          })),
        },
        {
          title: 'Payment Method Summary',
          columns: [
            { key: 'method', label: 'Tender Type' },
            { key: 'count', label: 'Receipts', align: 'right' },
            { key: 'total', label: 'Amount (ETB)', align: 'right' },
          ],
          rows: snapPayments.map((p) => ({
            method: p.method,
            count: p.count,
            total: Number(p.total || 0).toLocaleString(undefined, { minimumFractionDigits: 2 }),
          })),
        },
        ...(snapItems.length > 0
          ? [
              {
                title: 'Top Items Sold',
                columns: [
                  { key: 'code', label: 'Code' },
                  { key: 'name', label: 'Item' },
                  { key: 'qty', label: 'Qty', align: 'right' as const },
                  { key: 'total', label: 'Total (ETB)', align: 'right' as const },
                ],
                rows: snapItems.slice(0, 20).map((it) => ({
                  code: it.code,
                  name: it.name,
                  qty: `${it.qty_sold} ${it.unit}`,
                  total: Number(it.line_total || 0).toLocaleString(undefined, { minimumFractionDigits: 2 }),
                })),
              },
            ]
          : []),
      ],
      notes: zRec.notes
        ? `Closing Notes: ${zRec.notes}`
        : `Official ${zRec.scope_type} Z-Report recorded on ${String(zRec.created_at || new Date().toISOString()).slice(0, 19)}.`,
    };
  };

  const handleGenerateZReport = async () => {
    setError(null);
    setStatusMsg(null);
    setSubmitting(true);
    try {
      const payload = {
        scope: zScope,
        branchId,
        shiftId: zScope === 'shift' ? Number(zShiftId) : null,
        cashierId: zScope === 'shift' && selectedZShift ? selectedZShift.cashier_id : cashierId,
        cashierEmployeeId: zScope === 'shift' && selectedZShift ? selectedZShift.cashier_employee_id ?? null : null,
        date,
        countedCash: countedCash === '' ? zExpectedCash : Number(countedCash),
        notes: zNotes.trim() || null,
        closeOpenShifts,
      };
      const res = await apiFetch('/api/pos/reports/z-report', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setData(res.summary);
      setZNotes('');
      onShiftChanged();
      setStatusMsg(`Z-Report ${res.zReport.z_report_no} generated and saved.`);
      const summaryJson = res.zReport.summary_json ? JSON.parse(res.zReport.summary_json) : undefined;
      onPrintReport(buildZReportPrintable(res.zReport, summaryJson));
    } catch (err: any) {
      setError(err.message || 'Failed to generate Z-Report.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReprintSavedZ = (zRec: any) => {
    try {
      const parsed = zRec.summary_json ? JSON.parse(zRec.summary_json) : undefined;
      onPrintReport(buildZReportPrintable(zRec, parsed));
    } catch {
      onPrintReport(buildZReportPrintable(zRec));
    }
  };

  const previewVariance = Number(
    ((countedCash === '' ? zExpectedCash : Number(countedCash)) - zExpectedCash).toFixed(2)
  );

  return createPortal(
    <div className="fixed inset-0 z-[85] bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 no-print">
      <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-2xl shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Top Modal Header */}
        <div className="px-5 py-3.5 border-b border-[#E8E2D9] dark:border-[#332720] flex flex-wrap items-center justify-between gap-3 bg-[#FAF8F5] dark:bg-[#241C17]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#4A2C1D] dark:bg-[#B47B2B] text-white flex items-center justify-center">
              <FileSpreadsheet className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#1F1713] dark:text-[#F5EFE6]">
                {t('POS Daily Sales, X-Report & Z-Report')}
              </h2>
              <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                {activeBranchLabel} · {t('Separated by salesperson, end-of-shift & end-of-day')}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#6B5E53] hover:text-[#1F1713] dark:text-[#B5A89B] dark:hover:text-[#F5EFE6] hover:bg-[#E8E2D9]/60 dark:hover:bg-[#332720]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Filter Bar: Date, Quick Activity Dates, Salesperson, Shift + Tabs */}
        <div className="px-5 py-3 border-b border-[#E8E2D9] dark:border-[#332720] space-y-2.5 bg-white dark:bg-[#1B1512]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg px-2.5 py-1.5">
                <Calendar className="w-3.5 h-3.5 text-[#B47B2B]" />
                <input
                  type="date"
                  value={date}
                  onChange={(e) => {
                    setShiftId('all');
                    setDate(e.target.value);
                  }}
                  className="bg-transparent text-xs font-mono-num text-[#1F1713] dark:text-[#F5EFE6] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-1.5 bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg px-2.5 py-1.5">
                <UserCheck className="w-3.5 h-3.5 text-[#B47B2B]" />
                <select
                  aria-label="Filter by Salesperson / Cashier"
                  value={cashierId}
                  onChange={(e) => {
                    setShiftId('all');
                    setCashierId(e.target.value);
                  }}
                  className="bg-transparent text-xs font-medium text-[#1F1713] dark:text-[#F5EFE6] focus:outline-none"
                >
                  {!isCashierOnly && <option value="all">{t('All Salespersons (Separated)')}</option>}
                  {(isCashierOnly
                    ? staffList.filter((st) => st.is_employee || st.key === `user:${user.id}`)
                    : staffList
                  ).map((st) => (
                    <option key={st.key || String(st.id)} value={st.key || String(st.id)}>
                      {st.full_name}
                    </option>
                  ))}
                </select>
              </div>

              <select
                aria-label="Filter by Shift"
                value={shiftId}
                onChange={(e) => setShiftId(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]"
              >
                <option value="all">{t('All Shifts (Full Day)')}</option>
                {shifts.map((sh) => (
                  <option key={sh.id} value={String(sh.id)}>
                    {sh.shift_no} · {sh.cashier_name} ({sh.status})
                  </option>
                ))}
              </select>
            </div>

            {/* Report Mode Switcher */}
            <div className="flex items-center gap-1 bg-[#FAF8F5] dark:bg-[#241C17] p-1 rounded-xl border border-[#E8E2D9] dark:border-[#332720]">
              <button
                type="button"
                onClick={() => setActiveTab('daily')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 ${
                  activeTab === 'daily'
                    ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                    : 'text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6]'
                }`}
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>{t('Daily Sales Report')}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('x_report')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 ${
                  activeTab === 'x_report'
                    ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                    : 'text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6]'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>{t('X-Report')}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('z_report')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 ${
                  activeTab === 'z_report'
                    ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                    : 'text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6]'
                }`}
              >
                <Lock className="w-3.5 h-3.5" />
                <span>{t('Z-Report')}</span>
              </button>
            </div>
          </div>

          {availableDates.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-[#6B5E53] dark:text-[#B5A89B] mr-1">{t('Recent Active Dates')}:</span>
              <button
                type="button"
                onClick={() => {
                  setShiftId('all');
                  setDate(todayStr);
                }}
                className={`px-2 py-0.5 rounded border font-mono-num ${
                  date === todayStr
                    ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white border-transparent'
                    : 'border-[#E8E2D9] dark:border-[#332720] text-[#6B5E53] dark:text-[#B5A89B]'
                }`}
              >
                {t('Today')} ({todayStr})
              </button>
              {availableDates
                .filter((d) => d !== todayStr)
                .slice(0, 5)
                .map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      setShiftId('all');
                      setDate(d);
                    }}
                    className={`px-2 py-0.5 rounded border font-mono-num ${
                      date === d
                        ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white border-transparent'
                        : 'border-[#E8E2D9] dark:border-[#332720] text-[#6B5E53] dark:text-[#B5A89B] hover:border-[#B47B2B]'
                    }`}
                  >
                    {d}
                  </button>
                ))}
            </div>
          )}
        </div>

        {/* Status / Errors */}
        {(error || statusMsg) && (
          <div className="px-5 pt-3">
            {error && (
              <div className="px-3.5 py-2 rounded-lg text-xs bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] text-[#B91C1C] dark:text-[#FCA5A5] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            {statusMsg && (
              <div className="px-3.5 py-2 rounded-lg text-xs bg-[#F0FDF4] dark:bg-[#112618] border border-[#BBF7D0] dark:border-[#166534] text-[#15803D] dark:text-[#86EFAC] flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{statusMsg}</span>
              </div>
            )}
          </div>
        )}

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {loading && !data ? (
            <div className="py-12 text-center text-xs text-[#6B5E53] dark:text-[#B5A89B]">
              {t('Loading POS sales & shift totals...')}
            </div>
          ) : (
            <>
              {/* KPI Strip (Common across tabs) */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div className="bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3">
                  <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Completed Bills')}</div>
                  <div className="text-lg font-bold font-mono-num text-[#1F1713] dark:text-[#F5EFE6] mt-0.5">
                    {totals.completedCount}
                  </div>
                </div>
                <div className="bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3">
                  <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Cash Collected')}</div>
                  <div className="text-lg font-bold font-mono-num text-[#15803D] dark:text-[#4ADE80] mt-0.5">
                    {formatETB(totals.cashSales)}
                  </div>
                </div>
                <div className="bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3">
                  <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Digital / Card / Credit')}</div>
                  <div className="text-lg font-bold font-mono-num text-[#1F1713] dark:text-[#F5EFE6] mt-0.5">
                    {formatETB(totals.nonCashSales)}
                  </div>
                </div>
                <div className="bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3">
                  <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('15% VAT Collected')}</div>
                  <div className="text-lg font-bold font-mono-num text-[#B47B2B] dark:text-[#E5B966] mt-0.5">
                    {formatETB(totals.taxTotal)}
                  </div>
                </div>
                <div className="bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3">
                  <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Net Sales Total')}</div>
                  <div className="text-lg font-bold font-mono-num text-[#4A2C1D] dark:text-[#F5EFE6] mt-0.5">
                    {formatETB(totals.netSalesTotal)}
                  </div>
                </div>
              </div>

              {/* TAB 1: DAILY SALES REPORT */}
              {activeTab === 'daily' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
                    <div>
                      <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                        {t('Printable Daily Sales Report')}
                      </h3>
                      <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                        {t('Print all salespersons consolidated with staff separation, or print individual reports per salesperson.')}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onPrintReport(buildDailySalesPrintable())}
                      className="px-4 py-2 bg-[#4A2C1D] hover:bg-[#3A2216] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white text-xs font-semibold rounded-lg flex items-center gap-2"
                    >
                      <Printer className="w-4 h-4" />
                      <span>{t('Print Preview & Select Printer')}</span>
                    </button>
                  </div>

                  {/* Salesperson Breakdown Table */}
                  <div className="border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-hidden">
                    <div className="px-4 py-2.5 bg-[#FAF8F5] dark:bg-[#241C17] border-b border-[#E8E2D9] dark:border-[#332720] flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                        {t('Sales Separated by Salesperson')}
                      </span>
                      <span className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                        {bySalesperson.length} {t('Salesperson(s)')}
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-[#E8E2D9] dark:border-[#332720] text-[#6B5E53] dark:text-[#B5A89B] text-[11px]">
                            <th className="text-left px-3 py-2">{t('Salesperson')}</th>
                            <th className="text-left px-3 py-2">{t('Shift #')}</th>
                            <th className="text-right px-3 py-2">{t('Bills')}</th>
                            <th className="text-right px-3 py-2">{t('Cash')}</th>
                            <th className="text-right px-3 py-2">{t('Card')}</th>
                            <th className="text-right px-3 py-2">Telebirr</th>
                            <th className="text-right px-3 py-2">{t('Bank / Credit')}</th>
                            <th className="text-right px-3 py-2">{t('Net Sales')}</th>
                            <th className="text-right px-3 py-2">{t('Separate Doc')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                          {bySalesperson.length === 0 ? (
                            <tr>
                              <td colSpan={9} className="px-4 py-6 text-center text-[#6B5E53] dark:text-[#B5A89B]">
                                {t('No POS sales or shifts recorded for this date/filter.')}
                              </td>
                            </tr>
                          ) : (
                            bySalesperson.map((sp) => (
                              <tr key={sp.cashier_id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]/60">
                                <td className="px-3 py-2 font-medium text-[#1F1713] dark:text-[#F5EFE6]">
                                  {sp.cashier_name}
                                </td>
                                <td className="px-3 py-2 font-mono-num text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                                  {sp.shift_no}
                                </td>
                                <td className="px-3 py-2 text-right font-mono-num">{sp.completed_count}</td>
                                <td className="px-3 py-2 text-right font-mono-num">{formatETB(sp.cash_total)}</td>
                                <td className="px-3 py-2 text-right font-mono-num">{formatETB(sp.card_total)}</td>
                                <td className="px-3 py-2 text-right font-mono-num">{formatETB(sp.telebirr_total)}</td>
                                <td className="px-3 py-2 text-right font-mono-num">
                                  {formatETB(sp.bank_total + sp.credit_total + sp.split_digital_total)}
                                </td>
                                <td className="px-3 py-2 text-right font-mono-num font-semibold text-[#15803D] dark:text-[#4ADE80]">
                                  {formatETB(sp.net_sales)}
                                </td>
                                <td className="px-3 py-2 text-right">
                                  <button
                                    type="button"
                                    onClick={() => onPrintReport(buildDailySalesPrintable(sp))}
                                    className="px-2.5 py-1 text-[11px] font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-md inline-flex items-center gap-1"
                                  >
                                    <Printer className="w-3 h-3 text-[#B47B2B]" />
                                    <span>{t('Print Staff')}</span>
                                  </button>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Itemized Transactions Preview */}
                  <div className="border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-hidden">
                    <div className="px-4 py-2.5 bg-[#FAF8F5] dark:bg-[#241C17] border-b border-[#E8E2D9] dark:border-[#332720] flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                        {t('Receipts Register')}
                      </span>
                      <span className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                        {transactions.length} {t('Receipt(s)')}
                      </span>
                    </div>
                    <div className="overflow-x-auto max-h-56">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-[#E8E2D9] dark:border-[#332720] text-[#6B5E53] dark:text-[#B5A89B] text-[11px]">
                            <th className="text-left px-3 py-2">{t('Receipt #')}</th>
                            <th className="text-left px-3 py-2">{t('Time')}</th>
                            <th className="text-left px-3 py-2">{t('Salesperson')}</th>
                            <th className="text-left px-3 py-2">{t('Customer')}</th>
                            <th className="text-left px-3 py-2">{t('Payment')}</th>
                            <th className="text-right px-3 py-2">{t('Total (ETB)')}</th>
                            <th className="text-left px-3 py-2">{t('Status')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                          {transactions.length === 0 ? (
                            <tr>
                              <td colSpan={7} className="px-4 py-6 text-center text-[#6B5E53] dark:text-[#B5A89B]">
                                {t('No receipts found for selected filters.')}
                              </td>
                            </tr>
                          ) : (
                            transactions.map((tx) => (
                              <tr key={tx.id}>
                                <td className="px-3 py-1.5 font-mono-num font-medium">{tx.receipt_no}</td>
                                <td className="px-3 py-1.5 font-mono-num text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                                  {String(tx.created_at || '').slice(0, 16)}
                                </td>
                                <td className="px-3 py-1.5">{tx.cashier_name}</td>
                                <td className="px-3 py-1.5">{tx.customer_name}</td>
                                <td className="px-3 py-1.5">{tx.payment_method}</td>
                                <td className="px-3 py-1.5 text-right font-mono-num font-semibold">
                                  {formatETB(tx.total_amount)}
                                </td>
                                <td className="px-3 py-1.5">
                                  <span
                                    className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                                      tx.status === 'Returned'
                                        ? 'bg-[#FEE2E2] text-[#B91C1C]'
                                        : 'bg-[#DCFCE7] text-[#15803D]'
                                    }`}
                                  >
                                    {tx.status}
                                  </span>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: X-REPORT */}
              {activeTab === 'x_report' && (
                <div className="space-y-4">
                  <div className="bg-[#FFFBEB] dark:bg-[#2A2111] border border-[#FDE68A] dark:border-[#78350F] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-[#92400E] dark:text-[#FCD34D]">
                        {t('X-Report (Mid-Shift / Live Interim Reading)')}
                      </h3>
                      <p className="text-xs text-[#B45309] dark:text-[#FDE68A] mt-0.5">
                        {t('Inspects drawer cash, VAT, and tender totals right now without closing any active staff shift.')}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleGenerateXReport}
                      className="px-4 py-2 bg-[#4A2C1D] hover:bg-[#3A2216] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white text-xs font-semibold rounded-lg flex items-center gap-2"
                    >
                      <Printer className="w-4 h-4" />
                      <span>{t('Generate & Print Preview X-Report')}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 space-y-2.5">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-[#6B5E53] dark:text-[#B5A89B]">
                        {t('Live Drawer Summary')}
                      </h4>
                      <div className="space-y-1.5 text-xs">
                        <div className="flex justify-between">
                          <span className="text-[#6B5E53] dark:text-[#B5A89B]">{t('Opening Cash Float')}</span>
                          <span className="font-mono-num font-medium">{formatETB(totals.openingFloat)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[#6B5E53] dark:text-[#B5A89B]">{t('Cash Sales (incl. Split Cash)')}</span>
                          <span className="font-mono-num font-medium">{formatETB(totals.cashSales)}</span>
                        </div>
                        <div className="flex justify-between pt-2 border-t border-[#E8E2D9] dark:border-[#332720] font-bold text-sm">
                          <span>{t('Expected Cash in Drawer')}</span>
                          <span className="font-mono-num text-[#B47B2B]">{formatETB(totals.expectedCashInDrawer)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 space-y-2.5">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-[#6B5E53] dark:text-[#B5A89B]">
                        {t('Tender Totals')}
                      </h4>
                      <div className="space-y-1.5 text-xs">
                        {paymentBreakdown.length === 0 ? (
                          <div className="text-[#6B5E53] dark:text-[#B5A89B]">{t('No tender activity in selected scope.')}</div>
                        ) : (
                          paymentBreakdown.map((p) => (
                            <div key={p.method} className="flex justify-between">
                              <span className="text-[#6B5E53] dark:text-[#B5A89B]">
                                {p.method} ({p.count})
                              </span>
                              <span className="font-mono-num font-medium">{formatETB(p.total)}</span>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3: Z-REPORT (END OF SHIFT / END OF DAY) */}
              {activeTab === 'z_report' && (
                <div className="space-y-5">
                  <div className="border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 bg-[#FAF8F5] dark:bg-[#241C17] space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                          {t('Generate Official Z-Report (Closing & Reset)')}
                        </h3>
                        <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                          {t('Close an individual staff shift (End of Shift) or finalize the entire branch day (End of Day) with physical cash reconciliation.')}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 bg-white dark:bg-[#1B1512] p-1 rounded-lg border border-[#E8E2D9] dark:border-[#332720]">
                        <button
                          type="button"
                          onClick={() => setZScope('shift')}
                          className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                            zScope === 'shift'
                              ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                              : 'text-[#6B5E53] dark:text-[#B5A89B]'
                          }`}
                        >
                          {t('End of Shift (Staff)')}
                        </button>
                        {!isCashierOnly && (
                          <button
                            type="button"
                            onClick={() => setZScope('day')}
                            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                              zScope === 'day'
                                ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                                : 'text-[#6B5E53] dark:text-[#B5A89B]'
                            }`}
                          >
                            {t('End of Day (All Staff)')}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      {zScope === 'shift' ? (
                        <div>
                          <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">
                            {t('Target Staff Shift')}
                          </label>
                          <select
                            value={zShiftId}
                            onChange={(e) => setZShiftId(e.target.value)}
                            className="w-full px-3 py-2 text-xs bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                          >
                            {shifts.length === 0 && activeShift && (
                              <option value={String(activeShift.id)}>
                                {activeShift.shift_no} · {activeShift.cashier_name || user.full_name} ({activeShift.status})
                              </option>
                            )}
                            {shifts.map((sh) => (
                              <option key={sh.id} value={String(sh.id)}>
                                {sh.shift_no} · {sh.cashier_name} ({sh.status})
                              </option>
                            ))}
                            {shifts.length === 0 && !activeShift && (
                              <option value="">{t('No shift found for this date')}</option>
                            )}
                          </select>
                        </div>
                      ) : (
                        <div className="flex items-end pb-1">
                          <label className="inline-flex items-center gap-2 text-xs text-[#1F1713] dark:text-[#F5EFE6] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={closeOpenShifts}
                              onChange={(e) => setCloseOpenShifts(e.target.checked)}
                              className="rounded border-[#E8E2D9] text-[#B47B2B]"
                            />
                            <span>{t('Automatically close open shifts for this day')}</span>
                          </label>
                        </div>
                      )}

                      <div>
                        <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">
                          {t('Counted Cash in Drawer (ETB)')} · {t('Expected')}: {formatETB(zExpectedCash)}
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          value={countedCash}
                          onChange={(e) => setCountedCash(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">
                          {t('Closing Notes (Optional)')}
                        </label>
                        <input
                          type="text"
                          value={zNotes}
                          onChange={(e) => setZNotes(e.target.value)}
                          placeholder={t('e.g. Safe drop verified, drawer balanced')}
                          className="w-full px-3 py-2 text-xs bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E8E2D9] dark:border-[#332720]">
                      <div className="flex items-center gap-4 text-xs">
                        <span>
                          {t('Expected')}: <strong className="font-mono-num">{formatETB(zExpectedCash)}</strong>
                        </span>
                        <span>
                          {t('Over / Short Variance')}:{' '}
                          <strong
                            className={`font-mono-num ${
                              previewVariance === 0
                                ? 'text-[#15803D] dark:text-[#4ADE80]'
                                : 'text-[#B91C1C] dark:text-[#F87171]'
                            }`}
                          >
                            {formatETB(previewVariance)}
                          </strong>
                        </span>
                      </div>

                      <button
                        type="button"
                        disabled={submitting || (zScope === 'shift' && !zShiftId)}
                        onClick={handleGenerateZReport}
                        className="px-4 py-2 bg-[#4A2C1D] hover:bg-[#3A2216] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white text-xs font-semibold rounded-lg flex items-center gap-2 disabled:opacity-45"
                      >
                        <Lock className="w-4 h-4" />
                        <span>
                          {submitting
                            ? t('Finalizing Z-Report...')
                            : zScope === 'shift'
                              ? t('Close Staff Shift & Print Z-Report')
                              : t('Close Day & Print End-of-Day Z-Report')}
                        </span>
                      </button>
                    </div>
                  </div>

                  {/* Persisted Z-Report History */}
                  <div className="border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-hidden">
                    <div className="px-4 py-2.5 bg-[#FAF8F5] dark:bg-[#241C17] border-b border-[#E8E2D9] dark:border-[#332720] flex items-center gap-2">
                      <History className="w-3.5 h-3.5 text-[#B47B2B]" />
                      <span className="text-xs font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                        {t('Saved Z-Reports History')}
                      </span>
                    </div>
                    <div className="overflow-x-auto max-h-56">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-[#E8E2D9] dark:border-[#332720] text-[#6B5E53] dark:text-[#B5A89B] text-[11px]">
                            <th className="text-left px-3 py-2">{t('Z-Report #')}</th>
                            <th className="text-left px-3 py-2">{t('Scope')}</th>
                            <th className="text-left px-3 py-2">{t('Date')}</th>
                            <th className="text-left px-3 py-2">{t('Staff / Shift')}</th>
                            <th className="text-right px-3 py-2">{t('Net Sales')}</th>
                            <th className="text-right px-3 py-2">{t('Variance')}</th>
                            <th className="text-right px-3 py-2">{t('Action')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                          {zHistory.length === 0 ? (
                            <tr>
                              <td colSpan={7} className="px-4 py-6 text-center text-[#6B5E53] dark:text-[#B5A89B]">
                                {t('No Z-Reports have been generated yet for this branch.')}
                              </td>
                            </tr>
                          ) : (
                            zHistory.map((z) => (
                              <tr key={z.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]/60">
                                <td className="px-3 py-2 font-mono-num font-semibold">{z.z_report_no}</td>
                                <td className="px-3 py-2">{z.scope_type}</td>
                                <td className="px-3 py-2 font-mono-num">{z.report_date}</td>
                                <td className="px-3 py-2">
                                  {z.shift_no
                                    ? `${z.cashier_name || ''} (${z.shift_no})`
                                    : z.cashier_name || t('All Staff')}
                                </td>
                                <td className="px-3 py-2 text-right font-mono-num font-semibold">
                                  {formatETB(z.net_sales)}
                                </td>
                                <td
                                  className={`px-3 py-2 text-right font-mono-num ${
                                    Number(z.variance) === 0
                                      ? 'text-[#15803D] dark:text-[#4ADE80]'
                                      : 'text-[#B91C1C] dark:text-[#F87171]'
                                  }`}
                                >
                                  {formatETB(z.variance)}
                                </td>
                                <td className="px-3 py-2 text-right">
                                  <button
                                    type="button"
                                    onClick={() => handleReprintSavedZ(z)}
                                    className="px-2.5 py-1 text-[11px] font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-md inline-flex items-center gap-1"
                                  >
                                    <Printer className="w-3 h-3 text-[#B47B2B]" />
                                    <span>{t('Preview & Print')}</span>
                                  </button>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
