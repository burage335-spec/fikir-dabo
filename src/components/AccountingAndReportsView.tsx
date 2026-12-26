import React, { useEffect, useState } from 'react';
import { Download, Printer, Check, Plus, CalendarClock, Trash2, Edit3, Play } from 'lucide-react';
import { apiFetch } from '../api.ts';
import { usePreferences } from '../i18n.tsx';
import { exportRowsToCSV, formatETB, hasModuleAccess, type AuthUser } from '../types.ts';
import { extractShopInfo, type ShopHeaderInfo } from '../utils/orderPdf.ts';
import type { PrintableReportConfig } from '../utils/reportPdf.ts';
import { ReportPrintModal } from './ReportPrintModal.tsx';
import { MaintenanceAndInsuranceSection } from './MaintenanceAndInsuranceSection.tsx';

const PERMANENT_EXPENSE_CATEGORIES = [
  'Staff Meal',
  'Fuel',
  'Electricity',
  'Water',
  'Telecom & Internet',
  'Firewood',
  'Charcoal',
  'House / Shop Rent',
  'Payroll',
] as const;

const GENERAL_EXPENSE_CATEGORIES = [
  'Utilities & Oven Gas',
  'Equipment Maintenance',
  'Petty Cash & Delivery',
  'Marketing',
] as const;

const PAYMENT_ACCOUNTS = [
  { code: '1000', label: '1000 Cash Register' },
  { code: '1010', label: '1010 CBE Bank' },
  { code: '1030', label: '1030 Telebirr' },
];

