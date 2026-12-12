import { useEffect, useState } from 'react';
import { Download, Printer, RotateCcw } from 'lucide-react';
import { EXPENSE_PAYMENT_METHODS } from '@bizops/shared';
import { apiRequest } from '../lib/api';
import { downloadInvoicePdf, formatInr, rupeesInputToPaise, todayIsoDate } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { ConfirmDialog, Modal, StatusBadge } from './UiPrimitives';

interface SaleDetailResponse {
  sale: {
    id: number;
    invoice_number: string;
    customer_name: string | null;
    customer_contact: string | null;
    customer_address: string | null;
    cashier_name: string;
    status: string;
    payment_method: string;
    payment_status: string;
    subtotal_paise: number;
    discount_paise: number;
    tax_rate_bps: number;
    tax_paise: number;
    total_paise: number;
    paid_paise: number;
    notes: string | null;
    sale_date: string;
    refund_reason: string | null;
  };
  items: Array<{
    id: number;
    sku: string;
    product_name: string;
    quantity: number;
    unit_price_paise: number;
    line_total_paise: number;
  }>;
  payments: Array<{
    id: number;
    amount_paise: number;
    payment_method: string;
    payment_date: string;
    reference_note: string | null;
    recorded_by_name: string;
  }>;
  business: Record<string, string>;
}

