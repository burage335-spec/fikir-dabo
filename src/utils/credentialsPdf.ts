import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ShopHeaderInfo } from './orderPdf.ts';

export interface StaffCredentialEntry {
  id: number;
  accountType: string;
  username: string;
  fullName: string;
  roleName: string;
  roleSlug: string;
  scope: string;
  branchCode?: string;
  branchName: string;
  departmentName?: string;
  isActive: boolean;
  isTempPassword: boolean;
  password: string;
}

export interface ClientCredentialEntry {
  id: number;
  accountType: string;
  code: string;
  businessName: string;
  username: string;
  contactPerson?: string;
  phone?: string;
  tinNumber?: string;
  scope: string;
  isActive: boolean;
  portalEnabled: boolean;
  password: string;
}

export interface CredentialsAccessSheetData {
  generatedAt: string;
  totals: {
    staffTotal: number;
    staffActive: number;
    clientsTotal: number;
    clientsEnabled: number;
    grandTotal: number;
  };
  staff: StaffCredentialEntry[];
  clients: ClientCredentialEntry[];
}

function toPdfSafeText(val: unknown): string {
  const s = String(val ?? '');
  const asciiOnly = s.replace(/[^\x20-\x7E]/g, '').replace(/\s{2,}/g, ' ').trim();
  return asciiOnly || (s.trim() ? '-' : '');
}

/**
 * Generates a confidential landscape A4 printable Credentials Access Sheet PDF
 * covering every ERP staff account and every B2B credit client portal account.
 */
