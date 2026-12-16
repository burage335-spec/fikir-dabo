import React, { useEffect, useRef, useState } from 'react';
import { BrowserCodeReader, BrowserMultiFormatOneDReader, type IScannerControls } from '@zxing/browser';
import { DecodeHintType } from '@zxing/library';
import { Camera, Keyboard, ScanBarcode, Upload, X, CheckCircle2, AlertCircle, RefreshCw, Search } from 'lucide-react';
import { usePreferences } from '../i18n.tsx';
import { formatETB } from '../types.ts';

interface ScanProduct {
  id: number;
  code: string;
  barcode: string;
  name: string;
  unit: string;
  selling_price: number;
  branch_stock: number;
  category_name?: string;
}

interface BarcodeScannerModalProps {
  open: boolean;
  products: ScanProduct[];
  onClose: () => void;
  onDetected: (barcodeOrCode: string) => { ok: boolean; product?: ScanProduct; message: string };
}

type ScannerMode = 'camera' | 'usb' | 'lookup';

function playScanBeep(success: boolean) {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = success ? 'sine' : 'triangle';
    osc.frequency.value = success ? 1040 : 340;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    setTimeout(() => {
      osc.stop();
      ctx.close().catch(() => {});
    }, success ? 95 : 160);
  } catch {
    // ignore audio block
  }
}

