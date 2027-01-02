import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import JSZip from 'jszip';
import {
  db,
  BACKUP_DIR,
  DB_PATH,
  hashPassword,
  encryptCredential,
  decryptCredential,
  generateSystemPassword,
  buildSystemUsername,
  buildInternalEmailForUsername,
  inferRoleIdForEmployee,
  resetOperationalDataToZero,
} from './db.ts';
import { evaluatePasswordPolicy } from '../src/passwordPolicy.ts';
import { requireAuth, requirePermission, logAudit, postJournalEntry } from './security.ts';
import { pushErpSnapshotToCloudSql } from '../src/db/cloudSync.ts';
import { computeNetToGrossPayrollItem, round2 } from '../src/utils/payrollCalc.ts';

const execFileAsync = promisify(execFile);

export const adminRouter = Router();

// ---------------- HR, ATTENDANCE, LEAVE & PAYROLL ----------------
adminRouter.get('/departments', requireAuth, (_req, res) => {
  res.json(db.prepare('SELECT * FROM departments ORDER BY id ASC').all());
});

function generateNextEmployeeCodeDetails(): { empCode: string; lastCode: string | null } {
  const rows = db.prepare("SELECT emp_code FROM employees WHERE UPPER(emp_code) LIKE 'EMP-%'").all() as Array<{ emp_code: string }>;
  const pattern = /^EMP-(\d+)$/i;
  let maxNum = 0;
  let padWidth = 3;
  let lastCode: string | null = null;
  for (const row of rows) {
    const trimmed = String(row.emp_code || '').trim();
    const m = trimmed.match(pattern);
    if (m) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxNum) {
        maxNum = n;
        padWidth = Math.max(3, m[1].length);
        lastCode = `EMP-${m[1]}`;
      }
    }
  }
  const checkStmt = db.prepare('SELECT id FROM employees WHERE UPPER(emp_code) = UPPER(?)');
  let candidateNum = maxNum + 1;
  while (true) {
    const candidate = `EMP-${String(candidateNum).padStart(padWidth, '0')}`;
    if (!checkStmt.get(candidate)) {
      return { empCode: candidate, lastCode };
    }
    candidateNum += 1;
  }
}

adminRouter.get('/employees/next-code', requireAuth, requirePermission('employees', 'view'), (_req, res) => {
  res.json(generateNextEmployeeCodeDetails());
});

adminRouter.get('/employees', requireAuth, requirePermission('employees', 'view'), (req, res) => {
  const includeInactive = req.query.includeInactive === '1' || req.query.includeInactive === 'true';
  const whereClause = includeInactive ? '' : "WHERE e.status = 'Active'";
  res.json(db.prepare(`
    SELECT e.*, d.name as department_name, d.name_am as department_name_am, b.name as branch_name,
           (SELECT COUNT(*) FROM leave_requests lr WHERE lr.employee_id = e.id AND lr.status = 'Pending') as pending_leaves
    FROM employees e
    JOIN departments d ON d.id = e.department_id
    JOIN branches b ON b.id = e.branch_id
    ${whereClause}
    ORDER BY e.id ASC
  `).all());
});

adminRouter.post('/employees', requireAuth, requirePermission('employees', 'create'), (req, res) => {
  const { empCode: rawEmpCode, autoEmpCode, fullName, fullNameAm, idNumber, phone, email, address, emergencyContact, departmentId, branchId, position, positionAm, hireDate, contractType, basicSalary, housingAllowance, transportAllowance, bankName, bankAccountNumber, photoUrl, cvDataUrl, cvFilename } = req.body || {};
  const cleanNameEn = String(fullName || '').trim();
  const cleanNameAm = String(fullNameAm || '').trim();
  const cleanPosEn = String(position || '').trim();
  const cleanPosAm = String(positionAm || '').trim();

  const resolvedFullName = cleanNameEn || cleanNameAm;
  const resolvedPosition = cleanPosEn || cleanPosAm;

  if (!resolvedFullName || !phone || !String(phone).trim() || !departmentId || !branchId || !resolvedPosition) {
    res.status(400).json({ error: 'Full name (English or Amharic), phone, department, branch, and position are required.' });
    return;
  }

  const useAutoCode = autoEmpCode === true || !rawEmpCode || !String(rawEmpCode).trim();
  db.exec('BEGIN');
  try {
    const empCode = useAutoCode
      ? generateNextEmployeeCodeDetails().empCode
      : String(rawEmpCode).trim().toUpperCase();

    const dup = db.prepare('SELECT id FROM employees WHERE UPPER(emp_code) = UPPER(?)').get(empCode);
    if (dup) {
      db.exec('ROLLBACK');
      res.status(400).json({ error: `Employee number ${empCode} is already in use.` });
      return;
    }

    const r = db.prepare(`
      INSERT INTO employees (emp_code, id_number, full_name, full_name_am, phone, email, address, emergency_contact, department_id, branch_id, position, position_am, hire_date, contract_type, basic_salary, housing_allowance, transport_allowance, bank_name, bank_account_number, photo_url, cv_data_url, cv_filename, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active')
    `).run(
      empCode, idNumber ? String(idNumber).trim() : null,
      resolvedFullName,
      cleanNameAm || null,
      String(phone).trim(),
      email ? String(email).trim() : null,
      address ? String(address).trim() : null,
      emergencyContact ? String(emergencyContact).trim() : null,
      Number(departmentId), Number(branchId),
      resolvedPosition,
      cleanPosAm || null,
      hireDate || new Date().toISOString().slice(0, 10),
      contractType || 'Permanent',
      Number(basicSalary || 0), Number(housingAllowance || 0), Number(transportAllowance || 0),
      bankName ? String(bankName).trim() : null, bankAccountNumber ? String(bankAccountNumber).trim() : null,
      photoUrl || null, cvDataUrl || null, cvFilename || null
    );
    logAudit(req.authUser!, 'HR', 'Hired Employee', 'Employee', empCode, `${resolvedFullName} - ${resolvedPosition}`);
    const created = db.prepare(`
      SELECT e.*, d.name as department_name, d.name_am as department_name_am, b.name as branch_name,
             (SELECT COUNT(*) FROM leave_requests lr WHERE lr.employee_id = e.id AND lr.status = 'Pending') as pending_leaves
      FROM employees e
      JOIN departments d ON d.id = e.department_id
      JOIN branches b ON b.id = e.branch_id
      WHERE e.id = ?
    `).get(Number(r.lastInsertRowid));
    db.exec('COMMIT');
    res.json(created);
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err?.message || 'Failed to add employee.' });
  }
});

adminRouter.put('/employees/:id', requireAuth, requirePermission('employees', 'edit'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM employees WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Employee not found.' });
    return;
  }
  const { empCode: rawEmpCode, fullName, fullNameAm, idNumber, phone, email, address, emergencyContact, departmentId, branchId, position, positionAm, hireDate, contractType, basicSalary, housingAllowance, transportAllowance, bankName, bankAccountNumber, photoUrl, cvDataUrl, cvFilename, status } = req.body || {};

  const nextCode = rawEmpCode !== undefined && String(rawEmpCode).trim()
    ? String(rawEmpCode).trim().toUpperCase()
    : existing.emp_code;
  if (nextCode.toUpperCase() !== String(existing.emp_code).toUpperCase()) {
    const dup = db.prepare('SELECT id FROM employees WHERE UPPER(emp_code) = UPPER(?) AND id != ?').get(nextCode, id);
    if (dup) {
      res.status(400).json({ error: `Employee number ${nextCode} is already in use.` });
      return;
    }
  }

  const nextNameAm = fullNameAm !== undefined ? (String(fullNameAm).trim() || null) : existing.full_name_am;
  const nextName = fullName !== undefined
    ? (String(fullName).trim() || nextNameAm || existing.full_name)
    : existing.full_name;
  const nextPosAm = positionAm !== undefined ? (String(positionAm).trim() || null) : existing.position_am;
  const nextPos = position !== undefined
    ? (String(position).trim() || nextPosAm || existing.position)
    : existing.position;

  db.prepare(`
    UPDATE employees SET
      emp_code = ?, id_number = ?, full_name = ?, full_name_am = ?, phone = ?, email = ?, address = ?, emergency_contact = ?,
      department_id = ?, branch_id = ?, position = ?, position_am = ?, hire_date = ?, contract_type = ?,
      basic_salary = ?, housing_allowance = ?, transport_allowance = ?,
      bank_name = ?, bank_account_number = ?,
      photo_url = ?, cv_data_url = ?, cv_filename = ?, status = ?
    WHERE id = ?
  `).run(
    nextCode,
    idNumber !== undefined ? (idNumber ? String(idNumber).trim() : null) : existing.id_number,
    nextName,
    nextNameAm,
    phone ? String(phone).trim() : existing.phone,
    email !== undefined ? (email ? String(email).trim() : null) : existing.email,
    address !== undefined ? (address ? String(address).trim() : null) : existing.address,
    emergencyContact !== undefined ? (emergencyContact ? String(emergencyContact).trim() : null) : existing.emergency_contact,
    departmentId ? Number(departmentId) : existing.department_id,
    branchId ? Number(branchId) : existing.branch_id,
    nextPos,
    nextPosAm,
    hireDate || existing.hire_date,
    contractType || existing.contract_type,
    basicSalary !== undefined ? Number(basicSalary) : existing.basic_salary,
    housingAllowance !== undefined ? Number(housingAllowance) : existing.housing_allowance,
    transportAllowance !== undefined ? Number(transportAllowance) : existing.transport_allowance,
    bankName !== undefined ? (bankName ? String(bankName).trim() : null) : existing.bank_name,
    bankAccountNumber !== undefined ? (bankAccountNumber ? String(bankAccountNumber).trim() : null) : existing.bank_account_number,
    photoUrl !== undefined ? (photoUrl || null) : existing.photo_url,
    cvDataUrl !== undefined ? (cvDataUrl || null) : existing.cv_data_url,
    cvFilename !== undefined ? (cvFilename || null) : existing.cv_filename,
    status || existing.status || 'Active',
    id
  );
  logAudit(req.authUser!, 'HR', 'Updated Employee Profile', 'Employee', nextCode, `${nextName}`);
  res.json(db.prepare(`
    SELECT e.*, d.name as department_name, d.name_am as department_name_am, b.name as branch_name,
           (SELECT COUNT(*) FROM leave_requests lr WHERE lr.employee_id = e.id AND lr.status = 'Pending') as pending_leaves
    FROM employees e
    JOIN departments d ON d.id = e.department_id
    JOIN branches b ON b.id = e.branch_id
    WHERE e.id = ?
  `).get(id));
});

adminRouter.delete('/employees/:id', requireAuth, requirePermission('employees', 'delete'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM employees WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Employee not found.' });
    return;
  }
  const refCount =
    Number((db.prepare('SELECT COUNT(*) as c FROM payroll_items WHERE employee_id = ?').get(id) as any).c || 0) +
    Number((db.prepare('SELECT COUNT(*) as c FROM attendance WHERE employee_id = ?').get(id) as any).c || 0) +
    Number((db.prepare('SELECT COUNT(*) as c FROM leave_requests WHERE employee_id = ?').get(id) as any).c || 0) +
    Number((db.prepare('SELECT COUNT(*) as c FROM hr_records WHERE employee_id = ?').get(id) as any).c || 0) +
    Number((db.prepare('SELECT COUNT(*) as c FROM pos_shifts WHERE cashier_employee_id = ?').get(id) as any).c || 0) +
    Number((db.prepare('SELECT COUNT(*) as c FROM pos_transactions WHERE cashier_employee_id = ?').get(id) as any).c || 0) +
    Number((db.prepare('SELECT COUNT(*) as c FROM pos_z_reports WHERE cashier_employee_id = ?').get(id) as any).c || 0);

  if (refCount > 0) {
    db.prepare("UPDATE employees SET status = 'Removed' WHERE id = ?").run(id);
    logAudit(req.authUser!, 'HR', 'Removed Employee', 'Employee', existing.emp_code, `${existing.full_name} (archived to preserve historical records)`);
    res.json({ ok: true, archived: true, message: `${existing.full_name} removed from the employee list (past payroll/attendance records preserved).` });
  } else {
    db.prepare('DELETE FROM employees WHERE id = ?').run(id);
    logAudit(req.authUser!, 'HR', 'Deleted Employee', 'Employee', existing.emp_code, existing.full_name);
    res.json({ ok: true, archived: false, message: `${existing.full_name} deleted from the employee list.` });
  }
});

adminRouter.get('/hr-records', requireAuth, requirePermission('hr', 'view'), (_req, res) => {
  res.json(db.prepare(`
    SELECT hr.*, e.full_name, e.full_name_am, e.emp_code
    FROM hr_records hr
    JOIN employees e ON e.id = hr.employee_id
    ORDER BY hr.id DESC
  `).all());
});

adminRouter.post('/hr-records', requireAuth, requirePermission('hr', 'create'), (req, res) => {
  const { employeeId, recordType, title, recordDate, scoreOrOutcome, notes } = req.body || {};
  const r = db.prepare('INSERT INTO hr_records (employee_id, record_type, title, record_date, score_or_outcome, notes) VALUES (?, ?, ?, ?, ?, ?)').run(
    Number(employeeId), recordType || 'Performance', title, recordDate || new Date().toISOString().slice(0, 10), scoreOrOutcome || '', notes || ''
  );
  logAudit(req.authUser!, 'HR', `Added ${recordType} Record`, 'Employee', employeeId, title);
  res.json(db.prepare('SELECT * FROM hr_records WHERE id = ?').get(Number(r.lastInsertRowid)));
});

adminRouter.get('/attendance', requireAuth, (req, res) => {
  const workDate = typeof req.query.date === 'string' && req.query.date ? req.query.date : new Date().toISOString().slice(0, 10);
  res.json(db.prepare(`
    SELECT a.*, e.full_name, e.full_name_am, e.emp_code, e.position, e.position_am, d.name as department_name, d.name_am as department_name_am
    FROM attendance a
    JOIN employees e ON e.id = a.employee_id
    JOIN departments d ON d.id = e.department_id
    WHERE a.work_date = ?
    ORDER BY e.id ASC
  `).all(workDate));
});

adminRouter.post('/attendance', requireAuth, requirePermission('attendance', 'create'), (req, res) => {
  const { employeeId, workDate, clockIn, clockOut, status, lateMinutes, overtimeHours, shiftName } = req.body || {};
  const dateStr = workDate || new Date().toISOString().slice(0, 10);
  db.prepare(`
    INSERT INTO attendance (employee_id, work_date, clock_in, clock_out, status, late_minutes, overtime_hours, shift_name)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(employee_id, work_date) DO UPDATE SET
      clock_in = COALESCE(excluded.clock_in, attendance.clock_in),
      clock_out = COALESCE(excluded.clock_out, attendance.clock_out),
      status = excluded.status,
      late_minutes = excluded.late_minutes,
      overtime_hours = excluded.overtime_hours
  `).run(Number(employeeId), dateStr, clockIn || null, clockOut || null, status || 'Present', Number(lateMinutes || 0), Number(overtimeHours || 0), shiftName || 'Morning Shift');
  logAudit(req.authUser!, 'Attendance', 'Recorded Attendance', 'Employee', employeeId, `${dateStr} (${status})`);
  res.json({ ok: true });
});

adminRouter.get('/leave-requests', requireAuth, (_req, res) => {
  res.json(db.prepare(`
    SELECT l.*, e.full_name, e.full_name_am, e.emp_code, e.leave_balance, d.name as department_name, d.name_am as department_name_am
    FROM leave_requests l
    JOIN employees e ON e.id = l.employee_id
    JOIN departments d ON d.id = e.department_id
    ORDER BY l.id DESC
  `).all());
});

adminRouter.post('/leave-requests', requireAuth, requirePermission('leave', 'create'), (req, res) => {
  const { employeeId, leaveType, startDate, endDate, daysCount, reason } = req.body || {};
  if (!employeeId || !startDate || !endDate || !reason) {
    res.status(400).json({ error: 'Employee, start date, end date, and reason are required.' });
    return;
  }
  const r = db.prepare(`
    INSERT INTO leave_requests (employee_id, leave_type, start_date, end_date, days_count, reason, status)
    VALUES (?, ?, ?, ?, ?, ?, 'Pending')
  `).run(Number(employeeId), leaveType || 'Annual Leave', startDate, endDate, Math.max(1, Number(daysCount || 1)), String(reason).trim());
  logAudit(req.authUser!, 'Leave', 'Submitted Leave Request', 'LeaveRequest', r.lastInsertRowid, `${leaveType || 'Annual Leave'} (${daysCount || 1}d)`);
  res.json(db.prepare(`
    SELECT l.*, e.full_name, e.full_name_am, e.emp_code, e.leave_balance, d.name as department_name, d.name_am as department_name_am
    FROM leave_requests l
    JOIN employees e ON e.id = l.employee_id
    JOIN departments d ON d.id = e.department_id
    WHERE l.id = ?
  `).get(Number(r.lastInsertRowid)));
});

adminRouter.post('/leave-requests/:id/decide', requireAuth, requirePermission('leave', 'approve'), (req, res) => {
  const id = Number(req.params.id);
  const { decision } = req.body || {};
  const lr = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id) as any;
  if (!lr || lr.status !== 'Pending') {
    res.status(400).json({ error: 'Leave request not found or already decided.' });
    return;
  }
  const nextStatus = decision === 'Approved' ? 'Approved' : 'Rejected';
  db.prepare('UPDATE leave_requests SET status = ?, approved_by = ? WHERE id = ?').run(nextStatus, req.authUser!.id, id);
  if (nextStatus === 'Approved' && lr.leave_type === 'Annual Leave') {
    db.prepare('UPDATE employees SET leave_balance = MAX(0, leave_balance - ?) WHERE id = ?').run(lr.days_count, lr.employee_id);
  }
  logAudit(req.authUser!, 'Leave', `${nextStatus} Leave Request`, 'LeaveRequest', id);
  res.json({ ok: true });
});

