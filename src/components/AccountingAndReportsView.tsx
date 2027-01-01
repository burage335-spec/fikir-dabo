import React, { useEffect, useState } from 'react';
import { Download, Printer, Check, Plus, CalendarClock, Trash2, Edit3, Play, Building2, Save } from 'lucide-react';
import { apiFetch } from '../api.ts';
import { usePreferences } from '../i18n.tsx';
import { exportRowsToCSV, formatETB, hasModuleAccess, type AuthUser } from '../types.ts';
import { extractShopInfo, type ShopHeaderInfo } from '../utils/orderPdf.ts';
import type { PrintableReportConfig } from '../utils/reportPdf.ts';
import { ReportPrintModal } from './ReportPrintModal.tsx';
import { MaintenanceAndInsuranceSection } from './MaintenanceAndInsuranceSection.tsx';
import { StaffMealSection } from './StaffMealSection.tsx';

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
  const [expenseTab, setExpenseTab] = useState<'operating' | 'staff_meal' | 'maintenance' | 'insurance'>('operating');
  const [accountingTab, setAccountingTab] = useState<'coa' | 'journal' | 'manual_je' | 'trial_balance' | 'pl' | 'bs' | 'cf' | 'payroll_exp'>('coa');
  const [statementTab, setStatementTab] = useState<'pl' | 'bs' | 'cf' | 'trial_balance' | 'payroll_exp'>('pl');

  const [expForm, setExpForm] = useState({
    branchId: '1',
    category: 'Staff Meal',
    expenseType: 'Permanent' as 'Permanent' | 'One-Off',
    description: '',
    amount: '',
    paymentAccountCode: '1000',
    expenseDate: new Date().toISOString().slice(0, 10),
  });
  const [expTypeFilter, setExpTypeFilter] = useState<'All' | 'Permanent' | 'One-Off' | 'Staff Meal' | 'Maintenance' | 'Insurance'>('All');
  const [permTableFilter, setPermTableFilter] = useState<'utilities' | 'all'>('utilities');
  const [postAmounts, setPostAmounts] = useState<Record<number, string>>({});
  const [rentDrafts, setRentDrafts] = useState<Record<number, { amount: string; paymentAccountCode: string }>>({});
  const [savingBranchRentId, setSavingBranchRentId] = useState<number | null>(null);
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
      const [accs, jes, stmts] = await Promise.all([
        apiFetch('/api/accounting/accounts'),
        apiFetch('/api/accounting/journal-entries'),
        apiFetch('/api/accounting/statements').catch(() => null),
      ]);
      setAccounts(accs);
      setJournals(jes);
      setStatements(stmts);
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
      setRentDrafts((prev) => {
        const next = { ...prev };
        for (const b of brs) {
          const rentRow = perms.find((p: any) => Number(p.branch_id) === Number(b.id) && p.category === 'House / Shop Rent');
          next[b.id] = {
            amount: prev[b.id]?.amount !== undefined && rentRow === undefined
              ? prev[b.id].amount
              : String(rentRow?.default_amount ?? 0),
            paymentAccountCode: rentRow?.payment_account_code || prev[b.id]?.paymentAccountCode || '1010',
          };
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

  const saveBranchRent = async (branch: any, recordNow = false) => {
    setError(''); setOkMsg('');
    const draft = rentDrafts[branch.id] || { amount: '0', paymentAccountCode: '1010' };
    const amt = Number(draft.amount || 0);
    if (Number.isNaN(amt) || amt < 0) {
      setError(`Please enter a valid non-negative rent amount for ${branch.name}.`);
      return;
    }
    if (recordNow && amt <= 0) {
      setError(`Enter a rent amount greater than 0 ETB for ${branch.name} before recording.`);
      return;
    }
    setSavingBranchRentId(branch.id);
    try {
      const existing = permanentExpenses.find(
        (p) => Number(p.branch_id) === Number(branch.id) && p.category === 'House / Shop Rent'
      );
      let rentRecord = existing;
      if (existing) {
        rentRecord = await apiFetch(`/api/permanent-expenses/${existing.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            branchId: Number(branch.id),
            category: 'House / Shop Rent',
            title: existing.title || `${branch.name} — House & Shop Rent`,
            defaultAmount: amt,
            frequency: 'Monthly',
            paymentAccountCode: draft.paymentAccountCode || '1010',
            dueDay: existing.due_day || 1,
            notes: existing.notes || `Monthly rent lease for ${branch.name}`,
            isActive: true,
          }),
        });
      } else {
        rentRecord = await apiFetch('/api/permanent-expenses', {
          method: 'POST',
          body: JSON.stringify({
            branchId: Number(branch.id),
            category: 'House / Shop Rent',
            title: `${branch.name} — House & Shop Rent`,
            defaultAmount: amt,
            frequency: 'Monthly',
            paymentAccountCode: draft.paymentAccountCode || '1010',
            dueDay: 1,
            notes: `Monthly rent lease for ${branch.name}`,
          }),
        });
      }
      if (recordNow && rentRecord?.id) {
        await apiFetch(`/api/permanent-expenses/${rentRecord.id}/post`, {
          method: 'POST',
          body: JSON.stringify({
            amount: amt,
            expenseDate: new Date().toISOString().slice(0, 10),
            description: `${branch.name} Monthly House & Shop Rent`,
          }),
        });
        setOkMsg(`Saved & recorded monthly rent for ${branch.name} (${formatETB(amt)}) for approval.`);
      } else {
        setOkMsg(`Saved monthly house rent for ${branch.name} (${formatETB(amt)}).`);
      }
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSavingBranchRentId(null);
    }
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
  const branchRentCards = branches
    .filter((b) => b.is_active !== 0)
    .map((b) => {
      const record = permanentExpenses.find(
        (p) => Number(p.branch_id) === Number(b.id) && p.category === 'House / Shop Rent'
      );
      return { branch: b, record };
    });
  const totalBranchRentMonthly = branchRentCards.reduce(
    (sum, item) => sum + Number(item.record?.default_amount || 0),
    0
  );
  const configuredBranchRentCount = branchRentCards.filter(
    (item) => Number(item.record?.default_amount || 0) > 0
  ).length;
  const visiblePermanentRows =
    permTableFilter === 'all'
      ? permanentExpenses
      : permanentExpenses.filter((p) => p.category !== 'House / Shop Rent');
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

  const openFinancialStatementsReport = (focus: 'pl' | 'bs' | 'cf' | 'trial_balance' | 'payroll_exp') => {
    if (!statements) return;
    const pl = statements.profitAndLoss;
    const bs = statements.balanceSheet;
    const cf = statements.cashFlow;
    const tb = statements.trialBalance;
    const pe = statements.payrollExpenseSummary;

    const sections: PrintableReportConfig['sections'] = [];
    let title = 'Financial Statement (ETB)';
    let subtitle = 'Ethiopian Birr (ETB) Double-Entry General Ledger';
    let kpis: PrintableReportConfig['kpis'] = [];

    if (focus === 'pl') {
      title = 'Profit & Loss Statement (Income Statement)';
      subtitle = 'Revenue minus Cost of Goods Sold, Payroll Expense, and Operating Expenses';
      kpis = [
        { label: 'Total Revenue', value: formatETB(pl.totalRevenue), tone: 'positive' },
        { label: 'COGS', value: `-${formatETB(pl.totalCogs || 0)}`, tone: 'negative' },
        { label: 'Payroll Expense', value: `-${formatETB(pl.totalPayrollExpense || 0)}`, tone: 'negative' },
        {
          label: pl.netProfit >= 0 ? 'Net Profit' : 'Net Loss',
          value: formatETB(pl.netProfit),
          tone: pl.netProfit >= 0 ? 'positive' : 'negative',
        },
      ];
      sections.push(
        {
          title: '1. Revenue',
          columns: [
            { key: 'code', label: 'Code' },
            { key: 'name', label: 'Revenue Account' },
            { key: 'amount', label: 'Amount (ETB)', align: 'right' },
          ],
          rows: (pl.revenue || []).map((r: any) => ({
            code: r.code,
            name: r.name,
            amount: formatETB(r.normal_balance === 'Credit' ? r.balance : -r.balance),
          })),
          totalsRow: { code: '', name: 'Total Revenue', amount: formatETB(pl.totalRevenue) },
        },
        {
          title: '2. Cost of Goods Sold (Expense — Deducted)',
          columns: [
            { key: 'code', label: 'Code' },
            { key: 'name', label: 'Account' },
            { key: 'amount', label: 'Expense (ETB)', align: 'right' },
          ],
          rows: (pl.cogsExpenses || []).map((e: any) => ({
            code: e.code,
            name: e.name,
            amount: `-${formatETB(e.balance)}`,
          })),
          totalsRow: { code: '', name: `Gross Profit: ${formatETB(pl.grossProfit ?? pl.totalRevenue)}`, amount: `-${formatETB(pl.totalCogs || 0)}` },
        },
        {
          title: '3. Payroll Expense (Deducted From Profit)',
          columns: [
            { key: 'code', label: 'Code' },
            { key: 'name', label: 'Account' },
            { key: 'amount', label: 'Expense (ETB)', align: 'right' },
          ],
          rows: (pl.payrollExpenses || []).map((e: any) => ({
            code: e.code,
            name: e.name,
            amount: `-${formatETB(e.balance)}`,
          })),
          totalsRow: { code: '', name: 'Total Payroll Expense', amount: `-${formatETB(pl.totalPayrollExpense || 0)}` },
        },
        {
          title: '4. Other Operating Expenses (Deducted)',
          columns: [
            { key: 'code', label: 'Code' },
            { key: 'name', label: 'Account' },
            { key: 'amount', label: 'Expense (ETB)', align: 'right' },
          ],
          rows: (pl.operatingExpenses || []).map((e: any) => ({
            code: e.code,
            name: e.name,
            amount: `-${formatETB(e.balance)}`,
          })),
          totalsRow: {
            code: '',
            name: `Total Expenses (−)  |  ${pl.netProfit >= 0 ? 'Net Profit' : 'Net Loss'}: ${formatETB(pl.netProfit)}`,
            amount: `-${formatETB(pl.totalExpenses)}`,
          },
        }
      );
    } else if (focus === 'bs') {
      title = 'Balance Sheet Statement';
      subtitle = 'Assets, Liabilities & Owner Equity (ETB)';
      kpis = [
        { label: 'Total Assets', value: formatETB(bs.totalAssets), tone: 'accent' },
        { label: 'Total Liabilities', value: formatETB(bs.totalLiabilities), tone: 'negative' },
        { label: 'Retained Net Profit/(Loss)', value: formatETB(bs.retainedNetProfit ?? pl.netProfit), tone: pl.netProfit >= 0 ? 'positive' : 'negative' },
        { label: 'Total Equity', value: formatETB(bs.totalEquity), tone: 'positive' },
      ];
      sections.push(
        {
          title: 'Assets',
          columns: [
            { key: 'code', label: 'Code' },
            { key: 'name', label: 'Asset Account' },
            { key: 'amount', label: 'Balance (ETB)', align: 'right' },
          ],
          rows: (bs.assets || []).map((a: any) => ({ code: a.code, name: a.name, amount: formatETB(a.balance) })),
          totalsRow: { code: '', name: 'Total Assets', amount: formatETB(bs.totalAssets) },
        },
        {
          title: 'Liabilities',
          columns: [
            { key: 'code', label: 'Code' },
            { key: 'name', label: 'Liability Account' },
            { key: 'amount', label: 'Balance (ETB)', align: 'right' },
          ],
          rows: (bs.liabilities || []).map((l: any) => ({ code: l.code, name: l.name, amount: formatETB(l.balance) })),
          totalsRow: { code: '', name: 'Total Liabilities', amount: formatETB(bs.totalLiabilities) },
        },
        {
          title: 'Owner Equity & Retained Earnings',
          columns: [
            { key: 'code', label: 'Code' },
            { key: 'name', label: 'Equity Account' },
            { key: 'amount', label: 'Balance (ETB)', align: 'right' },
          ],
          rows: [
            ...(bs.equity || []).map((eq: any) => ({ code: eq.code, name: eq.name, amount: formatETB(eq.balance) })),
            { code: 'RE', name: 'Current Period Net Profit / (Loss)', amount: formatETB(bs.retainedNetProfit ?? pl.netProfit) },
          ],
          totalsRow: { code: '', name: 'Total Liabilities + Equity', amount: formatETB(bs.totalLiabilitiesAndEquity ?? (bs.totalLiabilities + bs.totalEquity)) },
        }
      );
    } else if (focus === 'cf') {
      title = 'Cash Flow Statement';
      subtitle = 'Liquid Cash & Bank Balances and Operating Cash Flows (ETB)';
      kpis = [
        { label: 'Cash & Bank Total', value: formatETB(cf.cashAndBankTotal), tone: 'accent' },
        { label: 'Operating Inflows', value: formatETB(cf.operatingInflows), tone: 'positive' },
        { label: 'Operating Outflows', value: `-${formatETB(cf.operatingOutflows)}`, tone: 'negative' },
        { label: 'Net Cash Flow', value: formatETB(cf.netOperatingCashFlow), tone: cf.netOperatingCashFlow >= 0 ? 'positive' : 'negative' },
      ];
      sections.push({
        title: 'Cash & Bank Accounts',
        columns: [
          { key: 'code', label: 'Code' },
          { key: 'name', label: 'Account' },
          { key: 'amount', label: 'Balance (ETB)', align: 'right' },
        ],
        rows: (cf.cashAccounts || []).map((a: any) => ({ code: a.code, name: a.name, amount: formatETB(a.balance) })),
        totalsRow: { code: '', name: 'Total Liquid Cash & Bank', amount: formatETB(cf.cashAndBankTotal) },
      });
    } else if (focus === 'trial_balance') {
      title = 'Trial Balance Report';
      subtitle = tb?.balanced ? 'BALANCED — Total Debits Equal Total Credits' : 'Review Debit / Credit Totals';
      kpis = [
        { label: 'Accounts', value: String((tb?.rows || []).length) },
        { label: 'Total Debit (DR)', value: formatETB(tb?.totalDebit || 0), tone: 'accent' },
        { label: 'Total Credit (CR)', value: formatETB(tb?.totalCredit || 0), tone: 'accent' },
        { label: 'Status', value: tb?.balanced ? 'Balanced' : 'Unbalanced', tone: tb?.balanced ? 'positive' : 'negative' },
      ];
      sections.push({
        title: 'General Ledger Trial Balance',
        columns: [
          { key: 'code', label: 'Code' },
          { key: 'name', label: 'Account Name' },
          { key: 'type', label: 'Type' },
          { key: 'debit', label: 'Debit (ETB)', align: 'right' },
          { key: 'credit', label: 'Credit (ETB)', align: 'right' },
        ],
        rows: (tb?.rows || []).map((r: any) => ({
          code: r.code,
          name: r.name,
          type: r.account_type,
          debit: r.debit > 0 ? formatETB(r.debit) : '—',
          credit: r.credit > 0 ? formatETB(r.credit) : '—',
        })),
        totalsRow: {
          code: '',
          name: 'TOTAL',
          type: '',
          debit: formatETB(tb?.totalDebit || 0),
          credit: formatETB(tb?.totalCredit || 0),
        },
      });
    } else {
      title = 'Payroll Expense Report (Company Cost)';
      subtitle = 'Monthly staff payroll recorded strictly as an Operating Expense (deducted from profit)';
      kpis = [
        { label: 'Posted GL Payroll Expense', value: formatETB(pe?.glPayrollExpense || 0), tone: 'negative' },
        { label: 'Payroll Runs', value: String((pe?.runs || []).length) },
      ];
      sections.push({
        title: 'Payroll Runs (Expense Breakdown)',
        columns: [
          { key: 'no', label: 'Payroll #' },
          { key: 'period', label: 'Period' },
          { key: 'status', label: 'Status' },
          { key: 'gross', label: 'Gross Salary', align: 'right' },
          { key: 'erPen', label: 'Employer 11%', align: 'right' },
          { key: 'cost', label: 'Total Expense', align: 'right' },
          { key: 'net', label: 'Net Paid', align: 'right' },
        ],
        rows: (pe?.runs || []).map((r: any) => ({
          no: r.payroll_no,
          period: r.period_month,
          status: r.status,
          gross: formatETB(r.total_gross),
          erPen: formatETB(r.total_employer_pension || 0),
          cost: `-${formatETB(r.total_company_cost || Number(r.total_gross || 0) + Number(r.total_employer_pension || 0))}`,
          net: formatETB(r.total_net),
        })),
      });
    }

    setPrintReport({
      reportKey: `financial-statement-${focus}`,
      title,
      subtitle,
      kpis,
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
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
            <div>
              <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Accounting & Individual Financial Reports')}</h2>
              <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">{t('Select an individual report tab below to view or print one clean report at a time')}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {accountingTab === 'coa' && hasModuleAccess(user, 'accounting', 'create') && (
                <button onClick={() => setShowAccountModal(true)} className="px-3.5 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5" /> {t('Add GL Account')}
                </button>
              )}
              {(accountingTab === 'coa' || accountingTab === 'journal') && (
                <button
                  type="button"
                  onClick={openAccountingPrintReport}
                  className="px-3.5 py-2 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5 text-[#B47B2B]" /> {t('Print Report')}
                </button>
              )}
              {(['pl', 'bs', 'cf', 'trial_balance', 'payroll_exp'] as const).includes(accountingTab as any) && statements && (
                <button
                  type="button"
                  onClick={() => openFinancialStatementsReport(accountingTab as any)}
                  className="px-3.5 py-2 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" /> {t('Print Preview')}
                </button>
              )}
            </div>
          </div>

          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-2 flex flex-wrap gap-1.5 no-print">
            {[
              { id: 'coa', label: t('Chart of Accounts') },
              { id: 'journal', label: t('General Ledger Journal') },
              { id: 'manual_je', label: t('Manual Journal Entry') },
              { id: 'trial_balance', label: t('Trial Balance') },
              { id: 'pl', label: t('Profit & Loss') },
              { id: 'bs', label: t('Balance Sheet') },
              { id: 'cf', label: t('Cash Flow') },
              { id: 'payroll_exp', label: t('Payroll Expense') },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setAccountingTab(tab.id as any)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  accountingTab === tab.id
                    ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                    : 'bg-[#FAF8F5] dark:bg-[#241C17] text-[#1F1713] dark:text-[#F5EFE6] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {accountingTab === 'manual_je' && (
            <form onSubmit={postManualJournal} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
              <div className="sm:col-span-2 lg:col-span-4">
                <h3 className="text-sm font-semibold mb-1">{t('Post Manual Double-Entry Journal')}</h3>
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
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Amount (ETB)')}</label>
                <input type="number" min="0.01" step="0.01" required placeholder="0.00" value={jeForm.amount} onChange={(e) => setJeForm({ ...jeForm, amount: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
              </div>
              <div>
                <button type="submit" className="w-full px-4 py-2 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg">{t('Post JE')}</button>
              </div>
            </form>
          )}

          {accountingTab === 'coa' && (
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
              <div className="px-4 py-3 border-b border-[#E8E2D9] dark:border-[#332720] text-sm font-semibold">{t('Chart of Accounts')}</div>
              <table className="w-full text-xs">
                <thead className="bg-[#F4EFE8] dark:bg-[#241C17]">
                  <tr>
                    <th className="text-left px-4 py-2.5">{t('Code')}</th>
                    <th className="text-left px-4 py-2.5">{t('Account')}</th>
                    <th className="text-left px-4 py-2.5">{t('Type')}</th>
                    <th className="text-left px-4 py-2.5">{t('Normal Balance')}</th>
                    <th className="text-right px-4 py-2.5">{t('Balance')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                  {accounts.map((a) => {
                    const isExpense = a.account_type === 'Expense';
                    const isRev = a.account_type === 'Revenue';
                    return (
                      <tr key={a.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                        <td className="px-4 py-2 font-mono-num">{a.code}</td>
                        <td className="px-4 py-2 font-medium">{a.name}</td>
                        <td className={`px-4 py-2 font-medium ${isExpense ? 'text-[#B91C1C] dark:text-[#F87171]' : isRev ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#6B5E53] dark:text-[#B5A89B]'}`}>
                          {a.account_type}
                        </td>
                        <td className="px-4 py-2 text-[#6B5E53] dark:text-[#B5A89B]">{a.normal_balance}</td>
                        <td className={`px-4 py-2 text-right font-mono-num font-semibold ${isExpense && Number(a.balance || 0) > 0 ? 'text-[#B91C1C] dark:text-[#F87171]' : ''}`}>
                          {isExpense && Number(a.balance || 0) > 0 ? `-${formatETB(a.balance)}` : formatETB(a.balance)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {accountingTab === 'journal' && (
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 space-y-3">
              <div className="text-sm font-semibold border-b border-[#E8E2D9] dark:border-[#332720] pb-2">{t('General Ledger Journal Audit Trail')} ({journals.length})</div>
              {journals.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#6B5E53] dark:text-[#B5A89B]">{t('No journal entries posted yet.')}</div>
              ) : (
                journals.map((j) => (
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
                ))
              )}
            </div>
          )}

          {accountingTab === 'pl' && statements && renderProfitLossCard(statements, t, openFinancialStatementsReport)}
          {accountingTab === 'bs' && statements && renderBalanceSheetCard(statements, t, openFinancialStatementsReport)}
          {accountingTab === 'cf' && statements && renderCashFlowCard(statements, t, openFinancialStatementsReport)}
          {accountingTab === 'trial_balance' && statements && renderTrialBalanceCard(statements, t, openFinancialStatementsReport)}
          {accountingTab === 'payroll_exp' && statements && renderPayrollExpenseCard(statements, t, openFinancialStatementsReport)}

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
          {/* 4-Tab Switcher for Operating/Permanent, Staff Meal Consumption, Maintenance Log & Insurance Records */}
          <div className="flex flex-wrap items-center gap-2 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-2 no-print">
            {(
              [
                { id: 'operating', label: 'Operating & Permanent Expenses' },
                { id: 'staff_meal', label: 'Staff Meal Consumption' },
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

          {expenseTab === 'staff_meal' ? (
            <StaffMealSection
              user={user}
              branches={branches}
              onOpenPrintReport={setPrintReport}
              onDataChanged={() => load().catch(() => {})}
            />
          ) : expenseTab === 'maintenance' ? (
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
          {/* Separate House Rent Cards per Branch */}
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 border-b border-[#E8E2D9] dark:border-[#332720] bg-[#FAF8F5] dark:bg-[#241C17]">
              <div className="flex items-start gap-2.5">
                <Building2 className="w-4 h-4 text-[#4A2C1D] dark:text-[#E5B966] mt-0.5 shrink-0" />
                <div>
                  <h2 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                    {t('House / Shop Rent by Branch')}
                  </h2>
                  <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                    {t('Set, save, and record monthly house rent separately for each branch')} ·{' '}
                    <span className="font-semibold text-[#4A2C1D] dark:text-[#E5B966]">
                      {configuredBranchRentCount}/{branchRentCards.length} {t('branches set')}
                    </span>{' '}
                    ·{' '}
                    <span className="font-mono-num font-semibold text-[#B91C1C] dark:text-[#F87171]">
                      {formatETB(totalBranchRentMonthly)} / {t('month')}
                    </span>
                  </p>
                </div>
              </div>
            </div>
            <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
              {branchRentCards.map(({ branch, record }) => {
                const draft = rentDrafts[branch.id] || {
                  amount: String(record?.default_amount ?? 0),
                  paymentAccountCode: record?.payment_account_code || '1010',
                };
                const isSaving = savingBranchRentId === branch.id;
                const savedAmt = Number(record?.default_amount || 0);
                return (
                  <div
                    key={branch.id}
                    className="bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5 flex flex-col gap-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#1F1713] dark:text-[#F5EFE6] truncate" title={branch.name}>
                          {branch.name}
                        </div>
                        <div className="font-mono-num text-[10px] text-[#6B5E53] dark:text-[#B5A89B]">
                          {branch.code} · {record?.last_posted_date ? `${t('Last Posted')}: ${record.last_posted_date}` : t('Not recorded yet')}
                        </div>
                      </div>
                      <span className={`font-mono-num text-[11px] font-semibold whitespace-nowrap ${savedAmt > 0 ? 'text-[#B91C1C] dark:text-[#F87171]' : 'text-[#6B5E53] dark:text-[#B5A89B]'}`}>
                        {formatETB(savedAmt)}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">
                          {t('Monthly Rent (ETB)')}
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={draft.amount}
                          onChange={(e) =>
                            setRentDrafts({
                              ...rentDrafts,
                              [branch.id]: { ...draft, amount: e.target.value },
                            })
                          }
                          className="w-full px-2 py-1.5 text-right text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num bg-white dark:bg-[#1B1512] text-[#1F1713] dark:text-[#F5EFE6]"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">
                          {t('Account')}
                        </label>
                        <select
                          value={draft.paymentAccountCode}
                          onChange={(e) =>
                            setRentDrafts({
                              ...rentDrafts,
                              [branch.id]: { ...draft, paymentAccountCode: e.target.value },
                            })
                          }
                          className="w-full px-1.5 py-1.5 text-[11px] border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-white dark:bg-[#1B1512] text-[#1F1713] dark:text-[#F5EFE6]"
                        >
                          {PAYMENT_ACCOUNTS.map((a) => (
                            <option key={a.code} value={a.code}>{a.label.replace(/^\d+\s+/, '')}</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {(hasModuleAccess(user, 'expenses', 'edit') || hasModuleAccess(user, 'expenses', 'create')) && (
                      <div className="flex items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => saveBranchRent(branch, false)}
                          className="flex-1 px-2.5 py-1.5 text-[11px] font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] bg-white dark:bg-[#1B1512] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg inline-flex items-center justify-center gap-1 disabled:opacity-50"
                        >
                          <Save className="w-3 h-3 text-[#B47B2B]" /> {t('Save Rent')}
                        </button>
                        {hasModuleAccess(user, 'expenses', 'create') && (
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => saveBranchRent(branch, true)}
                            className="flex-1 px-2.5 py-1.5 text-[11px] font-medium bg-[#4A2C1D] hover:bg-[#3A2216] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg inline-flex items-center justify-center gap-1 disabled:opacity-50"
                          >
                            <Play className="w-3 h-3" /> {t('Record Now')}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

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
                <div className="inline-flex bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setPermTableFilter('utilities')}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                      permTableFilter === 'utilities'
                        ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                        : 'text-[#6B5E53] dark:text-[#B5A89B]'
                    }`}
                  >
                    {t('Bills & Payroll')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPermTableFilter('all')}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                      permTableFilter === 'all'
                        ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                        : 'text-[#6B5E53] dark:text-[#B5A89B]'
                    }`}
                  >
                    {t('All incl. Rents')}
                  </button>
                </div>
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
                  {visiblePermanentRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-[#6B5E53] dark:text-[#B5A89B]">
                        No permanent expense schedules configured yet.
                      </td>
                    </tr>
                  ) : (
                    visiblePermanentRows.map((pe) => (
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
                {(['All', 'Permanent', 'One-Off', 'Staff Meal', 'Maintenance', 'Insurance'] as const).map((typeOpt) => (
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
                              : ex.expense_type === 'Staff Meal'
                              ? 'bg-[#F5F3FF] dark:bg-[#251A38] text-[#6D28D9] dark:text-[#C4B5FD] border-[#DDD6FE] dark:border-[#5B21B6]'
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
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 no-print">
            <div>
              <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Financial Statements (ETB)')}</h2>
              <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">{t('View each financial report individually with dedicated print & PDF export')}</p>
            </div>
            <button
              type="button"
              onClick={() => openFinancialStatementsReport(statementTab)}
              className="px-3.5 py-2 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" /> {t('Print Current Report')}
            </button>
          </div>

          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-2 flex flex-wrap gap-1.5 no-print">
            {[
              { id: 'pl', label: t('Profit & Loss') },
              { id: 'bs', label: t('Balance Sheet') },
              { id: 'cf', label: t('Cash Flow') },
              { id: 'trial_balance', label: t('Trial Balance') },
              { id: 'payroll_exp', label: t('Payroll Expense') },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatementTab(tab.id as any)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  statementTab === tab.id
                    ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                    : 'bg-[#FAF8F5] dark:bg-[#241C17] text-[#1F1713] dark:text-[#F5EFE6] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {statementTab === 'pl' && renderProfitLossCard(statements, t, openFinancialStatementsReport)}
          {statementTab === 'bs' && renderBalanceSheetCard(statements, t, openFinancialStatementsReport)}
          {statementTab === 'cf' && renderCashFlowCard(statements, t, openFinancialStatementsReport)}
          {statementTab === 'trial_balance' && renderTrialBalanceCard(statements, t, openFinancialStatementsReport)}
          {statementTab === 'payroll_exp' && renderPayrollExpenseCard(statements, t, openFinancialStatementsReport)}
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

function renderProfitLossCard(
  statements: any,
  t: (s: string) => string,
  onPrint: (focus: 'pl' | 'bs' | 'cf' | 'trial_balance' | 'payroll_exp') => void
) {
  const pl = statements.profitAndLoss;
  return (
    <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5 space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E8E2D9] dark:border-[#332720] pb-3">
        <div>
          <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Profit & Loss Statement (Income Statement)')}</h3>
          <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Payroll, COGS, and operating expenses are deducted (−) from revenue')}</p>
        </div>
        <button
          type="button"
          onClick={() => onPrint('pl')}
          className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5 text-[#4A2C1D] dark:text-[#E5B966]"
        >
          <Printer className="w-3.5 h-3.5" /> {t('Print Preview')}
        </button>
      </div>

      {/* Revenue */}
      <div className="space-y-1.5">
        <div className="font-semibold text-[#15803D] dark:text-[#4ADE80] uppercase tracking-wide text-[11px]">{t('Revenue')}</div>
        {(pl.revenue || []).map((r: any) => (
          <div key={r.code} className="flex justify-between px-2 py-1 rounded hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
            <span><span className="font-mono-num text-[#6B5E53] mr-2">{r.code}</span>{r.name}</span>
            <span className="font-mono-num text-[#15803D] dark:text-[#4ADE80]">{formatETB(r.normal_balance === 'Credit' ? r.balance : -r.balance)}</span>
          </div>
        ))}
        <div className="flex justify-between px-2 py-1.5 font-semibold border-t border-[#F1ECE4] dark:border-[#2A201A]">
          <span>{t('Total Revenue')}</span>
          <span className="font-mono-num text-[#15803D] dark:text-[#4ADE80]">{formatETB(pl.totalRevenue)}</span>
        </div>
      </div>

      {/* COGS */}
      <div className="space-y-1.5">
        <div className="font-semibold text-[#B91C1C] dark:text-[#F87171] uppercase tracking-wide text-[11px]">{t('Cost of Goods Sold (Expense)')}</div>
        {(pl.cogsExpenses || []).map((e: any) => (
          <div key={e.code} className="flex justify-between px-2 py-1 rounded hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
            <span><span className="font-mono-num text-[#6B5E53] mr-2">{e.code}</span>{e.name}</span>
            <span className="font-mono-num text-[#B91C1C] dark:text-[#F87171]">−{formatETB(e.balance)}</span>
          </div>
        ))}
        <div className="flex justify-between px-2 py-1.5 font-semibold bg-[#FAF8F5] dark:bg-[#241C17] rounded">
          <span>{t('Gross Profit')}</span>
          <span className={`font-mono-num ${(pl.grossProfit ?? 0) >= 0 ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#B91C1C] dark:text-[#F87171]'}`}>
            {formatETB(pl.grossProfit ?? (pl.totalRevenue - (pl.totalCogs || 0)))}
          </span>
        </div>
      </div>

      {/* Payroll Expense */}
      <div className="space-y-1.5 bg-[#FEF2F2]/60 dark:bg-[#2B1414]/40 border border-[#FECACA] dark:border-[#7F1D1D] rounded-lg p-3">
        <div className="font-semibold text-[#B91C1C] dark:text-[#FCA5A5] uppercase tracking-wide text-[11px]">
          {t('Payroll Expense (Deducted From Profit)')}
        </div>
        {(pl.payrollExpenses || []).map((e: any) => (
          <div key={e.code} className="flex justify-between py-0.5">
            <span><span className="font-mono-num text-[#991B1B] dark:text-[#FCA5A5] mr-2">{e.code}</span>{e.name}</span>
            <span className="font-mono-num font-semibold text-[#B91C1C] dark:text-[#F87171]">−{formatETB(e.balance)}</span>
          </div>
        ))}
        <div className="flex justify-between pt-1.5 font-semibold border-t border-[#FECACA] dark:border-[#7F1D1D] text-[#B91C1C] dark:text-[#F87171]">
          <span>{t('Total Payroll Expense')}</span>
          <span className="font-mono-num">−{formatETB(pl.totalPayrollExpense || 0)}</span>
        </div>
      </div>

      {/* Other Operating Expenses */}
      <div className="space-y-1.5">
        <div className="font-semibold text-[#B91C1C] dark:text-[#F87171] uppercase tracking-wide text-[11px]">{t('Other Operating Expenses')}</div>
        {(pl.operatingExpenses || []).map((e: any) => (
          <div key={e.code} className="flex justify-between px-2 py-1 rounded hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
            <span><span className="font-mono-num text-[#6B5E53] mr-2">{e.code}</span>{e.name}</span>
            <span className="font-mono-num text-[#B91C1C] dark:text-[#F87171]">−{formatETB(e.balance)}</span>
          </div>
        ))}
        <div className="flex justify-between px-2 py-1.5 font-semibold border-t border-[#F1ECE4] dark:border-[#2A201A] text-[#B91C1C] dark:text-[#F87171]">
          <span>{t('Total Expenses')} (COGS + {t('Payroll Expense')} + {t('Operating')})</span>
          <span className="font-mono-num">−{formatETB(pl.totalExpenses)}</span>
        </div>
      </div>

      <div className={`border-t-2 border-[#E8E2D9] dark:border-[#332720] pt-3 flex justify-between text-base font-bold ${pl.netProfit >= 0 ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#B91C1C] dark:text-[#F87171]'}`}>
        <span>{pl.netProfit >= 0 ? t('Net Profit') : t('Net Loss')}</span>
        <span className="font-mono-num">{formatETB(pl.netProfit)}</span>
      </div>
    </div>
  );
}

function renderBalanceSheetCard(
  statements: any,
  t: (s: string) => string,
  onPrint: (focus: 'pl' | 'bs' | 'cf' | 'trial_balance' | 'payroll_exp') => void
) {
  const bs = statements.balanceSheet;
  const pl = statements.profitAndLoss;
  return (
    <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5 space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E8E2D9] dark:border-[#332720] pb-3">
        <h3 className="text-sm font-semibold">{t('Balance Sheet Statement')}</h3>
        <button type="button" onClick={() => onPrint('bs')} className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5 text-[#4A2C1D] dark:text-[#E5B966]">
          <Printer className="w-3.5 h-3.5" /> {t('Print Preview')}
        </button>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-1.5">
          <div className="font-semibold text-[#4A2C1D] dark:text-[#E5B966] uppercase tracking-wide text-[11px]">{t('Assets')}</div>
          {(bs.assets || []).map((a: any) => (
            <div key={a.code} className="flex justify-between py-1 border-b border-[#F1ECE4]/60 dark:border-[#2A201A]/60">
              <span><span className="font-mono-num text-[#6B5E53] mr-2">{a.code}</span>{a.name}</span>
              <span className="font-mono-num">{formatETB(a.balance)}</span>
            </div>
          ))}
          <div className="flex justify-between pt-2 font-bold text-sm">
            <span>{t('Total Assets')}</span>
            <span className="font-mono-num">{formatETB(bs.totalAssets)}</span>
          </div>
        </div>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <div className="font-semibold text-[#4A2C1D] dark:text-[#E5B966] uppercase tracking-wide text-[11px]">{t('Liabilities')}</div>
            {(bs.liabilities || []).map((l: any) => (
              <div key={l.code} className="flex justify-between py-1 border-b border-[#F1ECE4]/60 dark:border-[#2A201A]/60">
                <span><span className="font-mono-num text-[#6B5E53] mr-2">{l.code}</span>{l.name}</span>
                <span className="font-mono-num">{formatETB(l.balance)}</span>
              </div>
            ))}
            <div className="flex justify-between pt-1.5 font-semibold">
              <span>{t('Total Liabilities')}</span>
              <span className="font-mono-num">{formatETB(bs.totalLiabilities)}</span>
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="font-semibold text-[#4A2C1D] dark:text-[#E5B966] uppercase tracking-wide text-[11px]">{t('Equity & Retained Earnings')}</div>
            {(bs.equity || []).map((eq: any) => (
              <div key={eq.code} className="flex justify-between py-1 border-b border-[#F1ECE4]/60 dark:border-[#2A201A]/60">
                <span><span className="font-mono-num text-[#6B5E53] mr-2">{eq.code}</span>{eq.name}</span>
                <span className="font-mono-num">{formatETB(eq.balance)}</span>
              </div>
            ))}
            <div className="flex justify-between py-1 border-b border-[#F1ECE4]/60 dark:border-[#2A201A]/60">
              <span>{t('Current Period Net Profit / (Loss)')}</span>
              <span className={`font-mono-num ${pl.netProfit >= 0 ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#B91C1C] dark:text-[#F87171]'}`}>{formatETB(bs.retainedNetProfit ?? pl.netProfit)}</span>
            </div>
            <div className="flex justify-between pt-2 font-bold text-sm">
              <span>{t('Total Liabilities + Equity')}</span>
              <span className="font-mono-num">{formatETB(bs.totalLiabilitiesAndEquity ?? (bs.totalLiabilities + bs.totalEquity))}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function renderCashFlowCard(
  statements: any,
  t: (s: string) => string,
  onPrint: (focus: 'pl' | 'bs' | 'cf' | 'trial_balance' | 'payroll_exp') => void
) {
  const cf = statements.cashFlow;
  return (
    <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5 space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E8E2D9] dark:border-[#332720] pb-3">
        <h3 className="text-sm font-semibold">{t('Cash Flow Statement')}</h3>
        <button type="button" onClick={() => onPrint('cf')} className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5 text-[#4A2C1D] dark:text-[#E5B966]">
          <Printer className="w-3.5 h-3.5" /> {t('Print Preview')}
        </button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-[#F0FDF4] dark:bg-[#12261B] border border-[#BBF7D0] dark:border-[#166534] rounded-xl p-3">
          <div className="text-[10px] uppercase text-[#166534] dark:text-[#86EFAC]">{t('Operating Inflows (Revenue)')}</div>
          <div className="font-mono-num text-base font-bold text-[#15803D] dark:text-[#4ADE80] mt-1">{formatETB(cf.operatingInflows)}</div>
        </div>
        <div className="bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] rounded-xl p-3">
          <div className="text-[10px] uppercase text-[#991B1B] dark:text-[#FCA5A5]">{t('Operating Outflows (Expenses & Payroll)')}</div>
          <div className="font-mono-num text-base font-bold text-[#B91C1C] dark:text-[#F87171] mt-1">−{formatETB(cf.operatingOutflows)}</div>
        </div>
        <div className="bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3">
          <div className="text-[10px] uppercase text-[#6B5E53] dark:text-[#B5A89B]">{t('Net Operating Cash Flow')}</div>
          <div className={`font-mono-num text-base font-bold mt-1 ${cf.netOperatingCashFlow >= 0 ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#B91C1C] dark:text-[#F87171]'}`}>{formatETB(cf.netOperatingCashFlow)}</div>
        </div>
      </div>
      <div className="space-y-1.5">
        <div className="font-semibold text-[#4A2C1D] dark:text-[#E5B966] uppercase tracking-wide text-[11px]">{t('Liquid Cash & Bank Balances')}</div>
        {(cf.cashAccounts || []).map((a: any) => (
          <div key={a.code} className="flex justify-between py-1 border-b border-[#F1ECE4] dark:border-[#2A201A]">
            <span><span className="font-mono-num text-[#6B5E53] mr-2">{a.code}</span>{a.name}</span>
            <span className="font-mono-num font-medium">{formatETB(a.balance)}</span>
          </div>
        ))}
        <div className="flex justify-between pt-2 font-bold text-sm">
          <span>{t('Total Cash & Bank')}</span>
          <span className="font-mono-num text-[#4A2C1D] dark:text-[#E5B966]">{formatETB(cf.cashAndBankTotal)}</span>
        </div>
      </div>
    </div>
  );
}

function renderTrialBalanceCard(
  statements: any,
  t: (s: string) => string,
  onPrint: (focus: 'pl' | 'bs' | 'cf' | 'trial_balance' | 'payroll_exp') => void
) {
  const tb = statements.trialBalance || { rows: [], totalDebit: 0, totalCredit: 0, balanced: true };
  return (
    <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#E8E2D9] dark:border-[#332720]">
        <div>
          <h3 className="text-sm font-semibold">{t('Trial Balance Report')}</h3>
          <p className={`text-[11px] font-medium ${tb.balanced ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#B91C1C] dark:text-[#F87171]'}`}>
            {tb.balanced ? t('Balanced — Total Debits Equal Total Credits') : t('Review Debit / Credit Difference')}
          </p>
        </div>
        <button type="button" onClick={() => onPrint('trial_balance')} className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5 text-[#4A2C1D] dark:text-[#E5B966]">
          <Printer className="w-3.5 h-3.5" /> {t('Print Preview')}
        </button>
      </div>
      <table className="w-full text-xs">
        <thead className="bg-[#F4EFE8] dark:bg-[#241C17]">
          <tr>
            <th className="text-left px-4 py-2.5">{t('Code')}</th>
            <th className="text-left px-4 py-2.5">{t('Account')}</th>
            <th className="text-left px-4 py-2.5">{t('Type')}</th>
            <th className="text-right px-4 py-2.5">{t('Debit (DR)')}</th>
            <th className="text-right px-4 py-2.5">{t('Credit (CR)')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
          {(tb.rows || []).map((r: any) => (
            <tr key={r.code} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
              <td className="px-4 py-2 font-mono-num">{r.code}</td>
              <td className="px-4 py-2 font-medium">{r.name}</td>
              <td className={`px-4 py-2 ${r.account_type === 'Expense' ? 'text-[#B91C1C] dark:text-[#F87171]' : r.account_type === 'Revenue' ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#6B5E53] dark:text-[#B5A89B]'}`}>{r.account_type}</td>
              <td className="px-4 py-2 text-right font-mono-num">{r.debit > 0 ? formatETB(r.debit) : '—'}</td>
              <td className="px-4 py-2 text-right font-mono-num">{r.credit > 0 ? formatETB(r.credit) : '—'}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className="bg-[#FAF8F5] dark:bg-[#241C17] border-t-2 border-[#E8E2D9] dark:border-[#332720] font-bold">
          <tr>
            <td colSpan={3} className="px-4 py-2.5">{t('Total')}</td>
            <td className="px-4 py-2.5 text-right font-mono-num">{formatETB(tb.totalDebit)}</td>
            <td className="px-4 py-2.5 text-right font-mono-num">{formatETB(tb.totalCredit)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function renderPayrollExpenseCard(
  statements: any,
  t: (s: string) => string,
  onPrint: (focus: 'pl' | 'bs' | 'cf' | 'trial_balance' | 'payroll_exp') => void
) {
  const pe = statements.payrollExpenseSummary || { glPayrollExpense: 0, runs: [] };
  return (
    <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5 space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E8E2D9] dark:border-[#332720] pb-3">
        <div>
          <h3 className="text-sm font-semibold text-[#B91C1C] dark:text-[#F87171]">{t('Payroll Expense Report (Company Cost)')}</h3>
          <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
            {t('Monthly staff salaries and 11% employer pension are strictly recorded as an Expense — deducted from profit, never added as income.')}
          </p>
        </div>
        <button type="button" onClick={() => onPrint('payroll_exp')} className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5 text-[#4A2C1D] dark:text-[#E5B966]">
          <Printer className="w-3.5 h-3.5" /> {t('Print Preview')}
        </button>
      </div>
      <div className="bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] rounded-xl p-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[10px] uppercase tracking-wide text-[#991B1B] dark:text-[#FCA5A5]">{t('Posted GL Payroll Expense (Account 6000)')}</div>
          <div className="text-xs text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">{t('Includes gross salaries + 11% employer pension for approved payroll runs')}</div>
        </div>
        <div className="font-mono-num text-lg font-bold text-[#B91C1C] dark:text-[#F87171]">−{formatETB(pe.glPayrollExpense || 0)}</div>
      </div>
      <div className="overflow-x-auto border border-[#E8E2D9] dark:border-[#332720] rounded-xl">
        <table className="w-full text-xs">
          <thead className="bg-[#F4EFE8] dark:bg-[#241C17]">
            <tr>
              <th className="text-left px-3 py-2.5">{t('Payroll #')}</th>
              <th className="text-left px-3 py-2.5">{t('Period')}</th>
              <th className="text-left px-3 py-2.5">{t('Status')}</th>
              <th className="text-right px-3 py-2.5">{t('Gross Salary')}</th>
              <th className="text-right px-3 py-2.5">{t('Employer (11%)')}</th>
              <th className="text-right px-3 py-2.5">{t('Total Expense (−)')}</th>
              <th className="text-right px-3 py-2.5">{t('Net Paid')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
            {(pe.runs || []).length === 0 ? (
              <tr><td colSpan={7} className="px-4 py-6 text-center text-[#6B5E53] dark:text-[#B5A89B]">{t('No payroll runs recorded yet.')}</td></tr>
            ) : (
              (pe.runs || []).map((r: any) => {
                const cost = Number(r.total_company_cost || 0) > 0
                  ? Number(r.total_company_cost)
                  : Number(r.total_gross || 0) + Number(r.total_employer_pension || 0);
                return (
                  <tr key={r.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                    <td className="px-3 py-2 font-mono-num font-semibold">{r.payroll_no}</td>
                    <td className="px-3 py-2 font-mono-num">{r.period_month}</td>
                    <td className="px-3 py-2">{r.status}</td>
                    <td className="px-3 py-2 text-right font-mono-num">{formatETB(r.total_gross)}</td>
                    <td className="px-3 py-2 text-right font-mono-num">{formatETB(r.total_employer_pension || 0)}</td>
                    <td className="px-3 py-2 text-right font-mono-num font-semibold text-[#B91C1C] dark:text-[#F87171]">−{formatETB(cost)}</td>
                    <td className="px-3 py-2 text-right font-mono-num text-[#15803D] dark:text-[#4ADE80]">{formatETB(r.total_net)}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

