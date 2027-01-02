import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ShopHeaderInfo } from './orderPdf.ts';
import { archiveGeneratedDocument } from './documentArchive.ts';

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
  docType?: string;
  module?: string;
  department?: string;
  refNo?: string;
}

export interface ReportPdfOptions {
  paperSize: 'a4' | 'letter';
  orientation: 'portrait' | 'landscape';
  includeHeader: boolean;
  includeSignatures: boolean;
  preparedBy?: string;
  skipArchive?: boolean;
}

const ETHIOPIC_RE = /[\u1200-\u137F\u1380-\u139F\u2D80-\u2DDF]/;

export function hasEthiopicText(val: unknown): boolean {
  return ETHIOPIC_RE.test(String(val ?? ''));
}

function reportContainsEthiopic(report: PrintableReportConfig, shop: ShopHeaderInfo): boolean {
  if (hasEthiopicText(shop.companyName) || hasEthiopicText(shop.address)) return true;
  if (hasEthiopicText(report.title) || hasEthiopicText(report.subtitle) || hasEthiopicText(report.notes)) return true;
  if (report.meta?.some((m) => hasEthiopicText(m.label) || hasEthiopicText(m.value))) return true;
  if (report.kpis?.some((k) => hasEthiopicText(k.label) || hasEthiopicText(k.value))) return true;
  for (const s of report.sections) {
    if (hasEthiopicText(s.title) || hasEthiopicText(s.subtitle)) return true;
    if (s.columns.some((c) => hasEthiopicText(c.label))) return true;
    if (s.rows.some((r) => Object.values(r).some((v) => hasEthiopicText(v)))) return true;
    if (s.totalsRow && Object.values(s.totalsRow).some((v) => hasEthiopicText(v))) return true;
  }
  return false;
}

// Safe fallback only for Latin-1 jsPDF vector paths
function toPdfSafeText(val: unknown): string {
  const s = String(val ?? '');
  const asciiOnly = s.replace(/[^\x20-\x7E]/g, '').replace(/\s{2,}/g, ' ').trim();
  return asciiOnly || (s.trim() ? '-' : '');
}

/**
 * Renders full Unicode (English + Amharic / Ethiopic) reports onto crisp
 * high-DPI paginated canvases embedded in jsPDF so Ethiopic glyphs shape
 * natively via the browser's Noto Sans Ethiopic font without stripping text.
 */
