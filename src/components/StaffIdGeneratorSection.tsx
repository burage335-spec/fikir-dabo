import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import QRCode from 'qrcode';
import { jsPDF } from 'jspdf';
import {
  BadgeCheck,
  Building2,
  CreditCard,
  Download,
  Mail,
  MapPin,
  Phone,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
  Usb,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from '../api.ts';
import { usePreferences } from '../i18n.tsx';
import type { ShopHeaderInfo } from '../utils/orderPdf.ts';
import { BarcodeSvg } from './BarcodeSvg.tsx';

interface StaffIdGeneratorSectionProps {
  employees: any[];
  departments: any[];
  branches: any[];
  shopInfo: ShopHeaderInfo;
  initialEmployeeId?: number | null;
}

interface DetectedPrinterOption {
  id: string;
  name: string;
  status: string;
  isDefault: boolean;
  connection: string;
  source: 'os_spooler' | 'browser_spooler' | 'webusb';
}

function addTwoYearsIso(dateStr: string): string {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? new Date(`${dateStr}T00:00:00`) : new Date();
  if (Number.isNaN(base.getTime())) {
    const fallback = new Date();
    fallback.setFullYear(fallback.getFullYear() + 2);
    return fallback.toISOString().slice(0, 10);
  }
  const next = new Date(base);
  next.setFullYear(next.getFullYear() + 2);
  return next.toISOString().slice(0, 10);
}

function getInitials(name: string): string {
  return String(name || 'EM')
    .trim()
    .split(/\s+/)
    .map((p) => p[0] || '')
    .join('')
    .slice(0, 2)
    .toUpperCase() || 'EM';
}

export function StaffIdGeneratorSection({
  employees,
  departments,
  branches,
  shopInfo,
  initialEmployeeId,
}: StaffIdGeneratorSectionProps) {
  const { lang, t } = usePreferences();
  const todayIso = new Date().toISOString().slice(0, 10);

  const [deptFilter, setDeptFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [selectedEmpId, setSelectedEmpId] = useState<string>(() =>
    initialEmployeeId ? String(initialEmployeeId) : employees[0] ? String(employees[0].id) : ''
  );
  const [issueDate, setIssueDate] = useState<string>(todayIso);
  const [expiryDate, setExpiryDate] = useState<string>(() => addTwoYearsIso(todayIso));
  const [viewMode, setViewMode] = useState<'single' | 'all'>('single');
  const [qrMap, setQrMap] = useState<Record<number, string>>({});

  // Print Preview & Connected Printer modal
  const [printOpen, setPrintOpen] = useState(false);
  const [printers, setPrinters] = useState<DetectedPrinterOption[]>([]);
  const [selectedPrinterId, setSelectedPrinterId] = useState<string>('browser:system');
  const [scanningPrinters, setScanningPrinters] = useState(false);
  const [printStatus, setPrintStatus] = useState<string>('');
  const [pdfBusy, setPdfBusy] = useState(false);

  const webUsbSupported =
    typeof navigator !== 'undefined' && 'usb' in navigator && typeof (navigator as any).usb?.getDevices === 'function';

  useEffect(() => {
    if (initialEmployeeId) {
      setSelectedEmpId(String(initialEmployeeId));
      setViewMode('single');
    }
  }, [initialEmployeeId]);

  useEffect(() => {
    if (!selectedEmpId && employees.length > 0) {
      setSelectedEmpId(String(employees[0].id));
    }
  }, [employees, selectedEmpId]);

  const handleIssueDateChange = (nextIssue: string) => {
    setIssueDate(nextIssue);
    setExpiryDate(addTwoYearsIso(nextIssue));
  };

  const filteredEmployees = useMemo(() => {
    return employees.filter((e) => {
      if (deptFilter !== 'all' && String(e.department_id) !== deptFilter) return false;
      const q = search.trim().toLowerCase();
      if (!q) return true;
      return `${e.emp_code} ${e.id_number || ''} ${e.full_name} ${e.full_name_am || ''} ${e.position} ${e.position_am || ''} ${e.department_name || ''} ${e.phone || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [employees, deptFilter, search]);

  const selectedEmployee = useMemo(() => {
    return (
      employees.find((e) => String(e.id) === selectedEmpId) ||
      filteredEmployees[0] ||
      employees[0] ||
      null
    );
  }, [employees, filteredEmployees, selectedEmpId]);

  const cardsToRender = useMemo(() => {
    if (viewMode === 'all') return filteredEmployees;
    return selectedEmployee ? [selectedEmployee] : [];
  }, [viewMode, filteredEmployees, selectedEmployee]);

  // Generate verification QR codes for visible employees
  useEffect(() => {
    let cancelled = false;
    const missing = cardsToRender.filter((e) => !qrMap[e.id]).slice(0, 85);
    if (missing.length === 0) return;

    Promise.all(
      missing.map(async (emp) => {
        const payload = JSON.stringify({
          org: shopInfo.companyName || 'FIKIR Bakery & Pastry',
          branch: 'Gambella Main Branch, Gonder Sefer',
          empCode: emp.emp_code,
          staffId: emp.id_number || emp.emp_code,
          name: emp.full_name,
          position: emp.position,
          issued: issueDate,
          expires: expiryDate,
        });
        const url = await QRCode.toDataURL(payload, { width: 120, margin: 1 });
        return { id: emp.id, url };
      })
    )
      .then((results) => {
        if (cancelled) return;
        setQrMap((prev) => {
          const next = { ...prev };
          for (const r of results) next[r.id] = r.url;
          return next;
        });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [cardsToRender, issueDate, expiryDate, shopInfo.companyName]);

  const scanConnectedPrinters = async () => {
    setScanningPrinters(true);
    setPrintStatus('');
    const list: DetectedPrinterOption[] = [];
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
    } catch {
      // keep browser spooler fallback
    }

    if (webUsbSupported) {
      try {
        const usbDevices = await (navigator as any).usb.getDevices();
        for (const dev of usbDevices || []) {
          const label =
            [dev.manufacturerName, dev.productName].filter(Boolean).join(' ') ||
            `USB Printer (${dev.vendorId}:${dev.productId})`;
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
        // ignore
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
    const osDef = list.find((p) => p.source === 'os_spooler' && p.isDefault) || list.find((p) => p.source === 'os_spooler');
    setSelectedPrinterId(osDef ? osDef.id : 'browser:system');
    setScanningPrinters(false);
  };

  useEffect(() => {
    if (printOpen) {
      scanConnectedPrinters();
    }
  }, [printOpen]);

  const handlePairUsb = async () => {
    if (!webUsbSupported) return;
    try {
      await (navigator as any).usb.requestDevice({ filters: [{ classCode: 7 }] }).catch(() =>
        (navigator as any).usb.requestDevice({ filters: [] })
      );
      await scanConnectedPrinters();
      setPrintStatus(t('USB printer paired. Choose Computer Print Spooler to print via OS driver.'));
    } catch {
      // user cancelled
    }
  };

  const executePrintCards = () => {
    const chosen = printers.find((p) => p.id === selectedPrinterId);
    setPrintStatus(`${t('Sent to printer')}: ${chosen?.name || 'System Print Spooler'}`);
    document.body.classList.add('printing-report-modal');
    const cleanup = () => {
      document.body.classList.remove('printing-report-modal');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    setTimeout(() => {
      window.print();
      setTimeout(cleanup, 1200);
    }, 80);
  };

  const downloadIdCardsPdf = async () => {
    const targets = cardsToRender;
    if (targets.length === 0) return;
    setPdfBusy(true);
    try {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const cardW = 85.6;
      const cardH = 54;
      const leftX = 14;
      const rightX = 14 + cardW + 10;
      const companyTitle = shopInfo.companyName || 'FIKIR Bakery & Pastry';
      const companyPhone = shopInfo.phone || '+251 47 551 4210';
      const companyEmail = shopInfo.email || 'info@fikirbakery.com';

      for (let i = 0; i < targets.length; i++) {
        const emp = targets[i];
        const rowOnPage = i % 4;
        if (i > 0 && rowOnPage === 0) {
          doc.addPage();
        }
        const y = 16 + rowOnPage * (cardH + 12);
        const branchLabel = emp.branch_name || 'Gambella Main Branch · Gonder Sefer';

        // ---- FRONT CARD ----
        doc.setFillColor(255, 253, 249);
        doc.setDrawColor(180, 123, 43);
        doc.setLineWidth(0.45);
        doc.roundedRect(leftX, y, cardW, cardH, 2.5, 2.5, 'FD');

        // Header bar
        doc.setFillColor(74, 44, 29);
        doc.roundedRect(leftX, y, cardW, 13, 2.5, 2.5, 'F');
        doc.rect(leftX, y + 8, cardW, 5, 'F');
        doc.setFillColor(180, 123, 43);
        doc.rect(leftX, y + 13, cardW, 1, 'F');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.5);
        doc.setTextColor(255, 248, 238);
        doc.text(companyTitle.toUpperCase(), leftX + 3.5, y + 5.5);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.5);
        doc.setTextColor(229, 185, 102);
        doc.text(`Gambella Main Branch · Gonder Sefer`, leftX + 3.5, y + 10);

        doc.setFontSize(6);
        doc.setTextColor(255, 248, 238);
        doc.text('STAFF ID', leftX + cardW - 3.5, y + 6, { align: 'right' });
        doc.text('FRONT', leftX + cardW - 3.5, y + 10, { align: 'right' });

        // Photo frame
        doc.setFillColor(244, 239, 232);
        doc.setDrawColor(214, 206, 195);
        doc.roundedRect(leftX + 3.5, y + 16.5, 19, 23, 1.5, 1.5, 'FD');
        if (emp.photo_url && String(emp.photo_url).startsWith('data:image/')) {
          try {
            doc.addImage(emp.photo_url, 'JPEG', leftX + 3.5, y + 16.5, 19, 23);
          } catch {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(11);
            doc.setTextColor(74, 44, 29);
            doc.text(getInitials(emp.full_name), leftX + 13, y + 29, { align: 'center' });
          }
        } else {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(11);
          doc.setTextColor(74, 44, 29);
          doc.text(getInitials(emp.full_name), leftX + 13, y + 29, { align: 'center' });
        }

        // Staff Details
        const infoX = leftX + 25.5;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.5);
        doc.setTextColor(31, 23, 19);
        doc.text(String(emp.full_name || '').slice(0, 26), infoX, y + 20.5);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.8);
        doc.setTextColor(180, 123, 43);
        doc.text(String(emp.position || '').slice(0, 30), infoX, y + 25);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.8);
        doc.setTextColor(90, 78, 68);
        doc.text(`ID Code: ${emp.id_number || emp.emp_code} (${emp.emp_code})`, infoX, y + 29.5);
        doc.text(`Dept: ${String(emp.department_name || '').slice(0, 28)}`, infoX, y + 33.5);
        doc.text(`Branch: ${String(branchLabel).slice(0, 28)}`, infoX, y + 37.5);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.6);
        doc.setTextColor(31, 23, 19);
        doc.text(`Issued: ${issueDate}`, leftX + 3.5, y + 44.5);
        doc.setTextColor(185, 28, 28);
        doc.text(`Expires (2 Yrs): ${expiryDate}`, leftX + cardW - 3.5, y + 44.5, { align: 'right' });

        // Bottom contact footer on Front
        doc.setFillColor(244, 239, 232);
        doc.rect(leftX, y + 47, cardW, 7, 'F');
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6);
        doc.setTextColor(74, 44, 29);
        doc.text(`Tel: ${companyPhone}  |  ${companyEmail}`, leftX + cardW / 2, y + 51.3, { align: 'center' });

        // ---- BACK CARD ----
        doc.setFillColor(255, 253, 249);
        doc.setDrawColor(180, 123, 43);
        doc.setLineWidth(0.45);
        doc.roundedRect(rightX, y, cardW, cardH, 2.5, 2.5, 'FD');

        doc.setFillColor(74, 44, 29);
        doc.roundedRect(rightX, y, cardW, 10, 2.5, 2.5, 'F');
        doc.rect(rightX, y + 6, cardW, 4, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(255, 248, 238);
        doc.text(`${companyTitle} — STAFF ID (BACK)`, rightX + cardW / 2, y + 6.3, { align: 'center' });

        // Company contact & validity info
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.8);
        doc.setTextColor(31, 23, 19);
        doc.text(`Company Contact & Identification`, rightX + 3.5, y + 14.2);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.4);
        doc.setTextColor(75, 65, 58);
        doc.text(`Branch: Gambella Main Branch, Gonder Sefer`, rightX + 3.5, y + 18);
        doc.text(`Tel: ${companyPhone}   |   Email: ${companyEmail}`, rightX + 3.5, y + 21.5);
        doc.text(`Staff: ${emp.full_name} (${emp.position})`, rightX + 3.5, y + 25);
        doc.text(`Issued: ${issueDate}   |   Expires: ${expiryDate} (2 Years)`, rightX + 3.5, y + 28.5);
        doc.text(`Authorized By: Sisay Dejene (Owner / Managing Director)`, rightX + 3.5, y + 32);

        // QR Code on Back
        const qrUrl =
          qrMap[emp.id] ||
          (await QRCode.toDataURL(`${companyTitle} | ${emp.emp_code} | ${emp.full_name} | Exp:${expiryDate}`, {
            width: 120,
            margin: 1,
          }));
        doc.addImage(qrUrl, 'PNG', rightX + cardW - 19.5, y + 12, 16, 16);

        // Lost & Found Notice Box
        doc.setFillColor(254, 242, 242);
        doc.setDrawColor(185, 28, 28);
        doc.setLineWidth(0.35);
        doc.roundedRect(rightX + 3.5, y + 35, cardW - 7, 15.5, 1.5, 1.5, 'FD');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.8);
        doc.setTextColor(185, 28, 28);
        doc.text('LOST & FOUND NOTICE:', rightX + 5.5, y + 39.2);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.4);
        doc.setTextColor(31, 23, 19);
        const noticeLines = doc.splitTextToSize(
          'If this ID card is found lost, please report it to FIKIR Bakery & Pastry, Gambella Main Branch, Gonder Sefer.',
          cardW - 11
        );
        doc.text(noticeLines, rightX + 5.5, y + 43.2);
      }

      const fileName =
        targets.length === 1
          ? `FIKIR_Staff_ID_${targets[0].emp_code}.pdf`
          : `FIKIR_All_Staff_IDs_${targets.length}.pdf`;
      doc.save(fileName);
    } finally {
      setPdfBusy(false);
    }
  };

  const getBranchDisplay = (emp: any) => {
    const matched = branches.find((b) => b.id === emp.branch_id);
    return emp.branch_name || matched?.name || 'FBP Gonder Sefer (Gambella Main Branch)';
  };

  const companyName = shopInfo.companyName || 'FIKIR Bakery & Pastry';
  const companyPhone = shopInfo.phone || '+251 47 551 4210';
  const companyEmail = shopInfo.email || 'info@fikirbakery.com';
  const companyTin = shopInfo.tin || '0049182736';

  const renderCardPair = (emp: any, compact = false) => {
    const initials = getInitials(emp.full_name);
    const qrSrc = qrMap[emp.id];
    const branchDisplay = getBranchDisplay(emp);

    return (
      <div
        key={emp.id}
        className={`grid grid-cols-1 xl:grid-cols-2 gap-4 items-stretch ${compact ? 'break-inside-avoid' : ''}`}
      >
        {/* FRONT OF STAFF ID */}
        <div className="bg-[#FFFDF9] border-2 border-[#B47B2B] rounded-2xl overflow-hidden shadow-sm flex flex-col justify-between min-h-[248px]">
          {/* Company Header */}
          <div className="bg-gradient-to-r from-[#4A2C1D] via-[#5C3623] to-[#4A2C1D] text-white px-4 py-3 border-b-4 border-[#B47B2B]">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-[#B47B2B] text-white font-display font-bold text-base flex items-center justify-center shrink-0 shadow-inner">
                  FB
                </div>
                <div className="min-w-0">
                  <div className="font-display text-sm font-bold tracking-wide text-[#FFF8EE] truncate">
                    {companyName}
                  </div>
                  <div className="text-[11px] text-[#F5D69B] truncate">
                    ፍቅር ዳቦ እና ፓስትሪ · Gambella Main Branch (Gonder Sefer)
                  </div>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded bg-white/15 text-[10px] font-bold tracking-wider uppercase text-[#FFF8EE] shrink-0">
                {t('ID FRONT')}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-[#E8DFD5]">
              <span className="inline-flex items-center gap-1">
                <Phone className="w-2.5 h-2.5 text-[#E5B966]" /> {companyPhone}
              </span>
              <span className="inline-flex items-center gap-1">
                <Mail className="w-2.5 h-2.5 text-[#E5B966]" /> {companyEmail}
              </span>
            </div>
          </div>

          {/* Employee Identity Body */}
          <div className="p-4 flex gap-3.5 items-start flex-1">
            <div className="shrink-0 space-y-1.5 text-center">
              {emp.photo_url ? (
                <img
                  src={emp.photo_url}
                  alt={emp.full_name}
                  referrerPolicy="no-referrer"
                  className="w-20 h-24 rounded-xl object-cover border-2 border-[#D6CEC3] bg-[#F4EFE8]"
                />
              ) : (
                <div className="w-20 h-24 rounded-xl bg-gradient-to-br from-[#F4EFE8] to-[#E8DCCB] border-2 border-[#D6CEC3] flex flex-col items-center justify-center text-[#4A2C1D]">
                  <span className="text-xl font-bold tracking-tight">{initials}</span>
                  <span className="text-[9px] uppercase tracking-wider text-[#8C7A6B] mt-0.5">Staff Photo</span>
                </div>
              )}
              <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#DCFCE7] text-[#15803D] text-[9px] font-bold">
                <BadgeCheck className="w-2.5 h-2.5" /> {emp.status || 'Active'}
              </div>
            </div>

            <div className="min-w-0 flex-1 space-y-1.5">
              <div>
                <div className="text-sm font-bold text-[#1F1713] leading-tight truncate">{emp.full_name}</div>
                {emp.full_name_am && (
                  <div className="text-xs font-medium text-[#6B5E53] truncate">{emp.full_name_am}</div>
                )}
              </div>

              <div className="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#FEF6E8] border border-[#F2D59B] text-xs font-semibold text-[#8A5A17]">
                <span>{emp.position}</span>
                {emp.position_am && <span className="text-[11px] font-normal">({emp.position_am})</span>}
              </div>

              <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] pt-1">
                <div>
                  <span className="text-[#6B5E53]">{t('Staff Code')}: </span>
                  <span className="font-mono-num font-bold text-[#1F1713]">{emp.emp_code}</span>
                </div>
                <div>
                  <span className="text-[#6B5E53]">{t('ID No')}: </span>
                  <span className="font-mono-num font-semibold text-[#1F1713]">{emp.id_number || emp.emp_code}</span>
                </div>
                <div className="col-span-2 truncate">
                  <span className="text-[#6B5E53]">{t('Department')}: </span>
                  <span className="font-medium text-[#1F1713]">{emp.department_name}</span>
                </div>
                <div className="col-span-2 truncate">
                  <span className="text-[#6B5E53]">{t('Branch')}: </span>
                  <span className="font-medium text-[#1F1713]">{branchDisplay}</span>
                </div>
              </div>

              <div className="pt-1.5 border-t border-dashed border-[#E2D8CA] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-num">
                <span className="text-[#1F1713]">
                  <strong className="text-[#6B5E53] font-sans">{t('Issued')}:</strong> {issueDate}
                </span>
                <span className="text-[#B91C1C] font-bold">
                  <strong className="font-sans">{t('Expires (2 Yrs)')}:</strong> {expiryDate}
                </span>
              </div>
            </div>
          </div>

          {/* Front Barcode Footer */}
          <div className="bg-[#F4EFE8] px-3 py-1.5 border-t border-[#E2D8CA] flex items-center justify-between gap-2">
            <div className="text-[10px] font-semibold text-[#4A2C1D] uppercase tracking-wider">
              Official Staff ID · Valid 2 Years
            </div>
            <div className="bg-white px-1.5 py-0.5 rounded border border-[#E2D8CA] max-w-[165px] overflow-hidden">
              <BarcodeSvg value={emp.emp_code} format="CODE128" height={20} width={1.1} />
            </div>
          </div>
        </div>

        {/* BACK OF STAFF ID */}
        <div className="bg-[#FFFDF9] border-2 border-[#B47B2B] rounded-2xl overflow-hidden shadow-sm flex flex-col justify-between min-h-[248px]">
          <div className="bg-[#4A2C1D] text-white px-4 py-2.5 border-b-2 border-[#B47B2B] flex items-center justify-between">
            <div className="flex items-center gap-2 min-w-0">
              <Building2 className="w-4 h-4 text-[#E5B966] shrink-0" />
              <span className="text-xs font-bold tracking-wide truncate">
                {companyName} · {t('Company Details & Verification')}
              </span>
            </div>
            <span className="px-2 py-0.5 rounded bg-white/15 text-[10px] font-bold tracking-wider uppercase text-[#FFF8EE] shrink-0">
              {t('ID BACK')}
            </span>
          </div>

          <div className="p-4 space-y-3 flex-1 flex flex-col justify-between">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1.5 text-[11px] text-[#1F1713] flex-1 min-w-0">
                <div className="font-bold text-[#4A2C1D] text-xs">{companyName} (TIN: {companyTin})</div>
                <div className="flex items-start gap-1.5 text-[#5C4F44]">
                  <MapPin className="w-3.5 h-3.5 text-[#B47B2B] shrink-0 mt-0.5" />
                  <span>Gambella Main Branch, Gonder Sefer, Gambella, Ethiopia</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#5C4F44]">
                  <span className="inline-flex items-center gap-1">
                    <Phone className="w-3 h-3 text-[#B47B2B]" /> {companyPhone}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Mail className="w-3 h-3 text-[#B47B2B]" /> {companyEmail}
                  </span>
                </div>
                <div className="pt-1 text-[11px] font-mono-num flex flex-wrap gap-x-4 gap-y-0.5">
                  <span>
                    <strong className="font-sans text-[#6B5E53]">{t('Holder')}:</strong> {emp.full_name}
                  </span>
                  <span>
                    <strong className="font-sans text-[#6B5E53]">{t('Position')}:</strong> {emp.position}
                  </span>
                </div>
                <div className="text-[11px] font-mono-num flex flex-wrap gap-x-4 gap-y-0.5">
                  <span>
                    <strong className="font-sans text-[#6B5E53]">{t('Issue Date')}:</strong> {issueDate}
                  </span>
                  <span className="text-[#B91C1C] font-bold">
                    <strong className="font-sans">{t('Expiry Date (2 Years)')}:</strong> {expiryDate}
                  </span>
                </div>
              </div>

              <div className="shrink-0 bg-white border border-[#E2D8CA] rounded-xl p-1.5 text-center">
                {qrSrc ? (
                  <img src={qrSrc} alt={`QR ${emp.emp_code}`} className="w-16 h-16" />
                ) : (
                  <div className="w-16 h-16 bg-[#F4EFE8] flex items-center justify-center text-[10px] text-[#6B5E53]">
                    QR
                  </div>
                )}
                <div className="text-[9px] font-mono-num text-[#6B5E53] mt-0.5">{emp.emp_code}</div>
              </div>
            </div>

            {/* Mandatory Lost & Found Return Notice */}
            <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-xl p-2.5 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-[#B91C1C] shrink-0 mt-0.5" />
              <div className="text-[11px] leading-snug space-y-0.5">
                <div className="font-bold text-[#991B1B] uppercase tracking-wide text-[10px]">
                  {t('Lost & Found Notice')}
                </div>
                <p className="text-[#1F1713] font-medium">
                  If this ID card is found lost, please report it to{' '}
                  <strong className="text-[#4A2C1D]">FIKIR Bakery &amp; Pastry, Gambella Main Branch, Gonder Sefer</strong>.
                </p>
                <p className="text-[#5C4F44] text-[10.5px]">
                  ይህ መታወቂያ ተጥሎ ከተገኘ እባክዎን ለ<strong>ፍቅር ዳቦ እና ፓስትሪ ጋምቤላ ዋና ቅርንጫፍ (ጎንደር ሰፈር)</strong> ያሳውቁ።
                </p>
              </div>
            </div>
          </div>

          <div className="bg-[#F4EFE8] px-4 py-1.5 border-t border-[#E2D8CA] flex items-center justify-between text-[10px] text-[#5C4F44]">
            <span>Authorized: <strong className="text-[#1F1713]">Sisay Dejene</strong> (Owner)</span>
            <span>Property of {companyName}</span>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5 space-y-4">
      {/* Section Header & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F1ECE4] dark:border-[#2A201A] pb-4">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-[#4A2C1D] dark:bg-[#B47B2B] text-white flex items-center justify-center shrink-0">
            <CreditCard className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
              {t('Staff ID Card Generation (Front & Back)')}
            </h2>
            <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
              {t('Generate, preview, print, or export 2-year Staff ID cards for all')} {employees.length} {t('employees')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-[#E8E2D9] dark:border-[#332720] p-0.5 bg-[#FAF8F5] dark:bg-[#140F0D]">
            <button
              type="button"
              onClick={() => setViewMode('single')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                viewMode === 'single'
                  ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                  : 'text-[#6B5E53] dark:text-[#B5A89B]'
              }`}
            >
              {t('Single Staff Preview')}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('all')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors inline-flex items-center gap-1 ${
                viewMode === 'all'
                  ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                  : 'text-[#6B5E53] dark:text-[#B5A89B]'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              {t('All Filtered Staff')} ({filteredEmployees.length})
            </button>
          </div>

          <button
            type="button"
            onClick={downloadIdCardsPdf}
            disabled={pdfBusy || cardsToRender.length === 0}
            className="px-3 py-2 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5 text-[#B47B2B]" />
            <span>{pdfBusy ? t('Generating PDF...') : t('Download ID PDF')}</span>
          </button>

          <button
            type="button"
            onClick={() => setPrintOpen(true)}
            disabled={cardsToRender.length === 0}
            className="px-3.5 py-2 text-xs font-semibold bg-[#4A2C1D] dark:bg-[#B47B2B] hover:bg-[#382115] dark:hover:bg-[#9C6820] text-white rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>{t('Print ID Preview / Select Printer')}</span>
          </button>
        </div>
      </div>

      {/* Filters & 2-Year Issue/Expiry Controls */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3 bg-[#FAF8F5] dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3.5 text-xs">
        <div>
          <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">
            {t('Filter Department')}
          </label>
          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="w-full px-3 py-2 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
          >
            <option value="all">{t('All Departments')} ({employees.length})</option>
            {departments.map((d) => (
              <option key={d.id} value={String(d.id)}>
                {lang === 'am' && d.name_am ? d.name_am : d.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">
            {t('Search Employee')}
          </label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#6B5E53] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('Name, Amharic, code, position...')}
              className="w-full pl-8 pr-3 py-2 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
            />
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">
            {t('Select Staff Member')} ({filteredEmployees.length})
          </label>
          <select
            aria-label="Select Employee for Staff ID"
            value={selectedEmployee ? String(selectedEmployee.id) : ''}
            onChange={(e) => {
              setSelectedEmpId(e.target.value);
              setViewMode('single');
            }}
            className="w-full px-3 py-2 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-medium"
          >
            {filteredEmployees.map((emp) => (
              <option key={emp.id} value={String(emp.id)}>
                {emp.emp_code} · {lang === 'am' && emp.full_name_am ? emp.full_name_am : emp.full_name} ({emp.position})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">
            {t('ID Issue Date')}
          </label>
          <input
            type="date"
            value={issueDate}
            onChange={(e) => handleIssueDateChange(e.target.value)}
            className="w-full px-3 py-2 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[#B91C1C] dark:text-[#FCA5A5] mb-1">
            {t('Expiry Date (2 Years Validity)')}
          </label>
          <input
            type="date"
            value={expiryDate}
            onChange={(e) => setExpiryDate(e.target.value)}
            className="w-full px-3 py-2 bg-white dark:bg-[#1B1512] border border-[#FECACA] dark:border-[#7F1D1D] rounded-lg font-mono-num font-semibold text-[#B91C1C] dark:text-[#FCA5A5]"
          />
        </div>
      </div>

      {/* Quick Staff Directory Selector Chips + Live Front/Back Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)] gap-4 items-start">
        {/* Scrollable Employee List */}
        <div className="border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-hidden bg-[#FAF8F5] dark:bg-[#140F0D]">
          <div className="px-3.5 py-2.5 bg-[#F4EFE8] dark:bg-[#241C17] border-b border-[#E8E2D9] dark:border-[#332720] text-xs font-semibold text-[#4A2C1D] dark:text-[#E5B966] flex items-center justify-between">
            <span>{t('All Employees')}</span>
            <span className="font-mono-num">{filteredEmployees.length}</span>
          </div>
          <div className="max-h-[420px] overflow-y-auto divide-y divide-[#EDE6DC] dark:divide-[#2A201A]">
            {filteredEmployees.map((emp) => {
              const active = viewMode === 'single' && selectedEmployee?.id === emp.id;
              return (
                <button
                  key={emp.id}
                  type="button"
                  onClick={() => {
                    setSelectedEmpId(String(emp.id));
                    setViewMode('single');
                  }}
                  className={`w-full text-left px-3 py-2.5 text-xs transition-colors flex items-center gap-2.5 ${
                    active
                      ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                      : 'hover:bg-white dark:hover:bg-[#1B1512] text-[#1F1713] dark:text-[#F5EFE6]'
                  }`}
                >
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center text-[11px] font-bold shrink-0 overflow-hidden ${
                      active ? 'bg-white/20 text-white' : 'bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966]'
                    }`}
                  >
                    {emp.photo_url ? (
                      <img src={emp.photo_url} alt={emp.full_name} className="w-full h-full object-cover" />
                    ) : (
                      getInitials(emp.full_name)
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold truncate">
                      {lang === 'am' && emp.full_name_am ? emp.full_name_am : emp.full_name}
                    </div>
                    <div className={`text-[10px] truncate ${active ? 'text-white/85' : 'text-[#6B5E53] dark:text-[#B5A89B]'}`}>
                      {emp.emp_code} · {lang === 'am' && emp.position_am ? emp.position_am : emp.position}
                    </div>
                  </div>
                </button>
              );
            })}
            {filteredEmployees.length === 0 && (
              <div className="p-4 text-center text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                {t('No matching employees found.')}
              </div>
            )}
          </div>
        </div>

        {/* Live Front & Back Preview Area */}
        <div className="space-y-4">
          {cardsToRender.length === 0 ? (
            <div className="p-10 text-center border border-dashed border-[#D6CEC3] dark:border-[#332720] rounded-xl text-xs text-[#6B5E53] dark:text-[#B5A89B]">
              {t('Select an employee to preview Front and Back Staff ID cards.')}
            </div>
          ) : (
            <div className="space-y-5 max-h-[680px] overflow-y-auto pr-1">
              {cardsToRender.map((emp) => renderCardPair(emp, true))}
            </div>
          )}
        </div>
      </div>

      {/* Printable Preview & Connected Printer Selection Modal */}
      {printOpen &&
        createPortal(
          <div className="report-print-portal fixed inset-0 bg-black/65 z-50 flex items-center justify-center p-4">
            <div className="report-print-dialog bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
              <div className="report-print-chrome px-5 py-3.5 border-b border-[#E8E2D9] dark:border-[#332720] bg-[#FAF8F5] dark:bg-[#241C17] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                    {t('Print Preview & Printer Selection')} — {t('Staff ID Cards')} ({cardsToRender.length})
                  </h3>
                  <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                    {t('Inspect the live layout below, choose a connected printer, and send to print')}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={downloadIdCardsPdf}
                    disabled={pdfBusy}
                    className="px-3 py-1.5 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] bg-white dark:bg-[#1B1512] rounded-lg inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-[#B47B2B]" /> {t('Download ID PDF')}
                  </button>
                  <button
                    type="button"
                    onClick={executePrintCards}
                    className="px-4 py-1.5 text-xs font-semibold bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg inline-flex items-center gap-1.5"
                  >
                    <Printer className="w-3.5 h-3.5" /> {t('Print Report')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrintOpen(false)}
                    className="p-1.5 text-[#6B5E53] hover:text-[#1F1713] dark:text-[#B5A89B]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Printer Selection Bar */}
              <div className="report-print-chrome px-5 py-3 border-b border-[#E8E2D9] dark:border-[#332720] flex flex-wrap items-center justify-between gap-2 text-xs bg-white dark:bg-[#1B1512]">
                <div className="flex flex-wrap items-center gap-2 flex-1">
                  <span className="font-semibold text-[#4A2C1D] dark:text-[#E5B966]">{t('Detected Connected Printers')}:</span>
                  <select
                    value={selectedPrinterId}
                    onChange={(e) => setSelectedPrinterId(e.target.value)}
                    className="px-3 py-1.5 border border-[#E8E2D9] dark:border-[#332720] rounded-lg bg-[#FAF8F5] dark:bg-[#241C17] min-w-[260px]"
                  >
                    {printers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.status})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={scanConnectedPrinters}
                    disabled={scanningPrinters}
                    className="px-2.5 py-1.5 border border-[#E8E2D9] dark:border-[#332720] rounded-lg inline-flex items-center gap-1"
                  >
                    <RefreshCw className={`w-3 h-3 ${scanningPrinters ? 'animate-spin' : ''}`} /> {t('Detect Printers')}
                  </button>
                  {webUsbSupported && (
                    <button
                      type="button"
                      onClick={handlePairUsb}
                      className="px-2.5 py-1.5 border border-[#E8E2D9] dark:border-[#332720] rounded-lg inline-flex items-center gap-1"
                    >
                      <Usb className="w-3 h-3 text-[#B47B2B]" /> {t('Pair USB Printer')}
                    </button>
                  )}
                </div>
                {printStatus && <span className="text-[#15803D] dark:text-[#86EFAC] font-medium">{printStatus}</span>}
              </div>

              {/* Live Print Sheet */}
              <div className="report-print-scroll flex-1 overflow-y-auto p-6 bg-[#EAE4DB] dark:bg-[#120E0C]">
                <div id="report-print-sheet" className="bg-white text-[#1F1713] max-w-4xl mx-auto p-6 rounded-xl shadow space-y-5">
                  <div className="border-b border-[#E8E2D9] pb-3 flex items-center justify-between">
                    <div>
                      <div className="text-base font-bold text-[#4A2C1D]">{companyName} — Staff ID Cards</div>
                      <div className="text-xs text-[#6B5E53]">
                        Gambella Main Branch, Gonder Sefer · Issued: {issueDate} · Expires (2 Years): {expiryDate}
                      </div>
                    </div>
                    <div className="text-xs font-mono-num text-[#6B5E53]">{cardsToRender.length} Card(s)</div>
                  </div>
                  <div className="space-y-6">{cardsToRender.map((emp) => renderCardPair(emp, true))}</div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