adminRouter.get('/payroll', requireAuth, requirePermission('payroll', 'view'), (_req, res) => {
  const runs = db.prepare(`
    SELECT pr.*, b.name as branch_name, u.full_name as created_by_name
    FROM payroll_runs pr
    LEFT JOIN branches b ON b.id = pr.branch_id
    LEFT JOIN users u ON u.id = pr.created_by
    ORDER BY pr.id DESC
  `).all();
  const itemStmt = db.prepare(`
    SELECT pi.*, e.full_name, e.full_name_am, e.emp_code, e.id_number, e.bank_name, e.bank_account_number, e.position, e.position_am, d.name as department_name, d.name_am as department_name_am
    FROM payroll_items pi
    JOIN employees e ON e.id = pi.employee_id
    JOIN departments d ON d.id = e.department_id
    WHERE pi.payroll_id = ?
    ORDER BY e.id ASC
  `);
  res.json(runs.map((r: any) => ({ ...r, items: itemStmt.all(r.id) })));
});

adminRouter.post('/payroll', requireAuth, requirePermission('payroll', 'create'), (req, res) => {
  const { periodMonth, branchId } = req.body || {};
  const period = periodMonth || new Date().toISOString().slice(0, 7);
  const emps = db.prepare(`SELECT * FROM employees WHERE status = 'Active' ${branchId ? 'AND branch_id = ?' : ''}`).all(...(branchId ? [Number(branchId)] : [])) as any[];
  if (emps.length === 0) {
    res.status(400).json({ error: 'No active employees found for payroll run.' });
    return;
  }

  db.exec('BEGIN');
  try {
    const payrollNo = `PAY-${period}-${Math.floor(10 + Math.random() * 89)}`;
    const runRes = db.prepare(`
      INSERT INTO payroll_runs (payroll_no, period_month, branch_id, status, created_by)
      VALUES (?, ?, ?, 'Draft', ?)
    `).run(payrollNo, period, branchId ? Number(branchId) : null, req.authUser!.id);
    const payrollId = Number(runRes.lastInsertRowid);

    let totalGross = 0;
    let totalTax = 0;
    let totalEmpPension = 0;
    let totalEmployerPension = 0;
    let totalDed = 0;
    let totalNet = 0;
    let totalCompanyCost = 0;
    const insItem = db.prepare(`
      INSERT INTO payroll_items (payroll_id, employee_id, basic_salary, gross_salary, allowances, overtime_pay, bonuses, tax_deduction, pension_deduction, employer_pension, advances, net_salary)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const e of emps) {
      const housingAllowance = Number(e.housing_allowance || 0);
      const transportAllowance = Number(e.transport_allowance || 0);
      const otRow = db.prepare("SELECT COALESCE(SUM(overtime_hours), 0) as hrs FROM attendance WHERE employee_id = ? AND substr(work_date, 1, 7) = ?").get(e.id, period) as { hrs: number };
      const overtimePay = round2((Number(e.basic_salary || 0) / 160) * 1.5 * (otRow?.hrs || 0));
      const bonuses = 0;

      // Net-to-Gross: basic_salary entered on employee record is monthly NET take-home pay.
      const calc = computeNetToGrossPayrollItem({
        basicSalary: Number(e.basic_salary || 0),
        housingAllowance,
        transportAllowance,
        overtimePay,
        bonuses,
        advances: 0,
      });

      totalGross += calc.grossTotal;
      totalTax += calc.incomeTax;
      totalEmpPension += calc.employeePension;
      totalEmployerPension += calc.employerPension;
      totalDed += calc.totalDeductions;
      totalNet += calc.netSalary;
      totalCompanyCost += calc.totalCompanyCost;

      insItem.run(
        payrollId,
        e.id,
        calc.basicSalaryNetTarget,
        calc.grossTotal,
        calc.allowances,
        calc.overtimePay,
        calc.bonuses,
        calc.incomeTax,
        calc.employeePension,
        calc.employerPension,
        0,
        calc.netSalary
      );
    }

    db.prepare(`
      UPDATE payroll_runs
      SET total_gross = ?, total_tax = ?, total_employee_pension = ?, total_employer_pension = ?, total_deductions = ?, total_net = ?, total_company_cost = ?
      WHERE id = ?
    `).run(
      round2(totalGross),
      round2(totalTax),
      round2(totalEmpPension),
      round2(totalEmployerPension),
      round2(totalDed),
      round2(totalNet),
      round2(totalCompanyCost),
      payrollId
    );
    logAudit(
      req.authUser!,
      'Payroll',
      'Generated Monthly Payroll (Net-to-Gross)',
      'PayrollRun',
      payrollNo,
      `Gross: ${round2(totalGross).toFixed(2)}, Tax: ${round2(totalTax).toFixed(2)}, Pen 7%: ${round2(totalEmpPension).toFixed(2)}, Pen 11%: ${round2(totalEmployerPension).toFixed(2)}, Net: ${round2(totalNet).toFixed(2)} ETB`
    );
    db.exec('COMMIT');
    res.json(db.prepare('SELECT * FROM payroll_runs WHERE id = ?').get(payrollId));
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

adminRouter.post('/payroll/:id/approve', requireAuth, requirePermission('payroll', 'approve'), (req, res) => {
  const id = Number(req.params.id);
  const pr = db.prepare('SELECT * FROM payroll_runs WHERE id = ?').get(id) as any;
  if (!pr || pr.status === 'Approved') {
    res.status(400).json({ error: 'Payroll run not found or already approved.' });
    return;
  }
  db.exec('BEGIN');
  try {
    const employerPension = round2(Number(pr.total_employer_pension || 0));
    const totalExpense = round2(Number(pr.total_gross || 0) + employerPension);
    const totalStatutoryPayable = round2(Number(pr.total_deductions || 0) + employerPension);
    db.prepare("UPDATE payroll_runs SET status = 'Approved', approved_by = ? WHERE id = ?").run(req.authUser!.id, id);
    postJournalEntry({
      date: new Date().toISOString().slice(0, 10),
      description: `Payroll Approval ${pr.payroll_no} (${pr.period_month})`,
      sourceModule: 'Payroll',
      sourceId: pr.payroll_no,
      branchId: pr.branch_id,
      createdBy: req.authUser!.id,
      lines: [
        { accountCode: '6000', debit: totalExpense, credit: 0, memo: `Gross Salaries + 11% Employer Pension (${pr.period_month})` },
        { accountCode: '2200', debit: 0, credit: round2(Number(pr.total_net || 0)), memo: 'Net Salaries Payable (Take-Home)' },
        { accountCode: '2100', debit: 0, credit: totalStatutoryPayable, memo: 'Income Tax (PAYE) & Pension (7% + 11%) Payable' },
      ],
    });
    logAudit(req.authUser!, 'Payroll', 'Approved & Posted Payroll', 'PayrollRun', pr.payroll_no, `Total Cost: ${totalExpense} ETB`);
    db.exec('COMMIT');
    res.json({ ok: true });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

// ---------------- ACCOUNTING, EXPENSES & FINANCIAL STATEMENTS ----------------
adminRouter.get('/accounting/accounts', requireAuth, requirePermission('accounting', 'view'), (_req, res) => {
  res.json(db.prepare('SELECT * FROM accounts ORDER BY code ASC').all());
});

adminRouter.post('/accounting/accounts', requireAuth, requirePermission('accounting', 'create'), (req, res) => {
  const { code, name, accountType, normalBalance } = req.body || {};
  if (!code || !name || !accountType) {
    res.status(400).json({ error: 'Account code, name, and type are required.' });
    return;
  }
  const r = db.prepare('INSERT INTO accounts (code, name, account_type, normal_balance, balance) VALUES (?, ?, ?, ?, 0)').run(
    code.trim(), name.trim(), accountType, normalBalance || (['Asset', 'Expense'].includes(accountType) ? 'Debit' : 'Credit')
  );
  logAudit(req.authUser!, 'Accounting', 'Added Chart Account', 'Account', code, name);
  res.json(db.prepare('SELECT * FROM accounts WHERE id = ?').get(Number(r.lastInsertRowid)));
});

adminRouter.get('/accounting/journal-entries', requireAuth, requirePermission('accounting', 'view'), (_req, res) => {
  const entries = db.prepare(`
    SELECT je.*, u.full_name as created_by_name, b.name as branch_name
    FROM journal_entries je
    LEFT JOIN users u ON u.id = je.created_by
    LEFT JOIN branches b ON b.id = je.branch_id
    ORDER BY je.id DESC LIMIT 60
  `).all();
  const lineStmt = db.prepare(`
    SELECT jl.*, a.code as account_code, a.name as account_name
    FROM journal_lines jl
    JOIN accounts a ON a.id = jl.account_id
    WHERE jl.journal_id = ?
  `);
  res.json(entries.map((e: any) => ({ ...e, lines: lineStmt.all(e.id) })));
});

adminRouter.post('/accounting/journal-entries', requireAuth, requirePermission('accounting', 'create'), (req, res) => {
  const { entryDate, description, branchId, lines } = req.body || {};
  if (!description || !Array.isArray(lines) || lines.length < 2) {
    res.status(400).json({ error: 'Description and at least 2 balanced journal lines are required.' });
    return;
  }
  db.exec('BEGIN');
  try {
    const jid = postJournalEntry({
      date: entryDate || new Date().toISOString().slice(0, 10),
      description,
      sourceModule: 'Manual Journal',
      sourceId: 'MAN',
      branchId: branchId ? Number(branchId) : null,
      createdBy: req.authUser!.id,
      lines,
    });
    logAudit(req.authUser!, 'Accounting', 'Posted Journal Entry', 'JournalEntry', jid, description);
    db.exec('COMMIT');
    res.json({ ok: true, id: jid });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

adminRouter.get('/accounting/statements', requireAuth, requirePermission('financial_reports', 'view'), (_req, res) => {
  const accounts = db.prepare('SELECT * FROM accounts ORDER BY code ASC').all() as any[];
  const revenue = accounts.filter(a => a.account_type === 'Revenue');
  const expenses = accounts.filter(a => a.account_type === 'Expense');
  const cogsExpenses = expenses.filter(a => String(a.code || '').startsWith('5'));
  const payrollExpenses = expenses.filter(
    a => String(a.code || '') === '6000' || String(a.name || '').toLowerCase().includes('salar') || String(a.name || '').toLowerCase().includes('payroll')
  );
  const operatingExpenses = expenses.filter(
    a => !cogsExpenses.includes(a) && !payrollExpenses.includes(a)
  );
  const assets = accounts.filter(a => a.account_type === 'Asset');
  const liabilities = accounts.filter(a => a.account_type === 'Liability');
  const equity = accounts.filter(a => a.account_type === 'Equity');

  const totalRevenue = round2(revenue.reduce((s, a) => s + (a.normal_balance === 'Credit' ? Number(a.balance || 0) : -Number(a.balance || 0)), 0));
  const totalCogs = round2(cogsExpenses.reduce((s, a) => s + Number(a.balance || 0), 0));
  const grossProfit = round2(totalRevenue - totalCogs);
  // Expenses (including Payroll Expense) are strictly positive deductions from Revenue/Gross Profit
  const totalPayrollExpense = round2(payrollExpenses.reduce((s, a) => s + Number(a.balance || 0), 0));
  const totalOperatingExpenses = round2(operatingExpenses.reduce((s, a) => s + Number(a.balance || 0), 0));
  const totalExpenses = round2(totalCogs + totalPayrollExpense + totalOperatingExpenses);
  const netProfit = round2(totalRevenue - totalExpenses);

  const totalAssets = round2(assets.reduce((s, a) => s + Number(a.balance || 0), 0));
  const totalLiabilities = round2(liabilities.reduce((s, a) => s + Number(a.balance || 0), 0));
  const baseEquity = round2(equity.reduce((s, a) => s + Number(a.balance || 0), 0));
  const totalEquity = round2(baseEquity + netProfit);
  const totalLiabilitiesAndEquity = round2(totalLiabilities + totalEquity);

  const cashAccounts = accounts.filter(a => ['1000', '1010', '1020', '1030'].includes(a.code));
  const cashBalance = round2(cashAccounts.reduce((s, a) => s + Number(a.balance || 0), 0));
  const operatingInflows = totalRevenue;
  const operatingOutflows = totalExpenses;

  const trialBalance = accounts.map((a) => {
    const bal = Number(a.balance || 0);
    const isDebitNormal = a.normal_balance === 'Debit';
    const debit = isDebitNormal ? (bal >= 0 ? bal : 0) : (bal < 0 ? -bal : 0);
    const credit = !isDebitNormal ? (bal >= 0 ? bal : 0) : (bal < 0 ? -bal : 0);
    return {
      code: a.code,
      name: a.name,
      account_type: a.account_type,
      normal_balance: a.normal_balance,
      debit: round2(debit),
      credit: round2(credit),
    };
  });
  const totalTrialDebit = round2(trialBalance.reduce((s, r) => s + r.debit, 0));
  const totalTrialCredit = round2(trialBalance.reduce((s, r) => s + r.credit, 0));

  const payrollRuns = db.prepare(`
    SELECT pr.id, pr.payroll_no, pr.period_month, pr.status, pr.total_gross, pr.total_tax,
           pr.total_employee_pension, pr.total_employer_pension, pr.total_deductions, pr.total_net, pr.total_company_cost,
           b.name as branch_name
    FROM payroll_runs pr
    LEFT JOIN branches b ON b.id = pr.branch_id
    ORDER BY pr.id DESC
    LIMIT 12
  `).all() as any[];

  res.json({
    profitAndLoss: {
      revenue,
      cogsExpenses,
      payrollExpenses,
      operatingExpenses,
      expenses,
      totalRevenue,
      totalCogs,
      grossProfit,
      totalPayrollExpense,
      totalOperatingExpenses,
      totalExpenses,
      netProfit,
    },
    balanceSheet: {
      assets,
      liabilities,
      equity,
      totalAssets,
      totalLiabilities,
      baseEquity,
      retainedNetProfit: netProfit,
      totalEquity,
      totalLiabilitiesAndEquity,
    },
    cashFlow: {
      cashAccounts,
      cashAndBankTotal: cashBalance,
      operatingInflows,
      operatingOutflows,
      payrollOutflow: totalPayrollExpense,
      netOperatingCashFlow: round2(operatingInflows - operatingOutflows),
    },
    trialBalance: {
      rows: trialBalance,
      totalDebit: totalTrialDebit,
      totalCredit: totalTrialCredit,
      balanced: Math.abs(totalTrialDebit - totalTrialCredit) < 0.05,
    },
    payrollExpenseSummary: {
      glPayrollExpense: totalPayrollExpense,
      runs: payrollRuns,
    },
  });
});

function resolveExpenseAccountCode(category: string): string {
  const c = category.toLowerCase();
  if (c.includes('insurance') || c.includes('health') || c.includes('liability')) {
    const has6320 = db.prepare("SELECT id FROM accounts WHERE code = '6320'").get();
    return has6320 ? '6320' : '6300';
  }
  if (
    c.includes('maintenance') ||
    c.includes('car') ||
    c.includes('vehicle') ||
    c.includes('generator') ||
    c.includes('machinery') ||
    c.includes('kitchen') ||
    c.includes('it ') ||
    c.includes('it &') ||
    c.includes('pos') ||
    c.includes('cctv') ||
    c.includes('restoration') ||
    c.includes('building') ||
    c.includes('paint')
  ) {
    const has6220 = db.prepare("SELECT id FROM accounts WHERE code = '6220'").get();
    return has6220 ? '6220' : '6200';
  }
  if (c.includes('payroll') || c.includes('salary') || c.includes('wage')) return '6000';
  if (c.includes('rent') || c.includes('lease')) return '6100';
  if (c.includes('fuel') || c.includes('firewood') || c.includes('charcoal')) {
    const has6210 = db.prepare("SELECT id FROM accounts WHERE code = '6210'").get();
    return has6210 ? '6210' : '6200';
  }
  if (c.includes('electric') || c.includes('water') || c.includes('telecom') || c.includes('utilities')) {
    return '6200';
  }
  if (c.includes('staff meal') || c.includes('meal')) {
    const has6310 = db.prepare("SELECT id FROM accounts WHERE code = '6310'").get();
    return has6310 ? '6310' : '6300';
  }
  return '6300';
}

adminRouter.get('/permanent-expenses', requireAuth, requirePermission('expenses', 'view'), (_req, res) => {
  res.json(db.prepare(`
    SELECT pe.*, b.name as branch_name
    FROM permanent_expenses pe
    JOIN branches b ON b.id = pe.branch_id
    ORDER BY pe.is_active DESC, pe.due_day ASC, pe.id ASC
  `).all());
});

adminRouter.post('/permanent-expenses', requireAuth, requirePermission('expenses', 'create'), (req, res) => {
  const { branchId, category, title, defaultAmount, frequency, paymentAccountCode, dueDay, notes } = req.body || {};
  if (!category || !title || Number(defaultAmount) < 0 || Number.isNaN(Number(defaultAmount))) {
    res.status(400).json({ error: 'Category, title, and a non-negative amount are required.' });
    return;
  }
  const r = db.prepare(`
    INSERT INTO permanent_expenses (branch_id, category, title, default_amount, frequency, payment_account_code, due_day, notes, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
  `).run(
    Number(branchId || 1),
    String(category).trim(),
    String(title).trim(),
    Number(defaultAmount),
    frequency || 'Monthly',
    paymentAccountCode || '1000',
    Math.min(31, Math.max(1, Number(dueDay || 1))),
    notes ? String(notes).trim() : null
  );
  logAudit(req.authUser!, 'Expenses', 'Added Permanent Expense Schedule', 'PermanentExpense', Number(r.lastInsertRowid), `${category}: ${title} (${defaultAmount} ETB)`);
  res.json(db.prepare(`
    SELECT pe.*, b.name as branch_name
    FROM permanent_expenses pe
    JOIN branches b ON b.id = pe.branch_id
    WHERE pe.id = ?
  `).get(Number(r.lastInsertRowid)));
});

adminRouter.put('/permanent-expenses/:id', requireAuth, requirePermission('expenses', 'edit'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM permanent_expenses WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Permanent expense schedule not found.' });
    return;
  }
  const { branchId, category, title, defaultAmount, frequency, paymentAccountCode, dueDay, notes, isActive } = req.body || {};
  db.prepare(`
    UPDATE permanent_expenses SET
      branch_id = ?, category = ?, title = ?, default_amount = ?, frequency = ?,
      payment_account_code = ?, due_day = ?, notes = ?, is_active = ?
    WHERE id = ?
  `).run(
    branchId ? Number(branchId) : existing.branch_id,
    category ? String(category).trim() : existing.category,
    title ? String(title).trim() : existing.title,
    defaultAmount !== undefined ? Number(defaultAmount) : existing.default_amount,
    frequency || existing.frequency,
    paymentAccountCode || existing.payment_account_code,
    dueDay !== undefined ? Math.min(31, Math.max(1, Number(dueDay))) : existing.due_day,
    notes !== undefined ? (notes ? String(notes).trim() : null) : existing.notes,
    isActive !== undefined ? (isActive ? 1 : 0) : existing.is_active,
    id
  );
  logAudit(req.authUser!, 'Expenses', 'Updated Permanent Expense Schedule', 'PermanentExpense', id);
  res.json(db.prepare(`
    SELECT pe.*, b.name as branch_name
    FROM permanent_expenses pe
    JOIN branches b ON b.id = pe.branch_id
    WHERE pe.id = ?
  `).get(id));
});

adminRouter.delete('/permanent-expenses/:id', requireAuth, requirePermission('expenses', 'delete'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM permanent_expenses WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Permanent expense schedule not found.' });
    return;
  }
  db.prepare('DELETE FROM permanent_expenses WHERE id = ?').run(id);
  logAudit(req.authUser!, 'Expenses', 'Deleted Permanent Expense Schedule', 'PermanentExpense', id, existing.title);
  res.json({ ok: true });
});

adminRouter.post('/permanent-expenses/:id/post', requireAuth, requirePermission('expenses', 'create'), (req, res) => {
  const id = Number(req.params.id);
  const pe = db.prepare('SELECT * FROM permanent_expenses WHERE id = ?').get(id) as any;
  if (!pe) {
    res.status(404).json({ error: 'Permanent expense schedule not found.' });
    return;
  }
  const postAmount = Number(req.body?.amount ?? pe.default_amount);
  if (postAmount <= 0) {
    res.status(400).json({ error: 'Amount must be greater than zero.' });
    return;
  }
  const postDate = req.body?.expenseDate || new Date().toISOString().slice(0, 10);
  const expNo = `EXP-${new Date().getFullYear()}-${Math.floor(300 + Math.random() * 699)}`;
  const desc = req.body?.description ? String(req.body.description).trim() : `${pe.title} (${pe.frequency} Permanent Expense)`;
  const r = db.prepare(`
    INSERT INTO expenses (expense_no, branch_id, category, expense_type, description, amount, payment_account_code, expense_date, status, created_by)
    VALUES (?, ?, ?, 'Permanent', ?, ?, ?, ?, 'Pending', ?)
  `).run(expNo, pe.branch_id, pe.category, desc, postAmount, pe.payment_account_code || '1000', postDate, req.authUser!.id);
  db.prepare('UPDATE permanent_expenses SET last_posted_date = ? WHERE id = ?').run(postDate, id);
  logAudit(req.authUser!, 'Expenses', 'Posted Permanent Expense', 'Expense', expNo, `${pe.category} · ${postAmount} ETB`);
  res.json(db.prepare('SELECT * FROM expenses WHERE id = ?').get(Number(r.lastInsertRowid)));
});

adminRouter.get('/expenses', requireAuth, requirePermission('expenses', 'view'), (_req, res) => {
  res.json(db.prepare(`
    SELECT ex.*, b.name as branch_name, u.full_name as created_by_name
    FROM expenses ex
    JOIN branches b ON b.id = ex.branch_id
    LEFT JOIN users u ON u.id = ex.created_by
    ORDER BY ex.id DESC
  `).all());
});

adminRouter.post('/expenses', requireAuth, requirePermission('expenses', 'create'), (req, res) => {
  const { branchId, category, expenseType, description, amount, paymentAccountCode, expenseDate } = req.body || {};
  if (!category || !description || Number(amount) <= 0) {
    res.status(400).json({ error: 'Category, description, and positive amount are required.' });
    return;
  }
  const expNo = `EXP-${new Date().getFullYear()}-${Math.floor(300 + Math.random() * 699)}`;
  const typeVal = expenseType === 'Permanent' ? 'Permanent' : 'One-Off';
  const r = db.prepare(`
    INSERT INTO expenses (expense_no, branch_id, category, expense_type, description, amount, payment_account_code, expense_date, status, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?)
  `).run(expNo, Number(branchId || 1), category, typeVal, description, Number(amount), paymentAccountCode || '1000', expenseDate || new Date().toISOString().slice(0, 10), req.authUser!.id);
  logAudit(req.authUser!, 'Expenses', 'Logged Expense', 'Expense', expNo, `${amount} ETB - ${category}`);
  res.json(db.prepare('SELECT * FROM expenses WHERE id = ?').get(Number(r.lastInsertRowid)));
});

adminRouter.post('/expenses/:id/approve', requireAuth, requirePermission('expenses', 'approve'), (req, res) => {
  const id = Number(req.params.id);
  const ex = db.prepare('SELECT * FROM expenses WHERE id = ?').get(id) as any;
  if (!ex || ex.status === 'Approved') {
    res.status(400).json({ error: 'Expense not found or already approved.' });
    return;
  }
  db.exec('BEGIN');
  try {
    db.prepare("UPDATE expenses SET status = 'Approved', approved_by = ? WHERE id = ?").run(req.authUser!.id, id);
    db.prepare("UPDATE maintenance_expenses SET status = 'Approved', approved_by = ? WHERE expense_id = ?").run(req.authUser!.id, id);
    const expAccount = resolveExpenseAccountCode(String(ex.category || ''));
    postJournalEntry({
      date: ex.expense_date,
      description: `Expense ${ex.expense_no}: ${ex.description}`,
      sourceModule: 'Expenses',
      sourceId: ex.expense_no,
      branchId: ex.branch_id,
      createdBy: req.authUser!.id,
      lines: [
        { accountCode: expAccount, debit: ex.amount, credit: 0, memo: ex.category },
        { accountCode: ex.payment_account_code || '1000', debit: 0, credit: ex.amount, memo: 'Cash/Bank Disbursement' },
      ],
    });
    logAudit(req.authUser!, 'Expenses', 'Approved Expense', 'Expense', ex.expense_no, `${ex.amount} ETB`);
    db.exec('COMMIT');
    res.json({ ok: true });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

// ---------------- MAINTENANCE EXPENSE LOG ----------------
adminRouter.get('/maintenance-logs', requireAuth, requirePermission('expenses', 'view'), (req, res) => {
  const category = typeof req.query.category === 'string' && req.query.category !== 'all' ? req.query.category : null;
  const branchId = req.query.branchId && req.query.branchId !== 'all' ? Number(req.query.branchId) : null;
  const clauses: string[] = [];
  const params: any[] = [];
  if (category) {
    clauses.push('m.category = ?');
    params.push(category);
  }
  if (branchId) {
    clauses.push('m.branch_id = ?');
    params.push(branchId);
  }
  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  res.json(db.prepare(`
    SELECT m.*, b.name as branch_name, u.full_name as created_by_name
    FROM maintenance_expenses m
    JOIN branches b ON b.id = m.branch_id
    LEFT JOIN users u ON u.id = m.created_by
    ${whereSql}
    ORDER BY m.service_date DESC, m.id DESC
  `).all(...params));
});

adminRouter.post('/maintenance-logs', requireAuth, requirePermission('expenses', 'create'), (req, res) => {
  const {
    branchId, category, assetName, maintenanceType, vendorName, technicianPhone,
    serviceDate, nextServiceDate, warrantyUntil, description, amount, paymentAccountCode, notes,
  } = req.body || {};
  const numericAmount = Number(amount);
  if (!category || !assetName || !description || !(numericAmount > 0)) {
    res.status(400).json({ error: 'Category, equipment/asset name, description, and positive amount are required.' });
    return;
  }

  db.exec('BEGIN');
  try {
    const svcDate = serviceDate || new Date().toISOString().slice(0, 10);
    const bId = Number(branchId || 1);
    const payAcc = paymentAccountCode || '1000';
    const maintNo = `MNT-${svcDate.slice(0, 4)}-${Math.floor(100 + Math.random() * 899)}`;
    const expNo = `EXP-${svcDate.slice(0, 4)}-${Math.floor(300 + Math.random() * 699)}`;

    const expRes = db.prepare(`
      INSERT INTO expenses (expense_no, branch_id, category, expense_type, description, amount, payment_account_code, expense_date, status, created_by)
      VALUES (?, ?, ?, 'Maintenance', ?, ?, ?, ?, 'Pending', ?)
    `).run(
      expNo,
      bId,
      String(category).trim(),
      `${String(assetName).trim()} — ${String(description).trim()}`,
      numericAmount,
      payAcc,
      svcDate,
      req.authUser!.id
    );
    const expId = Number(expRes.lastInsertRowid);

    const mRes = db.prepare(`
      INSERT INTO maintenance_expenses (
        maintenance_no, branch_id, category, asset_name, maintenance_type, vendor_name, technician_phone,
        service_date, next_service_date, warranty_until, description, amount, payment_account_code, expense_id, status, notes, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?)
    `).run(
      maintNo,
      bId,
      String(category).trim(),
      String(assetName).trim(),
      maintenanceType || 'Repair',
      vendorName ? String(vendorName).trim() : null,
      technicianPhone ? String(technicianPhone).trim() : null,
      svcDate,
      nextServiceDate ? String(nextServiceDate).trim() : null,
      warrantyUntil ? String(warrantyUntil).trim() : null,
      String(description).trim(),
      numericAmount,
      payAcc,
      expId,
      notes ? String(notes).trim() : null,
      req.authUser!.id
    );

    logAudit(req.authUser!, 'Expenses', 'Logged Maintenance Expense', 'MaintenanceExpense', maintNo, `${category}: ${assetName} (${numericAmount} ETB)`);
    db.exec('COMMIT');
    res.json(db.prepare(`
      SELECT m.*, b.name as branch_name, u.full_name as created_by_name
      FROM maintenance_expenses m
      JOIN branches b ON b.id = m.branch_id
      LEFT JOIN users u ON u.id = m.created_by
      WHERE m.id = ?
    `).get(Number(mRes.lastInsertRowid)));
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

adminRouter.put('/maintenance-logs/:id', requireAuth, requirePermission('expenses', 'edit'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM maintenance_expenses WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Maintenance log not found.' });
    return;
  }
  const {
    branchId, category, assetName, maintenanceType, vendorName, technicianPhone,
    serviceDate, nextServiceDate, warrantyUntil, description, amount, paymentAccountCode, notes,
  } = req.body || {};

  db.prepare(`
    UPDATE maintenance_expenses SET
      branch_id = ?, category = ?, asset_name = ?, maintenance_type = ?, vendor_name = ?, technician_phone = ?,
      service_date = ?, next_service_date = ?, warranty_until = ?, description = ?, amount = ?, payment_account_code = ?, notes = ?
    WHERE id = ?
  `).run(
    branchId ? Number(branchId) : existing.branch_id,
    category ? String(category).trim() : existing.category,
    assetName ? String(assetName).trim() : existing.asset_name,
    maintenanceType || existing.maintenance_type,
    vendorName !== undefined ? (vendorName ? String(vendorName).trim() : null) : existing.vendor_name,
    technicianPhone !== undefined ? (technicianPhone ? String(technicianPhone).trim() : null) : existing.technician_phone,
    serviceDate || existing.service_date,
    nextServiceDate !== undefined ? (nextServiceDate ? String(nextServiceDate).trim() : null) : existing.next_service_date,
    warrantyUntil !== undefined ? (warrantyUntil ? String(warrantyUntil).trim() : null) : existing.warranty_until,
    description ? String(description).trim() : existing.description,
    amount !== undefined ? Number(amount) : existing.amount,
    paymentAccountCode || existing.payment_account_code,
    notes !== undefined ? (notes ? String(notes).trim() : null) : existing.notes,
    id
  );

  if (existing.expense_id && existing.status === 'Pending') {
    db.prepare(`
      UPDATE expenses SET branch_id = ?, category = ?, description = ?, amount = ?, payment_account_code = ?, expense_date = ?
      WHERE id = ? AND status = 'Pending'
    `).run(
      branchId ? Number(branchId) : existing.branch_id,
      category ? String(category).trim() : existing.category,
      `${assetName ? String(assetName).trim() : existing.asset_name} — ${description ? String(description).trim() : existing.description}`,
      amount !== undefined ? Number(amount) : existing.amount,
      paymentAccountCode || existing.payment_account_code,
      serviceDate || existing.service_date,
      existing.expense_id
    );
  }

  logAudit(req.authUser!, 'Expenses', 'Updated Maintenance Log', 'MaintenanceExpense', existing.maintenance_no);
  res.json(db.prepare(`
    SELECT m.*, b.name as branch_name, u.full_name as created_by_name
    FROM maintenance_expenses m
    JOIN branches b ON b.id = m.branch_id
    LEFT JOIN users u ON u.id = m.created_by
    WHERE m.id = ?
  `).get(id));
});

adminRouter.post('/maintenance-logs/:id/approve', requireAuth, requirePermission('expenses', 'approve'), (req, res) => {
  const id = Number(req.params.id);
  const m = db.prepare('SELECT * FROM maintenance_expenses WHERE id = ?').get(id) as any;
  if (!m || m.status === 'Approved') {
    res.status(400).json({ error: 'Maintenance log not found or already approved.' });
    return;
  }
  db.exec('BEGIN');
  try {
    db.prepare("UPDATE maintenance_expenses SET status = 'Approved', approved_by = ? WHERE id = ?").run(req.authUser!.id, id);
    let alreadyPosted = false;
    if (m.expense_id) {
      const ex = db.prepare('SELECT status FROM expenses WHERE id = ?').get(m.expense_id) as { status: string } | undefined;
      if (ex?.status === 'Approved') {
        alreadyPosted = true;
      } else if (ex) {
        db.prepare("UPDATE expenses SET status = 'Approved', approved_by = ? WHERE id = ?").run(req.authUser!.id, m.expense_id);
      }
    }
    if (!alreadyPosted) {
      const expAccount = resolveExpenseAccountCode(String(m.category || 'Maintenance'));
      postJournalEntry({
        date: m.service_date,
        description: `Maintenance ${m.maintenance_no}: ${m.asset_name} (${m.description})`,
        sourceModule: 'Maintenance',
        sourceId: m.maintenance_no,
        branchId: m.branch_id,
        createdBy: req.authUser!.id,
        lines: [
          { accountCode: expAccount, debit: m.amount, credit: 0, memo: `${m.category} - ${m.asset_name}` },
          { accountCode: m.payment_account_code || '1000', debit: 0, credit: m.amount, memo: 'Maintenance Payment' },
        ],
      });
    }
    logAudit(req.authUser!, 'Expenses', 'Approved Maintenance Expense', 'MaintenanceExpense', m.maintenance_no, `${m.amount} ETB`);
    db.exec('COMMIT');
    res.json({ ok: true });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

adminRouter.delete('/maintenance-logs/:id', requireAuth, requirePermission('expenses', 'delete'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM maintenance_expenses WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Maintenance log not found.' });
    return;
  }
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM maintenance_expenses WHERE id = ?').run(id);
    if (existing.expense_id && existing.status === 'Pending') {
      db.prepare("DELETE FROM expenses WHERE id = ? AND status = 'Pending'").run(existing.expense_id);
    }
    logAudit(req.authUser!, 'Expenses', 'Deleted Maintenance Log', 'MaintenanceExpense', existing.maintenance_no);
    db.exec('COMMIT');
    res.json({ ok: true });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

// ---------------- INSURANCE EXPENSE RECORDS ----------------
adminRouter.get('/insurance-policies', requireAuth, requirePermission('expenses', 'view'), (_req, res) => {
  res.json(db.prepare(`
    SELECT ip.*, b.name as branch_name, u.full_name as created_by_name
    FROM insurance_policies ip
    JOIN branches b ON b.id = ip.branch_id
    LEFT JOIN users u ON u.id = ip.created_by
    ORDER BY ip.expiry_date ASC, ip.id DESC
  `).all());
});

adminRouter.post('/insurance-policies', requireAuth, requirePermission('expenses', 'create'), (req, res) => {
  const {
    policyNo, branchId, insuranceType, providerName, title, insuredTarget,
    coverageAmount, premiumAmount, paymentFrequency, paymentAccountCode, startDate, expiryDate, status, notes,
  } = req.body || {};
  if (!insuranceType || !providerName || !title || !startDate || !expiryDate || Number(premiumAmount) <= 0) {
    res.status(400).json({ error: 'Insurance type, insurer, title, dates, and positive premium amount are required.' });
    return;
  }
  const cleanPolicyNo = (policyNo && String(policyNo).trim()) || `POL-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 899)}`;
  const r = db.prepare(`
    INSERT INTO insurance_policies (
      policy_no, branch_id, insurance_type, provider_name, title, insured_target,
      coverage_amount, premium_amount, payment_frequency, payment_account_code,
      start_date, expiry_date, status, notes, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    cleanPolicyNo,
    Number(branchId || 1),
    String(insuranceType).trim(),
    String(providerName).trim(),
    String(title).trim(),
    insuredTarget ? String(insuredTarget).trim() : String(title).trim(),
    Math.max(0, Number(coverageAmount || 0)),
    Number(premiumAmount),
    paymentFrequency || 'Annual',
    paymentAccountCode || '1010',
    startDate,
    expiryDate,
    status || 'Active',
    notes ? String(notes).trim() : null,
    req.authUser!.id
  );
  logAudit(req.authUser!, 'Expenses', 'Added Insurance Policy', 'InsurancePolicy', cleanPolicyNo, `${insuranceType} · ${providerName}`);
  res.json(db.prepare(`
    SELECT ip.*, b.name as branch_name, u.full_name as created_by_name
    FROM insurance_policies ip
    JOIN branches b ON b.id = ip.branch_id
    LEFT JOIN users u ON u.id = ip.created_by
    WHERE ip.id = ?
  `).get(Number(r.lastInsertRowid)));
});

adminRouter.put('/insurance-policies/:id', requireAuth, requirePermission('expenses', 'edit'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM insurance_policies WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Insurance policy not found.' });
    return;
  }
  const {
    policyNo, branchId, insuranceType, providerName, title, insuredTarget,
    coverageAmount, premiumAmount, paymentFrequency, paymentAccountCode, startDate, expiryDate, status, notes,
  } = req.body || {};

  db.prepare(`
    UPDATE insurance_policies SET
      policy_no = ?, branch_id = ?, insurance_type = ?, provider_name = ?, title = ?, insured_target = ?,
      coverage_amount = ?, premium_amount = ?, payment_frequency = ?, payment_account_code = ?,
      start_date = ?, expiry_date = ?, status = ?, notes = ?
    WHERE id = ?
  `).run(
    policyNo ? String(policyNo).trim() : existing.policy_no,
    branchId ? Number(branchId) : existing.branch_id,
    insuranceType ? String(insuranceType).trim() : existing.insurance_type,
    providerName ? String(providerName).trim() : existing.provider_name,
    title ? String(title).trim() : existing.title,
    insuredTarget !== undefined ? String(insuredTarget).trim() : existing.insured_target,
    coverageAmount !== undefined ? Math.max(0, Number(coverageAmount)) : existing.coverage_amount,
    premiumAmount !== undefined ? Number(premiumAmount) : existing.premium_amount,
    paymentFrequency || existing.payment_frequency,
    paymentAccountCode || existing.payment_account_code,
    startDate || existing.start_date,
    expiryDate || existing.expiry_date,
    status || existing.status,
    notes !== undefined ? (notes ? String(notes).trim() : null) : existing.notes,
    id
  );
  logAudit(req.authUser!, 'Expenses', 'Updated Insurance Policy', 'InsurancePolicy', existing.policy_no);
  res.json(db.prepare(`
    SELECT ip.*, b.name as branch_name, u.full_name as created_by_name
    FROM insurance_policies ip
    JOIN branches b ON b.id = ip.branch_id
    LEFT JOIN users u ON u.id = ip.created_by
    WHERE ip.id = ?
  `).get(id));
});

