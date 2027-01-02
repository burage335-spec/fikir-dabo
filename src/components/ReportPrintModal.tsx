import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, RefreshCw, Download, X, Usb, CheckCircle2, AlertCircle, Monitor } from 'lucide-react';
import { apiFetch } from '../api.ts';
import { usePreferences } from '../i18n.tsx';
import type { ShopHeaderInfo } from '../utils/orderPdf.ts';
import { downloadReportPdf, generateReportPdf, type PrintableReportConfig } from '../utils/reportPdf.ts';
import { archiveGeneratedDocument } from '../utils/documentArchive.ts';

interface DetectedPrinterOption {
  id: string;
  name: string;
  status: string;
  isDefault: boolean;
  connection: string;
  source: 'os_spooler' | 'browser_spooler' | 'webusb';
}

interface ReportPrintModalProps {
  report: PrintableReportConfig | null;
  shop: ShopHeaderInfo;
  userName?: string;
  onClose: () => void;
}

export function ReportPrintModal({ report, shop, userName, onClose }: ReportPrintModalProps) {
  const { t } = usePreferences();
  const [printers, setPrinters] = useState<DetectedPrinterOption[]>([]);
  const [selectedPrinterId, setSelectedPrinterId] = useState<string>('browser:system');
  const [scanning, setScanning] = useState(false);
  const [detectionNote, setDetectionNote] = useState('');
  const [paperSize, setPaperSize] = useState<'a4' | 'letter'>('a4');
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>(report?.defaultOrientation || 'portrait');
  const [copies, setCopies] = useState(1);
  const [includeHeader, setIncludeHeader] = useState(true);
  const [includeSignatures, setIncludeSignatures] = useState(true);
  const [printing, setPrinting] = useState(false);
  const [printStatus, setPrintStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const webUsbSupported = typeof navigator !== 'undefined' && 'usb' in navigator && typeof (navigator as any).usb?.getDevices === 'function';

  useEffect(() => {
    if (report?.defaultOrientation) {
      setOrientation(report.defaultOrientation);
    }
    setPrintStatus(null);
  }, [report?.reportKey]);

  const scanConnectedPrinters = async () => {
    setScanning(true);
    setPrintStatus(null);
    const list: DetectedPrinterOption[] = [];
    let note = '';

    try {
      const res = await apiFetch('/api/printers');
      const osPrinters = Array.isArray(res?.printers) ? res.printers : [];
      for (const p of osPrinters) {
        list.push({
          id: String(p.id || `os:${p.name}`),
          name: String(p.name),
          status: String(p.status || 'Ready'),
          isDefault: Boolean(p.isDefault),
          connection: String(p.connection || 'OS Print Spooler'),
          source: 'os_spooler',
        });
      }
      if (res?.note) note = String(res.note);
    } catch {
      note = 'Could not query host spooler; Computer Print Spooler remains available.';
    }

    if (webUsbSupported) {
      try {
        const usbDevices = await (navigator as any).usb.getDevices();
        for (const dev of usbDevices || []) {
          const label = [dev.manufacturerName, dev.productName].filter(Boolean).join(' ') || `USB Printer (${dev.vendorId}:${dev.productId})`;
          list.push({
            id: `usb:${dev.vendorId}:${dev.productId}:${dev.serialNumber || ''}`,
            name: label,
            status: 'USB Paired',
            isDefault: false,
            connection: `USB VID:${dev.vendorId} PID:${dev.productId}`,
            source: 'webusb',
          });
        }
      } catch {
        // ignore WebUSB read error
      }
    }

    list.push({
      id: 'browser:system',
      name: t('Computer Print Spooler (All Local, USB & Network Printers)'),
      status: t('Ready'),
      isDefault: list.length === 0,
      connection: t('Opens printer selector with all printers connected to your computer'),
      source: 'browser_spooler',
    });

    setPrinters(list);
    setDetectionNote(note);

    setSelectedPrinterId((prev) => {
      if (list.some((p) => p.id === prev) && prev !== 'browser:system') return prev;
      const osDefault = list.find((p) => p.source === 'os_spooler' && p.isDefault) || list.find((p) => p.source === 'os_spooler');
      return osDefault ? osDefault.id : 'browser:system';
    });

    setScanning(false);
  };

  useEffect(() => {
    if (report) {
      scanConnectedPrinters();
    }
  }, [Boolean(report)]);

  const handlePairUsbPrinter = async () => {
    if (!webUsbSupported) return;
    setPrintStatus(null);
    try {
      // USB printer class code 7 (plus allow selecting any device if printer class differs)
      await (navigator as any).usb.requestDevice({ filters: [{ classCode: 7 }] }).catch(() =>
        (navigator as any).usb.requestDevice({ filters: [] })
      );
      await scanConnectedPrinters();
      setPrintStatus({ type: 'ok', text: t('USB printer paired. Choose Computer Print Spooler to print via OS driver.') });
    } catch (err: any) {
      if (err?.name !== 'NotFoundError') {
        setPrintStatus({ type: 'err', text: err?.message || 'USB pairing cancelled.' });
      }
    }
  };

  if (!report) return null;

  const selectedPrinter = printers.find((p) => p.id === selectedPrinterId) || printers[0];

  const triggerBrowserPrint = () => {
    const styleId = 'fikir-dynamic-page-style';
    let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = `@page { size: ${paperSize.toUpperCase()} ${orientation}; margin: 10mm; }`;
    document.body.classList.add('printing-report-modal');

    const cleanup = () => {
      document.body.classList.remove('printing-report-modal');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    setTimeout(() => {
      window.print();
      setTimeout(cleanup, 1500);
    }, 60);
  };

  const handlePrintNow = async () => {
    setPrintStatus(null);
    if (selectedPrinter?.source === 'os_spooler') {
      setPrinting(true);
      try {
        const { base64 } = generateReportPdf(report, shop, {
          paperSize,
          orientation,
          includeHeader,
          includeSignatures,
          preparedBy: userName,
        });
        await apiFetch('/api/printers/print', {
          method: 'POST',
          body: JSON.stringify({
            printerName: selectedPrinter.name,
            title: report.title,
            pdfBase64: base64,
            copies,
          }),
        });
        await archiveGeneratedDocument({
          docType: report.docType || 'Report',
          module: report.module || 'Reports',
          title: report.title,
          refNo: report.refNo || report.reportKey,
          department: report.department || 'All Departments',
          status: 'Printed',
          payload: report,
        });
        setPrintStatus({
          type: 'ok',
          text: `${t('Sent to printer')}: ${selectedPrinter.name} (${copies} ${copies === 1 ? 'copy' : 'copies'}).`,
        });
      } catch (err: any) {
        setPrintStatus({ type: 'err', text: err?.message || 'Failed to dispatch print job.' });
      } finally {
        setPrinting(false);
      }
      return;
    }

    void archiveGeneratedDocument({
      docType: report.docType || 'Report',
      module: report.module || 'Reports',
      title: report.title,
      refNo: report.refNo || report.reportKey,
      department: report.department || 'All Departments',
      status: 'Printed',
      payload: report,
    });
    triggerBrowserPrint();
  };

  const handleDownloadPdf = () => {
    downloadReportPdf(report, shop, {
      paperSize,
      orientation,
      includeHeader,
      includeSignatures,
      preparedBy: userName,
    });
  };

  const sheetMaxWidth = orientation === 'landscape' ? 'max-w-5xl' : 'max-w-3xl';

  return createPortal(
    <div className="report-print-portal fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-5 overflow-y-auto">
      <div className="report-print-dialog bg-[#FAF8F5] dark:bg-[#120E0C] border border-[#E8E2D9] dark:border-[#332720] rounded-xl w-full max-w-6xl max-h-[95vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Top Action Bar */}
        <div className="report-print-chrome bg-white dark:bg-[#1B1512] border-b border-[#E8E2D9] dark:border-[#332720] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Printer className="w-4 h-4 text-[#B47B2B] dark:text-[#E5B966]" />
              <h2 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                {t('Print Preview & Printer Selection')} · {report.title}
              </h2>
            </div>
            <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
              {t('Inspect the live layout below, choose a connected printer, and send to print')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="px-3 py-1.5 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] bg-white dark:bg-[#241C17] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> {t('Download PDF')}
            </button>
            <button
              type="button"
              disabled={printing}
              onClick={handlePrintNow}
              className="px-4 py-1.5 text-xs font-semibold bg-[#4A2C1D] hover:bg-[#3A2216] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" /> {printing ? t('Printing...') : t('Print Report')}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Print Preview"
              className="p-1.5 border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printer Selector & Layout Options Panel */}
        <div className="report-print-chrome bg-[#F4EFE8] dark:bg-[#1B1512] border-b border-[#E8E2D9] dark:border-[#332720] px-4 py-3 space-y-3">
          {printStatus && (
            <div
              className={`px-3 py-2 rounded-lg text-xs flex items-center gap-2 border ${
                printStatus.type === 'ok'
                  ? 'bg-[#F0FDF4] dark:bg-[#112618] border-[#BBF7D0] dark:border-[#166534] text-[#15803D] dark:text-[#86EFAC]'
                  : 'bg-[#FEF2F2] dark:bg-[#2B1414] border-[#FECACA] dark:border-[#7F1D1D] text-[#B91C1C] dark:text-[#FCA5A5]'
              }`}
            >
              {printStatus.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
              <span>{printStatus.text}</span>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
            {/* Connected Printers Selector */}
            <div className="lg:col-span-7 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                  {t('Detected Connected Printers')} ({printers.length})
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={scanConnectedPrinters}
                    disabled={scanning}
                    className="px-2.5 py-1 text-[11px] bg-white dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1 text-[#1F1713] dark:text-[#F5EFE6]"
                  >
                    <RefreshCw className={`w-3 h-3 ${scanning ? 'animate-spin' : ''}`} /> {t('Detect Printers')}
                  </button>
                  {webUsbSupported && (
                    <button
                      type="button"
                      onClick={handlePairUsbPrinter}
                      className="px-2.5 py-1 text-[11px] bg-white dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1 text-[#1F1713] dark:text-[#F5EFE6]"
                    >
                      <Usb className="w-3 h-3 text-[#B47B2B]" /> {t('Pair USB Printer')}
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-32 overflow-y-auto pr-0.5">
                {printers.map((p) => {
                  const active = p.id === selectedPrinterId;
                  return (
                    <label
                      key={p.id}
                      className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors text-xs ${
                        active
                          ? 'bg-white dark:bg-[#241C17] border-[#B47B2B] ring-1 ring-[#B47B2B]/40'
                          : 'bg-white/75 dark:bg-[#140F0D] border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B]/60'
                      }`}
                    >
                      <input
                        type="radio"
                        name="selected_printer"
                        checked={active}
                        onChange={() => setSelectedPrinterId(p.id)}
                        className="mt-0.5 accent-[#4A2C1D] dark:accent-[#B47B2B]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 font-semibold text-[#1F1713] dark:text-[#F5EFE6] truncate">
                          {p.source === 'browser_spooler' ? (
                            <Monitor className="w-3.5 h-3.5 text-[#4A2C1D] dark:text-[#E5B966] shrink-0" />
                          ) : p.source === 'webusb' ? (
                            <Usb className="w-3.5 h-3.5 text-[#B47B2B] shrink-0" />
                          ) : (
                            <Printer className="w-3.5 h-3.5 text-[#15803D] dark:text-[#4ADE80] shrink-0" />
                          )}
                          <span className="truncate">{p.name}</span>
                        </div>
                        <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] truncate mt-0.5">
                          {p.status}{p.isDefault ? ' · Default' : ''} · {p.connection}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
              {detectionNote && (
                <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{detectionNote}</div>
              )}
            </div>

            {/* Print Page & Layout Controls */}
            <div className="lg:col-span-5 bg-white dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg p-3 space-y-2.5 text-xs">
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Paper Size')}</label>
                  <select
                    value={paperSize}
                    onChange={(e) => setPaperSize(e.target.value as 'a4' | 'letter')}
                    className="w-full px-2 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded bg-[#FAF8F5] dark:bg-[#1B1512]"
                  >
                    <option value="a4">A4</option>
                    <option value="letter">Letter</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Orientation')}</label>
                  <select
                    value={orientation}
                    onChange={(e) => setOrientation(e.target.value as 'portrait' | 'landscape')}
                    className="w-full px-2 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded bg-[#FAF8F5] dark:bg-[#1B1512]"
                  >
                    <option value="portrait">{t('Portrait')}</option>
                    <option value="landscape">{t('Landscape')}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Copies')}</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={copies}
                    onChange={(e) => setCopies(Math.min(20, Math.max(1, Number(e.target.value) || 1)))}
                    className="w-full px-2 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded font-mono-num bg-[#FAF8F5] dark:bg-[#1B1512]"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-4 pt-0.5">
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px] text-[#1F1713] dark:text-[#F5EFE6]">
                  <input
                    type="checkbox"
                    checked={includeHeader}
                    onChange={(e) => setIncludeHeader(e.target.checked)}
                    className="accent-[#4A2C1D] dark:accent-[#B47B2B]"
                  />
                  <span>{t('Company Header & TIN')}</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px] text-[#1F1713] dark:text-[#F5EFE6]">
                  <input
                    type="checkbox"
                    checked={includeSignatures}
                    onChange={(e) => setIncludeSignatures(e.target.checked)}
                    className="accent-[#4A2C1D] dark:accent-[#B47B2B]"
                  />
                  <span>{t('Approval Signatures')}</span>
                </label>
              </div>
            </div>
          </div>
        </div>

        {/* Live Print Preview Canvas */}
        <div className="report-print-scroll flex-1 overflow-y-auto p-4 sm:p-6 bg-[#E9E3D9] dark:bg-[#0D0A09]">
          <div
            id="report-print-sheet"
            className={`bg-white text-[#1F1713] border border-[#D6CEC3] rounded-lg p-6 sm:p-8 ${sheetMaxWidth} mx-auto space-y-5 shadow-md text-xs`}
          >
            {/* Shop Header */}
            {includeHeader && (
              <div className="border-t-4 border-[#4A2C1D] pt-3 pb-3.5 border-b-2 border-b-[#B47B2B] flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-lg bg-[#4A2C1D] border-2 border-[#B47B2B] flex items-center justify-center text-[#E5B966] font-display font-bold text-lg shrink-0">
                    F
                  </div>
                  <div>
                    <h1 className="font-display text-xl font-bold text-[#1F1713] tracking-tight">
                      {shop.companyName.toUpperCase()}
                    </h1>
                    <p className="text-[11px] text-[#6B5E53] mt-0.5">{shop.address}</p>
                  </div>
                </div>
                <div className="text-left sm:text-right space-y-0.5 text-[11px]">
                  <div className="font-mono-num font-semibold text-[#1F1713]">TIN: {shop.tin}</div>
                  <div className="font-mono-num text-[#6B5E53]">Tel: {shop.phone}</div>
                  <div className="text-[#6B5E53]">Email: {shop.email}</div>
                </div>
              </div>
            )}

            {/* Report Banner */}
            <div className="bg-[#FAF8F5] border border-[#E8E2D9] rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-bold text-[#4A2C1D] uppercase tracking-wide">{report.title}</div>
                {report.subtitle && <div className="text-[11px] text-[#6B5E53] mt-0.5">{report.subtitle}</div>}
              </div>
              <div className="text-right text-[11px] font-mono-num text-[#6B5E53]">
                <div>Date: {new Date().toLocaleString()}</div>
                {userName && <div className="font-sans">Prepared by: {userName}</div>}
              </div>
            </div>

            {/* Metadata Row */}
            {report.meta && report.meta.length > 0 && (
              <div className="flex flex-wrap gap-x-6 gap-y-1 text-[11px] text-[#6B5E53] border-b border-[#F1ECE4] pb-2.5">
                {report.meta.map((m, idx) => (
                  <div key={idx}>
                    <span className="font-semibold text-[#1F1713]">{m.label}:</span> {m.value}
                  </div>
                ))}
              </div>
            )}

            {/* KPI Summary Row */}
            {report.kpis && report.kpis.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {report.kpis.map((k, idx) => (
                  <div key={idx} className="bg-[#FAF8F5] border border-[#E8E2D9] rounded-lg px-3 py-2">
                    <div className="text-[10px] text-[#6B5E53]">{k.label}</div>
                    <div
                      className={`text-sm font-bold font-mono-num mt-0.5 ${
                        k.tone === 'positive'
                          ? 'text-[#15803D]'
                          : k.tone === 'negative'
                          ? 'text-[#B91C1C]'
                          : k.tone === 'accent'
                          ? 'text-[#4A2C1D]'
                          : 'text-[#1F1713]'
                      }`}
                    >
                      {k.value}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Data Sections / Tables */}
            {report.sections.map((sec, sIdx) => (
              <div key={sIdx} className="space-y-2">
                <div className="flex items-baseline justify-between">
                  <h3 className="text-xs font-bold text-[#4A2C1D] uppercase tracking-wide">{sec.title}</h3>
                  {sec.subtitle && <span className="text-[11px] text-[#6B5E53]">{sec.subtitle}</span>}
                </div>
                <div className="border border-[#E8E2D9] rounded-lg overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-[#4A2C1D] text-white">
                      <tr>
                        {sec.columns.map((col) => (
                          <th
                            key={col.key}
                            className={`px-3 py-2 font-semibold ${
                              col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'
                            }`}
                          >
                            {col.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1ECE4]">
                      {sec.rows.length === 0 ? (
                        <tr>
                          <td colSpan={sec.columns.length} className="px-3 py-4 text-center text-[#6B5E53]">
                            No records available for this section.
                          </td>
                        </tr>
                      ) : (
                        sec.rows.map((row, rIdx) => (
                          <tr key={rIdx} className={rIdx % 2 === 1 ? 'bg-[#FAF8F5]' : 'bg-white'}>
                            {sec.columns.map((col) => (
                              <td
                                key={col.key}
                                className={`px-3 py-1.5 ${
                                  col.align === 'right'
                                    ? 'text-right font-mono-num'
                                    : col.align === 'center'
                                    ? 'text-center font-mono-num'
                                    : 'text-left'
                                }`}
                              >
                                {row[col.key] ?? '—'}
                              </td>
                            ))}
                          </tr>
                        ))
                      )}
                    </tbody>
                    {sec.totalsRow && (
                      <tfoot className="bg-[#F4EFE8] font-bold text-[#4A2C1D] border-t border-[#D6CEC3]">
                        <tr>
                          {sec.columns.map((col) => (
                            <td
                              key={col.key}
                              className={`px-3 py-2 ${
                                col.align === 'right'
                                  ? 'text-right font-mono-num'
                                  : col.align === 'center'
                                  ? 'text-center font-mono-num'
                                  : 'text-left'
                              }`}
                            >
                              {sec.totalsRow?.[col.key] ?? ''}
                            </td>
                          ))}
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </div>
            ))}

            {report.notes && (
              <div className="bg-[#FAF8F5] border border-[#E8E2D9] rounded-lg px-3.5 py-2.5 text-[11px] text-[#6B5E53]">
                <span className="font-semibold text-[#1F1713]">Notes:</span> {report.notes}
              </div>
            )}

            {/* Approval Signatures */}
            {includeSignatures && (
              <div className="pt-3 border-t border-[#D6CEC3] space-y-2.5">
                <div className="text-[11px] font-bold text-[#4A2C1D] uppercase tracking-wider">
                  {t('Verification & Management Authorization')}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {[
                    { role: t('Prepared By'), val: userName || '' },
                    { role: t('Checked / Reviewed By'), val: '' },
                    { role: t('Approved By (Manager / Owner)'), val: '' },
                  ].map((s) => (
                    <div key={s.role} className="bg-[#FAF8F5] border border-[#D6CEC3] rounded-lg p-3 space-y-2">
                      <div className="text-xs font-bold text-[#1F1713]">{s.role}</div>
                      <div className="border-b border-dashed border-[#B8ACA0] pb-1 text-[11px]">
                        {t('Name')}: <span className="font-medium">{s.val}</span>
                      </div>
                      <div className="border-b border-dashed border-[#B8ACA0] pb-1 text-[11px]">{t('Signature')}:</div>
                      <div className="border-b border-dashed border-[#B8ACA0] pb-1 text-[11px]">{t('Date')}:</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="text-center text-[10px] text-[#6B5E53] pt-1 border-t border-[#F1ECE4]">
              {shop.companyName} · TIN: {shop.tin} · {shop.phone} · Printed {new Date().toISOString().slice(0, 10)}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
