import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

export interface ShopHeaderInfo {
  companyName: string;
  tin: string;
  phone: string;
  email: string;
  address: string;
}

export interface OrderPdfLine {
  code: string;
  name: string;
  unit: string;
  batch?: string;
  qty: number;
  unitCost: number;
  taxRate?: number;
  lineTotal: number;
}

export interface OrderPdfDocument {
  kind: 'purchase_order' | 'receiving_order' | 'issuing_order';
  docTitle: string;
  docNumber: string;
  date: string;
  status: string;
  branchName: string;
  warehouseName: string;
  partyLabel: string;
  partyValue: string;
  partySub?: string;
  referenceLabel?: string;
  referenceValue?: string;
  preparedBy?: string;
  approvedBy?: string;
  notes?: string;
  items: OrderPdfLine[];
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
}

export function extractShopInfo(settings: Record<string, string>): ShopHeaderInfo {
  return {
    companyName: settings.company_name || 'FIKIR Bakery & Pastry',
    tin: settings.company_tin || '0049182736',
    phone: settings.company_phone || '+251 47 551 4210',
    email: settings.company_email || 'info@fikirbakery.com',
    address: settings.company_address || 'Gonder Sefer · Gilo Adebabay · Gambella, Ethiopia',
  };
}

function fmtMoney(n: number): string {
  return `${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ETB`;
}

