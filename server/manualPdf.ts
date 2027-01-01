import fs from 'node:fs';
import path from 'node:path';
import { jsPDF } from 'jspdf';
import { MANUAL_MODULES, MANUAL_QUICK_START, type ManualModuleEntry } from './manualData.ts';
import { GLOBAL_UI_CONTROLS, MODULE_CONTROLS, type ModuleControlEntry } from './manualControls.ts';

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
  altRow: [251, 248, 243] as RGB,
  tipBg: [255, 251, 235] as RGB,
  tipBorder: [245, 196, 100] as RGB,
  border: [228, 220, 208] as RGB,
  text: [31, 23, 19] as RGB,
  muted: [107, 94, 83] as RGB,
  white: [255, 255, 255] as RGB,
  badgeBg: [241, 233, 221] as RGB,
};

const PAGE_W = 210;
const MARGIN_X = 12;
const CONTENT_W = PAGE_W - MARGIN_X * 2; // 186mm
const COL_GAP = 6;
const COL_W = (CONTENT_W - COL_GAP) / 2; // 90mm
const LEFT_X = MARGIN_X;
const RIGHT_X = MARGIN_X + COL_W + COL_GAP;
const TOP_SAFE_Y = 15;
const BOTTOM_SAFE_Y = 282;

// Exact 16:9 screenshot box for crisp 1280x720 captures
const SHOT_W = 166;
const SHOT_H = (SHOT_W * 9) / 16; // 93.375mm
const SHOT_X = MARGIN_X + (CONTENT_W - SHOT_W) / 2;

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'public', 'manual-screenshots');

function loadScreenshotBuffer(moduleId: string): Buffer | null {
  const filePath = path.join(SCREENSHOT_DIR, `${moduleId}.jpg`);
  if (!fs.existsSync(filePath)) return null;
  try {
    return fs.readFileSync(filePath);
  } catch {
    return null;
  }
}

