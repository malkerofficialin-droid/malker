import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Eye, Plus, Trash2, XCircle } from 'lucide-react';
import { EXPENSE_PAYMENT_METHODS } from '@bizops/shared';
import { apiRequest } from '../lib/api';
import { formatInr, paiseToRupeesInput, rupeesInputToPaise, todayIsoDate } from '../lib/format';
import {
  ConfirmDialog,
  EmptyState,
  LoadingSkeleton,
  Modal,
  StatusBadge,
} from '../components/UiPrimitives';

interface PurchaseRow {
  id: number;
  purchase_number: string;
  supplier_name: string;
  supplier_invoice_no: string | null;
  status: 'ordered' | 'received' | 'cancelled';
  payment_status: 'unpaid' | 'partial' | 'paid';
  total_paise: number;
  paid_paise: number;
  order_date: string;
  received_at: string | null;
  item_count: number;
}

interface PurchaseDetail {
  purchase: PurchaseRow & {
    supplier_phone: string | null;
    supplier_email: string | null;
    notes: string | null;
    created_by_name: string;
  };
  items: Array<{
    id: number;
    sku: string;
    product_name: string;
    quantity: number;
    unit_cost_paise: number;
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
}

export function PurchasesPage({ globalSearch }: { globalSearch: string }) {
  const [purchases, setPurchases] = useState<PurchaseRow[]>([]);
  const [summary, setSummary] = useState<{
    pending_receipt_count: number;
    total_outstanding_paise: number;
    total_received_paise: number;
  } | null>(null);
  const [suppliers, setSuppliers] = useState<Array<{ id: number; name: string }>>([]);
  const [products, setProducts] = useState<
    Array<{ id: number; sku: string; name: string; purchase_cost_paise: number }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  // Create PO modal
  const [createOpen, setCreateOpen] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('');
  const [orderDate, setOrderDate] = useState(todayIsoDate());
  const [paymentStatus, setPaymentStatus] = useState<'unpaid' | 'partial' | 'paid'>('unpaid');
  const [paidRupees, setPaidRupees] = useState('0');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<
    Array<{ product_id: number; quantity: number; unit_cost_paise: number }>
  >([]);
  const [saving, setSaving] = useState(false);

  // Detail modal
  const [detail, setDetail] = useState<PurchaseDetail | null>(null);
  const [payRupees, setPayRupees] = useState('');
  const [payMethod, setPayMethod] = useState('bank_transfer');
  const [confirmAction, setConfirmAction] = useState<'receive' | 'cancel' | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (globalSearch.trim()) qs.set('search', globalSearch.trim());
      if (statusFilter) qs.set('status', statusFilter);

      const [poRes, supRes, prodRes] = await Promise.all([
        apiRequest<{ purchases: PurchaseRow[]; summary: typeof summary }>(
          `/api/purchases?${qs.toString()}`,
        ),
        apiRequest<{ suppliers: Array<{ id: number; name: string }> }>('/api/suppliers'),
        apiRequest<{
          products: Array<{ id: number; sku: string; name: string; purchase_cost_paise: number }>;
        }>('/api/products?stock_status=active'),
      ]);
      setPurchases(poRes.purchases);
      setSummary(poRes.summary);
      setSuppliers(supRes.suppliers);
      setProducts(prodRes.products);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load purchases');
    } finally {
      setLoading(false);
    }
  }, [globalSearch, statusFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openCreate = () => {
    setSupplierId(suppliers[0] ? String(suppliers[0].id) : '');
    setSupplierInvoiceNo('');
    setOrderDate(todayIsoDate());
    setPaymentStatus('unpaid');
    setPaidRupees('0');
    setNotes('');
    setItems(
      products[0]
        ? [
            {
              product_id: products[0].id,
              quantity: 10,
              unit_cost_paise: products[0].purchase_cost_paise ?? 0,
            },
          ]
        : [],
    );
    setCreateOpen(true);
  };

  const openDetail = async (id: number) => {
    try {
      const res = await apiRequest<PurchaseDetail>(`/api/purchases/${id}`);
      setDetail(res);
      const due = Math.max(0, res.purchase.total_paise - res.purchase.paid_paise);
      setPayRupees((due / 100).toFixed(2));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load purchase order');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplierId || items.length === 0) return;
    setSaving(true);
    setError('');
    try {
      await apiRequest('/api/purchases', {
        method: 'POST',
        body: JSON.stringify({
          supplier_id: Number(supplierId),
          supplier_invoice_no: supplierInvoiceNo.trim() || null,
          order_date: orderDate,
          payment_status: paymentStatus,
          paid_paise: paymentStatus === 'partial' ? rupeesInputToPaise(paidRupees) : 0,
          notes: notes.trim() || null,
          items,
        }),
      });
      setCreateOpen(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create purchase order');
    } finally {
      setSaving(false);
    }
  };

  const handleReceiveOrCancel = async () => {
    if (!detail || !confirmAction) return;
    setSaving(true);
    setError('');
    try {
      await apiRequest(`/api/purchases/${detail.purchase.id}/${confirmAction}`, {
        method: 'POST',
        body: JSON.stringify({ update_cost: true }),
      });
      setConfirmAction(null);
      await openDetail(detail.purchase.id);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operation failed');
    } finally {
      setSaving(false);
    }
  };

  const handleAddPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    const paise = rupeesInputToPaise(payRupees);
    if (paise <= 0) return;
    setSaving(true);
    setError('');
    try {
      await apiRequest(`/api/purchases/${detail.purchase.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          amount_paise: paise,
          payment_method: payMethod,
          payment_date: todayIsoDate(),
        }),
      });
      await openDetail(detail.purchase.id);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record supplier payment');
    } finally {
      setSaving(false);
    }
  };

  const poTotal = items.reduce((s, i) => s + i.quantity * i.unit_cost_paise, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Purchases & Stock-In
          </h1>
          <p className="text-sm text-slate-500">
            Stock increases only when a purchase order is marked as received
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
        >
          <Plus className="h-4 w-4" />
          New Purchase Order
        </button>
      </div>

      {summary && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Pending Receipt Orders</p>
            <p className="mt-1 text-xl font-bold text-amber-600">{summary.pending_receipt_count}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Total Received Stock Value</p>
            <p className="mt-1 text-xl font-bold text-slate-900">
              {formatInr(summary.total_received_paise)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Outstanding Supplier Payables</p>
            <p className="mt-1 text-xl font-bold text-rose-700">
              {formatInr(summary.total_outstanding_paise)}
            </p>
          </div>
        </div>
      )}

      <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
        >
          <option value="">All Order Statuses</option>
          <option value="ordered">Ordered (Pending Receipt)</option>
          <option value="received">Received</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <LoadingSkeleton rows={5} />
      ) : purchases.length === 0 ? (
        <EmptyState
          title="No purchase orders"
          description="Create a purchase order to track supplier orders, invoices, and stock-in receiving."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-3">PO #</th>
                  <th className="px-4 py-3">Order Date</th>
                  <th className="px-4 py-3">Supplier</th>
                  <th className="px-4 py-3">Order Status</th>
                  <th className="px-4 py-3">Payment</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3 text-right">Balance Due</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {purchases.map((po) => {
                  const due = po.status === 'cancelled' ? 0 : Math.max(0, po.total_paise - po.paid_paise);
                  return (
                    <tr key={po.id} className="hover:bg-slate-50/80">
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        {po.purchase_number}
                        {po.supplier_invoice_no && (
                          <p className="text-[11px] font-normal text-slate-400">
                            Inv: {po.supplier_invoice_no}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">{po.order_date}</td>
                      <td className="px-4 py-3 font-medium text-slate-800">{po.supplier_name}</td>
                      <td className="px-4 py-3">
                        <StatusBadge
                          label={po.status}
                          variant={
                            po.status === 'received'
                              ? 'success'
                              : po.status === 'ordered'
                                ? 'warning'
                                : 'danger'
                          }
                        />
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge
                          label={po.payment_status}
                          variant={
                            po.payment_status === 'paid'
                              ? 'success'
                              : po.payment_status === 'partial'
                                ? 'warning'
                                : 'danger'
                          }
                        />
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-slate-900">
                        {formatInr(po.total_paise)}
                      </td>
                      <td className="px-4 py-3 text-right font-medium text-rose-700">
                        {formatInr(due)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => void openDetail(po.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Manage
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create PO Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Purchase Order"
        subtitle="Creating a PO does not add stock until marked as Received"
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Supplier *</label>
              <select
                required
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="">Select supplier</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Supplier Invoice #
              </label>
              <input
                type="text"
                value={supplierInvoiceNo}
                onChange={(e) => setSupplierInvoiceNo(e.target.value)}
                placeholder="Optional"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Order Date *</label>
              <input
                type="date"
                required
                value={orderDate}
                onChange={(e) => setOrderDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-semibold uppercase text-slate-700">Order Items</span>
              <button
                type="button"
                onClick={() =>
                  products[0] &&
                  setItems((p) => [
                    ...p,
                    {
                      product_id: products[0].id,
                      quantity: 1,
                      unit_cost_paise: products[0].purchase_cost_paise ?? 0,
                    },
                  ])
                }
                className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700"
              >
                + Add Line
              </button>
            </div>

            <div className="space-y-2">
              {items.map((item, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 items-center gap-2 rounded-lg bg-slate-50 p-2 sm:grid-cols-12"
                >
                  <select
                    value={item.product_id}
                    onChange={(e) => {
                      const pid = Number(e.target.value);
                      const prod = products.find((p) => p.id === pid);
                      setItems((prev) =>
                        prev.map((it, i) =>
                          i === idx
                            ? {
                                ...it,
                                product_id: pid,
                                unit_cost_paise: prod?.purchase_cost_paise ?? 0,
                              }
                            : it,
                        ),
                      );
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-5"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.sku})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="1"
                    value={item.quantity}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((it, i) =>
                          i === idx
                            ? { ...it, quantity: Math.max(1, Number(e.target.value) || 1) }
                            : it,
                        ),
                      )
                    }
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-2"
                  />
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={paiseToRupeesInput(item.unit_cost_paise)}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((it, i) =>
                          i === idx
                            ? { ...it, unit_cost_paise: rupeesInputToPaise(e.target.value) }
                            : it,
                        ),
                      )
                    }
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-2"
                  />
                  <div className="text-right text-xs font-semibold sm:col-span-2">
                    {formatInr(item.quantity * item.unit_cost_paise)}
                  </div>
                  <div className="text-right sm:col-span-1">
                    <button
                      type="button"
                      onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Payment Status</label>
              <select
                value={paymentStatus}
                onChange={(e) => setPaymentStatus(e.target.value as 'unpaid' | 'partial' | 'paid')}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="unpaid">Unpaid</option>
                <option value="partial">Partial</option>
                <option value="paid">Paid</option>
              </select>
            </div>
            {paymentStatus === 'partial' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Paid Now (INR)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={paidRupees}
                  onChange={(e) => setPaidRupees(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-700">Notes</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-slate-200 pt-4">
            <span className="text-sm font-bold text-slate-900">
              Order Total: {formatInr(poTotal)}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white"
              >
                {saving ? 'Creating...' : 'Create Purchase Order'}
              </button>
            </div>
          </div>
        </form>
      </Modal>

      {/* PO Detail Modal */}
      <Modal
        open={detail !== null}
        onClose={() => setDetail(null)}
        title={detail ? `Purchase Order ${detail.purchase.purchase_number}` : 'Purchase Order'}
        maxWidth="max-w-3xl"
      >
        {detail && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
              <div className="space-y-1 text-xs text-slate-600">
                <p>
                  <strong>Supplier:</strong> {detail.purchase.supplier_name}
                </p>
                <p>
                  <strong>Order Date:</strong> {detail.purchase.order_date} ·{' '}
                  <strong>Status:</strong> {detail.purchase.status.toUpperCase()}
                </p>
              </div>
              {detail.purchase.status === 'ordered' && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmAction('receive')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Mark as Received (Add Stock)
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmAction('cancel')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
                  >
                    <XCircle className="h-4 w-4" />
                    Cancel PO
                  </button>
                </div>
              )}
            </div>

            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="px-3 py-2">Product</th>
                  <th className="px-3 py-2">SKU</th>
                  <th className="px-3 py-2 text-right">Qty</th>
                  <th className="px-3 py-2 text-right">Unit Cost</th>
                  <th className="px-3 py-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {detail.items.map((i) => (
                  <tr key={i.id}>
                    <td className="px-3 py-2 font-medium text-slate-900">{i.product_name}</td>
                    <td className="px-3 py-2 text-slate-500">{i.sku}</td>
                    <td className="px-3 py-2 text-right">{i.quantity}</td>
                    <td className="px-3 py-2 text-right">{formatInr(i.unit_cost_paise)}</td>
                    <td className="px-3 py-2 text-right font-semibold">
                      {formatInr(i.line_total_paise)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {detail.purchase.status !== 'cancelled' &&
              detail.purchase.total_paise > detail.purchase.paid_paise && (
                <form
                  onSubmit={handleAddPayment}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                >
                  <p className="text-xs font-semibold text-slate-700">
                    Record Supplier Payment (Remaining:{' '}
                    {formatInr(detail.purchase.total_paise - detail.purchase.paid_paise)})
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={payRupees}
                      onChange={(e) => setPayRupees(e.target.value)}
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
                    <button
                      type="submit"
                      disabled={saving}
                      className="rounded-lg bg-slate-900 px-4 py-1.5 text-sm font-medium text-white"
                    >
                      Record Payment
                    </button>
                  </div>
                </form>
              )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={confirmAction !== null}
        onClose={() => setConfirmAction(null)}
        onConfirm={() => void handleReceiveOrCancel()}
        title={
          confirmAction === 'receive'
            ? 'Mark Purchase Order as Received?'
            : 'Cancel Purchase Order?'
        }
        description={
          confirmAction === 'receive'
            ? 'This will atomically add all ordered quantities to product inventory and record stock-in movements.'
            : 'Cancelled purchase orders cannot be received later.'
        }
        confirmLabel={confirmAction === 'receive' ? 'Receive Goods' : 'Cancel PO'}
        danger={confirmAction === 'cancel'}
        loading={saving}
      />
    </div>
  );
}
