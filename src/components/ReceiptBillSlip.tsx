import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Printer, QrCode } from 'lucide-react';
import { usePreferences } from '../i18n.tsx';
import { formatETB } from '../types.ts';

export interface BillSlipItem {
  name: string;
  qty: number;
  unit: string;
  unitPrice: number;
  lineTotal: number;
}

export interface BillSlipData {
  receiptNo: string;
  status: 'Draft' | 'Completed' | 'Returned';
  branchName: string;
  cashierName: string;
  customerName: string;
  timestamp: string;
  paymentMethod: string;
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
  items: BillSlipItem[];
  splitDetails?: { cash?: number; digital?: number } | null;
}

interface ReceiptBillSlipProps {
  slip: BillSlipData | null;
  onPrint?: () => void;
  compact?: boolean;
}

export function normalizeTransactionToSlip(
  tx: any,
  opts?: { branchName?: string; cashierName?: string; customerName?: string }
): BillSlipData {
  let splitDetails: { cash?: number; digital?: number } | null = null;
  if (tx.payment_details) {
    try {
      const parsed = typeof tx.payment_details === 'string' ? JSON.parse(tx.payment_details) : tx.payment_details;
      if (parsed && (parsed.cash !== undefined || parsed.digital !== undefined)) {
        splitDetails = { cash: Number(parsed.cash || 0), digital: Number(parsed.digital || 0) };
      }
    } catch {
      splitDetails = null;
    }
  }

  const rawItems = Array.isArray(tx.items) ? tx.items : [];
  const items: BillSlipItem[] = rawItems.map((it: any) => ({
    name: it.name || it.product_name || 'Item',
    qty: Number(it.qty || 0),
    unit: it.unit || 'pcs',
    unitPrice: Number(it.unitPrice ?? it.unit_price ?? 0),
    lineTotal: Number(it.lineTotal ?? it.line_total ?? 0),
  }));

  return {
    receiptNo: tx.receipt_no || 'PENDING',
    status: tx.status === 'Returned' ? 'Returned' : 'Completed',
    branchName: tx.branch_name || opts?.branchName || 'Gambella',
    cashierName: tx.cashier_name || opts?.cashierName || 'Cashier',
    customerName: tx.customer_name || opts?.customerName || 'Walk-in Guest',
    timestamp: tx.created_at || new Date().toLocaleString(),
    paymentMethod: tx.payment_method || 'Cash',
    subtotal: Number(tx.subtotal || 0),
    discountAmount: Number(tx.discount_amount || 0),
    taxAmount: Number(tx.tax_amount || 0),
    totalAmount: Number(tx.total_amount || 0),
    items,
    splitDetails,
  };
}