export function BarcodeScannerModal({ open, products, onClose, onDetected }: BarcodeScannerModalProps) {
  const { t } = usePreferences();
  const [mode, setMode] = useState<ScannerMode>('camera');
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [continuous, setContinuous] = useState(true);
  const [usbInput, setUsbInput] = useState('');
  const [lookupQuery, setLookupQuery] = useState('');
  const [lastFeedback, setLastFeedback] = useState<{ ok: boolean; code: string; text: string } | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const usbInputRef = useRef<HTMLInputElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const lastScanRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;
  const continuousRef = useRef(continuous);
  continuousRef.current = continuous;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const stopCamera = () => {
    try {
      controlsRef.current?.stop();
    } catch {
      // ignore stop errors
    }
    controlsRef.current = null;
    try {
      BrowserCodeReader.releaseAllStreams();
    } catch {
      // ignore release errors
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  const handleScanMatch = (rawCode: string, closeOnSuccess = false) => {
    const clean = rawCode.trim();
    if (!clean) return;
    const now = Date.now();
    if (lastScanRef.current.code === clean && now - lastScanRef.current.at < 1400) {
      return;
    }
    lastScanRef.current = { code: clean, at: now };

    const res = onDetectedRef.current(clean);
    playScanBeep(res.ok);
    setLastFeedback({ ok: res.ok, code: clean, text: res.message });
    if (res.ok && closeOnSuccess) {
      stopCamera();
      onCloseRef.current();
    }
  };

  const startCamera = async (preferredDeviceId?: string) => {
    stopCamera();
    setCameraError('');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError(t('Camera API is unavailable in this browser. Use USB 1D Scanner Gun or Upload Image instead.'));
      return;
    }
    const videoEl = videoRef.current;
    if (!videoEl) return;

    try {
      const hints = new Map<DecodeHintType, any>();
      hints.set(DecodeHintType.TRY_HARDER, true);
      const reader = new BrowserMultiFormatOneDReader(hints, {
        delayBetweenScanAttempts: 180,
        delayBetweenScanSuccess: 900,
      });

      const available = await BrowserCodeReader.listVideoInputDevices().catch(() => [] as MediaDeviceInfo[]);
      if (available.length > 0) {
        setDevices(available);
      }

      const targetId =
        preferredDeviceId ||
        selectedDeviceId ||
        available.find((d) => /back|rear|environment/i.test(d.label))?.deviceId ||
        available[0]?.deviceId ||
        undefined;

      if (targetId && !selectedDeviceId) {
        setSelectedDeviceId(targetId);
      }

      setCameraActive(true);
      const controls = await reader.decodeFromVideoDevice(targetId, videoEl, (result) => {
        if (result) {
          handleScanMatch(result.getText(), !continuousRef.current);
        }
      });
      controlsRef.current = controls;
    } catch (err: any) {
      setCameraActive(false);
      const msg = err?.message || '';
      if (/Permission|NotAllowed/i.test(msg)) {
        setCameraError(t('Camera permission was blocked. Allow camera access or switch to USB / Handheld 1D Scanner.'));
      } else if (/NotFound|Requested device not found/i.test(msg)) {
        setCameraError(t('No camera detected on this device. Connect a webcam or use USB / Handheld 1D Scanner.'));
      } else {
        setCameraError(msg || t('Unable to start camera 1D scanner. Use USB / Handheld 1D Scanner or image upload.'));
      }
    }
  };

  useEffect(() => {
    if (!open) {
      stopCamera();
      setLastFeedback(null);
      setCameraError('');
      return;
    }
    if (mode === 'camera') {
      const timer = setTimeout(() => {
        startCamera(selectedDeviceId || undefined);
      }, 60);
      return () => {
        clearTimeout(timer);
        stopCamera();
      };
    }
    stopCamera();
    if (mode === 'usb') {
      const timer = setTimeout(() => usbInputRef.current?.focus(), 60);
      return () => clearTimeout(timer);
    }
  }, [open, mode, selectedDeviceId]);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  const handleImageFile = async (file: File) => {
    const url = URL.createObjectURL(file);
    try {
      const hints = new Map<DecodeHintType, any>();
      hints.set(DecodeHintType.TRY_HARDER, true);
      const reader = new BrowserMultiFormatOneDReader(hints);
      const result = await reader.decodeFromImageUrl(url);
      handleScanMatch(result.getText(), false);
    } catch {
      playScanBeep(false);
      setLastFeedback({
        ok: false,
        code: file.name,
        text: t('No readable 1D barcode (EAN-13 / Code-128 / UPC / Code-39) found in this image.'),
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const handleUsbSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!usbInput.trim()) return;
    handleScanMatch(usbInput, false);
    setUsbInput('');
    usbInputRef.current?.focus();
  };

  if (!open) return null;

  const filteredLookup = products.filter((p) => {
    const q = lookupQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      p.code.toLowerCase().includes(q) ||
      p.barcode.toLowerCase().includes(q)
    );
  });

  return (
    <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4 no-print">
      <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl w-full max-w-2xl overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#E8E2D9] dark:border-[#332720] flex items-center justify-between bg-[#FAF8F5] dark:bg-[#241C17]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#4A2C1D] dark:bg-[#B47B2B] text-white flex items-center justify-center">
              <ScanBarcode className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                {t('1D Barcode Scanner (EAN-13 / Code-128 / UPC)')}
              </h3>
              <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                {t('Scan product labels via camera, USB 1D laser scanner gun, or barcode image')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label="Close 1D Barcode Scanner"
            className="p-1.5 rounded-lg text-[#6B5E53] hover:text-[#1F1713] dark:text-[#B5A89B] dark:hover:text-[#F5EFE6] hover:bg-[#E8E2D9]/50 dark:hover:bg-[#332720]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher Tabs */}
        <div className="px-5 pt-3 flex flex-wrap gap-2 border-b border-[#F1ECE4] dark:border-[#2A201A] pb-3">
          <button
            type="button"
            onClick={() => setMode('camera')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              mode === 'camera'
                ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                : 'bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] text-[#1F1713] dark:text-[#F5EFE6]'
            }`}
          >
            <Camera className="w-3.5 h-3.5" />
            {t('Camera 1D Scanner')}
          </button>
          <button
            type="button"
            onClick={() => setMode('usb')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              mode === 'usb'
                ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                : 'bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] text-[#1F1713] dark:text-[#F5EFE6]'
            }`}
          >
            <Keyboard className="w-3.5 h-3.5" />
            {t('USB / Handheld 1D Gun')}
          </button>
          <button
            type="button"
            onClick={() => setMode('lookup')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              mode === 'lookup'
                ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                : 'bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] text-[#1F1713] dark:text-[#F5EFE6]'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            {t('Image Scan & 1D Lookup')}
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Feedback Banner */}
          {lastFeedback && (
            <div
              className={`px-3.5 py-2.5 rounded-lg text-xs border flex items-center justify-between gap-2 ${
                lastFeedback.ok
                  ? 'bg-[#F0FDF4] dark:bg-[#112618] border-[#BBF7D0] dark:border-[#166534] text-[#15803D] dark:text-[#86EFAC]'
                  : 'bg-[#FEF2F2] dark:bg-[#2B1414] border-[#FECACA] dark:border-[#7F1D1D] text-[#B91C1C] dark:text-[#FCA5A5]'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {lastFeedback.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span className="truncate">
                  <strong className="font-mono-num mr-1.5">[{lastFeedback.code}]</strong>
                  {lastFeedback.text}
                </span>
              </div>
              <button type="button" onClick={() => setLastFeedback(null)} className="shrink-0">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Camera 1D Scanner */}
          {mode === 'camera' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  {devices.length > 0 && (
                    <select
                      aria-label="Select Camera"
                      value={selectedDeviceId}
                      onChange={(e) => setSelectedDeviceId(e.target.value)}
                      className="px-2.5 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg max-w-[230px]"
                    >
                      {devices.map((d, idx) => (
                        <option key={d.deviceId || idx} value={d.deviceId}>
                          {d.label || `Camera ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={() => startCamera(selectedDeviceId || undefined)}
                    className="px-2.5 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1"
                  >
                    <RefreshCw className="w-3 h-3" /> {t('Restart Camera')}
                  </button>
                </div>

                <label className="inline-flex items-center gap-1.5 text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                  <input
                    type="checkbox"
                    checked={continuous}
                    onChange={(e) => setContinuous(e.target.checked)}
                    className="accent-[#4A2C1D]"
                  />
                  {t('Keep scanner open for multiple items')}
                </label>
              </div>

              <div className="relative rounded-xl overflow-hidden bg-[#140F0D] border border-[#332720] aspect-[16/9] flex items-center justify-center">
                <video
                  ref={videoRef}
                  muted
                  playsInline
                  className="w-full h-full object-cover"
                />
                {/* 1D Linear Laser Reticle Overlay */}
                {cameraActive && !cameraError && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="w-4/5 max-w-md h-28 border-2 border-[#D9A441]/80 rounded-lg relative bg-black/10">
                      <div className="absolute inset-x-3 top-1/2 -translate-y-1/2 h-0.5 bg-[#EF4444] shadow-[0_0_8px_#EF4444]" />
                      <div className="absolute -bottom-6 inset-x-0 text-center text-[11px] text-white/90 font-medium drop-shadow">
                        {t('Align 1D barcode horizontally across the red laser line')}
                      </div>
                    </div>
                  </div>
                )}

                {cameraError && (
                  <div className="absolute inset-0 bg-[#1B1512]/95 flex flex-col items-center justify-center p-6 text-center space-y-3">
                    <AlertCircle className="w-8 h-8 text-[#D9A441]" />
                    <p className="text-xs text-[#F5EFE6] max-w-md leading-relaxed">{cameraError}</p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => setMode('usb')}
                        className="px-3 py-1.5 text-xs bg-[#B47B2B] text-white rounded-lg font-medium"
                      >
                        {t('Use USB 1D Laser Scanner')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode('lookup')}
                        className="px-3 py-1.5 text-xs border border-[#4A3A30] text-[#F5EFE6] rounded-lg"
                      >
                        {t('Upload Barcode Image / Lookup')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* USB / Bluetooth HID 1D Scanner Gun Mode */}
          {mode === 'usb' && (
            <form onSubmit={handleUsbSubmit} className="space-y-3">
              <div className="p-4 rounded-xl bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] space-y-2.5">
                <div className="text-xs font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                  {t('1D USB / Bluetooth Barcode Scanner Ready')}
                </div>
                <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                  {t('Point your 1D laser/CCD scanner at any EAN-13, EAN-8, UPC, or Code-128 label, or type the barcode digits below and press Enter.')}
                </p>
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <ScanBarcode className="w-4 h-4 text-[#B47B2B] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      ref={usbInputRef}
                      type="text"
                      value={usbInput}
                      onChange={(e) => setUsbInput(e.target.value)}
                      placeholder={t('Scan 1D barcode here (auto-submits on Enter)...')}
                      className="w-full pl-9 pr-3 py-2.5 text-sm bg-white dark:bg-[#1B1512] border border-[#B47B2B]/60 rounded-lg focus:outline-none focus:border-[#B47B2B] font-mono-num"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-4 py-2.5 text-xs font-semibold bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg"
                  >
                    {t('Add Item')}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Image File 1D Decode & Quick Catalog 1D Barcodes */}
          {mode === 'lookup' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720]">
                <div className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                  {t('Decode a 1D barcode from a photo or screenshot, or pick from active catalog barcodes below:')}
                </div>
                <label className="cursor-pointer px-3 py-1.5 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg inline-flex items-center gap-1.5 shrink-0">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{t('Upload Barcode Image')}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleImageFile(f);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6B5E53] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={lookupQuery}
                  onChange={(e) => setLookupQuery(e.target.value)}
                  placeholder={t('Filter by product name, SKU, or 1D EAN-13 barcode...')}
                  className="w-full pl-8 pr-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                />
              </div>

              <div className="max-h-56 overflow-y-auto divide-y divide-[#F1ECE4] dark:divide-[#2A201A] border border-[#E8E2D9] dark:border-[#332720] rounded-xl">
                {filteredLookup.map((p) => (
                  <div key={p.id} className="px-3.5 py-2 flex items-center justify-between gap-3 text-xs hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                    <div className="min-w-0">
                      <div className="font-semibold text-[#1F1713] dark:text-[#F5EFE6] truncate">{t(p.name)}</div>
                      <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] font-mono-num">
                        EAN-13: {p.barcode} · {p.code} · {formatETB(p.selling_price)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleScanMatch(p.barcode, false)}
                      className="px-3 py-1 text-[11px] font-semibold bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg shrink-0"
                    >
                      + {t('Add')}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#E8E2D9] dark:border-[#332720] bg-[#FAF8F5] dark:bg-[#241C17] flex items-center justify-between text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
          <span>{t('Supported 1D formats: EAN-13, EAN-8, Code-128, Code-39, UPC-A, UPC-E')}</span>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="px-3.5 py-1.5 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] bg-white dark:bg-[#1B1512] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg"
          >
            {t('Done')}
          </button>
        </div>
      </div>
    </div>
  );
}