export function generateCredentialsAccessSheetPdf(
  matrix: CredentialsAccessSheetData,
  shop: Partial<ShopHeaderInfo> = {},
  preparedBy = 'Authorized Administrator'
): jsPDF {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 12;
  const generatedLabel = (matrix.generatedAt || new Date().toISOString()).slice(0, 19).replace('T', ' ') + ' UTC';

  const drawHeader = () => {
    doc.setFillColor(74, 44, 29);
    doc.rect(0, 0, pageWidth, 4, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(31, 23, 19);
    doc.text(toPdfSafeText(shop.companyName || 'FIKIR BAKERY & PASTRY ERP').toUpperCase(), margin, 12.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(107, 94, 83);
    const metaParts = [
      shop.address ? toPdfSafeText(shop.address) : '',
      shop.phone ? `Tel: ${toPdfSafeText(shop.phone)}` : '',
      `Generated: ${generatedLabel}`,
      `Prepared by: ${toPdfSafeText(preparedBy)}`,
    ].filter(Boolean);
    doc.text(metaParts.join('   |   '), margin, 17);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(185, 28, 28);
    doc.text('CONFIDENTIAL - CREDENTIALS ACCESS SHEET', pageWidth - margin, 12.5, { align: 'right' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(107, 94, 83);
    doc.text(
      `Total Accounts: ${matrix.totals.grandTotal} (${matrix.totals.staffTotal} Staff ERP + ${matrix.totals.clientsTotal} B2B Credit Clients)`,
      pageWidth - margin,
      17,
      { align: 'right' }
    );

    // Red sensitive-credential warning banner
    doc.setFillColor(254, 242, 242);
    doc.setDrawColor(252, 165, 165);
    doc.setLineWidth(0.3);
    doc.roundedRect(margin, 20, pageWidth - margin * 2, 10.5, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(153, 27, 27);
    doc.text(
      'SECURITY WARNING: Contains newly rotated temporary passwords. Distribute each credential privately to its owner, require immediate password change at first sign-in, and shred or lock this printed copy after distribution. Never email or upload this file to public storage.',
      margin + 3,
      24.4,
      { maxWidth: pageWidth - margin * 2 - 6 }
    );
  };

  drawHeader();

  // Section 1: Staff / ERP Accounts
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(74, 44, 29);
  doc.text(`1. ERP Staff & System Accounts (${matrix.staff.length} Total / ${matrix.totals.staffActive} Active)`, margin, 35.5);

  const staffRows = matrix.staff.map((u, idx) => [
    String(idx + 1),
    toPdfSafeText(u.username),
    toPdfSafeText(u.fullName),
    toPdfSafeText(u.roleName),
    toPdfSafeText(u.scope),
    u.isActive ? 'Active' : 'Inactive',
    toPdfSafeText(u.password || '(not set)'),
    u.isTempPassword ? 'Yes' : 'No',
  ]);

  autoTable(doc, {
    startY: 38,
    margin: { left: margin, right: margin, top: 34, bottom: 16 },
    head: [['#', 'Username', 'Full Name', 'Role', 'Branch / Scope', 'Status', 'New Password', 'Temp']],
    body: staffRows,
    theme: 'grid',
    styles: {
      fontSize: 7.4,
      cellPadding: 1.7,
      textColor: [31, 23, 19],
      lineColor: [232, 226, 217],
      lineWidth: 0.2,
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [74, 44, 29],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.4,
    },
    alternateRowStyles: {
      fillColor: [250, 248, 245],
    },
    columnStyles: {
      0: { cellWidth: 8, halign: 'center' },
      1: { cellWidth: 38, font: 'courier', fontStyle: 'bold' },
      2: { cellWidth: 'auto' },
      3: { cellWidth: 34 },
      4: { cellWidth: 56 },
      5: { cellWidth: 16, halign: 'center' },
      6: { cellWidth: 44, font: 'courier', fontStyle: 'bold', textColor: [21, 128, 61] },
      7: { cellWidth: 12, halign: 'center' },
    },
    didDrawPage: () => {
      drawHeader();
    },
  });

  // Section 2: B2B Credit Client Portal Accounts
  const prevEndY = (doc as any).lastAutoTable?.finalY || 120;
  let clientHeadingY = prevEndY + 9;
  if (clientHeadingY > pageHeight - 40) {
    doc.addPage();
    drawHeader();
    clientHeadingY = 36;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(74, 44, 29);
  doc.text(
    `2. B2B Credit Client Portal Accounts (${matrix.clients.length} Total / ${matrix.totals.clientsEnabled} Enabled)`,
    margin,
    clientHeadingY
  );

  const clientRows = matrix.clients.map((c, idx) => [
    String(idx + 1),
    toPdfSafeText(c.code),
    toPdfSafeText(c.businessName),
    toPdfSafeText(c.username),
    toPdfSafeText(c.contactPerson || '-'),
    toPdfSafeText(c.phone || '-'),
    c.portalEnabled && c.isActive ? 'Enabled' : 'Disabled',
    toPdfSafeText(c.password || '(not set)'),
  ]);

  autoTable(doc, {
    startY: clientHeadingY + 2.5,
    margin: { left: margin, right: margin, top: 34, bottom: 16 },
    head: [['#', 'Client Code', 'Business / Client Name', 'Portal Username', 'Contact Person', 'Phone', 'Portal', 'New Password']],
    body: clientRows,
    theme: 'grid',
    styles: {
      fontSize: 7.4,
      cellPadding: 1.7,
      textColor: [31, 23, 19],
      lineColor: [232, 226, 217],
      lineWidth: 0.2,
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [180, 123, 43],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.4,
    },
    alternateRowStyles: {
      fillColor: [250, 248, 245],
    },
    columnStyles: {
      0: { cellWidth: 8, halign: 'center' },
      1: { cellWidth: 22, font: 'courier', fontStyle: 'bold' },
      2: { cellWidth: 'auto' },
      3: { cellWidth: 38, font: 'courier', fontStyle: 'bold' },
      4: { cellWidth: 36 },
      5: { cellWidth: 28, font: 'courier' },
      6: { cellWidth: 18, halign: 'center' },
      7: { cellWidth: 46, font: 'courier', fontStyle: 'bold', textColor: [21, 128, 61] },
    },
    didDrawPage: () => {
      drawHeader();
    },
  });

  // Footer with page numbers & confidentiality stamp on every page
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setDrawColor(232, 226, 217);
    doc.line(margin, pageHeight - 10.5, pageWidth - margin, pageHeight - 10.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(120, 113, 108);
    doc.text(
      'CONFIDENTIAL - INTERNAL AUTHORIZED USE ONLY  |  Destroy or secure after credential handover  |  FIKIR Bakery & Pastry ERP',
      margin,
      pageHeight - 6.5
    );
    doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 6.5, { align: 'right' });
  }

  return doc;
}
