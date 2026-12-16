import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ShopHeaderInfo } from './orderPdf.ts';

export interface PrintableReportColumn {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
}

export interface PrintableReportSection {
  title: string;
  subtitle?: string;
  columns: PrintableReportColumn[];
  rows: Record<string, string | number>[];
  totalsRow?: Record<string, string | number>;
}

export interface PrintableReportKpi {
  label: string;
  value: string;
  tone?: 'default' | 'positive' | 'negative' | 'accent';
}

export interface PrintableReportConfig {
  reportKey: string;
  title: string;
  subtitle?: string;
  meta?: Array<{ label: string; value: string }>;
  kpis?: PrintableReportKpi[];
  sections: PrintableReportSection[];
  notes?: string;
  defaultOrientation?: 'portrait' | 'landscape';
}

export interface ReportPdfOptions {
  paperSize: 'a4' | 'letter';
  orientation: 'portrait' | 'landscape';
  includeHeader: boolean;
  includeSignatures: boolean;
  preparedBy?: string;
}

// jsPDF built-in Helvetica only renders Latin-1/ASCII reliably; strip/fallback non-Latin chars for direct PDF output
function toPdfSafeText(val: unknown): string {
  const s = String(val ?? '');
  const asciiOnly = s.replace(/[^\x20-\x7E]/g, '').replace(/\s{2,}/g, ' ').trim();
  return asciiOnly || (s.trim() ? '-' : '');
}