export function AccountingAndReportsView({ mode, user }: { mode: 'accounting' | 'expenses' | 'maintenance_expenses' | 'insurance_records' | 'financial_reports' | 'business_reports'; user: AuthUser }) {
  const { t } = usePreferences();
  const [accounts, setAccounts] = useState<any[]>([]);
  const [journals, setJournals] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [permanentExpenses, setPermanentExpenses] = useState<any[]>([]);
  const [statements, setStatements] = useState<any>(null);
  const [branches, setBranches] = useState<any[]>([]);
  const [reportType, setReportType] = useState('sales_by_product');
  const [reportRows, setReportRows] = useState<any[]>([]);
  const [reportBranch, setReportBranch] = useState('all');
  const [shopInfo, setShopInfo] = useState<ShopHeaderInfo>(() => extractShopInfo({}));
  const [printReport, setPrintReport] = useState<PrintableReportConfig | null>(null);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const [expenseTab, setExpenseTab] = useState<'operating' | 'maintenance' | 'insurance'>('operating');

  const [expForm, setExpForm] = useState({
    branchId: '1',
    category: 'Staff Meal',
    expenseType: 'Permanent' as 'Permanent' | 'One-Off',
    description: '',
    amount: '',
    paymentAccountCode: '1000',
    expenseDate: new Date().toISOString().slice(0, 10),
  });
  const [expTypeFilter, setExpTypeFilter] = useState<'All' | 'Permanent' | 'One-Off' | 'Maintenance' | 'Insurance'>('All');
  const [postAmounts, setPostAmounts] = useState<Record<number, string>>({});
  const [confirmDeletePermId, setConfirmDeletePermId] = useState<number | null>(null);
  const [showPermExpModal, setShowPermExpModal] = useState(false);
  const [editingPermExp, setEditingPermExp] = useState<any>(null);
  const [permExpForm, setPermExpForm] = useState({
    branchId: '1',
    category: 'Staff Meal',
    title: '',
    defaultAmount: '',
    frequency: 'Monthly',
    paymentAccountCode: '1000',
    dueDay: '1',
    notes: '',
  });

  const [jeForm, setJeForm] = useState({ description: '', debitAcc: '6300', creditAcc: '1000', amount: '' });
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [accForm, setAccForm] = useState({ code: '', name: '', accountType: 'Expense', normalBalance: 'Debit' });

  const load = async () => {
    const [brs, cfg] = await Promise.all([
      apiFetch('/api/branches'),
      apiFetch('/api/settings').catch(() => ({})),
    ]);
    setBranches(brs);
    setShopInfo(extractShopInfo(cfg || {}));
    if (mode === 'accounting') {
      const [accs, jes] = await Promise.all([apiFetch('/api/accounting/accounts'), apiFetch('/api/accounting/journal-entries')]);
      setAccounts(accs);
      setJournals(jes);
    } else if (mode === 'expenses') {
      const [exps, perms] = await Promise.all([apiFetch('/api/expenses'), apiFetch('/api/permanent-expenses')]);
      setExpenses(exps);
      setPermanentExpenses(perms);
      setPostAmounts((prev) => {
        const next = { ...prev };
        for (const p of perms) {
          if (next[p.id] === undefined) next[p.id] = String(p.default_amount);
        }
        return next;
      });
    } else if (mode === 'financial_reports') {
      setStatements(await apiFetch('/api/accounting/statements'));
    } else if (mode === 'business_reports') {
      setReportRows(await apiFetch(`/api/reports/${reportType}?branchId=${reportBranch}`));
    }
  };

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [mode, reportType, reportBranch]);

  const submitExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    try {
      await apiFetch('/api/expenses', { method: 'POST', body: JSON.stringify({ ...expForm, amount: Number(expForm.amount) }) });
      setExpForm({ ...expForm, description: '', amount: '' });
      setOkMsg('Expense logged for approval.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const approveExpense = async (id: number) => {
    setError(''); setOkMsg('');
    try {
      await apiFetch(`/api/expenses/${id}/approve`, { method: 'POST' });
      setOkMsg('Expense approved & posted to General Ledger.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const openNewPermModal = () => {
    setEditingPermExp(null);
    setPermExpForm({
      branchId: branches[0]?.id ? String(branches[0].id) : '1',
      category: 'Staff Meal',
      title: '',
      defaultAmount: '',
      frequency: 'Monthly',
      paymentAccountCode: '1000',
      dueDay: '1',
      notes: '',
    });
    setShowPermExpModal(true);
  };

  const openEditPermModal = (pe: any) => {
    setEditingPermExp(pe);
    setPermExpForm({
      branchId: String(pe.branch_id),
      category: pe.category,
      title: pe.title,
      defaultAmount: String(pe.default_amount),
      frequency: pe.frequency || 'Monthly',
      paymentAccountCode: pe.payment_account_code || '1000',
      dueDay: String(pe.due_day || 1),
      notes: pe.notes || '',
    });
    setShowPermExpModal(true);
  };

  const savePermExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    try {
      const payload = {
        ...permExpForm,
        branchId: Number(permExpForm.branchId),
        defaultAmount: Number(permExpForm.defaultAmount),
        dueDay: Number(permExpForm.dueDay || 1),
      };
      if (editingPermExp) {
        await apiFetch(`/api/permanent-expenses/${editingPermExp.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        setOkMsg('Permanent expense schedule updated.');
      } else {
        await apiFetch('/api/permanent-expenses', { method: 'POST', body: JSON.stringify(payload) });
        setOkMsg('Permanent expense schedule added.');
      }
      setShowPermExpModal(false);
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const togglePermActive = async (pe: any) => {
    setError(''); setOkMsg('');
    try {
      await apiFetch(`/api/permanent-expenses/${pe.id}`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: !pe.is_active }),
      });
      setOkMsg(`Schedule "${pe.title}" ${pe.is_active ? 'paused' : 'activated'}.`);
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const deletePermExpense = async (id: number) => {
    setError(''); setOkMsg('');
    try {
      await apiFetch(`/api/permanent-expenses/${id}`, { method: 'DELETE' });
      setConfirmDeletePermId(null);
      setOkMsg('Permanent expense schedule removed.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const postPermanentExpenseNow = async (pe: any) => {
    setError(''); setOkMsg('');
    const amt = Number(postAmounts[pe.id] ?? pe.default_amount);
    try {
      await apiFetch(`/api/permanent-expenses/${pe.id}/post`, {
        method: 'POST',
        body: JSON.stringify({ amount: amt, expenseDate: new Date().toISOString().slice(0, 10) }),
      });
      setOkMsg(`Recorded permanent expense "${pe.title}" (${formatETB(amt)}) into ledger for approval.`);
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const postManualJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    const amt = Number(jeForm.amount);
    try {
      await apiFetch('/api/accounting/journal-entries', {
        method: 'POST',
        body: JSON.stringify({
          description: jeForm.description,
          lines: [
            { accountCode: jeForm.debitAcc, debit: amt, credit: 0 },
            { accountCode: jeForm.creditAcc, debit: 0, credit: amt },
          ],
        }),
      });
      setJeForm({ ...jeForm, description: '', amount: '' });
      setOkMsg('Balanced journal entry posted.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const createAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    try {
      await apiFetch('/api/accounting/accounts', {
        method: 'POST',
        body: JSON.stringify(accForm),
      });
      setShowAccountModal(false);
      setAccForm({ code: '', name: '', accountType: 'Expense', normalBalance: 'Debit' });
      setOkMsg('Chart of Accounts updated.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const activePermanentList = permanentExpenses.filter((p) => p.is_active);
  const estimatedMonthlyPermanent = activePermanentList.reduce((sum, p) => {
    const amt = Number(p.default_amount || 0);
    if (p.frequency === 'Daily') return sum + amt * 30;
    if (p.frequency === 'Weekly') return sum + amt * 4;
    return sum + amt;
  }, 0);
  const filteredExpenses = expenses.filter((ex) => {
    if (expTypeFilter === 'All') return true;
    return (ex.expense_type || 'One-Off') === expTypeFilter;
  });

  const REPORT_TITLES: Record<string, string> = {
    sales_by_product: 'Sales & Profitability by Product',
    sales_by_branch: 'Sales by Branch',
    sales_by_cashier: 'Sales by Cashier',
    inventory_valuation: 'Inventory Valuation & Expiry',
    production_cost: 'Production Cost & Wastage',
    supplier_performance: 'Supplier Spend & Performance',
  };

  const openAccountingPrintReport = () => {
    setPrintReport({
      reportKey: 'general-ledger-coa',
      title: 'Chart of Accounts & General Ledger Report',
      subtitle: 'Real-time Ethiopian Birr (ETB) GL Balances & Journal Audit Trail',
      meta: [
        { label: 'GL Accounts', value: String(accounts.length) },
        { label: 'Journal Entries', value: String(journals.length) },
      ],
      sections: [
        {
          title: 'Chart of Accounts',
          columns: [
            { key: 'code', label: 'Code' },
            { key: 'name', label: 'Account Name' },
            { key: 'type', label: 'Type' },
            { key: 'normal', label: 'Normal Balance' },
            { key: 'balance', label: 'Balance (ETB)', align: 'right' },
          ],
          rows: accounts.map((a) => ({
            code: a.code,
            name: a.name,
            type: a.account_type,
            normal: a.normal_balance,
            balance: formatETB(a.balance),
          })),
        },
        {
          title: 'Recent General Ledger Journal Entries',
          columns: [
            { key: 'ref', label: 'Ref #' },
            { key: 'date', label: 'Date' },
            { key: 'source', label: 'Source' },
            { key: 'desc', label: 'Description' },
            { key: 'lines', label: 'Posting Lines' },
          ],
          rows: journals.slice(0, 40).map((j) => ({
            ref: j.ref_no,
            date: j.entry_date,
            source: j.source_module,
            desc: j.description,
            lines: (j.lines || [])
              .map((l: any) => `${l.account_code} ${l.debit > 0 ? `DR ${formatETB(l.debit)}` : `CR ${formatETB(l.credit)}`}`)
              .join(' | '),
          })),
        },
      ],
    });
  };

  const openExpensesPrintReport = () => {
    const ledgerTotal = filteredExpenses.reduce((s, ex) => s + Number(ex.amount || 0), 0);
    setPrintReport({
      reportKey: 'expenses-ledger-report',
      title: 'Permanent & Operating Expenses Report',
      subtitle: 'Recurring Permanent Expense Schedule & Posted Expense Ledger',
      meta: [
        { label: 'Ledger Filter', value: expTypeFilter },
        { label: 'Active Schedules', value: String(activePermanentList.length) },
      ],
      kpis: [
        { label: 'Active Schedules', value: String(activePermanentList.length) },
        { label: 'Est. Monthly Permanent', value: formatETB(estimatedMonthlyPermanent), tone: 'accent' },
        { label: 'Filtered Entries', value: String(filteredExpenses.length) },
        { label: 'Filtered Ledger Total', value: formatETB(ledgerTotal), tone: 'negative' },
      ],
      sections: [
        {
          title: 'Permanent Expenses Schedule',
          columns: [
            { key: 'category', label: 'Category' },
            { key: 'title', label: 'Schedule Title' },
            { key: 'branch', label: 'Branch' },
            { key: 'cycle', label: 'Cycle' },
            { key: 'status', label: 'Status' },
            { key: 'amount', label: 'Amount (ETB)', align: 'right' },
          ],
          rows: permanentExpenses.map((pe) => ({
            category: t(pe.category),
            title: pe.title,
            branch: pe.branch_name,
            cycle: `${pe.frequency} (Day ${pe.due_day || 1})`,
            status: pe.is_active ? 'Active' : 'Paused',
            amount: formatETB(pe.default_amount),
          })),
        },
        {
          title: `Expense Ledger (${expTypeFilter})`,
          columns: [
            { key: 'no', label: 'Expense #' },
            { key: 'date', label: 'Date' },
            { key: 'branch', label: 'Branch' },
            { key: 'type', label: 'Type' },
            { key: 'desc', label: 'Category & Description' },
            { key: 'status', label: 'Status' },
            { key: 'amount', label: 'Amount (ETB)', align: 'right' },
          ],
          rows: filteredExpenses.map((ex) => ({
            no: ex.expense_no,
            date: ex.expense_date,
            branch: ex.branch_name,
            type: ex.expense_type || 'One-Off',
            desc: `${t(ex.category)} — ${ex.description}`,
            status: ex.status,
            amount: formatETB(ex.amount),
          })),
          totalsRow: {
            no: 'TOTAL',
            date: '',
            branch: '',
            type: '',
            desc: `${filteredExpenses.length} entries`,
            status: '',
            amount: formatETB(ledgerTotal),
          },
        },
      ],
    });
  };

  const openFinancialStatementsReport = (focus: 'all' | 'pl' | 'bs') => {
    if (!statements) return;
    const revRows = (statements.profitAndLoss.revenue || []).map((r: any) => ({
      code: r.code,
      name: r.name,
      amount: formatETB(r.normal_balance === 'Credit' ? r.balance : -r.balance),
    }));
    const expRows = (statements.profitAndLoss.expenses || []).map((e: any) => ({
      code: e.code,
      name: e.name,
      amount: formatETB(e.balance),
    }));
    const totalRev = (statements.profitAndLoss.revenue || []).reduce(
      (s: number, r: any) => s + Number(r.normal_balance === 'Credit' ? r.balance : -r.balance),
      0
    );
    const totalExp = (statements.profitAndLoss.expenses || []).reduce((s: number, e: any) => s + Number(e.balance || 0), 0);

    const sections: PrintableReportConfig['sections'] = [];
    if (focus === 'all' || focus === 'pl') {
      sections.push(
        {
          title: 'Profit & Loss — Revenue',
          columns: [
            { key: 'code', label: 'Account Code' },
            { key: 'name', label: 'Revenue Account' },
            { key: 'amount', label: 'Balance (ETB)', align: 'right' },
          ],
          rows: revRows,
          totalsRow: { code: '', name: 'Total Revenue', amount: formatETB(totalRev) },
        },
        {
          title: 'Profit & Loss — COGS & Operating Expenses',
          columns: [
            { key: 'code', label: 'Account Code' },
            { key: 'name', label: 'Expense Account' },
            { key: 'amount', label: 'Balance (ETB)', align: 'right' },
          ],
          rows: expRows,
          totalsRow: {
            code: '',
            name: `Total Expenses (Net Profit: ${formatETB(statements.profitAndLoss.netProfit)})`,
            amount: formatETB(totalExp),
          },
        }
      );
    }
    if (focus === 'all' || focus === 'bs') {
      sections.push(
        {
          title: 'Balance Sheet — Assets',
          columns: [
            { key: 'code', label: 'Account Code' },
            { key: 'name', label: 'Asset Account' },
            { key: 'amount', label: 'Balance (ETB)', align: 'right' },
          ],
          rows: (statements.balanceSheet.assets || []).map((a: any) => ({
            code: a.code,
            name: a.name,
            amount: formatETB(a.balance),
          })),
          totalsRow: { code: '', name: 'Total Assets', amount: formatETB(statements.balanceSheet.totalAssets) },
        },
        {
          title: 'Balance Sheet — Liabilities & Equity',
          columns: [
            { key: 'code', label: 'Account Code' },
            { key: 'name', label: 'Liability / Equity Account' },
            { key: 'amount', label: 'Balance (ETB)', align: 'right' },
          ],
          rows: (statements.balanceSheet.liabilities || []).map((l: any) => ({
            code: l.code,
            name: l.name,
            amount: formatETB(l.balance),
          })),
          totalsRow: {
            code: '',
            name: 'Total Equity + Retained Net Profit',
            amount: formatETB(statements.balanceSheet.totalEquity),
          },
        }
      );
    }

    setPrintReport({
      reportKey: `financial-statements-${focus}`,
      title:
        focus === 'pl'
          ? 'Profit & Loss Statement (ETB)'
          : focus === 'bs'
          ? 'Balance Sheet & Cash Flow Statement (ETB)'
          : 'Financial Statements (Profit & Loss, Balance Sheet & Cash Flow)',
      subtitle: 'Ethiopian Birr (ETB) Double-Entry General Ledger Statements',
      kpis: [
        { label: 'Total Revenue', value: formatETB(totalRev), tone: 'positive' },
        { label: 'Total Expenses', value: formatETB(totalExp), tone: 'negative' },
        {
          label: 'Net Profit',
          value: formatETB(statements.profitAndLoss.netProfit),
          tone: statements.profitAndLoss.netProfit >= 0 ? 'positive' : 'negative',
        },
        { label: 'Liquid Cash & Bank', value: formatETB(statements.cashFlow.cashAndBankTotal), tone: 'accent' },
      ],
      sections,
    });
  };

  const openBusinessReportPrint = () => {
    const keys = reportRows.length > 0 ? Object.keys(reportRows[0]) : [];
    const branchLabel =
      reportBranch === 'all'
        ? 'All Branches'
        : branches.find((b) => String(b.id) === String(reportBranch))?.name || `Branch ${reportBranch}`;
    const reportLabel = REPORT_TITLES[reportType] || reportType.replace(/_/g, ' ');

    const isNumericKey = (k: string) =>
      reportRows.some((r) => typeof r[k] === 'number') ||
      /total|amount|revenue|cost|profit|value|qty|count|tax|vat|spend|wastage|stock|balance/i.test(k);

    const isCurrencyKey = (k: string) =>
      /revenue|cost|profit|value|amount|tax|vat|spend|total_sales|gross|net|balance|expense/i.test(k) &&
      !/pct|percent|rate|qty|count|transactions|orders|po_count/i.test(k);

    const columns = keys.map((k) => ({
      key: k,
      label: k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      align: (isNumericKey(k) ? 'right' : 'left') as 'left' | 'right',
    }));

    const rows = reportRows.map((r) => {
      const formatted: Record<string, string | number> = {};
      for (const k of keys) {
        const val = r[k];
        if (val === null || val === undefined || val === '') {
          formatted[k] = '—';
        } else if (typeof val === 'number') {
          if (isCurrencyKey(k)) {
            formatted[k] = formatETB(val);
          } else if (!Number.isInteger(val)) {
            formatted[k] = val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          } else {
            formatted[k] = val.toLocaleString('en-US');
          }
        } else {
          formatted[k] = String(val);
        }
      }
      return formatted;
    });

    const totalsRow: Record<string, string | number> = {};
    if (keys.length > 0 && reportRows.length > 0) {
      keys.forEach((k, idx) => {
        if (idx === 0) {
          totalsRow[k] = `TOTAL (${reportRows.length})`;
        } else if (
          /^(revenue|total_revenue|total_sales|total_tax|total_cost|gross_profit|profit|valuation|total_value|total_spend|outstanding_payable|actual_qty|wastage_qty|qty_sold|transactions|orders|po_count)$/i.test(
            k
          )
        ) {
          const sum = reportRows.reduce((s, r) => s + Number(r[k] || 0), 0);
          totalsRow[k] = isCurrencyKey(k)
            ? formatETB(sum)
            : Number.isInteger(sum)
            ? sum.toLocaleString('en-US')
            : sum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        } else {
          totalsRow[k] = '';
        }
      });
    }

    setPrintReport({
      reportKey: `business-${reportType}`,
      title: reportLabel,
      subtitle: `Operational Intelligence Report · ${branchLabel}`,
      defaultOrientation: keys.length >= 6 ? 'landscape' : 'portrait',
      meta: [
        { label: 'Report Type', value: reportLabel },
        { label: 'Branch Scope', value: branchLabel },
        { label: 'Records', value: String(reportRows.length) },
      ],
      sections: [
        {
          title: reportLabel,
          columns,
          rows,
          totalsRow: reportRows.length > 0 ? totalsRow : undefined,
        },
      ],
    });
  };

  return (
    <div className="space-y-4">
      {error && <div className="p-3 bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] rounded-lg text-xs text-[#B91C1C] dark:text-[#FCA5A5]">{error}</div>}
      {okMsg && <div className="p-3 bg-[#F0FDF4] dark:bg-[#112618] border border-[#BBF7D0] dark:border-[#166534] rounded-lg text-xs text-[#15803D] dark:text-[#86EFAC]">{okMsg}</div>}

      {mode === 'accounting' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
            <div>
              <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Chart of Accounts & Double-Entry General Ledger')}</h2>
              <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">Real-time ETB account balances synchronized from POS, Purchasing, Production, Payroll, and Expenses</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={openAccountingPrintReport}
                className="px-3.5 py-2 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5 text-[#B47B2B]" /> {t('Print Ledger Report')}
              </button>
              {hasModuleAccess(user, 'accounting', 'create') && (
                <button onClick={() => setShowAccountModal(true)} className="px-3.5 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5" /> {t('Add GL Account')}
                </button>
              )}
            </div>
          </div>

          <form onSubmit={postManualJournal} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Journal Description')}</label>
              <input required placeholder="e.g. Monthly equipment depreciation" value={jeForm.description} onChange={(e) => setJeForm({ ...jeForm, description: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Debit Account (DR)')}</label>
              <select value={jeForm.debitAcc} onChange={(e) => setJeForm({ ...jeForm, debitAcc: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                {accounts.map((a) => <option key={a.code} value={a.code}>DR {a.code} {a.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Credit Account (CR)')}</label>
              <select value={jeForm.creditAcc} onChange={(e) => setJeForm({ ...jeForm, creditAcc: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                {accounts.map((a) => <option key={a.code} value={a.code}>CR {a.code} {a.name}</option>)}
              </select>
            </div>
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Amount (ETB)')}</label>
                <input type="number" min="0.01" step="0.01" required placeholder="0.00" value={jeForm.amount} onChange={(e) => setJeForm({ ...jeForm, amount: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
              </div>
              <button type="submit" className="px-3 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg whitespace-nowrap">{t('Post JE')}</button>
            </div>
          </form>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
              <div className="px-4 py-3 border-b border-[#E8E2D9] dark:border-[#332720] text-sm font-semibold">{t('Chart of Accounts')}</div>
              <table className="w-full text-xs">
                <thead className="bg-[#F4EFE8] dark:bg-[#241C17]">
                  <tr>
                    <th className="text-left px-4 py-2.5">{t('Code')}</th>
                    <th className="text-left px-4 py-2.5">Account</th>
                    <th className="text-left px-4 py-2.5">{t('Type')}</th>
                    <th className="text-right px-4 py-2.5">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                  {accounts.map((a) => (
                    <tr key={a.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                      <td className="px-4 py-2 font-mono-num">{a.code}</td>
                      <td className="px-4 py-2 font-medium">{a.name}</td>
                      <td className="px-4 py-2 text-[#6B5E53] dark:text-[#B5A89B]">{a.account_type}</td>
                      <td className="px-4 py-2 text-right font-mono-num font-semibold">{formatETB(a.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 space-y-3 max-h-[540px] overflow-y-auto">
              <div className="text-sm font-semibold border-b border-[#E8E2D9] dark:border-[#332720] pb-2">{t('General Ledger Journal Audit Trail')}</div>
              {journals.map((j) => (
                <div key={j.id} className="border border-[#F1ECE4] dark:border-[#2A201A] rounded-lg p-3 text-xs space-y-1.5">
                  <div className="flex justify-between font-semibold">
                    <span className="font-mono-num text-[#4A2C1D] dark:text-[#E5B966]">{j.ref_no} · {j.source_module}</span>
                    <span className="font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">{j.entry_date}</span>
                  </div>
                  <div className="text-[#1F1713] dark:text-[#F5EFE6]">{j.description}</div>
                  <div className="pt-1 space-y-0.5 text-[11px] font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">
                    {(j.lines || []).map((l: any) => (
                      <div key={l.id} className="flex justify-between">
                        <span>{l.account_code} {l.account_name}</span>
                        <span>{l.debit > 0 ? `DR ${formatETB(l.debit)}` : `CR ${formatETB(l.credit)}`}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {showAccountModal && (
            <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
              <form onSubmit={createAccount} className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-md space-y-3">
                <h3 className="text-sm font-semibold">{t('Add GL Account')}</h3>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Account Code')}</label>
                    <input required placeholder="e.g. 6400" value={accForm.code} onChange={(e) => setAccForm({ ...accForm, code: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Account Type')}</label>
                    <select
                      value={accForm.accountType}
                      onChange={(e) => {
                        const nextType = e.target.value;
                        setAccForm({
                          ...accForm,
                          accountType: nextType,
                          normalBalance: ['Asset', 'Expense'].includes(nextType) ? 'Debit' : 'Credit',
                        });
                      }}
                      className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    >
                      <option>Asset</option>
                      <option>Liability</option>
                      <option>Equity</option>
                      <option>Revenue</option>
                      <option>Expense</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Account Name')}</label>
                  <input required placeholder="e.g. Packaging & Delivery Supplies" value={accForm.name} onChange={(e) => setAccForm({ ...accForm, name: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Normal Balance')}</label>
                  <select value={accForm.normalBalance} onChange={(e) => setAccForm({ ...accForm, normalBalance: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                    <option value="Debit">Debit</option>
                    <option value="Credit">Credit</option>
                  </select>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setShowAccountModal(false)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">{t('Cancel')}</button>
                  <button type="submit" className="px-4 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg">{t('Save Account')}</button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {mode === 'maintenance_expenses' && (
        <MaintenanceAndInsuranceSection
          section="maintenance"
          user={user}
          branches={branches}
          onOpenPrintReport={setPrintReport}
          onDataChanged={() => load().catch(() => {})}
        />
      )}

      {mode === 'insurance_records' && (
        <MaintenanceAndInsuranceSection
          section="insurance"
          user={user}
          branches={branches}
          onOpenPrintReport={setPrintReport}
          onDataChanged={() => load().catch(() => {})}
        />
      )}

      {mode === 'expenses' && (
        <div className="space-y-5">
          {/* 3-Tab Switcher for Operating/Permanent, Maintenance Log & Insurance Records */}
          <div className="flex flex-wrap items-center gap-2 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-2 no-print">
            {(
              [
                { id: 'operating', label: 'Operating & Permanent Expenses' },
                { id: 'maintenance', label: 'Maintenance Expense Log' },
                { id: 'insurance', label: 'Insurance Expense Records' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setExpenseTab(tab.id)}
                className={`px-3.5 py-2 text-xs font-medium rounded-lg transition-colors ${
                  expenseTab === tab.id
                    ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                    : 'text-[#6B5E53] dark:text-[#B5A89B] hover:bg-[#FAF8F5] dark:hover:bg-[#241C17] hover:text-[#1F1713] dark:hover:text-[#F5EFE6]'
                }`}
              >
                {t(tab.label)}
              </button>
            ))}
          </div>

          {expenseTab === 'maintenance' ? (
            <MaintenanceAndInsuranceSection
              section="maintenance"
              user={user}
              branches={branches}
              onOpenPrintReport={setPrintReport}
              onDataChanged={() => load().catch(() => {})}
            />
          ) : expenseTab === 'insurance' ? (
            <MaintenanceAndInsuranceSection
              section="insurance"
              user={user}
              branches={branches}
              onOpenPrintReport={setPrintReport}
              onDataChanged={() => load().catch(() => {})}
            />
          ) : (
          <div className="space-y-5">
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 border-b border-[#E8E2D9] dark:border-[#332720] bg-[#FAF8F5] dark:bg-[#241C17]">
              <div className="flex items-start gap-2.5">
                <CalendarClock className="w-4 h-4 text-[#4A2C1D] dark:text-[#E5B966] mt-0.5 shrink-0" />
                <div>
                  <h2 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Permanent Expenses Schedule')}</h2>
                  <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                    {t('Staff Meal')}, {t('Fuel')}, {t('Electricity')}, {t('Water')}, {t('Telecom & Internet')}, {t('Firewood')}, {t('Charcoal')}, {t('House / Shop Rent')}, {t('Payroll')} ·{' '}
                    <span className="font-semibold text-[#4A2C1D] dark:text-[#E5B966]">{activePermanentList.length} {t('Active')}</span> ·{' '}
                    <span className="font-mono-num font-semibold text-[#4A2C1D] dark:text-[#E5B966]">{formatETB(estimatedMonthlyPermanent)}</span>
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={openExpensesPrintReport}
                  className="px-3 py-2 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] bg-white dark:bg-[#1B1512] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5 text-[#B47B2B]" /> {t('Print Expense Report')}
                </button>
                {hasModuleAccess(user, 'expenses', 'create') && (
                  <button
                    type="button"
                    onClick={openNewPermModal}
                    className="px-3.5 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg flex items-center gap-1.5 hover:bg-[#3A2216] dark:hover:bg-[#9C6820]"
                  >
                    <Plus className="w-3.5 h-3.5" /> {t('Add Permanent Expense')}
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F4EFE8] dark:bg-[#241C17] border-b border-[#E8E2D9] dark:border-[#332720]">
                  <tr>
                    <th className="text-left px-4 py-2.5">{t('Category & Schedule')}</th>
                    <th className="text-left px-4 py-2.5">{t('Branch / Account')}</th>
                    <th className="text-left px-4 py-2.5">{t('Cycle')}</th>
                    <th className="text-left px-4 py-2.5">{t('Last Posted')}</th>
                    <th className="text-right px-4 py-2.5">{t('Amount (ETB)')}</th>
                    <th className="text-left px-4 py-2.5">{t('Status')}</th>
                    <th className="text-right px-4 py-2.5">{t('Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                  {permanentExpenses.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-[#6B5E53] dark:text-[#B5A89B]">
                        No permanent expense schedules configured yet.
                      </td>
                    </tr>
                  ) : (
                    permanentExpenses.map((pe) => (
                      <tr key={pe.id} className={!pe.is_active ? 'opacity-60 bg-[#FAF8F5] dark:bg-[#14100E]' : 'hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]'}>
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t(pe.category)}</div>
                          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                            {pe.title}
                            {pe.notes ? ` · ${pe.notes}` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-[11px]">
                          <div>{pe.branch_name}</div>
                          <div className="font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">
                            {PAYMENT_ACCOUNTS.find((a) => a.code === pe.payment_account_code)?.label || pe.payment_account_code}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 font-mono-num text-[11px]">
                          <div>{t(pe.frequency)}</div>
                          <div className="text-[#6B5E53] dark:text-[#B5A89B]">Day {pe.due_day || 1}</div>
                        </td>
                        <td className="px-4 py-2.5 font-mono-num text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                          {pe.last_posted_date || 'Never'}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <input
                            type="number"
                            min="1"
                            step="0.01"
                            value={postAmounts[pe.id] ?? String(pe.default_amount)}
                            onChange={(e) => setPostAmounts({ ...postAmounts, [pe.id]: e.target.value })}
                            className="w-28 px-2 py-1 text-right text-xs border border-[#E8E2D9] dark:border-[#332720] rounded font-mono-num bg-white dark:bg-[#1B1512]"
                          />
                        </td>
                        <td className="px-4 py-2.5">
                          <button
                            type="button"
                            disabled={!hasModuleAccess(user, 'expenses', 'edit')}
                            onClick={() => togglePermActive(pe)}
                            className={`px-2 py-0.5 text-[11px] font-medium rounded border ${
                              pe.is_active
                                ? 'bg-[#F0FDF4] dark:bg-[#112618] text-[#15803D] dark:text-[#86EFAC] border-[#BBF7D0] dark:border-[#166534]'
                                : 'bg-[#F4EFE8] dark:bg-[#241C17] text-[#6B5E53] dark:text-[#B5A89B] border-[#E8E2D9] dark:border-[#332720]'
                            }`}
                          >
                            {pe.is_active ? t('Active') : t('Paused')}
                          </button>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {hasModuleAccess(user, 'expenses', 'create') && (
                              <button
                                type="button"
                                onClick={() => postPermanentExpenseNow(pe)}
                                className="px-2.5 py-1 text-[11px] bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded inline-flex items-center gap-1 hover:bg-[#3A2216] dark:hover:bg-[#9C6820]"
                                title="Record today's expense entry into the ledger"
                              >
                                <Play className="w-3 h-3" /> {t('Record Now')}
                              </button>
                            )}
                            {hasModuleAccess(user, 'expenses', 'edit') && (
                              <button
                                type="button"
                                onClick={() => openEditPermModal(pe)}
                                className="p-1.5 text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6] border border-[#E8E2D9] dark:border-[#332720] rounded"
                                title="Edit schedule"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {hasModuleAccess(user, 'expenses', 'delete') && (
                              confirmDeletePermId === pe.id ? (
                                <button
                                  type="button"
                                  onClick={() => deletePermExpense(pe.id)}
                                  className="px-2 py-1 text-[11px] bg-[#B91C1C] text-white rounded"
                                >
                                  {t('Confirm')}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeletePermId(pe.id)}
                                  className="p-1.5 text-[#B91C1C] dark:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#2B1414] border border-[#E8E2D9] dark:border-[#332720] rounded"
                                  title="Delete schedule"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <form onSubmit={submitExpense} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 grid grid-cols-1 sm:grid-cols-9 gap-2.5 items-end">
            <div>
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Branch')}</label>
              <select value={expForm.branchId} onChange={(e) => setExpForm({ ...expForm, branchId: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Category')}</label>
              <select
                value={expForm.category}
                onChange={(e) => {
                  const cat = e.target.value;
                  const isPerm = (PERMANENT_EXPENSE_CATEGORIES as readonly string[]).includes(cat);
                  setExpForm({ ...expForm, category: cat, expenseType: isPerm ? 'Permanent' : 'One-Off' });
                }}
                className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
              >
                <optgroup label="Permanent Expense Categories">
                  {PERMANENT_EXPENSE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{t(c)}</option>
                  ))}
                </optgroup>
                <optgroup label="General Operating Categories">
                  {GENERAL_EXPENSE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{t(c)}</option>
                  ))}
                </optgroup>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Type')}</label>
              <select
                value={expForm.expenseType}
                onChange={(e) => setExpForm({ ...expForm, expenseType: e.target.value as 'Permanent' | 'One-Off' })}
                className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
              >
                <option value="Permanent">{t('Permanent')}</option>
                <option value="One-Off">{t('One-Off')}</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Paid From')}</label>
              <select value={expForm.paymentAccountCode} onChange={(e) => setExpForm({ ...expForm, paymentAccountCode: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                {PAYMENT_ACCOUNTS.map((a) => (
                  <option key={a.code} value={a.code}>{a.label}</option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Description')}</label>
              <input required placeholder={t('Description')} value={expForm.description} onChange={(e) => setExpForm({ ...expForm, description: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Amount (ETB)')}</label>
              <input type="number" required min="1" step="0.01" placeholder="0.00" value={expForm.amount} onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
            </div>
            <button type="submit" className="px-3 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg flex items-center justify-center gap-1">
              <Plus className="w-3.5 h-3.5" /> {t('Log Expense')}
            </button>
          </form>

          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#E8E2D9] dark:border-[#332720] bg-[#FAF8F5] dark:bg-[#241C17]">
              <h3 className="text-xs font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Expense Ledger')} ({filteredExpenses.length})</h3>
              <div className="flex flex-wrap items-center gap-1.5">
                {(['All', 'Permanent', 'One-Off', 'Maintenance', 'Insurance'] as const).map((typeOpt) => (
                  <button
                    key={typeOpt}
                    type="button"
                    onClick={() => setExpTypeFilter(typeOpt)}
                    className={`px-2.5 py-1 text-[11px] rounded border ${
                      expTypeFilter === typeOpt
                        ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white border-[#4A2C1D] dark:border-[#B47B2B]'
                        : 'bg-white dark:bg-[#1B1512] text-[#6B5E53] dark:text-[#B5A89B] border-[#E8E2D9] dark:border-[#332720] hover:text-[#1F1713] dark:hover:text-[#F5EFE6]'
                    }`}
                  >
                    {t(typeOpt)}
                  </button>
                ))}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F4EFE8] dark:bg-[#241C17] border-b border-[#E8E2D9] dark:border-[#332720]">
                  <tr>
                    <th className="text-left px-4 py-3">Expense #</th>
                    <th className="text-left px-4 py-3">{t('Date')} / {t('Branch')}</th>
                    <th className="text-left px-4 py-3">{t('Type')}</th>
                    <th className="text-left px-4 py-3">{t('Category')} &amp; {t('Description')}</th>
                    <th className="text-right px-4 py-3">{t('Amount')}</th>
                    <th className="text-left px-4 py-3">{t('Status')}</th>
                    <th className="text-right px-4 py-3">{t('Action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                  {filteredExpenses.map((ex) => (
                    <tr key={ex.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                      <td className="px-4 py-2.5 font-mono-num font-semibold">{ex.expense_no}</td>
                      <td className="px-4 py-2.5 font-mono-num">{ex.expense_date} · {ex.branch_name.split(' ')[0]}</td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`px-2 py-0.5 text-[10px] font-medium rounded border ${
                            (ex.expense_type || 'One-Off') === 'Permanent'
                              ? 'bg-[#FEF3C7] dark:bg-[#3A280A] text-[#92400E] dark:text-[#FCD34D] border-[#FDE68A] dark:border-[#92400E]'
                              : ex.expense_type === 'Maintenance'
                              ? 'bg-[#FFF7ED] dark:bg-[#341D0E] text-[#C2410C] dark:text-[#FDBA74] border-[#FED7AA] dark:border-[#9A3412]'
                              : ex.expense_type === 'Insurance'
                              ? 'bg-[#ECFDF5] dark:bg-[#112A22] text-[#047857] dark:text-[#6EE7B7] border-[#A7F3D0] dark:border-[#065F46]'
                              : 'bg-[#F4EFE8] dark:bg-[#241C17] text-[#6B5E53] dark:text-[#B5A89B] border-[#E8E2D9] dark:border-[#332720]'
                          }`}
                        >
                          {t(ex.expense_type || 'One-Off')}
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">{t(ex.category)}</span> — {ex.description}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-semibold">{formatETB(ex.amount)}</td>
                      <td className="px-4 py-2.5 font-medium">{t(ex.status)}</td>
                      <td className="px-4 py-2.5 text-right">
                        {ex.status === 'Pending' && hasModuleAccess(user, 'expenses', 'approve') && (
                          <button onClick={() => approveExpense(ex.id)} className="px-2.5 py-1 text-[11px] bg-[#15803D] text-white rounded inline-flex items-center gap-1">
                            <Check className="w-3 h-3" /> {t('Approve')}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {showPermExpModal && (
            <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
              <form onSubmit={savePermExpense} className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-lg space-y-3">
                <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                  {editingPermExp ? t('Edit') : t('Add Permanent Expense')}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Category')}</label>
                    <select
                      value={permExpForm.category}
                      onChange={(e) => setPermExpForm({ ...permExpForm, category: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    >
                      {PERMANENT_EXPENSE_CATEGORIES.map((c) => (
                        <option key={c} value={c}>{t(c)}</option>
                      ))}
                      {GENERAL_EXPENSE_CATEGORIES.map((c) => (
                        <option key={c} value={c}>{t(c)}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Branch')}</label>
                    <select
                      value={permExpForm.branchId}
                      onChange={(e) => setPermExpForm({ ...permExpForm, branchId: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">Expense Title / Description</label>
                    <input
                      required
                      placeholder="e.g. Monthly Firewood & Charcoal Supply"
                      value={permExpForm.title}
                      onChange={(e) => setPermExpForm({ ...permExpForm, title: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Amount (ETB)')}</label>
                    <input
                      type="number"
                      required
                      min="1"
                      step="0.01"
                      value={permExpForm.defaultAmount}
                      onChange={(e) => setPermExpForm({ ...permExpForm, defaultAmount: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Cycle')}</label>
                    <select
                      value={permExpForm.frequency}
                      onChange={(e) => setPermExpForm({ ...permExpForm, frequency: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    >
                      <option value="Monthly">{t('Monthly')}</option>
                      <option value="Weekly">{t('Weekly')}</option>
                      <option value="Daily">{t('Daily')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">Payment Account</label>
                    <select
                      value={permExpForm.paymentAccountCode}
                      onChange={(e) => setPermExpForm({ ...permExpForm, paymentAccountCode: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    >
                      {PAYMENT_ACCOUNTS.map((a) => (
                        <option key={a.code} value={a.code}>{a.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">Due Day of Month (1-31)</label>
                    <input
                      type="number"
                      min="1"
                      max="31"
                      value={permExpForm.dueDay}
                      onChange={(e) => setPermExpForm({ ...permExpForm, dueDay: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Notes')}</label>
                    <input
                      placeholder="Vendor, meter number, landlord, or staff meal details"
                      value={permExpForm.notes}
                      onChange={(e) => setPermExpForm({ ...permExpForm, notes: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowPermExpModal(false)}
                    className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  >
                    {t('Cancel')}
                  </button>
                  <button type="submit" className="px-4 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg">
                    {editingPermExp ? t('Save Changes') : t('Save Schedule')}
                  </button>
                </div>
              </form>
            </div>
          )}
          </div>
          )}
        </div>
      )}

      {mode === 'financial_reports' && statements && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 no-print">
            <div>
              <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Financial Statements (ETB)')}</h2>
              <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">Live Profit &amp; Loss, Balance Sheet, and Cash Flow Statement</p>
            </div>
            <button
              type="button"
              onClick={() => openFinancialStatementsReport('all')}
              className="px-3.5 py-2 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" /> {t('Print Preview & Select Printer')}
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5 space-y-3 text-xs">
              <div className="flex items-center justify-between border-b border-[#E8E2D9] dark:border-[#332720] pb-2">
                <h3 className="text-sm font-semibold">{t('Profit & Loss Statement')}</h3>
                <button
                  type="button"
                  onClick={() => openFinancialStatementsReport('pl')}
                  className="px-2.5 py-1 text-[11px] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-md inline-flex items-center gap-1 text-[#4A2C1D] dark:text-[#E5B966]"
                >
                  <Printer className="w-3 h-3" /> {t('Print Preview')}
                </button>
              </div>
              <div className="font-semibold text-[#4A2C1D] dark:text-[#E5B966]">{t('Revenue')}</div>
              {statements.profitAndLoss.revenue.map((r: any) => (
                <div key={r.code} className="flex justify-between"><span>{r.name}</span><span className="font-mono-num">{formatETB(r.normal_balance === 'Credit' ? r.balance : -r.balance)}</span></div>
              ))}
              <div className="font-semibold text-[#4A2C1D] dark:text-[#E5B966] pt-2">{t('COGS & Operating Expenses')}</div>
              {statements.profitAndLoss.expenses.map((e: any) => (
                <div key={e.code} className="flex justify-between"><span>{e.name}</span><span className="font-mono-num">{formatETB(e.balance)}</span></div>
              ))}
              <div className="border-t border-[#E8E2D9] dark:border-[#332720] pt-2 flex justify-between text-sm font-bold">
                <span>{t('Net Profit')}</span>
                <span className={`font-mono-num ${statements.profitAndLoss.netProfit >= 0 ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#B91C1C] dark:text-[#F87171]'}`}>
                  {formatETB(statements.profitAndLoss.netProfit)}
                </span>
              </div>
            </div>

            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5 space-y-3 text-xs">
              <div className="flex items-center justify-between border-b border-[#E8E2D9] dark:border-[#332720] pb-2">
                <h3 className="text-sm font-semibold">{t('Balance Sheet & Cash Flow')}</h3>
                <button
                  type="button"
                  onClick={() => openFinancialStatementsReport('bs')}
                  className="px-2.5 py-1 text-[11px] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-md inline-flex items-center gap-1 text-[#4A2C1D] dark:text-[#E5B966]"
                >
                  <Printer className="w-3 h-3" /> {t('Print Preview')}
                </button>
              </div>
              <div className="font-semibold text-[#4A2C1D] dark:text-[#E5B966]">{t('Assets')} ({formatETB(statements.balanceSheet.totalAssets)})</div>
              {statements.balanceSheet.assets.map((a: any) => (
                <div key={a.code} className="flex justify-between"><span>{a.name}</span><span className="font-mono-num">{formatETB(a.balance)}</span></div>
              ))}
              <div className="font-semibold text-[#4A2C1D] dark:text-[#E5B966] pt-2">{t('Liabilities')} ({formatETB(statements.balanceSheet.totalLiabilities)})</div>
              {statements.balanceSheet.liabilities.map((l: any) => (
                <div key={l.code} className="flex justify-between"><span>{l.name}</span><span className="font-mono-num">{formatETB(l.balance)}</span></div>
              ))}
              <div className="border-t border-[#E8E2D9] dark:border-[#332720] pt-2 flex justify-between font-bold">
                <span>{t('Total Equity + Retained Net Profit')}</span>
                <span className="font-mono-num">{formatETB(statements.balanceSheet.totalEquity)}</span>
              </div>
              <div className="bg-[#FAF8F5] dark:bg-[#241C17] p-3 rounded-lg mt-2 flex justify-between font-semibold">
                <span>{t('Liquid Cash & Bank Balances')}</span>
                <span className="font-mono-num text-[#4A2C1D] dark:text-[#E5B966]">{formatETB(statements.cashFlow.cashAndBankTotal)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {mode === 'business_reports' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 no-print">
            <div className="flex flex-wrap items-center gap-2">
              <select value={reportType} onChange={(e) => setReportType(e.target.value)} className="px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-medium">
                <option value="sales_by_product">{t('Sales & Profitability by Product')}</option>
                <option value="sales_by_branch">{t('Sales by Branch')}</option>
                <option value="sales_by_cashier">{t('Sales by Cashier')}</option>
                <option value="inventory_valuation">{t('Inventory Valuation & Expiry')}</option>
                <option value="production_cost">{t('Production Cost & Wastage')}</option>
                <option value="supplier_performance">{t('Supplier Spend & Performance')}</option>
              </select>
              <select value={reportBranch} onChange={(e) => setReportBranch(e.target.value)} className="px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                <option value="all">{t('All Branches')}</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => exportRowsToCSV(`fikir-${reportType}.csv`, reportRows)} className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg flex items-center gap-1.5">
                <Download className="w-3.5 h-3.5" /> {t('CSV / Excel')}
              </button>
              <button
                type="button"
                onClick={openBusinessReportPrint}
                disabled={reportRows.length === 0}
                className="px-3.5 py-2 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg flex items-center gap-1.5 disabled:opacity-50"
              >
                <Printer className="w-3.5 h-3.5" /> {t('Print Preview & Select Printer')}
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
            {reportRows.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#6B5E53] dark:text-[#B5A89B]">No records match the selected filters.</div>
            ) : (
              <table className="w-full text-xs">
                <thead className="bg-[#F4EFE8] dark:bg-[#241C17] border-b border-[#E8E2D9] dark:border-[#332720]">
                  <tr>
                    {Object.keys(reportRows[0]).map((k) => (
                      <th key={k} className="text-left px-4 py-3 font-semibold capitalize">{k.replace(/_/g, ' ')}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                  {reportRows.map((row, idx) => (
                    <tr key={idx} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                      {Object.values(row).map((val: any, cIdx) => (
                        <td key={cIdx} className="px-4 py-2.5 font-mono-num">
                          {typeof val === 'number' && !Number.isInteger(val) ? val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : String(val ?? '—')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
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