export function ReceiptBillSlip({ slip, onPrint, compact = false }: ReceiptBillSlipProps) {
  const { t } = usePreferences();
  const [qrUrl, setQrUrl] = useState<string>('');

  const qrPayload = slip
    ? [
        'FIKIR BAKERY & PASTRY',
        'TIN:0049182736',
        `RCP:${slip.receiptNo}`,
        `STAT:${slip.status}`,
        `BR:${slip.branchName}`,
        `CASHIER:${slip.cashierName}`,
        `DT:${slip.timestamp}`,
        `SUB:${slip.subtotal.toFixed(2)}`,
        `DISC:${slip.discountAmount.toFixed(2)}`,
        `VAT:${slip.taxAmount.toFixed(2)}`,
        `TOT:${slip.totalAmount.toFixed(2)} ETB`,
        `PAY:${slip.paymentMethod}`,
      ].join(' | ')
    : '';

  useEffect(() => {
    let active = true;
    if (!qrPayload) {
      setQrUrl('');
      return;
    }
    QRCode.toDataURL(qrPayload, {
      width: 176,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#1F1713',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) setQrUrl(url);
      })
      .catch(() => {
        if (active) setQrUrl('');
      });
    return () => {
      active = false;
    };
  }, [qrPayload]);

  if (!slip) {
    return (
      <div className="bg-white dark:bg-[#1B1512] border border-dashed border-[#D6CEC3] dark:border-[#3A2C24] rounded-xl p-6 text-center space-y-2">
        <QrCode className="w-7 h-7 text-[#B8ACA0] dark:text-[#8E7F72] mx-auto" />
        <div className="text-xs font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('No Bill Slip Selected')}</div>
        <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
          Add items to preview a live bill slip or complete a sale to print a verified receipt with QR code.
        </p>
      </div>
    );
  }

  const statusTone =
    slip.status === 'Completed'
      ? 'text-[#15803D]'
      : slip.status === 'Returned'
      ? 'text-[#B91C1C]'
      : 'text-[#B45309]';

  const statusLabel =
    slip.status === 'Draft' ? t('Live Draft Bill') : slip.status === 'Returned' ? t('Returned Receipt') : t('Official Receipt');

  return (
    <div className="receipt-print-area bg-white border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-hidden text-[#1F1713]">
      <div className={`${compact ? 'p-3.5' : 'p-4'} space-y-3 text-xs`}>
        {/* Store Header */}
        <div className="text-center space-y-0.5 pb-2.5 border-b border-dashed border-[#D6CEC3]">
          <div className="font-display font-bold text-base tracking-tight text-[#1F1713]">
            FIKIR BAKERY &amp; PASTRY
          </div>
          <div className="text-[11px] text-[#6B5E53]">
            TIN: 0049182736 · {slip.branchName}
          </div>
          <div className={`text-[11px] font-semibold pt-1 ${statusTone}`}>
            {statusLabel} · <span className="font-mono-num">{slip.receiptNo}</span>
          </div>
        </div>

        {/* Receipt Meta */}
        <div className="space-y-1 text-[11px] text-[#6B5E53] pb-2 border-b border-dashed border-[#D6CEC3]">
          <div className="flex justify-between gap-2">
            <span>{t('Date')}</span>
            <span className="font-mono-num text-[#1F1713] text-right">{slip.timestamp}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span>{t('Cashier')}</span>
            <span className="text-[#1F1713] truncate text-right">{slip.cashierName}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span>{t('Customer')}</span>
            <span className="text-[#1F1713] truncate text-right">{slip.customerName}</span>
          </div>
        </div>

        {/* Line Items */}
        <div className="space-y-1.5 pb-2.5 border-b border-dashed border-[#D6CEC3]">
          <div className="flex justify-between text-[10px] font-semibold text-[#6B5E53] uppercase tracking-wider">
            <span>Item / Qty</span>
            <span>{t('Amount')}</span>
          </div>
          {slip.items.length === 0 ? (
            <div className="py-3 text-center text-[11px] text-[#6B5E53]">No line items</div>
          ) : (
            slip.items.map((it, idx) => (
              <div key={idx} className="flex items-start justify-between gap-2 leading-tight">
                <div className="min-w-0 flex-1">
                  <div className="text-[#1F1713] font-medium truncate">{it.name}</div>
                  <div className="text-[10px] text-[#6B5E53] font-mono-num">
                    {it.qty} {it.unit} × {it.unitPrice.toLocaleString()}
                  </div>
                </div>
                <div className="font-mono-num text-[#1F1713] font-medium whitespace-nowrap">
                  {it.lineTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Totals */}
        <div className="space-y-1 font-mono-num text-[11px] pb-2.5 border-b border-dashed border-[#D6CEC3]">
          <div className="flex justify-between text-[#6B5E53]">
            <span className="font-sans">{t('Subtotal')}</span>
            <span>{formatETB(slip.subtotal)}</span>
          </div>
          {slip.discountAmount > 0 && (
            <div className="flex justify-between text-[#B45309]">
              <span className="font-sans">{t('Discount')}</span>
              <span>-{formatETB(slip.discountAmount)}</span>
            </div>
          )}
          <div className="flex justify-between text-[#6B5E53]">
            <span className="font-sans">VAT (15% / Exempt)</span>
            <span>{formatETB(slip.taxAmount)}</span>
          </div>
          <div className="flex justify-between text-sm font-bold text-[#1F1713] pt-1.5 border-t border-[#F1ECE4]">
            <span className="font-sans">{t('Total')}</span>
            <span>{formatETB(slip.totalAmount)}</span>
          </div>
          <div className="flex justify-between text-[11px] text-[#6B5E53] pt-1 font-sans">
            <span>{t('Payment')}</span>
            <span className="font-medium text-[#1F1713]">{slip.paymentMethod}</span>
          </div>
          {slip.paymentMethod === 'Split' && slip.splitDetails && (
            <div className="flex justify-between text-[10px] text-[#6B5E53]">
              <span className="font-sans">Split Breakdown</span>
              <span>
                Cash {Number(slip.splitDetails.cash || 0).toLocaleString()} / Digital{' '}
                {Number(slip.splitDetails.digital || 0).toLocaleString()}
              </span>
            </div>
          )}
        </div>

        {/* QR Verification Block */}
        <div className="pt-1 text-center space-y-1.5">
          <div className="inline-flex items-center justify-center p-2 bg-white border border-[#E8E2D9] rounded-lg">
            {qrUrl ? (
              <img
                src={qrUrl}
                alt={`QR Code for receipt ${slip.receiptNo}`}
                className="w-28 h-28 block"
              />
            ) : (
              <div className="w-28 h-28 bg-[#FAF8F5] flex items-center justify-center text-[10px] text-[#6B5E53]">
                Generating QR...
              </div>
            )}
          </div>
          <div className="text-[10px] font-mono-num text-[#6B5E53]">
            Scan to verify · {slip.receiptNo}
          </div>
          <div className="text-[10px] text-[#6B5E53]">
            Thank you for choosing FIKIR Bakery &amp; Pastry
          </div>
        </div>
      </div>

      {onPrint && (
        <div className="px-3.5 py-2.5 bg-[#FAF8F5] dark:bg-[#241C17] border-t border-[#E8E2D9] dark:border-[#332720] no-print">
          <button
            type="button"
            onClick={onPrint}
            className="w-full py-2 px-3 bg-[#4A2C1D] hover:bg-[#382115] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white text-xs font-medium rounded-lg flex items-center justify-center gap-1.5 transition-colors"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>{t('Print Bill Slip')}</span>
          </button>
        </div>
      )}
    </div>
  );
}
