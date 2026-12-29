import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { type ShopHeaderInfo } from './orderPdf.ts';
import { resolvePayrollItemDisplay, round2 } from './payrollCalc.ts';

export interface PayrollBankPdfItem {
  emp_code?: string;
  id_number?: string | null;
  full_name: string;
  position?: string;
  department_name?: string;
  bank_name?: string | null;
  bank_account_number?: string | null;
  basic_salary: number;
  gross_salary?: number;
  allowances: number;
  overtime_pay: number;
  bonuses?: number;
  tax_deduction: number;
  pension_deduction: number;
  employer_pension?: number;
  net_salary: number;
}

export interface PayrollBankPdfRun {
  payroll_no: string;
  period_month: string;
  branch_name?: string | null;
  status: string;
  created_by_name?: string | null;
  total_gross: number;
  total_tax?: number;
  total_employee_pension?: number;
  total_employer_pension?: number;
  total_deductions: number;
  total_net: number;
  total_company_cost?: number;
  items: PayrollBankPdfItem[];
}

function fmtAmount(n: number): string {
  return Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtMoney(n: number): string {
  return `${fmtAmount(n)} ETB`;
}

export function generatePayrollBankPdf(run: PayrollBankPdfRun, shop: ShopHeaderInfo): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;

  // Top dark chocolate accent bar
  doc.setFillColor(74, 44, 29);
  doc.rect(0, 0, pageWidth, 4, 'F');

  // Shop Header (Left: Name & Address, Right: TIN, Tel, Email)
  doc.setTextColor(31, 23, 19);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(shop.companyName.toUpperCase(), margin, 16);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(107, 94, 83);
  doc.text(shop.address, margin, 22, { maxWidth: 100 });

  doc.setFontSize(9);
  doc.setTextColor(31, 23, 19);
  doc.setFont('helvetica', 'bold');
  doc.text(`TIN: ${shop.tin}`, pageWidth - margin, 14, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.text(`Tel: ${shop.phone}`, pageWidth - margin, 19.5, { align: 'right' });
  doc.text(`Email: ${shop.email}`, pageWidth - margin, 25, { align: 'right' });

  // Gold divider
  doc.setDrawColor(180, 123, 43);
  doc.setLineWidth(0.7);
  doc.line(margin, 29, pageWidth - margin, 29);

  // Title banner
  doc.setFillColor(250, 248, 245);
  doc.setDrawColor(232, 226, 217);
  doc.setLineWidth(0.3);
  doc.roundedRect(margin, 33, pageWidth - margin * 2, 13, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(74, 44, 29);
  doc.text('BANK SALARY TRANSFER SCHEDULE', margin + 4, 41);

  doc.setFontSize(9.5);
  doc.setTextColor(31, 23, 19);
  doc.text(`${run.payroll_no}  |  ${run.status}`, pageWidth - margin - 4, 41, { align: 'right' });

  // Metadata 2-Column Info Box
  const metaY = 51;
  doc.setFontSize(8.5);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text('Payroll Period:', margin, metaY);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  doc.text(run.period_month, margin + 28, metaY);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text('Branch:', margin, metaY + 5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  doc.text(run.branch_name || 'All Branches', margin + 28, metaY + 5);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text('Prepared By:', margin, metaY + 10);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  doc.text(run.created_by_name || 'HR & Payroll Officer', margin + 28, metaY + 10);

  const rightMetaX = pageWidth / 2 + 12;
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text('Schedule Date:', rightMetaX, metaY);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  doc.text(new Date().toISOString().slice(0, 10), pageWidth - margin, metaY, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text('Total Employees:', rightMetaX, metaY + 5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  doc.text(String((run.items || []).length), pageWidth - margin, metaY + 5, { align: 'right' });

  const totalNet =
    (run.items || []).length > 0
      ? (run.items || []).reduce((s, it) => s + Number(it.net_salary || 0), 0)
      : Number(run.total_net || 0);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text('Total Transfer:', rightMetaX, metaY + 10);
  doc.setTextColor(74, 44, 29);
  doc.text(fmtMoney(totalNet), pageWidth - margin, metaY + 10, { align: 'right' });

  // Formal instruction line to the Bank
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8.2);
  doc.setTextColor(75, 65, 58);
  doc.text(
    'To: Bank Branch Manager / Corporate Payroll Operations — Please debit our company account and credit the net salary amounts to the employee accounts listed below:',
    margin,
    metaY + 17,
    { maxWidth: pageWidth - margin * 2 }
  );

  // Bank Transfer Table
  const items = run.items || [];
  const tableRows = items.map((it, idx) => [
    String(idx + 1),
    it.full_name,
    it.id_number || it.emp_code || '-',
    it.bank_name || '-',
    it.bank_account_number || '-',
    fmtAmount(it.net_salary),
  ]);

  autoTable(doc, {
    startY: metaY + 25,
    margin: { left: margin, right: margin },
    head: [['#', 'Employee Full Name', 'ID Number', 'Bank Name', 'Bank Account Number', 'Net Pay (ETB)']],
    body:
      tableRows.length > 0
        ? tableRows
        : [['-', 'No payroll items recorded for this run', '-', '-', '-', '0.00']],
    foot: [
      [
        '',
        `TOTAL NET BANK TRANSFER (${items.length} Staff)`,
        '',
        '',
        '',
        fmtMoney(totalNet),
      ],
    ],
    theme: 'grid',
    headStyles: {
      fillColor: [74, 44, 29],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8.2,
    },
    bodyStyles: {
      fontSize: 8.2,
      textColor: [31, 23, 19],
    },
    footStyles: {
      fillColor: [244, 239, 232],
      textColor: [74, 44, 29],
      fontStyle: 'bold',
      fontSize: 8.5,
    },
    columnStyles: {
      0: { cellWidth: 9, halign: 'center' },
      1: { cellWidth: 42 },
      2: { cellWidth: 28 },
      3: { cellWidth: 38 },
      4: { cellWidth: 35 },
      5: { cellWidth: 30, halign: 'right' },
    },
  });

  let afterTableY = ((doc as any).lastAutoTable?.finalY || 140) + 10;

  if (afterTableY > pageHeight - 68) {
    doc.addPage();
    afterTableY = 22;
  }

  const totalTax = items.reduce((s, it) => s + resolvePayrollItemDisplay(it).incomeTax, 0);
  const totalEmpPen = items.reduce((s, it) => s + resolvePayrollItemDisplay(it).empPension, 0);
  const totalErPen = items.reduce((s, it) => s + resolvePayrollItemDisplay(it).employerPension, 0);
  const totalGross =
    items.length > 0
      ? items.reduce((s, it) => s + resolvePayrollItemDisplay(it).grossSalary, 0)
      : Number(run.total_gross || 0);

  // Payroll summary strip
  doc.setFillColor(250, 248, 245);
  doc.setDrawColor(232, 226, 217);
  doc.roundedRect(margin, afterTableY, pageWidth - margin * 2, 12, 1.2, 1.2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.6);
  doc.setTextColor(31, 23, 19);
  doc.text(
    `Gross Payroll: ${fmtMoney(totalGross)}   |   Income Tax: ${fmtMoney(totalTax)}   |   Emp. Pension (7%): ${fmtMoney(totalEmpPen)}   |   Employer Pension (11%): ${fmtMoney(totalErPen)}`,
    pageWidth / 2,
    afterTableY + 4.8,
    { align: 'center' }
  );
  doc.setTextColor(74, 44, 29);
  doc.text(
    `Net Bank Transfer (Take-Home): ${fmtMoney(totalNet)}   |   Total Employer Cost: ${fmtMoney(totalGross + totalErPen)}`,
    pageWidth / 2,
    afterTableY + 9.2,
    { align: 'center' }
  );

  // Footer Authorization: HR Signature + Owner Signature + Official Company Stamp
  const footerTopY = Math.max(afterTableY + 18, pageHeight - 62);
  doc.setDrawColor(214, 206, 195);
  doc.setLineWidth(0.35);
  doc.line(margin, footerTopY - 4, pageWidth - margin, footerTopY - 4);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(74, 44, 29);
  doc.text('BANK TRANSFER AUTHORIZATION, SIGNATURES & OFFICIAL COMPANY STAMP', margin, footerTopY);

  const boxGap = 5;
  const boxW = (pageWidth - margin * 2 - boxGap * 2) / 3;
  const boxY = footerTopY + 3;
  const boxH = 38;

  const sigBoxes = [
    {
      title: 'HR Manager',
      subtitle: 'Prepared & Verified By',
      name: '',
    },
    {
      title: 'Owner / Managing Director',
      subtitle: 'Authorized For Bank Debit',
      name: 'Sisay Dejene',
    },
  ];

  sigBoxes.forEach((b, idx) => {
    const x = margin + idx * (boxW + boxGap);
    doc.setFillColor(250, 248, 245);
    doc.setDrawColor(214, 206, 195);
    doc.roundedRect(x, boxY, boxW, boxH, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(31, 23, 19);
    doc.text(b.title, x + 3, boxY + 5.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(107, 94, 83);
    doc.text(b.subtitle, x + 3, boxY + 9.5);

    doc.setTextColor(31, 23, 19);
    doc.text(b.name ? `Name: ${b.name}` : 'Name: ___________________', x + 3, boxY + 18);
    doc.text('Signature: _______________', x + 3, boxY + 25.5);
    doc.text('Date: ____________________', x + 3, boxY + 33);
  });

  // Third Box: Dedicated Official Company Stamp Zone
  const stampX = margin + 2 * (boxW + boxGap);
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(180, 123, 43);
  doc.setLineWidth(0.5);
  doc.roundedRect(stampX, boxY, boxW, boxH, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(74, 44, 29);
  doc.text('COMPANY STAMP', stampX + boxW / 2, boxY + 5.5, { align: 'center' });

  // Circular stamp placement guide inside box
  const cx = stampX + boxW / 2;
  const cy = boxY + 22;
  doc.setDrawColor(180, 123, 43);
  doc.setLineWidth(0.35);
  doc.circle(cx, cy, 11.5, 'S');
  doc.setLineWidth(0.2);
  doc.circle(cx, cy, 9.5, 'S');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(180, 123, 43);
  doc.text('OFFICIAL', cx, cy - 1.5, { align: 'center' });
  doc.text('STAMP / SEAL', cx, cy + 2.5, { align: 'center' });

  // Page bottom contact strip
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(107, 94, 83);
  doc.text(
    `${shop.companyName}  ·  TIN: ${shop.tin}  ·  Tel: ${shop.phone}  ·  ${shop.email}`,
    pageWidth / 2,
    pageHeight - 8,
    { align: 'center' }
  );

  return doc;
}

export function downloadPayrollBankPdf(run: PayrollBankPdfRun, shop: ShopHeaderInfo) {
  const doc = generatePayrollBankPdf(run, shop);
  doc.save(`${run.payroll_no}-Bank-Transfer-FIKIR.pdf`);
}

function drawLandscapeHeader(
  doc: jsPDF,
  shop: ShopHeaderInfo,
  title: string,
  subtitleRight: string,
  margin: number
) {
  const pageWidth = doc.internal.pageSize.getWidth();
  doc.setFillColor(74, 44, 29);
  doc.rect(0, 0, pageWidth, 4, 'F');

  doc.setTextColor(31, 23, 19);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(shop.companyName.toUpperCase(), margin, 14);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(107, 94, 83);
  doc.text(shop.address, margin, 19.5, { maxWidth: 160 });

  doc.setFontSize(8.5);
  doc.setTextColor(31, 23, 19);
  doc.setFont('helvetica', 'bold');
  doc.text(`TIN: ${shop.tin}`, pageWidth - margin, 13, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.text(`Tel: ${shop.phone}`, pageWidth - margin, 17.5, { align: 'right' });
  doc.text(`Email: ${shop.email}`, pageWidth - margin, 22, { align: 'right' });

  doc.setDrawColor(180, 123, 43);
  doc.setLineWidth(0.7);
  doc.line(margin, 25.5, pageWidth - margin, 25.5);

  doc.setFillColor(250, 248, 245);
  doc.setDrawColor(232, 226, 217);
  doc.setLineWidth(0.3);
  doc.roundedRect(margin, 29, pageWidth - margin * 2, 11.5, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(74, 44, 29);
  doc.text(title, margin + 4, 36.2);

  doc.setFontSize(9);
  doc.setTextColor(31, 23, 19);
  doc.text(subtitleRight, pageWidth - margin - 4, 36.2, { align: 'right' });
}

function drawLandscapeAuthorizationFooter(
  doc: jsPDF,
  shop: ShopHeaderInfo,
  afterTableY: number,
  heading: string,
  margin: number
) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  let footerTopY = afterTableY + 8;

  if (footerTopY > pageHeight - 48) {
    doc.addPage();
    footerTopY = 20;
  }

  doc.setDrawColor(214, 206, 195);
  doc.setLineWidth(0.35);
  doc.line(margin, footerTopY - 3, pageWidth - margin, footerTopY - 3);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(74, 44, 29);
  doc.text(heading, margin, footerTopY + 1);

  const boxGap = 6;
  const boxW = (pageWidth - margin * 2 - boxGap * 2) / 3;
  const boxY = footerTopY + 4;
  const boxH = 30;

  const sigBoxes = [
    {
      title: 'HR & Payroll Officer',
      subtitle: 'Prepared & Checked By',
      name: '',
    },
    {
      title: 'Owner / Managing Director',
      subtitle: 'Certified Accurate For Tax Submission',
      name: 'Sisay Dejene',
    },
  ];

  sigBoxes.forEach((b, idx) => {
    const x = margin + idx * (boxW + boxGap);
    doc.setFillColor(250, 248, 245);
    doc.setDrawColor(214, 206, 195);
    doc.roundedRect(x, boxY, boxW, boxH, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(31, 23, 19);
    doc.text(b.title, x + 3, boxY + 5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(107, 94, 83);
    doc.text(b.subtitle, x + 3, boxY + 8.8);

    doc.setTextColor(31, 23, 19);
    doc.text(b.name ? `Name: ${b.name}` : 'Name: ___________________________', x + 3, boxY + 15.5);
    doc.text('Signature: ______________________', x + 3, boxY + 21.5);
    doc.text('Date: ___________________________', x + 3, boxY + 27);
  });

  const stampX = margin + 2 * (boxW + boxGap);
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(180, 123, 43);
  doc.setLineWidth(0.5);
  doc.roundedRect(stampX, boxY, boxW, boxH, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(74, 44, 29);
  doc.text('COMPANY STAMP', stampX + boxW / 2, boxY + 5, { align: 'center' });

  const cx = stampX + boxW / 2;
  const cy = boxY + 18;
  doc.setDrawColor(180, 123, 43);
  doc.setLineWidth(0.35);
  doc.circle(cx, cy, 9.5, 'S');
  doc.setLineWidth(0.2);
  doc.circle(cx, cy, 7.8, 'S');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(5.8);
  doc.setTextColor(180, 123, 43);
  doc.text('OFFICIAL', cx, cy - 1, { align: 'center' });
  doc.text('STAMP / SEAL', cx, cy + 2.2, { align: 'center' });

  // Page numbering & footer across all pages
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(107, 94, 83);
    doc.text(
      `${shop.companyName}  ·  TIN: ${shop.tin}  ·  Tel: ${shop.phone}  ·  ${shop.email}`,
      margin,
      pageHeight - 6
    );
    doc.text(`Page ${p} of ${pageCount}`, pageWidth - margin, pageHeight - 6, { align: 'right' });
  }
}

/**
 * Generates a single consolidated, printable PDF list of all employees for
 * Pension Contribution Declaration (7% Employee + 11% Employer = 18%) to submit
 * to the Tax / Pension Authority.
 */
export function generatePensionReportPdf(run: PayrollBankPdfRun, shop: ShopHeaderInfo): jsPDF {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 12;

  drawLandscapeHeader(
    doc,
    shop,
    'MONTHLY PENSION CONTRIBUTION DECLARATION (7% EMPLOYEE + 11% EMPLOYER = 18%)',
    `${run.payroll_no}  |  Period: ${run.period_month}`,
    margin
  );

  const items = run.items || [];
  let sumGross = 0;
  let sumEmpPen = 0;
  let sumErPen = 0;
  let sumTotalPen = 0;

  const rows = items.map((it, idx) => {
    const d = resolvePayrollItemDisplay(it);
    sumGross += d.pensionBase;
    sumEmpPen += d.empPension;
    sumErPen += d.employerPension;
    sumTotalPen += d.totalPension;
    return [
      String(idx + 1),
      it.emp_code || '-',
      it.full_name,
      it.position || '-',
      it.id_number || '-',
      fmtAmount(d.pensionBase),
      fmtAmount(d.empPension),
      fmtAmount(d.employerPension),
      fmtAmount(d.totalPension),
    ];
  });

  // Meta info strip
  const metaY = 46;
  doc.setFontSize(8.2);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text('To:', margin, metaY);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  doc.text(
    'Tax Authority / Private Organization Employees Social Security Administration (POESSA)',
    margin + 7,
    metaY
  );
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text('Date:', pageWidth - margin - 42, metaY);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  doc.text(new Date().toISOString().slice(0, 10), pageWidth - margin, metaY, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text(
    `Branch: ${run.branch_name || 'All Branches'}   |   Employees: ${items.length}   |   Gross Pensionable Salary: ${fmtMoney(round2(sumGross))}   |   Total Due (18%): ${fmtMoney(round2(sumTotalPen))}`,
    margin,
    metaY + 5
  );

  // Summary KPI boxes
  const kpiY = 54.5;
  const kpiGap = 4;
  const kpiW = (pageWidth - margin * 2 - kpiGap * 3) / 4;
  const kpis = [
    { label: 'TOTAL PENSIONABLE GROSS', val: fmtMoney(round2(sumGross)) },
    { label: 'EMPLOYEE PENSION (7%)', val: fmtMoney(round2(sumEmpPen)) },
    { label: 'EMPLOYER PENSION (11%)', val: fmtMoney(round2(sumErPen)) },
    { label: 'TOTAL PENSION REMITTANCE (18%)', val: fmtMoney(round2(sumTotalPen)) },
  ];
  kpis.forEach((k, i) => {
    const x = margin + i * (kpiW + kpiGap);
    doc.setFillColor(i === 3 ? 244 : 250, i === 3 ? 239 : 248, i === 3 ? 232 : 245);
    doc.setDrawColor(i === 3 ? 180 : 232, i === 3 ? 123 : 226, i === 3 ? 43 : 217);
    doc.roundedRect(x, kpiY, kpiW, 12, 1.2, 1.2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    doc.setTextColor(107, 94, 83);
    doc.text(k.label, x + 3, kpiY + 4.3);
    doc.setFontSize(9.5);
    doc.setTextColor(i === 3 ? 74 : 31, i === 3 ? 44 : 23, i === 3 ? 29 : 19);
    doc.text(k.val, x + 3, kpiY + 9.4);
  });

  autoTable(doc, {
    startY: 70,
    margin: { left: margin, right: margin, bottom: 14 },
    head: [[
      '#',
      'Emp. Code',
      'Employee Full Name',
      'Position',
      'ID Number',
      'Gross Basic Salary (ETB)',
      'Employee (7%)',
      'Employer (11%)',
      'Total Pension (18%)',
    ]],
    body: rows.length > 0 ? rows : [['-', '-', 'No employees in payroll run', '-', '-', '0.00', '0.00', '0.00', '0.00']],
    foot: [[
      '',
      '',
      `TOTAL (${items.length} Employees)`,
      '',
      '',
      fmtAmount(round2(sumGross)),
      fmtAmount(round2(sumEmpPen)),
      fmtAmount(round2(sumErPen)),
      fmtAmount(round2(sumTotalPen)),
    ]],
    showHead: 'everyPage',
    showFoot: 'lastPage',
    theme: 'grid',
    headStyles: {
      fillColor: [74, 44, 29],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.8,
      halign: 'center',
    },
    bodyStyles: {
      fontSize: 7.7,
      textColor: [31, 23, 19],
      cellPadding: 2,
    },
    footStyles: {
      fillColor: [244, 239, 232],
      textColor: [74, 44, 29],
      fontStyle: 'bold',
      fontSize: 8,
    },
    alternateRowStyles: {
      fillColor: [252, 250, 247],
    },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' },
      1: { cellWidth: 22, halign: 'center' },
      2: { cellWidth: 56 },
      3: { cellWidth: 42 },
      4: { cellWidth: 29, halign: 'center' },
      5: { cellWidth: 32, halign: 'right' },
      6: { cellWidth: 27, halign: 'right' },
      7: { cellWidth: 27, halign: 'right' },
      8: { cellWidth: 28, halign: 'right', fontStyle: 'bold' },
    },
  });

  const afterTableY = (doc as any).lastAutoTable?.finalY || 140;
  drawLandscapeAuthorizationFooter(
    doc,
    shop,
    afterTableY,
    'TAX / PENSION AUTHORITY DECLARATION, AUTHORIZATION SIGNATURES & COMPANY STAMP',
    margin
  );
  return doc;
}

export function downloadPensionReportPdf(run: PayrollBankPdfRun, shop: ShopHeaderInfo) {
  const doc = generatePensionReportPdf(run, shop);
  doc.save(`${run.payroll_no}-Pension-Contribution-7-11-FIKIR.pdf`);
}

/**
 * Generates a single consolidated, printable PDF list of all employees for
 * Employment Income Tax (PAYE) Declaration & Statutory Notification to the
 * Ethiopian Tax Authority.
 */
export function generateIncomeTaxReportPdf(run: PayrollBankPdfRun, shop: ShopHeaderInfo): jsPDF {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 12;

  drawLandscapeHeader(
    doc,
    shop,
    'EMPLOYMENT INCOME TAX (PAYE) & STATUTORY WITHHOLDING DECLARATION',
    `${run.payroll_no}  |  Period: ${run.period_month}`,
    margin
  );

  const items = run.items || [];
  let sumGross = 0;
  let sumTax = 0;
  let sumEmpPen = 0;
  let sumErPen = 0;
  let sumNet = 0;

  const rows = items.map((it, idx) => {
    const d = resolvePayrollItemDisplay(it);
    sumGross += d.grossSalary;
    sumTax += d.incomeTax;
    sumEmpPen += d.empPension;
    sumErPen += d.employerPension;
    sumNet += d.netSalary;
    return [
      String(idx + 1),
      it.emp_code || '-',
      it.full_name,
      it.id_number || '-',
      fmtAmount(d.grossSalary),
      fmtAmount(d.incomeTax),
      fmtAmount(d.empPension),
      fmtAmount(d.employerPension),
      fmtAmount(d.netSalary),
    ];
  });

  const metaY = 46;
  doc.setFontSize(8.2);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text('To:', margin, metaY);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  doc.text(
    'Ethiopian Tax Authority (Ministry of Revenues / Regional Revenue Bureau) — Employment Income Tax Return',
    margin + 7,
    metaY
  );
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text('Date:', pageWidth - margin - 42, metaY);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  doc.text(new Date().toISOString().slice(0, 10), pageWidth - margin, metaY, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  doc.setTextColor(92, 79, 69);
  doc.text(
    'Schedule (ETB): 0–2,000 (0%) · 2,001–4,000 (15%−300) · 4,001–7,000 (20%−500) · 7,001–10,000 (25%−850) · 10,001–14,000 (30%−1,350) · Over 14,000 (35%−2,050) | Net-to-Gross Basis',
    margin,
    metaY + 5
  );

  const kpiY = 54.5;
  const kpiGap = 4;
  const kpiW = (pageWidth - margin * 2 - kpiGap * 4) / 5;
  const kpis = [
    { label: 'GROSS TAXABLE SALARY', val: fmtMoney(round2(sumGross)) },
    { label: 'INCOME TAX DUE (PAYE)', val: fmtMoney(round2(sumTax)) },
    { label: 'EMP. PENSION (7%)', val: fmtMoney(round2(sumEmpPen)) },
    { label: 'EMPLOYER PENSION (11%)', val: fmtMoney(round2(sumErPen)) },
    { label: 'NET TAKE-HOME PAID', val: fmtMoney(round2(sumNet)) },
  ];
  kpis.forEach((k, i) => {
    const x = margin + i * (kpiW + kpiGap);
    const hi = i === 1;
    doc.setFillColor(hi ? 254 : 250, hi ? 242 : 248, hi ? 242 : 245);
    doc.setDrawColor(hi ? 185 : 232, hi ? 28 : 226, hi ? 28 : 217);
    doc.roundedRect(x, kpiY, kpiW, 12, 1.2, 1.2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.2);
    doc.setTextColor(107, 94, 83);
    doc.text(k.label, x + 2.5, kpiY + 4.3);
    doc.setFontSize(8.8);
    doc.setTextColor(hi ? 185 : 31, hi ? 28 : 23, hi ? 28 : 19);
    doc.text(k.val, x + 2.5, kpiY + 9.4);
  });

  autoTable(doc, {
    startY: 70,
    margin: { left: margin, right: margin, bottom: 14 },
    head: [[
      '#',
      'Emp. Code',
      'Employee Full Name',
      'ID Number',
      'Gross Taxable (ETB)',
      'Income Tax (PAYE)',
      'Emp. Pension (7%)',
      'Employer (11%)',
      'Net Pay (Take-Home)',
    ]],
    body: rows.length > 0 ? rows : [['-', '-', 'No employees in payroll run', '-', '0.00', '0.00', '0.00', '0.00', '0.00']],
    foot: [[
      '',
      '',
      `TOTAL (${items.length} Employees)`,
      '',
      fmtAmount(round2(sumGross)),
      fmtAmount(round2(sumTax)),
      fmtAmount(round2(sumEmpPen)),
      fmtAmount(round2(sumErPen)),
      fmtAmount(round2(sumNet)),
    ]],
    showHead: 'everyPage',
    showFoot: 'lastPage',
    theme: 'grid',
    headStyles: {
      fillColor: [74, 44, 29],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.8,
      halign: 'center',
    },
    bodyStyles: {
      fontSize: 7.7,
      textColor: [31, 23, 19],
      cellPadding: 2,
    },
    footStyles: {
      fillColor: [244, 239, 232],
      textColor: [74, 44, 29],
      fontStyle: 'bold',
      fontSize: 8,
    },
    alternateRowStyles: {
      fillColor: [252, 250, 247],
    },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' },
      1: { cellWidth: 22, halign: 'center' },
      2: { cellWidth: 59 },
      3: { cellWidth: 30, halign: 'center' },
      4: { cellWidth: 33, halign: 'right' },
      5: { cellWidth: 31, halign: 'right', fontStyle: 'bold' },
      6: { cellWidth: 29, halign: 'right' },
      7: { cellWidth: 28, halign: 'right' },
      8: { cellWidth: 31, halign: 'right' },
    },
  });

  const afterTableY = (doc as any).lastAutoTable?.finalY || 140;
  drawLandscapeAuthorizationFooter(
    doc,
    shop,
    afterTableY,
    'TAX AUTHORITY INCOME TAX (PAYE) DECLARATION, AUTHORIZATION SIGNATURES & COMPANY STAMP',
    margin
  );
  return doc;
}

export function downloadIncomeTaxReportPdf(run: PayrollBankPdfRun, shop: ShopHeaderInfo) {
  const doc = generateIncomeTaxReportPdf(run, shop);
  doc.save(`${run.payroll_no}-Income-Tax-PAYE-FIKIR.pdf`);
}

/**
 * Generates a printable Monthly Salary Receipt & Signing Sheet PDF listing
 * every employee with their ID number, net salary to receive, date received,
 * and a generous blank signature box to record salary disbursement.
 */
export function generateSalarySigningSheetPdf(run: PayrollBankPdfRun, shop: ShopHeaderInfo): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 12;

  // Top bar
  doc.setFillColor(74, 44, 29);
  doc.rect(0, 0, pageWidth, 4, 'F');

  doc.setTextColor(31, 23, 19);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(shop.companyName.toUpperCase(), margin, 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(107, 94, 83);
  doc.text(shop.address, margin, 19, { maxWidth: 105 });

  doc.setFontSize(8.2);
  doc.setTextColor(31, 23, 19);
  doc.setFont('helvetica', 'bold');
  doc.text(`TIN: ${shop.tin}`, pageWidth - margin, 13, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.text(`Tel: ${shop.phone}`, pageWidth - margin, 17.5, { align: 'right' });
  doc.text(`Email: ${shop.email}`, pageWidth - margin, 22, { align: 'right' });

  doc.setDrawColor(180, 123, 43);
  doc.setLineWidth(0.7);
  doc.line(margin, 25.5, pageWidth - margin, 25.5);

  // Title banner
  doc.setFillColor(250, 248, 245);
  doc.setDrawColor(232, 226, 217);
  doc.roundedRect(margin, 29, pageWidth - margin * 2, 12, 1.5, 1.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(74, 44, 29);
  doc.text('MONTHLY SALARY RECEIPT & SIGNING SHEET', margin + 4, 36.2);
  doc.setFontSize(8.6);
  doc.setTextColor(31, 23, 19);
  doc.text(`${run.payroll_no}  |  Period: ${run.period_month}`, pageWidth - margin - 4, 36.2, { align: 'right' });

  const items = run.items || [];
  const totalNet = items.reduce((s, it) => s + resolvePayrollItemDisplay(it).netSalary, 0);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(75, 65, 58);
  doc.text(
    `Branch: ${run.branch_name || 'All Branches'}   |   Total Staff: ${items.length}   |   Total Net Salary to Disburse: ${fmtMoney(round2(totalNet))}   |   Sheet Date: ${new Date().toISOString().slice(0, 10)}`,
    margin,
    46
  );
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7.6);
  doc.text(
    'By signing below, each employee acknowledges receiving their full monthly net salary listed opposite their name.',
    margin,
    50.5
  );

  // Portrait usable width: 210 - 24 = 186mm
  const rows = items.map((it, idx) => {
    const d = resolvePayrollItemDisplay(it);
    return [
      String(idx + 1),
      it.id_number || it.emp_code || '-',
      it.full_name,
      it.position || '-',
      fmtAmount(d.netSalary),
      '',
      '',
    ];
  });

  autoTable(doc, {
    startY: 54,
    margin: { left: margin, right: margin, bottom: 14 },
    head: [[
      '#',
      'ID Number',
      'Employee Full Name',
      'Position',
      'Salary (ETB)',
      'Date',
      'Employee Signature',
    ]],
    body: rows.length > 0 ? rows : [['-', '-', 'No employees in payroll run', '-', '0.00', '', '']],
    foot: [[
      '',
      '',
      `TOTAL NET SALARY (${items.length} Staff)`,
      '',
      fmtAmount(round2(totalNet)),
      '',
      '',
    ]],
    showHead: 'everyPage',
    showFoot: 'lastPage',
    theme: 'grid',
    headStyles: {
      fillColor: [74, 44, 29],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.8,
      halign: 'center',
    },
    bodyStyles: {
      fontSize: 7.8,
      textColor: [31, 23, 19],
      minCellHeight: 11,
      valign: 'middle',
      cellPadding: { top: 2.5, bottom: 2.5, left: 2, right: 2 },
    },
    footStyles: {
      fillColor: [244, 239, 232],
      textColor: [74, 44, 29],
      fontStyle: 'bold',
      fontSize: 8.2,
    },
    alternateRowStyles: {
      fillColor: [252, 250, 247],
    },
    columnStyles: {
      0: { cellWidth: 9, halign: 'center' },
      1: { cellWidth: 26, halign: 'center' },
      2: { cellWidth: 44 },
      3: { cellWidth: 28 },
      4: { cellWidth: 24, halign: 'right', fontStyle: 'bold' },
      5: { cellWidth: 19, halign: 'center' },
      6: { cellWidth: 36, halign: 'center' },
    },
  });

  let footerTopY = ((doc as any).lastAutoTable?.finalY || 140) + 10;
  if (footerTopY > pageHeight - 48) {
    doc.addPage();
    footerTopY = 20;
  }

  doc.setDrawColor(214, 206, 195);
  doc.setLineWidth(0.35);
  doc.line(margin, footerTopY - 3, pageWidth - margin, footerTopY - 3);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(74, 44, 29);
  doc.text('DISBURSEMENT VERIFICATION, SIGNATURES & COMPANY STAMP', margin, footerTopY + 1);

  const boxGap = 5;
  const boxW = (pageWidth - margin * 2 - boxGap * 2) / 3;
  const boxY = footerTopY + 4;
  const boxH = 30;
  const sigs = [
    { title: 'Cashier / Paymaster', subtitle: 'Paid & Witnessed By', name: '' },
    { title: 'HR / Owner Approval', subtitle: 'Verified & Authorized', name: 'Sisay Dejene' },
  ];
  sigs.forEach((b, idx) => {
    const x = margin + idx * (boxW + boxGap);
    doc.setFillColor(250, 248, 245);
    doc.setDrawColor(214, 206, 195);
    doc.roundedRect(x, boxY, boxW, boxH, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(31, 23, 19);
    doc.text(b.title, x + 3, boxY + 5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(107, 94, 83);
    doc.text(b.subtitle, x + 3, boxY + 8.5);
    doc.setTextColor(31, 23, 19);
    doc.text(b.name ? `Name: ${b.name}` : 'Name: ___________________', x + 3, boxY + 15.5);
    doc.text('Signature: _______________', x + 3, boxY + 21.5);
    doc.text('Date: ____________________', x + 3, boxY + 27);
  });

  const stampX = margin + 2 * (boxW + boxGap);
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(180, 123, 43);
  doc.setLineWidth(0.5);
  doc.roundedRect(stampX, boxY, boxW, boxH, 1.5, 1.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.6);
  doc.setTextColor(74, 44, 29);
  doc.text('COMPANY STAMP', stampX + boxW / 2, boxY + 5, { align: 'center' });
  const cx = stampX + boxW / 2;
  const cy = boxY + 18;
  doc.setDrawColor(180, 123, 43);
  doc.setLineWidth(0.35);
  doc.circle(cx, cy, 9, 'S');
  doc.setLineWidth(0.2);
  doc.circle(cx, cy, 7.2, 'S');
  doc.setFontSize(5.5);
  doc.setTextColor(180, 123, 43);
  doc.text('OFFICIAL', cx, cy - 1, { align: 'center' });
  doc.text('STAMP / SEAL', cx, cy + 2, { align: 'center' });

  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(107, 94, 83);
    doc.text(`${shop.companyName}  ·  TIN: ${shop.tin}  ·  Tel: ${shop.phone}`, margin, pageHeight - 6);
    doc.text(`Page ${p} of ${pageCount}`, pageWidth - margin, pageHeight - 6, { align: 'right' });
  }

  return doc;
}

export function downloadSalarySigningSheetPdf(run: PayrollBankPdfRun, shop: ShopHeaderInfo) {
  const doc = generateSalarySigningSheetPdf(run, shop);
  doc.save(`${run.payroll_no}-Salary-Signing-Sheet-FIKIR.pdf`);
}