function drawControlTable(
  doc: jsPDF,
  controls: ModuleControlEntry[],
  startY: number,
  options: {
    headingEn: string;
    headingAm: string;
    onNewPage: () => number;
    fontSize?: number;
    lineH?: number;
    rowPad?: number;
  }
): number {
  const fsSize = options.fontSize ?? 7.1;
  const lineH = options.lineH ?? 3.05;
  const rowPad = options.rowPad ?? 1.8;

  // Column widths summing to CONTENT_W = 186mm
  const colControlW = 46;
  const colTypeW = 16;
  const colEnW = 64;
  const colAmW = CONTENT_W - colControlW - colTypeW - colEnW; // 60mm

  const xControl = MARGIN_X;
  const xType = xControl + colControlW;
  const xEn = xType + colTypeW;
  const xAm = xEn + colEnW;

  const drawHeader = (ty: number, cont: boolean): number => {
    let curY = ty;
    // Section sub-bar
    doc.setFillColor(...COLORS.tint);
    doc.setDrawColor(...COLORS.border);
    doc.setLineWidth(0.25);
    doc.rect(MARGIN_X, curY, CONTENT_W, 5.8, 'FD');
    const titleEn = cont ? `${options.headingEn} (Continued)` : options.headingEn;
    const titleAm = cont ? `${options.headingAm} (የቀጠለ)` : options.headingAm;
    drawMixedLines(doc, [splitRuns(titleEn)], MARGIN_X + 2.5, curY + 4.0, 3.5, 7.6, 'bold', COLORS.cocoa);
    drawMixedSingleLineRight(doc, titleAm, MARGIN_X + CONTENT_W - 2.5, curY + 4.0, 7.6, 'bold', COLORS.gold);
    curY += 5.8;

    // Table header row
    doc.setFillColor(...COLORS.espresso);
    doc.rect(MARGIN_X, curY, CONTENT_W, 5.8, 'F');
    drawMixedLines(doc, [splitRuns('Control / Icon')], xControl + 2, curY + 4.0, 3.5, 6.9, 'bold', COLORS.goldBright);
    drawMixedLines(doc, [splitRuns('Type')], xType + 1.5, curY + 4.0, 3.5, 6.9, 'bold', COLORS.goldBright);
    drawMixedLines(doc, [splitRuns('What It Does (English)')], xEn + 2, curY + 4.0, 3.5, 6.9, 'bold', COLORS.white);
    drawMixedLines(doc, [splitRuns('ተግባር (አማርኛ)')], xAm + 2, curY + 4.0, 3.5, 6.9, 'bold', COLORS.white);
    return curY + 5.8;
  };

  let y = startY;
  // Ensure at least header + 1 typical row fit before starting table
  if (y + 22 > BOTTOM_SAFE_Y) {
    y = options.onNewPage();
  }
  y = drawHeader(y, false);

  for (let i = 0; i < controls.length; i++) {
    const entry = controls[i];
    const cLines = wrapMixedText(doc, entry.control, colControlW - 3.5, fsSize, 'bold');
    const eLines = wrapMixedText(doc, entry.actionEn, colEnW - 3.5, fsSize, 'normal');
    const aLines = wrapMixedText(doc, entry.actionAm, colAmW - 3.5, fsSize, 'normal');
    const maxLines = Math.max(1, cLines.length, eLines.length, aLines.length);
    const rowH = maxLines * lineH + rowPad * 2;

    if (y + rowH > BOTTOM_SAFE_Y) {
      y = options.onNewPage();
      y = drawHeader(y, true);
    }

    if (i % 2 === 1) {
      doc.setFillColor(...COLORS.altRow);
      doc.rect(MARGIN_X, y, CONTENT_W, rowH, 'F');
    } else {
      doc.setFillColor(...COLORS.white);
      doc.rect(MARGIN_X, y, CONTENT_W, rowH, 'F');
    }

    doc.setDrawColor(...COLORS.border);
    doc.setLineWidth(0.2);
    doc.rect(MARGIN_X, y, CONTENT_W, rowH, 'S');
    doc.line(xType, y, xType, y + rowH);
    doc.line(xEn, y, xEn, y + rowH);
    doc.line(xAm, y, xAm, y + rowH);

    const textBaseY = y + rowPad + fsSize * 0.34;
    drawMixedLines(doc, cLines, xControl + 1.8, textBaseY, lineH, fsSize, 'bold', COLORS.cocoa);

    // Subtle inline text label for Type (clean, zero pill clutter)
    const kindRuns = splitRuns(entry.kind);
    drawMixedLines(doc, [kindRuns], xType + 1.6, textBaseY, lineH, fsSize - 0.3, 'bold', COLORS.gold);

    drawMixedLines(doc, eLines, xEn + 1.8, textBaseY, lineH, fsSize, 'normal', COLORS.text);
    drawMixedLines(doc, aLines, xAm + 1.8, textBaseY, lineH, fsSize, 'normal', COLORS.text);

    y += rowH;
  }

  return y;
}