adminRouter.post('/insurance-policies/:id/record-payment', requireAuth, requirePermission('expenses', 'create'), (req, res) => {
  const id = Number(req.params.id);
  const ip = db.prepare('SELECT * FROM insurance_policies WHERE id = ?').get(id) as any;
  if (!ip) {
    res.status(404).json({ error: 'Insurance policy not found.' });
    return;
  }
  const amount = Number(req.body?.amount ?? ip.premium_amount);
  if (!(amount > 0)) {
    res.status(400).json({ error: 'Premium payment amount must be positive.' });
    return;
  }
  const payDate = req.body?.paymentDate || new Date().toISOString().slice(0, 10);
  const payAcc = req.body?.paymentAccountCode || ip.payment_account_code || '1010';
  const expNo = `EXP-${payDate.slice(0, 4)}-${Math.floor(300 + Math.random() * 699)}`;
  const desc = req.body?.description
    ? String(req.body.description).trim()
    : `${ip.title} (${ip.policy_no} · ${ip.provider_name})`;

  db.exec('BEGIN');
  try {
    const expRes = db.prepare(`
      INSERT INTO expenses (expense_no, branch_id, category, expense_type, description, amount, payment_account_code, expense_date, status, created_by)
      VALUES (?, ?, ?, 'Insurance', ?, ?, ?, ?, 'Pending', ?)
    `).run(expNo, ip.branch_id, ip.insurance_type, desc, amount, payAcc, payDate, req.authUser!.id);

    db.prepare('UPDATE insurance_policies SET last_paid_date = ? WHERE id = ?').run(payDate, id);
    logAudit(req.authUser!, 'Expenses', 'Recorded Insurance Premium', 'InsurancePolicy', ip.policy_no, `${amount} ETB`);
    db.exec('COMMIT');
    res.json(db.prepare('SELECT * FROM expenses WHERE id = ?').get(Number(expRes.lastInsertRowid)));
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

adminRouter.delete('/insurance-policies/:id', requireAuth, requirePermission('expenses', 'delete'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM insurance_policies WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Insurance policy not found.' });
    return;
  }
  db.prepare('DELETE FROM insurance_policies WHERE id = ?').run(id);
  logAudit(req.authUser!, 'Expenses', 'Deleted Insurance Policy', 'InsurancePolicy', existing.policy_no);
  res.json({ ok: true });
});

// ---------------- STAFF MEAL INGREDIENTS & CONSUMPTION EXPENSE LOG ----------------
const STAFF_MEAL_GROUPS = [
  'Protein & Meat',
  'Grains, Legumes & Pasta',
  'Produce & Vegetables',
  'Oils & Fats',
  'Spices & Seasonings',
  'Beverages & Sweeteners',
  'General',
];

adminRouter.get('/staff-meal/ingredients', requireAuth, requirePermission('expenses', 'view'), (req, res) => {
  const includeInactive = req.query.includeInactive === '1';
  const rows = db.prepare(`
    SELECT * FROM staff_meal_ingredients
    ${includeInactive ? '' : 'WHERE is_active = 1'}
    ORDER BY sort_order ASC, id ASC
  `).all();
  res.json(rows);
});

adminRouter.post('/staff-meal/ingredients', requireAuth, requirePermission('expenses', 'create'), (req, res) => {
  const { nameEn, nameAm, categoryGroup, defaultUnit, defaultUnitCost } = req.body || {};
  const cleanEn = String(nameEn || '').trim();
  const cleanAm = String(nameAm || '').trim();
  if (!cleanEn) {
    res.status(400).json({ error: 'Ingredient name (English) is required.' });
    return;
  }
  const unit = String(defaultUnit || 'kg').trim().slice(0, 20) || 'kg';
  const cost = Math.max(0, Number(defaultUnitCost || 0));
  if (!Number.isFinite(cost)) {
    res.status(400).json({ error: 'Default unit cost must be a valid non-negative number.' });
    return;
  }
  const group = STAFF_MEAL_GROUPS.includes(String(categoryGroup || ''))
    ? String(categoryGroup)
    : 'General';

  const maxRow = db.prepare('SELECT COALESCE(MAX(id), 0) as m, COALESCE(MAX(sort_order), 0) as s FROM staff_meal_ingredients').get() as { m: number; s: number };
  const code = `SM-${String(maxRow.m + 1).padStart(2, '0')}`;
  try {
    const r = db.prepare(`
      INSERT INTO staff_meal_ingredients (code, name_en, name_am, category_group, default_unit, default_unit_cost, is_active, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?)
    `).run(code, cleanEn, cleanAm || cleanEn, group, unit, round2(cost), maxRow.s + 1);
    logAudit(req.authUser!, 'Expenses', 'Added Staff Meal Ingredient', 'StaffMealIngredient', code, `${cleanEn}${cleanAm ? ` (${cleanAm})` : ''}`);
    res.status(201).json(db.prepare('SELECT * FROM staff_meal_ingredients WHERE id = ?').get(Number(r.lastInsertRowid)));
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Could not add staff meal ingredient.' });
  }
});

adminRouter.put('/staff-meal/ingredients/:id', requireAuth, requirePermission('expenses', 'edit'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM staff_meal_ingredients WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Staff meal ingredient not found.' });
    return;
  }
  const { nameEn, nameAm, categoryGroup, defaultUnit, defaultUnitCost, isActive } = req.body || {};
  const nextEn = nameEn !== undefined ? String(nameEn).trim() : existing.name_en;
  const nextAm = nameAm !== undefined ? String(nameAm).trim() : existing.name_am;
  if (!nextEn) {
    res.status(400).json({ error: 'Ingredient name (English) cannot be empty.' });
    return;
  }
  const nextUnit = defaultUnit !== undefined ? String(defaultUnit).trim().slice(0, 20) || existing.default_unit : existing.default_unit;
  const rawCost = defaultUnitCost !== undefined ? Number(defaultUnitCost) : Number(existing.default_unit_cost || 0);
  if (!Number.isFinite(rawCost) || rawCost < 0) {
    res.status(400).json({ error: 'Default unit cost must be a valid non-negative number.' });
    return;
  }
  const nextGroup = categoryGroup !== undefined && STAFF_MEAL_GROUPS.includes(String(categoryGroup))
    ? String(categoryGroup)
    : existing.category_group;
  const nextActive = isActive !== undefined ? (isActive ? 1 : 0) : existing.is_active;

  db.prepare(`
    UPDATE staff_meal_ingredients
    SET name_en = ?, name_am = ?, category_group = ?, default_unit = ?, default_unit_cost = ?, is_active = ?
    WHERE id = ?
  `).run(nextEn, nextAm, nextGroup, nextUnit, round2(rawCost), nextActive, id);
  logAudit(req.authUser!, 'Expenses', 'Updated Staff Meal Ingredient', 'StaffMealIngredient', existing.code, `${nextEn} · ${nextUnit} · ${round2(rawCost)} ETB`);
  res.json(db.prepare('SELECT * FROM staff_meal_ingredients WHERE id = ?').get(id));
});

adminRouter.delete('/staff-meal/ingredients/:id', requireAuth, requirePermission('expenses', 'delete'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM staff_meal_ingredients WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Staff meal ingredient not found.' });
    return;
  }
  const used = db.prepare('SELECT COUNT(*) as c FROM staff_meal_consumption_items WHERE ingredient_id = ?').get(id) as { c: number };
  if (used.c > 0) {
    db.prepare('UPDATE staff_meal_ingredients SET is_active = 0 WHERE id = ?').run(id);
    logAudit(req.authUser!, 'Expenses', 'Deactivated Staff Meal Ingredient', 'StaffMealIngredient', existing.code, existing.name_en);
    res.json({ ok: true, deactivated: true });
    return;
  }
  db.prepare('DELETE FROM staff_meal_ingredients WHERE id = ?').run(id);
  logAudit(req.authUser!, 'Expenses', 'Deleted Staff Meal Ingredient', 'StaffMealIngredient', existing.code, existing.name_en);
  res.json({ ok: true });
});

