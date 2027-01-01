import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ShopHeaderInfo } from './orderPdf.ts';

export interface CountSheetMaterialRow {
  code: string;
  name: string;
  productType: string;
  unit: string;
  categoryName?: string;
  systemQty: number;
  countedQty?: number | null;
  notes?: string;
}

export interface CountSheetPdfOptions {
  countType: 'Daily' | 'Weekly' | 'Monthly';
  countDate: string;
  warehouseName: string;
  sheetNo?: string;
  blindCount?: boolean;
  includeWriteInRows?: boolean;
  preparedBy?: string;
  notes?: string;
}

function toPdfSafeText(val: unknown): string {
  const s = String(val ?? '');
  const asciiOnly = s.replace(/[^\x20-\x7E]/g, '').replace(/\s{2,}/g, ' ').trim();
  return asciiOnly || (s.trim() ? '-' : '');
}

function fmtQty(v: number): string {
  const rounded = Math.round(Number(v || 0) * 1000) / 1000;
  return Number.isFinite(rounded) ? rounded.toLocaleString('en-US', { maximumFractionDigits: 3 }) : '0';
}

export const MATERIAL_COUNT_GROUPS = [
  { key: 'Raw Material', label: 'Raw Materials' },
  { key: 'Packaging', label: 'Packaging' },
  { key: 'Consumables', label: 'Consumables' },
  { key: 'Other Materials', label: 'Other Materials' },
] as const;

export function bucketMaterialGroup(productType: string): (typeof MATERIAL_COUNT_GROUPS)[number]['key'] {
  const normalized = String(productType || '').trim();
  if (normalized === 'Raw Material') return 'Raw Material';
  if (normalized === 'Packaging') return 'Packaging';
  if (normalized === 'Consumables') return 'Consumables';
  return 'Other Materials';
}

/**
 * Generates an A4 portrait, clipboard-ready printable Inventory Count Sheet PDF
 * grouped into Raw Materials, Packaging, Consumables, and Other Materials.
 */