export function InvoiceModal({
  saleId,
  onClose,
  onUpdated,
}: {
  saleId: number | null;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const { user } = useAuth();
  const [data, setData] = useState<SaleDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<string>('cash');
  const [payNote, setPayNote] = useState('');
  const [savingPayment, setSavingPayment] = useState(false);

  const [refundAction, setRefundAction] = useState<'refund' | 'cancel' | null>(null);
  const [refundReason, setRefundReason] = useState('');
  const [processingRefund, setProcessingRefund] = useState(false);

  const load = async (id: number) => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<SaleDetailResponse>(`/api/sales/${id}`);
      setData(res);
      const due = Math.max(0, res.sale.total_paise - res.sale.paid_paise);
      setPayAmount((due / 100).toFixed(2));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load invoice');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (saleId) {
      void load(saleId);
    } else {
      setData(null);
    }
  }, [saleId]);

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    const paise = rupeesInputToPaise(payAmount);
    if (paise <= 0) return;

    setSavingPayment(true);
    setError('');
    try {
      await apiRequest(`/api/sales/${data.sale.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          amount_paise: paise,
          payment_method: payMethod,
          payment_date: todayIsoDate(),
          reference_note: payNote || undefined,
        }),
      });
      setPayNote('');
      await load(data.sale.id);
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record payment');
    } finally {
      setSavingPayment(false);
    }
  };

  const handleRefundConfirm = async () => {
    if (!data || !refundAction) return;
    if (refundReason.trim().length < 2) {
      setError('Please enter a refund/cancellation reason.');
      return;
    }

    setProcessingRefund(true);
    setError('');
    try {
      await apiRequest(`/api/sales/${data.sale.id}/refund`, {
        method: 'POST',
        body: JSON.stringify({ action: refundAction, reason: refundReason.trim() }),
      });
      setRefundAction(null);
      setRefundReason('');
      await load(data.sale.id);
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to process refund');
    } finally {
      setProcessingRefund(false);
    }
  };

  const canRefund = user?.role === 'owner' || user?.role === 'manager';
  const balanceDue = data ? Math.max(0, data.sale.total_paise - data.sale.paid_paise) : 0;

  return (
    <>
      <Modal
        open={saleId !== null}
        onClose={onClose}
        title={data ? `Invoice ${data.sale.invoice_number}` : 'Invoice Details'}
        maxWidth="max-w-3xl"
      >
        {loading && <div className="py-12 text-center text-sm text-slate-500">Loading invoice...</div>}
        {error && (
          <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}

        {data && (
          <div className="space-y-6">
            <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-4">
              <div className="flex items-center gap-2">
                <StatusBadge
                  label={data.sale.status}
                  variant={data.sale.status === 'completed' ? 'success' : 'danger'}
                />
                <StatusBadge
                  label={`Payment: ${data.sale.payment_status}`}
                  variant={
                    data.sale.payment_status === 'paid'
                      ? 'success'
                      : data.sale.payment_status === 'partial'
                        ? 'warning'
                        : data.sale.payment_status === 'pending'
                          ? 'info'
                          : 'danger'
                  }
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Print
                </button>
                <button
                  type="button"
                  onClick={() => downloadInvoicePdf(data)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download PDF
                </button>
                {canRefund && data.sale.status === 'completed' && (
                  <>
                    <button
                      type="button"
                      onClick={() => setRefundAction('refund')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Refund
                    </button>
                    <button
                      type="button"
                      onClick={() => setRefundAction('cancel')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Cancel Sale
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Printable Invoice Sheet */}
            <div className="print-only-container rounded-xl border border-slate-200 bg-white p-6">
              <div className="flex flex-wrap justify-between gap-4 border-b border-slate-200 pb-4">
                <div>
                  <h3 className="text-xl font-bold text-slate-900">
                    {data.business.business_name || 'BizOps Enterprise'}
                  </h3>
                  {data.business.business_address && (
                    <p className="mt-1 text-xs text-slate-600">{data.business.business_address}</p>
                  )}
                  <p className="text-xs text-slate-600">
                    {[
                      data.business.business_phone && `Ph: ${data.business.business_phone}`,
                      data.business.business_email,
                      data.business.business_gstin && `GSTIN: ${data.business.business_gstin}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Invoice
                  </p>
                  <p className="text-base font-bold text-slate-900">{data.sale.invoice_number}</p>
                  <p className="text-xs text-slate-600">Date: {data.sale.sale_date}</p>
                  <p className="text-xs text-slate-600">Cashier: {data.sale.cashier_name}</p>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap justify-between gap-4 text-xs">
                <div>
                  <p className="font-semibold text-slate-700">Billed To:</p>
                  <p className="text-slate-900">{data.sale.customer_name || 'Walk-in Customer'}</p>
                  {data.sale.customer_contact && (
                    <p className="text-slate-600">{data.sale.customer_contact}</p>
                  )}
                  {data.sale.customer_address && (
                    <p className="text-slate-600">{data.sale.customer_address}</p>
                  )}
                </div>
                <div className="text-right">
                  <p className="font-semibold text-slate-700">Payment Method:</p>
                  <p className="uppercase text-slate-900">{data.sale.payment_method}</p>
                </div>
              </div>

              <div className="mt-5 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-y border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-3 py-2 font-semibold">Item</th>
                      <th className="px-3 py-2 font-semibold">SKU</th>
                      <th className="px-3 py-2 text-right font-semibold">Qty</th>
                      <th className="px-3 py-2 text-right font-semibold">Unit Price</th>
                      <th className="px-3 py-2 text-right font-semibold">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.items.map((item) => (
                      <tr key={item.id}>
                        <td className="px-3 py-2 font-medium text-slate-900">{item.product_name}</td>
                        <td className="px-3 py-2 text-slate-500">{item.sku}</td>
                        <td className="px-3 py-2 text-right">{item.quantity}</td>
                        <td className="px-3 py-2 text-right">{formatInr(item.unit_price_paise)}</td>
                        <td className="px-3 py-2 text-right font-medium text-slate-900">
                          {formatInr(item.line_total_paise)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mt-5 flex justify-end">
                <div className="w-64 space-y-1.5 text-xs">
                  <div className="flex justify-between text-slate-600">
                    <span>Subtotal</span>
                    <span>{formatInr(data.sale.subtotal_paise)}</span>
                  </div>
                  {data.sale.discount_paise > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span>Discount</span>
                      <span>-{formatInr(data.sale.discount_paise)}</span>
                    </div>
                  )}
                  {data.sale.tax_paise > 0 && (
                    <div className="flex justify-between text-slate-600">
                      <span>Tax ({(data.sale.tax_rate_bps / 100).toFixed(2)}%)</span>
                      <span>{formatInr(data.sale.tax_paise)}</span>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-slate-200 pt-2 text-sm font-bold text-slate-900">
                    <span>Total</span>
                    <span>{formatInr(data.sale.total_paise)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Paid</span>
                    <span>{formatInr(data.sale.paid_paise)}</span>
                  </div>
                  {balanceDue > 0 && data.sale.status === 'completed' && (
                    <div className="flex justify-between font-semibold text-rose-700">
                      <span>Balance Due</span>
                      <span>{formatInr(balanceDue)}</span>
                    </div>
                  )}
                </div>
              </div>

              {data.sale.refund_reason && (
                <div className="mt-4 rounded-lg bg-rose-50 p-3 text-xs text-rose-700">
                  <strong>{data.sale.status.toUpperCase()} Reason:</strong> {data.sale.refund_reason}
                </div>
              )}
            </div>

            {/* Record additional payment if due */}
            {data.sale.status === 'completed' && balanceDue > 0 && (
              <form
                onSubmit={handleRecordPayment}
                className="no-print rounded-xl border border-slate-200 bg-slate-50 p-4"
              >
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                  Record Payment (Balance: {formatInr(balanceDue)})
                </h4>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    max={(balanceDue / 100).toFixed(2)}
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    required
                    placeholder="Amount (INR)"
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                  />
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm uppercase"
                  >
                    {EXPENSE_PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={payNote}
                    onChange={(e) => setPayNote(e.target.value)}
                    placeholder="Reference / note"
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                  />
                  <button
                    type="submit"
                    disabled={savingPayment}
                    className="rounded-lg bg-emerald-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {savingPayment ? 'Saving...' : 'Add Payment'}
                  </button>
                </div>
              </form>
            )}

            {/* Reason input for refund/cancel */}
            {refundAction && (
              <div className="no-print rounded-xl border border-rose-200 bg-rose-50 p-4">
                <p className="text-xs font-semibold text-rose-800">
                  Enter reason to {refundAction} invoice {data.sale.invoice_number} (stock will be
                  restored automatically):
                </p>
                <input
                  type="text"
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  placeholder="e.g., Customer returned undamaged items"
                  className="mt-2 w-full rounded-lg border border-rose-300 bg-white px-3 py-2 text-sm"
                />
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={refundAction !== null}
        onClose={() => setRefundAction(null)}
        onConfirm={() => void handleRefundConfirm()}
        title={refundAction === 'cancel' ? 'Cancel Sale & Restore Stock?' : 'Refund Sale & Restore Stock?'}
        description={`This will mark the invoice as ${refundAction === 'cancel' ? 'cancelled' : 'refunded'}, exclude it from revenue, and atomically restore all sold quantities back to inventory.`}
        confirmLabel={refundAction === 'cancel' ? 'Cancel Sale' : 'Process Refund'}
        loading={processingRefund}
      />
    </>
  );
}