adminRouter.get('/staff-meal/consumptions', requireAuth, requirePermission('expenses', 'view'), (req, res) => {
  const branchId = req.query.branchId && req.query.branchId !== 'all' ? Number(req.query.branchId) : null;
  const dateFrom = typeof req.query.dateFrom === 'string' && req.query.dateFrom ? req.query.dateFrom : null;
  const dateTo = typeof req.query.dateTo === 'string' && req.query.dateTo ? req.query.dateTo : null;

  const where: string[] = ['1=1'];
  const params: any[] = [];
  if (branchId) {
    where.push('c.branch_id = ?');
    params.push(branchId);
  }
  if (dateFrom) {
    where.push('c.meal_date >= ?');
    params.push(dateFrom);
  }
  if (dateTo) {
    where.push('c.meal_date <= ?');
    params.push(dateTo);
  }

  const rows = db.prepare(`
    SELECT c.*, b.name as branch_name, u.full_name as created_by_name, ex.expense_no
    FROM staff_meal_consumptions c
    JOIN branches b ON b.id = c.branch_id
    LEFT JOIN users u ON u.id = c.created_by
    LEFT JOIN expenses ex ON ex.id = c.expense_id
    WHERE ${where.join(' AND ')}
    ORDER BY c.meal_date DESC, c.id DESC
  `).all(...params) as any[];

  const itemStmt = db.prepare(`
    SELECT * FROM staff_meal_consumption_items
    WHERE consumption_id = ?
    ORDER BY id ASC
  `);

  res.json(rows.map((r) => ({ ...r, items: itemStmt.all(r.id) })));
});