export function generateReportPdf(
  report: PrintableReportConfig,
  shop: ShopHeaderInfo,
  opts: ReportPdfOptions
): { doc: jsPDF; base64: string; filename: string } {
  const doc = new jsPDF({
    orientation: opts.orientation,
    unit: 'mm',
    format: opts.paperSize,
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 12;
  let curY = 12;

  if (opts.includeHeader) {
    doc.setFillColor(74, 44, 29);
    doc.rect(0, 0, pageWidth, 3.5, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(31, 23, 19);
    doc.text(toPdfSafeText(shop.companyName).toUpperCase(), margin, 13);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(107, 94, 83);
    doc.text(toPdfSafeText(shop.address), margin, 18.5, { maxWidth: pageWidth * 0.55 });

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(31, 23, 19);
    doc.text(`TIN: ${toPdfSafeText(shop.tin)}`, pageWidth - margin, 12, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.text(`Tel: ${toPdfSafeText(shop.phone)}`, pageWidth - margin, 17, { align: 'right' });
    doc.text(`Email: ${toPdfSafeText(shop.email)}`, pageWidth - margin, 22, { align: 'right' });

    doc.setDrawColor(180, 123, 43);
    doc.setLineWidth(0.6);
    doc.line(margin, 25.5, pageWidth - margin, 25.5);
    curY = 30;
  }

  // Title banner
  doc.setFillColor(250, 248, 245);
  doc.setDrawColor(232, 226, 217);
  doc.roundedRect(margin, curY, pageWidth - margin * 2, 13, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(74, 44, 29);
  doc.text(toPdfSafeText(report.title).toUpperCase(), margin + 3.5, curY + 5.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(107, 94, 83);
  const subText = report.subtitle ? toPdfSafeText(report.subtitle) : `Generated ${new Date().toLocaleString()}`;
  doc.text(subText, margin + 3.5, curY + 10.2, { maxWidth: pageWidth - margin * 2 - 60 });

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(31, 23, 19);
  doc.text(`Printed: ${new Date().toISOString().slice(0, 10)}`, pageWidth - margin - 3.5, curY + 5.5, { align: 'right' });
  if (opts.preparedBy) {
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(107, 94, 83);
    doc.text(`By: ${toPdfSafeText(opts.preparedBy)}`, pageWidth - margin - 3.5, curY + 10.2, { align: 'right' });
  }
  curY += 17;

  // Meta row
  if (report.meta && report.meta.length > 0) {
    doc.setFontSize(8);
    const metaLine = report.meta.map((m) => `${toPdfSafeText(m.label)}: ${toPdfSafeText(m.value)}`).join('   |   ');
    doc.setTextColor(80, 70, 62);
    doc.text(metaLine, margin, curY, { maxWidth: pageWidth - margin * 2 });
    curY += 6;
  }

  // KPI strip
  if (report.kpis && report.kpis.length > 0) {
    const count = report.kpis.length;
    const gap = 3;
    const boxW = (pageWidth - margin * 2 - gap * (count - 1)) / count;
    report.kpis.forEach((k, idx) => {
      const bx = margin + idx * (boxW + gap);
      doc.setFillColor(244, 239, 232);
      doc.setDrawColor(232, 226, 217);
      doc.roundedRect(bx, curY, boxW, 13, 1, 1, 'FD');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(107, 94, 83);
      doc.text(toPdfSafeText(k.label), bx + 2.5, curY + 4.5, { maxWidth: boxW - 5 });
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(31, 23, 19);
      doc.text(toPdfSafeText(k.value), bx + 2.5, curY + 10.5, { maxWidth: boxW - 5 });
    });
    curY += 17;
  }

  // Sections
  for (const sec of report.sections) {
    if (curY > pageHeight - 36) {
      doc.addPage();
      curY = 14;
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(74, 44, 29);
    doc.text(toPdfSafeText(sec.title), margin, curY);
    curY += 2.5;

    const head = [sec.columns.map((c) => toPdfSafeText(c.label))];
    const body = sec.rows.map((r) => sec.columns.map((c) => toPdfSafeText(r[c.key] ?? '—')));
    const foot = sec.totalsRow
      ? [sec.columns.map((c) => toPdfSafeText(sec.totalsRow?.[c.key] ?? ''))]
      : undefined;

    const colStyles: Record<number, { halign?: 'left' | 'right' | 'center' }> = {};
    sec.columns.forEach((c, idx) => {
      if (c.align) colStyles[idx] = { halign: c.align };
    });

    autoTable(doc, {
      startY: curY,
      head,
      body,
      foot,
      margin: { left: margin, right: margin },
      styles: {
        fontSize: 8,
        cellPadding: 2.2,
        textColor: [31, 23, 19],
        lineColor: [232, 226, 217],
        lineWidth: 0.15,
      },
      headStyles: {
        fillColor: [74, 44, 29],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
      },
      footStyles: {
        fillColor: [244, 239, 232],
        textColor: [74, 44, 29],
        fontStyle: 'bold',
      },
      alternateRowStyles: {
        fillColor: [250, 248, 245],
      },
      columnStyles: colStyles,
      didDrawPage: (data) => {
        doc.setFontSize(7.5);
        doc.setTextColor(120, 110, 100);
        doc.text(
          `${toPdfSafeText(shop.companyName)} · ${toPdfSafeText(report.title)}`,
          margin,
          pageHeight - 6
        );
        doc.text(
          `Page ${data.pageNumber}`,
          pageWidth - margin,
          pageHeight - 6,
          { align: 'right' }
        );
      },
    });

    const finalY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY;
    curY = (finalY || curY + 20) + 7;
  }

  if (opts.includeSignatures) {
    if (curY > pageHeight - 36) {
      doc.addPage();
      curY = 16;
    }
    const roles = ['Prepared By', 'Checked / Verified By', 'Approved By (Manager / Owner)'];
    const gap = 5;
    const boxW = (pageWidth - margin * 2 - gap * 2) / 3;
    roles.forEach((role, idx) => {
      const bx = margin + idx * (boxW + gap);
      doc.setFillColor(250, 248, 245);
      doc.setDrawColor(214, 206, 195);
      doc.roundedRect(bx, curY, boxW, 24, 1, 1, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(31, 23, 19);
      doc.text(role, bx + 3, curY + 5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(107, 94, 83);
      doc.text('Name: __________________________', bx + 3, curY + 11.5);
      doc.text('Sign: ___________________________', bx + 3, curY + 17);
      doc.text('Date: ___________________________', bx + 3, curY + 22);
    });
  }

  const safeSlug = report.reportKey.replace(/[^a-z0-9_-]/gi, '-').toLowerCase();
  const filename = `${safeSlug}-${new Date().toISOString().slice(0, 10)}.pdf`;
  const dataUri = doc.output('datauristring');
  const base64 = dataUri.split(',')[1] || '';
  return { doc, base64, filename };
}

export function downloadReportPdf(report: PrintableReportConfig, shop: ShopHeaderInfo, opts: ReportPdfOptions) {
  const { doc, filename } = generateReportPdf(report, shop, opts);
  doc.save(filename);
}
