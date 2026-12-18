import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Car,
  Check,
  CheckCircle2,
  Clock,
  Cpu,
  CreditCard,
  Download,
  Edit3,
  Flame,
  HeartPulse,
  Paintbrush,
  Plus,
  Printer,
  Search,
  ShieldCheck,
  Trash2,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { apiFetch } from '../api.ts';
import { usePreferences } from '../i18n.tsx';
import { exportRowsToCSV, formatETB, hasModuleAccess, type AuthUser } from '../types.ts';
import type { PrintableReportConfig } from '../utils/reportPdf.ts';

export const MAINTENANCE_CATEGORIES = [
  'Car / Vehicle Maintenance',
  'Generator Maintenance',
  'Baking & Kitchen Machinery',
  'IT & POS Systems',
  'Building & House Restoration',
] as const;

export const MAINTENANCE_TYPES = [
  'Repair',
  'Preventive Service',
  'Upgrade',
  'Part Replacement',
  'Restoration',
] as const;

export const MAINTENANCE_ASSET_PRESETS: Array<{ label: string; category: string; assetName: string; maintenanceType: string }> = [
  { label: 'Delivery Car / Van', category: 'Car / Vehicle Maintenance', assetName: 'Delivery Van', maintenanceType: 'Preventive Service' },
  { label: 'Standby Generator', category: 'Generator Maintenance', assetName: 'Standby Diesel Generator', maintenanceType: 'Preventive Service' },
  { label: 'Deck Oven', category: 'Baking & Kitchen Machinery', assetName: '3-Deck Commercial Bakery Oven', maintenanceType: 'Repair' },
  { label: 'Spiral Dough Mixer', category: 'Baking & Kitchen Machinery', assetName: 'Spiral Dough Mixer', maintenanceType: 'Repair' },
  { label: 'Display Fridge', category: 'Baking & Kitchen Machinery', assetName: 'Glass Pastry Display Fridge', maintenanceType: 'Repair' },
  { label: 'Deep Freezer', category: 'Baking & Kitchen Machinery', assetName: 'Commercial Deep Freezer', maintenanceType: 'Repair' },
  { label: 'CCTV & Networking', category: 'IT & POS Systems', assetName: 'CCTV Cameras, NVR & Cat6 Network', maintenanceType: 'Upgrade' },
  { label: 'Computer / POS Upgrade', category: 'IT & POS Systems', assetName: 'POS Computer & Receipt System', maintenanceType: 'Upgrade' },
  { label: 'Wi-Fi Routers', category: 'IT & POS Systems', assetName: 'Branch Wi-Fi Routers & Access Points', maintenanceType: 'Upgrade' },
  { label: 'Building Paint & Restoration', category: 'Building & House Restoration', assetName: 'Bakery Building Paint & Restoration', maintenanceType: 'Restoration' },
];

export const INSURANCE_TYPES = [
  'Health Insurance',
  'Company Liability Insurance',
  'Fire & Property Insurance',
  'Vehicle / Motor Insurance',
  'Equipment & Machinery Insurance',
  'Other Insurance',
] as const;

export const PAYMENT_FREQUENCIES = ['Annual', 'Semi-Annual', 'Quarterly', 'Monthly'] as const;

const PAYMENT_ACCOUNTS = [
  { code: '1000', label: '1000 Cash Register' },
  { code: '1010', label: '1010 CBE Bank' },
  { code: '1030', label: '1030 Telebirr' },
];

function getMaintenanceCategoryBadge(category: string) {
  switch (category) {
    case 'Car / Vehicle Maintenance':
      return { icon: Car, cls: 'bg-[#EFF6FF] dark:bg-[#132238] text-[#1D4ED8] dark:text-[#93C5FD] border-[#BFDBFE] dark:border-[#1E3A8A]' };
    case 'Generator Maintenance':
      return { icon: Zap, cls: 'bg-[#FEF3C7] dark:bg-[#3A280A] text-[#92400E] dark:text-[#FCD34D] border-[#FDE68A] dark:border-[#92400E]' };
    case 'Baking & Kitchen Machinery':
      return { icon: Wrench, cls: 'bg-[#FFF7ED] dark:bg-[#341D0E] text-[#C2410C] dark:text-[#FDBA74] border-[#FED7AA] dark:border-[#9A3412]' };
    case 'IT & POS Systems':
      return { icon: Cpu, cls: 'bg-[#F3E8FF] dark:bg-[#261439] text-[#7E22CE] dark:text-[#D8B4FE] border-[#E9D5FF] dark:border-[#6B21A8]' };
    case 'Building & House Restoration':
      return { icon: Paintbrush, cls: 'bg-[#ECFDF5] dark:bg-[#112A22] text-[#047857] dark:text-[#6EE7B7] border-[#A7F3D0] dark:border-[#065F46]' };
    default:
      return { icon: Wrench, cls: 'bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-[#E8E2D9] dark:border-[#332720]' };
  }
}

function getInsuranceTypeBadge(type: string) {
  switch (type) {
    case 'Health Insurance':
      return { icon: HeartPulse, cls: 'bg-[#FEF2F2] dark:bg-[#2E1316] text-[#BE123C] dark:text-[#FDA4AF] border-[#FECDD3] dark:border-[#881337]' };
    case 'Fire & Property Insurance':
      return { icon: Flame, cls: 'bg-[#FFF7ED] dark:bg-[#341D0E] text-[#C2410C] dark:text-[#FDBA74] border-[#FED7AA] dark:border-[#9A3412]' };
    case 'Company Liability Insurance':
      return { icon: Building2, cls: 'bg-[#EFF6FF] dark:bg-[#132238] text-[#1D4ED8] dark:text-[#93C5FD] border-[#BFDBFE] dark:border-[#1E3A8A]' };
    case 'Vehicle / Motor Insurance':
      return { icon: Car, cls: 'bg-[#FEF3C7] dark:bg-[#3A280A] text-[#92400E] dark:text-[#FCD34D] border-[#FDE68A] dark:border-[#92400E]' };
    case 'Equipment & Machinery Insurance':
      return { icon: Wrench, cls: 'bg-[#F3E8FF] dark:bg-[#261439] text-[#7E22CE] dark:text-[#D8B4FE] border-[#E9D5FF] dark:border-[#6B21A8]' };
    default:
      return { icon: ShieldCheck, cls: 'bg-[#ECFDF5] dark:bg-[#112A22] text-[#047857] dark:text-[#6EE7B7] border-[#A7F3D0] dark:border-[#065F46]' };
  }
}

function annualizePremium(amount: number, frequency: string): number {
  if (frequency === 'Monthly') return amount * 12;
  if (frequency === 'Quarterly') return amount * 4;
  if (frequency === 'Semi-Annual') return amount * 2;
  return amount;
}