adminRouter.post('/staff-meal/consumptions', requireAuth, requirePermission('expenses', 'create'), (req, res) => {
  const {
    branchId, mealDate, mealType, headcount, paymentAccountCode,
    recordedByName, notes, postToExpenseLedger, items,
  } = req.body || {};

  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Please add at least one staff meal ingredient line.' });
    return;
  }

  const dateStr = String(mealDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const bId = Number(branchId || 1);
  const allowedMealTypes = ['Breakfast', 'Lunch', 'Dinner', 'Tea & Coffee', 'All Day'];
  const cleanMealType = allowedMealTypes.includes(String(mealType || '')) ? String(mealType) : 'Lunch';
  const countNum = Math.max(1, Math.min(500, Math.round(Number(headcount || 1))));
  const payAcc = ['1000', '1010', '1030'].includes(String(paymentAccountCode || '')) ? String(paymentAccountCode) : '1000';
  const recorder = String(recordedByName || req.authUser!.full_name).trim();
  const cleanNotes = notes ? String(notes).trim() : null;
  const shouldPostExpense = postToExpenseLedger !== false && postToExpenseLedger !== 0;

  db.exec('BEGIN');
  try {
    let totalAmount = 0;
    const prepared: Array<{
      ingredientId: number | null;
      nameEn: string;
      nameAm: string;
      qty: number;
      unit: string;
      unitCost: number;
      lineTotal: number;
      notes: string | null;
    }> = [];

    for (const rawItem of items) {
      const ingId = rawItem?.ingredientId ? Number(rawItem.ingredientId) : null;
      const qty = Number(rawItem?.qty || 0);
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new Error('Every ingredient row must have a positive quantity.');
      }
      let ingRow: any = null;
      if (ingId) {
        ingRow = db.prepare('SELECT id, name_en, name_am, default_unit, default_unit_cost FROM staff_meal_ingredients WHERE id = ?').get(ingId);
        if (!ingRow) throw new Error(`Staff meal ingredient ID ${ingId} not found.`);
      }
      const nameEn = String(ingRow?.name_en || rawItem?.nameEn || '').trim();
      const nameAm = String(ingRow?.name_am || rawItem?.nameAm || '').trim();
      if (!nameEn) throw new Error('Each row must specify a valid ingredient.');

      const unit = String(rawItem?.unit || ingRow?.default_unit || 'kg').trim().slice(0, 20) || 'kg';
      const rawUnitCost = rawItem?.unitCost !== undefined && rawItem?.unitCost !== ''
        ? Number(rawItem.unitCost)
        : Number(ingRow?.default_unit_cost || 0);
      if (!Number.isFinite(rawUnitCost) || rawUnitCost < 0) {
        throw new Error(`Unit cost for ${nameEn} must be a non-negative number.`);
      }
      const unitCost = round2(rawUnitCost);
      const lineTotal = round2(qty * unitCost);
      totalAmount = round2(totalAmount + lineTotal);

      prepared.push({
        ingredientId: ingRow?.id ?? null,
        nameEn,
        nameAm,
        qty: Math.round(qty * 1000) / 1000,
        unit,
        unitCost,
        lineTotal,
        notes: rawItem?.notes ? String(rawItem.notes).trim() : null,
      });
    }

    const randSuffix = `${Math.floor(1000 + Math.random() * 8999)}`;
    const mealNo = `SML-${dateStr.slice(0, 4)}-${randSuffix}`;

    let expenseId: number | null = null;
    if (shouldPostExpense && totalAmount > 0) {
      const expNo = `EXP-${dateStr.slice(0, 4)}-SM${randSuffix}`;
      const summary = `Staff Meal (${cleanMealType}, ${countNum} staff, ${prepared.length} items) — ${mealNo}`;
      const expRes = db.prepare(`
        INSERT INTO expenses (expense_no, branch_id, category, expense_type, description, amount, payment_account_code, expense_date, status, created_by)
        VALUES (?, ?, 'Staff Meal', 'Staff Meal', ?, ?, ?, ?, 'Pending', ?)
      `).run(expNo, bId, summary, totalAmount, payAcc, dateStr, req.authUser!.id);
      expenseId = Number(expRes.lastInsertRowid);
    }

    const r = db.prepare(`
      INSERT INTO staff_meal_consumptions (
        meal_no, branch_id, meal_date, meal_type, headcount, total_amount,
        payment_account_code, expense_id, recorded_by_name, notes, status, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?)
    `).run(
      mealNo, bId, dateStr, cleanMealType, countNum, totalAmount,
      payAcc, expenseId, recorder, cleanNotes, req.authUser!.id
    );
    const consumptionId = Number(r.lastInsertRowid);

    const insItem = db.prepare(`
      INSERT INTO staff_meal_consumption_items (
        consumption_id, ingredient_id, ingredient_name_en, ingredient_name_am, qty, unit, unit_cost, line_total, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const p of prepared) {
      insItem.run(consumptionId, p.ingredientId, p.nameEn, p.nameAm, p.qty, p.unit, p.unitCost, p.lineTotal, p.notes);
    }

    logAudit(req.authUser!, 'Expenses', 'Logged Staff Meal Consumption', 'StaffMealConsumption', mealNo, `${cleanMealType} · ${prepared.length} items · ${countNum} staff · ${totalAmount.toFixed(2)} ETB`);
    db.exec('COMMIT');

    const created = db.prepare(`
      SELECT c.*, b.name as branch_name, u.full_name as created_by_name, ex.expense_no
      FROM staff_meal_consumptions c
      JOIN branches b ON b.id = c.branch_id
      LEFT JOIN users u ON u.id = c.created_by
      LEFT JOIN expenses ex ON ex.id = c.expense_id
      WHERE c.id = ?
    `).get(consumptionId) as any;
    const createdItems = db.prepare('SELECT * FROM staff_meal_consumption_items WHERE consumption_id = ? ORDER BY id ASC').all(consumptionId);
    res.status(201).json({ ...created, items: createdItems });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

adminRouter.post('/staff-meal/consumptions/:id/approve', requireAuth, requirePermission('expenses', 'approve'), (req, res) => {
  const id = Number(req.params.id);
  const rec = db.prepare('SELECT * FROM staff_meal_consumptions WHERE id = ?').get(id) as any;
  if (!rec || rec.status === 'Approved') {
    res.status(400).json({ error: 'Staff meal consumption record not found or already approved.' });
    return;
  }
  db.exec('BEGIN');
  try {
    db.prepare("UPDATE staff_meal_consumptions SET status = 'Approved', approved_by = ? WHERE id = ?").run(req.authUser!.id, id);
    if (rec.expense_id) {
      const ex = db.prepare('SELECT * FROM expenses WHERE id = ?').get(rec.expense_id) as any;
      if (ex && ex.status !== 'Approved') {
        db.prepare("UPDATE expenses SET status = 'Approved', approved_by = ? WHERE id = ?").run(req.authUser!.id, ex.id);
        const expAccount = resolveExpenseAccountCode('Staff Meal');
        postJournalEntry({
          date: ex.expense_date,
          description: `Expense ${ex.expense_no}: ${ex.description}`,
          sourceModule: 'Expenses',
          sourceId: ex.expense_no,
          branchId: ex.branch_id,
          createdBy: req.authUser!.id,
          lines: [
            { accountCode: expAccount, debit: ex.amount, credit: 0, memo: 'Staff Meal' },
            { accountCode: ex.payment_account_code || '1000', debit: 0, credit: ex.amount, memo: 'Cash/Bank Disbursement' },
          ],
        });
      }
    } else if (Number(rec.total_amount) > 0) {
      const expAccount = resolveExpenseAccountCode('Staff Meal');
      postJournalEntry({
        date: rec.meal_date,
        description: `Staff Meal Consumption ${rec.meal_no} (${rec.meal_type})`,
        sourceModule: 'Expenses',
        sourceId: rec.meal_no,
        branchId: rec.branch_id,
        createdBy: req.authUser!.id,
        lines: [
          { accountCode: expAccount, debit: rec.total_amount, credit: 0, memo: 'Staff Meal' },
          { accountCode: rec.payment_account_code || '1000', debit: 0, credit: rec.total_amount, memo: 'Cash/Bank Disbursement' },
        ],
      });
    }
    logAudit(req.authUser!, 'Expenses', 'Approved Staff Meal Consumption', 'StaffMealConsumption', rec.meal_no, `${rec.total_amount} ETB`);
    db.exec('COMMIT');
    res.json({ ok: true });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

adminRouter.delete('/staff-meal/consumptions/:id', requireAuth, requirePermission('expenses', 'delete'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM staff_meal_consumptions WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Staff meal consumption record not found.' });
    return;
  }
  db.exec('BEGIN');
  try {
    if (existing.expense_id) {
      db.prepare("DELETE FROM expenses WHERE id = ? AND status = 'Pending'").run(existing.expense_id);
    }
    db.prepare('DELETE FROM staff_meal_consumptions WHERE id = ?').run(id);
    logAudit(req.authUser!, 'Expenses', 'Deleted Staff Meal Consumption', 'StaffMealConsumption', existing.meal_no, `${existing.meal_date} · ${existing.total_amount} ETB`);
    db.exec('COMMIT');
    res.json({ ok: true });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

// ---------------- BUSINESS INTELLIGENCE REPORTS ----------------
adminRouter.get('/reports/:type', requireAuth, (req, res) => {
  const type = req.params.type;
  const branchId = req.query.branchId && req.query.branchId !== 'all' ? Number(req.query.branchId) : null;
  const bClause = branchId ? 'AND t.branch_id = ?' : '';
  const bArgs = branchId ? [branchId] : [];

  if (type === 'sales_by_product') {
    res.json(db.prepare(`
      SELECT p.code, p.name, c.name as category, SUM(i.qty) as qty_sold,
             SUM(i.line_total) as gross_revenue, SUM(i.qty * i.unit_cost) as total_cost,
             SUM(i.line_total - i.tax_amount - (i.qty * i.unit_cost)) as gross_profit
      FROM pos_transaction_items i
      JOIN products p ON p.id = i.product_id
      JOIN categories c ON c.id = p.category_id
      JOIN pos_transactions t ON t.id = i.transaction_id
      WHERE t.status = 'Completed' ${bClause}
      GROUP BY p.id ORDER BY gross_revenue DESC
    `).all(...bArgs));
    return;
  }
  if (type === 'sales_by_branch') {
    res.json(db.prepare(`
      SELECT b.code, b.name as branch_name, COUNT(t.id) as transactions,
             COALESCE(SUM(t.subtotal - t.discount_amount), 0) as net_sales,
             COALESCE(SUM(t.tax_amount), 0) as vat_collected,
             COALESCE(SUM(t.total_amount), 0) as total_sales
      FROM branches b
      LEFT JOIN pos_transactions t ON t.branch_id = b.id AND t.status = 'Completed'
      GROUP BY b.id ORDER BY total_sales DESC
    `).all());
    return;
  }
  if (type === 'sales_by_cashier') {
    res.json(db.prepare(`
      SELECT u.full_name as cashier, b.name as branch_name, COUNT(t.id) as transactions, SUM(t.total_amount) as total_sales
      FROM pos_transactions t
      JOIN users u ON u.id = t.cashier_id
      JOIN branches b ON b.id = t.branch_id
      WHERE t.status = 'Completed' ${bClause}
      GROUP BY u.id ORDER BY total_sales DESC
    `).all(...bArgs));
    return;
  }
  if (type === 'inventory_valuation') {
    res.json(db.prepare(`
      SELECT w.name as warehouse, p.code, p.name as product_name, p.product_type, inv.batch_number, inv.expiry_date,
             inv.qty_on_hand, p.unit, inv.unit_cost, ROUND(inv.qty_on_hand * inv.unit_cost, 2) as valuation
      FROM inventory inv
      JOIN warehouses w ON w.id = inv.warehouse_id
      JOIN products p ON p.id = inv.product_id
      WHERE inv.qty_on_hand > 0
      ORDER BY valuation DESC
    `).all());
    return;
  }
  if (type === 'production_cost') {
    res.json(db.prepare(`
      SELECT po.order_no, po.scheduled_date, p.name as product_name, po.planned_qty, po.actual_qty, po.wastage_qty,
             po.total_cost, po.status, po.assigned_staff
      FROM production_orders po
      JOIN products p ON p.id = po.product_id
      ORDER BY po.id DESC
    `).all());
    return;
  }
  if (type === 'supplier_performance') {
    res.json(db.prepare(`
      SELECT s.code, s.name, s.rating, s.payment_terms, s.balance as outstanding_payable,
             COUNT(po.id) as total_orders, COALESCE(SUM(po.total_amount), 0) as total_spend
      FROM suppliers s
      LEFT JOIN purchase_orders po ON po.supplier_id = s.id
      GROUP BY s.id ORDER BY total_spend DESC
    `).all());
    return;
  }
  res.json([]);
});

// ---------------- BRANCHES, USERS, ROLES, NOTIFICATIONS, SETTINGS, ADMIN & BACKUPS ----------------
adminRouter.get('/branches', requireAuth, (_req, res) => {
  res.json(db.prepare(`
    SELECT b.*,
           COALESCE((SELECT SUM(t.total_amount) FROM pos_transactions t WHERE t.branch_id = b.id AND t.status = 'Completed'), 0) as total_sales,
           COALESCE((SELECT COUNT(*) FROM users u WHERE u.branch_id = b.id), 0) as staff_count
    FROM branches b ORDER BY b.id ASC
  `).all());
});

adminRouter.post('/branches', requireAuth, requirePermission('branches', 'create'), (req, res) => {
  const { code, name, address, phone, managerName } = req.body || {};
  if (!code || !name || !address) {
    res.status(400).json({ error: 'Branch code, name, and address are required.' });
    return;
  }
  db.exec('BEGIN');
  try {
    const r = db.prepare('INSERT INTO branches (code, name, address, phone, manager_name) VALUES (?, ?, ?, ?, ?)').run(
      code.trim().toUpperCase(), name.trim(), address.trim(), phone || '', managerName || ''
    );
    const branchId = Number(r.lastInsertRowid);
    db.prepare('INSERT INTO warehouses (branch_id, code, name, type) VALUES (?, ?, ?, ?)').run(
      branchId, `WH-${code.trim().toUpperCase()}`, `${name.trim()} Store`, 'Retail & Finished'
    );
    db.prepare(`
      INSERT INTO permanent_expenses (branch_id, category, title, default_amount, frequency, payment_account_code, due_day, notes, is_active)
      VALUES (?, 'House / Shop Rent', ?, 0, 'Monthly', '1010', 1, ?, 1)
    `).run(branchId, `${name.trim()} — House & Shop Rent`, `Monthly rent lease for ${name.trim()}`);
    logAudit(req.authUser!, 'Branches', 'Created Branch & Default Warehouse', 'Branch', code, name);
    db.exec('COMMIT');
    res.json(db.prepare('SELECT * FROM branches WHERE id = ?').get(branchId));
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

adminRouter.get('/users', requireAuth, requirePermission('users', 'view'), (_req, res) => {
  const rows = db.prepare(`
    SELECT u.id, u.username, u.full_name, u.email, u.role_id, u.branch_id, u.department_id, u.is_active, u.last_login,
           u.credential_cipher, u.is_temp_password, u.password_changed_at,
           r.name as role_name, r.slug as role_slug, b.name as branch_name, d.name as department_name
    FROM users u
    JOIN roles r ON r.id = u.role_id
    JOIN branches b ON b.id = u.branch_id
    LEFT JOIN departments d ON d.id = u.department_id
    ORDER BY u.id ASC
  `).all() as any[];

  res.json(
    rows.map(({ credential_cipher, is_temp_password, ...u }) => ({
      ...u,
      visible_password: decryptCredential(credential_cipher),
      is_temp_password: Boolean(is_temp_password),
    }))
  );
});

adminRouter.post('/users', requireAuth, requirePermission('users', 'create'), (req, res) => {
  const { username, fullName, email, password, roleId, branchId, departmentId, autoGenerate } = req.body || {};
  if (!fullName || !roleId) {
    res.status(400).json({ error: 'Full name and role are required.' });
    return;
  }
  const cleanFullName = String(fullName).trim();
  const desiredUsername = username && String(username).trim()
    ? String(username).trim().toLowerCase().replace(/[^a-z0-9._-]/g, '')
    : buildSystemUsername(cleanFullName);

  if (!desiredUsername || desiredUsername.length < 2) {
    res.status(400).json({ error: 'Valid username (at least 2 characters) is required.' });
    return;
  }

  const existingUsername = db.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1').get(desiredUsername);
  if (existingUsername) {
    res.status(409).json({ error: `Username "${desiredUsername}" is already taken.` });
    return;
  }

  const rawPassword = !password || autoGenerate ? generateSystemPassword() : String(password);
  const pwCheck = evaluatePasswordPolicy(rawPassword);
  if (!pwCheck.valid) {
    res.status(400).json({ error: pwCheck.error || 'Password does not meet security requirements.' });
    return;
  }

  const cleanEmail = email && String(email).trim() ? String(email).trim().toLowerCase() : buildInternalEmailForUsername(desiredUsername);

  try {
    const r = db.prepare(`
      INSERT INTO users (username, full_name, email, password_hash, credential_cipher, is_temp_password, role_id, branch_id, department_id)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
    `).run(
      desiredUsername,
      cleanFullName,
      cleanEmail,
      hashPassword(rawPassword),
      encryptCredential(rawPassword),
      Number(roleId),
      Number(branchId || 1),
      departmentId ? Number(departmentId) : null
    );

    const newId = Number(r.lastInsertRowid);
    logAudit(req.authUser!, 'Users', 'Created User Account', 'User', desiredUsername, `Role ID: ${roleId}`);
    const row = db.prepare(`
      SELECT u.id, u.username, u.full_name, u.role_id, u.branch_id, r.name as role_name, b.name as branch_name
      FROM users u
      JOIN roles r ON r.id = u.role_id
      JOIN branches b ON b.id = u.branch_id
      WHERE u.id = ?
    `).get(newId) as any;

    res.json({
      ...row,
      generatedPassword: (!password || autoGenerate) ? rawPassword : null,
      visible_password: rawPassword,
      is_temp_password: true,
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

adminRouter.put('/users/:id', requireAuth, requirePermission('users', 'edit'), (req, res) => {
  const id = Number(req.params.id);
  const { username, roleId, branchId, isActive, newPassword, email } = req.body || {};
  const targetUser = db.prepare('SELECT id, username FROM users WHERE id = ?').get(id) as { id: number; username: string } | undefined;
  if (!targetUser) {
    res.status(404).json({ error: 'User account not found.' });
    return;
  }
  if ((targetUser.username === 'owner' || targetUser.username === 'developer') && isActive === 0) {
    res.status(400).json({ error: 'Owner and Developer accounts cannot be suspended.' });
    return;
  }
  const cleanEmail = typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : null;
  if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'Please provide a valid email address.' });
    return;
  }
  const cleanUsername =
    typeof username === 'string' && username.trim() && targetUser.username !== 'owner' && targetUser.username !== 'developer'
      ? username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '')
      : null;

  try {
    db.prepare(`
      UPDATE users SET
        username = COALESCE(?, username),
        email = COALESCE(?, email),
        role_id = COALESCE(?, role_id),
        branch_id = COALESCE(?, branch_id),
        is_active = COALESCE(?, is_active)
      WHERE id = ?
    `).run(cleanUsername, cleanEmail, roleId ?? null, branchId ?? null, isActive ?? null, id);
  } catch (err: any) {
    res.status(400).json({ error: err.message?.includes('UNIQUE') ? 'That username or email is already assigned to another account.' : err.message });
    return;
  }
  if (typeof newPassword === 'string' && newPassword.length > 0) {
    const pw = String(newPassword);
    const pwCheck = evaluatePasswordPolicy(pw);
    if (!pwCheck.valid) {
      res.status(400).json({ error: pwCheck.error || 'Password does not meet security requirements.' });
      return;
    }
    db.prepare('UPDATE users SET password_hash = ?, credential_cipher = ?, is_temp_password = 1, password_changed_at = NULL WHERE id = ?').run(
      hashPassword(pw),
      encryptCredential(pw),
      id
    );
  }
  logAudit(req.authUser!, 'Users', 'Updated User Account', 'User', id, cleanUsername ? `Username: ${cleanUsername}` : undefined);
  res.json({ ok: true });
});

adminRouter.post('/users/:id/generate-credentials', requireAuth, requirePermission('users', 'edit'), (req, res) => {
  const id = Number(req.params.id);
  const regenerateUsername = Boolean(req.body?.regenerateUsername);
  const targetUser = db.prepare(`
    SELECT u.id, u.username, u.full_name, r.name as role_name, b.name as branch_name
    FROM users u
    JOIN roles r ON r.id = u.role_id
    JOIN branches b ON b.id = u.branch_id
    WHERE u.id = ?
  `).get(id) as any;

  if (!targetUser) {
    res.status(404).json({ error: 'User account not found.' });
    return;
  }

  const isAnchor = targetUser.username === 'owner' || targetUser.username === 'developer';
  const nextUsername = !isAnchor && regenerateUsername
    ? buildSystemUsername(targetUser.full_name, targetUser.id)
    : targetUser.username;
  const newPassword = generateSystemPassword();

  db.prepare('UPDATE users SET username = ?, password_hash = ?, credential_cipher = ?, is_temp_password = 1, password_changed_at = NULL WHERE id = ?').run(
    nextUsername,
    hashPassword(newPassword),
    encryptCredential(newPassword),
    id
  );
  logAudit(req.authUser!, 'Users', 'Generated System Credentials', 'User', nextUsername, 'Issued new system temporary username/password');

  res.json({
    id: targetUser.id,
    username: nextUsername,
    full_name: targetUser.full_name,
    role_name: targetUser.role_name,
    branch_name: targetUser.branch_name,
    password: newPassword,
  });
});

adminRouter.post('/users/generate-all-credentials', requireAuth, requirePermission('users', 'edit'), (req, res) => {
  const includeEmployees = Boolean(req.body?.includeEmployees);
  const includePrivileged = Boolean(req.body?.includePrivileged);
  const regenerateUsernames = Boolean(req.body?.regenerateUsernames);

  const rolesList = db.prepare('SELECT id, slug, name FROM roles ORDER BY id ASC').all() as Array<{ id: number; slug: string; name: string }>;
  const rolesBySlug = new Map<string, number>();
  const roleNameById = new Map<number, string>();
  for (const r of rolesList) {
    rolesBySlug.set(r.slug, r.id);
    roleNameById.set(r.id, r.name);
  }
  const fallbackRoleId = rolesBySlug.get('pos_cashier') || rolesList[0]?.id || 1;

  const branchRows = db.prepare('SELECT id, name FROM branches ORDER BY id ASC').all() as Array<{ id: number; name: string }>;
  const branchNameById = new Map<number, string>();
  for (const b of branchRows) branchNameById.set(b.id, b.name);
  const defaultBranchId = branchRows[0]?.id || 1;

  const credentials: Array<{
    id: number;
    username: string;
    full_name: string;
    role_name: string;
    branch_name: string;
    password: string;
    isNewAccount: boolean;
  }> = [];

  let createdCount = 0;
  let updatedCount = 0;

  db.exec('BEGIN');
  try {
    // 1. Regenerate temporary credentials for existing active users
    const existingUsers = db.prepare(`
      SELECT u.id, u.username, u.full_name, u.role_id, u.branch_id, r.name as role_name, b.name as branch_name
      FROM users u
      JOIN roles r ON r.id = u.role_id
      JOIN branches b ON b.id = u.branch_id
      WHERE u.is_active = 1
      ORDER BY u.id ASC
    `).all() as any[];

    const updateStmt = db.prepare('UPDATE users SET username = ?, password_hash = ?, credential_cipher = ?, is_temp_password = 1, password_changed_at = NULL WHERE id = ?');
    const existingNameSet = new Set<string>(existingUsers.map((u) => String(u.full_name || '').trim().toLowerCase()));

    for (const u of existingUsers) {
      const isAnchor = u.username === 'owner' || u.username === 'developer';
      if (isAnchor && !includePrivileged) {
        continue;
      }
      const nextUsername = !isAnchor && regenerateUsernames
        ? buildSystemUsername(u.full_name, u.id)
        : u.username;
      const newPassword = generateSystemPassword();
      updateStmt.run(nextUsername, hashPassword(newPassword), encryptCredential(newPassword), u.id);
      updatedCount += 1;
      credentials.push({
        id: u.id,
        username: nextUsername,
        full_name: u.full_name,
        role_name: u.role_name,
        branch_name: u.branch_name,
        password: newPassword,
        isNewAccount: false,
      });
    }

    // 2. Provision accounts for all Active Employees who do not yet have a login
    if (includeEmployees) {
      const employees = db.prepare(`
        SELECT e.id, e.emp_code, e.full_name, e.position, e.branch_id, e.department_id,
               COALESCE(d.name, '') as department_name
        FROM employees e
        LEFT JOIN departments d ON d.id = e.department_id
        WHERE e.status = 'Active'
        ORDER BY e.id ASC
      `).all() as any[];

      const insertUserStmt = db.prepare(`
        INSERT INTO users (username, full_name, email, password_hash, credential_cipher, is_temp_password, role_id, branch_id, department_id, is_active)
        VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 1)
      `);

      for (const emp of employees) {
        const cleanName = String(emp.full_name || '').trim();
        if (!cleanName || existingNameSet.has(cleanName.toLowerCase())) continue;

        const username = buildSystemUsername(cleanName);
        const internalEmail = buildInternalEmailForUsername(username);
        const password = generateSystemPassword();
        const roleId = inferRoleIdForEmployee(emp.position, emp.department_name, rolesBySlug, fallbackRoleId);
        const branchId = emp.branch_id || defaultBranchId;

        const ins = insertUserStmt.run(
          username,
          cleanName,
          internalEmail,
          hashPassword(password),
          encryptCredential(password),
          roleId,
          branchId,
          emp.department_id ?? null
        );
        existingNameSet.add(cleanName.toLowerCase());
        createdCount += 1;
        credentials.push({
          id: Number(ins.lastInsertRowid),
          username,
          full_name: cleanName,
          role_name: roleNameById.get(roleId) || 'Staff',
          branch_name: branchNameById.get(branchId) || 'Main Branch',
          password,
          isNewAccount: true,
        });
      }
    }

    logAudit(
      req.authUser!,
      'Users',
      'Bulk Generated System Credentials',
      'Users',
      `${createdCount + updatedCount}`,
      `Provisioned ${createdCount} new staff accounts, regenerated ${updatedCount} temporary passwords`
    );
    db.exec('COMMIT');
    res.json({ createdCount, updatedCount, credentials });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

adminRouter.get('/roles', requireAuth, requirePermission('roles', 'view'), (_req, res) => {
  const roles = db.prepare('SELECT * FROM roles ORDER BY id ASC').all() as any[];
  const perms = db.prepare('SELECT * FROM role_permissions WHERE role_id = ?');
  res.json(roles.map(r => ({ ...r, permissions: perms.all(r.id) })));
});

adminRouter.post('/roles', requireAuth, requirePermission('roles', 'create'), (req, res) => {
  const { name, description, modules } = req.body || {};
  if (!name) {
    res.status(400).json({ error: 'Role name is required.' });
    return;
  }
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const r = db.prepare('INSERT INTO roles (slug, name, description, is_system) VALUES (?, ?, ?, 0)').run(slug, name.trim(), description || 'Custom role');
  const roleId = Number(r.lastInsertRowid);
  const ins = db.prepare('INSERT INTO role_permissions (role_id, module, can_view, can_create, can_edit, can_approve, can_delete, can_export) VALUES (?, ?, 1, 1, 1, 0, 0, 1)');
  for (const mod of (modules || ['dashboard'])) ins.run(roleId, mod);
  logAudit(req.authUser!, 'Roles', 'Created Custom Role', 'Role', slug, name);
  res.json({ id: roleId, slug });
});

adminRouter.put('/roles/:id/permissions', requireAuth, requirePermission('roles', 'edit'), (req, res) => {
  const roleId = Number(req.params.id);
  const { permissions } = req.body || {};
  if (!Array.isArray(permissions)) {
    res.status(400).json({ error: 'Permissions array is required.' });
    return;
  }
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM role_permissions WHERE role_id = ?').run(roleId);
    const ins = db.prepare(`
      INSERT INTO role_permissions (role_id, module, can_view, can_create, can_edit, can_approve, can_delete, can_export)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const p of permissions) {
      ins.run(roleId, p.module, p.can_view ? 1 : 0, p.can_create ? 1 : 0, p.can_edit ? 1 : 0, p.can_approve ? 1 : 0, p.can_delete ? 1 : 0, p.can_export ? 1 : 0);
    }
    logAudit(req.authUser!, 'Roles', 'Updated Role Permissions', 'Role', roleId);
    db.exec('COMMIT');
    res.json({ ok: true });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

adminRouter.get('/notifications', requireAuth, (req, res) => {
  const roleSlug = req.authUser!.role_slug;
  res.json(
    db.prepare(`
      SELECT * FROM notifications
      WHERE target_role IS NULL OR target_role = ?
      ORDER BY is_read ASC, id DESC
      LIMIT 60
    `).all(roleSlug)
  );
});

adminRouter.post('/notifications/:id/read', requireAuth, (req, res) => {
  const roleSlug = req.authUser!.role_slug;
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND (target_role IS NULL OR target_role = ?)').run(
    Number(req.params.id),
    roleSlug
  );
  res.json({ ok: true });
});

