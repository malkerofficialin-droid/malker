import { useCallback, useEffect, useMemo, useState } from 'react';
import { Eye, Plus, Receipt, Trash2 } from 'lucide-react';
import { SALE_PAYMENT_METHODS } from '@bizops/shared';
import { apiRequest } from '../lib/api';
import { formatInr, rupeesInputToPaise, todayIsoDate } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { EmptyState, LoadingSkeleton, Modal, StatusBadge } from '../components/UiPrimitives';
import { InvoiceModal } from '../components/InvoiceModal';

interface SaleRow {
  id: number;
  invoice_number: string;
  customer_name: string | null;
  customer_contact: string | null;
  cashier_name: string;
  status: string;
  payment_method: string;
  payment_status: string;
  total_paise: number;
  paid_paise: number;
  sale_date: string;
  item_count: number;
}

interface ProductOption {
  id: number;
  sku: string;
  name: string;
  selling_price_paise: number;
  stock_quantity: number;
}

interface CustomerOption {
  id: number;
  name: string;
  phone: string | null;
}

interface CartLine {
  product_id: number;
  quantity: number;
  unit_price_paise: number;
}

export function SalesPage({ globalSearch }: { globalSearch: string }) {
  const { user } = useAuth();
  const [sales, setSales] = useState<SaleRow[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedSaleId, setSelectedSaleId] = useState<number | null>(null);

  // New Sale Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [customerId, setCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerContact, setCustomerContact] = useState('');
  const [lines, setLines] = useState<CartLine[]>([]);
  const [discountRupees, setDiscountRupees] = useState('0');
  const [taxPercent, setTaxPercent] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState<(typeof SALE_PAYMENT_METHODS)[number]>('cash');
  const [paymentStatus, setPaymentStatus] = useState<'paid' | 'partial' | 'pending'>('paid');
  const [paidRupees, setPaidRupees] = useState('0');
  const [saleDate, setSaleDate] = useState(todayIsoDate());
  const [notes, setNotes] = useState('');
  const [allowNegativeStock, setAllowNegativeStock] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (globalSearch.trim()) qs.set('search', globalSearch.trim());
      if (dateFrom) qs.set('date_from', dateFrom);
      if (dateTo) qs.set('date_to', dateTo);
      if (statusFilter) qs.set('status', statusFilter);

      const [salesRes, prodRes, custRes, defaultsRes] = await Promise.all([
        apiRequest<{ sales: SaleRow[] }>(`/api/sales?${qs.toString()}`),
        apiRequest<{ products: ProductOption[] }>('/api/products?stock_status=active'),
        apiRequest<{ customers: CustomerOption[] }>('/api/customers'),
        apiRequest<{ default_tax_rate_bps: number }>('/api/settings/invoice-defaults'),
      ]);
      setSales(salesRes.sales);
      setProducts(prodRes.products);
      setCustomers(custRes.customers);
      setTaxPercent(((defaultsRes.default_tax_rate_bps ?? 0) / 100).toString());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load sales');
    } finally {
      setLoading(false);
    }
  }, [globalSearch, dateFrom, dateTo, statusFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const totals = useMemo(() => {
    const subtotalPaise = lines.reduce((sum, l) => sum + l.quantity * l.unit_price_paise, 0);
    const discountPaise = Math.min(subtotalPaise, rupeesInputToPaise(discountRupees));
    const taxablePaise = Math.max(0, subtotalPaise - discountPaise);
    const taxRateBps = Math.max(0, Math.round((Number(taxPercent) || 0) * 100));
    const taxPaise = Math.round((taxablePaise * taxRateBps) / 10_000);
    const totalPaise = taxablePaise + taxPaise;
    return { subtotalPaise, discountPaise, taxRateBps, taxPaise, totalPaise };
  }, [lines, discountRupees, taxPercent]);

  const openCreateModal = () => {
    const firstProd = products.find((p) => p.stock_quantity > 0) ?? products[0];
    setCustomerId('');
    setCustomerName('');
    setCustomerContact('');
    setLines(
      firstProd
        ? [{ product_id: firstProd.id, quantity: 1, unit_price_paise: firstProd.selling_price_paise }]
        : [],
    );
    setDiscountRupees('0');
    setPaymentMethod('cash');
    setPaymentStatus('paid');
    setPaidRupees('0');
    setSaleDate(todayIsoDate());
    setNotes('');
    setAllowNegativeStock(false);
    setCreateOpen(true);
  };

  const addLine = () => {
    const firstProd = products[0];
    if (!firstProd) return;
    setLines((prev) => [
      ...prev,
      { product_id: firstProd.id, quantity: 1, unit_price_paise: firstProd.selling_price_paise },
    ]);
  };

  const updateLineProduct = (idx: number, productId: number) => {
    const p = productMap.get(productId);
    setLines((prev) =>
      prev.map((line, i) =>
        i === idx
          ? {
              ...line,
              product_id: productId,
              unit_price_paise: p?.selling_price_paise ?? 0,
            }
          : line,
      ),
    );
  };

  const handleCreateSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lines.length === 0) {
      setError('Add at least one product to create a sale.');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const payload = {
        customer_id: customerId ? Number(customerId) : null,
        customer_name: !customerId && customerName.trim() ? customerName.trim() : null,
        customer_contact: !customerId && customerContact.trim() ? customerContact.trim() : null,
        items: lines.map((l) => ({
          product_id: l.product_id,
          quantity: l.quantity,
          ...(user?.role !== 'staff' ? { unit_price_paise: l.unit_price_paise } : {}),
        })),
        discount_paise: totals.discountPaise,
        tax_rate_bps: totals.taxRateBps,
        payment_method: paymentMethod,
        payment_status: paymentStatus,
        paid_paise: paymentStatus === 'partial' ? rupeesInputToPaise(paidRupees) : undefined,
        sale_date: saleDate,
        notes: notes.trim() || null,
        allow_negative_stock: user?.role === 'owner' ? allowNegativeStock : false,
      };

      const res = await apiRequest<{ sale: { id: number } }>('/api/sales', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setCreateOpen(false);
      await loadData();
      setSelectedSaleId(res.sale.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create sale');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Sales & Invoicing</h1>
          <p className="text-sm text-slate-500">
            {user?.role === 'staff'
              ? 'Create sales and view your transaction history'
              : 'Create sales, manage payments, print/download PDF invoices, and process refunds'}
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-xs hover:bg-emerald-700"
        >
          <Plus className="h-4 w-4" />
          New Sale
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <span>From:</span>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <span>To:</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700"
        >
          <option value="">All Statuses</option>
          <option value="completed">Completed</option>
          <option value="refunded">Refunded</option>
          <option value="cancelled">Cancelled</option>
        </select>
        {(dateFrom || dateTo || statusFilter) && (
          <button
            type="button"
            onClick={() => {
              setDateFrom('');
              setDateTo('');
              setStatusFilter('');
            }}
            className="text-xs font-medium text-slate-500 hover:text-slate-800"
          >
            Reset
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <LoadingSkeleton rows={6} />
      ) : sales.length === 0 ? (
        <EmptyState
          title="No sales found"
          description="Record a sale to automatically deduct inventory and generate an invoice."
          action={
            <button
              type="button"
              onClick={openCreateModal}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white"
            >
              Create First Sale
            </button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-3">Invoice #</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Method</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3 text-right">Paid</th>
                  <th className="px-4 py-3 text-right">Invoice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sales.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/80">
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      <div className="flex items-center gap-2">
                        <Receipt className="h-4 w-4 text-slate-400" />
                        {s.invoice_number}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">{s.sale_date}</td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-800">{s.customer_name || 'Walk-in'}</p>
                      {s.customer_contact && (
                        <p className="text-xs text-slate-400">{s.customer_contact}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs uppercase text-slate-600">
                      {s.payment_method}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge
                        label={s.status === 'completed' ? s.payment_status : s.status}
                        variant={
                          s.status !== 'completed'
                            ? 'danger'
                            : s.payment_status === 'paid'
                              ? 'success'
                              : s.payment_status === 'partial'
                                ? 'warning'
                                : 'info'
                        }
                      />
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-slate-900">
                      {formatInr(s.total_paise)}
                    </td>
                    <td className="px-4 py-3 text-right text-slate-600">
                      {formatInr(s.paid_paise)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedSaleId(s.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create New Sale Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create New Sale"
        subtitle="Quantities will be deducted atomically from inventory"
        maxWidth="max-w-4xl"
      >
        <form onSubmit={handleCreateSale} className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Saved Customer</label>
              <select
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="">Walk-in / Manual</option>
                {customers.map((cu) => (
                  <option key={cu.id} value={cu.id}>
                    {cu.name} {cu.phone ? `(${cu.phone})` : ''}
                  </option>
                ))}
              </select>
            </div>
            {!customerId && (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Customer Name (Optional)
                  </label>
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Walk-in customer"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Customer Contact
                  </label>
                  <input
                    type="text"
                    value={customerContact}
                    onChange={(e) => setCustomerContact(e.target.value)}
                    placeholder="Phone or email"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-700">Sale Date *</label>
              <input
                type="date"
                required
                value={saleDate}
                onChange={(e) => setSaleDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          {/* Line Items */}
          <div className="rounded-xl border border-slate-200 p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                Line Items
              </h3>
              <button
                type="button"
                onClick={addLine}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Product
              </button>
            </div>

            <div className="space-y-2.5">
              {lines.map((line, idx) => {
                const prod = productMap.get(line.product_id);
                return (
                  <div
                    key={idx}
                    className="grid grid-cols-1 items-center gap-2 rounded-lg bg-slate-50 p-2.5 sm:grid-cols-12"
                  >
                    <div className="sm:col-span-5">
                      <select
                        value={line.product_id}
                        onChange={(e) => updateLineProduct(idx, Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.sku}) — Stock: {p.stock_quantity}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <input
                        type="number"
                        min="1"
                        max={allowNegativeStock ? 100000 : Math.max(1, prod?.stock_quantity ?? 1)}
                        value={line.quantity}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? { ...item, quantity: Math.max(1, Number(e.target.value) || 1) }
                                : item,
                            ),
                          )
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        aria-label="Quantity"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        disabled={user?.role === 'staff'}
                        value={(line.unit_price_paise / 100).toFixed(2)}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? { ...item, unit_price_paise: rupeesInputToPaise(e.target.value) }
                                : item,
                            ),
                          )
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs disabled:bg-slate-100"
                        aria-label="Unit Price"
                      />
                    </div>
                    <div className="text-right text-xs font-semibold text-slate-900 sm:col-span-2">
                      {formatInr(line.quantity * line.unit_price_paise)}
                    </div>
                    <div className="text-right sm:col-span-1">
                      <button
                        type="button"
                        onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                        className="rounded p-1 text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Payment & Totals */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Discount (INR)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={discountRupees}
                    onChange={(e) => setDiscountRupees(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Tax (%)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="50"
                    value={taxPercent}
                    onChange={(e) => setTaxPercent(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Payment Method
                  </label>
                  <select
                    value={paymentMethod}
                    onChange={(e) =>
                      setPaymentMethod(e.target.value as (typeof SALE_PAYMENT_METHODS)[number])
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm uppercase"
                  >
                    {SALE_PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Payment Status
                  </label>
                  <select
                    value={paymentStatus}
                    onChange={(e) =>
                      setPaymentStatus(e.target.value as 'paid' | 'partial' | 'pending')
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm capitalize"
                  >
                    <option value="paid">Paid</option>
                    <option value="partial">Partial</option>
                    <option value="pending">Pending</option>
                  </select>
                </div>
              </div>

              {paymentStatus === 'partial' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Paid Amount (INR)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={paidRupees}
                    onChange={(e) => setPaidRupees(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700">Notes</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional invoice notes"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>

              {user?.role === 'owner' && (
                <label className="flex items-center gap-2 text-xs font-medium text-amber-800">
                  <input
                    type="checkbox"
                    checked={allowNegativeStock}
                    onChange={(e) => setAllowNegativeStock(e.target.checked)}
                  />
                  Owner Override: Allow negative stock if insufficient
                </label>
              )}
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="space-y-2 text-sm">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span>{formatInr(totals.subtotalPaise)}</span>
                </div>
                <div className="flex justify-between text-emerald-700">
                  <span>Discount</span>
                  <span>-{formatInr(totals.discountPaise)}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Tax ({(totals.taxRateBps / 100).toFixed(2)}%)</span>
                  <span>{formatInr(totals.taxPaise)}</span>
                </div>
                <div className="flex justify-between border-t border-slate-200 pt-2 text-lg font-bold text-slate-900">
                  <span>Grand Total</span>
                  <span>{formatInr(totals.totalPaise)}</span>
                </div>
              </div>

              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {submitting ? 'Completing...' : 'Complete Sale'}
                </button>
              </div>
            </div>
          </div>
        </form>
      </Modal>

      <InvoiceModal
        saleId={selectedSaleId}
        onClose={() => setSelectedSaleId(null)}
        onUpdated={() => void loadData()}
      />
    </div>
  );
}
