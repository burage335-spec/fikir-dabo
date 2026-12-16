import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { type ShopHeaderInfo } from './orderPdf.ts';

export interface PayrollBankPdfItem {
  emp_code?: string;
  id_number?: string | null;
  full_name: string;
  position?: string;
  department_name?: string;
  bank_name?: string | null;
  bank_account_number?: string | null;
  basic_salary: number;
  allowances: number;
  overtime_pay: number;
  tax_deduction: number;
  pension_deduction: number;
  net_salary: number;
}

export interface PayrollBankPdfRun {
  payroll_no: string;
  period_month: string;
  branch_name?: string | null;
  status: string;
  created_by_name?: string | null;
  total_gross: number;
  total_deductions: number;
  total_net: number;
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

  // Payroll summary strip
  doc.setFillColor(250, 248, 245);
  doc.setDrawColor(232, 226, 217);
  doc.roundedRect(margin, afterTableY, pageWidth - margin * 2, 10, 1.2, 1.2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(31, 23, 19);
  doc.text(
    `Summary — Gross Payroll: ${fmtMoney(run.total_gross)}   |   Income Tax & Pension Deducted: ${fmtMoney(run.total_deductions)}   |   Net Bank Transfer: ${fmtMoney(totalNet)}`,
    pageWidth / 2,
    afterTableY + 6.3,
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