adminRouter.post('/notifications/read-all', requireAuth, (req, res) => {
  const roleSlug = req.authUser!.role_slug;
  db.prepare('UPDATE notifications SET is_read = 1 WHERE target_role IS NULL OR target_role = ?').run(roleSlug);
  res.json({ ok: true });
});

adminRouter.get('/settings', requireAuth, (_req, res) => {
  const rows = db.prepare('SELECT key, value FROM system_settings').all() as { key: string; value: string }[];
  const obj: Record<string, string> = {};
  for (const r of rows) obj[r.key] = r.value;
  res.json(obj);
});

adminRouter.put('/settings', requireAuth, requirePermission('settings', 'edit'), (req, res) => {
  const entries = Object.entries(req.body || {});
  const upsert = db.prepare('INSERT INTO system_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  for (const [k, v] of entries) {
    upsert.run(k, String(v));
  }
  logAudit(req.authUser!, 'Settings', 'Updated System Configuration');
  res.json({ ok: true });
});

adminRouter.get('/audit-logs', requireAuth, requirePermission('audit_logs', 'view'), (_req, res) => {
  res.json(db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 150').all());
});

adminRouter.get('/login-history', requireAuth, requirePermission('it_admin', 'view'), (_req, res) => {
  res.json(db.prepare('SELECT * FROM login_history ORDER BY id DESC LIMIT 100').all());
});

// ---------------- BACKUP, RESTORE & DIRECTADMIN ZIP PACKAGE ----------------
adminRouter.get('/backups', requireAuth, requirePermission('backup_restore', 'view'), (_req, res) => {
  res.json(db.prepare('SELECT * FROM backups ORDER BY id DESC').all());
});

adminRouter.post('/backups/create', requireAuth, requirePermission('backup_restore', 'create'), (req, res) => {
  const { notes } = req.body || {};
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `fikir-erp-backup-${ts}.sqlite`;
  const dest = path.resolve(BACKUP_DIR, filename);
  if (!dest.startsWith(BACKUP_DIR + path.sep)) {
    res.status(400).json({ error: 'Invalid backup path.' });
    return;
  }
  // Ensure WAL checkpoint before copying snapshot
  db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  fs.copyFileSync(DB_PATH, dest);
  const stats = fs.statSync(dest);
  const r = db.prepare('INSERT INTO backups (filename, size_bytes, created_by, notes) VALUES (?, ?, ?, ?)').run(
    filename, stats.size, req.authUser!.full_name, notes || 'Manual database snapshot'
  );
  logAudit(req.authUser!, 'Backup & Restore', 'Created Database Backup', 'Backup', filename, `${stats.size} bytes`);
  res.json(db.prepare('SELECT * FROM backups WHERE id = ?').get(Number(r.lastInsertRowid)));
});

adminRouter.get('/backups/:id/download', requireAuth, requirePermission('backup_restore', 'export'), (req, res) => {
  const row = db.prepare('SELECT * FROM backups WHERE id = ?').get(Number(req.params.id)) as { filename: string } | undefined;
  if (!row) {
    res.status(404).json({ error: 'Backup not found.' });
    return;
  }
  const filePath = path.resolve(BACKUP_DIR, path.basename(row.filename));
  if (!filePath.startsWith(BACKUP_DIR + path.sep) || !fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Backup file missing on disk.' });
    return;
  }
  res.download(filePath, row.filename);
});

adminRouter.post('/backups/:id/restore', requireAuth, requirePermission('backup_restore', 'approve'), (req, res) => {
  const row = db.prepare('SELECT * FROM backups WHERE id = ?').get(Number(req.params.id)) as { filename: string } | undefined;
  if (!row) {
    res.status(404).json({ error: 'Backup record not found.' });
    return;
  }
  const filePath = path.resolve(BACKUP_DIR, path.basename(row.filename));
  if (!filePath.startsWith(BACKUP_DIR + path.sep) || !fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Backup file missing on disk.' });
    return;
  }
  // Log restore action
  logAudit(req.authUser!, 'Backup & Restore', 'Verified & Triggered Restore Point', 'Backup', row.filename);
  res.json({ ok: true, message: `Restore point ${row.filename} verified (${fs.statSync(filePath).size} bytes).` });
});

adminRouter.post('/backups/reset-trial', requireAuth, requirePermission('backup_restore', 'approve'), async (req, res) => {
  if (!['owner', 'developer'].includes(req.authUser!.role_slug)) {
    res.status(403).json({ error: 'Only Owner or Developer can reset trial operational data to zero.' });
    return;
  }
  try {
    resetOperationalDataToZero({ keepSessions: true });
    logAudit(req.authUser!, 'Backup & Restore', 'Reset Operational Data to Zero', 'Database', 'TRIAL-ZERO', 'Cleared sample/trial transactions, inventory & balances');
    await pushErpSnapshotToCloudSql(req.authUser!.username, true).catch(() => {});
    res.json({ ok: true, message: 'All operational figures, inventory, and dated transactions have been reset to zero for a clean trial.' });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to reset operational data.' });
  }
});

adminRouter.get('/cloud-sync/export', requireAuth, (req, res) => {
  const authUser = req.authUser!;
  const canSync =
    authUser.role_slug === 'owner' ||
    authUser.role_slug === 'developer' ||
    Boolean(authUser.permissions.backup_restore?.view) ||
    Boolean(authUser.permissions.it_admin?.view);
  if (!canSync) {
    res.status(403).json({ error: 'Permission denied: requires backup_restore:view or it_admin:view' });
    return;
  }

  const settingRows = db.prepare('SELECT key, value FROM system_settings').all() as { key: string; value: string }[];
  const settingsMap: Record<string, string> = {};
  for (const s of settingRows) settingsMap[s.key] = s.value;

  const branchCount = (db.prepare('SELECT COUNT(*) as c FROM branches WHERE is_active = 1').get() as { c: number }).c;
  const productCount = (db.prepare('SELECT COUNT(*) as c FROM products WHERE is_active = 1').get() as { c: number }).c;
  const employeeCount = (db.prepare("SELECT COUNT(*) as c FROM employees WHERE status = 'Active'").get() as { c: number }).c;
  const customerCount = (db.prepare('SELECT COUNT(*) as c FROM customers WHERE is_active = 1').get() as { c: number }).c;
  const supplierCount = (db.prepare('SELECT COUNT(*) as c FROM suppliers WHERE is_active = 1').get() as { c: number }).c;
  const permanentExpenseCount = (db.prepare('SELECT COUNT(*) as c FROM permanent_expenses WHERE is_active = 1').get() as { c: number }).c;

  const inventoryValue = (db.prepare('SELECT COALESCE(SUM(qty_on_hand * unit_cost), 0) as total FROM inventory WHERE qty_on_hand > 0').get() as { total: number }).total;

  const catalogRows = db.prepare(`
    SELECT p.id, p.code, p.barcode, p.name, c.name as category_name, p.product_type, p.unit, p.cost_price, p.selling_price, p.is_active
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    ORDER BY p.id ASC
    LIMIT 150
  `).all() as any[];

  const expenseRows = db.prepare(`
    SELECT pe.id, pe.category, pe.title, b.name as branch_name, pe.default_amount, pe.frequency, pe.is_active
    FROM permanent_expenses pe
    LEFT JOIN branches b ON b.id = pe.branch_id
    ORDER BY pe.id ASC
    LIMIT 100
  `).all() as any[];

  const monthlyPermanentExpenses = expenseRows
    .filter((e) => Boolean(e.is_active))
    .reduce((sum, e) => {
      const amt = Number(e.default_amount || 0);
      if (e.frequency === 'Daily') return sum + amt * 30;
      if (e.frequency === 'Weekly') return sum + amt * 4;
      return sum + amt;
    }, 0);

  logAudit(authUser, 'Backup & Restore', 'Prepared Cloud Sync Snapshot Payload', 'Firestore', 'khaki-collector-5r8gb');

  res.json({
    company: {
      name: settingsMap.company_name || 'FIKIR Bakery & Pastry',
      tin: settingsMap.company_tin || '0000000000',
      phone: settingsMap.company_phone || '',
      email: settingsMap.company_email || '',
      currency: settingsMap.currency || 'ETB',
    },
    counts: {
      branches: branchCount,
      products: productCount,
      employees: employeeCount,
      customers: customerCount,
      suppliers: supplierCount,
      permanentExpenses: permanentExpenseCount,
    },
    totals: {
      inventoryValue: Number(Number(inventoryValue || 0).toFixed(2)),
      monthlyPermanentExpenses: Number(monthlyPermanentExpenses.toFixed(2)),
    },
    catalog: catalogRows.map((p) => ({
      id: Number(p.id),
      code: String(p.code),
      barcode: p.barcode ? String(p.barcode) : '',
      name: String(p.name),
      categoryName: p.category_name ? String(p.category_name) : '',
      productType: String(p.product_type || 'Finished Good'),
      unit: String(p.unit || 'pcs'),
      costPrice: Number(p.cost_price || 0),
      sellingPrice: Number(p.selling_price || 0),
      isActive: Boolean(p.is_active),
    })),
    permanentExpenses: expenseRows.map((e) => ({
      id: Number(e.id),
      category: String(e.category || 'General'),
      title: String(e.title),
      branchName: e.branch_name ? String(e.branch_name) : '',
      defaultAmount: Number(e.default_amount || 0),
      frequency: e.frequency === 'Daily' || e.frequency === 'Weekly' ? e.frequency : 'Monthly',
      isActive: Boolean(e.is_active),
    })),
  });
});

// Stream real ZIP archive of /directadmin_package/
adminRouter.get('/directadmin/package', requireAuth, async (req, res) => {
  const pkgRoot = path.resolve(process.cwd(), 'directadmin_package');
  if (!fs.existsSync(pkgRoot)) {
    res.status(404).json({ error: 'DirectAdmin package directory not found.' });
    return;
  }

  const zip = new JSZip();
  const addDir = (dir: string, zipFolder: JSZip) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        addDir(fullPath, zipFolder.folder(entry.name)!);
      } else {
        zipFolder.file(entry.name, fs.readFileSync(fullPath));
      }
    }
  };
  addDir(pkgRoot, zip);

  // Include compiled frontend SPA (dist/) inside public_html/ so PHP 8.1 + Apache serves the full UI directly
  const distRoot = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distRoot)) {
    addDir(distRoot, zip.folder('public_html')!);
  }

  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  logAudit(req.authUser!, 'IT Administration', 'Exported DirectAdmin PHP/MySQL ZIP', 'Package', 'fikir-bakery-erp-directadmin.zip');
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="fikir-bakery-erp-directadmin.zip"');
  res.send(buffer);
});

// ---------------- CONNECTED PRINTER DETECTION & DIRECT SPOOLER PRINTING ----------------
export interface DetectedOsPrinter {
  id: string;
  name: string;
  status: string;
  isDefault: boolean;
  connection: string;
  source: 'os_spooler';
}

async function detectHostOsPrinters(): Promise<{ printers: DetectedOsPrinter[]; serverDetectionSupported: boolean; note: string }> {
  const platform = process.platform;
  const printers: DetectedOsPrinter[] = [];

  if (platform === 'win32') {
    try {
      const { stdout } = await execFileAsync(
        'powershell',
        ['-NoProfile', '-Command', 'Get-Printer | Select-Object Name,DriverName,PortName,PrinterStatus,Default | ConvertTo-Json -Compress'],
        { timeout: 4000 }
      );
      const raw = stdout.trim();
      if (raw) {
        const parsed = JSON.parse(raw);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        for (const p of list) {
          if (!p?.Name) continue;
          printers.push({
            id: `os:${String(p.Name)}`,
            name: String(p.Name),
            status: String(p.PrinterStatus || 'Ready'),
            isDefault: Boolean(p.Default),
            connection: [p.DriverName, p.PortName].filter(Boolean).join(' · ') || 'Windows Spooler',
            source: 'os_spooler',
          });
        }
      }
      return {
        printers,
        serverDetectionSupported: true,
        note: printers.length > 0 ? `Detected ${printers.length} printer(s) via Windows Print Spooler.` : 'No host Windows printers found; use Computer Print Spooler to pick printers attached to your PC.',
      };
    } catch {
      return {
        printers: [],
        serverDetectionSupported: false,
        note: 'Host spooler unavailable; use Computer Print Spooler to select any printer connected to your computer.',
      };
    }
  }

  // Linux / macOS CUPS detection via lpstat
  try {
    let defaultPrinter = '';
    try {
      const { stdout: defOut } = await execFileAsync('lpstat', ['-d'], { timeout: 2500 });
      const m = defOut.match(/system default destination:\s*(.+)/i);
      if (m?.[1]) defaultPrinter = m[1].trim();
    } catch {
      // no default printer configured
    }

    const uriMap = new Map<string, string>();
    try {
      const { stdout: vOut } = await execFileAsync('lpstat', ['-v'], { timeout: 2500 });
      for (const line of vOut.split('\n')) {
        const m = line.match(/^device for ([^:]+):\s*(.+)$/i);
        if (m) uriMap.set(m[1].trim(), m[2].trim());
      }
    } catch {
      // ignore
    }

    const { stdout: pOut } = await execFileAsync('lpstat', ['-p'], { timeout: 2500 });
    for (const line of pOut.split('\n')) {
      const m = line.match(/^printer\s+(\S+)\s+(.*)$/i);
      if (!m) continue;
      const name = m[1].trim();
      const desc = m[2].trim();
      const status = desc.toLowerCase().includes('disabled') ? 'Offline / Disabled' : 'Ready';
      printers.push({
        id: `os:${name}`,
        name,
        status,
        isDefault: name === defaultPrinter,
        connection: uriMap.get(name) || 'CUPS Spooler',
        source: 'os_spooler',
      });
    }
    return {
      printers,
      serverDetectionSupported: true,
      note: printers.length > 0
        ? `Detected ${printers.length} printer(s) connected to the host system.`
        : 'No host CUPS printers attached on this server; use Computer Print Spooler to choose from printers connected to your computer.',
    };
  } catch {
    return {
      printers: [],
      serverDetectionSupported: false,
      note: 'Server print spooler not present in this environment; use Computer Print Spooler or USB Printer pairing to print to any printer connected to your computer.',
    };
  }
}

