import React, { useEffect, useRef, useState } from 'react';
import { Plus, Check, X, Printer, Upload, FileText, Download, Calendar, Pencil, Trash2, Building2, CreditCard, RefreshCw, Keyboard } from 'lucide-react';
import { apiFetch } from '../api.ts';
import { usePreferences } from '../i18n.tsx';
import { formatETB, hasModuleAccess, type AuthUser } from '../types.ts';
import { extractShopInfo, type ShopHeaderInfo } from '../utils/orderPdf.ts';
import {
  downloadPayrollBankPdf,
  downloadPensionReportPdf,
  downloadIncomeTaxReportPdf,
  downloadSalarySigningSheetPdf,
} from '../utils/payrollPdf.ts';
import { resolvePayrollItemDisplay, round2 } from '../utils/payrollCalc.ts';
import type { PrintableReportConfig } from '../utils/reportPdf.ts';
import { AMHARIC_KEY_FAMILIES, transliterateToAmharic } from '../utils/amharicInput.ts';
import { ReportPrintModal } from './ReportPrintModal.tsx';
import { StaffIdGeneratorSection } from './StaffIdGeneratorSection.tsx';

const LEAVE_TYPES = [
  'Annual Leave',
  'Sick Leave',
  'Maternity / Paternity Leave',
  'Emergency Leave',
  'Bereavement Leave',
  'Marriage Leave',
  'Unpaid Leave',
  'Study / Training Leave',
];

function calcLeaveDays(start: string, end: string): string {
  if (!start || !end) return '1';
  const diff = Math.round((new Date(end).getTime() - new Date(start).getTime()) / 86400000) + 1;
  return String(Math.max(1, Number.isFinite(diff) ? diff : 1));
}