export function generateMaterialsCountSheetPdf(
  items: CountSheetMaterialRow[],
  shop: ShopHeaderInfo,
  opts: CountSheetPdfOptions
): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 12;
  const contentWidth = pageWidth - margin * 2;
  const blind = Boolean(opts.blindCount);
  const sheetNo = toPdfSafeText(opts.sheetNo || `CS-${opts.countType.slice(0, 1).toUpperCase()}-${opts.countDate.replace(/-/g, '')}`);

  const drawHeader = () => {
    doc.setFillColor(74, 44, 29);
    doc.rect(0, 0, pageWidth, 4, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13.5);
    doc.setTextColor(31, 23, 19);
    doc.text(toPdfSafeText(shop.companyName || 'FIKIR BAKERY & PASTRY ERP').toUpperCase(), margin, 13);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(107, 94, 83);
    const addr = toPdfSafeText(shop.address || '');
    const phone = toPdfSafeText(shop.phone || '');
    const tin = toPdfSafeText(shop.tin || '');
    const subParts = [addr, phone ? `Tel: ${phone}` : '', tin ? `TIN: ${tin}` : ''].filter(Boolean);
    if (subParts.length > 0) {
      doc.text(subParts.join('  |  '), margin, 18);
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(74, 44, 29);
    doc.text('INVENTORY COUNT SHEET', pageWidth - margin, 12.5, { align: 'right' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(107, 94, 83);
    doc.text(
      blind ? 'BLIND PHYSICAL COUNT (RAW, PACKAGING, CONSUMABLES & OTHER)' : 'RAW MATERIALS, PACKAGING, CONSUMABLES & OTHER MATERIALS',
      pageWidth - margin,
      17.5,
      { align: 'right' }
    );

    doc.setDrawColor(180, 123, 43);
    doc.setLineWidth(0.6);
    doc.line(margin, 21.5, pageWidth - margin, 21.5);
  };

  drawHeader();

  // Sheet metadata box for clipboard use
  let curY = 25;
  doc.setFillColor(250, 248, 245);
  doc.setDrawColor(222, 214, 202);
  doc.setLineWidth(0.3);
  doc.roundedRect(margin, curY, contentWidth, 18, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(74, 44, 29);
  doc.text('Sheet #:', margin + 3, curY + 5.5);
  doc.text('Count Type:', margin + 52, curY + 5.5);
  doc.text('Count Date:', margin + 96, curY + 5.5);
  doc.text('Warehouse / Store:', margin + 132, curY + 5.5);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(31, 23, 19);
  doc.text(sheetNo, margin + 16, curY + 5.5);
  doc.text(opts.countType, margin + 71, curY + 5.5);
  doc.text(toPdfSafeText(opts.countDate), margin + 114, curY + 5.5);
  doc.text(toPdfSafeText(opts.warehouseName || 'All Warehouses'), margin + 132, curY + 10, { maxWidth: 52 });

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(74, 44, 29);
  doc.text('Counted By:', margin + 3, curY + 14);
  doc.text('Shift / Time:', margin + 70, curY + 14);
  doc.setDrawColor(160, 148, 136);
  doc.setLineWidth(0.25);
  doc.line(margin + 22, curY + 14.5, margin + 66, curY + 14.5);
  doc.line(margin + 89, curY + 14.5, margin + 126, curY + 14.5);

  curY += 22;

  // Group items strictly into the 4 requested material categories (A-Z inside each group)
  const grouped = MATERIAL_COUNT_GROUPS.map((g) => ({
    ...g,
    rows: items
      .filter((it) => bucketMaterialGroup(it.productType) === g.key)
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''))),
  }));

  let runningNo = 1;
  const groupSummary: Array<{ label: string; count: number }> = [];

  for (const group of grouped) {
    const isOther = group.key === 'Other Materials';
    groupSummary.push({ label: group.label, count: group.rows.length });

    // Skip empty non-Other groups only if they have zero items? No — keep Other Materials always visible with blank write-in rows!
    const writeInRows = isOther && opts.includeWriteInRows !== false ? 4 : 0;
    const bodyRows: string[][] = group.rows.map((it) => {
      const rowNum = String(runningNo++);
      const prefilledCount =
        !blind && it.countedQty !== undefined && it.countedQty !== null
          ? fmtQty(it.countedQty)
          : '';
      const prefilledVar =
        !blind && it.countedQty !== undefined && it.countedQty !== null
          ? (() => {
              const diff = Math.round((Number(it.countedQty) - Number(it.systemQty || 0)) * 1000) / 1000;
              return diff > 0 ? `+${fmtQty(diff)}` : fmtQty(diff);
            })()
          : '';
      return [
        rowNum,
        toPdfSafeText(it.code),
        toPdfSafeText(it.name),
        toPdfSafeText(it.unit),
        blind ? '' : fmtQty(it.systemQty),
        prefilledCount,
        prefilledVar,
        toPdfSafeText(it.notes || ''),
      ];
    });

    for (let i = 0; i < writeInRows; i++) {
      bodyRows.push([String(runningNo++), '', '', '', '', '', '', '']);
    }

    if (bodyRows.length === 0) {
      // Always show section bar + 2 blank write-in rows so every requested category appears on the printed sheet
      for (let i = 0; i < 2; i++) {
        bodyRows.push([String(runningNo++), '', '', '', '', '', '', '']);
      }
    }

    if (curY > pageHeight - 42) {
      doc.addPage();
      drawHeader();
      curY = 26;
    }

    // Section header banner
    doc.setFillColor(244, 239, 232);
    doc.setDrawColor(180, 123, 43);
    doc.setLineWidth(0.35);
    doc.rect(margin, curY, contentWidth, 6.8, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(74, 44, 29);
    doc.text(group.label.toUpperCase(), margin + 2.5, curY + 4.7);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(107, 94, 83);
    doc.text(
      group.rows.length > 0 ? `${group.rows.length} item(s)` : 'Write-in section (0 listed items)',
      pageWidth - margin - 2.5,
      curY + 4.6,
      { align: 'right' }
    );
    curY += 6.8;

    autoTable(doc, {
      startY: curY,
      margin: { left: margin, right: margin, top: 25, bottom: 16 },
      head: [[
        '#',
        'SKU',
        'Material Name',
        'Unit',
        blind ? 'Sys Qty (Hidden)' : 'System Qty',
        'Physical Count',
        'Variance',
        'Condition / Notes',
      ]],
      body: bodyRows,
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 8,
        cellPadding: { top: 2.2, right: 2, bottom: 2.2, left: 2 },
        minCellHeight: 8.5,
        textColor: [31, 23, 19],
        lineColor: [208, 199, 188],
        lineWidth: 0.25,
        valign: 'middle',
      },
      headStyles: {
        fillColor: [74, 44, 29],
        textColor: [255, 255, 255],
        fontSize: 7.4,
        fontStyle: 'bold',
        minCellHeight: 7,
        halign: 'left',
      },
      columnStyles: {
        0: { cellWidth: 8, halign: 'center' },
        1: { cellWidth: 20, fontStyle: 'bold' },
        2: { cellWidth: 50 },
        3: { cellWidth: 13, halign: 'center' },
        4: { cellWidth: 19, halign: 'right' },
        5: { cellWidth: 24, halign: 'center', fillColor: [255, 253, 249] },
        6: { cellWidth: 18, halign: 'center' },
        7: { cellWidth: 34 },
      },
      alternateRowStyles: {
        fillColor: [252, 250, 247],
      },
      didDrawPage: (data) => {
        if (data.pageNumber > 1) {
          drawHeader();
        }
      },
    });

    const lastTable = (doc as any).lastAutoTable;
    curY = (lastTable?.finalY ?? curY) + 5;
  }

  // Summary & Sign-Off Block
  if (curY > pageHeight - 52) {
    doc.addPage();
    drawHeader();
    curY = 26;
  }

  doc.setFillColor(250, 248, 245);
  doc.setDrawColor(222, 214, 202);
  doc.setLineWidth(0.3);
  doc.roundedRect(margin, curY, contentWidth, 13, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(74, 44, 29);
  const summaryParts = groupSummary.map((g) => `${g.label}: ${g.count}`).join('   |   ');
  doc.text(`TOTAL LISTED ITEMS: ${items.length}`, margin + 3, curY + 5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  doc.setTextColor(107, 94, 83);
  doc.text(summaryParts, margin + 3, curY + 9.8);
  curY += 17;

  if (opts.notes && opts.notes.trim()) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.6);
    doc.setTextColor(107, 94, 83);
    doc.text(`Notes: ${toPdfSafeText(opts.notes)}`, margin, curY, { maxWidth: contentWidth });
    curY += 6;
  }

  // 3 Signature Boxes + Stamp Box
  const sigBoxY = curY + 2;
  const sigBoxW = 43;
  const gap = (contentWidth - sigBoxW * 4) / 3;
  const sigTitles = ['Counted By', 'Verified By (Storekeeper)', 'Approved By (Manager)', 'Official Stamp'];
  sigTitles.forEach((label, idx) => {
    const x = margin + idx * (sigBoxW + gap);
    doc.setDrawColor(196, 184, 170);
    doc.setLineWidth(0.3);
    doc.rect(x, sigBoxY, sigBoxW, 24);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.3);
    doc.setTextColor(74, 44, 29);
    doc.text(label, x + sigBoxW / 2, sigBoxY + 4.5, { align: 'center' });
    if (idx < 3) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.6);
      doc.setTextColor(120, 108, 96);
      doc.text('Name: _________________', x + 2.5, sigBoxY + 13.5);
      doc.text('Sign / Date: ____________', x + 2.5, sigBoxY + 20.5);
    }
  });

  // Page numbers & footer on every page
  const totalPages = doc.getNumberOfPages();
  const stamp = new Date().toLocaleString('en-GB', { hour12: false });
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(232, 226, 217);
    doc.setLineWidth(0.25);
    doc.line(margin, pageHeight - 10, pageWidth - margin, pageHeight - 10);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(120, 108, 96);
    doc.text(
      `Generated ${stamp}${opts.preparedBy ? ` by ${toPdfSafeText(opts.preparedBy)}` : ''} · FIKIR Bakery & Pastry ERP`,
      margin,
      pageHeight - 6
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - margin, pageHeight - 6, { align: 'right' });
  }

  return doc;
}

export function downloadMaterialsCountSheetPdf(
  items: CountSheetMaterialRow[],
  shop: ShopHeaderInfo,
  opts: CountSheetPdfOptions
): void {
  const doc = generateMaterialsCountSheetPdf(items, shop, opts);
  const safeWh = String(opts.warehouseName || 'All')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 24) || 'All';
  const suffix = opts.blindCount ? 'Blind' : 'Count';
  doc.save(`Materials-Inventory-${suffix}-Sheet-${opts.countType}-${opts.countDate}-${safeWh}.pdf`);
}