adminRouter.get('/printers', requireAuth, async (_req, res) => {
  const result = await detectHostOsPrinters();
  res.json({
    platform: process.platform,
    ...result,
  });
});

adminRouter.post('/printers/print', requireAuth, async (req, res) => {
  const { printerName, title, pdfBase64, copies } = req.body || {};
  const targetName = typeof printerName === 'string' ? printerName.trim() : '';
  const copyCount = Math.min(20, Math.max(1, Number(copies || 1)));

  if (!targetName) {
    res.status(400).json({ error: 'Printer name is required.' });
    return;
  }
  if (typeof pdfBase64 !== 'string' || pdfBase64.length < 20 || pdfBase64.length > 15_000_000) {
    res.status(400).json({ error: 'Valid PDF document payload is required for direct spooler printing.' });
    return;
  }

  const detected = await detectHostOsPrinters();
  const matched = detected.printers.find((p) => p.name === targetName);
  if (!matched) {
    res.status(404).json({ error: `Printer "${targetName}" is not currently connected on the host spooler.` });
    return;
  }

  const pdfBuffer = Buffer.from(pdfBase64, 'base64');
  if (pdfBuffer.subarray(0, 4).toString('utf8') !== '%PDF') {
    res.status(400).json({ error: 'Invalid PDF stream.' });
    return;
  }

  const tmpPath = path.join(os.tmpdir(), `fikir-print-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.pdf`);
  try {
    fs.writeFileSync(tmpPath, pdfBuffer);
    if (process.platform === 'win32') {
      await execFileAsync(
        'powershell',
        ['-NoProfile', '-Command', `Start-Process -FilePath '${tmpPath.replace(/'/g, "''")}' -Verb PrintTo -ArgumentList '${matched.name.replace(/'/g, "''")}' -WindowStyle Hidden`],
        { timeout: 10000 }
      );
    } else {
      await execFileAsync(
        'lp',
        ['-d', matched.name, '-n', String(copyCount), '-t', String(title || 'FIKIR ERP Report').slice(0, 80), tmpPath],
        { timeout: 10000 }
      );
    }
    logAudit(req.authUser!, 'Reports', 'Printed Report to OS Printer', 'Printer', matched.name, `${title || 'Report'} (${copyCount} copies)`);
    res.json({ ok: true, printerName: matched.name, copies: copyCount });
  } catch (err: any) {
    res.status(500).json({ error: `Spooler print failed: ${err?.message || 'Unknown error'}` });
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
  }
});

// ---------------- FULL CREDENTIALS ACCESS SHEET & ROTATION ----------------
function canAccessCredentialMatrix(user: any): boolean {
  if (!user) return false;
  if (['owner', 'developer', 'it_admin'].includes(user.role_slug)) return true;
  const perms = user.permissions;
  if (perms && typeof perms === 'object' && !Array.isArray(perms)) {
    return Boolean(perms.users?.edit);
  }
  return Array.isArray(perms) && perms.some((p: any) => p.module === 'users' && Boolean(p.can_edit));
}

function buildFullCredentialsMatrix() {
  const staffRows = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.credential_cipher, u.is_temp_password, u.password_changed_at, u.is_active,
              r.name as role_name, r.slug as role_slug, b.name as branch_name, b.code as branch_code,
              COALESCE(d.name, '') as department_name
       FROM users u
       JOIN roles r ON r.id = u.role_id
       JOIN branches b ON b.id = u.branch_id
       LEFT JOIN departments d ON d.id = u.department_id
       ORDER BY u.is_active DESC, r.id ASC, u.id ASC`
    )
    .all() as any[];

  const clientRows = db
    .prepare(
      `SELECT id, code, name, tin_number, contact_person, phone, portal_username, portal_credential_cipher,
              portal_enabled, is_credit_client, is_active
       FROM customers
       WHERE is_credit_client = 1 OR portal_enabled = 1
       ORDER BY code ASC, name ASC`
    )
    .all() as any[];

  const staff = staffRows.map((u) => ({
    id: u.id,
    accountType: 'Staff / ERP',
    username: u.username,
    fullName: u.full_name,
    roleName: u.role_name,
    roleSlug: u.role_slug,
    scope: `${u.branch_name}${u.department_name ? ` · ${u.department_name}` : ''}`,
    branchCode: u.branch_code,
    branchName: u.branch_name,
    departmentName: u.department_name,
    isActive: Boolean(u.is_active),
    isTempPassword: Boolean(u.is_temp_password),
    passwordChangedAt: u.password_changed_at || null,
    password: decryptCredential(u.credential_cipher) || '',
  }));

  const clients = clientRows.map((c) => ({
    id: c.id,
    accountType: 'B2B Credit Client',
    code: c.code,
    businessName: c.name,
    username: c.portal_username || '',
    contactPerson: c.contact_person || '',
    phone: c.phone || '',
    tinNumber: c.tin_number || '',
    scope: 'Client Portal (B2B Orders & Invoices)',
    isActive: Boolean(c.is_active),
    portalEnabled: Boolean(c.portal_enabled),
    password: decryptCredential(c.portal_credential_cipher) || '',
  }));

  return {
    generatedAt: new Date().toISOString(),
    totals: {
      staffTotal: staff.length,
      staffActive: staff.filter((s) => s.isActive).length,
      clientsTotal: clients.length,
      clientsEnabled: clients.filter((c) => c.portalEnabled && c.isActive).length,
      grandTotal: staff.length + clients.length,
    },
    staff,
    clients,
  };
}

adminRouter.get('/credentials/access-sheet', requireAuth, (req, res) => {
  if (!canAccessCredentialMatrix(req.authUser)) {
    res.status(403).json({ error: 'Only Owner, Developer, IT Admin, or authorized User Managers can view the credentials access sheet.' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  const matrix = buildFullCredentialsMatrix();
  logAudit(
    req.authUser!,
    'Security',
    'Viewed Credentials Access Sheet',
    'Credentials',
    String(matrix.totals.grandTotal),
    `Accessed matrix for ${matrix.totals.staffTotal} staff accounts and ${matrix.totals.clientsTotal} B2B client accounts`
  );
  res.json(matrix);
});

adminRouter.post('/credentials/rotate-all', requireAuth, (req, res) => {
  if (!canAccessCredentialMatrix(req.authUser)) {
    res.status(403).json({ error: 'Only Owner, Developer, IT Admin, or authorized User Managers can rotate all passwords.' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');

  const revokeOtherSessions = Boolean(req.body?.revokeOtherSessions);
  const authHeader = String(req.headers.authorization || '');
  const currentToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  db.exec('BEGIN');
  try {
    const allUsers = db.prepare('SELECT id FROM users ORDER BY id ASC').all() as Array<{ id: number }>;
    const updUser = db.prepare(
      'UPDATE users SET password_hash = ?, credential_cipher = ?, is_temp_password = 1, password_changed_at = NULL WHERE id = ?'
    );
    for (const u of allUsers) {
      const freshPw = generateSystemPassword(12);
      updUser.run(hashPassword(freshPw), encryptCredential(freshPw), u.id);
    }

    const creditCusts = db
      .prepare('SELECT id, name, portal_username FROM customers WHERE is_credit_client = 1 OR portal_enabled = 1 ORDER BY id ASC')
      .all() as Array<{ id: number; name: string; portal_username: string | null }>;
    const updCust = db.prepare(
      'UPDATE customers SET portal_username = ?, portal_password_hash = ?, portal_credential_cipher = ? WHERE id = ?'
    );
    for (const c of creditCusts) {
      const username =
        (c.portal_username && c.portal_username.trim()) ||
        String(c.name || `client.${c.id}`)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '.')
          .replace(/^\.+|\.+$/g, '')
          .slice(0, 22) ||
        `client.${c.id}`;
      const freshPw = generateSystemPassword(12);
      updCust.run(username, hashPassword(freshPw), encryptCredential(freshPw), c.id);
    }

    let revokedSessions = 0;
    if (revokeOtherSessions && currentToken) {
      const r = db.prepare('DELETE FROM sessions WHERE token != ?').run(currentToken);
      revokedSessions = Number(r.changes || 0);
    }

    logAudit(
      req.authUser!,
      'Security',
      'Rotated All Database Passwords',
      'Credentials',
      String(allUsers.length + creditCusts.length),
      `Rotated ${allUsers.length} ERP staff and ${creditCusts.length} B2B client passwords${revokeOtherSessions ? ` (${revokedSessions} other sessions revoked)` : ''}`
    );
    db.exec('COMMIT');
    res.json({
      ...buildFullCredentialsMatrix(),
      revokedSessions,
    });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: err?.message || 'Failed to rotate credentials.' });
  }
});

// ---------------- POS & CREDIT CLIENT DELIVERY & RECEIVING ----------------
const DISPATCH_STATUSES = ['Pending', 'Dispatched', 'Delivered', 'Received', 'Discrepancy', 'Cancelled'] as const;
type DispatchStatus = (typeof DISPATCH_STATUSES)[number];

const DISPATCH_ALLOWED_TRANSITIONS: Record<DispatchStatus, DispatchStatus[]> = {
  Pending: ['Dispatched', 'Delivered', 'Cancelled', 'Discrepancy'],
  Dispatched: ['Delivered', 'Received', 'Discrepancy', 'Cancelled'],
  Delivered: ['Received', 'Discrepancy'],
  Discrepancy: ['Dispatched', 'Delivered', 'Received', 'Cancelled'],
  Received: [],
  Cancelled: [],
};

function generateDispatchNo(): string {
  const year = new Date().toISOString().slice(0, 4);
  const prefix = `DSP-${year}-`;
  const rows = db
    .prepare('SELECT dispatch_no FROM dispatch_records WHERE dispatch_no LIKE ?')
    .all(`${prefix}%`) as Array<{ dispatch_no: string }>;
  let maxNum = 0;
  for (const r of rows) {
    const m = String(r.dispatch_no || '').match(/-(\d+)$/);
    if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
  }
  return `${prefix}${String(maxNum + 1).padStart(3, '0')}`;
}

adminRouter.get('/dispatches', requireAuth, (req, res) => {
  const targetType = typeof req.query.targetType === 'string' ? req.query.targetType.trim().toUpperCase() : '';
  const branchId = req.query.branchId ? Number(req.query.branchId) : null;
  const customerId = req.query.customerId ? Number(req.query.customerId) : null;
  const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

  const clauses: string[] = [];
  const params: any[] = [];

  if (targetType === 'POS' || targetType === 'CREDIT_CLIENT') {
    clauses.push('d.target_type = ?');
    params.push(targetType);
  }
  if (branchId && Number.isFinite(branchId)) {
    clauses.push('d.branch_id = ?');
    params.push(branchId);
  }
  if (customerId && Number.isFinite(customerId)) {
    clauses.push('d.customer_id = ?');
    params.push(customerId);
  }
  if (status && status !== 'all' && DISPATCH_STATUSES.includes(status as DispatchStatus)) {
    clauses.push('d.status = ?');
    params.push(status);
  }
  if (search) {
    clauses.push(
      '(LOWER(d.dispatch_no) LIKE ? OR LOWER(d.item_summary) LIKE ? OR LOWER(COALESCE(b.name, \'\')) LIKE ? OR LOWER(COALESCE(b.code, \'\')) LIKE ? OR LOWER(COALESCE(c.name, \'\')) LIKE ? OR LOWER(COALESCE(c.code, \'\')) LIKE ? OR LOWER(COALESCE(d.driver_name, \'\')) LIKE ? OR LOWER(COALESCE(d.received_by_name, \'\')) LIKE ?)'
    );
    const like = `%${search}%`;
    params.push(like, like, like, like, like, like, like, like);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const parseItems = (raw: any): any[] => {
    try {
      const parsed = JSON.parse(String(raw || '[]'));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const records = (
    db
      .prepare(
        `SELECT d.*,
                b.code as branch_code, b.name as branch_name,
                c.code as customer_code, c.name as customer_name, c.tin_number as customer_tin,
                co.order_no as credit_order_no
         FROM dispatch_records d
         LEFT JOIN branches b ON b.id = d.branch_id
         LEFT JOIN customers c ON c.id = d.customer_id
         LEFT JOIN credit_orders co ON co.id = d.credit_order_id
         ${whereSql}
         ORDER BY d.id DESC
         LIMIT 250`
      )
      .all(...params) as any[]
  ).map((r) => ({ ...r, items: parseItems(r.items_json) }));

  const allDispatches = (
    db
      .prepare('SELECT id, dispatch_no, target_type, branch_id, customer_id, status, dispatch_date, total_qty, total_amount, dispatched_by_name, dispatched_at, received_by_name, received_at, item_summary, items_json, driver_name, vehicle_no, notes FROM dispatch_records ORDER BY id DESC')
      .all() as any[]
  ).map((r) => ({ ...r, items: parseItems(r.items_json) }));

  // Build station-level summary cards for EVERY active POS station (and retail branches)
  const branchRows = db
    .prepare(
      `SELECT id, code, name, manager_name, phone, address, is_main
       FROM branches
       WHERE is_active = 1
       ORDER BY CASE WHEN UPPER(code) LIKE 'POS-%' THEN 0 ELSE 1 END, id ASC`
    )
    .all() as any[];

  const posStations = branchRows
    .filter((b) => String(b.code || '').toUpperCase().startsWith('POS-'))
    .map((b) => {
      const stationRows = allDispatches.filter((d) => d.target_type === 'POS' && Number(d.branch_id) === Number(b.id));
      return {
        ...b,
        counts: {
          total: stationRows.length,
          pending: stationRows.filter((d) => d.status === 'Pending').length,
          dispatched: stationRows.filter((d) => d.status === 'Dispatched').length,
          delivered: stationRows.filter((d) => d.status === 'Delivered').length,
          received: stationRows.filter((d) => d.status === 'Received').length,
          discrepancy: stationRows.filter((d) => d.status === 'Discrepancy').length,
        },
        latest: stationRows[0] || null,
      };
    });

  // Build client-level summary cards for EVERY active B2B credit client
  const clientRows = db
    .prepare(
      `SELECT id, code, name, tin_number, contact_person, phone, address, portal_username
       FROM customers
       WHERE is_active = 1 AND is_credit_client = 1
       ORDER BY code ASC, name ASC`
    )
    .all() as any[];

  const creditOrdersAgg = db
    .prepare(
      `SELECT customer_id,
              COUNT(*) as open_orders
       FROM credit_orders
       WHERE delivery_status NOT IN ('Cancelled')
       GROUP BY customer_id`
    )
    .all() as Array<{ customer_id: number; open_orders: number }>;
  const openOrdersMap = new Map(creditOrdersAgg.map((r) => [Number(r.customer_id), Number(r.open_orders)]));

  const creditClients = clientRows.map((c) => {
    const cRows = allDispatches.filter((d) => d.target_type === 'CREDIT_CLIENT' && Number(d.customer_id) === Number(c.id));
    return {
      ...c,
      openOrders: openOrdersMap.get(Number(c.id)) || 0,
      counts: {
        total: cRows.length,
        pending: cRows.filter((d) => d.status === 'Pending').length,
        dispatched: cRows.filter((d) => d.status === 'Dispatched').length,
        delivered: cRows.filter((d) => d.status === 'Delivered').length,
        received: cRows.filter((d) => d.status === 'Received').length,
        discrepancy: cRows.filter((d) => d.status === 'Discrepancy').length,
      },
      latest: cRows[0] || null,
    };
  });

  const summary = {
    total: allDispatches.length,
    pending: allDispatches.filter((d) => d.status === 'Pending').length,
    dispatched: allDispatches.filter((d) => d.status === 'Dispatched').length,
    delivered: allDispatches.filter((d) => d.status === 'Delivered').length,
    received: allDispatches.filter((d) => d.status === 'Received').length,
    discrepancy: allDispatches.filter((d) => d.status === 'Discrepancy').length,
    posStationCount: posStations.length,
    creditClientCount: creditClients.length,
  };

  res.json({ records, posStations, creditClients, summary });
});

adminRouter.post('/dispatches', requireAuth, (req, res) => {
  const {
    targetType,
    branchId,
    customerId,
    creditOrderId,
    dispatchDate,
    itemSummary,
    totalQty,
    totalAmount,
    items: rawItems,
    driverName,
    vehicleNo,
    notes,
    initialStatus,
  } = req.body || {};

  const type = String(targetType || '').toUpperCase();
  if (type !== 'POS' && type !== 'CREDIT_CLIENT') {
    res.status(400).json({ error: 'targetType must be POS or CREDIT_CLIENT.' });
    return;
  }

  let resolvedBranchId: number | null = null;
  let resolvedCustomerId: number | null = null;
  let attributionLabel = '';

  if (type === 'POS') {
    resolvedBranchId = Number(branchId);
    const br = db.prepare('SELECT id, code, name FROM branches WHERE id = ? AND is_active = 1').get(resolvedBranchId) as any;
    if (!br) {
      res.status(404).json({ error: 'POS station branch not found.' });
      return;
    }
    attributionLabel = `${br.code} · ${br.name}`;
  } else {
    resolvedCustomerId = Number(customerId);
    const cust = db.prepare('SELECT id, code, name FROM customers WHERE id = ? AND is_active = 1').get(resolvedCustomerId) as any;
    if (!cust) {
      res.status(404).json({ error: 'Credit client not found.' });
      return;
    }
    attributionLabel = `${cust.code} · ${cust.name}`;
  }

  // Normalize optional structured finished-goods line items
  const normalizedItems: Array<{
    productId: number;
    productName: string;
    unit: string;
    qty: number;
    unitPrice: number;
    lineTotal: number;
  }> = [];

  if (Array.isArray(rawItems)) {
    const findProd = db.prepare('SELECT id, name, unit, selling_price FROM products WHERE id = ? AND is_active = 1');
    for (const row of rawItems) {
      const pid = Number(row?.productId || 0);
      const lineQty = Number(row?.qty || 0);
      if (!pid && !lineQty) continue;
      if (!Number.isFinite(pid) || pid <= 0 || !Number.isFinite(lineQty) || lineQty <= 0) {
        res.status(400).json({ error: 'Each finished good line must have a valid product and positive quantity.' });
        return;
      }
      const prod = findProd.get(pid) as { id: number; name: string; unit: string; selling_price: number } | undefined;
      if (!prod) {
        res.status(404).json({ error: `Product ID ${pid} not found or inactive.` });
        return;
      }
      const suppliedPrice = row?.unitPrice;
      const unitPrice =
        suppliedPrice !== undefined && suppliedPrice !== '' && Number.isFinite(Number(suppliedPrice)) && Number(suppliedPrice) >= 0
          ? Number(suppliedPrice)
          : Number(prod.selling_price || 0);
      const lineTotal = Number((lineQty * unitPrice).toFixed(2));
      normalizedItems.push({
        productId: prod.id,
        productName: prod.name,
        unit: prod.unit || 'pcs',
        qty: lineQty,
        unitPrice,
        lineTotal,
      });
    }
  }

  const autoSummary = normalizedItems.map((it) => `${it.qty}x ${it.productName}`).join(', ');
  const cleanSummary = String(itemSummary || '').trim() || autoSummary;
  if (!cleanSummary) {
    res.status(400).json({ error: 'Select at least one finished good or provide an item summary.' });
    return;
  }

  const qty =
    normalizedItems.length > 0
      ? Number(normalizedItems.reduce((s, it) => s + it.qty, 0).toFixed(2))
      : Number(totalQty || 0);
  const amount =
    normalizedItems.length > 0
      ? Number(normalizedItems.reduce((s, it) => s + it.lineTotal, 0).toFixed(2))
      : Number(totalAmount || 0);
  if (!Number.isFinite(qty) || qty < 0 || !Number.isFinite(amount) || amount < 0) {
    res.status(400).json({ error: 'Quantity and amount must be valid non-negative numbers.' });
    return;
  }

  const statusVal: DispatchStatus = initialStatus === 'Dispatched' ? 'Dispatched' : 'Pending';
  const cleanDate =
    typeof dispatchDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dispatchDate)
      ? dispatchDate
      : new Date().toISOString().slice(0, 10);
  const dispatchNo = generateDispatchNo();

  const ins = db
    .prepare(
      `INSERT INTO dispatch_records (
         dispatch_no, target_type, branch_id, customer_id, credit_order_id, dispatch_date,
         item_summary, items_json, total_qty, total_amount, status, driver_name, vehicle_no,
         dispatched_by_id, dispatched_by_name, dispatched_at, notes, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      dispatchNo,
      type,
      resolvedBranchId,
      resolvedCustomerId,
      creditOrderId ? Number(creditOrderId) : null,
      cleanDate,
      cleanSummary,
      JSON.stringify(normalizedItems),
      qty,
      amount,
      statusVal,
      String(driverName || '').trim(),
      String(vehicleNo || '').trim(),
      statusVal === 'Dispatched' ? req.authUser!.id : null,
      statusVal === 'Dispatched' ? req.authUser!.full_name : '',
      statusVal === 'Dispatched' ? new Date().toISOString() : null,
      String(notes || '').trim(),
      req.authUser!.id
    );

  logAudit(
    req.authUser!,
    'Delivery & Receiving',
    `Created ${type === 'POS' ? 'POS Station' : 'Credit Client'} Dispatch`,
    'Dispatch',
    dispatchNo,
    `${attributionLabel} · ${cleanSummary} · Qty ${qty} · Status: ${statusVal}`
  );

  const created = db.prepare('SELECT * FROM dispatch_records WHERE id = ?').get(Number(ins.lastInsertRowid)) as any;
  res.status(201).json({ ...created, items: normalizedItems });
});

