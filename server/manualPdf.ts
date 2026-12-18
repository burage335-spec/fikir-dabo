import fs from 'node:fs';
import path from 'node:path';
import { jsPDF } from 'jspdf';
import { MANUAL_MODULES, MANUAL_QUICK_START, type ManualModuleEntry } from './manualData.ts';

type FontStyle = 'normal' | 'bold';
type RGB = [number, number, number];

interface ScriptRun {
  text: string;
  isEthiopic: boolean;
}

const ETHIOPIC_SPLIT_RE = /([\u1200-\u137F\u1380-\u139F\u2D80-\u2DDF\uAB00-\uAB2F]+)/;
const ETHIOPIC_CHAR_RE = /[\u1200-\u137F\u1380-\u139F\u2D80-\u2DDF\uAB00-\uAB2F]/;

const FONT_CANDIDATES = {
  latinRegular: [
    '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  ],
  latinBold: [
    '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  ],
  ethiopicRegular: [
    '/usr/share/fonts/truetype/noto/NotoSansEthiopic-Regular.ttf',
  ],
  ethiopicBold: [
    '/usr/share/fonts/truetype/noto/NotoSansEthiopic-Bold.ttf',
    '/usr/share/fonts/truetype/noto/NotoSansEthiopic-Regular.ttf',
  ],
};

function resolveFontBase64(candidates: string[], label: string): string {
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return fs.readFileSync(candidate).toString('base64');
    }
  }
  throw new Error(`Missing required TrueType font for ${label}`);
}

let cachedFonts: {
  latinRegular: string;
  latinBold: string;
  ethiopicRegular: string;
  ethiopicBold: string;
} | null = null;

function getFontsBase64() {
  if (!cachedFonts) {
    cachedFonts = {
      latinRegular: resolveFontBase64(FONT_CANDIDATES.latinRegular, 'NotoSans-Regular'),
      latinBold: resolveFontBase64(FONT_CANDIDATES.latinBold, 'NotoSans-Bold'),
      ethiopicRegular: resolveFontBase64(FONT_CANDIDATES.ethiopicRegular, 'NotoSansEthiopic-Regular'),
      ethiopicBold: resolveFontBase64(FONT_CANDIDATES.ethiopicBold, 'NotoSansEthiopic-Bold'),
    };
  }
  return cachedFonts;
}

function registerFonts(doc: jsPDF) {
  const f = getFontsBase64();
  doc.addFileToVFS('NotoSans-Regular.ttf', f.latinRegular);
  doc.addFont('NotoSans-Regular.ttf', 'NotoSans', 'normal');
  doc.addFileToVFS('NotoSans-Bold.ttf', f.latinBold);
  doc.addFont('NotoSans-Bold.ttf', 'NotoSans', 'bold');

  doc.addFileToVFS('NotoSansEthiopic-Regular.ttf', f.ethiopicRegular);
  doc.addFont('NotoSansEthiopic-Regular.ttf', 'NotoSansEthiopic', 'normal');
  doc.addFileToVFS('NotoSansEthiopic-Bold.ttf', f.ethiopicBold);
  doc.addFont('NotoSansEthiopic-Bold.ttf', 'NotoSansEthiopic', 'bold');
}

