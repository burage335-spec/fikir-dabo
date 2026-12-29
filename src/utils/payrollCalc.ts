// Shared Ethiopian Payroll Net-to-Gross ("Gross-Up") calculation engine.
// The Basic Salary entered for each employee represents the monthly NET
// take-home salary the employee receives. Income Tax (PAYE), Employee Pension
// (7%), and Employer Pension (11%) are calculated on top of it.

export const EMPLOYEE_PENSION_RATE = 0.07; // 7% employee contribution
export const EMPLOYER_PENSION_RATE = 0.11; // 11% employer contribution
export const TOTAL_PENSION_RATE = 0.18; // 18% total remitted to tax/pension authority

export function round2(n: number): number {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

/**
 * Ethiopian progressive monthly employment income tax (PAYE) schedule (ETB):
 *   0 – 2,000      :  0% (deduction 0)
 *   2,001 – 4,000  : 15% (deduction 300)
 *   4,001 – 7,000  : 20% (deduction 500)
 *   7,001 – 10,000 : 25% (deduction 850)
 *   10,001 – 14,000: 30% (deduction 1,350)
 *   Over 14,000    : 35% (deduction 2,050)
 */
export function computeEthiopianIncomeTax(taxable: number): number {
  const t = Math.max(0, Number(taxable || 0));
  if (t <= 2000) return 0;
  if (t <= 4000) return Math.max(0, t * 0.15 - 300);
  if (t <= 7000) return t * 0.2 - 500;
  if (t <= 10000) return t * 0.25 - 850;
  if (t <= 14000) return t * 0.3 - 1350;
  return t * 0.35 - 2050;
}

/**
 * Closed-form inverse: solves Gross Basic Salary G such that
 *   G - IncomeTax(G) - 0.07 * G = targetNet
 *
 * Bracket Net boundaries (continuous across every tier):
 *   G <= 2,000   => Net <= 1,860.00   (0.93 * G)
 *   G <= 4,000   => Net <= 3,420.00   (0.78 * G + 300)
 *   G <= 7,000   => Net <= 5,610.00   (0.73 * G + 500)
 *   G <= 10,000  => Net <= 7,650.00   (0.68 * G + 850)
 *   G <= 14,000  => Net <= 10,170.00  (0.63 * G + 1,350)
 *   G >  14,000  => Net >  10,170.00  (0.58 * G + 2,050)
 */
export function solveGrossBasicFromNet(targetNetInput: number): number {
  const targetNet = Math.max(0, round2(targetNetInput));
  if (targetNet <= 0) return 0;

  let rawGross: number;
  if (targetNet <= 1860) {
    rawGross = targetNet / 0.93;
  } else if (targetNet <= 3420) {
    rawGross = (targetNet - 300) / 0.78;
  } else if (targetNet <= 5610) {
    rawGross = (targetNet - 500) / 0.73;
  } else if (targetNet <= 7650) {
    rawGross = (targetNet - 850) / 0.68;
  } else if (targetNet <= 10170) {
    rawGross = (targetNet - 1350) / 0.63;
  } else {
    rawGross = (targetNet - 2050) / 0.58;
  }

  let gross = round2(rawGross);
  // Penny-level reconciliation so Gross - Tax - EmployeePension(7%) === targetNet
  for (let i = 0; i < 4; i++) {
    const tax = round2(computeEthiopianIncomeTax(gross));
    const empPen = round2(gross * EMPLOYEE_PENSION_RATE);
    const diff = round2(targetNet - (gross - tax - empPen));
    if (Math.abs(diff) < 0.005) break;
    gross = round2(gross + diff);
  }
  return gross;
}

export interface NetToGrossPayrollResult {
  basicSalaryNetTarget: number;
  grossBasicSalary: number;
  allowances: number;
  overtimePay: number;
  bonuses: number;
  grossTotal: number;
  taxableIncome: number;
  incomeTax: number;
  employeePension: number;
  employerPension: number;
  totalPension: number;
  totalDeductions: number;
  netSalary: number;
  totalCompanyCost: number;
}

export function computeNetToGrossPayrollItem(input: {
  basicSalary: number;
  housingAllowance?: number;
  transportAllowance?: number;
  overtimePay?: number;
  bonuses?: number;
  advances?: number;
}): NetToGrossPayrollResult {
  const basicSalaryNetTarget = Math.max(0, round2(input.basicSalary || 0));
  const housingAllowance = Math.max(0, round2(input.housingAllowance || 0));
  const transportAllowance = Math.max(0, round2(input.transportAllowance || 0));
  const allowances = round2(housingAllowance + transportAllowance);
  const overtimePay = Math.max(0, round2(input.overtimePay || 0));
  const bonuses = Math.max(0, round2(input.bonuses || 0));
  const advances = Math.max(0, round2(input.advances || 0));

  const grossBasicSalary = solveGrossBasicFromNet(basicSalaryNetTarget);
  const taxableIncome = round2(grossBasicSalary + overtimePay + housingAllowance + bonuses);
  const incomeTax = round2(computeEthiopianIncomeTax(taxableIncome));
  const employeePension = round2(grossBasicSalary * EMPLOYEE_PENSION_RATE);
  const employerPension = round2(grossBasicSalary * EMPLOYER_PENSION_RATE);
  const totalPension = round2(employeePension + employerPension);
  const grossTotal = round2(grossBasicSalary + allowances + overtimePay + bonuses);
  const totalDeductions = round2(incomeTax + employeePension + advances);
  const netSalary = round2(grossTotal - totalDeductions);
  const totalCompanyCost = round2(grossTotal + employerPension);

  return {
    basicSalaryNetTarget,
    grossBasicSalary,
    allowances,
    overtimePay,
    bonuses,
    grossTotal,
    taxableIncome,
    incomeTax,
    employeePension,
    employerPension,
    totalPension,
    totalDeductions,
    netSalary,
    totalCompanyCost,
  };
}

/**
 * Helper for UI display when reading older payroll_items rows that may have
 * gross_salary = 0 or employer_pension = 0 before recalculation.
 */
export function resolvePayrollItemDisplay(it: any) {
  const grossSalary =
    Number(it.gross_salary || 0) > 0
      ? Number(it.gross_salary)
      : round2(Number(it.basic_salary || 0) + Number(it.allowances || 0) + Number(it.overtime_pay || 0) + Number(it.bonuses || 0));
  const pensionBase =
    Number(it.gross_salary || 0) > 0
      ? Math.max(0, Number(it.gross_salary) - Number(it.allowances || 0) - Number(it.overtime_pay || 0) - Number(it.bonuses || 0))
      : Number(it.basic_salary || 0);
  const empPension = Number(it.pension_deduction || 0);
  const employerPension =
    Number(it.employer_pension || 0) > 0
      ? Number(it.employer_pension)
      : round2(pensionBase * EMPLOYER_PENSION_RATE);
  const totalPension = round2(empPension + employerPension);
  const incomeTax = Number(it.tax_deduction || 0);
  const netSalary = Number(it.net_salary || 0);
  const companyCost = round2(grossSalary + employerPension);

  return {
    basicNetTarget: Number(it.basic_salary || 0),
    grossSalary,
    pensionBase,
    incomeTax,
    empPension,
    employerPension,
    totalPension,
    netSalary,
    companyCost,
    allowancesAndOt: round2(Number(it.allowances || 0) + Number(it.overtime_pay || 0)),
  };
}