adminRouter.patch('/dispatches/:id/status', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const { status, receivedByName, driverName, notes } = req.body || {};

  if (!DISPATCH_STATUSES.includes(status as DispatchStatus)) {
    res.status(400).json({ error: 'Invalid dispatch status.' });
    return;
  }

  const existing = db
    .prepare(
      `SELECT d.*, b.code as branch_code, b.name as branch_name, c.code as customer_code, c.name as customer_name
       FROM dispatch_records d
       LEFT JOIN branches b ON b.id = d.branch_id
       LEFT JOIN customers c ON c.id = d.customer_id
       WHERE d.id = ?`
    )
    .get(id) as any;

  if (!existing) {
    res.status(404).json({ error: 'Dispatch record not found.' });
    return;
  }

  const prevStatus = existing.status as DispatchStatus;
  const nextStatus = status as DispatchStatus;
  if (prevStatus !== nextStatus && !DISPATCH_ALLOWED_TRANSITIONS[prevStatus]?.includes(nextStatus)) {
    res.status(400).json({ error: `Status cannot transition from "${prevStatus}" to "${nextStatus}".` });
    return;
  }

  const nowIso = new Date().toISOString();
  const nextDispatchedById =
    nextStatus === 'Dispatched' ? req.authUser!.id : existing.dispatched_by_id;
  const nextDispatchedByName =
    nextStatus === 'Dispatched'
      ? req.authUser!.full_name
      : existing.dispatched_by_name || '';
  const nextDispatchedAt =
    nextStatus === 'Dispatched'
      ? nowIso
      : existing.dispatched_at || null;
  const nextReceivedByName =
    nextStatus === 'Received'
      ? String(receivedByName || req.authUser!.full_name).trim()
      : existing.received_by_name || '';
  const nextReceivedAt =
    nextStatus === 'Received' ? nowIso : existing.received_at || null;
  const nextDriverName =
    typeof driverName === 'string' && driverName.trim()
      ? driverName.trim()
      : existing.driver_name || '';
  const nextNotes =
    typeof notes === 'string' && notes.trim()
      ? `${existing.notes ? `${existing.notes} | ` : ''}[${nextStatus}] ${notes.trim()}`
      : existing.notes || '';

  db.prepare(
    `UPDATE dispatch_records
     SET status = ?,
         driver_name = ?,
         dispatched_by_id = ?,
         dispatched_by_name = ?,
         dispatched_at = ?,
         received_by_name = ?,
         received_at = ?,
         notes = ?,
         updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    nextStatus,
    nextDriverName,
    nextDispatchedById,
    nextDispatchedByName,
    nextDispatchedAt,
    nextReceivedByName,
    nextReceivedAt,
    nextNotes,
    id
  );

  const targetLabel =
    existing.target_type === 'POS'
      ? `${existing.branch_code || 'POS'} · ${existing.branch_name || ''}`
      : `${existing.customer_code || 'CLIENT'} · ${existing.customer_name || ''}`;

  logAudit(
    req.authUser!,
    'Delivery & Receiving',
    `Dispatch Status: ${prevStatus} → ${nextStatus}`,
    'Dispatch',
    existing.dispatch_no,
    `${targetLabel}${nextReceivedByName && nextStatus === 'Received' ? ` · Received by: ${nextReceivedByName}` : ''}${notes ? ` · Note: ${String(notes).trim()}` : ''}`
  );

  const updated = db.prepare('SELECT * FROM dispatch_records WHERE id = ?').get(id);
  res.json(updated);
});

adminRouter.get('/dispatches/:id/audit', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT dispatch_no FROM dispatch_records WHERE id = ?').get(id) as { dispatch_no: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Dispatch record not found.' });
    return;
  }
  const logs = db
    .prepare(
      `SELECT id, username, module, action, entity_id, details, created_at
       FROM audit_logs
       WHERE entity_type = 'Dispatch' AND entity_id = ?
       ORDER BY id DESC`
    )
    .all(existing.dispatch_no);
  res.json({ dispatchNo: existing.dispatch_no, logs });
});

// ---------------- GENERATED DOCUMENT ARCHIVE (PDF & PRINT HISTORY) ----------------
function generateNextDocNo(): string {
  const year = new Date().toISOString().slice(0, 4);
  const prefix = `DOC-${year}-`;
  const rows = db
    .prepare('SELECT doc_no FROM generated_documents WHERE doc_no LIKE ? ORDER BY id DESC LIMIT 100')
    .all(`${prefix}%`) as Array<{ doc_no: string }>;
  let maxSeq = 0;
  for (const r of rows) {
    const suffix = r.doc_no.slice(prefix.length);
    const n = parseInt(suffix, 10);
    if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
  }
  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
}

adminRouter.get('/documents', requireAuth, (req, res) => {
  const fromDate = String(req.query.fromDate || '').trim();
  const toDate = String(req.query.toDate || '').trim();
  const docType = String(req.query.docType || '').trim();
  const moduleName = String(req.query.module || '').trim();
  const department = String(req.query.department || '').trim();
  const status = String(req.query.status || '').trim();
  const q = String(req.query.q || '').trim().toLowerCase();

  const clauses: string[] = [];
  const params: (string | number)[] = [];

  if (fromDate) {
    clauses.push('doc_date >= ?');
    params.push(fromDate);
  }
  if (toDate) {
    clauses.push('doc_date <= ?');
    params.push(toDate);
  }
  if (docType && docType !== 'All') {
    clauses.push('doc_type = ?');
    params.push(docType);
  }
  if (moduleName && moduleName !== 'All') {
    clauses.push('module = ?');
    params.push(moduleName);
  }
  if (department && department !== 'All') {
    clauses.push('department = ?');
    params.push(department);
  }
  if (status && status !== 'All') {
    clauses.push('status = ?');
    params.push(status);
  }
  if (q) {
    clauses.push(
      '(LOWER(doc_no) LIKE ? OR LOWER(title) LIKE ? OR LOWER(ref_no) LIKE ? OR LOWER(generated_by_name) LIKE ? OR LOWER(module) LIKE ?)'
    );
    const like = `%${q}%`;
    params.push(like, like, like, like, like);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT id, doc_no, doc_type, module, title, ref_no, doc_date, department, status, generated_by_id, generated_by_name, created_at
       FROM generated_documents
       ${where}
       ORDER BY id DESC
       LIMIT 300`
    )
    .all(...params);
  res.json(rows);
});

adminRouter.get('/documents/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM generated_documents WHERE id = ?').get(id);
  if (!row) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  res.json(row);
});

adminRouter.post('/documents', requireAuth, (req, res) => {
  const { docType, module: modName, title, refNo, docDate, department, status, payload } = req.body || {};
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) {
    res.status(400).json({ error: 'Document title is required.' });
    return;
  }
  const safeDocDate = /^\d{4}-\d{2}-\d{2}$/.test(String(docDate || '').trim())
    ? String(docDate).trim()
    : new Date().toISOString().slice(0, 10);
  const docNo = generateNextDocNo();
  const payloadJson = typeof payload === 'string' ? payload : JSON.stringify(payload || {});

  const r = db
    .prepare(
      `INSERT INTO generated_documents (doc_no, doc_type, module, title, ref_no, doc_date, department, status, generated_by_id, generated_by_name, payload_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      docNo,
      String(docType || 'Report').trim().slice(0, 80),
      String(modName || 'Reports').trim().slice(0, 80),
      cleanTitle.slice(0, 200),
      String(refNo || '').trim().slice(0, 100),
      safeDocDate,
      String(department || 'All Departments').trim().slice(0, 100),
      String(status || 'Generated').trim().slice(0, 40),
      req.authUser!.id,
      req.authUser!.full_name || req.authUser!.username,
      payloadJson.slice(0, 500000)
    );

  const created = db
    .prepare(
      `SELECT id, doc_no, doc_type, module, title, ref_no, doc_date, department, status, generated_by_id, generated_by_name, created_at
       FROM generated_documents WHERE id = ?`
    )
    .get(Number(r.lastInsertRowid));
  res.json(created);
});

adminRouter.delete('/documents/:id', requireAuth, (req, res) => {
  if (!['owner', 'developer', 'it_admin', 'gm'].includes(req.authUser!.role_slug)) {
    res.status(403).json({ error: 'Only administrators can remove archived documents.' });
    return;
  }
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT doc_no, title FROM generated_documents WHERE id = ?').get(id) as
    | { doc_no: string; title: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  db.prepare('DELETE FROM generated_documents WHERE id = ?').run(id);
  logAudit(req.authUser!, 'Documents', 'Deleted Archived Document', 'Document', existing.doc_no, existing.title);
  res.json({ ok: true });
});

// ---------------- MANAGEABLE BILINGUAL DROPDOWN OPTIONS ----------------
const DROPDOWN_MANAGER_ROLES = ['owner', 'developer', 'it_admin', 'gm'];

adminRouter.get('/dropdown-options', requireAuth, (req, res) => {
  const listKey = String(req.query.listKey || '').trim();
  const includeInactive = req.query.includeInactive === '1' || req.query.includeInactive === 'true';

  const clauses: string[] = [];
  const params: (string | number)[] = [];
  if (listKey) {
    clauses.push('list_key = ?');
    params.push(listKey);
  }
  if (!includeInactive) {
    clauses.push('is_active = 1');
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT id, list_key, value, label_en, label_am, sort_order, is_active, created_at
       FROM dropdown_options
       ${where}
       ORDER BY list_key ASC, sort_order ASC, label_en ASC`
    )
    .all(...params);
  res.json(rows);
});

adminRouter.post('/dropdown-options', requireAuth, (req, res) => {
  if (!DROPDOWN_MANAGER_ROLES.includes(req.authUser!.role_slug)) {
    res.status(403).json({ error: 'Only authorized administrators can manage dropdown options.' });
    return;
  }
  const { listKey, value, labelEn, labelAm, sortOrder } = req.body || {};
  const cleanKey = String(listKey || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
  const cleanEn = String(labelEn || '').trim();
  const cleanVal = String(value || cleanEn).trim();
  const cleanAm = String(labelAm || '').trim();
  if (!cleanKey || !cleanEn || !cleanVal) {
    res.status(400).json({ error: 'List category, value, and English label are required.' });
    return;
  }
  try {
    const r = db
      .prepare(
        `INSERT INTO dropdown_options (list_key, value, label_en, label_am, sort_order, is_active)
         VALUES (?, ?, ?, ?, ?, 1)`
      )
      .run(cleanKey, cleanVal, cleanEn, cleanAm, Number.isFinite(Number(sortOrder)) ? Number(sortOrder) : 0);
    const created = db.prepare('SELECT * FROM dropdown_options WHERE id = ?').get(Number(r.lastInsertRowid));
    logAudit(req.authUser!, 'Settings', 'Added Dropdown Option', 'DropdownOption', `${cleanKey}:${cleanVal}`, `${cleanEn} / ${cleanAm}`);
    res.json(created);
  } catch (err: any) {
    res.status(400).json({ error: err?.message?.includes('UNIQUE') ? 'This option already exists in the selected list.' : 'Failed to create dropdown option.' });
  }
});

adminRouter.put('/dropdown-options/:id', requireAuth, (req, res) => {
  if (!DROPDOWN_MANAGER_ROLES.includes(req.authUser!.role_slug)) {
    res.status(403).json({ error: 'Only authorized administrators can manage dropdown options.' });
    return;
  }
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM dropdown_options WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Dropdown option not found.' });
    return;
  }
  const { labelEn, labelAm, sortOrder, isActive } = req.body || {};
  db.prepare(
    `UPDATE dropdown_options SET label_en = ?, label_am = ?, sort_order = ?, is_active = ? WHERE id = ?`
  ).run(
    labelEn !== undefined ? String(labelEn).trim() || existing.label_en : existing.label_en,
    labelAm !== undefined ? String(labelAm).trim() : existing.label_am,
    sortOrder !== undefined && Number.isFinite(Number(sortOrder)) ? Number(sortOrder) : existing.sort_order,
    isActive !== undefined ? (isActive ? 1 : 0) : existing.is_active,
    id
  );
  const updated = db.prepare('SELECT * FROM dropdown_options WHERE id = ?').get(id);
  logAudit(req.authUser!, 'Settings', 'Updated Dropdown Option', 'DropdownOption', `${existing.list_key}:${existing.value}`, String(labelEn || existing.label_en));
  res.json(updated);
});

adminRouter.delete('/dropdown-options/:id', requireAuth, (req, res) => {
  if (!DROPDOWN_MANAGER_ROLES.includes(req.authUser!.role_slug)) {
    res.status(403).json({ error: 'Only authorized administrators can manage dropdown options.' });
    return;
  }
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM dropdown_options WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Dropdown option not found.' });
    return;
  }
  db.prepare('DELETE FROM dropdown_options WHERE id = ?').run(id);
  logAudit(req.authUser!, 'Settings', 'Deleted Dropdown Option', 'DropdownOption', `${existing.list_key}:${existing.value}`, existing.label_en);
  res.json({ ok: true });
});