function sanitizePdfText(raw: string): string {
  return String(raw || '')
    .replace(/→/g, '->')
    .replace(/—/g, '-')
    .replace(/–/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'");
}

function splitRuns(segment: string): ScriptRun[] {
  if (!segment) return [];
  const parts = segment.split(ETHIOPIC_SPLIT_RE).filter(Boolean);
  const runs: ScriptRun[] = [];
  for (const part of parts) {
    const isEthiopic = ETHIOPIC_CHAR_RE.test(part);
    const prev = runs[runs.length - 1];
    if (prev && prev.isEthiopic === isEthiopic) {
      prev.text += part;
    } else {
      runs.push({ text: part, isEthiopic });
    }
  }
  return runs;
}

function measureRunsWidth(doc: jsPDF, runs: ScriptRun[], fontSize: number, style: FontStyle): number {
  let width = 0;
  doc.setFontSize(fontSize);
  for (const run of runs) {
    doc.setFont(run.isEthiopic ? 'NotoSansEthiopic' : 'NotoSans', style);
    width += doc.getTextWidth(run.text);
  }
  return width;
}

function wrapMixedText(
  doc: jsPDF,
  rawText: string,
  maxWidth: number,
  fontSize: number,
  style: FontStyle = 'normal'
): ScriptRun[][] {
  const clean = sanitizePdfText(rawText).trim();
  if (!clean) return [];

  const tokens = clean.split(/(\s+)/);
  const lines: ScriptRun[][] = [];
  let currentLine: ScriptRun[] = [];
  let currentWidth = 0;

  const pushCurrentLine = () => {
    while (currentLine.length > 0 && /^\s+$/.test(currentLine[currentLine.length - 1].text)) {
      currentLine.pop();
    }
    if (currentLine.length > 0) {
      lines.push(currentLine);
      currentLine = [];
      currentWidth = 0;
    }
  };

  const appendRuns = (runs: ScriptRun[], runsWidth: number) => {
    for (const run of runs) {
      const prev = currentLine[currentLine.length - 1];
      if (prev && prev.isEthiopic === run.isEthiopic) {
        prev.text += run.text;
      } else {
        currentLine.push({ ...run });
      }
    }
    currentWidth += runsWidth;
  };

  for (const token of tokens) {
    if (!token) continue;
    const isSpace = /^\s+$/.test(token);
    if (isSpace && currentLine.length === 0) {
      continue;
    }

    const runs = splitRuns(token);
    const tokenWidth = measureRunsWidth(doc, runs, fontSize, style);

    if (isSpace) {
      if (currentWidth + tokenWidth <= maxWidth) {
        appendRuns(runs, tokenWidth);
      } else {
        pushCurrentLine();
      }
      continue;
    }

    if (currentWidth + tokenWidth <= maxWidth) {
      appendRuns(runs, tokenWidth);
    } else if (tokenWidth <= maxWidth) {
      pushCurrentLine();
      appendRuns(runs, tokenWidth);
    } else {
      // Break an unusually long unbroken token cleanly
      if (currentLine.length > 0) pushCurrentLine();
      for (const ch of Array.from(token)) {
        const chRuns = splitRuns(ch);
        const chW = measureRunsWidth(doc, chRuns, fontSize, style);
        if (currentWidth + chW > maxWidth && currentLine.length > 0) {
          pushCurrentLine();
        }
        appendRuns(chRuns, chW);
      }
    }
  }

  pushCurrentLine();
  return lines;
}

function drawMixedLines(
  doc: jsPDF,
  lines: ScriptRun[][],
  x: number,
  firstBaselineY: number,
  lineHeight: number,
  fontSize: number,
  style: FontStyle,
  color: RGB
): number {
  doc.setFontSize(fontSize);
  doc.setTextColor(color[0], color[1], color[2]);

  for (let i = 0; i < lines.length; i++) {
    const y = firstBaselineY + i * lineHeight;
    let cursorX = x;
    for (const run of lines[i]) {
      doc.setFont(run.isEthiopic ? 'NotoSansEthiopic' : 'NotoSans', style);
      doc.text(run.text, cursorX, y);
      cursorX += doc.getTextWidth(run.text);
    }
  }
  return firstBaselineY + lines.length * lineHeight;
}

function drawMixedSingleLineRight(
  doc: jsPDF,
  rawText: string,
  rightX: number,
  baselineY: number,
  fontSize: number,
  style: FontStyle,
  color: RGB
) {
  const runs = splitRuns(sanitizePdfText(rawText));
  const width = measureRunsWidth(doc, runs, fontSize, style);
  drawMixedLines(doc, [runs], rightX - width, baselineY, 4, fontSize, style, color);
}

// Color Palette matching FIKIR Bakery & Pastry ERP
const COLORS = {
  espresso: [28, 20, 16] as RGB,
  cocoa: [74, 44, 29] as RGB,
  gold: [180, 123, 43] as RGB,
  goldBright: [217, 164, 65] as RGB,
  cream: [250, 248, 245] as RGB,
  tint: [245, 239, 230] as RGB,
  tipBg: [255, 251, 235] as RGB,
  tipBorder: [245, 196, 100] as RGB,
  border: [228, 220, 208] as RGB,
  text: [31, 23, 19] as RGB,
  muted: [107, 94, 83] as RGB,
  white: [255, 255, 255] as RGB,
};

const PAGE_W = 210;
const PAGE_H = 297;
const MARGIN_X = 12;
const CONTENT_W = PAGE_W - MARGIN_X * 2; // 186mm
const COL_GAP = 8;
const COL_W = (CONTENT_W - COL_GAP) / 2; // 89mm
const LEFT_X = MARGIN_X;
const RIGHT_X = MARGIN_X + COL_W + COL_GAP;
const TOP_SAFE_Y = 16;
const BOTTOM_SAFE_Y = 281;

interface MeasuredBlock {
  headerLinesEn: ScriptRun[][];
  headerLinesAm: ScriptRun[][];
  rolesLines: ScriptRun[][];
  purposeEn: ScriptRun[][];
  purposeAm: ScriptRun[][];
  stepsEn: ScriptRun[][][];
  stepsAm: ScriptRun[][][];
  tipEn: ScriptRun[][];
  tipAm: ScriptRun[][];
  headerHeight: number;
  bodyHeight: number;
  totalHeight: number;
}

function measureModuleCard(doc: jsPDF, mod: ManualModuleEntry): MeasuredBlock {
  const innerColW = COL_W - 6; // 83mm inside card padding
  const headerLinesEn = wrapMixedText(doc, `${String(mod.number).padStart(2, '0')}. ${mod.titleEn}`, 86, 10.5, 'bold');
  const headerLinesAm = wrapMixedText(doc, mod.titleAm, 86, 10.5, 'bold');
  const rolesLines = wrapMixedText(
    doc,
    `Roles / ሚናዎች: ${mod.rolesEn} (${mod.rolesAm})`,
    CONTENT_W - 8,
    7.6,
    'normal'
  );

  const headerTitleH = Math.max(headerLinesEn.length, headerLinesAm.length) * 4.6;
  const rolesH = rolesLines.length * 3.4;
  const headerHeight = 4 + headerTitleH + 1.5 + rolesH + 3.2;

  const purposeEn = wrapMixedText(doc, mod.purposeEn, innerColW, 8.2, 'normal');
  const purposeAm = wrapMixedText(doc, mod.purposeAm, innerColW, 8.2, 'normal');

  const stepsEn = mod.stepsEn.map((s, idx) => wrapMixedText(doc, `${idx + 1}. ${s}`, innerColW, 8.1, 'normal'));
  const stepsAm = mod.stepsAm.map((s, idx) => wrapMixedText(doc, `${idx + 1}. ${s}`, innerColW, 8.1, 'normal'));

  const tipEn = wrapMixedText(doc, `Tip: ${mod.tipEn}`, innerColW - 4, 7.6, 'normal');
  const tipAm = wrapMixedText(doc, `ማስታወሻ፡ ${mod.tipAm}`, innerColW - 4, 7.6, 'normal');

  const calcColH = (purpose: ScriptRun[][], steps: ScriptRun[][][], tip: ScriptRun[][]) => {
    let h = 4.5 + 3.6; // top offset + PURPOSE label
    h += purpose.length * 3.7 + 1.6;
    h += 3.7; // STEPS label
    for (const st of steps) {
      h += st.length * 3.65 + 1.1;
    }
    h += 1.2; // gap before tip box
    h += tip.length * 3.4 + 3.8; // tip box height
    h += 3.2; // bottom breathing room
    return h;
  };

  const leftH = calcColH(purposeEn, stepsEn, tipEn);
  const rightH = calcColH(purposeAm, stepsAm, tipAm);
  const bodyHeight = Math.max(leftH, rightH);

  return {
    headerLinesEn,
    headerLinesAm,
    rolesLines,
    purposeEn,
    purposeAm,
    stepsEn,
    stepsAm,
    tipEn,
    tipAm,
    headerHeight,
    bodyHeight,
    totalHeight: headerHeight + bodyHeight,
  };
}

function renderModuleCard(doc: jsPDF, mod: ManualModuleEntry, m: MeasuredBlock, startY: number): number {
  const cardX = MARGIN_X;
  const cardW = CONTENT_W;
  const padX = 3.5;
  const colTextW = COL_W - 6;

  // Outer card background & border
  doc.setFillColor(...COLORS.white);
  doc.setDrawColor(...COLORS.border);
  doc.setLineWidth(0.3);
  doc.roundedRect(cardX, startY, cardW, m.totalHeight, 2, 2, 'FD');

  // Header tint bar
  doc.setFillColor(...COLORS.tint);
  doc.roundedRect(cardX + 0.15, startY + 0.15, cardW - 0.3, m.headerHeight, 1.8, 1.8, 'F');
  // Left espresso accent stripe on header
  doc.setFillColor(...COLORS.cocoa);
  doc.rect(cardX + 0.15, startY + 0.15, 2.4, m.headerHeight, 'F');

  // Header bottom hairline
  doc.setDrawColor(...COLORS.border);
  doc.line(cardX, startY + m.headerHeight, cardX + cardW, startY + m.headerHeight);

  // Header Title Left (EN) & Right (AM)
  drawMixedLines(doc, m.headerLinesEn, cardX + 4.5, startY + 5.2, 4.6, 10.5, 'bold', COLORS.cocoa);
  const amFirstWidth = m.headerLinesAm[0] ? measureRunsWidth(doc, m.headerLinesAm[0], 10.5, 'bold') : 0;
  if (m.headerLinesAm.length === 1) {
    drawMixedLines(doc, m.headerLinesAm, cardX + cardW - 3.5 - amFirstWidth, startY + 5.2, 4.6, 10.5, 'bold', COLORS.espresso);
  } else {
    drawMixedLines(doc, m.headerLinesAm, RIGHT_X + 2, startY + 5.2, 4.6, 10.5, 'bold', COLORS.espresso);
  }

  const titleBottomY = startY + 4 + Math.max(m.headerLinesEn.length, m.headerLinesAm.length) * 4.6 + 1.4;
  drawMixedLines(doc, m.rolesLines, cardX + 4.5, titleBottomY, 3.4, 7.6, 'normal', COLORS.muted);

  // Center column divider
  const bodyTopY = startY + m.headerHeight;
  const dividerX = PAGE_W / 2;
  doc.setDrawColor(236, 229, 219);
  doc.line(dividerX, bodyTopY + 2, dividerX, startY + m.totalHeight - 2.5);

  const renderColumn = (
    x: number,
    purposeLabel: string,
    purpose: ScriptRun[][],
    stepsLabel: string,
    steps: ScriptRun[][][],
    tip: ScriptRun[][]
  ) => {
    let cy = bodyTopY + 4.5;
    // Purpose label
    drawMixedLines(doc, wrapMixedText(doc, purposeLabel, colTextW, 7.8, 'bold'), x, cy, 3.6, 7.8, 'bold', COLORS.gold);
    cy += 3.6;
    cy = drawMixedLines(doc, purpose, x, cy, 3.7, 8.2, 'normal', COLORS.text) + 1.6;

    // Steps label
    drawMixedLines(doc, wrapMixedText(doc, stepsLabel, colTextW, 7.8, 'bold'), x, cy, 3.6, 7.8, 'bold', COLORS.gold);
    cy += 3.7;
    for (const st of steps) {
      cy = drawMixedLines(doc, st, x, cy, 3.65, 8.1, 'normal', COLORS.text) + 1.1;
    }

    // Tip highlight box
    const tipH = tip.length * 3.4 + 3.2;
    const tipTop = Math.min(cy + 0.6, startY + m.totalHeight - tipH - 2.5);
    doc.setFillColor(...COLORS.tipBg);
    doc.setDrawColor(...COLORS.tipBorder);
    doc.setLineWidth(0.25);
    doc.roundedRect(x, tipTop, colTextW, tipH, 1.2, 1.2, 'FD');
    drawMixedLines(doc, tip, x + 2, tipTop + 3.5, 3.4, 7.6, 'normal', COLORS.cocoa);
  };

  renderColumn(LEFT_X + padX, 'PURPOSE', m.purposeEn, 'STEP-BY-STEP USAGE', m.stepsEn, m.tipEn);
  renderColumn(RIGHT_X + 2.5, 'ዓላማ', m.purposeAm, 'የአጠቃቀም ደረጃዎች', m.stepsAm, m.tipAm);

  return startY + m.totalHeight;
}

function buildDocument(tocPageMap: Record<string, number>): { doc: jsPDF; modulePages: Record<string, number> } {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  registerFonts(doc);

  const modulePages: Record<string, number> = {};

  const addRunningHeader = (sectionTitleEn: string, sectionTitleAm: string) => {
    doc.setFillColor(...COLORS.cream);
    doc.rect(0, 0, PAGE_W, 11.5, 'F');
    doc.setDrawColor(...COLORS.border);
    doc.line(MARGIN_X, 11.5, PAGE_W - MARGIN_X, 11.5);
    drawMixedLines(doc, [splitRuns(sectionTitleEn)], MARGIN_X, 7.6, 4, 8, 'bold', COLORS.cocoa);
    drawMixedSingleLineRight(doc, sectionTitleAm, PAGE_W - MARGIN_X, 7.6, 8, 'bold', COLORS.gold);
  };

  // ==================== PAGE 1: COVER + QUICK START ====================
  doc.setFillColor(...COLORS.espresso);
  doc.rect(0, 0, PAGE_W, 42, 'F');
  doc.setFillColor(...COLORS.gold);
  doc.rect(0, 42, PAGE_W, 1.6, 'F');

  drawMixedLines(
    doc,
    [splitRuns('FIKIR BAKERY & PASTRY ERP')],
    MARGIN_X,
    14.5,
    6,
    18.5,
    'bold',
    COLORS.goldBright
  );
  drawMixedLines(
    doc,
    [splitRuns('የፍቅር ዳቦ እና ፔስትሪ ኢአርፒ - የተሟላ የአጠቃቀም መመሪያ')],
    MARGIN_X,
    23,
    5,
    12.5,
    'bold',
    COLORS.white
  );
  drawMixedLines(
    doc,
    [splitRuns('Step-by-Step User Manual for All 38 Integrated Modules  |  English & አማርኛ Bilingual Edition')],
    MARGIN_X,
    31.5,
    4.5,
    9.2,
    'normal',
    [224, 214, 200]
  );
  drawMixedLines(
    doc,
    [splitRuns('Branches: FBP Gonder Sefer · FBP Gilo Adebabay · Gambella   |   Currency: ETB (15% VAT)   |   System Username & Password Access')],
    MARGIN_X,
    37.5,
    4,
    7.8,
    'normal',
    [186, 174, 160]
  );

  // Quick Start Header Banner
  let y = 50;
  doc.setFillColor(...COLORS.tint);
  doc.setDrawColor(...COLORS.border);
  doc.roundedRect(MARGIN_X, y, CONTENT_W, 12, 1.8, 1.8, 'FD');
  drawMixedLines(doc, [splitRuns(MANUAL_QUICK_START.enTitle)], MARGIN_X + 4, y + 5.2, 4, 9.5, 'bold', COLORS.cocoa);
  drawMixedLines(doc, [splitRuns(MANUAL_QUICK_START.amTitle)], MARGIN_X + 4, y + 10, 4, 9.2, 'bold', COLORS.gold);
  y += 15.5;

  // Render the 3 Quick Start Sections Side-by-Side
  for (const sec of MANUAL_QUICK_START.sections) {
    const innerW = COL_W - 6;
    const hEn = wrapMixedText(doc, sec.headingEn, innerW, 9.2, 'bold');
    const hAm = wrapMixedText(doc, sec.headingAm, innerW, 9.2, 'bold');
    const sEn = sec.stepsEn.map((s, idx) => wrapMixedText(doc, `${idx + 1}. ${s}`, innerW, 8.2, 'normal'));
    const sAm = sec.stepsAm.map((s, idx) => wrapMixedText(doc, `${idx + 1}. ${s}`, innerW, 8.2, 'normal'));

    const calcSecH = (hLines: ScriptRun[][], sLines: ScriptRun[][][]) => {
      let hh = hLines.length * 4.2 + 3;
      for (const st of sLines) hh += st.length * 3.85 + 1.4;
      return hh + 4;
    };
    const boxH = Math.max(calcSecH(hEn, sEn), calcSecH(hAm, sAm));

    doc.setFillColor(...COLORS.white);
    doc.setDrawColor(...COLORS.border);
    doc.roundedRect(MARGIN_X, y, CONTENT_W, boxH, 1.8, 1.8, 'FD');
    doc.setDrawColor(236, 229, 219);
    doc.line(PAGE_W / 2, y + 3, PAGE_W / 2, y + boxH - 3);

    let ly = y + 5.5;
    ly = drawMixedLines(doc, hEn, LEFT_X + 3.5, ly, 4.2, 9.2, 'bold', COLORS.cocoa) + 1.2;
    for (const st of sEn) {
      ly = drawMixedLines(doc, st, LEFT_X + 3.5, ly, 3.85, 8.2, 'normal', COLORS.text) + 1.2;
    }

    let ry = y + 5.5;
    ry = drawMixedLines(doc, hAm, RIGHT_X + 2.5, ry, 4.2, 9.2, 'bold', COLORS.cocoa) + 1.2;
    for (const st of sAm) {
      ry = drawMixedLines(doc, st, RIGHT_X + 2.5, ry, 3.85, 8.2, 'normal', COLORS.text) + 1.2;
    }

    y += boxH + 4;
  }

  // Bottom Page 1 Reference Box (Access & Security Summary)
  const noteH = 26;
  if (y + noteH <= BOTTOM_SAFE_Y) {
    doc.setFillColor(...COLORS.tipBg);
    doc.setDrawColor(...COLORS.tipBorder);
    doc.roundedRect(MARGIN_X, y, CONTENT_W, noteH, 1.8, 1.8, 'FD');
    drawMixedLines(
      doc,
      wrapMixedText(
        doc,
        'Important Security & Staff Login Policy: Staff sign in only with their system-generated Username and Password (no self-registration or email login). When any employee changes their password using their last password, the Owner, General Manager, and Developer automatically receive an instant notification and audit entry.',
        COL_W - 6,
        7.8,
        'normal'
      ),
      LEFT_X + 3.5,
      y + 5.2,
      3.7,
      7.8,
      'normal',
      COLORS.cocoa
    );
    drawMixedLines(
      doc,
      wrapMixedText(
        doc,
        'አስፈላጊ የደህንነት መመሪያ፡ ሰራተኞች በስርዓቱ የተሰጣቸውን የተጠቃሚ ስም እና የይለፍ ቃል ብቻ በመጠቀም ይገባሉ (በኢሜይል መግባት ተዘግቷል)። ማንኛውም ሰራተኛ የመጨረሻውን የይለፍ ቃል በመጠቀም አዲስ ሲቀይር ለባለቤቱ፣ ለዋና ስራ አስኪያጁ እና ለገንቢው ወዲያውኑ ማሳወቂያ ይላካል።',
        COL_W - 6,
        7.8,
        'normal'
      ),
      RIGHT_X + 2.5,
      y + 5.2,
      3.7,
      7.8,
      'normal',
      COLORS.cocoa
    );
  }

  // ==================== PAGES 2–3: DIRECTORY OF ALL 38 MODULES ====================
  doc.addPage();
  addRunningHeader('Module Directory (38 Integrated Modules)', 'የ38ቱ ሞጁሎች ማውጫ');
  let dirY = 17;

  drawMixedLines(
    doc,
    [splitRuns('Complete Directory of Integrated Modules  |  የሁሉም 38 ሞጁሎች ዝርዝር ማውጫ')],
    MARGIN_X,
    dirY,
    5,
    11.5,
    'bold',
    COLORS.cocoa
  );
  dirY += 6;

  const drawDirTableHeader = (ty: number) => {
    doc.setFillColor(...COLORS.espresso);
    doc.rect(MARGIN_X, ty, CONTENT_W, 7, 'F');
    drawMixedLines(doc, [splitRuns('#')], MARGIN_X + 2.5, ty + 4.8, 4, 8, 'bold', COLORS.goldBright);
    drawMixedLines(doc, [splitRuns('Module (English)')], MARGIN_X + 12, ty + 4.8, 4, 8, 'bold', COLORS.white);
    drawMixedLines(doc, [splitRuns('ሞጁል (አማርኛ)')], MARGIN_X + 82, ty + 4.8, 4, 8, 'bold', COLORS.white);
    drawMixedLines(doc, [splitRuns('Authorized Roles')], MARGIN_X + 132, ty + 4.8, 4, 8, 'bold', COLORS.white);
    drawMixedSingleLineRight(doc, 'Page', PAGE_W - MARGIN_X - 2.5, ty + 4.8, 8, 'bold', COLORS.goldBright);
    return ty + 7;
  };

  dirY = drawDirTableHeader(dirY);
  let lastGroup = '';

  for (const mod of MANUAL_MODULES) {
    const needGroupHeader = mod.groupEn !== lastGroup;
    const neededH = (needGroupHeader ? 6.2 : 0) + 5.7;
    if (dirY + neededH > BOTTOM_SAFE_Y) {
      doc.addPage();
      addRunningHeader('Module Directory (Continued)', 'የሞጁሎች ማውጫ (የቀጠለ)');
      dirY = drawDirTableHeader(17);
    }

    if (needGroupHeader) {
      lastGroup = mod.groupEn;
      doc.setFillColor(...COLORS.tint);
      doc.rect(MARGIN_X, dirY, CONTENT_W, 6.2, 'F');
      doc.setDrawColor(...COLORS.border);
      doc.line(MARGIN_X, dirY + 6.2, MARGIN_X + CONTENT_W, dirY + 6.2);
      drawMixedLines(doc, [splitRuns(`${mod.groupEn}  |  ${mod.groupAm}`)], MARGIN_X + 2.5, dirY + 4.3, 4, 8, 'bold', COLORS.cocoa);
      dirY += 6.2;
    }

    if (mod.number % 2 === 0) {
      doc.setFillColor(251, 249, 246);
      doc.rect(MARGIN_X, dirY, CONTENT_W, 5.7, 'F');
    }
    doc.setDrawColor(238, 232, 224);
    doc.line(MARGIN_X, dirY + 5.7, MARGIN_X + CONTENT_W, dirY + 5.7);

    const roleShort = mod.rolesEn.length > 34 ? `${mod.rolesEn.slice(0, 32)}...` : mod.rolesEn;
    const pgLabel = tocPageMap[mod.id] ? String(tocPageMap[mod.id]) : '-';

    drawMixedLines(doc, [splitRuns(String(mod.number).padStart(2, '0'))], MARGIN_X + 2.5, dirY + 4, 3.6, 7.8, 'bold', COLORS.gold);
    drawMixedLines(doc, [splitRuns(mod.titleEn)], MARGIN_X + 12, dirY + 4, 3.6, 7.9, 'bold', COLORS.text);
    drawMixedLines(doc, [splitRuns(mod.titleAm)], MARGIN_X + 82, dirY + 4, 3.6, 7.9, 'normal', COLORS.text);
    drawMixedLines(doc, [splitRuns(roleShort)], MARGIN_X + 132, dirY + 4, 3.6, 7.1, 'normal', COLORS.muted);
    drawMixedSingleLineRight(doc, pgLabel, PAGE_W - MARGIN_X - 2.5, dirY + 4, 7.9, 'bold', COLORS.cocoa);
    dirY += 5.7;
  }

  // ==================== PAGES 4+: ALL 38 MODULE GUIDES ====================
  let currentGroup = '';
  let yCursor = BOTTOM_SAFE_Y + 1; // Force clean new page for Module #1

  for (let i = 0; i < MANUAL_MODULES.length; i++) {
    const mod = MANUAL_MODULES[i];
    const measured = measureModuleCard(doc, mod);
    const isNewGroup = mod.groupEn !== currentGroup;
    const groupBannerH = isNewGroup ? 10 : 0;

    if (yCursor + groupBannerH + measured.totalHeight > BOTTOM_SAFE_Y) {
      doc.addPage();
      addRunningHeader(`FIKIR ERP Manual - ${mod.groupEn}`, mod.groupAm);
      yCursor = TOP_SAFE_Y;
    }

    if (isNewGroup) {
      currentGroup = mod.groupEn;
      doc.setFillColor(...COLORS.cocoa);
      doc.roundedRect(MARGIN_X, yCursor, CONTENT_W, 7.8, 1.5, 1.5, 'F');
      drawMixedLines(doc, [splitRuns(mod.groupEn)], MARGIN_X + 3.5, yCursor + 5.3, 4, 9.5, 'bold', COLORS.goldBright);
      drawMixedSingleLineRight(doc, mod.groupAm, PAGE_W - MARGIN_X - 3.5, yCursor + 5.3, 9.5, 'bold', COLORS.white);
      yCursor += 10;
    }

    modulePages[mod.id] = doc.getNumberOfPages();
    yCursor = renderModuleCard(doc, mod, measured, yCursor) + 4.5;
  }

  // ==================== PAGE FOOTERS ON EVERY PAGE ====================
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...COLORS.border);
    doc.setLineWidth(0.25);
    doc.line(MARGIN_X, 285.5, PAGE_W - MARGIN_X, 285.5);

    drawMixedLines(
      doc,
      [splitRuns('FIKIR Bakery & Pastry ERP  |  Bilingual User Manual (English & አማርኛ)')],
      MARGIN_X,
      290.5,
      4,
      7.6,
      'normal',
      COLORS.muted
    );
    drawMixedSingleLineRight(
      doc,
      `Page ${p} of ${totalPages}`,
      PAGE_W - MARGIN_X,
      290.5,
      7.8,
      'bold',
      COLORS.cocoa
    );
  }

  return { doc, modulePages };
}

let cachedPdfBuffer: Buffer | null = null;

export function buildBilingualManualPdfBuffer(forceRebuild = false): Buffer {
  if (cachedPdfBuffer && !forceRebuild) {
    return cachedPdfBuffer;
  }
  // Pass 1: discover exact page numbers for every module
  const pass1 = buildDocument({});
  // Pass 2: render final PDF with exact Directory page numbers
  const pass2 = buildDocument(pass1.modulePages);
  const arrayBuf = pass2.doc.output('arraybuffer');
  cachedPdfBuffer = Buffer.from(arrayBuf);
  return cachedPdfBuffer;
}

export function writeManualPdfToPublic(targetPath?: string): { filePath: string; bytes: number } {
  const outPath = targetPath || path.resolve(process.cwd(), 'public', 'FIKIR-ERP-User-Manual-EN-AM.pdf');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const buf = buildBilingualManualPdfBuffer(true);
  fs.writeFileSync(outPath, buf);
  return { filePath: outPath, bytes: buf.length };
}