export function generateOrderPdf(docData: OrderPdfDocument, shop: ShopHeaderInfo): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;

  // Top dark chocolate accent bar
  doc.setFillColor(74, 44, 29);
  doc.rect(0, 0, pageWidth, 4, 'F');

  // Header: Shop Name & Address (Left) + TIN / Tel / Email (Right)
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

  // Gold header divider
  doc.setDrawColor(180, 123, 43);
  doc.setLineWidth(0.7);
  doc.line(margin, 29, pageWidth - margin, 29);

  // Document Title Banner
  doc.setFillColor(250, 248, 245);
  doc.setDrawColor(232, 226, 217);
  doc.setLineWidth(0.3);
  doc.roundedRect(margin, 33, pageWidth - margin * 2, 13, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(74, 44, 29);
  doc.text(docData.docTitle.toUpperCase(), margin + 4, 41);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(31, 23, 19);
  doc.text(`${docData.docNumber}  |  ${docData.status}`, pageWidth - margin - 4, 41, { align: 'right' });

  // Metadata 2-Column Info Box
  const metaY = 50;
  doc.setFontSize(8.5);
  doc.setTextColor(107, 94, 83);
  doc.setFont('helvetica', 'bold');
  doc.text(`${docData.partyLabel}:`, margin, metaY);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  doc.text(docData.partyValue, margin + 28, metaY);
  if (docData.partySub) {
    doc.setTextColor(107, 94, 83);
    doc.text(docData.partySub, margin + 28, metaY + 4.5);
  }

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text('Branch:', margin, metaY + 10);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  doc.text(docData.branchName, margin + 28, metaY + 10);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text('Warehouse:', margin, metaY + 15);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  doc.text(docData.warehouseName, margin + 28, metaY + 15);

  const rightMetaX = pageWidth / 2 + 12;
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text('Order Date:', rightMetaX, metaY);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  doc.text(docData.date, pageWidth - margin, metaY, { align: 'right' });

  if (docData.referenceLabel && docData.referenceValue) {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(107, 94, 83);
    doc.text(`${docData.referenceLabel}:`, rightMetaX, metaY + 5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(31, 23, 19);
    doc.text(docData.referenceValue, pageWidth - margin, metaY + 5, { align: 'right' });
  }

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text('Prepared By:', rightMetaX, metaY + 10);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  doc.text(docData.preparedBy || 'Store / Purchasing Staff', pageWidth - margin, metaY + 10, { align: 'right' });

  if (docData.approvedBy) {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(107, 94, 83);
    doc.text('Approved By:', rightMetaX, metaY + 15);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(31, 23, 19);
    doc.text(docData.approvedBy, pageWidth - margin, metaY + 15, { align: 'right' });
  }

  // Items Table
  const tableRows = docData.items.map((it, idx) => [
    String(idx + 1),
    it.code || '-',
    it.name,
    it.batch || '-',
    `${it.qty} ${it.unit}`,
    it.unitCost.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    it.lineTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  ]);

  autoTable(doc, {
    startY: metaY + 21,
    margin: { left: margin, right: margin },
    head: [['#', 'Code', 'Item Description', 'Batch', 'Qty', 'Unit Cost', 'Line Total (ETB)']],
    body: tableRows.length > 0 ? tableRows : [['-', '-', 'No line items recorded', '-', '-', '-', '-']],
    theme: 'grid',
    headStyles: {
      fillColor: [74, 44, 29],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8.5,
    },
    bodyStyles: {
      fontSize: 8.5,
      textColor: [31, 23, 19],
    },
    columnStyles: {
      0: { cellWidth: 9, halign: 'center' },
      1: { cellWidth: 22 },
      3: { cellWidth: 26 },
      4: { cellWidth: 22, halign: 'right' },
      5: { cellWidth: 24, halign: 'right' },
      6: { cellWidth: 30, halign: 'right' },
    },
  });

  let afterTableY = ((doc as any).lastAutoTable?.finalY || 130) + 6;

  // Totals & Notes
  if (afterTableY > pageHeight - 75) {
    doc.addPage();
    afterTableY = 20;
  }

  if (docData.notes) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(107, 94, 83);
    doc.text('Remarks / Notes:', margin, afterTableY + 4);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(31, 23, 19);
    doc.text(docData.notes, margin, afterTableY + 9, { maxWidth: 105 });
  }

  const totX = pageWidth - margin;
  doc.setFontSize(9);
  doc.setTextColor(107, 94, 83);
  doc.setFont('helvetica', 'normal');
  doc.text('Subtotal:', totX - 42, afterTableY + 4);
  doc.setTextColor(31, 23, 19);
  doc.text(fmtMoney(docData.subtotal), totX, afterTableY + 4, { align: 'right' });

  if (docData.taxAmount > 0) {
    doc.setTextColor(107, 94, 83);
    doc.text('VAT (15%):', totX - 42, afterTableY + 9.5);
    doc.setTextColor(31, 23, 19);
    doc.text(fmtMoney(docData.taxAmount), totX, afterTableY + 9.5, { align: 'right' });
  }

  const grandY = docData.taxAmount > 0 ? afterTableY + 16 : afterTableY + 11;
  doc.setDrawColor(180, 123, 43);
  doc.setLineWidth(0.5);
  doc.line(totX - 58, grandY - 4, totX, grandY - 4);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(74, 44, 29);
  doc.text('TOTAL:', totX - 42, grandY + 1);
  doc.text(fmtMoney(docData.totalAmount), totX, grandY + 1, { align: 'right' });

  // Approval & Signing Footer Block (Store Keeper, Operation Manager, Manager / Owner)
  const footerTopY = Math.max(grandY + 16, pageHeight - 58);
  doc.setDrawColor(214, 206, 195);
  doc.setLineWidth(0.35);
  doc.line(margin, footerTopY - 4, pageWidth - margin, footerTopY - 4);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(74, 44, 29);
  doc.text('AUTHORIZATION & APPROVAL SIGNATURES', margin, footerTopY);

  const boxGap = 5;
  const boxW = (pageWidth - margin * 2 - boxGap * 2) / 3;
  const boxY = footerTopY + 3;
  const boxH = 34;

  const signers = [
    {
      role: 'Store Keeper',
      subtitle: 'Prepared / Checked By',
      nameVal: docData.preparedBy || '',
    },
    {
      role: 'Operation Manager',
      subtitle: 'Verified / Reviewed By',
      nameVal: '',
    },
    {
      role: 'Manager / Owner',
      subtitle: 'Approved By',
      nameVal: docData.approvedBy || '',
    },
  ];

  signers.forEach((s, idx) => {
    const x = margin + idx * (boxW + boxGap);
    doc.setFillColor(250, 248, 245);
    doc.setDrawColor(214, 206, 195);
    doc.roundedRect(x, boxY, boxW, boxH, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(31, 23, 19);
    doc.text(s.role, x + 3, boxY + 5.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(107, 94, 83);
    doc.text(s.subtitle, x + 3, boxY + 9.5);

    doc.setTextColor(31, 23, 19);
    doc.text(`Name: ${s.nameVal || '___________________'}`, x + 3, boxY + 17);
    doc.text('Signature: _______________', x + 3, boxY + 24);
    doc.text('Date: ____________________', x + 3, boxY + 30.5);
  });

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

export function downloadOrderPdf(docData: OrderPdfDocument, shop: ShopHeaderInfo) {
  const doc = generateOrderPdf(docData, shop);
  doc.save(`${docData.docNumber}-FIKIR.pdf`);
}
