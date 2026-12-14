import { Download, Printer, X } from 'lucide-react';
import { usePreferences } from '../i18n.tsx';
import { formatETB } from '../types.ts';
import { downloadOrderPdf, type OrderPdfDocument, type ShopHeaderInfo } from '../utils/orderPdf.ts';

interface OrderDocumentModalProps {
  docData: OrderPdfDocument;
  shop: ShopHeaderInfo;
  onClose: () => void;
}

export function OrderDocumentModal({ docData, shop, onClose }: OrderDocumentModalProps) {
  const { t } = usePreferences();

  return (
    <div className="fixed inset-0 bg-black/55 z-50 flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
      <div className="bg-[#FAF8F5] dark:bg-[#120E0C] border border-[#E8E2D9] dark:border-[#332720] rounded-xl w-full max-w-4xl max-h-[94vh] flex flex-col overflow-hidden">
        {/* Top Modal Action Toolbar */}
        <div className="bg-white dark:bg-[#1B1512] border-b border-[#E8E2D9] dark:border-[#332720] px-4 py-3 flex flex-wrap items-center justify-between gap-2 no-print">
          <div>
            <div className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{docData.docTitle} · {docData.docNumber}</div>
            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">Ready for PDF download or physical signing by Store Keeper, Operation Manager &amp; Manager / Owner</div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => downloadOrderPdf(docData, shop)}
              className="px-3.5 py-2 text-xs font-semibold bg-[#B47B2B] hover:bg-[#9C6820] text-white rounded-lg flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> {t('Download PDF')}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3.5 py-2 text-xs font-medium bg-[#4A2C1D] hover:bg-[#382115] dark:bg-[#2A1D17] dark:hover:bg-[#3A2820] text-white rounded-lg flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" /> {t('Print')}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
              aria-label="Close Preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable A4 Sheet Preview (kept crisp white paper for print accuracy) */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="order-doc-print-area bg-white border border-[#E8E2D9] rounded-lg p-6 sm:p-8 max-w-3xl mx-auto space-y-6 text-xs text-[#1F1713]">
            {/* Shop Header */}
            <div className="border-t-4 border-[#4A2C1D] pt-4 pb-4 border-b-2 border-b-[#B47B2B] flex flex-wrap items-start justify-between gap-4">
              <div>
                <h1 className="font-display text-xl font-bold text-[#1F1713] tracking-tight">
                  {shop.companyName.toUpperCase()}
                </h1>
                <p className="text-[11px] text-[#6B5E53] mt-1">{shop.address}</p>
              </div>
              <div className="text-left sm:text-right space-y-0.5 text-[11px]">
                <div className="font-mono-num font-semibold text-[#1F1713]">TIN: {shop.tin}</div>
                <div className="font-mono-num text-[#6B5E53]">Tel: {shop.phone}</div>
                <div className="text-[#6B5E53]">Email: {shop.email}</div>
              </div>
            </div>

            {/* Document Title Bar */}
            <div className="bg-[#FAF8F5] border border-[#E8E2D9] rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-bold text-[#4A2C1D] tracking-wide uppercase">{docData.docTitle}</div>
              <div className="font-mono-num text-xs font-semibold text-[#1F1713]">
                {docData.docNumber} · {docData.status}
              </div>
            </div>

            {/* Metadata Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2 text-xs">
              <div className="space-y-1.5">
                <div className="flex justify-between gap-3">
                  <span className="text-[#6B5E53] font-medium">{docData.partyLabel}:</span>
                  <span className="font-semibold text-right">{docData.partyValue}</span>
                </div>
                {docData.partySub && (
                  <div className="flex justify-between gap-3">
                    <span className="text-[#6B5E53] font-medium">Details:</span>
                    <span className="text-[#6B5E53] text-right">{docData.partySub}</span>
                  </div>
                )}
                <div className="flex justify-between gap-3">
                  <span className="text-[#6B5E53] font-medium">Branch:</span>
                  <span className="text-right">{docData.branchName}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-[#6B5E53] font-medium">Warehouse:</span>
                  <span className="text-right">{docData.warehouseName}</span>
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="flex justify-between gap-3">
                  <span className="text-[#6B5E53] font-medium">Order Date:</span>
                  <span className="font-mono-num text-right">{docData.date}</span>
                </div>
                {docData.referenceLabel && docData.referenceValue && (
                  <div className="flex justify-between gap-3">
                    <span className="text-[#6B5E53] font-medium">{docData.referenceLabel}:</span>
                    <span className="font-mono-num text-right">{docData.referenceValue}</span>
                  </div>
                )}
                <div className="flex justify-between gap-3">
                  <span className="text-[#6B5E53] font-medium">Prepared By:</span>
                  <span className="text-right">{docData.preparedBy || 'Store / Purchasing Staff'}</span>
                </div>
                {docData.approvedBy && (
                  <div className="flex justify-between gap-3">
                    <span className="text-[#6B5E53] font-medium">Approved By:</span>
                    <span className="text-right">{docData.approvedBy}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Line Items Table */}
            <div className="border border-[#E8E2D9] rounded-lg overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-[#4A2C1D] text-white">
                  <tr>
                    <th className="px-3 py-2 text-center w-9">#</th>
                    <th className="px-3 py-2 text-left">Code</th>
                    <th className="px-3 py-2 text-left">Item Description</th>
                    <th className="px-3 py-2 text-left">Batch</th>
                    <th className="px-3 py-2 text-right">Qty</th>
                    <th className="px-3 py-2 text-right">Unit Cost</th>
                    <th className="px-3 py-2 text-right">Line Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE4]">
                  {docData.items.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-4 text-center text-[#6B5E53]">No line items recorded</td>
                    </tr>
                  ) : (
                    docData.items.map((it, idx) => (
                      <tr key={idx}>
                        <td className="px-3 py-2 text-center font-mono-num text-[#6B5E53]">{idx + 1}</td>
                        <td className="px-3 py-2 font-mono-num">{it.code || '-'}</td>
                        <td className="px-3 py-2 font-medium">{it.name}</td>
                        <td className="px-3 py-2 font-mono-num text-[#6B5E53]">{it.batch || '-'}</td>
                        <td className="px-3 py-2 text-right font-mono-num">{it.qty} {it.unit}</td>
                        <td className="px-3 py-2 text-right font-mono-num">{formatETB(it.unitCost)}</td>
                        <td className="px-3 py-2 text-right font-mono-num font-semibold">{formatETB(it.lineTotal)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Totals & Notes */}
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex-1 min-w-[200px] text-xs">
                {docData.notes && (
                  <div>
                    <div className="text-[11px] font-semibold text-[#6B5E53]">Remarks / Notes</div>
                    <p className="text-[#1F1713] mt-0.5">{docData.notes}</p>
                  </div>
                )}
              </div>
              <div className="w-full sm:w-64 space-y-1 text-xs font-mono-num">
                <div className="flex justify-between text-[#6B5E53]">
                  <span className="font-sans">Subtotal</span>
                  <span>{formatETB(docData.subtotal)}</span>
                </div>
                {docData.taxAmount > 0 && (
                  <div className="flex justify-between text-[#6B5E53]">
                    <span className="font-sans">VAT (15%)</span>
                    <span>{formatETB(docData.taxAmount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-bold text-[#4A2C1D] pt-1.5 border-t border-[#B47B2B]">
                  <span className="font-sans">TOTAL</span>
                  <span>{formatETB(docData.totalAmount)}</span>
                </div>
              </div>
            </div>

            {/* 3-Role Approval & Signing Footer */}
            <div className="pt-4 border-t border-[#D6CEC3] space-y-3">
              <div className="text-[11px] font-bold tracking-wide text-[#4A2C1D] uppercase">
                Authorization &amp; Approval Signatures
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                  { role: 'Store Keeper', sub: 'Prepared / Checked By', nameVal: docData.preparedBy || '' },
                  { role: 'Operation Manager', sub: 'Verified / Reviewed By', nameVal: '' },
                  { role: 'Manager / Owner', sub: 'Approved By', nameVal: docData.approvedBy || '' },
                ].map((s) => (
                  <div key={s.role} className="bg-[#FAF8F5] border border-[#D6CEC3] rounded-lg p-3 space-y-2.5">
                    <div>
                      <div className="text-xs font-bold text-[#1F1713]">{s.role}</div>
                      <div className="text-[10px] text-[#6B5E53]">{s.sub}</div>
                    </div>
                    <div className="space-y-2 pt-1 text-[11px] text-[#1F1713]">
                      <div className="border-b border-dashed border-[#B8ACA0] pb-1">
                        Name: <span className="font-medium">{s.nameVal}</span>
                      </div>
                      <div className="border-b border-dashed border-[#B8ACA0] pb-1">Signature:</div>
                      <div className="border-b border-dashed border-[#B8ACA0] pb-1">Date:</div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="text-center text-[10px] text-[#6B5E53] pt-2">
                {shop.companyName} · TIN: {shop.tin} · Tel: {shop.phone} · {shop.email}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
