import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { extractShopInfo, type ShopHeaderInfo } from './orderPdf.ts';
import { archiveGeneratedDocument } from './documentArchive.ts';

export interface DeliveryHandoverLine {
  description: string;
  unit?: string;
  qtyDispatched: number | string;
  qtyReceived?: number | string;
  unitPrice?: number;
  lineTotal?: number;
  remarks?: string;
}

export interface DeliveryHandoverDoc {
  kind: 'POS' | 'CREDIT_CLIENT';
  docNumber: string;
  date: string;
  status: string;
  originName?: string;
  destinationTitle: string;
  destinationCode?: string;
  destinationSub?: string;
  destinationContact?: string;
  destinationPhone?: string;
  destinationAddress?: string;
  driverName?: string;
  vehicleNo?: string;
  dispatchedByName?: string;
  dispatchedAt?: string;
  receivedByName?: string;
  receivedAt?: string;
  notes?: string;
  totalQty?: number;
  totalAmount?: number;
  items: DeliveryHandoverLine[];
}

function fmtETB(n?: number): string {
  if (!Number.isFinite(Number(n)) || Number(n) === 0) return '-';
  return `${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ETB`;
}

export function generateDeliveryHandoverPdf(
  data: DeliveryHandoverDoc,
  shopOverride?: ShopHeaderInfo
): jsPDF {
  const shop = shopOverride || extractShopInfo({});
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;

  // Top espresso accent bar
  doc.setFillColor(74, 44, 29);
  doc.rect(0, 0, pageWidth, 4.5, 'F');

  // Letterhead
  doc.setTextColor(31, 23, 19);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15.5);
  doc.text(shop.companyName.toUpperCase(), margin, 15.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(107, 94, 83);
  doc.text(shop.address, margin, 21, { maxWidth: 105 });

  doc.setFontSize(8.5);
  doc.setTextColor(31, 23, 19);
  doc.setFont('helvetica', 'bold');
  doc.text(`TIN: ${shop.tin}`, pageWidth - margin, 13.5, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.text(`Tel: ${shop.phone}`, pageWidth - margin, 18.5, { align: 'right' });
  doc.text(`Email: ${shop.email}`, pageWidth - margin, 23.5, { align: 'right' });

  // Gold divider
  doc.setDrawColor(180, 123, 43);
  doc.setLineWidth(0.7);
  doc.line(margin, 27.5, pageWidth - margin, 27.5);

  // Title banner
  const bannerTitle =
    data.kind === 'POS'
      ? 'POS DELIVERY & RECEIVER SIGN-OFF SHEET'
      : 'B2B CLIENT DELIVERY & RECEIVER SIGN-OFF SHEET';

  doc.setFillColor(250, 248, 245);
  doc.setDrawColor(214, 206, 195);
  doc.setLineWidth(0.35);
  doc.roundedRect(margin, 31, pageWidth - margin * 2, 13.5, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(74, 44, 29);
  doc.text(bannerTitle, margin + 4, 39.2);

  doc.setFontSize(9.5);
  doc.setTextColor(31, 23, 19);
  doc.text(`${data.docNumber}  |  ${data.status}`, pageWidth - margin - 4, 39.2, { align: 'right' });

  // 2-column Metadata Block
  const metaY = 50;
  doc.setFontSize(8.5);

  const destLabel = data.kind === 'POS' ? 'Receiving POS Branch' : 'B2B Client';
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text(`${destLabel}:`, margin, metaY);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(31, 23, 19);
  doc.text(
    `${data.destinationTitle}${data.destinationCode ? ` (${data.destinationCode})` : ''}`,
    margin + 36,
    metaY,
    { maxWidth: 68 }
  );

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text('TIN / Contact:', margin, metaY + 6);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  const contactLine = [data.destinationSub, data.destinationContact, data.destinationPhone]
    .filter(Boolean)
    .join(' · ');
  doc.text(contactLine || '______________________________', margin + 36, metaY + 6, { maxWidth: 68 });

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text('Delivery Address:', margin, metaY + 12);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  doc.text(data.destinationAddress || '______________________________', margin + 36, metaY + 12, { maxWidth: 68 });

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text('Dispatch Origin:', margin, metaY + 18);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  doc.text(data.originName || 'Central Bakery Dispatch', margin + 36, metaY + 18, { maxWidth: 68 });

  // Right column
  const rx = pageWidth / 2 + 12;
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text('Delivery Date:', rx, metaY);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  doc.text(data.date || '____-__-__', pageWidth - margin, metaY, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text('Driver / Courier:', rx, metaY + 6);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  doc.text(data.driverName || '____________________', pageWidth - margin, metaY + 6, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text('Vehicle Plate No.:', rx, metaY + 12);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  doc.text(data.vehicleNo || '____________________', pageWidth - margin, metaY + 12, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(107, 94, 83);
  doc.text('Printed On:', rx, metaY + 18);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  doc.text(new Date().toISOString().slice(0, 16).replace('T', ' '), pageWidth - margin, metaY + 18, { align: 'right' });

  // Items Table — includes blank Qty Received & Remarks columns for hard-copy verification
  const hasPrices = data.items.some((i) => Number(i.lineTotal || 0) > 0 || Number(i.unitPrice || 0) > 0);
  const head = hasPrices
    ? [['#', 'Item Description', 'Unit', 'Qty Sent', 'Qty Rcvd', 'Unit Price', 'Total (ETB)', 'Remarks / Cond.']]
    : [['#', 'Item Description', 'Unit', 'Qty Sent', 'Qty Rcvd', 'Condition / Remarks']];

  const bodyRows =
    data.items.length > 0
      ? data.items.map((it, idx) =>
          hasPrices
            ? [
                String(idx + 1),
                it.description,
                it.unit || 'pcs',
                String(it.qtyDispatched ?? ''),
                it.qtyReceived !== undefined && it.qtyReceived !== '' ? String(it.qtyReceived) : '______',
                it.unitPrice ? Number(it.unitPrice).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-',
                it.lineTotal ? Number(it.lineTotal).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-',
                it.remarks || '',
              ]
            : [
                String(idx + 1),
                it.description,
                it.unit || 'pcs',
                String(it.qtyDispatched ?? ''),
                it.qtyReceived !== undefined && it.qtyReceived !== '' ? String(it.qtyReceived) : '______',
                it.remarks || '',
              ]
        )
      : Array.from({ length: 6 }, (_, i) =>
          hasPrices
            ? [String(i + 1), '', '', '', '', '', '', '']
            : [String(i + 1), '', '', '', '', '']
        );

  autoTable(doc, {
    startY: metaY + 24,
    margin: { left: margin, right: margin },
    head,
    body: bodyRows,
    theme: 'grid',
    headStyles: {
      fillColor: [74, 44, 29],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8,
    },
    bodyStyles: {
      fontSize: 8.2,
      textColor: [31, 23, 19],
      minCellHeight: data.items.length > 0 ? 7 : 8.5,
    },
    columnStyles: hasPrices
      ? {
          0: { cellWidth: 8, halign: 'center' },
          2: { cellWidth: 14, halign: 'center' },
          3: { cellWidth: 16, halign: 'right' },
          4: { cellWidth: 18, halign: 'center' },
          5: { cellWidth: 22, halign: 'right' },
          6: { cellWidth: 24, halign: 'right' },
          7: { cellWidth: 28 },
        }
      : {
          0: { cellWidth: 9, halign: 'center' },
          2: { cellWidth: 18, halign: 'center' },
          3: { cellWidth: 20, halign: 'right' },
          4: { cellWidth: 22, halign: 'center' },
          5: { cellWidth: 42 },
        },
  });

  let y = ((doc as any).lastAutoTable?.finalY || 130) + 6;
  if (y > pageHeight - 98) {
    doc.addPage();
    y = 20;
  }

  // Summary strip
  const computedQty =
    data.totalQty !== undefined
      ? data.totalQty
      : data.items.reduce((s, it) => s + (Number(it.qtyDispatched) || 0), 0);
  const computedAmt =
    data.totalAmount !== undefined
      ? data.totalAmount
      : data.items.reduce((s, it) => s + (Number(it.lineTotal) || 0), 0);

  doc.setFillColor(250, 248, 245);
  doc.setDrawColor(232, 226, 217);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 10, 1.2, 1.2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(74, 44, 29);
  doc.text(`Total Dispatched Qty: ${computedQty || '______'}`, margin + 4, y + 6.5);
  doc.text(
    `Total Value: ${computedAmt > 0 ? fmtETB(computedAmt) : '________________'}`,
    pageWidth - margin - 4,
    y + 6.5,
    { align: 'right' }
  );

  y += 15;

  // Notes line
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(107, 94, 83);
  doc.text('Delivery Notes / Discrepancies:', margin, y);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  if (data.notes) {
    doc.text(data.notes, margin, y + 4.5, { maxWidth: pageWidth - margin * 2 });
    y += 12;
  } else {
    doc.setDrawColor(214, 206, 195);
    doc.line(margin, y + 5, pageWidth - margin, y + 5);
    doc.line(margin, y + 11, pageWidth - margin, y + 11);
    y += 16;
  }

  // Condition checkboxes
  doc.setFontSize(8.2);
  doc.setTextColor(31, 23, 19);
  doc.rect(margin, y - 3, 3.3, 3.3);
  doc.text('Received in full & good condition', margin + 5, y);
  doc.rect(margin + 66, y - 3, 3.3, 3.3);
  doc.text('Shortage / damaged items noted above', margin + 71, y);

  // Two large hard-copy signature boxes: DELIVERED BY & RECEIVED BY
  const sigTopY = Math.max(y + 10, pageHeight - 76);
  doc.setDrawColor(180, 123, 43);
  doc.setLineWidth(0.5);
  doc.line(margin, sigTopY - 4, pageWidth - margin, sigTopY - 4);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(74, 44, 29);
  doc.text('HARD-COPY HANDOVER & RECEIPT SIGNATURES', margin, sigTopY + 1);

  const boxGap = 8;
  const boxW = (pageWidth - margin * 2 - boxGap) / 2;
  const boxY = sigTopY + 5;
  const boxH = 52;

  const boxes = [
    {
      title: 'DELIVERED BY (DISPATCH / DRIVER)',
      sub: 'Released stock in good condition for delivery',
      name: data.driverName || data.dispatchedByName || '',
      roleLabel: 'Role / Vehicle #:',
      roleVal: data.vehicleNo || '',
      timeVal: data.dispatchedAt ? data.dispatchedAt.slice(0, 16).replace('T', ' ') : '',
    },
    {
      title:
        data.kind === 'POS'
          ? 'RECEIVED BY (POS BRANCH STAFF)'
          : 'RECEIVED BY (B2B CLIENT REPRESENTATIVE)',
      sub: 'Verified items & quantity received above',
      name: data.receivedByName || '',
      roleLabel: 'Position / Stamp:',
      roleVal: '',
      timeVal: data.receivedAt ? data.receivedAt.slice(0, 16).replace('T', ' ') : '',
    },
  ];

  boxes.forEach((b, idx) => {
    const x = margin + idx * (boxW + boxGap);
    doc.setFillColor(250, 248, 245);
    doc.setDrawColor(180, 168, 155);
    doc.setLineWidth(0.4);
    doc.roundedRect(x, boxY, boxW, boxH, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(74, 44, 29);
    doc.text(b.title, x + 4, boxY + 6.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(107, 94, 83);
    doc.text(b.sub, x + 4, boxY + 11);

    doc.setFontSize(8.3);
    doc.setTextColor(31, 23, 19);
    doc.text(`Full Name: ${b.name || '____________________________'}`, x + 4, boxY + 19.5);
    doc.text(`${b.roleLabel} ${b.roleVal || '_____________________'}`, x + 4, boxY + 26.5);
    doc.text(`Date & Time: ${b.timeVal || '_______________________'}`, x + 4, boxY + 33.5);
    doc.setFont('helvetica', 'bold');
    doc.text('Signature:', x + 4, boxY + 45);
    doc.setDrawColor(31, 23, 19);
    doc.setLineWidth(0.35);
    doc.line(x + 21, boxY + 45.5, x + boxW - 5, boxY + 45.5);
  });

  // Distribution strip + footer
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7.3);
  doc.setTextColor(107, 94, 83);
  doc.text(
    'Keep signed hard copy for audit  ·  Original: Accounting / File  ·  Duplicate: Receiving Branch / Client  ·  Triplicate: Delivery Driver',
    pageWidth / 2,
    pageHeight - 12.5,
    { align: 'center' }
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.3);
  doc.text(
    `${shop.companyName}  ·  TIN: ${shop.tin}  ·  Tel: ${shop.phone}  ·  ${shop.email}`,
    pageWidth / 2,
    pageHeight - 7.5,
    { align: 'center' }
  );

  return doc;
}

export function downloadDeliveryHandoverPdf(
  data: DeliveryHandoverDoc,
  shopOverride?: ShopHeaderInfo
) {
  const doc = generateDeliveryHandoverPdf(data, shopOverride);
  const safeRef = String(data.docNumber || 'HANDOVER').replace(/[^A-Za-z0-9_-]+/g, '-');
  doc.save(`${safeRef}-SignOff-FIKIR.pdf`);
  void archiveGeneratedDocument({
    docType: 'Delivery Handover',
    module: data.kind === 'POS' ? 'POS Dispatch' : 'B2B Delivery',
    title: `${data.destinationTitle || data.kind} — Delivery Sign-Off`,
    refNo: data.docNumber || safeRef,
    docDate: data.date ? String(data.date).slice(0, 10) : new Date().toISOString().slice(0, 10),
    department: 'B2B & Dispatch',
    status: data.status || 'Dispatched',
    payload: {
      reportKey: safeRef,
      title: `Delivery & Receiving Sign-Off — ${data.destinationTitle}`,
      subtitle: `${data.kind === 'POS' ? 'POS Branch' : 'B2B Client'} · Ref: ${data.docNumber}`,
      meta: [
        { label: 'Dispatch No', value: data.docNumber || '' },
        { label: 'Destination', value: data.destinationTitle || '' },
        { label: 'Driver', value: data.driverName || '-' },
        { label: 'Vehicle', value: data.vehicleNo || '-' },
      ],
      sections: [
        {
          title: 'Dispatched Finished Goods',
          columns: [
            { key: 'description', label: 'Item Description' },
            { key: 'unit', label: 'Unit', align: 'center' },
            { key: 'qtyDispatched', label: 'Qty Sent', align: 'right' },
            { key: 'qtyReceived', label: 'Qty Rcvd', align: 'right' },
            { key: 'lineTotal', label: 'Total (ETB)', align: 'right' },
          ],
          rows: data.items.map((it) => ({
            description: it.description,
            unit: it.unit || 'pcs',
            qtyDispatched: it.qtyDispatched,
            qtyReceived: it.qtyReceived ?? '',
            lineTotal: it.lineTotal ? Number(it.lineTotal).toFixed(2) : '-',
          })),
        },
      ],
    },
  });
}