function getDaysUntilDate(dateStr: string): number | null {
  if (!dateStr) return null;
  const target = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

interface MaintenanceAndInsuranceSectionProps {
  section: 'maintenance' | 'insurance';
  user: AuthUser;
  branches: any[];
  onOpenPrintReport: (config: PrintableReportConfig) => void;
  onDataChanged?: () => void;
}

export function MaintenanceAndInsuranceSection({
  section,
  user,
  branches,
  onOpenPrintReport,
  onDataChanged,
}: MaintenanceAndInsuranceSectionProps) {
  const { t } = usePreferences();
  const todayStr = new Date().toISOString().slice(0, 10);
  const nextYearStr = new Date(Date.now() + 364 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const [maintLogs, setMaintLogs] = useState<any[]>([]);
  const [policies, setPolicies] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');

  // Maintenance filters & modal state
  const [maintCategoryFilter, setMaintCategoryFilter] = useState('all');
  const [maintBranchFilter, setMaintBranchFilter] = useState('all');
  const [maintStatusFilter, setMaintStatusFilter] = useState('all');
  const [maintSearch, setMaintSearch] = useState('');
  const [showMaintModal, setShowMaintModal] = useState(false);
  const [editingMaint, setEditingMaint] = useState<any>(null);
  const [confirmDeleteMaintId, setConfirmDeleteMaintId] = useState<number | null>(null);
  const [maintForm, setMaintForm] = useState({
    branchId: '1',
    category: 'Baking & Kitchen Machinery',
    assetName: '',
    maintenanceType: 'Repair',
    vendorName: '',
    technicianPhone: '',
    serviceDate: todayStr,
    nextServiceDate: '',
    warrantyUntil: '',
    description: '',
    amount: '',
    paymentAccountCode: '1000',
    notes: '',
  });

  // Insurance filters & modal state
  const [insTypeFilter, setInsTypeFilter] = useState('all');
  const [insBranchFilter, setInsBranchFilter] = useState('all');
  const [insStatusFilter, setInsStatusFilter] = useState('all');
  const [insSearch, setInsSearch] = useState('');
  const [showPolicyModal, setShowPolicyModal] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState<any>(null);
  const [confirmDeletePolicyId, setConfirmDeletePolicyId] = useState<number | null>(null);
  const [policyForm, setPolicyForm] = useState({
    policyNo: '',
    branchId: '1',
    insuranceType: 'Health Insurance',
    providerName: '',
    title: '',
    insuredTarget: '',
    coverageAmount: '',
    premiumAmount: '',
    paymentFrequency: 'Annual',
    paymentAccountCode: '1010',
    startDate: todayStr,
    expiryDate: nextYearStr,
    status: 'Active',
    notes: '',
  });

  // Record Insurance Payment modal
  const [payingPolicy, setPayingPolicy] = useState<any>(null);
  const [payForm, setPayForm] = useState({
    amount: '',
    paymentDate: todayStr,
    paymentAccountCode: '1010',
    description: '',
  });

  const canCreate = hasModuleAccess(user, 'expenses', 'create');
  const canEdit = hasModuleAccess(user, 'expenses', 'edit');
  const canApprove = hasModuleAccess(user, 'expenses', 'approve');
  const canDelete = hasModuleAccess(user, 'expenses', 'delete');

  const loadSectionData = async () => {
    setLoading(true);
    try {
      if (section === 'maintenance') {
        setMaintLogs(await apiFetch<any[]>('/api/maintenance-logs'));
      } else {
        setPolicies(await apiFetch<any[]>('/api/insurance-policies'));
      }
    } catch (e: any) {
      setError(e.message || 'Failed to load records.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setError('');
    setOkMsg('');
    loadSectionData();
  }, [section]);

  // ---------------- MAINTENANCE LOGIC ----------------
  const filteredMaintLogs = useMemo(() => {
    const q = maintSearch.trim().toLowerCase();
    return maintLogs.filter((m) => {
      if (maintCategoryFilter !== 'all' && m.category !== maintCategoryFilter) return false;
      if (maintBranchFilter !== 'all' && String(m.branch_id) !== String(maintBranchFilter)) return false;
      if (maintStatusFilter !== 'all' && m.status !== maintStatusFilter) return false;
      if (q) {
        const hay = `${m.maintenance_no} ${m.category} ${m.asset_name} ${m.description} ${m.vendor_name || ''} ${m.notes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [maintLogs, maintCategoryFilter, maintBranchFilter, maintStatusFilter, maintSearch]);

  const maintStats = useMemo(() => {
    const totalSpend = filteredMaintLogs.reduce((s, m) => s + Number(m.amount || 0), 0);
    const pendingRows = filteredMaintLogs.filter((m) => m.status === 'Pending');
    const pendingSpend = pendingRows.reduce((s, m) => s + Number(m.amount || 0), 0);
    const equipmentFleetSpend = filteredMaintLogs
      .filter((m) =>
        ['Car / Vehicle Maintenance', 'Generator Maintenance', 'Baking & Kitchen Machinery'].includes(m.category)
      )
      .reduce((s, m) => s + Number(m.amount || 0), 0);
    const itBuildingSpend = filteredMaintLogs
      .filter((m) => ['IT & POS Systems', 'Building & House Restoration'].includes(m.category))
      .reduce((s, m) => s + Number(m.amount || 0), 0);
    return {
      totalSpend,
      totalCount: filteredMaintLogs.length,
      pendingSpend,
      pendingCount: pendingRows.length,
      equipmentFleetSpend,
      itBuildingSpend,
    };
  }, [filteredMaintLogs]);

  const openNewMaintModal = (preset?: (typeof MAINTENANCE_ASSET_PRESETS)[number]) => {
    setEditingMaint(null);
    setMaintForm({
      branchId: branches[0]?.id ? String(branches[0].id) : '1',
      category: preset?.category || (maintCategoryFilter !== 'all' ? maintCategoryFilter : 'Baking & Kitchen Machinery'),
      assetName: preset?.assetName || '',
      maintenanceType: preset?.maintenanceType || 'Repair',
      vendorName: '',
      technicianPhone: '',
      serviceDate: todayStr,
      nextServiceDate: '',
      warrantyUntil: '',
      description: '',
      amount: '',
      paymentAccountCode: '1000',
      notes: '',
    });
    setShowMaintModal(true);
  };

  const openEditMaintModal = (m: any) => {
    setEditingMaint(m);
    setMaintForm({
      branchId: String(m.branch_id),
      category: m.category,
      assetName: m.asset_name,
      maintenanceType: m.maintenance_type || 'Repair',
      vendorName: m.vendor_name || '',
      technicianPhone: m.technician_phone || '',
      serviceDate: m.service_date || todayStr,
      nextServiceDate: m.next_service_date || '',
      warrantyUntil: m.warranty_until || '',
      description: m.description || '',
      amount: String(m.amount ?? ''),
      paymentAccountCode: m.payment_account_code || '1000',
      notes: m.notes || '',
    });
    setShowMaintModal(true);
  };

  const saveMaintLog = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setOkMsg('');
    try {
      const payload = {
        ...maintForm,
        branchId: Number(maintForm.branchId),
        amount: Number(maintForm.amount),
      };
      if (editingMaint) {
        await apiFetch(`/api/maintenance-logs/${editingMaint.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setOkMsg(`Updated maintenance log ${editingMaint.maintenance_no}.`);
      } else {
        const created = await apiFetch<any>('/api/maintenance-logs', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setOkMsg(`Logged maintenance ${created.maintenance_no} (${formatETB(created.amount)}) for GL 6220 approval.`);
      }
      setShowMaintModal(false);
      await loadSectionData();
      onDataChanged?.();
    } catch (err: any) {
      setError(err.message || 'Failed to save maintenance record.');
    }
  };

  const approveMaintLog = async (m: any) => {
    setError('');
    setOkMsg('');
    try {
      await apiFetch(`/api/maintenance-logs/${m.id}/approve`, { method: 'POST' });
      setOkMsg(`Approved ${m.maintenance_no} and posted ${formatETB(m.amount)} to GL Account 6220.`);
      await loadSectionData();
      onDataChanged?.();
    } catch (err: any) {
      setError(err.message || 'Failed to approve maintenance log.');
    }
  };

  const deleteMaintLog = async (id: number) => {
    setError('');
    setOkMsg('');
    try {
      await apiFetch(`/api/maintenance-logs/${id}`, { method: 'DELETE' });
      setConfirmDeleteMaintId(null);
      setOkMsg('Maintenance log removed.');
      await loadSectionData();
      onDataChanged?.();
    } catch (err: any) {
      setError(err.message || 'Failed to delete maintenance log.');
    }
  };

  const exportMaintCsv = () => {
    exportRowsToCSV(
      `fikir-maintenance-expenses-${todayStr}.csv`,
      filteredMaintLogs.map((m) => ({
        MaintenanceNo: m.maintenance_no,
        ServiceDate: m.service_date,
        Branch: m.branch_name,
        Category: m.category,
        AssetOrEquipment: m.asset_name,
        Type: m.maintenance_type,
        Description: m.description,
        VendorOrTechnician: m.vendor_name || '',
        TechnicianPhone: m.technician_phone || '',
        NextServiceDate: m.next_service_date || '',
        WarrantyUntil: m.warranty_until || '',
        PaymentAccount: m.payment_account_code,
        AmountETB: Number(m.amount || 0).toFixed(2),
        Status: m.status,
      }))
    );
  };

  const printMaintReport = () => {
    onOpenPrintReport({
      reportKey: 'maintenance-expense-log',
      title: 'Maintenance & Restoration Expense Log',
      subtitle: 'Vehicles, Generators, Baking & Kitchen Machinery, IT/POS Systems & Building Restoration',
      defaultOrientation: 'landscape',
      meta: [
        { label: 'Category Scope', value: maintCategoryFilter === 'all' ? 'All Categories' : maintCategoryFilter },
        { label: 'Records Shown', value: String(filteredMaintLogs.length) },
        { label: 'GL Account', value: '6220 Maintenance Expense' },
      ],
      kpis: [
        { label: 'Total Maintenance Spend', value: formatETB(maintStats.totalSpend), tone: 'negative' },
        { label: 'Pending Approval', value: formatETB(maintStats.pendingSpend), tone: 'accent' },
        { label: 'Fleet, Generator & Kitchen', value: formatETB(maintStats.equipmentFleetSpend) },
        { label: 'IT, POS & Restoration', value: formatETB(maintStats.itBuildingSpend) },
      ],
      sections: [
        {
          title: 'Maintenance Expense Register',
          columns: [
            { key: 'no', label: 'Ref #' },
            { key: 'date', label: 'Service Date' },
            { key: 'branch', label: 'Branch' },
            { key: 'category', label: 'Category' },
            { key: 'asset', label: 'Equipment / Asset' },
            { key: 'desc', label: 'Work Description & Vendor' },
            { key: 'status', label: 'Status' },
            { key: 'amount', label: 'Amount (ETB)', align: 'right' },
          ],
          rows: filteredMaintLogs.map((m) => ({
            no: m.maintenance_no,
            date: m.service_date,
            branch: m.branch_name,
            category: m.category,
            asset: `${m.asset_name} (${m.maintenance_type})`,
            desc: `${m.description}${m.vendor_name ? ` — ${m.vendor_name}` : ''}`,
            status: m.status,
            amount: formatETB(m.amount),
          })),
          totalsRow: {
            no: 'TOTAL',
            date: '',
            branch: '',
            category: '',
            asset: `${filteredMaintLogs.length} records`,
            desc: '',
            status: '',
            amount: formatETB(maintStats.totalSpend),
          },
        },
      ],
    });
  };

  // ---------------- INSURANCE LOGIC ----------------
  const filteredPolicies = useMemo(() => {
    const q = insSearch.trim().toLowerCase();
    return policies.filter((p) => {
      if (insTypeFilter !== 'all' && p.insurance_type !== insTypeFilter) return false;
      if (insBranchFilter !== 'all' && String(p.branch_id) !== String(insBranchFilter)) return false;
      if (insStatusFilter !== 'all' && p.status !== insStatusFilter) return false;
      if (q) {
        const hay = `${p.policy_no} ${p.insurance_type} ${p.provider_name} ${p.title} ${p.insured_target} ${p.notes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [policies, insTypeFilter, insBranchFilter, insStatusFilter, insSearch]);

  const policyStats = useMemo(() => {
    const activeCount = filteredPolicies.filter((p) => p.status !== 'Cancelled' && p.status !== 'Expired').length;
    const annualizedPremium = filteredPolicies
      .filter((p) => p.status !== 'Cancelled')
      .reduce((s, p) => s + annualizePremium(Number(p.premium_amount || 0), p.payment_frequency), 0);
    const expiringOrExpired = filteredPolicies.filter((p) => {
      if (p.status === 'Expired' || p.status === 'Expiring Soon') return true;
      const days = getDaysUntilDate(p.expiry_date);
      return days !== null && days <= 30;
    }).length;
    const totalCoverage = filteredPolicies
      .filter((p) => p.status !== 'Cancelled')
      .reduce((s, p) => s + Number(p.coverage_amount || 0), 0);
    return { activeCount, annualizedPremium, expiringOrExpired, totalCoverage };
  }, [filteredPolicies]);

  const openNewPolicyModal = () => {
    setEditingPolicy(null);
    setPolicyForm({
      policyNo: '',
      branchId: branches[0]?.id ? String(branches[0].id) : '1',
      insuranceType: insTypeFilter !== 'all' ? insTypeFilter : 'Health Insurance',
      providerName: '',
      title: '',
      insuredTarget: '',
      coverageAmount: '',
      premiumAmount: '',
      paymentFrequency: 'Annual',
      paymentAccountCode: '1010',
      startDate: todayStr,
      expiryDate: nextYearStr,
      status: 'Active',
      notes: '',
    });
    setShowPolicyModal(true);
  };

  const openEditPolicyModal = (p: any) => {
    setEditingPolicy(p);
    setPolicyForm({
      policyNo: p.policy_no || '',
      branchId: String(p.branch_id),
      insuranceType: p.insurance_type,
      providerName: p.provider_name || '',
      title: p.title || '',
      insuredTarget: p.insured_target || '',
      coverageAmount: String(p.coverage_amount ?? ''),
      premiumAmount: String(p.premium_amount ?? ''),
      paymentFrequency: p.payment_frequency || 'Annual',
      paymentAccountCode: p.payment_account_code || '1010',
      startDate: p.start_date || todayStr,
      expiryDate: p.expiry_date || nextYearStr,
      status: p.status || 'Active',
      notes: p.notes || '',
    });
    setShowPolicyModal(true);
  };

  const savePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setOkMsg('');
    try {
      const payload = {
        ...policyForm,
        branchId: Number(policyForm.branchId),
        coverageAmount: Number(policyForm.coverageAmount || 0),
        premiumAmount: Number(policyForm.premiumAmount),
      };
      if (editingPolicy) {
        await apiFetch(`/api/insurance-policies/${editingPolicy.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setOkMsg(`Updated insurance policy ${policyForm.policyNo || editingPolicy.policy_no}.`);
      } else {
        const created = await apiFetch<any>('/api/insurance-policies', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setOkMsg(`Added insurance policy ${created.policy_no} (${created.insurance_type}).`);
      }
      setShowPolicyModal(false);
      await loadSectionData();
      onDataChanged?.();
    } catch (err: any) {
      setError(err.message || 'Failed to save insurance policy.');
    }
  };

  const openPayModal = (p: any) => {
    setPayingPolicy(p);
    setPayForm({
      amount: String(p.premium_amount ?? ''),
      paymentDate: todayStr,
      paymentAccountCode: p.payment_account_code || '1010',
      description: `${p.title} (${p.policy_no} · ${p.provider_name})`,
    });
  };

  const submitPolicyPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingPolicy) return;
    setError('');
    setOkMsg('');
    try {
      const exp = await apiFetch<any>(`/api/insurance-policies/${payingPolicy.id}/record-payment`, {
        method: 'POST',
        body: JSON.stringify({
          amount: Number(payForm.amount),
          paymentDate: payForm.paymentDate,
          paymentAccountCode: payForm.paymentAccountCode,
          description: payForm.description,
        }),
      });
      setPayingPolicy(null);
      setOkMsg(`Recorded insurance payment ${exp.expense_no} (${formatETB(exp.amount)}) into Expense Ledger for GL 6320 approval.`);
      await loadSectionData();
      onDataChanged?.();
    } catch (err: any) {
      setError(err.message || 'Failed to record insurance premium payment.');
    }
  };

  const deletePolicy = async (id: number) => {
    setError('');
    setOkMsg('');
    try {
      await apiFetch(`/api/insurance-policies/${id}`, { method: 'DELETE' });
      setConfirmDeletePolicyId(null);
      setOkMsg('Insurance policy deleted.');
      await loadSectionData();
    } catch (err: any) {
      setError(err.message || 'Failed to delete insurance policy.');
    }
  };

  const exportInsuranceCsv = () => {
    exportRowsToCSV(
      `fikir-insurance-records-${todayStr}.csv`,
      filteredPolicies.map((p) => ({
        PolicyNo: p.policy_no,
        InsuranceType: p.insurance_type,
        InsurerProvider: p.provider_name,
        PolicyTitle: p.title,
        InsuredScope: p.insured_target,
        Branch: p.branch_name,
        CoverageETB: Number(p.coverage_amount || 0).toFixed(2),
        PremiumETB: Number(p.premium_amount || 0).toFixed(2),
        Cycle: p.payment_frequency,
        StartDate: p.start_date,
        ExpiryDate: p.expiry_date,
        LastPaidDate: p.last_paid_date || '',
        Status: p.status,
      }))
    );
  };

  const printInsuranceReport = () => {
    onOpenPrintReport({
      reportKey: 'insurance-expense-records',
      title: 'Insurance Policies & Expense Records',
      subtitle: 'Health, Company Liability, Fire & Property, Motor Fleet & Machinery Insurance Register',
      defaultOrientation: 'landscape',
      meta: [
        { label: 'Type Scope', value: insTypeFilter === 'all' ? 'All Insurance Types' : insTypeFilter },
        { label: 'Policies Shown', value: String(filteredPolicies.length) },
        { label: 'GL Account', value: '6320 Insurance Expense' },
      ],
      kpis: [
        { label: 'Active Policies', value: String(policyStats.activeCount), tone: 'positive' },
        { label: 'Annualized Premiums', value: formatETB(policyStats.annualizedPremium), tone: 'accent' },
        { label: 'Expiring / Renewals Due', value: String(policyStats.expiringOrExpired), tone: policyStats.expiringOrExpired > 0 ? 'negative' : 'default' },
        { label: 'Total Insured Coverage', value: formatETB(policyStats.totalCoverage) },
      ],
      sections: [
        {
          title: 'Active & Scheduled Insurance Policies',
          columns: [
            { key: 'policyNo', label: 'Policy #' },
            { key: 'type', label: 'Insurance Type' },
            { key: 'provider', label: 'Insurer / Provider' },
            { key: 'title', label: 'Title & Insured Scope' },
            { key: 'dates', label: 'Term (Start - Expiry)' },
            { key: 'coverage', label: 'Coverage (ETB)', align: 'right' },
            { key: 'premium', label: 'Premium (ETB)', align: 'right' },
            { key: 'status', label: 'Status' },
          ],
          rows: filteredPolicies.map((p) => ({
            policyNo: p.policy_no,
            type: p.insurance_type,
            provider: p.provider_name,
            title: `${p.title} — ${p.insured_target}`,
            dates: `${p.start_date} to ${p.expiry_date}`,
            coverage: formatETB(p.coverage_amount),
            premium: `${formatETB(p.premium_amount)} / ${p.payment_frequency}`,
            status: p.status,
          })),
          totalsRow: {
            policyNo: 'TOTAL',
            type: '',
            provider: '',
            title: `${filteredPolicies.length} policies`,
            dates: '',
            coverage: formatETB(policyStats.totalCoverage),
            premium: `${formatETB(policyStats.annualizedPremium)} / yr`,
            status: '',
          },
        },
      ],
    });
  };

  return (
    <div className="space-y-4">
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

      {/* ==================== MAINTENANCE EXPENSE LOG ==================== */}
      {section === 'maintenance' && (
        <div className="space-y-4">
          {/* Header Banner */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] text-[#B47B2B]">
                <Wrench className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                  {t('Maintenance Expense Log')}
                </h2>
                <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                  {t('Track vehicle, standby generator, ovens, mixers, display fridges, deep freezers, CCTV/IT/POS upgrades, and building paint & restoration (GL 6220)')}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={exportMaintCsv}
                disabled={filteredMaintLogs.length === 0}
                className="px-3 py-2 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" /> {t('Export CSV')}
              </button>
              <button
                type="button"
                onClick={printMaintReport}
                className="px-3 py-2 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5 text-[#B47B2B]" /> {t('Print Report')}
              </button>
              {canCreate && (
                <button
                  type="button"
                  onClick={() => openNewMaintModal()}
                  className="px-3.5 py-2 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg inline-flex items-center gap-1.5 hover:bg-[#3A2216] dark:hover:bg-[#9C6820]"
                >
                  <Plus className="w-3.5 h-3.5" /> {t('Log Maintenance')}
                </button>
              )}
            </div>
          </div>

          {/* KPI Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
              <div className="text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B]">{t('Total Maintenance Spend')}</div>
              <div className="text-lg font-bold font-mono-num text-[#1F1713] dark:text-[#F5EFE6] mt-1">{formatETB(maintStats.totalSpend)}</div>
              <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">{maintStats.totalCount} {t('logged service entries')}</div>
            </div>
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
              <div className="text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B]">{t('Pending Approval')}</div>
              <div className="text-lg font-bold font-mono-num text-[#B47B2B] mt-1">{formatETB(maintStats.pendingSpend)}</div>
              <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">{maintStats.pendingCount} {t('awaiting GL posting')}</div>
            </div>
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
              <div className="text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B]">{t('Fleet, Generator & Kitchen')}</div>
              <div className="text-lg font-bold font-mono-num text-[#1F1713] dark:text-[#F5EFE6] mt-1">{formatETB(maintStats.equipmentFleetSpend)}</div>
              <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">{t('Cars, generator, ovens, fridges')}</div>
            </div>
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
              <div className="text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B]">{t('IT, POS & Restoration')}</div>
              <div className="text-lg font-bold font-mono-num text-[#1F1713] dark:text-[#F5EFE6] mt-1">{formatETB(maintStats.itBuildingSpend)}</div>
              <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">{t('CCTV, Wi-Fi, POS, painting')}</div>
            </div>
          </div>

          {/* Quick-Entry Chips + Filters */}
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 space-y-3">
            {canCreate && (
              <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-[#F1ECE4] dark:border-[#2A201A]">
                <span className="text-[11px] font-semibold text-[#6B5E53] dark:text-[#B5A89B] mr-1">{t('Quick Log Preset')}:</span>
                {MAINTENANCE_ASSET_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => openNewMaintModal(preset)}
                    className="px-2.5 py-1 text-[11px] rounded-md border border-[#E8E2D9] dark:border-[#332720] bg-[#FAF8F5] dark:bg-[#241C17] hover:border-[#B47B2B] text-[#4A2C1D] dark:text-[#E5B966] transition-colors"
                  >
                    + {preset.label}
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-[#6B5E53] dark:text-[#B5A89B] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={maintSearch}
                  onChange={(e) => setMaintSearch(e.target.value)}
                  placeholder={t('Search equipment, car plate, oven, CCTV, vendor...')}
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                />
              </div>
              <select
                value={maintCategoryFilter}
                onChange={(e) => setMaintCategoryFilter(e.target.value)}
                className="px-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
              >
                <option value="all">{t('All Categories')}</option>
                {MAINTENANCE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{t(c)}</option>
                ))}
              </select>
              <select
                value={maintBranchFilter}
                onChange={(e) => setMaintBranchFilter(e.target.value)}
                className="px-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
              >
                <option value="all">{t('All Branches')}</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
              <select
                value={maintStatusFilter}
                onChange={(e) => setMaintStatusFilter(e.target.value)}
                className="px-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
              >
                <option value="all">{t('All Statuses')}</option>
                <option value="Pending">{t('Pending')}</option>
                <option value="Approved">{t('Approved')}</option>
              </select>
            </div>
          </div>

          {/* Maintenance Table */}
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F4EFE8] dark:bg-[#241C17] border-b border-[#E8E2D9] dark:border-[#332720]">
                  <tr>
                    <th className="text-left px-4 py-3">{t('Ref # / Date')}</th>
                    <th className="text-left px-4 py-3">{t('Category & Type')}</th>
                    <th className="text-left px-4 py-3">{t('Equipment / Asset & Work Done')}</th>
                    <th className="text-left px-4 py-3">{t('Vendor / Next Service')}</th>
                    <th className="text-right px-4 py-3">{t('Amount')}</th>
                    <th className="text-left px-4 py-3">{t('Status')}</th>
                    <th className="text-right px-4 py-3">{t('Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                  {loading && filteredMaintLogs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-[#6B5E53] dark:text-[#B5A89B]">
                        Loading maintenance logs...
                      </td>
                    </tr>
                  ) : filteredMaintLogs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-[#6B5E53] dark:text-[#B5A89B]">
                        No maintenance expense records match the selected filters.
                      </td>
                    </tr>
                  ) : (
                    filteredMaintLogs.map((m) => {
                      const badge = getMaintenanceCategoryBadge(m.category);
                      const CatIcon = badge.icon;
                      return (
                        <tr key={m.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                          <td className="px-4 py-3 align-top">
                            <div className="font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{m.maintenance_no}</div>
                            <div className="text-[11px] font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">{m.service_date}</div>
                            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{m.branch_name}</div>
                          </td>
                          <td className="px-4 py-3 align-top">
                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded border ${badge.cls}`}>
                              <CatIcon className="w-3 h-3 shrink-0" />
                              {t(m.category)}
                            </span>
                            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mt-1">{m.maintenance_type}</div>
                          </td>
                          <td className="px-4 py-3 align-top max-w-md">
                            <div className="font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{m.asset_name}</div>
                            <div className="text-[11px] text-[#4A3E35] dark:text-[#D6CEC3] mt-0.5">{m.description}</div>
                            {m.notes && (
                              <div className="text-[11px] italic text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">{m.notes}</div>
                            )}
                          </td>
                          <td className="px-4 py-3 align-top text-[11px]">
                            <div className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">{m.vendor_name || 'Internal / Unspecified'}</div>
                            {m.technician_phone && <div className="font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">{m.technician_phone}</div>}
                            {m.next_service_date && (
                              <div className="font-mono-num text-[#B47B2B] mt-0.5">Next: {m.next_service_date}</div>
                            )}
                            {m.warranty_until && (
                              <div className="font-mono-num text-[#15803D] dark:text-[#86EFAC]">Warranty: {m.warranty_until}</div>
                            )}
                          </td>
                          <td className="px-4 py-3 align-top text-right">
                            <div className="font-mono-num font-bold text-[#1F1713] dark:text-[#F5EFE6]">{formatETB(m.amount)}</div>
                            <div className="text-[10px] font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">
                              {PAYMENT_ACCOUNTS.find((a) => a.code === m.payment_account_code)?.label || m.payment_account_code}
                            </div>
                          </td>
                          <td className="px-4 py-3 align-top">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border ${
                                m.status === 'Approved'
                                  ? 'bg-[#F0FDF4] dark:bg-[#112618] text-[#15803D] dark:text-[#86EFAC] border-[#BBF7D0] dark:border-[#166534]'
                                  : 'bg-[#FEF3C7] dark:bg-[#3A280A] text-[#92400E] dark:text-[#FCD34D] border-[#FDE68A] dark:border-[#92400E]'
                              }`}
                            >
                              {m.status === 'Approved' ? <CheckCircle2 className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                              {t(m.status)}
                            </span>
                          </td>
                          <td className="px-4 py-3 align-top text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {m.status === 'Pending' && canApprove && (
                                <button
                                  type="button"
                                  onClick={() => approveMaintLog(m)}
                                  className="px-2.5 py-1 text-[11px] bg-[#15803D] hover:bg-[#166534] text-white rounded inline-flex items-center gap-1"
                                  title="Approve & Post to GL 6220"
                                >
                                  <Check className="w-3 h-3" /> {t('Approve')}
                                </button>
                              )}
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => openEditMaintModal(m)}
                                  className="p-1.5 text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6] border border-[#E8E2D9] dark:border-[#332720] rounded"
                                  title="Edit Maintenance Log"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {canDelete && (
                                confirmDeleteMaintId === m.id ? (
                                  <button
                                    type="button"
                                    onClick={() => deleteMaintLog(m.id)}
                                    className="px-2 py-1 text-[11px] bg-[#B91C1C] text-white rounded"
                                  >
                                    {t('Confirm')}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteMaintId(m.id)}
                                    className="p-1.5 text-[#B91C1C] dark:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#2B1414] border border-[#E8E2D9] dark:border-[#332720] rounded"
                                    title="Delete Maintenance Log"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Add / Edit Maintenance Modal */}
          {showMaintModal && (
            <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 overflow-y-auto">
              <form
                onSubmit={saveMaintLog}
                className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-2xl space-y-4 my-6"
              >
                <div className="flex items-center justify-between border-b border-[#E8E2D9] dark:border-[#332720] pb-3">
                  <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                    {editingMaint ? `${t('Edit')} · ${editingMaint.maintenance_no}` : t('Log Maintenance Expense')}
                  </h3>
                  <button type="button" onClick={() => setShowMaintModal(false)} className="text-[#6B5E53] hover:text-[#1F1713]">
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {!editingMaint && (
                  <div className="flex flex-wrap gap-1.5">
                    {MAINTENANCE_ASSET_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() =>
                          setMaintForm((prev) => ({
                            ...prev,
                            category: preset.category,
                            assetName: preset.assetName,
                            maintenanceType: preset.maintenanceType,
                          }))
                        }
                        className="px-2 py-1 text-[11px] rounded border border-[#E8E2D9] dark:border-[#332720] bg-[#FAF8F5] dark:bg-[#241C17] hover:border-[#B47B2B] text-[#4A2C1D] dark:text-[#E5B966]"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Maintenance Category')} *</label>
                    <select
                      value={maintForm.category}
                      onChange={(e) => setMaintForm({ ...maintForm, category: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    >
                      {MAINTENANCE_CATEGORIES.map((c) => (
                        <option key={c} value={c}>{t(c)}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Branch')} *</label>
                    <select
                      value={maintForm.branchId}
                      onChange={(e) => setMaintForm({ ...maintForm, branchId: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Equipment / Asset / Building Area')} *</label>
                    <input
                      required
                      placeholder="e.g. Deck Oven #1, Deep Freezer, CCTV DVR, Delivery Van"
                      value={maintForm.assetName}
                      onChange={(e) => setMaintForm({ ...maintForm, assetName: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Maintenance Type')}</label>
                    <select
                      value={maintForm.maintenanceType}
                      onChange={(e) => setMaintForm({ ...maintForm, maintenanceType: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    >
                      {MAINTENANCE_TYPES.map((mt) => (
                        <option key={mt} value={mt}>{mt}</option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Work Description / Parts Replaced')} *</label>
                    <input
                      required
                      placeholder="e.g. Replaced oven heating element, recharged display fridge gas, upgraded Wi-Fi router, repainted storefront"
                      value={maintForm.description}
                      onChange={(e) => setMaintForm({ ...maintForm, description: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Amount (ETB)')} *</label>
                    <input
                      type="number"
                      required
                      min="1"
                      step="0.01"
                      value={maintForm.amount}
                      onChange={(e) => setMaintForm({ ...maintForm, amount: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Payment Account')}</label>
                    <select
                      value={maintForm.paymentAccountCode}
                      onChange={(e) => setMaintForm({ ...maintForm, paymentAccountCode: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    >
                      {PAYMENT_ACCOUNTS.map((a) => (
                        <option key={a.code} value={a.code}>{a.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Vendor / Technician / Garage')}</label>
                    <input
                      placeholder="e.g. Ethio Bakery Tech / Gambella Garage"
                      value={maintForm.vendorName}
                      onChange={(e) => setMaintForm({ ...maintForm, vendorName: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Technician Phone')}</label>
                    <input
                      placeholder="+251 9..."
                      value={maintForm.technicianPhone}
                      onChange={(e) => setMaintForm({ ...maintForm, technicianPhone: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Service Date')} *</label>
                    <input
                      type="date"
                      required
                      value={maintForm.serviceDate}
                      onChange={(e) => setMaintForm({ ...maintForm, serviceDate: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Next Service')}</label>
                      <input
                        type="date"
                        value={maintForm.nextServiceDate}
                        onChange={(e) => setMaintForm({ ...maintForm, nextServiceDate: e.target.value })}
                        className="w-full px-2.5 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Warranty Until')}</label>
                      <input
                        type="date"
                        value={maintForm.warrantyUntil}
                        onChange={(e) => setMaintForm({ ...maintForm, warrantyUntil: e.target.value })}
                        className="w-full px-2.5 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                      />
                    </div>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Notes')}</label>
                    <input
                      placeholder="Invoice reference, meter reading, or warranty terms"
                      value={maintForm.notes}
                      onChange={(e) => setMaintForm({ ...maintForm, notes: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-[#E8E2D9] dark:border-[#332720]">
                  <button
                    type="button"
                    onClick={() => setShowMaintModal(false)}
                    className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  >
                    {t('Cancel')}
                  </button>
                  <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg">
                    {editingMaint ? t('Save Changes') : t('Save Maintenance Log')}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {/* ==================== INSURANCE EXPENSE RECORDS ==================== */}
      {section === 'insurance' && (
        <div className="space-y-4">
          {/* Header Banner */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] text-[#B47B2B]">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                  {t('Insurance Expense Records')}
                </h2>
                <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                  {t('Manage staff health, company liability, fire & property, motor fleet, and bakery machinery insurance policies and premium payments (GL 6320)')}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={exportInsuranceCsv}
                disabled={filteredPolicies.length === 0}
                className="px-3 py-2 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" /> {t('Export CSV')}
              </button>
              <button
                type="button"
                onClick={printInsuranceReport}
                className="px-3 py-2 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5 text-[#B47B2B]" /> {t('Print Report')}
              </button>
              {canCreate && (
                <button
                  type="button"
                  onClick={openNewPolicyModal}
                  className="px-3.5 py-2 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg inline-flex items-center gap-1.5 hover:bg-[#3A2216] dark:hover:bg-[#9C6820]"
                >
                  <Plus className="w-3.5 h-3.5" /> {t('Add Insurance Policy')}
                </button>
              )}
            </div>
          </div>

          {/* KPI Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
              <div className="text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B]">{t('Active Insurance Policies')}</div>
              <div className="text-lg font-bold font-mono-num text-[#15803D] dark:text-[#4ADE80] mt-1">{policyStats.activeCount}</div>
              <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">{t('Health, Fire, Company & Motor')}</div>
            </div>
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
              <div className="text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B]">{t('Annualized Premium Cost')}</div>
              <div className="text-lg font-bold font-mono-num text-[#1F1713] dark:text-[#F5EFE6] mt-1">{formatETB(policyStats.annualizedPremium)}</div>
              <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">{t('Normalized annual insurance expense')}</div>
            </div>
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
              <div className="text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B]">{t('Expiring Soon / Renewals')}</div>
              <div className={`text-lg font-bold font-mono-num mt-1 ${policyStats.expiringOrExpired > 0 ? 'text-[#B91C1C] dark:text-[#F87171]' : 'text-[#1F1713] dark:text-[#F5EFE6]'}`}>
                {policyStats.expiringOrExpired}
              </div>
              <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">{t('Within 30 days or flagged')}</div>
            </div>
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
              <div className="text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B]">{t('Total Insured Coverage')}</div>
              <div className="text-lg font-bold font-mono-num text-[#4A2C1D] dark:text-[#E5B966] mt-1">{formatETB(policyStats.totalCoverage)}</div>
              <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">{t('Combined policy limit')}</div>
            </div>
          </div>

          {/* Filter Toolbar */}
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-[#6B5E53] dark:text-[#B5A89B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={insSearch}
                onChange={(e) => setInsSearch(e.target.value)}
                placeholder={t('Search policy #, insurer (EIC, Awash, Nyala...), or coverage...')}
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
              />
            </div>
            <select
              value={insTypeFilter}
              onChange={(e) => setInsTypeFilter(e.target.value)}
              className="px-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
            >
              <option value="all">{t('All Insurance Types')}</option>
              {INSURANCE_TYPES.map((tp) => (
                <option key={tp} value={tp}>{t(tp)}</option>
              ))}
            </select>
            <select
              value={insBranchFilter}
              onChange={(e) => setInsBranchFilter(e.target.value)}
              className="px-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
            >
              <option value="all">{t('All Branches')}</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
            <select
              value={insStatusFilter}
              onChange={(e) => setInsStatusFilter(e.target.value)}
              className="px-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
            >
              <option value="all">{t('All Statuses')}</option>
              <option value="Active">{t('Active')}</option>
              <option value="Expiring Soon">{t('Expiring Soon')}</option>
              <option value="Expired">{t('Expired')}</option>
              <option value="Cancelled">{t('Cancelled')}</option>
            </select>
          </div>

          {/* Insurance Table */}
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F4EFE8] dark:bg-[#241C17] border-b border-[#E8E2D9] dark:border-[#332720]">
                  <tr>
                    <th className="text-left px-4 py-3">{t('Policy # / Insurer')}</th>
                    <th className="text-left px-4 py-3">{t('Type & Insured Coverage Scope')}</th>
                    <th className="text-left px-4 py-3">{t('Policy Term')}</th>
                    <th className="text-right px-4 py-3">{t('Coverage / Premium')}</th>
                    <th className="text-left px-4 py-3">{t('Status')}</th>
                    <th className="text-right px-4 py-3">{t('Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                  {loading && filteredPolicies.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-[#6B5E53] dark:text-[#B5A89B]">
                        Loading insurance records...
                      </td>
                    </tr>
                  ) : filteredPolicies.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-[#6B5E53] dark:text-[#B5A89B]">
                        No insurance policies match the selected filters.
                      </td>
                    </tr>
                  ) : (
                    filteredPolicies.map((p) => {
                      const badge = getInsuranceTypeBadge(p.insurance_type);
                      const InsIcon = badge.icon;
                      const daysLeft = getDaysUntilDate(p.expiry_date);
                      const isExpiringSoon = p.status === 'Expiring Soon' || (daysLeft !== null && daysLeft >= 0 && daysLeft <= 30);
                      const isExpired = p.status === 'Expired' || (daysLeft !== null && daysLeft < 0);
                      return (
                        <tr key={p.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                          <td className="px-4 py-3 align-top">
                            <div className="font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{p.policy_no}</div>
                            <div className="text-[11px] font-medium text-[#4A2C1D] dark:text-[#E5B966]">{p.provider_name}</div>
                            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{p.branch_name}</div>
                          </td>
                          <td className="px-4 py-3 align-top max-w-md">
                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded border ${badge.cls}`}>
                              <InsIcon className="w-3 h-3 shrink-0" />
                              {t(p.insurance_type)}
                            </span>
                            <div className="font-semibold text-[#1F1713] dark:text-[#F5EFE6] mt-1">{p.title}</div>
                            <div className="text-[11px] text-[#4A3E35] dark:text-[#D6CEC3]">{p.insured_target}</div>
                            {p.notes && <div className="text-[11px] italic text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">{p.notes}</div>}
                          </td>
                          <td className="px-4 py-3 align-top font-mono-num text-[11px]">
                            <div>{p.start_date} → {p.expiry_date}</div>
                            <div className="text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">
                              Last Paid: {p.last_paid_date || 'Not recorded'}
                            </div>
                            {daysLeft !== null && p.status !== 'Cancelled' && (
                              <div className={`mt-0.5 font-semibold ${daysLeft < 0 ? 'text-[#B91C1C] dark:text-[#F87171]' : daysLeft <= 30 ? 'text-[#B47B2B]' : 'text-[#15803D] dark:text-[#86EFAC]'}`}>
                                {daysLeft < 0 ? `${Math.abs(daysLeft)} days overdue` : `${daysLeft} days remaining`}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 align-top text-right">
                            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] font-mono-num">
                              Cover: {formatETB(p.coverage_amount)}
                            </div>
                            <div className="font-mono-num font-bold text-[#1F1713] dark:text-[#F5EFE6] mt-0.5">
                              {formatETB(p.premium_amount)} <span className="text-[10px] font-normal">/ {p.payment_frequency}</span>
                            </div>
                            <div className="text-[10px] font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">
                              {PAYMENT_ACCOUNTS.find((a) => a.code === p.payment_account_code)?.label || p.payment_account_code}
                            </div>
                          </td>
                          <td className="px-4 py-3 align-top">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border ${
                                isExpired
                                  ? 'bg-[#FEF2F2] dark:bg-[#2B1414] text-[#B91C1C] dark:text-[#FCA5A5] border-[#FECACA] dark:border-[#7F1D1D]'
                                  : isExpiringSoon
                                  ? 'bg-[#FEF3C7] dark:bg-[#3A280A] text-[#92400E] dark:text-[#FCD34D] border-[#FDE68A] dark:border-[#92400E]'
                                  : p.status === 'Active'
                                  ? 'bg-[#F0FDF4] dark:bg-[#112618] text-[#15803D] dark:text-[#86EFAC] border-[#BBF7D0] dark:border-[#166534]'
                                  : 'bg-[#F4EFE8] dark:bg-[#241C17] text-[#6B5E53] dark:text-[#B5A89B] border-[#E8E2D9] dark:border-[#332720]'
                              }`}
                            >
                              {(isExpired || isExpiringSoon) ? <AlertTriangle className="w-3 h-3" /> : <CheckCircle2 className="w-3 h-3" />}
                              {t(p.status)}
                            </span>
                          </td>
                          <td className="px-4 py-3 align-top text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {canCreate && p.status !== 'Cancelled' && (
                                <button
                                  type="button"
                                  onClick={() => openPayModal(p)}
                                  className="px-2.5 py-1 text-[11px] bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded inline-flex items-center gap-1 hover:bg-[#3A2216] dark:hover:bg-[#9C6820]"
                                  title="Record premium payment into Expense Ledger (GL 6320)"
                                >
                                  <CreditCard className="w-3 h-3" /> {t('Record Payment')}
                                </button>
                              )}
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => openEditPolicyModal(p)}
                                  className="p-1.5 text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6] border border-[#E8E2D9] dark:border-[#332720] rounded"
                                  title="Edit Insurance Policy"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {canDelete && (
                                confirmDeletePolicyId === p.id ? (
                                  <button
                                    type="button"
                                    onClick={() => deletePolicy(p.id)}
                                    className="px-2 py-1 text-[11px] bg-[#B91C1C] text-white rounded"
                                  >
                                    {t('Confirm')}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeletePolicyId(p.id)}
                                    className="p-1.5 text-[#B91C1C] dark:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#2B1414] border border-[#E8E2D9] dark:border-[#332720] rounded"
                                    title="Delete Policy"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Add / Edit Insurance Policy Modal */}
          {showPolicyModal && (
            <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 overflow-y-auto">
              <form
                onSubmit={savePolicy}
                className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-2xl space-y-4 my-6"
              >
                <div className="flex items-center justify-between border-b border-[#E8E2D9] dark:border-[#332720] pb-3">
                  <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                    {editingPolicy ? `${t('Edit')} · ${editingPolicy.policy_no}` : t('Add Insurance Policy')}
                  </h3>
                  <button type="button" onClick={() => setShowPolicyModal(false)} className="text-[#6B5E53] hover:text-[#1F1713]">
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Insurance Type')} *</label>
                    <select
                      value={policyForm.insuranceType}
                      onChange={(e) => setPolicyForm({ ...policyForm, insuranceType: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    >
                      {INSURANCE_TYPES.map((tp) => (
                        <option key={tp} value={tp}>{t(tp)}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Branch')} *</label>
                    <select
                      value={policyForm.branchId}
                      onChange={(e) => setPolicyForm({ ...policyForm, branchId: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Insurer / Provider Name')} *</label>
                    <input
                      required
                      placeholder="e.g. Ethiopian Insurance Corporation, Awash Insurance, Nyala"
                      value={policyForm.providerName}
                      onChange={(e) => setPolicyForm({ ...policyForm, providerName: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Policy Number')}</label>
                    <input
                      placeholder="Auto-generated if left blank"
                      value={policyForm.policyNo}
                      onChange={(e) => setPolicyForm({ ...policyForm, policyNo: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Policy Title')} *</label>
                    <input
                      required
                      placeholder="e.g. Staff Medical Policy / Fire & Oven Coverage"
                      value={policyForm.title}
                      onChange={(e) => setPolicyForm({ ...policyForm, title: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Insured Employees / Assets / Premises')}</label>
                    <input
                      placeholder="e.g. All 77 Bakery Staff / Main Building & Ovens"
                      value={policyForm.insuredTarget}
                      onChange={(e) => setPolicyForm({ ...policyForm, insuredTarget: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Premium Amount (ETB)')} *</label>
                    <input
                      type="number"
                      required
                      min="1"
                      step="0.01"
                      value={policyForm.premiumAmount}
                      onChange={(e) => setPolicyForm({ ...policyForm, premiumAmount: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Coverage Limit (ETB)')}</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={policyForm.coverageAmount}
                      onChange={(e) => setPolicyForm({ ...policyForm, coverageAmount: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Payment Cycle')}</label>
                    <select
                      value={policyForm.paymentFrequency}
                      onChange={(e) => setPolicyForm({ ...policyForm, paymentFrequency: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    >
                      {PAYMENT_FREQUENCIES.map((f) => (
                        <option key={f} value={f}>{f}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Payment Account')}</label>
                    <select
                      value={policyForm.paymentAccountCode}
                      onChange={(e) => setPolicyForm({ ...policyForm, paymentAccountCode: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    >
                      {PAYMENT_ACCOUNTS.map((a) => (
                        <option key={a.code} value={a.code}>{a.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Start Date')} *</label>
                    <input
                      type="date"
                      required
                      value={policyForm.startDate}
                      onChange={(e) => setPolicyForm({ ...policyForm, startDate: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Expiry Date')} *</label>
                    <input
                      type="date"
                      required
                      value={policyForm.expiryDate}
                      onChange={(e) => setPolicyForm({ ...policyForm, expiryDate: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Status')}</label>
                    <select
                      value={policyForm.status}
                      onChange={(e) => setPolicyForm({ ...policyForm, status: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    >
                      <option value="Active">{t('Active')}</option>
                      <option value="Expiring Soon">{t('Expiring Soon')}</option>
                      <option value="Expired">{t('Expired')}</option>
                      <option value="Cancelled">{t('Cancelled')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Notes')}</label>
                    <input
                      placeholder="Policy endorsements, broker contact, claim terms"
                      value={policyForm.notes}
                      onChange={(e) => setPolicyForm({ ...policyForm, notes: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-[#E8E2D9] dark:border-[#332720]">
                  <button
                    type="button"
                    onClick={() => setShowPolicyModal(false)}
                    className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  >
                    {t('Cancel')}
                  </button>
                  <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg">
                    {editingPolicy ? t('Save Changes') : t('Save Policy')}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Record Insurance Premium Payment Modal */}
          {payingPolicy && (
            <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
              <form
                onSubmit={submitPolicyPayment}
                className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-md space-y-3"
              >
                <div className="flex items-center justify-between border-b border-[#E8E2D9] dark:border-[#332720] pb-2">
                  <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                    {t('Record Insurance Premium Payment')}
                  </h3>
                  <button type="button" onClick={() => setPayingPolicy(null)} className="text-[#6B5E53] hover:text-[#1F1713]">
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="p-2.5 bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-xs">
                  <div className="font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{payingPolicy.policy_no} · {payingPolicy.insurance_type}</div>
                  <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{payingPolicy.provider_name} — {payingPolicy.title}</div>
                </div>
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Amount (ETB)')} *</label>
                    <input
                      type="number"
                      required
                      min="1"
                      step="0.01"
                      value={payForm.amount}
                      onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Payment Date')} *</label>
                    <input
                      type="date"
                      required
                      value={payForm.paymentDate}
                      onChange={(e) => setPayForm({ ...payForm, paymentDate: e.target.value })}
                      className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                    />
                  </div>
                </div>
                <div className="text-xs">
                  <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Payment Account')}</label>
                  <select
                    value={payForm.paymentAccountCode}
                    onChange={(e) => setPayForm({ ...payForm, paymentAccountCode: e.target.value })}
                    className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  >
                    {PAYMENT_ACCOUNTS.map((a) => (
                      <option key={a.code} value={a.code}>{a.label}</option>
                    ))}
                  </select>
                </div>
                <div className="text-xs">
                  <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Description')}</label>
                  <input
                    required
                    value={payForm.description}
                    onChange={(e) => setPayForm({ ...payForm, description: e.target.value })}
                    className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setPayingPolicy(null)}
                    className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  >
                    {t('Cancel')}
                  </button>
                  <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg">
                    {t('Log Insurance Expense')}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