export function HrAndPayrollView({ mode, user }: { mode: 'hr' | 'employees' | 'attendance' | 'leave' | 'payroll'; user: AuthUser }) {
  const { lang, t } = usePreferences();
  const [employees, setEmployees] = useState<any[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [hrRecords, setHrRecords] = useState<any[]>([]);
  const [attendance, setAttendance] = useState<any[]>([]);
  const [leaves, setLeaves] = useState<any[]>([]);
  const [payrolls, setPayrolls] = useState<any[]>([]);
  const [attDate, setAttDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');

  const displayEmpName = (item: any) => (lang === 'am' && item?.full_name_am ? item.full_name_am : item?.full_name || '');
  const secondaryEmpName = (item: any) => {
    const primary = displayEmpName(item);
    const other = lang === 'am' ? item?.full_name : item?.full_name_am;
    return other && other !== primary ? other : '';
  };
  const displayPos = (item: any) => (lang === 'am' && item?.position_am ? item.position_am : item?.position || '');
  const secondaryPos = (item: any) => {
    const primary = displayPos(item);
    const other = lang === 'am' ? item?.position : item?.position_am;
    return other && other !== primary ? other : '';
  };
  const displayDept = (name?: string, nameAm?: string) => (lang === 'am' && nameAm ? nameAm : name || '');

  const todayIso = new Date().toISOString().slice(0, 10);
  const emptyEmpForm = () => ({
    empCode: '',
    fullName: '',
    fullNameAm: '',
    idNumber: '',
    phone: '',
    email: '',
    departmentId: departments[0]?.id ? String(departments[0].id) : '1',
    branchId: branches[0]?.id ? String(branches[0].id) : '1',
    position: 'Injera Baker',
    positionAm: '',
    hireDate: todayIso,
    contractType: 'Permanent',
    basicSalary: '7500',
    housingAllowance: '0',
    transportAllowance: '0',
    bankName: 'Commercial Bank of Ethiopia',
    bankAccountNumber: '',
    photoUrl: '',
    cvDataUrl: '',
    cvFilename: '',
  });
  const [showEmpModal, setShowEmpModal] = useState(false);
  const [editingEmp, setEditingEmp] = useState<any>(null);
  const [confirmRemoveEmp, setConfirmRemoveEmp] = useState<any>(null);
  const [empCodeManual, setEmpCodeManual] = useState(false);
  const [empCodeLoading, setEmpCodeLoading] = useState(false);
  const [empCodeMeta, setEmpCodeMeta] = useState<{ lastCode: string | null }>({ lastCode: null });
  const [showAmKeyboard, setShowAmKeyboard] = useState(false);
  const [amPhoneticOn, setAmPhoneticOn] = useState(true);
  const [activeAmField, setActiveAmField] = useState<'fullNameAm' | 'positionAm'>('fullNameAm');
  const [selectedAmFamily, setSelectedAmFamily] = useState(0);
  const isComposingRef = useRef(false);
  const [empForm, setEmpForm] = useState(emptyEmpForm);
  const [empSaving, setEmpSaving] = useState(false);
  const [empSearch, setEmpSearch] = useState('');
  const [empDeptFilter, setEmpDeptFilter] = useState('all');
  const [empLeaveTarget, setEmpLeaveTarget] = useState<any>(null);
  const [empLeaveForm, setEmpLeaveForm] = useState({
    leaveType: 'Annual Leave',
    startDate: todayIso,
    endDate: todayIso,
    daysCount: '1',
    reason: '',
  });
  const [cvPreviewEmp, setCvPreviewEmp] = useState<any>(null);
  const [showHrModal, setShowHrModal] = useState(false);
  const [hrForm, setHrForm] = useState({
    employeeId: '1',
    recordType: 'Performance Appraisal',
    title: '',
    recordDate: new Date().toISOString().slice(0, 10),
    scoreOrOutcome: '',
    notes: '',
  });
  const [attForm, setAttForm] = useState({
    employeeId: '1',
    shiftName: 'Morning Shift',
    clockIn: '08:00',
    clockOut: '17:00',
    status: 'Present',
    lateMinutes: '0',
    overtimeHours: '0',
  });
  const [leaveForm, setLeaveForm] = useState({ employeeId: '1', leaveType: 'Annual Leave', startDate: todayIso, endDate: todayIso, daysCount: '1', reason: '' });
  const [payPeriod, setPayPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const [payBranchId, setPayBranchId] = useState('all');
  const [payslipModal, setPayslipModal] = useState<any>(null);
  const [bankSheetModal, setBankSheetModal] = useState<any>(null);
  const [shopInfo, setShopInfo] = useState<ShopHeaderInfo>(() => extractShopInfo({}));
  const [printReport, setPrintReport] = useState<PrintableReportConfig | null>(null);
  const [showEmpIdPanel, setShowEmpIdPanel] = useState(false);
  const [idCardEmpId, setIdCardEmpId] = useState<number | null>(null);

  const load = async () => {
    const [d, b, settings] = await Promise.all([
      apiFetch('/api/departments'),
      apiFetch('/api/branches'),
      apiFetch('/api/settings').catch(() => ({})),
    ]);
    setDepartments(d);
    setBranches(b);
    setShopInfo(extractShopInfo(settings || {}));
    if (hasModuleAccess(user, 'employees', 'view')) {
      const empList = await apiFetch('/api/employees');
      setEmployees(empList);
      if (empList.length > 0) {
        const firstId = String(empList[0].id);
        setHrForm((prev) => (empList.some((e: any) => String(e.id) === prev.employeeId) ? prev : { ...prev, employeeId: firstId }));
        setAttForm((prev) => (empList.some((e: any) => String(e.id) === prev.employeeId) ? prev : { ...prev, employeeId: firstId }));
        setLeaveForm((prev) => (empList.some((e: any) => String(e.id) === prev.employeeId) ? prev : { ...prev, employeeId: firstId }));
      }
    }
    if (mode === 'hr') setHrRecords(await apiFetch('/api/hr-records'));
    if (mode === 'attendance') setAttendance(await apiFetch(`/api/attendance?date=${attDate}`));
    if (mode === 'leave') setLeaves(await apiFetch('/api/leave-requests'));
    if (mode === 'payroll') setPayrolls(await apiFetch('/api/payroll'));
  };

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [mode, attDate]);

  const fetchNextEmpCode = async () => {
    setEmpCodeLoading(true);
    try {
      const res = await apiFetch<{ empCode: string; lastCode?: string | null }>('/api/employees/next-code');
      if (res?.empCode) {
        setEmpForm((prev) => ({ ...prev, empCode: res.empCode }));
        setEmpCodeMeta({ lastCode: res.lastCode || null });
      }
    } catch {
      // Server will auto-generate sequential code on submit if fetch fails
    } finally {
      setEmpCodeLoading(false);
    }
  };

  const openNewEmployeeModal = () => {
    setEditingEmp(null);
    setEmpCodeManual(false);
    setEmpCodeMeta({ lastCode: null });
    setEmpForm(emptyEmpForm());
    setActiveAmField('fullNameAm');
    setShowEmpModal(true);
    void fetchNextEmpCode();
  };

  const openEditEmployeeModal = (emp: any) => {
    setEditingEmp(emp);
    setEmpCodeManual(true);
    setEmpCodeMeta({ lastCode: null });
    setEmpForm({
      empCode: emp.emp_code || '',
      fullName: emp.full_name || '',
      fullNameAm: emp.full_name_am || '',
      idNumber: emp.id_number || '',
      phone: emp.phone || '',
      email: emp.email || '',
      departmentId: String(emp.department_id || departments[0]?.id || 1),
      branchId: String(emp.branch_id || branches[0]?.id || 1),
      position: emp.position || '',
      positionAm: emp.position_am || '',
      hireDate: emp.hire_date || todayIso,
      contractType: emp.contract_type || 'Permanent',
      basicSalary: String(emp.basic_salary ?? 0),
      housingAllowance: String(emp.housing_allowance ?? 0),
      transportAllowance: String(emp.transport_allowance ?? 0),
      bankName: emp.bank_name || 'Commercial Bank of Ethiopia',
      bankAccountNumber: emp.bank_account_number || '',
      photoUrl: emp.photo_url || '',
      cvDataUrl: emp.cv_data_url || '',
      cvFilename: emp.cv_filename || '',
    });
    setActiveAmField('fullNameAm');
    setShowEmpModal(true);
  };

  const handleAmFieldChange = (field: 'fullNameAm' | 'positionAm', rawValue: string) => {
    // Never interrupt native OS / mobile Amharic IME composition
    if (isComposingRef.current || !showAmKeyboard || !amPhoneticOn) {
      setEmpForm((prev) => ({ ...prev, [field]: rawValue }));
      return;
    }
    const converted = transliterateToAmharic(rawValue);
    setEmpForm((prev) => ({ ...prev, [field]: converted }));
  };

  const insertAmChar = (char: string) => {
    setEmpForm((prev) => ({
      ...prev,
      [activeAmField]: `${prev[activeAmField]}${char}`,
    }));
  };

  const backspaceAmChar = () => {
    setEmpForm((prev) => {
      const chars = Array.from(prev[activeAmField] || '');
      chars.pop();
      return { ...prev, [activeAmField]: chars.join('') };
    });
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      setError('Employee photo must be under 3 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setEmpForm((prev) => ({ ...prev, photoUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setError('CV document must be under 5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setEmpForm((prev) => ({ ...prev, cvDataUrl: reader.result as string, cvFilename: file.name }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleHire = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');

    const nameEn = empForm.fullName.trim();
    const nameAm = empForm.fullNameAm.trim();
    const posEn = empForm.position.trim();
    const posAm = empForm.positionAm.trim();
    if (!nameEn && !nameAm) {
      setError(t('Please enter the employee full name (English or Amharic).'));
      return;
    }
    if (!posEn && !posAm) {
      setError(t('Please enter the employee position (English or Amharic).'));
      return;
    }

    setEmpSaving(true);
    try {
      const payload = {
        ...empForm,
        fullName: nameEn || nameAm,
        fullNameAm: nameAm,
        position: posEn || posAm,
        positionAm: posAm,
        autoEmpCode: !editingEmp && (!empCodeManual || !empForm.empCode.trim()),
        empCode: editingEmp || empCodeManual ? empForm.empCode.trim().toUpperCase() || undefined : undefined,
      };
      if (editingEmp) {
        await apiFetch(`/api/employees/${editingEmp.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setOkMsg(`Updated employee profile for ${payload.fullName}.`);
      } else {
        const created = await apiFetch<any>('/api/employees', { method: 'POST', body: JSON.stringify(payload) });
        setOkMsg(`Employee ${payload.fullName} added (${created?.emp_code || empForm.empCode}).`);
      }
      setShowEmpModal(false);
      setEditingEmp(null);
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setEmpSaving(false);
    }
  };

  const handleRemoveEmployee = async () => {
    if (!confirmRemoveEmp) return;
    setError(''); setOkMsg('');
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>(`/api/employees/${confirmRemoveEmp.id}`, {
        method: 'DELETE',
      });
      setOkMsg(res.message || `${confirmRemoveEmp.full_name} removed from employee list.`);
      setConfirmRemoveEmp(null);
      await load();
    } catch (err: any) {
      setError(err.message);
      setConfirmRemoveEmp(null);
    }
  };

  const openEmpLeaveModal = (emp: any) => {
    setEmpLeaveTarget(emp);
    setEmpLeaveForm({
      leaveType: 'Annual Leave',
      startDate: todayIso,
      endDate: todayIso,
      daysCount: '1',
      reason: '',
    });
  };

  const submitEmpLeaveRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!empLeaveTarget) return;
    setError(''); setOkMsg('');
    try {
      await apiFetch('/api/leave-requests', {
        method: 'POST',
        body: JSON.stringify({
          employeeId: empLeaveTarget.id,
          leaveType: empLeaveForm.leaveType,
          startDate: empLeaveForm.startDate,
          endDate: empLeaveForm.endDate,
          daysCount: Number(empLeaveForm.daysCount || 1),
          reason: empLeaveForm.reason,
        }),
      });
      setOkMsg(`Leave request submitted for ${empLeaveTarget.full_name} (${empLeaveForm.leaveType} · ${empLeaveForm.daysCount}d).`);
      setEmpLeaveTarget(null);
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const createHrRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    try {
      await apiFetch('/api/hr-records', {
        method: 'POST',
        body: JSON.stringify({
          ...hrForm,
          employeeId: Number(hrForm.employeeId),
        }),
      });
      setShowHrModal(false);
      setHrForm({ ...hrForm, title: '', scoreOrOutcome: '', notes: '' });
      setOkMsg('HR record logged.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const submitAttendance = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    try {
      await apiFetch('/api/attendance', {
        method: 'POST',
        body: JSON.stringify({
          employeeId: Number(attForm.employeeId),
          workDate: attDate,
          shiftName: attForm.shiftName,
          clockIn: attForm.clockIn || null,
          clockOut: attForm.clockOut || null,
          status: attForm.status,
          lateMinutes: Number(attForm.lateMinutes || 0),
          overtimeHours: Number(attForm.overtimeHours || 0),
        }),
      });
      setOkMsg(`Attendance recorded for ${attDate}.`);
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const markAttendance = async (employeeId: number, status: string) => {
    try {
      await apiFetch('/api/attendance', {
        method: 'POST',
        body: JSON.stringify({ employeeId, workDate: attDate, clockIn: '08:00', clockOut: status === 'Present' ? '17:00' : null, status }),
      });
      setOkMsg('Attendance updated.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const submitLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    try {
      await apiFetch('/api/leave-requests', { method: 'POST', body: JSON.stringify(leaveForm) });
      setLeaveForm({ ...leaveForm, reason: '' });
      setOkMsg('Leave request submitted.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const decideLeave = async (id: number, decision: 'Approved' | 'Rejected') => {
    try {
      await apiFetch(`/api/leave-requests/${id}/decide`, { method: 'POST', body: JSON.stringify({ decision }) });
      setOkMsg(`Leave request ${decision.toLowerCase()}.`);
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const generatePayroll = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    try {
      await apiFetch('/api/payroll', {
        method: 'POST',
        body: JSON.stringify({
          periodMonth: payPeriod,
          branchId: payBranchId === 'all' ? null : Number(payBranchId),
        }),
      });
      setOkMsg(`Monthly payroll run generated for ${payPeriod}.`);
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const approvePayroll = async (id: number) => {
    setError(''); setOkMsg('');
    try {
      await apiFetch(`/api/payroll/${id}/approve`, { method: 'POST' });
      setOkMsg('Payroll approved and posted to Salaries Expense & Payable.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const openStaffRosterReport = (filteredList: any[], basicTotal: number) => {
    const deptLabel =
      empDeptFilter === 'all'
        ? 'All Departments'
        : departments.find((d) => String(d.id) === empDeptFilter)?.name || 'Filtered Department';
    const allowTotal = filteredList.reduce(
      (s, e) => s + Number(e.housing_allowance || 0) + Number(e.transport_allowance || 0),
      0
    );
    setPrintReport({
      reportKey: 'staff-roster-payroll',
      title: 'Employee Roster & Compensation Report',
      subtitle: `${deptLabel} · Bilingual English / Amharic Staff Directory`,
      defaultOrientation: 'landscape',
      meta: [
        { label: 'Department Scope', value: deptLabel },
        { label: 'Staff Count', value: String(filteredList.length) },
        { label: 'Search Filter', value: empSearch.trim() || 'None' },
      ],
      kpis: [
        { label: 'Total Employees', value: String(filteredList.length) },
        { label: 'Departments', value: String(departments.length) },
        { label: 'Monthly Basic Payroll', value: formatETB(basicTotal), tone: 'positive' },
        { label: 'Monthly Allowances', value: formatETB(allowTotal), tone: 'accent' },
      ],
      sections: [
        {
          title: 'Active Employee Directory',
          columns: [
            { key: 'code', label: 'Code' },
            { key: 'name', label: 'Full Name' },
            { key: 'position', label: 'Position' },
            { key: 'dept', label: 'Department' },
            { key: 'bank', label: 'Bank Account' },
            { key: 'basic', label: 'Basic Salary', align: 'right' },
            { key: 'leave', label: 'Leave Bal', align: 'right' },
          ],
          rows: filteredList.map((e) => ({
            code: e.emp_code,
            name: `${displayEmpName(e)}${secondaryEmpName(e) ? ` (${secondaryEmpName(e)})` : ''}`,
            position: `${displayPos(e)}${secondaryPos(e) ? ` (${secondaryPos(e)})` : ''}`,
            dept: displayDept(e.department_name, e.department_name_am),
            bank: e.bank_account_number ? `${e.bank_name || 'CBE'} · ${e.bank_account_number}` : e.bank_name || '—',
            basic: formatETB(e.basic_salary),
            leave: `${e.leave_balance}d`,
          })),
          totalsRow: {
            code: 'TOTAL',
            name: `${filteredList.length} employees`,
            position: '',
            dept: '',
            bank: '',
            basic: formatETB(basicTotal),
            leave: '',
          },
        },
      ],
    });
  };

  const openHrRecordsReport = () => {
    setPrintReport({
      reportKey: 'hr-performance-records',
      title: 'HR Performance, Training & Compliance Report',
      subtitle: 'Appraisals, Food-Safety Certifications & HR Records',
      meta: [{ label: 'Records Logged', value: String(hrRecords.length) }],
      sections: [
        {
          title: 'HR Records Register',
          columns: [
            { key: 'date', label: 'Date' },
            { key: 'emp', label: 'Employee' },
            { key: 'type', label: 'Record Type' },
            { key: 'title', label: 'Title' },
            { key: 'outcome', label: 'Outcome' },
            { key: 'notes', label: 'Notes' },
          ],
          rows: hrRecords.map((r) => ({
            date: r.record_date,
            emp: `${displayEmpName(r)} (${r.emp_code})`,
            type: r.record_type,
            title: r.title,
            outcome: r.score_or_outcome || '—',
            notes: r.notes || '—',
          })),
        },
      ],
    });
  };

  const openAttendanceReport = () => {
    const presentCnt = attendance.filter((a) => a.status === 'Present').length;
    const lateCnt = attendance.filter((a) => a.status === 'Late').length;
    const absentCnt = attendance.filter((a) => a.status === 'Absent').length;
    const totalOt = attendance.reduce((s, a) => s + Number(a.overtime_hours || 0), 0);
    setPrintReport({
      reportKey: `attendance-${attDate}`,
      title: `Daily Staff Attendance & Shift Report (${attDate})`,
      subtitle: 'Clock-in / Clock-out Times, Late Minutes & Overtime Hours',
      kpis: [
        { label: 'Total Logs', value: String(attendance.length) },
        { label: 'Present', value: String(presentCnt), tone: 'positive' },
        { label: 'Late / Absent', value: `${lateCnt} / ${absentCnt}`, tone: lateCnt + absentCnt > 0 ? 'negative' : 'default' },
        { label: 'Total Overtime', value: `${totalOt} hrs`, tone: 'accent' },
      ],
      sections: [
        {
          title: `Shift Attendance Logs — ${attDate}`,
          columns: [
            { key: 'emp', label: 'Employee' },
            { key: 'dept', label: 'Department / Role' },
            { key: 'shift', label: 'Shift' },
            { key: 'clock', label: 'Clock In / Out' },
            { key: 'ot', label: 'Late / OT', align: 'right' },
            { key: 'status', label: 'Status' },
          ],
          rows: attendance.map((a) => ({
            emp: `${displayEmpName(a)} (${a.emp_code})`,
            dept: `${displayPos(a)} · ${displayDept(a.department_name, a.department_name_am)}`,
            shift: a.shift_name || 'Standard',
            clock: `${a.clock_in || '—'} / ${a.clock_out || 'Active'}`,
            ot: `${a.late_minutes || 0}m / ${a.overtime_hours || 0}h`,
            status: a.status,
          })),
        },
      ],
    });
  };

  const openLeaveReport = () => {
    const approvedDays = leaves.filter((l) => l.status === 'Approved').reduce((s, l) => s + Number(l.days_count || 0), 0);
    const pendingCnt = leaves.filter((l) => l.status === 'Pending').length;
    setPrintReport({
      reportKey: 'leave-requests-report',
      title: 'Staff Leave Management Report',
      subtitle: 'Employee Leave Requests, Approvals & Leave Balances',
      kpis: [
        { label: 'Total Requests', value: String(leaves.length) },
        { label: 'Pending Approval', value: String(pendingCnt), tone: pendingCnt > 0 ? 'negative' : 'default' },
        { label: 'Approved Leave Days', value: `${approvedDays} days`, tone: 'accent' },
      ],
      sections: [
        {
          title: 'Leave Requests Register',
          columns: [
            { key: 'emp', label: 'Employee' },
            { key: 'type', label: 'Leave Type' },
            { key: 'dates', label: 'Date Range' },
            { key: 'days', label: 'Days', align: 'right' },
            { key: 'reason', label: 'Reason' },
            { key: 'status', label: 'Status' },
          ],
          rows: leaves.map((l) => ({
            emp: `${displayEmpName(l)} (Bal: ${l.leave_balance}d)`,
            type: l.leave_type,
            dates: `${l.start_date} -> ${l.end_date}`,
            days: l.days_count,
            reason: l.reason || '—',
            status: l.status,
          })),
        },
      ],
    });
  };

  const openPayrollReport = (pr: any) => {
    const items = pr.items || [];
    const totalGross = items.reduce((s: number, it: any) => s + resolvePayrollItemDisplay(it).grossSalary, 0);
    const totalAllow = items.reduce((s: number, it: any) => s + resolvePayrollItemDisplay(it).allowancesAndOt, 0);
    const totalTax = items.reduce((s: number, it: any) => s + resolvePayrollItemDisplay(it).incomeTax, 0);
    const totalEmpPen = items.reduce((s: number, it: any) => s + resolvePayrollItemDisplay(it).empPension, 0);
    const totalErPen = items.reduce((s: number, it: any) => s + resolvePayrollItemDisplay(it).employerPension, 0);
    const totalPenAll = round2(totalEmpPen + totalErPen);
    const totalNet = items.reduce((s: number, it: any) => s + resolvePayrollItemDisplay(it).netSalary, 0);

    setPrintReport({
      reportKey: `payroll-${pr.payroll_no}`,
      title: `Monthly Payroll & Tax Schedule (${pr.payroll_no})`,
      subtitle: `Period: ${pr.period_month} · Branch: ${pr.branch_name || 'All Branches'} · Status: ${pr.status} · Net-to-Gross`,
      defaultOrientation: 'landscape',
      meta: [
        { label: 'Payroll Run', value: pr.payroll_no },
        { label: 'Period', value: pr.period_month },
        { label: 'Staff Paid', value: String(items.length) },
        { label: 'Run Status', value: pr.status },
      ],
      kpis: [
        { label: 'Calculated Gross Pay', value: formatETB(totalGross), tone: 'accent' },
        { label: 'Income Tax (PAYE)', value: formatETB(totalTax), tone: 'negative' },
        { label: 'Total Pension (7%+11%)', value: formatETB(totalPenAll), tone: 'negative' },
        { label: 'Net Take-Home Paid', value: formatETB(totalNet), tone: 'positive' },
      ],
      sections: [
        {
          title: 'Payroll Distribution, Tax & Pension Register (Net-to-Gross)',
          columns: [
            { key: 'emp', label: 'Employee' },
            { key: 'dept', label: 'Position / Dept' },
            { key: 'gross', label: 'Gross Salary', align: 'right' },
            { key: 'allow', label: 'Allow + OT', align: 'right' },
            { key: 'tax', label: 'Income Tax', align: 'right' },
            { key: 'empPen', label: 'Emp. Pen (7%)', align: 'right' },
            { key: 'erPen', label: 'Empr. Pen (11%)', align: 'right' },
            { key: 'totPen', label: 'Total Pen (18%)', align: 'right' },
            { key: 'net', label: 'Net Pay (ETB)', align: 'right' },
          ],
          rows: items.map((it: any) => {
            const d = resolvePayrollItemDisplay(it);
            return {
              emp: `${displayEmpName(it)}${secondaryEmpName(it) ? ` · ${secondaryEmpName(it)}` : ''} (${it.emp_code})`,
              dept: `${displayPos(it)} · ${displayDept(it.department_name, it.department_name_am)}`,
              gross: formatETB(d.grossSalary),
              allow: formatETB(d.allowancesAndOt),
              tax: formatETB(d.incomeTax),
              empPen: formatETB(d.empPension),
              erPen: formatETB(d.employerPension),
              totPen: formatETB(d.totalPension),
              net: formatETB(d.netSalary),
            };
          }),
          totalsRow: {
            emp: `TOTAL (${items.length})`,
            dept: '',
            gross: formatETB(totalGross),
            allow: formatETB(totalAllow),
            tax: formatETB(totalTax),
            empPen: formatETB(totalEmpPen),
            erPen: formatETB(totalErPen),
            totPen: formatETB(totalPenAll),
            net: formatETB(totalNet),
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

      {mode === 'employees' && (() => {
        const filteredEmployees = employees.filter((e) => {
          if (empDeptFilter !== 'all' && String(e.department_id) !== empDeptFilter) return false;
          if (!empSearch.trim()) return true;
          const q = empSearch.trim().toLowerCase();
          return `${e.emp_code} ${e.id_number || ''} ${e.full_name} ${e.full_name_am || ''} ${e.position} ${e.position_am || ''} ${e.department_name} ${e.department_name_am || ''} ${e.phone} ${e.bank_account_number || ''}`.toLowerCase().includes(q);
        });
        const filteredBasicTotal = filteredEmployees.reduce((sum, e) => sum + Number(e.basic_salary || 0), 0);
        const activeEmpCount = filteredEmployees.filter((e) => e.status === 'Active').length;
        return (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
              <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Total Employees')}</div>
              <div className="font-mono-num text-lg font-bold text-[#1F1713] dark:text-[#F5EFE6] mt-0.5">{filteredEmployees.length}</div>
            </div>
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
              <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Active Staff')}</div>
              <div className="font-mono-num text-lg font-bold text-[#15803D] dark:text-[#4ADE80] mt-0.5">{activeEmpCount}</div>
            </div>
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
              <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Departments')}</div>
              <div className="font-mono-num text-lg font-bold text-[#4A2C1D] dark:text-[#E5B966] mt-0.5">{departments.length}</div>
            </div>
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5">
              <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Monthly Basic Payroll')}</div>
              <div className="font-mono-num text-base font-bold text-[#B47B2B] dark:text-[#E5B966] mt-0.5">{formatETB(filteredBasicTotal)}</div>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
            <div>
              <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Employee Directory & HR Documents')}</h2>
              <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                {t('Total Employees')}: <span className="font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{filteredEmployees.length}</span> · {t('Departments')}: <span className="font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{departments.length}</span> · {t('Monthly Basic Payroll')}: <span className="font-mono-num font-semibold text-[#15803D] dark:text-[#4ADE80]">{formatETB(filteredBasicTotal)}</span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={empDeptFilter}
                onChange={(e) => setEmpDeptFilter(e.target.value)}
                className="px-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]"
              >
                <option value="all">{t('All Departments')} ({employees.length})</option>
                {departments.map((d) => (
                  <option key={d.id} value={String(d.id)}>
                    {displayDept(d.name, d.name_am)}
                  </option>
                ))}
              </select>
              <input
                placeholder={t('Search name, Amharic, code, position...')}
                value={empSearch}
                onChange={(e) => setEmpSearch(e.target.value)}
                className="px-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg w-56 text-[#1F1713] dark:text-[#F5EFE6]"
              />
              <button
                type="button"
                onClick={() => setShowEmpIdPanel((prev) => !prev)}
                className={`px-3 py-2 text-xs font-medium border rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  showEmpIdPanel
                    ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white border-[#4A2C1D] dark:border-[#B47B2B]'
                    : 'border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6]'
                }`}
              >
                <CreditCard className="w-3.5 h-3.5" /> {t('Staff ID Cards')}
              </button>
              <button
                type="button"
                onClick={() => openStaffRosterReport(filteredEmployees, filteredBasicTotal)}
                className="px-3 py-2 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Printer className="w-3.5 h-3.5 text-[#B47B2B]" /> {t('Print Staff Roster')}
              </button>
              {hasModuleAccess(user, 'employees', 'create') && (
                <button
                  type="button"
                  onClick={openNewEmployeeModal}
                  className="px-3.5 py-2 text-xs font-medium bg-[#4A2C1D] hover:bg-[#3A2216] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" /> {t('New Employee')}
                </button>
              )}
            </div>
          </div>

          {showEmpIdPanel && (
            <StaffIdGeneratorSection
              employees={employees}
              departments={departments}
              branches={branches}
              shopInfo={shopInfo}
              initialEmployeeId={idCardEmpId}
            />
          )}

          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-b border-[#E8E2D9] dark:border-[#332720]">
                <tr>
                  <th className="text-left px-4 py-3">{t('Employee')}</th>
                  <th className="text-left px-4 py-3">{t('Department / Position')}</th>
                  <th className="text-left px-4 py-3">{t('Bank Account')}</th>
                  <th className="text-left px-4 py-3">{t('Branch')}</th>
                  <th className="text-left px-4 py-3">{t('Hiring Date')}</th>
                  <th className="text-left px-4 py-3">{t('CV Document')}</th>
                  <th className="text-right px-4 py-3">{t('Compensation')}</th>
                  <th className="text-right px-4 py-3">{t('Leave Bal')}</th>
                  <th className="text-right px-4 py-3">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                {filteredEmployees.map((e) => {
                    const initials = String(e.full_name || 'EM')
                      .split(' ')
                      .map((p: string) => p[0])
                      .join('')
                      .slice(0, 2)
                      .toUpperCase();
                    const secName = secondaryEmpName(e);
                    const secPos = secondaryPos(e);
                    return (
                      <tr key={e.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2.5">
                            {e.photo_url ? (
                              <img
                                src={e.photo_url}
                                alt={e.full_name}
                                referrerPolicy="no-referrer"
                                className="w-9 h-9 rounded-lg object-cover border border-[#E8E2D9] dark:border-[#332720] shrink-0"
                              />
                            ) : (
                              <div className="w-9 h-9 rounded-lg bg-[#F4EFE8] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] flex items-center justify-center text-[11px] font-semibold text-[#4A2C1D] dark:text-[#E5B966] shrink-0">
                                {initials}
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">
                                  {displayEmpName(e)}
                                  {secName && <span className="ml-1.5 text-[11px] font-normal text-[#6B5E53] dark:text-[#B5A89B]">· {secName}</span>}
                                </span>
                                {hasModuleAccess(user, 'employees', 'edit') && (
                                  <button
                                    type="button"
                                    onClick={() => openEditEmployeeModal(e)}
                                    aria-label={`Edit ${e.full_name}`}
                                    className="sm:hidden px-1.5 py-0.5 text-[10px] font-medium bg-[#FAF8F5] dark:bg-[#241C17] border border-[#B47B2B]/60 text-[#4A2C1D] dark:text-[#E5B966] rounded inline-flex items-center gap-0.5 shrink-0"
                                  >
                                    <Pencil className="w-2.5 h-2.5" /> {t('Edit')}
                                  </button>
                                )}
                              </div>
                              <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] font-mono-num">
                                {e.emp_code} · ID: {e.id_number || '—'} · {e.phone}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="text-[#1F1713] dark:text-[#F5EFE6]">
                            {displayPos(e)}
                            {secPos && <span className="ml-1.5 text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">({secPos})</span>}
                          </div>
                          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{displayDept(e.department_name, e.department_name_am)}</div>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="text-[#1F1713] dark:text-[#F5EFE6]">{e.bank_name || '—'}</div>
                          <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] font-mono-num">{e.bank_account_number || 'Not set'}</div>
                        </td>
                        <td className="px-4 py-2.5 text-[#6B5E53] dark:text-[#B5A89B]">{e.branch_name}</td>
                        <td className="px-4 py-2.5 font-mono-num whitespace-nowrap text-[#1F1713] dark:text-[#F5EFE6]">{e.hire_date}</td>
                        <td className="px-4 py-2.5">
                          {e.cv_data_url ? (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setCvPreviewEmp(e)}
                                className="px-2 py-1 text-[11px] bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#4A2C1D] dark:text-[#E5B966] rounded inline-flex items-center gap-1 whitespace-nowrap"
                              >
                                <FileText className="w-3 h-3 text-[#B47B2B] dark:text-[#E5B966]" /> {t('View CV')}
                              </button>
                              <a
                                href={e.cv_data_url}
                                download={e.cv_filename || `${e.emp_code}-CV`}
                                title={e.cv_filename || 'Download CV'}
                                className="p-1 text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6]"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </a>
                            </div>
                          ) : (
                            <span className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('No CV')}</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num whitespace-nowrap">
                          <div className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">{formatETB(e.basic_salary)}</div>
                          {Number(e.housing_allowance || 0) + Number(e.transport_allowance || 0) > 0 && (
                            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                              +{formatETB(Number(e.housing_allowance || 0) + Number(e.transport_allowance || 0))}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num whitespace-nowrap text-[#1F1713] dark:text-[#F5EFE6]">
                          <div>{e.leave_balance} days</div>
                          {Number(e.pending_leaves || 0) > 0 && (
                            <div className="text-[11px] text-[#B45309] dark:text-[#FBBF24]">{e.pending_leaves} pending</div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setIdCardEmpId(e.id);
                                setShowEmpIdPanel(true);
                                window.scrollTo({ top: 0, behavior: 'smooth' });
                              }}
                              className="px-2 py-1 text-[11px] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#4A2C1D] dark:text-[#E5B966] rounded inline-flex items-center gap-1"
                            >
                              <CreditCard className="w-3 h-3" /> {t('ID Card')}
                            </button>
                            {hasModuleAccess(user, 'leave', 'create') && (
                              <button
                                type="button"
                                onClick={() => openEmpLeaveModal(e)}
                                className="px-2.5 py-1 text-[11px] font-medium bg-[#B47B2B] hover:bg-[#996622] text-white rounded inline-flex items-center gap-1"
                              >
                                <Calendar className="w-3 h-3" /> {t('Leave Request')}
                              </button>
                            )}
                            {hasModuleAccess(user, 'employees', 'edit') && (
                              <button
                                type="button"
                                onClick={() => openEditEmployeeModal(e)}
                                title={t('Edit employee, photo & CV')}
                                className="px-2.5 py-1 text-[11px] font-medium bg-[#4A2C1D] hover:bg-[#3A2216] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded inline-flex items-center gap-1"
                              >
                                <Pencil className="w-3 h-3" /> {t('Edit')}
                              </button>
                            )}
                            {hasModuleAccess(user, 'employees', 'delete') && (
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveEmp(e)}
                                title={t('Remove employee')}
                                aria-label={`Remove ${e.full_name}`}
                                className="p-1.5 text-[#B91C1C] dark:text-[#FCA5A5] border border-[#FECACA] dark:border-[#7F1D1D] bg-[#FEF2F2] dark:bg-[#2B1414] hover:bg-[#FEE2E2] rounded inline-flex items-center justify-center"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>

          {showEmpModal && (
            <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4">
              <form onSubmit={handleHire} className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-4 sm:p-6 w-full max-w-lg space-y-4 max-h-[92vh] overflow-y-auto overflow-x-hidden">
                <div className="flex items-center justify-between border-b border-[#F1ECE4] dark:border-[#2A201A] pb-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                      {editingEmp ? `${t('Edit Employee')} · ${editingEmp.emp_code}` : t('New Employee')}
                    </h3>
                    <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                      {t('Auto employee number, Amharic/English keyboard support, photo & CV upload')}
                    </p>
                  </div>
                  <button type="button" onClick={() => setShowEmpModal(false)} className="p-1 text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6]">
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Employee Number (Auto-generated) & Amharic Keyboard toggle */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-xl">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <label className="text-[11px] font-medium text-[#4A2C1D] dark:text-[#E5B966]">
                        {t('Employee Number')} {!editingEmp && !empCodeManual && <span className="text-[#B47B2B]">({t('Auto')})</span>}
                      </label>
                      {!editingEmp && (
                        <button
                          type="button"
                          onClick={() => {
                            if (empCodeManual) {
                              setEmpCodeManual(false);
                              void fetchNextEmpCode();
                            } else {
                              setEmpCodeManual(true);
                            }
                          }}
                          className="text-[10px] font-medium text-[#B47B2B] dark:text-[#E5B966] hover:underline"
                        >
                          {empCodeManual ? t('Use Auto') : t('Custom')}
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <input
                        readOnly={!editingEmp && !empCodeManual}
                        placeholder={empCodeLoading ? t('Generating...') : 'EMP-079'}
                        value={empForm.empCode}
                        onChange={(e) => setEmpForm({ ...empForm, empCode: e.target.value.toUpperCase() })}
                        className={`w-full min-w-0 px-3 py-2 text-xs font-mono-num font-semibold border border-[#E8E2D9] dark:border-[#332720] rounded-lg ${
                          !editingEmp && !empCodeManual
                            ? 'bg-[#F4EFE8] dark:bg-[#140F0D] text-[#4A2C1D] dark:text-[#E5B966]'
                            : 'bg-white dark:bg-[#140F0D] text-[#1F1713] dark:text-[#F5EFE6]'
                        }`}
                      />
                      {!editingEmp && (
                        <button
                          type="button"
                          onClick={() => {
                            setEmpCodeManual(false);
                            void fetchNextEmpCode();
                          }}
                          title={t('Generate next employee number')}
                          aria-label={t('Generate next employee number')}
                          className="px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg shrink-0 inline-flex items-center justify-center"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${empCodeLoading ? 'animate-spin' : ''}`} />
                        </button>
                      )}
                    </div>
                    {!editingEmp && !empCodeManual && empForm.empCode && (
                      <p className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B] mt-1 font-mono-num">
                        {empCodeMeta.lastCode
                          ? `${t('Next after last code')} ${empCodeMeta.lastCode}`
                          : t('First code in this series')}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-col justify-center">
                    <div className="text-[11px] font-medium text-[#4A2C1D] dark:text-[#E5B966] mb-1">
                      {t('Amharic Keyboard')} (አማርኛ)
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowAmKeyboard((v) => !v)}
                      className={`px-3 py-2 text-xs font-medium rounded-lg border inline-flex items-center justify-center gap-1.5 transition-colors ${
                        showAmKeyboard
                          ? 'bg-[#B47B2B] text-white border-[#B47B2B]'
                          : 'bg-white dark:bg-[#140F0D] border-[#E8E2D9] dark:border-[#332720] text-[#1F1713] dark:text-[#F5EFE6] hover:border-[#B47B2B]'
                      }`}
                    >
                      <Keyboard className="w-3.5 h-3.5" />
                      {showAmKeyboard ? t('Hide Amharic Keyboard') : t('Open Amharic Keyboard')}
                    </button>
                    <p className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B] mt-1">
                      {t('Works with phone/PC Amharic keyboard or built-in keys')}
                    </p>
                  </div>
                </div>

                {/* Built-in Amharic Keyboard Pad */}
                {showAmKeyboard && (
                  <div className="p-3 bg-[#FAF8F5] dark:bg-[#241C17] border border-[#B47B2B]/50 rounded-xl space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[#6B5E53] dark:text-[#B5A89B]">{t('Typing into')}:</span>
                        <button
                          type="button"
                          onClick={() => setActiveAmField('fullNameAm')}
                          className={`px-2 py-0.5 rounded border text-[10px] font-medium ${
                            activeAmField === 'fullNameAm'
                              ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white border-[#4A2C1D] dark:border-[#B47B2B]'
                              : 'bg-white dark:bg-[#140F0D] border-[#E8E2D9] dark:border-[#332720]'
                          }`}
                        >
                          {t('Amharic Full Name')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveAmField('positionAm')}
                          className={`px-2 py-0.5 rounded border text-[10px] font-medium ${
                            activeAmField === 'positionAm'
                              ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white border-[#4A2C1D] dark:border-[#B47B2B]'
                              : 'bg-white dark:bg-[#140F0D] border-[#E8E2D9] dark:border-[#332720]'
                          }`}
                        >
                          {t('Amharic Position')}
                        </button>
                      </div>
                      <label className="inline-flex items-center gap-1 text-[10px] text-[#6B5E53] dark:text-[#B5A89B] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={amPhoneticOn}
                          onChange={(e) => setAmPhoneticOn(e.target.checked)}
                          className="accent-[#B47B2B]"
                        />
                        {t('Auto-convert English (abebe → አበበ)')}
                      </label>
                    </div>

                    {/* Selected consonant family 7-vowel order strip */}
                    <div className="grid grid-cols-7 gap-1">
                      {AMHARIC_KEY_FAMILIES[selectedAmFamily].map((ch) => (
                        <button
                          key={ch}
                          type="button"
                          onClick={() => insertAmChar(ch)}
                          className="py-2 text-sm font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg hover:opacity-90 active:scale-95 transition-transform"
                        >
                          {ch}
                        </button>
                      ))}
                    </div>

                    {/* Base consonant picker */}
                    <div className="grid grid-cols-7 sm:grid-cols-9 gap-1">
                      {AMHARIC_KEY_FAMILIES.map((family, idx) => (
                        <button
                          key={family[0]}
                          type="button"
                          onClick={() => setSelectedAmFamily(idx)}
                          className={`py-1.5 text-xs rounded border transition-colors ${
                            selectedAmFamily === idx
                              ? 'bg-[#B47B2B]/20 border-[#B47B2B] text-[#4A2C1D] dark:text-[#E5B966] font-bold'
                              : 'bg-white dark:bg-[#140F0D] border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B]'
                          }`}
                        >
                          {family[0]}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => insertAmChar(' ')}
                        className="flex-1 py-1.5 text-[11px] bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg hover:border-[#B47B2B]"
                      >
                        {t('Space')}
                      </button>
                      <button
                        type="button"
                        onClick={backspaceAmChar}
                        className="px-4 py-1.5 text-[11px] bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] text-[#B91C1C] dark:text-[#FCA5A5] rounded-lg"
                      >
                        ⌫ {t('Delete')}
                      </button>
                    </div>
                  </div>
                )}

                {/* Photo Upload */}
                <div className="flex items-center gap-4 bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3">
                  {empForm.photoUrl ? (
                    <img
                      src={empForm.photoUrl}
                      alt="Employee preview"
                      referrerPolicy="no-referrer"
                      className="w-16 h-16 rounded-xl object-cover border border-[#E8E2D9] dark:border-[#332720] shrink-0"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-xl bg-white dark:bg-[#140F0D] border border-dashed border-[#D6CEC2] dark:border-[#332720] flex items-center justify-center text-[11px] text-[#6B5E53] dark:text-[#B5A89B] shrink-0">
                      No Photo
                    </div>
                  )}
                  <div className="flex-1 space-y-1.5">
                    <div className="text-xs font-medium text-[#1F1713] dark:text-[#F5EFE6]">{t('Employee Photo')}</div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="px-3 py-1.5 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg cursor-pointer inline-flex items-center gap-1.5 text-[#1F1713] dark:text-[#F5EFE6]">
                        <Upload className="w-3.5 h-3.5 text-[#B47B2B] dark:text-[#E5B966]" /> {t('Upload Photo')}
                        <input type="file" accept="image/*" onChange={handlePhotoUpload} className="hidden" />
                      </label>
                      {empForm.photoUrl && (
                        <button
                          type="button"
                          onClick={() => setEmpForm({ ...empForm, photoUrl: '' })}
                          className="px-2.5 py-1.5 text-xs text-[#B91C1C] dark:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#2B1414] rounded-lg inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3 h-3" /> {t('Remove')}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="min-w-0">
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Full Name')} ({t('English or Amharic')})</label>
                    <input
                      lang="am"
                      spellCheck={false}
                      autoCorrect="off"
                      autoCapitalize="none"
                      inputMode="text"
                      placeholder={t('Full Name')}
                      value={empForm.fullName}
                      onChange={(e) => setEmpForm({ ...empForm, fullName: e.target.value })}
                      className="w-full min-w-0 px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Amharic Full Name')} (አማርኛ)</label>
                    <input
                      lang="am"
                      spellCheck={false}
                      autoCorrect="off"
                      autoCapitalize="none"
                      inputMode="text"
                      placeholder="ሙሉ ስም በአማርኛ"
                      value={empForm.fullNameAm}
                      onFocus={() => setActiveAmField('fullNameAm')}
                      onCompositionStart={() => { isComposingRef.current = true; }}
                      onCompositionEnd={(e) => {
                        isComposingRef.current = false;
                        setEmpForm((prev) => ({ ...prev, fullNameAm: (e.target as HTMLInputElement).value }));
                      }}
                      onChange={(e) => handleAmFieldChange('fullNameAm', e.target.value)}
                      className={`w-full min-w-0 px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border rounded-lg text-[#1F1713] dark:text-[#F5EFE6] ${
                        showAmKeyboard && activeAmField === 'fullNameAm'
                          ? 'border-[#B47B2B] ring-1 ring-[#B47B2B]/40'
                          : 'border-[#E8E2D9] dark:border-[#332720]'
                      }`}
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('ID Number')} (National / Staff ID)</label>
                    <input
                      placeholder="e.g. ETH-ID-104821"
                      value={empForm.idNumber}
                      onChange={(e) => setEmpForm({ ...empForm, idNumber: e.target.value })}
                      className="w-full min-w-0 px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Phone Number')}</label>
                    <input
                      required
                      placeholder="+251 9..."
                      value={empForm.phone}
                      onChange={(e) => setEmpForm({ ...empForm, phone: e.target.value })}
                      className="w-full min-w-0 px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Email (optional)')}</label>
                    <input
                      type="email"
                      placeholder="staff@fikirbakery.com"
                      value={empForm.email}
                      onChange={(e) => setEmpForm({ ...empForm, email: e.target.value })}
                      className="w-full min-w-0 px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Position / Role')}</label>
                    <input
                      lang="am"
                      spellCheck={false}
                      autoCorrect="off"
                      autoCapitalize="none"
                      inputMode="text"
                      placeholder="Position"
                      value={empForm.position}
                      onChange={(e) => setEmpForm({ ...empForm, position: e.target.value })}
                      className="w-full min-w-0 px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]"
                    />
                  </div>
                  <div className="sm:col-span-2 min-w-0">
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Amharic Position')} (አማርኛ)</label>
                    <input
                      lang="am"
                      spellCheck={false}
                      autoCorrect="off"
                      autoCapitalize="none"
                      inputMode="text"
                      placeholder="የሥራ ድርሻ በአማርኛ"
                      value={empForm.positionAm}
                      onFocus={() => setActiveAmField('positionAm')}
                      onCompositionStart={() => { isComposingRef.current = true; }}
                      onCompositionEnd={(e) => {
                        isComposingRef.current = false;
                        setEmpForm((prev) => ({ ...prev, positionAm: (e.target as HTMLInputElement).value }));
                      }}
                      onChange={(e) => handleAmFieldChange('positionAm', e.target.value)}
                      className={`w-full min-w-0 px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border rounded-lg text-[#1F1713] dark:text-[#F5EFE6] ${
                        showAmKeyboard && activeAmField === 'positionAm'
                          ? 'border-[#B47B2B] ring-1 ring-[#B47B2B]/40'
                          : 'border-[#E8E2D9] dark:border-[#332720]'
                      }`}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="min-w-0">
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Department')}</label>
                    <select value={empForm.departmentId} onChange={(e) => setEmpForm({ ...empForm, departmentId: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                      {departments.map((d) => <option key={d.id} value={d.id}>{displayDept(d.name, d.name_am)}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Branch')}</label>
                    <select value={empForm.branchId} onChange={(e) => setEmpForm({ ...empForm, branchId: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                      {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Hiring Date')}</label>
                    <input
                      type="date"
                      required
                      value={empForm.hireDate}
                      onChange={(e) => setEmpForm({ ...empForm, hireDate: e.target.value })}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Basic Salary (Net Take-Home)')}</label>
                    <input type="number" placeholder={t('Basic Salary (Net Take-Home)')} value={empForm.basicSalary} onChange={(e) => setEmpForm({ ...empForm, basicSalary: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]" />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">Housing Allow.</label>
                    <input type="number" placeholder="Housing" value={empForm.housingAllowance} onChange={(e) => setEmpForm({ ...empForm, housingAllowance: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]" />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">Transport Allow.</label>
                    <input type="number" placeholder="Transport" value={empForm.transportAllowance} onChange={(e) => setEmpForm({ ...empForm, transportAllowance: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]" />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Bank Name')}</label>
                    <input
                      placeholder="Commercial Bank of Ethiopia"
                      value={empForm.bankName}
                      onChange={(e) => setEmpForm({ ...empForm, bankName: e.target.value })}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Bank Account Number')}</label>
                    <input
                      placeholder="1000..."
                      value={empForm.bankAccountNumber}
                      onChange={(e) => setEmpForm({ ...empForm, bankAccountNumber: e.target.value })}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]"
                    />
                  </div>
                </div>

                {/* CV Document Upload */}
                <div className="bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#1F1713] dark:text-[#F5EFE6]">{t('CV Document')}</span>
                    <span className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">PDF, Word, or Image (max 5 MB)</span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="px-3 py-1.5 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg cursor-pointer inline-flex items-center gap-1.5 text-[#1F1713] dark:text-[#F5EFE6]">
                      <FileText className="w-3.5 h-3.5 text-[#B47B2B] dark:text-[#E5B966]" /> {empForm.cvDataUrl ? 'Replace CV File' : 'Upload CV Document'}
                      <input
                        type="file"
                        accept=".pdf,.doc,.docx,.txt,.png,.jpg,.jpeg,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                        onChange={handleCvUpload}
                        className="hidden"
                      />
                    </label>
                    {empForm.cvDataUrl && (
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-[#15803D] dark:text-[#4ADE80] font-medium truncate max-w-[200px]">{empForm.cvFilename || 'CV attached'}</span>
                        <button
                          type="button"
                          onClick={() => setEmpForm({ ...empForm, cvDataUrl: '', cvFilename: '' })}
                          className="text-[#B91C1C] dark:text-[#F87171] hover:underline text-[11px]"
                        >
                          {t('Remove')}
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button type="button" onClick={() => setShowEmpModal(false)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">{t('Cancel')}</button>
                  <button type="submit" disabled={empSaving} className="px-4 py-2 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg disabled:opacity-50">
                    {empSaving ? t('Saving...') : editingEmp ? t('Update Employee') : t('Save Employee')}
                  </button>
                </div>
              </form>
            </div>
          )}

          {confirmRemoveEmp && (
            <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
              <div className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-sm space-y-3">
                <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Remove Employee?')}</h3>
                <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                  {t('Are you sure you want to remove')} <strong>{displayEmpName(confirmRemoveEmp)}</strong> ({confirmRemoveEmp.emp_code}) {t('from the employee list? Past payroll and attendance history will stay preserved.')}
                </p>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setConfirmRemoveEmp(null)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                    {t('Cancel')}
                  </button>
                  <button type="button" onClick={handleRemoveEmployee} className="px-4 py-2 text-xs font-medium bg-[#B91C1C] hover:bg-[#991B1B] text-white rounded-lg inline-flex items-center gap-1.5">
                    <Trash2 className="w-3.5 h-3.5" /> {t('Remove')}
                  </button>
                </div>
              </div>
            </div>
          )}

          {empLeaveTarget && (
            <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
              <form onSubmit={submitEmpLeaveRequest} className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-md space-y-4">
                <div className="flex items-center justify-between border-b border-[#F1ECE4] dark:border-[#2A201A] pb-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Request Leave')} · {empLeaveTarget.full_name}</h3>
                    <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                      {empLeaveTarget.emp_code} · {empLeaveTarget.department_name} · Balance: {empLeaveTarget.leave_balance} days
                    </p>
                  </div>
                  <button type="button" onClick={() => setEmpLeaveTarget(null)} className="p-1 text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6]">
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div>
                  <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Type of Leave Requested')}</label>
                  <select
                    value={empLeaveForm.leaveType}
                    onChange={(e) => setEmpLeaveForm({ ...empLeaveForm, leaveType: e.target.value })}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]"
                  >
                    {LEAVE_TYPES.map((lt) => (
                      <option key={lt} value={lt}>{lt}</option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Start Date')}</label>
                    <input
                      type="date"
                      required
                      value={empLeaveForm.startDate}
                      onChange={(e) => {
                        const s = e.target.value;
                        const end = empLeaveForm.endDate < s ? s : empLeaveForm.endDate;
                        setEmpLeaveForm({ ...empLeaveForm, startDate: s, endDate: end, daysCount: calcLeaveDays(s, end) });
                      }}
                      className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('End Date')}</label>
                    <input
                      type="date"
                      required
                      min={empLeaveForm.startDate}
                      value={empLeaveForm.endDate}
                      onChange={(e) => {
                        const end = e.target.value;
                        setEmpLeaveForm({ ...empLeaveForm, endDate: end, daysCount: calcLeaveDays(empLeaveForm.startDate, end) });
                      }}
                      className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Total Days')}</label>
                    <input
                      type="number"
                      min="1"
                      required
                      value={empLeaveForm.daysCount}
                      onChange={(e) => setEmpLeaveForm({ ...empLeaveForm, daysCount: e.target.value })}
                      className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Reason for Leave')}</label>
                  <textarea
                    required
                    rows={3}
                    placeholder="Enter reason or supporting details..."
                    value={empLeaveForm.reason}
                    onChange={(e) => setEmpLeaveForm({ ...empLeaveForm, reason: e.target.value })}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button type="button" onClick={() => setEmpLeaveTarget(null)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">{t('Cancel')}</button>
                  <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg">{t('Submit Leave Request')}</button>
                </div>
              </form>
            </div>
          )}

          {cvPreviewEmp && (
            <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
              <div className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-5 w-full max-w-2xl space-y-3 max-h-[90vh] flex flex-col">
                <div className="flex items-center justify-between border-b border-[#F1ECE4] dark:border-[#2A201A] pb-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('CV Document')} · {cvPreviewEmp.full_name}</h3>
                    <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{cvPreviewEmp.cv_filename || `${cvPreviewEmp.emp_code}-CV`}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <a
                      href={cvPreviewEmp.cv_data_url}
                      download={cvPreviewEmp.cv_filename || `${cvPreviewEmp.emp_code}-CV`}
                      className="px-3 py-1.5 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" /> {t('Download CV')}
                    </a>
                    <button type="button" onClick={() => setCvPreviewEmp(null)} className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                      {t('Close')}
                    </button>
                  </div>
                </div>
                <div className="flex-1 min-h-[380px] bg-[#FAF8F5] dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg overflow-hidden flex items-center justify-center">
                  {String(cvPreviewEmp.cv_data_url).startsWith('data:image/') ? (
                    <img src={cvPreviewEmp.cv_data_url} alt={cvPreviewEmp.cv_filename || 'CV'} className="max-h-[65vh] object-contain" />
                  ) : String(cvPreviewEmp.cv_data_url).startsWith('data:application/pdf') ? (
                    <iframe title="Employee CV" src={cvPreviewEmp.cv_data_url} className="w-full h-[65vh] border-0" />
                  ) : (
                    <div className="p-8 text-center space-y-2 text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                      <FileText className="w-8 h-8 mx-auto text-[#B47B2B] dark:text-[#E5B966]" />
                      <div className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">{cvPreviewEmp.cv_filename || 'Attached Document'}</div>
                      <p>Use the Download CV button above to open this document.</p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
        );
      })()}

      {mode === 'hr' && (
        <div className="space-y-4">
          <StaffIdGeneratorSection
            employees={employees}
            departments={departments}
            branches={branches}
            shopInfo={shopInfo}
            initialEmployeeId={idCardEmpId}
          />

          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Human Resources — Performance, Training & Recruitment')}</h2>
                <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">Employee appraisals, food-safety certifications, and disciplinary logs</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={openHrRecordsReport}
                  className="px-3 py-2 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5 text-[#B47B2B]" /> {t('Print Preview')}
                </button>
                {hasModuleAccess(user, 'hr', 'create') && (
                  <button onClick={() => setShowHrModal(true)} className="px-3.5 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg flex items-center gap-1.5">
                    <Plus className="w-3.5 h-3.5" /> {t('Add HR Record')}
                  </button>
                )}
              </div>
            </div>
            <div className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A] text-xs">
              {hrRecords.map((r) => (
                <div key={r.id} className="py-3 flex items-start justify-between gap-4">
                  <div>
                    <div className="font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{r.title} · {displayEmpName(r)} ({r.emp_code})</div>
                    <div className="text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">{r.record_type} · {r.record_date} · {r.notes}</div>
                  </div>
                  <span className="font-mono-num font-semibold text-[#4A2C1D] dark:text-[#E5B966] whitespace-nowrap">{r.score_or_outcome}</span>
                </div>
              ))}
            </div>
            {showHrModal && (
              <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
                <form onSubmit={createHrRecord} className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-md space-y-3">
                  <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Log HR Record')}</h3>
                  <div>
                    <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Employee')}</label>
                    <select value={hrForm.employeeId} onChange={(e) => setHrForm({ ...hrForm, employeeId: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                      {employees.map((e) => <option key={e.id} value={e.id}>{displayEmpName(e)}{secondaryEmpName(e) ? ` · ${secondaryEmpName(e)}` : ''} ({e.emp_code})</option>)}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Record Type')}</label>
                      <select value={hrForm.recordType} onChange={(e) => setHrForm({ ...hrForm, recordType: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                        <option>Performance Appraisal</option>
                        <option>Food Safety Training</option>
                        <option>Recruitment</option>
                        <option>Disciplinary</option>
                        <option>Promotion</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Date')}</label>
                      <input type="date" value={hrForm.recordDate} onChange={(e) => setHrForm({ ...hrForm, recordDate: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Record Title')}</label>
                    <input required placeholder="e.g. HACCP Level 2 Certification" value={hrForm.title} onChange={(e) => setHrForm({ ...hrForm, title: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Score / Outcome')}</label>
                    <input placeholder="e.g. 94% / Passed" value={hrForm.scoreOrOutcome} onChange={(e) => setHrForm({ ...hrForm, scoreOrOutcome: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Notes')}</label>
                    <textarea placeholder="Notes & evaluator observations" value={hrForm.notes} onChange={(e) => setHrForm({ ...hrForm, notes: e.target.value })} className="w-full px-3 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" rows={2} />
                  </div>
                  <div className="flex justify-end gap-2 pt-2">
                    <button type="button" onClick={() => setShowHrModal(false)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">{t('Cancel')}</button>
                    <button type="submit" className="px-4 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg">{t('Save Record')}</button>
                  </div>
                </form>
              </div>
            )}
          </div>
        </div>
      )}

      {mode === 'attendance' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
            <div>
              <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Daily Attendance & Shift Logs')}</h2>
              <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">Track clock-ins, late arrivals, and bakery overtime hours</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input type="date" value={attDate} onChange={(e) => setAttDate(e.target.value)} className="px-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" />
              <button
                type="button"
                onClick={openAttendanceReport}
                className="px-3 py-1.5 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5 text-[#B47B2B]" /> {t('Print Attendance Report')}
              </button>
            </div>
          </div>

          {hasModuleAccess(user, 'attendance', 'create') && (
            <form onSubmit={submitAttendance} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 grid grid-cols-2 sm:grid-cols-7 gap-2.5 items-end">
              <div className="col-span-2 sm:col-span-2">
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Employee')}</label>
                <select value={attForm.employeeId} onChange={(e) => setAttForm({ ...attForm, employeeId: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                  {employees.map((e) => <option key={e.id} value={e.id}>{displayEmpName(e)}{secondaryEmpName(e) ? ` · ${secondaryEmpName(e)}` : ''} ({e.emp_code})</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Shift')}</label>
                <select value={attForm.shiftName} onChange={(e) => setAttForm({ ...attForm, shiftName: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                  <option>Morning Shift</option>
                  <option>Afternoon Shift</option>
                  <option>Night Bake Shift</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Clock In')}</label>
                <input type="time" value={attForm.clockIn} onChange={(e) => setAttForm({ ...attForm, clockIn: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Clock Out')}</label>
                <input type="time" value={attForm.clockOut} onChange={(e) => setAttForm({ ...attForm, clockOut: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Status / OT (h)')}</label>
                <div className="flex gap-1">
                  <select value={attForm.status} onChange={(e) => setAttForm({ ...attForm, status: e.target.value })} className="w-full px-2 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                    <option>Present</option>
                    <option>Late</option>
                    <option>Absent</option>
                    <option>Half Day</option>
                  </select>
                  <input type="number" step="0.5" min="0" title="Overtime Hours" placeholder="OT" value={attForm.overtimeHours} onChange={(e) => setAttForm({ ...attForm, overtimeHours: e.target.value })} className="w-14 px-2 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]" />
                </div>
              </div>
              <button type="submit" className="px-3 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg flex items-center justify-center gap-1">
                <Plus className="w-3.5 h-3.5" /> {t('Record Log')}
              </button>
            </form>
          )}

          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-b border-[#E8E2D9] dark:border-[#332720]">
                <tr>
                  <th className="text-left px-4 py-3">{t('Employee')}</th>
                  <th className="text-left px-4 py-3">{t('Shift')}</th>
                  <th className="text-left px-4 py-3">{t('Clock In / Out')}</th>
                  <th className="text-right px-4 py-3">{t('Late / OT')}</th>
                  <th className="text-left px-4 py-3">{t('Status')}</th>
                  <th className="text-right px-4 py-3">{t('Quick Update')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                {attendance.map((a) => (
                  <tr key={a.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">
                        {displayEmpName(a)}{secondaryEmpName(a) ? ` · ${secondaryEmpName(a)}` : ''} ({a.emp_code})
                      </div>
                      <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                        {displayPos(a)} · {displayDept(a.department_name, a.department_name_am)}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-[#6B5E53] dark:text-[#B5A89B]">{a.shift_name}</td>
                    <td className="px-4 py-2.5 font-mono-num text-[#1F1713] dark:text-[#F5EFE6]">{a.clock_in || '—'} / {a.clock_out || t('Active')}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-[#1F1713] dark:text-[#F5EFE6]">{a.late_minutes}m / {a.overtime_hours}h</td>
                    <td className="px-4 py-2.5 font-medium text-[#1F1713] dark:text-[#F5EFE6]">{a.status}</td>
                    <td className="px-4 py-2.5 text-right space-x-1.5">
                      <button onClick={() => markAttendance(a.employee_id, 'Present')} className="px-2 py-1 text-[11px] border border-[#E8E2D9] dark:border-[#332720] rounded text-[#1F1713] dark:text-[#F5EFE6] hover:border-[#B47B2B]">{t('Clock Out')}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {mode === 'leave' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
            <div>
              <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Leave Management')}</h2>
              <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">Submit, review, approve, and print staff leave requests and balances</p>
            </div>
            <button
              type="button"
              onClick={openLeaveReport}
              className="px-3.5 py-2 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5 text-[#B47B2B]" /> {t('Print Leave Report')}
            </button>
          </div>
          <form onSubmit={submitLeave} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 grid grid-cols-1 sm:grid-cols-7 gap-3 items-end">
            <div>
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Employee')}</label>
              <select value={leaveForm.employeeId} onChange={(e) => setLeaveForm({ ...leaveForm, employeeId: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                {employees.map((e) => <option key={e.id} value={e.id}>{displayEmpName(e)}{secondaryEmpName(e) ? ` · ${secondaryEmpName(e)}` : ''}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Leave Type')}</label>
              <select value={leaveForm.leaveType} onChange={(e) => setLeaveForm({ ...leaveForm, leaveType: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                {LEAVE_TYPES.map((lt) => (
                  <option key={lt} value={lt}>{lt}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Start Date')}</label>
              <input
                type="date"
                value={leaveForm.startDate}
                onChange={(e) => {
                  const s = e.target.value;
                  const end = leaveForm.endDate < s ? s : leaveForm.endDate;
                  setLeaveForm({ ...leaveForm, startDate: s, endDate: end, daysCount: calcLeaveDays(s, end) });
                }}
                className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('End Date')}</label>
              <input
                type="date"
                value={leaveForm.endDate}
                min={leaveForm.startDate}
                onChange={(e) => {
                  const end = e.target.value;
                  setLeaveForm({ ...leaveForm, endDate: end, daysCount: calcLeaveDays(leaveForm.startDate, end) });
                }}
                className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Total Days')}</label>
              <input type="number" min="1" placeholder="1" value={leaveForm.daysCount} onChange={(e) => setLeaveForm({ ...leaveForm, daysCount: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num text-[#1F1713] dark:text-[#F5EFE6]" />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Reason')}</label>
              <input placeholder={t('Reason')} required value={leaveForm.reason} onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })} className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" />
            </div>
            <button type="submit" className="px-3 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg">{t('Request Leave')}</button>
          </form>
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-b border-[#E8E2D9] dark:border-[#332720]">
                <tr>
                  <th className="text-left px-4 py-3">{t('Employee')}</th>
                  <th className="text-left px-4 py-3">{t('Type')}</th>
                  <th className="text-left px-4 py-3">{t('Dates')}</th>
                  <th className="text-left px-4 py-3">{t('Reason')}</th>
                  <th className="text-left px-4 py-3">{t('Status')}</th>
                  <th className="text-right px-4 py-3">{t('Decision')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                {leaves.map((l) => (
                  <tr key={l.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                    <td className="px-4 py-2.5 font-medium text-[#1F1713] dark:text-[#F5EFE6]">
                      {displayEmpName(l)}{secondaryEmpName(l) ? ` · ${secondaryEmpName(l)}` : ''} (Bal: {l.leave_balance}d)
                    </td>
                    <td className="px-4 py-2.5 text-[#1F1713] dark:text-[#F5EFE6]">{l.leave_type}</td>
                    <td className="px-4 py-2.5 font-mono-num text-[#1F1713] dark:text-[#F5EFE6]">{l.start_date} → {l.end_date} ({l.days_count}d)</td>
                    <td className="px-4 py-2.5 text-[#6B5E53] dark:text-[#B5A89B]">{l.reason}</td>
                    <td className="px-4 py-2.5 font-medium text-[#1F1713] dark:text-[#F5EFE6]">{l.status}</td>
                    <td className="px-4 py-2.5 text-right space-x-1">
                      {l.status === 'Pending' && hasModuleAccess(user, 'leave', 'approve') && (
                        <>
                          <button onClick={() => decideLeave(l.id, 'Approved')} className="p-1 bg-[#15803D] text-white rounded"><Check className="w-3.5 h-3.5" /></button>
                          <button onClick={() => decideLeave(l.id, 'Rejected')} className="p-1 bg-[#B91C1C] text-white rounded"><X className="w-3.5 h-3.5" /></button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {mode === 'payroll' && (
        <div className="space-y-4">
          <form onSubmit={generatePayroll} className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
            <div className="space-y-0.5">
              <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Ethiopian Payroll & Tax Authority Schedule (Net-to-Gross)')}</h2>
              <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                {t('Entered Basic Salary = Monthly Net Take-Home Pay. Income Tax (PAYE), Employee Pension (7%), and Employer Pension (11%) are grossed up on top.')}
              </p>
              <p className="text-[11px] text-[#8C7B6E] dark:text-[#9A8D81]">
                Tax schedule: 0–2,000 (0%) · 2,001–4,000 (15% − 300) · 4,001–7,000 (20% − 500) · 7,001–10,000 (25% − 850) · 10,001–14,000 (30% − 1,350) · Over 14,000 (35% − 2,050) · Pension 7% Emp. + 11% Empr. (18% Total)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select value={payBranchId} onChange={(e) => setPayBranchId(e.target.value)} className="px-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]">
                <option value="all">{t('All Branches')}</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <input type="month" value={payPeriod} onChange={(e) => setPayPeriod(e.target.value)} className="px-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#1F1713] dark:text-[#F5EFE6]" />
              {hasModuleAccess(user, 'payroll', 'create') && (
                <button type="submit" className="px-3.5 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg">{t('Run Monthly Payroll')}</button>
              )}
            </div>
          </form>

          {payrolls.map((pr) => {
            const items = pr.items || [];
            const sumGross = items.reduce((s: number, it: any) => s + resolvePayrollItemDisplay(it).grossSalary, 0);
            const sumAllow = items.reduce((s: number, it: any) => s + resolvePayrollItemDisplay(it).allowancesAndOt, 0);
            const sumTax = items.reduce((s: number, it: any) => s + resolvePayrollItemDisplay(it).incomeTax, 0);
            const sumEmpPen = items.reduce((s: number, it: any) => s + resolvePayrollItemDisplay(it).empPension, 0);
            const sumErPen = items.reduce((s: number, it: any) => s + resolvePayrollItemDisplay(it).employerPension, 0);
            const sumTotPen = round2(sumEmpPen + sumErPen);
            const sumNet = items.reduce((s: number, it: any) => s + resolvePayrollItemDisplay(it).netSalary, 0);
            const sumCost = round2(sumGross + sumErPen);

            return (
              <div key={pr.id} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F1ECE4] dark:border-[#2A201A] pb-3">
                  <div>
                    <div className="font-mono-num text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                      {pr.payroll_no} · {t('Period')} {pr.period_month} ({items.length} {t('Employees')})
                    </div>
                    <div className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                      {t('Status')}: {pr.status} · {t('Branch')}: {pr.branch_name || t('All Branches')}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => downloadPensionReportPdf(pr, shopInfo)}
                      className="px-3 py-1.5 text-xs font-medium bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg inline-flex items-center gap-1.5"
                    >
                      <FileText className="w-3.5 h-3.5" /> {t('Pension PDF (7% + 11%)')}
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadIncomeTaxReportPdf(pr, shopInfo)}
                      className="px-3 py-1.5 text-xs font-medium bg-[#B91C1C] hover:bg-[#991B1B] text-white rounded-lg inline-flex items-center gap-1.5"
                    >
                      <FileText className="w-3.5 h-3.5" /> {t('Income Tax PDF (PAYE)')}
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadSalarySigningSheetPdf(pr, shopInfo)}
                      className="px-3 py-1.5 text-xs font-medium bg-[#15803D] hover:bg-[#166534] text-white rounded-lg inline-flex items-center gap-1.5"
                    >
                      <FileText className="w-3.5 h-3.5" /> {t('Salary Signing Sheet PDF')}
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadPayrollBankPdf(pr, shopInfo)}
                      className="px-3 py-1.5 text-xs bg-[#B47B2B] hover:bg-[#996622] text-white rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" /> {t('Bank Transfer PDF')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setBankSheetModal(pr)}
                      className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Building2 className="w-3.5 h-3.5 text-[#B47B2B] dark:text-[#E5B966]" /> {t('Preview Bank Sheet')}
                    </button>
                    <button
                      type="button"
                      onClick={() => openPayrollReport(pr)}
                      className="px-3 py-1.5 text-xs font-medium bg-[#4A2C1D] hover:bg-[#3A2216] dark:bg-[#2A1D17] dark:hover:bg-[#3A2820] text-white rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Printer className="w-3.5 h-3.5" /> {t('Print Report')}
                    </button>
                    {pr.status !== 'Approved' && hasModuleAccess(user, 'payroll', 'approve') && (
                      <button onClick={() => approvePayroll(pr.id)} className="px-3 py-1.5 text-xs bg-[#15803D] hover:bg-[#166534] text-white rounded-lg">
                        {t('Approve & Post to Accounting')}
                      </button>
                    )}
                  </div>
                </div>

                {/* Payroll Statutory Breakdown Summary */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                  <div className="bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg p-2.5">
                    <div className="text-[10px] uppercase tracking-wide text-[#6B5E53] dark:text-[#B5A89B]">{t('Gross Salary (Taxable)')}</div>
                    <div className="font-mono-num font-bold text-[#1F1713] dark:text-[#F5EFE6] mt-0.5">{formatETB(sumGross)}</div>
                  </div>
                  <div className="bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] rounded-lg p-2.5">
                    <div className="text-[10px] uppercase tracking-wide text-[#991B1B] dark:text-[#FCA5A5]">{t('Income Tax (PAYE)')}</div>
                    <div className="font-mono-num font-bold text-[#B91C1C] dark:text-[#F87171] mt-0.5">{formatETB(sumTax)}</div>
                  </div>
                  <div className="bg-[#EFF6FF] dark:bg-[#172033] border border-[#BFDBFE] dark:border-[#1E3A8A] rounded-lg p-2.5">
                    <div className="text-[10px] uppercase tracking-wide text-[#1E40AF] dark:text-[#93C5FD]">{t('Emp. Pension (7%)')}</div>
                    <div className="font-mono-num font-bold text-[#1D4ED8] dark:text-[#60A5FA] mt-0.5">{formatETB(sumEmpPen)}</div>
                  </div>
                  <div className="bg-[#EFF6FF] dark:bg-[#172033] border border-[#BFDBFE] dark:border-[#1E3A8A] rounded-lg p-2.5">
                    <div className="text-[10px] uppercase tracking-wide text-[#1E40AF] dark:text-[#93C5FD]">{t('Employer Pension (11%)')}</div>
                    <div className="font-mono-num font-bold text-[#1D4ED8] dark:text-[#60A5FA] mt-0.5">{formatETB(sumErPen)}</div>
                  </div>
                  <div className="bg-[#F0FDF4] dark:bg-[#12261B] border border-[#BBF7D0] dark:border-[#166534] rounded-lg p-2.5">
                    <div className="text-[10px] uppercase tracking-wide text-[#166534] dark:text-[#86EFAC]">{t('Net Pay (Take-Home)')}</div>
                    <div className="font-mono-num font-bold text-[#15803D] dark:text-[#4ADE80] mt-0.5">{formatETB(sumNet)}</div>
                  </div>
                  <div className="bg-[#FAF8F5] dark:bg-[#241C17] border border-[#D6CEC2] dark:border-[#4A3A30] rounded-lg p-2.5">
                    <div className="text-[10px] uppercase tracking-wide text-[#4A2C1D] dark:text-[#E5B966]">{t('Total Pension (18%)')} / {t('Cost')}</div>
                    <div className="font-mono-num font-bold text-[#4A2C1D] dark:text-[#E5B966] mt-0.5">{formatETB(sumTotPen)}</div>
                    <div className="text-[10px] font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">{t('Total Cost')}: {formatETB(sumCost)}</div>
                  </div>
                </div>

                {items.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-[#FAF8F5] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966]">
                        <tr>
                          <th className="text-left px-2.5 py-2">{t('Employee')}</th>
                          <th className="text-left px-2.5 py-2">{t('ID Number')}</th>
                          <th className="text-left px-2.5 py-2">{t('Bank Account')}</th>
                          <th className="text-right px-2.5 py-2">{t('Gross Salary')}</th>
                          <th className="text-right px-2.5 py-2">{t('Allow. + OT')}</th>
                          <th className="text-right px-2.5 py-2">{t('Income Tax')}</th>
                          <th className="text-right px-2.5 py-2">{t('Emp. Pension (7%)')}</th>
                          <th className="text-right px-2.5 py-2">{t('Employer (11%)')}</th>
                          <th className="text-right px-2.5 py-2">{t('Total Pension (18%)')}</th>
                          <th className="text-right px-2.5 py-2">{t('Net Pay (Basic)')}</th>
                          <th className="text-right px-2.5 py-2">{t('Payslip')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                        {items.map((it: any) => {
                          const d = resolvePayrollItemDisplay(it);
                          return (
                            <tr key={it.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                              <td className="px-2.5 py-2">
                                <div className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">
                                  {displayEmpName(it)}{secondaryEmpName(it) ? ` · ${secondaryEmpName(it)}` : ''} ({it.emp_code})
                                </div>
                                <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                                  {displayPos(it)} · {displayDept(it.department_name, it.department_name_am)}
                                </div>
                              </td>
                              <td className="px-2.5 py-2 font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">{it.id_number || '—'}</td>
                              <td className="px-2.5 py-2">
                                <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{it.bank_name || '—'}</div>
                                <div className="font-mono-num text-[#1F1713] dark:text-[#F5EFE6]">{it.bank_account_number || '—'}</div>
                              </td>
                              <td className="px-2.5 py-2 text-right font-mono-num font-medium text-[#1F1713] dark:text-[#F5EFE6]">{formatETB(d.grossSalary)}</td>
                              <td className="px-2.5 py-2 text-right font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">{formatETB(d.allowancesAndOt)}</td>
                              <td className="px-2.5 py-2 text-right font-mono-num text-[#B91C1C] dark:text-[#F87171]">{formatETB(d.incomeTax)}</td>
                              <td className="px-2.5 py-2 text-right font-mono-num text-[#1D4ED8] dark:text-[#60A5FA]">{formatETB(d.empPension)}</td>
                              <td className="px-2.5 py-2 text-right font-mono-num text-[#1D4ED8] dark:text-[#60A5FA]">{formatETB(d.employerPension)}</td>
                              <td className="px-2.5 py-2 text-right font-mono-num font-medium text-[#4A2C1D] dark:text-[#E5B966]">{formatETB(d.totalPension)}</td>
                              <td className="px-2.5 py-2 text-right font-mono-num font-semibold text-[#15803D] dark:text-[#4ADE80]">{formatETB(d.netSalary)}</td>
                              <td className="px-2.5 py-2 text-right">
                                <button onClick={() => setPayslipModal({ ...it, period: pr.period_month, payrollNo: pr.payroll_no })} className="text-xs text-[#B47B2B] dark:text-[#E5B966] hover:underline whitespace-nowrap">
                                  {t('View Payslip')}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot className="bg-[#FAF8F5] dark:bg-[#241C17] border-t-2 border-[#E8E2D9] dark:border-[#332720] font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                        <tr>
                          <td colSpan={3} className="px-2.5 py-2.5">{t('Total')} ({items.length} {t('Employees')})</td>
                          <td className="px-2.5 py-2.5 text-right font-mono-num">{formatETB(sumGross)}</td>
                          <td className="px-2.5 py-2.5 text-right font-mono-num">{formatETB(sumAllow)}</td>
                          <td className="px-2.5 py-2.5 text-right font-mono-num text-[#B91C1C] dark:text-[#F87171]">{formatETB(sumTax)}</td>
                          <td className="px-2.5 py-2.5 text-right font-mono-num text-[#1D4ED8] dark:text-[#60A5FA]">{formatETB(sumEmpPen)}</td>
                          <td className="px-2.5 py-2.5 text-right font-mono-num text-[#1D4ED8] dark:text-[#60A5FA]">{formatETB(sumErPen)}</td>
                          <td className="px-2.5 py-2.5 text-right font-mono-num text-[#4A2C1D] dark:text-[#E5B966]">{formatETB(sumTotPen)}</td>
                          <td className="px-2.5 py-2.5 text-right font-mono-num text-[#15803D] dark:text-[#4ADE80]">{formatETB(sumNet)}</td>
                          <td />
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Printable Bank Salary Transfer Schedule Sheet — kept crisp paper-white for accurate printing/signing */}
      {bankSheetModal && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white text-[#1F1713] rounded-xl border border-[#E8E2D9] w-full max-w-4xl max-h-[92vh] overflow-y-auto p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E8E2D9] pb-3 no-print">
              <div className="text-xs font-semibold text-[#4A2C1D]">Bank Salary Transfer Schedule · {bankSheetModal.payroll_no}</div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadPayrollBankPdf(bankSheetModal, shopInfo)}
                  className="px-3 py-1.5 text-xs bg-[#B47B2B] hover:bg-[#996622] text-white rounded-lg inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" /> {t('Download Bank PDF')}
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3 py-1.5 text-xs bg-[#4A2C1D] text-white rounded-lg inline-flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" /> {t('Print')}
                </button>
                <button
                  type="button"
                  onClick={() => setBankSheetModal(null)}
                  className="px-3 py-1.5 text-xs border border-[#E8E2D9] text-[#1F1713] bg-white hover:bg-[#FAF8F5] rounded-lg"
                >
                  {t('Close')}
                </button>
              </div>
            </div>

            {/* Bakery Shop Header */}
            <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-[#B47B2B] pb-4">
              <div>
                <h2 className="font-display text-xl font-bold text-[#1F1713]">{shopInfo.companyName}</h2>
                <p className="text-xs text-[#6B5E53] mt-0.5">{shopInfo.address}</p>
              </div>
              <div className="text-xs text-right space-y-0.5 text-[#1F1713]">
                <div><span className="font-semibold">TIN:</span> <span className="font-mono-num">{shopInfo.tin}</span></div>
                <div><span className="font-semibold">Tel:</span> <span className="font-mono-num">{shopInfo.phone}</span></div>
                <div><span className="font-semibold">Email:</span> {shopInfo.email}</div>
              </div>
            </div>

            <div className="bg-[#FAF8F5] border border-[#E8E2D9] rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-bold text-[#4A2C1D]">BANK SALARY TRANSFER SCHEDULE</div>
                <div className="text-[11px] text-[#6B5E53]">
                  Period: {bankSheetModal.period_month} · Branch: {bankSheetModal.branch_name || 'All Branches'} · Staff: {(bankSheetModal.items || []).length}
                </div>
              </div>
              <div className="text-right">
                <div className="text-xs font-mono-num font-semibold text-[#1F1713]">{bankSheetModal.payroll_no} ({bankSheetModal.status})</div>
                <div className="text-xs font-mono-num font-bold text-[#15803D]">Total Transfer: {formatETB(bankSheetModal.total_net)}</div>
              </div>
            </div>

            <p className="text-xs italic text-[#6B5E53]">
              To: Bank Branch Manager / Corporate Payroll Desk — Please debit our company account and credit the net salary amounts to each listed employee below:
            </p>

            <div className="overflow-x-auto border border-[#E8E2D9] rounded-lg">
              <table className="w-full text-xs">
                <thead className="bg-[#4A2C1D] text-white">
                  <tr>
                    <th className="text-center px-3 py-2">#</th>
                    <th className="text-left px-3 py-2">{t('Employee Full Name')}</th>
                    <th className="text-left px-3 py-2">{t('ID Number')}</th>
                    <th className="text-left px-3 py-2">{t('Bank Name')}</th>
                    <th className="text-left px-3 py-2">{t('Bank Account Number')}</th>
                    <th className="text-right px-3 py-2">Net Pay (ETB)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E2D9]">
                  {(bankSheetModal.items || []).map((it: any, idx: number) => (
                    <tr key={it.id}>
                      <td className="px-3 py-2 text-center font-mono-num">{idx + 1}</td>
                      <td className="px-3 py-2 font-medium text-[#1F1713]">
                        {displayEmpName(it)}{secondaryEmpName(it) ? ` · ${secondaryEmpName(it)}` : ''}
                      </td>
                      <td className="px-3 py-2 font-mono-num text-[#6B5E53]">{it.id_number || it.emp_code || '—'}</td>
                      <td className="px-3 py-2">{it.bank_name || '—'}</td>
                      <td className="px-3 py-2 font-mono-num">{it.bank_account_number || '—'}</td>
                      <td className="px-3 py-2 text-right font-mono-num font-semibold">{formatETB(it.net_salary)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-[#F4EFE8] font-bold text-[#4A2C1D]">
                  <tr>
                    <td colSpan={5} className="px-3 py-2.5 text-right">TOTAL NET BANK TRANSFER</td>
                    <td className="px-3 py-2.5 text-right font-mono-num">{formatETB(bankSheetModal.total_net)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Authorization Footer: HR Manager, Owner, and Company Stamp */}
            <div className="pt-2 border-t border-[#E8E2D9] space-y-2">
              <div className="text-[11px] font-bold text-[#4A2C1D] uppercase tracking-wider">
                Bank Transfer Authorization, Signatures &amp; Official Company Stamp
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="bg-[#FAF8F5] border border-[#D6CEC2] rounded-lg p-3 space-y-2">
                  <div className="font-semibold text-[#1F1713]">HR Manager</div>
                  <div className="text-[11px] text-[#6B5E53]">Prepared &amp; Verified By</div>
                  <div className="pt-2 border-b border-dashed border-[#D6CEC2] text-[11px] text-[#6B5E53]">Name:</div>
                  <div className="pt-3 border-b border-dashed border-[#D6CEC2] text-[11px] text-[#6B5E53]">Signature:</div>
                  <div className="pt-2 border-b border-dashed border-[#D6CEC2] text-[11px] text-[#6B5E53]">Date:</div>
                </div>
                <div className="bg-[#FAF8F5] border border-[#D6CEC2] rounded-lg p-3 space-y-2">
                  <div className="font-semibold text-[#1F1713]">Owner / Managing Director</div>
                  <div className="text-[11px] text-[#6B5E53]">Authorized For Bank Debit</div>
                  <div className="pt-2 border-b border-dashed border-[#D6CEC2] text-[11px] text-[#1F1713]">Name: <span className="font-semibold">Sisay Dejene</span></div>
                  <div className="pt-3 border-b border-dashed border-[#D6CEC2] text-[11px] text-[#6B5E53]">Signature:</div>
                  <div className="pt-2 border-b border-dashed border-[#D6CEC2] text-[11px] text-[#6B5E53]">Date:</div>
                </div>
                <div className="bg-white border-2 border-dashed border-[#B47B2B] rounded-lg p-3 flex flex-col items-center justify-center min-h-[120px]">
                  <div className="text-[11px] font-bold text-[#4A2C1D] mb-2">COMPANY STAMP</div>
                  <div className="w-20 h-20 rounded-full border-2 border-[#B47B2B]/70 flex flex-col items-center justify-center text-center text-[9px] font-bold text-[#B47B2B]">
                    <span>OFFICIAL</span>
                    <span>STAMP / SEAL</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Printable Official Monthly Payslip — kept crisp paper-white for accurate printing */}
      {payslipModal && (() => {
        const d = resolvePayrollItemDisplay(payslipModal);
        return (
          <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
            <div className="bg-white text-[#1F1713] rounded-xl border border-[#E8E2D9] p-6 w-full max-w-md space-y-3">
              <div className="text-center border-b border-[#E8E2D9] pb-3">
                <div className="font-display text-lg font-bold">{shopInfo.companyName}</div>
                <div className="text-xs text-[#6B5E53]">Official Monthly Payslip · {payslipModal.period}</div>
              </div>
              <div className="text-xs space-y-1.5 font-mono-num">
                <div className="flex justify-between"><span>Employee:</span><span className="font-sans font-semibold">{displayEmpName(payslipModal)}{secondaryEmpName(payslipModal) ? ` · ${secondaryEmpName(payslipModal)}` : ''} ({payslipModal.emp_code})</span></div>
                <div className="flex justify-between"><span>Department / Position:</span><span className="font-sans">{displayPos(payslipModal)} · {displayDept(payslipModal.department_name, payslipModal.department_name_am)}</span></div>
                <div className="flex justify-between"><span>ID Number:</span><span>{payslipModal.id_number || '—'}</span></div>
                <div className="flex justify-between"><span>Bank Account:</span><span className="font-sans">{payslipModal.bank_name ? `${payslipModal.bank_name} · ` : ''}{payslipModal.bank_account_number || '—'}</span></div>
                <div className="border-t border-[#F1ECE4] pt-2 mt-2 space-y-1">
                  <div className="flex justify-between text-[#6B5E53]"><span>Basic Salary (Net Target):</span><span>{formatETB(d.basicNetTarget)}</span></div>
                  <div className="flex justify-between font-semibold"><span>Gross Salary (Taxable):</span><span>{formatETB(d.grossSalary)}</span></div>
                  <div className="flex justify-between"><span>Allowances &amp; OT:</span><span>{formatETB(d.allowancesAndOt)}</span></div>
                  <div className="flex justify-between text-[#B91C1C]"><span>Income Tax (PAYE):</span><span>-{formatETB(d.incomeTax)}</span></div>
                  <div className="flex justify-between text-[#1D4ED8]"><span>Employee Pension (7%):</span><span>-{formatETB(d.empPension)}</span></div>
                </div>
                <div className="flex justify-between text-sm font-bold text-[#15803D] border-t border-[#E8E2D9] pt-2">
                  <span>Net Salary Paid:</span><span>{formatETB(d.netSalary)}</span>
                </div>
                <div className="bg-[#FAF8F5] border border-[#E8E2D9] rounded-lg p-2.5 mt-2 space-y-1 text-[11px]">
                  <div className="font-sans font-semibold text-[#4A2C1D]">Employer Statutory Contribution</div>
                  <div className="flex justify-between text-[#1D4ED8]"><span>Employer Pension (11%):</span><span>{formatETB(d.employerPension)}</span></div>
                  <div className="flex justify-between font-semibold text-[#4A2C1D]"><span>Total Pension Remitted (18%):</span><span>{formatETB(d.totalPension)}</span></div>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2 no-print">
                <button onClick={() => window.print()} className="px-4 py-2 text-xs bg-[#4A2C1D] text-white rounded-lg flex items-center gap-1.5"><Printer className="w-3.5 h-3.5" /> {t('Print')}</button>
                <button onClick={() => setPayslipModal(null)} className="px-4 py-2 text-xs border border-[#E8E2D9] text-[#1F1713] bg-white hover:bg-[#FAF8F5] rounded-lg">{t('Close')}</button>
              </div>
            </div>
          </div>
        );
      })()}

      <ReportPrintModal
        report={printReport}
        shop={shopInfo}
        userName={user.full_name}
        onClose={() => setPrintReport(null)}
      />
    </div>
  );
}