function generateEthiopicCanvasPdf(
  report: PrintableReportConfig,
  shop: ShopHeaderInfo,
  opts: ReportPdfOptions
): { doc: jsPDF; base64: string; filename: string } {
  const doc = new jsPDF({
    orientation: opts.orientation,
    unit: 'mm',
    format: opts.paperSize,
  });

  const pageWmm = doc.internal.pageSize.getWidth();
  const pageHmm = doc.internal.pageSize.getHeight();
  const scale = 2; // crisp 192 DPI equivalent
  const pxPerMm = 3.78 * scale;
  const cw = Math.round(pageWmm * pxPerMm);
  const ch = Math.round(pageHmm * pxPerMm);
  const margin = Math.round(12 * pxPerMm);
  const innerW = cw - margin * 2;
  const fontStack = "'Noto Sans Ethiopic', 'Plus Jakarta Sans', system-ui, sans-serif";

  const pages: HTMLCanvasElement[] = [];
  let canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  let ctx = canvas.getContext('2d')!;
  let y = 0;

  const paintPageBg = () => {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, cw, ch);
    ctx.fillStyle = '#4A2C1D';
    ctx.fillRect(0, 0, cw, Math.round(3.5 * pxPerMm));
    y = margin;
  };

  const newPage = () => {
    pages.push(canvas);
    canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    ctx = canvas.getContext('2d')!;
    paintPageBg();
  };

  const ensureSpace = (neededPx: number) => {
    if (y + neededPx > ch - margin - 26 * scale) {
      newPage();
    }
  };

  const drawText = (
    text: string,
    x: number,
    baselineY: number,
    fontPx: number,
    color: string,
    weight = 'normal',
    align: CanvasTextAlign = 'left',
    maxW?: number
  ) => {
    ctx.font = `${weight} ${fontPx}px ${fontStack}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    const str = String(text ?? '');
    if (maxW && ctx.measureText(str).width > maxW) {
      let truncated = str;
      while (truncated.length > 1 && ctx.measureText(truncated + '…').width > maxW) {
        truncated = truncated.slice(0, -1);
      }
      ctx.fillText(truncated + '…', x, baselineY);
    } else {
      ctx.fillText(str, x, baselineY);
    }
  };

  paintPageBg();

  if (opts.includeHeader) {
    // Brand monogram emblem
    const badgeSize = 11 * pxPerMm;
    ctx.fillStyle = '#4A2C1D';
    ctx.fillRect(margin, y, badgeSize, badgeSize);
    ctx.strokeStyle = '#B47B2B';
    ctx.lineWidth = 1.5 * scale;
    ctx.strokeRect(margin, y, badgeSize, badgeSize);
    drawText('F', margin + badgeSize / 2, y + badgeSize * 0.72, 16 * scale, '#E5B966', 'bold', 'center');

    drawText(shop.companyName.toUpperCase(), margin + badgeSize + 4 * pxPerMm, y + 6 * pxPerMm, 13 * scale, '#1F1713', 'bold', 'left', innerW * 0.56);
    drawText(shop.address, margin + badgeSize + 4 * pxPerMm, y + 10.5 * pxPerMm, 8.5 * scale, '#6B5E53', 'normal', 'left', innerW * 0.58);

    drawText(`TIN: ${shop.tin}`, cw - margin, y + 4 * pxPerMm, 8.5 * scale, '#1F1713', 'bold', 'right');
    drawText(`Tel: ${shop.phone}`, cw - margin, y + 8 * pxPerMm, 8 * scale, '#6B5E53', 'normal', 'right');
    drawText(`Email: ${shop.email}`, cw - margin, y + 12 * pxPerMm, 8 * scale, '#6B5E53', 'normal', 'right');

    y += 15 * pxPerMm;
    ctx.strokeStyle = '#B47B2B';
    ctx.lineWidth = 0.7 * pxPerMm;
    ctx.beginPath();
    ctx.moveTo(margin, y);
    ctx.lineTo(cw - margin, y);
    ctx.stroke();
    y += 4.5 * pxPerMm;
  }

  // Title banner
  const bannerH = 14 * pxPerMm;
  ctx.fillStyle = '#FAF8F5';
  ctx.fillRect(margin, y, innerW, bannerH);
  ctx.strokeStyle = '#E8E2D9';
  ctx.lineWidth = 0.3 * pxPerMm;
  ctx.strokeRect(margin, y, innerW, bannerH);
  drawText(report.title, margin + 3.5 * pxPerMm, y + 6 * pxPerMm, 11 * scale, '#4A2C1D', 'bold', 'left', innerW * 0.68);
  drawText(
    report.subtitle || new Date().toLocaleString(),
    margin + 3.5 * pxPerMm,
    y + 11 * pxPerMm,
    8 * scale,
    '#6B5E53',
    'normal',
    'left',
    innerW * 0.68
  );
  drawText(new Date().toISOString().slice(0, 10), cw - margin - 3.5 * pxPerMm, y + 6 * pxPerMm, 8.5 * scale, '#1F1713', 'bold', 'right');
  if (opts.preparedBy) {
    drawText(opts.preparedBy, cw - margin - 3.5 * pxPerMm, y + 11 * pxPerMm, 8 * scale, '#6B5E53', 'normal', 'right');
  }
  y += bannerH + 4 * pxPerMm;

  // Meta row
  if (report.meta && report.meta.length > 0) {
    const metaLine = report.meta.map((m) => `${m.label}: ${m.value}`).join('   |   ');
    drawText(metaLine, margin, y + 3.5 * pxPerMm, 7.8 * scale, '#50463E', 'normal', 'left', innerW);
    y += 7 * pxPerMm;
  }

  // KPI strip
  if (report.kpis && report.kpis.length > 0) {
    const gap = 3 * pxPerMm;
    const count = report.kpis.length;
    const boxW = (innerW - gap * (count - 1)) / count;
    const boxH = 13 * pxPerMm;
    ensureSpace(boxH + 6 * pxPerMm);
    report.kpis.forEach((k, idx) => {
      const bx = margin + idx * (boxW + gap);
      ctx.fillStyle = '#F4EFE8';
      ctx.fillRect(bx, y, boxW, boxH);
      ctx.strokeStyle = '#E8E2D9';
      ctx.strokeRect(bx, y, boxW, boxH);
      drawText(k.label, bx + 2.5 * pxPerMm, y + 4.8 * pxPerMm, 7 * scale, '#6B5E53', 'normal', 'left', boxW - 5 * pxPerMm);
      drawText(k.value, bx + 2.5 * pxPerMm, y + 10.5 * pxPerMm, 9.5 * scale, '#1F1713', 'bold', 'left', boxW - 5 * pxPerMm);
    });
    y += boxH + 5 * pxPerMm;
  }

  // Sections
  for (const sec of report.sections) {
    ensureSpace(22 * pxPerMm);
    drawText(sec.title, margin, y + 4 * pxPerMm, 9.5 * scale, '#4A2C1D', 'bold', 'left', innerW);
    y += 6.5 * pxPerMm;

    const colCount = Math.max(1, sec.columns.length);
    const colW = innerW / colCount;
    const rowH = 7.2 * pxPerMm;

    const drawHeader = () => {
      ctx.fillStyle = '#4A2C1D';
      ctx.fillRect(margin, y, innerW, rowH);
      sec.columns.forEach((c, idx) => {
        const align: CanvasTextAlign = c.align === 'right' ? 'right' : c.align === 'center' ? 'center' : 'left';
        const tx =
          align === 'right'
            ? margin + (idx + 1) * colW - 2 * pxPerMm
            : align === 'center'
              ? margin + (idx + 0.5) * colW
              : margin + idx * colW + 2 * pxPerMm;
        drawText(c.label, tx, y + rowH * 0.68, 7.6 * scale, '#FFFFFF', 'bold', align, colW - 3.5 * pxPerMm);
      });
      y += rowH;
    };

    drawHeader();

    sec.rows.forEach((r, rIdx) => {
      if (y + rowH > ch - margin - 18 * pxPerMm) {
        newPage();
        drawHeader();
      }
      ctx.fillStyle = rIdx % 2 === 1 ? '#FAF8F5' : '#FFFFFF';
      ctx.fillRect(margin, y, innerW, rowH);
      ctx.strokeStyle = '#E8E2D9';
      ctx.lineWidth = 0.15 * pxPerMm;
      ctx.strokeRect(margin, y, innerW, rowH);
      sec.columns.forEach((c, idx) => {
        const align: CanvasTextAlign = c.align === 'right' ? 'right' : c.align === 'center' ? 'center' : 'left';
        const tx =
          align === 'right'
            ? margin + (idx + 1) * colW - 2 * pxPerMm
            : align === 'center'
              ? margin + (idx + 0.5) * colW
              : margin + idx * colW + 2 * pxPerMm;
        drawText(String(r[c.key] ?? '—'), tx, y + rowH * 0.68, 7.5 * scale, '#1F1713', 'normal', align, colW - 3.5 * pxPerMm);
      });
      y += rowH;
    });

    if (sec.totalsRow) {
      ensureSpace(rowH + 4 * pxPerMm);
      ctx.fillStyle = '#F4EFE8';
      ctx.fillRect(margin, y, innerW, rowH);
      ctx.strokeStyle = '#D6CEC3';
      ctx.strokeRect(margin, y, innerW, rowH);
      sec.columns.forEach((c, idx) => {
        const align: CanvasTextAlign = c.align === 'right' ? 'right' : c.align === 'center' ? 'center' : 'left';
        const tx =
          align === 'right'
            ? margin + (idx + 1) * colW - 2 * pxPerMm
            : align === 'center'
              ? margin + (idx + 0.5) * colW
              : margin + idx * colW + 2 * pxPerMm;
        drawText(String(sec.totalsRow?.[c.key] ?? ''), tx, y + rowH * 0.68, 7.6 * scale, '#4A2C1D', 'bold', align, colW - 3.5 * pxPerMm);
      });
      y += rowH;
    }

    y += 5 * pxPerMm;
  }

  if (opts.includeSignatures) {
    const sigH = 23 * pxPerMm;
    ensureSpace(sigH + 6 * pxPerMm);
    const roles = ['Prepared By / ያዘጋጀው', 'Checked By / ያረጋገጠው', 'Approved By / ያጸደቀው'];
    const gap = 4 * pxPerMm;
    const boxW = (innerW - gap * 2) / 3;
    roles.forEach((role, idx) => {
      const bx = margin + idx * (boxW + gap);
      ctx.fillStyle = '#FAF8F5';
      ctx.fillRect(bx, y, boxW, sigH);
      ctx.strokeStyle = '#D6CEC3';
      ctx.strokeRect(bx, y, boxW, sigH);
      drawText(role, bx + 2.5 * pxPerMm, y + 5 * pxPerMm, 7.5 * scale, '#1F1713', 'bold', 'left', boxW - 5 * pxPerMm);
      drawText('Name / ስም: __________________', bx + 2.5 * pxPerMm, y + 11 * pxPerMm, 6.8 * scale, '#6B5E53', 'normal', 'left', boxW - 5 * pxPerMm);
      drawText('Sign / ፊርማ: _________________', bx + 2.5 * pxPerMm, y + 16 * pxPerMm, 6.8 * scale, '#6B5E53', 'normal', 'left', boxW - 5 * pxPerMm);
      drawText('Date / ቀን: ___________________', bx + 2.5 * pxPerMm, y + 20.5 * pxPerMm, 6.8 * scale, '#6B5E53', 'normal', 'left', boxW - 5 * pxPerMm);
    });
  }

  pages.push(canvas);
  pages.forEach((c, idx) => {
    const cctx = c.getContext('2d')!;
    cctx.font = `normal ${7 * scale}px ${fontStack}`;
    cctx.fillStyle = '#6B5E53';
    cctx.textAlign = 'left';
    cctx.fillText(`${shop.companyName} · ${report.title}`, margin, ch - 5 * pxPerMm);
    cctx.textAlign = 'right';
    cctx.fillText(`Page ${idx + 1} / ${pages.length}`, cw - margin, ch - 5 * pxPerMm);
    if (idx > 0) doc.addPage();
    doc.addImage(c.toDataURL('image/png'), 'PNG', 0, 0, pageWmm, pageHmm);
  });

  const safeSlug = report.reportKey.replace(/[^a-z0-9_-]/gi, '-').toLowerCase();
  const filename = `${safeSlug}-${new Date().toISOString().slice(0, 10)}.pdf`;
  const dataUri = doc.output('datauristring');
  const base64 = dataUri.split(',')[1] || '';
  return { doc, base64, filename };
}

export function generateReportPdf(
  report: PrintableReportConfig,
  shop: ShopHeaderInfo,
  opts: ReportPdfOptions
): { doc: jsPDF; base64: string; filename: string } {
  // Use full Unicode Canvas PDF builder whenever Amharic / Ethiopic text is present
  if (typeof document !== 'undefined' && reportContainsEthiopic(report, shop)) {
    return generateEthiopicCanvasPdf(report, shop, opts);
  }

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

    // Brand monogram emblem
    doc.setFillColor(74, 44, 29);
    doc.setDrawColor(180, 123, 43);
    doc.setLineWidth(0.5);
    doc.roundedRect(margin, 8, 11, 11, 1.2, 1.2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(229, 185, 102);
    doc.text('F', margin + 5.5, 15.5, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(31, 23, 19);
    doc.text(toPdfSafeText(shop.companyName).toUpperCase(), margin + 14.5, 13);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(107, 94, 83);
    doc.text(toPdfSafeText(shop.address), margin + 14.5, 18.5, { maxWidth: pageWidth * 0.5 });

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
        doc.text(`Page ${data.pageNumber}`, pageWidth - margin, pageHeight - 6, { align: 'right' });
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
  if (!opts.skipArchive) {
    void archiveGeneratedDocument({
      docType: report.docType || 'Report',
      module: report.module || 'Reports',
      title: report.title,
      refNo: report.refNo || report.reportKey,
      department: report.department || 'All Departments',
      status: 'PDF Downloaded',
      payload: report,
    });
  }
}
