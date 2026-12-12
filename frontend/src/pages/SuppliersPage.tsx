import { useCallback, useEffect, useState } from 'react';
import { Edit3, Eye, Plus } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatInr } from '../lib/format';
import { EmptyState, LoadingSkeleton, Modal, StatusBadge } from '../components/UiPrimitives';

interface SupplierRow {
  id: number;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  gst_number: string | null;
  notes: string | null;
  is_active: number;
  purchase_count: number;
  total_purchased_paise: number;
  total_paid_paise: number;
  outstanding_paise: number;
}

interface SupplierDetail {
  supplier: SupplierRow;
  products: Array<{
    id: number;
    sku: string;
    name: string;
    purchase_cost_paise: number;
    stock_quantity: number;
  }>;
  purchases: Array<{
    id: number;
    purchase_number: string;
    status: string;
    payment_status: string;
    total_paise: number;
    paid_paise: number;
    order_date: string;
  }>;
}

export function SuppliersPage({ globalSearch }: { globalSearch: string }) {
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SupplierRow | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [gstNumber, setGstNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const [detail, setDetail] = useState<SupplierDetail | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = globalSearch.trim()
        ? `?search=${encodeURIComponent(globalSearch.trim())}`
        : '';
      const res = await apiRequest<{ suppliers: SupplierRow[] }>(`/api/suppliers${qs}`);
      setSuppliers(res.suppliers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load suppliers');
    } finally {
      setLoading(false);
    }
  }, [globalSearch]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setPhone('');
    setEmail('');
    setAddress('');
    setGstNumber('');
    setNotes('');
    setFormOpen(true);
  };

  const openEdit = (s: SupplierRow) => {
    setEditing(s);
    setName(s.name);
    setPhone(s.phone ?? '');
    setEmail(s.email ?? '');
    setAddress(s.address ?? '');
    setGstNumber(s.gst_number ?? '');
    setNotes(s.notes ?? '');
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        name: name.trim(),
        phone: phone.trim() || null,
        email: email.trim() || null,
        address: address.trim() || null,
        gst_number: gstNumber.trim() || null,
        notes: notes.trim() || null,
        is_active: true,
      };
      if (editing) {
        await apiRequest(`/api/suppliers/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest('/api/suppliers', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      setFormOpen(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save supplier');
    } finally {
      setSaving(false);
    }
  };

  const openDetail = async (id: number) => {
    try {
      const res = await apiRequest<SupplierDetail>(`/api/suppliers/${id}`);
      setDetail(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load supplier profile');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Suppliers</h1>
          <p className="text-sm text-slate-500">
            Manage vendor contacts, supplied products, purchase history, and payables
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
        >
          <Plus className="h-4 w-4" />
          Add Supplier
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <LoadingSkeleton rows={5} />
      ) : suppliers.length === 0 ? (
        <EmptyState
          title="No suppliers yet"
          description="Add your vendors to track purchase orders and outstanding balances."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-3">Supplier</th>
                  <th className="px-4 py-3">Contact</th>
                  <th className="px-4 py-3 text-right">Orders</th>
                  <th className="px-4 py-3 text-right">Total Purchased</th>
                  <th className="px-4 py-3 text-right">Outstanding</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {suppliers.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/80">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{s.name}</p>
                      {s.gst_number && (
                        <p className="text-xs text-slate-400">GSTIN: {s.gst_number}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <p>{s.phone || '—'}</p>
                      <p className="text-slate-400">{s.email || ''}</p>
                    </td>
                    <td className="px-4 py-3 text-right text-slate-700">{s.purchase_count}</td>
                    <td className="px-4 py-3 text-right font-medium text-slate-900">
                      {formatInr(s.total_purchased_paise)}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-rose-700">
                      {formatInr(s.outstanding_paise)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void openDetail(s.id)}
                          className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
                          title="View History"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(s)}
                          className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
                          title="Edit"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? `Edit ${editing.name}` : 'Add Supplier'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Name *</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Phone</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">GSTIN / Tax ID</label>
              <input
                type="text"
                value={gstNumber}
                onChange={(e) => setGstNumber(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">Address</label>
            <textarea
              rows={2}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">Notes</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white"
            >
              {saving ? 'Saving...' : 'Save Supplier'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={detail !== null}
        onClose={() => setDetail(null)}
        title={detail ? detail.supplier.name : 'Supplier Profile'}
        maxWidth="max-w-3xl"
      >
        {detail && (
          <div className="space-y-6">
            <div className="grid grid-cols-3 gap-3 rounded-xl bg-slate-50 p-4 text-xs">
              <div>
                <p className="text-slate-500">Total Purchased</p>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {formatInr(detail.supplier.total_purchased_paise)}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Total Paid</p>
                <p className="mt-1 text-base font-bold text-emerald-700">
                  {formatInr(detail.supplier.total_paid_paise)}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Outstanding</p>
                <p className="mt-1 text-base font-bold text-rose-700">
                  {formatInr(detail.supplier.outstanding_paise)}
                </p>
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase text-slate-600">
                Supplied Products ({detail.products.length})
              </h3>
              {detail.products.length === 0 ? (
                <p className="text-xs text-slate-400">No products linked to this supplier.</p>
              ) : (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {detail.products.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs"
                    >
                      <div>
                        <p className="font-medium text-slate-900">{p.name}</p>
                        <p className="text-slate-400">{p.sku}</p>
                      </div>
                      <div className="text-right">
                        <p className="font-semibold">{formatInr(p.purchase_cost_paise)}</p>
                        <p className="text-slate-500">Stock: {p.stock_quantity}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase text-slate-600">
                Purchase History ({detail.purchases.length})
              </h3>
              {detail.purchases.length === 0 ? (
                <p className="text-xs text-slate-400">No purchase orders yet.</p>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2">PO #</th>
                      <th className="py-2">Date</th>
                      <th className="py-2">Status</th>
                      <th className="py-2 text-right">Total</th>
                      <th className="py-2 text-right">Paid</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {detail.purchases.map((po) => (
                      <tr key={po.id}>
                        <td className="py-2 font-medium text-slate-900">{po.purchase_number}</td>
                        <td className="py-2 text-slate-500">{po.order_date}</td>
                        <td className="py-2">
                          <StatusBadge
                            label={po.status}
                            variant={po.status === 'received' ? 'success' : 'warning'}
                          />
                        </td>
                        <td className="py-2 text-right font-semibold">
                          {formatInr(po.total_paise)}
                        </td>
                        <td className="py-2 text-right">{formatInr(po.paid_paise)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