function buildDocument(
  tocPageMap: Record<string, number>,
  embedImages: boolean
): { doc: jsPDF; modulePages: Record<string, number> } {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  registerFonts(doc);

  const modulePages: Record<string, number> = {};
  const totalModuleCount = MANUAL_MODULES.length;

  const addRunningHeader = (sectionTitleEn: string, sectionTitleAm: string) => {
    doc.setFillColor(...COLORS.cream);
    doc.rect(0, 0, PAGE_W, 11.2, 'F');
    doc.setDrawColor(...COLORS.border);
    doc.setLineWidth(0.25);
    doc.line(MARGIN_X, 11.2, PAGE_W - MARGIN_X, 11.2);
    drawMixedLines(doc, [splitRuns(sectionTitleEn)], MARGIN_X, 7.4, 4, 7.8, 'bold', COLORS.cocoa);
    drawMixedSingleLineRight(doc, sectionTitleAm, PAGE_W - MARGIN_X, 7.4, 7.8, 'bold', COLORS.gold);
  };

  // ==================== PAGE 1: COVER + QUICK START ====================
  doc.setFillColor(...COLORS.espresso);
  doc.rect(0, 0, PAGE_W, 42, 'F');
  doc.setFillColor(...COLORS.gold);
  doc.rect(0, 42, PAGE_W, 1.6, 'F');

  drawMixedLines(doc, [splitRuns('FIKIR BAKERY & PASTRY ERP')], MARGIN_X, 14.5, 6, 18.5, 'bold', COLORS.goldBright);
  drawMixedLines(
    doc,
    [splitRuns('የፍቅር ዳቦ እና ፔስትሪ ኢአርፒ - የተሟላ ባለ ምስል የአጠቃቀም መመሪያ')],
    MARGIN_X,
    23,
    5,
    12,
    'bold',
    COLORS.white
  );
  drawMixedLines(
    doc,
    [splitRuns(`Illustrated Operating Manual for All ${totalModuleCount} Modules  |  Screenshots + Button & Icon Reference  |  EN & አማርኛ`)],
    MARGIN_X,
    31.5,
    4.5,
    8.7,
    'normal',
    [224, 214, 200]
  );
  drawMixedLines(
    doc,
    [splitRuns('Branches: FBP Gonder Sefer · FBP Gilo Adebabay · Gambella · Flour Mill   |   Currency: ETB (15% VAT)   |   Live System Edition')],
    MARGIN_X,
    37.5,
    4,
    7.6,
    'normal',
    [186, 174, 160]
  );

  let y = 50;
  doc.setFillColor(...COLORS.tint);
  doc.setDrawColor(...COLORS.border);
  doc.roundedRect(MARGIN_X, y, CONTENT_W, 12, 1.8, 1.8, 'FD');
  drawMixedLines(doc, [splitRuns(MANUAL_QUICK_START.enTitle)], MARGIN_X + 4, y + 5.2, 4, 9.5, 'bold', COLORS.cocoa);
  drawMixedLines(doc, [splitRuns(MANUAL_QUICK_START.amTitle)], MARGIN_X + 4, y + 10, 4, 9.2, 'bold', COLORS.gold);
  y += 15.5;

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

  // What's inside box
  const summaryH = 26;
  if (y + summaryH <= BOTTOM_SAFE_Y) {
    doc.setFillColor(...COLORS.tipBg);
    doc.setDrawColor(...COLORS.tipBorder);
    doc.roundedRect(MARGIN_X, y, CONTENT_W, summaryH, 1.8, 1.8, 'FD');
    drawMixedLines(
      doc,
      wrapMixedText(
        doc,
        `What This Manual Includes: Every single one of the ${totalModuleCount} modules has a dedicated illustrated page showing a live screenshot, step-by-step bilingual instructions (English & Amharic), and a complete table explaining what every button, icon, filter, tab, and toggle does in context. Passwords are masked in all screenshots for security.`,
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
        `በዚህ መመሪያ ውስጥ የተካተቱት፡ እያንዳንዱ ከ${totalModuleCount}ቱ ሞጁሎች የራሱ ባለ ምስል ገጽ አለው፤ ትክክለኛ የስክሪን ፎቶ (Screenshot)፣ የሁለት ቋንቋ የአጠቃቀም ደረጃዎች እና የእያንዳንዱን ቁልፍ፣ ምልክት፣ ትር እና ማጣሪያ ተግባር የሚያብራራ ሰንጠረዥ ያካትታል። ለደህንነት ሲባል የይለፍ ቃላት በፎቶዎች ውስጥ ተደብቀዋል።`,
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

  // ==================== PAGE 2: GLOBAL TOP-BAR & SIDEBAR ICONS ====================
  doc.addPage();
  addRunningHeader('Global Top-Bar & Sidebar Controls', 'የላይኛው አሞሌ እና የግራ ምናሌ ቁልፎች/ምልክቶች');
  let gY = 17;
  drawMixedLines(
    doc,
    [splitRuns('Global Workspace Controls & Icons  |  በሁሉም ገጾች የሚታዩ መቆጣጠሪያዎች')],
    MARGIN_X,
    gY,
    5,
    11,
    'bold',
    COLORS.cocoa
  );
  gY += 4.5;
  drawMixedLines(
    doc,
    wrapMixedText(
      doc,
      'These shared buttons, search tools, and icons stay available across every module in the top navigation bar and left sidebar. Use them anytime without losing your place.',
      CONTENT_W,
      8.0,
      'normal'
    ),
    MARGIN_X,
    gY,
    3.5,
    8.0,
    'normal',
    COLORS.muted
  );
  gY += 9;

  drawControlTable(doc, GLOBAL_UI_CONTROLS, gY, {
    headingEn: 'Top Bar, Sidebar & Notification Icons',
    headingAm: 'የአናት አሞሌ፣ የጎን ምናሌ እና ማሳወቂያ ምልክቶች',
    fontSize: 7.5,
    lineH: 3.4,
    rowPad: 2.3,
    onNewPage: () => {
      doc.addPage();
      addRunningHeader('Global Workspace Controls (Continued)', 'የስራ ገጽ መቆጣጠሪያዎች (የቀጠለ)');
      return TOP_SAFE_Y;
    },
  });

  // Quick legend card at bottom of Page 2 (fixed non-overlapping wrapped columns)
  const legendY = 232;
  const legends = [
    ['Button', 'Triggers an action such as Save, Print PDF, Export CSV, Dispatch, or Create.', 'እርምጃ ያከናውናል (ማስቀመጥ፣ PDF ማተም፣ CSV ማውረድ፣ መፍጠር)።'],
    ['Icon', 'Compact symbol (Pencil = Edit, Trash = Delete, Eye = Show/Hide, Copy, Bell).', 'አጭር ምልክት (እርሳስ = ማስተካከል፣ መጣያ = መሰረዝ፣ አይን = ማሳየት/መደበቅ)።'],
    ['Tab', 'Switches sub-views inside the same module without leaving the screen.', 'በአንድ ሞጁል ውስጥ ያሉ ንዑስ ገጾችን ይቀይራል።'],
    ['Filter', 'Dropdown or search box that narrows rows by branch, date, status, or category.', 'ዝርዝሮችን በቅርንጫፍ፣ በቀን፣ በሁኔታ ወይም በምድብ ያጣራል።'],
    ['Toggle / Link', 'Switches a setting on/off (EN/AM, Active) or opens a connected view/portal.', 'ቅንብር ያበራል/ያጠፋል ወይም ከተያያዘ ገጽ ጋር ያገናኛል።'],
  ];
  const legKindW = 24;
  const legEnW = 80;
  const legAmW = CONTENT_W - 8 - legKindW - legEnW - 6; // 68mm
  const legRows = legends.map(([k, en, am]) => {
    const eL = wrapMixedText(doc, en, legEnW, 6.8, 'normal');
    const aL = wrapMixedText(doc, am, legAmW, 6.8, 'normal');
    const h = Math.max(1, eL.length, aL.length) * 3.0 + 2.2;
    return { k, eL, aL, h };
  });
  const totalLegH = 11.5 + legRows.reduce((s, r) => s + r.h, 0) + 2.5;
  doc.setFillColor(...COLORS.cream);
  doc.setDrawColor(...COLORS.border);
  doc.setLineWidth(0.25);
  doc.roundedRect(MARGIN_X, legendY, CONTENT_W, totalLegH, 1.8, 1.8, 'FD');
  drawMixedLines(doc, [splitRuns('Control Type Legend  |  የመቆጣጠሪያ አይነቶች መግለጫ')], MARGIN_X + 4, legendY + 5.8, 4, 8.4, 'bold', COLORS.cocoa);
  doc.setDrawColor(...COLORS.border);
  doc.line(MARGIN_X + 4, legendY + 8.0, MARGIN_X + CONTENT_W - 4, legendY + 8.0);
  let lyLegend = legendY + 12.2;
  for (let idx = 0; idx < legRows.length; idx++) {
    const row = legRows[idx];
    if (idx > 0) {
      doc.setDrawColor(238, 232, 224);
      doc.line(MARGIN_X + 4, lyLegend - 3.0, MARGIN_X + CONTENT_W - 4, lyLegend - 3.0);
    }
    drawMixedLines(doc, [splitRuns(row.k)], MARGIN_X + 4, lyLegend, 3.0, 6.9, 'bold', COLORS.gold);
    drawMixedLines(doc, row.eL, MARGIN_X + 4 + legKindW + 2, lyLegend, 3.0, 6.8, 'normal', COLORS.text);
    drawMixedLines(doc, row.aL, MARGIN_X + 4 + legKindW + 2 + legEnW + 4, lyLegend, 3.0, 6.8, 'normal', COLORS.muted);
    lyLegend += row.h;
  }

  // ==================== PAGE 3: DIRECTORY OF ALL 39 MODULES ====================
  doc.addPage();
  addRunningHeader(`Module Directory (${totalModuleCount} Integrated Modules)`, `የ${totalModuleCount}ቱ ሞጁሎች ማውጫ`);
  let dirY = 17;

  drawMixedLines(
    doc,
    [splitRuns(`Complete Directory of Integrated Modules  |  የሁሉም ${totalModuleCount} ሞጁሎች ዝርዝር ማውጫ`)],
    MARGIN_X,
    dirY,
    5,
    11,
    'bold',
    COLORS.cocoa
  );
  dirY += 5.5;

  const drawDirTableHeader = (ty: number) => {
    doc.setFillColor(...COLORS.espresso);
    doc.rect(MARGIN_X, ty, CONTENT_W, 6.5, 'F');
    drawMixedLines(doc, [splitRuns('#')], MARGIN_X + 2.5, ty + 4.4, 4, 7.6, 'bold', COLORS.goldBright);
    drawMixedLines(doc, [splitRuns('Module (English)')], MARGIN_X + 11, ty + 4.4, 4, 7.6, 'bold', COLORS.white);
    drawMixedLines(doc, [splitRuns('ሞጁል (አማርኛ)')], MARGIN_X + 76, ty + 4.4, 4, 7.6, 'bold', COLORS.white);
    drawMixedLines(doc, [splitRuns('Authorized Roles')], MARGIN_X + 128, ty + 4.4, 4, 7.6, 'bold', COLORS.white);
    drawMixedSingleLineRight(doc, 'Page', PAGE_W - MARGIN_X - 2.5, ty + 4.4, 7.6, 'bold', COLORS.goldBright);
    return ty + 6.5;
  };

  dirY = drawDirTableHeader(dirY);
  let lastGroup = '';

  for (const mod of MANUAL_MODULES) {
    const needGroupHeader = mod.groupEn !== lastGroup;
    const neededH = (needGroupHeader ? 5.6 : 0) + 5.0;
    if (dirY + neededH > BOTTOM_SAFE_Y) {
      doc.addPage();
      addRunningHeader('Module Directory (Continued)', 'የሞጁሎች ማውጫ (የቀጠለ)');
      dirY = drawDirTableHeader(16);
    }

    if (needGroupHeader) {
      lastGroup = mod.groupEn;
      doc.setFillColor(...COLORS.tint);
      doc.rect(MARGIN_X, dirY, CONTENT_W, 5.6, 'F');
      doc.setDrawColor(...COLORS.border);
      doc.line(MARGIN_X, dirY + 5.6, MARGIN_X + CONTENT_W, dirY + 5.6);
      drawMixedLines(doc, [splitRuns(`${mod.groupEn}  |  ${mod.groupAm}`)], MARGIN_X + 2.5, dirY + 3.9, 4, 7.5, 'bold', COLORS.cocoa);
      dirY += 5.6;
    }

    if (mod.number % 2 === 0) {
      doc.setFillColor(...COLORS.altRow);
      doc.rect(MARGIN_X, dirY, CONTENT_W, 5.0, 'F');
    }
    doc.setDrawColor(238, 232, 224);
    doc.line(MARGIN_X, dirY + 5.0, MARGIN_X + CONTENT_W, dirY + 5.0);

    const roleShort = mod.rolesEn.length > 35 ? `${mod.rolesEn.slice(0, 33)}...` : mod.rolesEn;
    const pgLabel = tocPageMap[mod.id] ? String(tocPageMap[mod.id]) : '-';

    drawMixedLines(doc, [splitRuns(String(mod.number).padStart(2, '0'))], MARGIN_X + 2.5, dirY + 3.6, 3.4, 7.4, 'bold', COLORS.gold);
    drawMixedLines(doc, [splitRuns(mod.titleEn)], MARGIN_X + 11, dirY + 3.6, 3.4, 7.4, 'bold', COLORS.text);
    drawMixedLines(doc, [splitRuns(mod.titleAm)], MARGIN_X + 76, dirY + 3.6, 3.4, 7.3, 'normal', COLORS.text);
    drawMixedLines(doc, [splitRuns(roleShort)], MARGIN_X + 128, dirY + 3.6, 3.4, 6.7, 'normal', COLORS.muted);
    drawMixedSingleLineRight(doc, pgLabel, PAGE_W - MARGIN_X - 2.5, dirY + 3.6, 7.4, 'bold', COLORS.cocoa);
    dirY += 5.0;
  }

  // ==================== PAGES 4+: 1 DEDICATED ILLUSTRATED PAGE PER MODULE ====================
  const renderModulePage = (mod: ManualModuleEntry) => {
    doc.addPage();
    addRunningHeader(`${mod.groupEn}  |  Module ${String(mod.number).padStart(2, '0')} of ${totalModuleCount}`, mod.groupAm);
    modulePages[mod.id] = doc.getNumberOfPages();

    let cy = TOP_SAFE_Y;

    // 1. Module Title Header Banner
    const rolesLines = wrapMixedText(doc, `Roles / ሚናዎች: ${mod.rolesEn}`, CONTENT_W - 8, 6.8, 'normal');
    const hdrH = 11.2 + rolesLines.length * 3.0;
    doc.setFillColor(...COLORS.espresso);
    doc.roundedRect(MARGIN_X, cy, CONTENT_W, hdrH, 1.8, 1.8, 'F');
    doc.setFillColor(...COLORS.gold);
    doc.rect(MARGIN_X, cy, 2.8, hdrH, 'F');

    drawMixedLines(
      doc,
      [splitRuns(`${String(mod.number).padStart(2, '0')}. ${mod.titleEn}`)],
      MARGIN_X + 5.2,
      cy + 5.8,
      4.4,
      11.4,
      'bold',
      COLORS.goldBright
    );
    drawMixedSingleLineRight(doc, mod.titleAm, MARGIN_X + CONTENT_W - 4, cy + 5.8, 11.0, 'bold', COLORS.white);
    drawMixedLines(doc, rolesLines, MARGIN_X + 5.2, cy + 10.2, 3.0, 6.8, 'normal', [214, 202, 186]);

    cy += hdrH + 3.2;

    // 2. Live Screenshot Frame (16:9 exact ratio)
    doc.setFillColor(...COLORS.white);
    doc.setDrawColor(...COLORS.border);
    doc.setLineWidth(0.35);
    doc.roundedRect(SHOT_X - 1, cy - 1, SHOT_W + 2, SHOT_H + 2, 1.5, 1.5, 'FD');

    if (embedImages) {
      const imgBuf = loadScreenshotBuffer(mod.id);
      if (imgBuf) {
        doc.addImage(imgBuf, 'JPEG', SHOT_X, cy, SHOT_W, SHOT_H, `shot_${mod.id}`, 'FAST');
      } else {
        doc.setFillColor(...COLORS.tint);
        doc.rect(SHOT_X, cy, SHOT_W, SHOT_H, 'F');
        drawMixedLines(
          doc,
          [splitRuns(`Screenshot unavailable for ${mod.id}`)],
          SHOT_X + 46,
          cy + SHOT_H / 2,
          4,
          9,
          'bold',
          COLORS.muted
        );
      }
    } else {
      // Fast Pass 1 placeholder box with identical dimensions
      doc.setFillColor(...COLORS.tint);
      doc.rect(SHOT_X, cy, SHOT_W, SHOT_H, 'F');
    }

    cy += SHOT_H + 4.0;
    const captionText = `Figure ${String(mod.number).padStart(2, '0')} — ${mod.titleEn} (${mod.titleAm}) Live Interface`;
    const capRuns = splitRuns(sanitizePdfText(captionText));
    const capW = measureRunsWidth(doc, capRuns, 6.9, 'normal');
    drawMixedLines(doc, [capRuns], PAGE_W / 2 - capW / 2, cy, 3, 6.9, 'normal', COLORS.muted);
    cy += 3.2;

    // 3. Compact Two-Column Purpose & Steps Card (EN left | AM right)
    const innerColW = COL_W - 5;
    const pEn = wrapMixedText(doc, mod.purposeEn, innerColW, 7.1, 'normal');
    const pAm = wrapMixedText(doc, mod.purposeAm, innerColW, 7.1, 'normal');
    const sEn = mod.stepsEn.map((s, idx) => wrapMixedText(doc, `${idx + 1}. ${s}`, innerColW, 6.95, 'normal'));
    const sAm = mod.stepsAm.map((s, idx) => wrapMixedText(doc, `${idx + 1}. ${s}`, innerColW, 6.95, 'normal'));

    const calcColH = (purp: ScriptRun[][], sts: ScriptRun[][][]) => {
      let h = 4.2 + 3.0 + purp.length * 3.05 + 1.3 + 3.0;
      for (const st of sts) h += st.length * 2.95 + 0.7;
      return h + 1.6;
    };
    const infoH = Math.max(calcColH(pEn, sEn), calcColH(pAm, sAm));

    doc.setFillColor(...COLORS.white);
    doc.setDrawColor(...COLORS.border);
    doc.setLineWidth(0.25);
    doc.roundedRect(MARGIN_X, cy, CONTENT_W, infoH, 1.4, 1.4, 'FD');
    doc.setDrawColor(236, 229, 219);
    doc.line(PAGE_W / 2, cy + 2, PAGE_W / 2, cy + infoH - 2);

    const drawCol = (x: number, pLabel: string, purp: ScriptRun[][], sLabel: string, sts: ScriptRun[][][]) => {
      let py = cy + 4.1;
      drawMixedLines(doc, [splitRuns(pLabel)], x, py, 3, 6.8, 'bold', COLORS.gold);
      py += 3.0;
      py = drawMixedLines(doc, purp, x, py, 3.05, 7.1, 'normal', COLORS.text) + 1.1;
      drawMixedLines(doc, [splitRuns(sLabel)], x, py, 3, 6.8, 'bold', COLORS.gold);
      py += 3.0;
      for (const st of sts) {
        py = drawMixedLines(doc, st, x, py, 2.95, 6.95, 'normal', COLORS.text) + 0.7;
      }
    };

    drawCol(LEFT_X + 2.6, 'PURPOSE', pEn, 'HOW TO USE', sEn);
    drawCol(RIGHT_X + 2.4, 'ዓላማ', pAm, 'የአጠቃቀም ደረጃዎች', sAm);

    cy += infoH + 2.0;

    // 4. Tip Strip
    const tipEn = wrapMixedText(doc, `Tip: ${mod.tipEn}`, COL_W - 5, 6.65, 'normal');
    const tipAm = wrapMixedText(doc, `ማስታወሻ፡ ${mod.tipAm}`, COL_W - 5, 6.65, 'normal');
    const tipH = Math.max(tipEn.length, tipAm.length) * 2.85 + 2.8;
    doc.setFillColor(...COLORS.tipBg);
    doc.setDrawColor(...COLORS.tipBorder);
    doc.setLineWidth(0.22);
    doc.roundedRect(MARGIN_X, cy, CONTENT_W, tipH, 1.2, 1.2, 'FD');
    drawMixedLines(doc, tipEn, LEFT_X + 2.6, cy + 3.4, 2.85, 6.65, 'normal', COLORS.cocoa);
    drawMixedLines(doc, tipAm, RIGHT_X + 2.4, cy + 3.4, 2.85, 6.65, 'normal', COLORS.cocoa);

    cy += tipH + 2.8;

    // 5. Buttons, Icons & Controls Reference Table (Module-Specific)
    const controls = MODULE_CONTROLS[mod.id] ?? [
      {
        control: 'Global Top-Bar Controls',
        kind: 'Icon',
        actionEn: 'Use Jump to module..., EN/አማርኛ toggle, Dark/Light theme, or Manual (PDF) above.',
        actionAm: 'ከላይ ያሉትን ፍለጋ፣ ቋንቋ፣ ገጽታ እና PDF መመሪያ ቁልፎች ይጠቀሙ።',
      },
    ];

    drawControlTable(doc, controls, cy, {
      headingEn: `Buttons, Icons & Controls in ${mod.titleEn}`,
      headingAm: `በ${mod.titleAm} ውስጥ ያሉ ቁልፎች እና ምልክቶች`,
      fontSize: 6.75,
      lineH: 2.85,
      rowPad: 1.5,
      onNewPage: () => {
        doc.addPage();
        addRunningHeader(`${mod.titleEn} — Buttons & Icons (Continued)`, `${mod.titleAm} — ቁልፎች (የቀጠለ)`);
        return TOP_SAFE_Y;
      },
    });
  };

  for (const mod of MANUAL_MODULES) {
    renderModulePage(mod);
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
      [splitRuns('FIKIR Bakery & Pastry ERP  |  Illustrated Bilingual Operating Manual (English & አማርኛ)')],
      MARGIN_X,
      290.5,
      4,
      7.4,
      'normal',
      COLORS.muted
    );
    drawMixedSingleLineRight(doc, `Page ${p} of ${totalPages}`, PAGE_W - MARGIN_X, 290.5, 7.6, 'bold', COLORS.cocoa);
  }

  return { doc, modulePages };
}

let cachedPdfBuffer: Buffer | null = null;

export function buildBilingualManualPdfBuffer(forceRebuild = false): Buffer {
  if (cachedPdfBuffer && !forceRebuild) {
    return cachedPdfBuffer;
  }
  // Pass 1: discover exact page numbers rapidly without decoding/embedding JPEGs
  const pass1 = buildDocument({}, false);
  // Pass 2: render final PDF with exact Directory page numbers + live 16:9 screenshots
  const pass2 = buildDocument(pass1.modulePages, true);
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
