import { useCallback, useEffect, useState } from 'react';
import { Edit3, Eye, Plus } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatInr } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { EmptyState, LoadingSkeleton, Modal, StatusBadge } from '../components/UiPrimitives';

interface CustomerRow {
  id: number;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
  order_count: number;
  total_spent_paise: number;
  balance_due_paise: number;
}

export function CustomersPage({ globalSearch }: { globalSearch: string }) {
  const { user } = useAuth();
  const canEdit = user?.role === 'owner' || user?.role === 'manager';

  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CustomerRow | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const [detail, setDetail] = useState<{
    customer: CustomerRow;
    sales: Array<{
      id: number;
      invoice_number: string;
      status: string;
      payment_status: string;
      total_paise: number;
      paid_paise: number;
      sale_date: string;
    }>;
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = globalSearch.trim()
        ? `?search=${encodeURIComponent(globalSearch.trim())}`
        : '';
      const res = await apiRequest<{ customers: CustomerRow[] }>(`/api/customers${qs}`);
      setCustomers(res.customers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load customers');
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
    setNotes('');
    setFormOpen(true);
  };

  const openEdit = (cu: CustomerRow) => {
    setEditing(cu);
    setName(cu.name);
    setPhone(cu.phone ?? '');
    setEmail(cu.email ?? '');
    setAddress(cu.address ?? '');
    setNotes(cu.notes ?? '');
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
        notes: notes.trim() || null,
      };
      if (editing) {
        await apiRequest(`/api/customers/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest('/api/customers', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      setFormOpen(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save customer');
    } finally {
      setSaving(false);
    }
  };

  const openDetail = async (id: number) => {
    try {
      const res = await apiRequest<NonNullable<typeof detail>>(`/api/customers/${id}`);
      setDetail(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load customer history');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Customers</h1>
          <p className="text-sm text-slate-500">
            Maintain customer directory, purchase history, and receivable balances
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
        >
          <Plus className="h-4 w-4" />
          Add Customer
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <LoadingSkeleton rows={5} />
      ) : customers.length === 0 ? (
        <EmptyState
          title="No customers found"
          description="Add repeat customers to link invoices and track balances."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Contact</th>
                  <th className="px-4 py-3 text-right">Orders</th>
                  <th className="px-4 py-3 text-right">Total Spent</th>
                  <th className="px-4 py-3 text-right">Balance Due</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {customers.map((cu) => (
                  <tr key={cu.id} className="hover:bg-slate-50/80">
                    <td className="px-4 py-3 font-semibold text-slate-900">{cu.name}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <p>{cu.phone || '—'}</p>
                      <p className="text-slate-400">{cu.email || ''}</p>
                    </td>
                    <td className="px-4 py-3 text-right">{cu.order_count}</td>
                    <td className="px-4 py-3 text-right font-medium text-emerald-700">
                      {formatInr(cu.total_spent_paise)}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-rose-700">
                      {formatInr(cu.balance_due_paise)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void openDetail(cu.id)}
                          className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
                          title="Purchase History"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openEdit(cu)}
                            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
                            title="Edit"
                          >
                            <Edit3 className="h-4 w-4" />
                          </button>
                        )}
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
        title={editing ? `Edit ${editing.name}` : 'Add Customer'}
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
              {saving ? 'Saving...' : 'Save Customer'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={detail !== null}
        onClose={() => setDetail(null)}
        title={detail ? `${detail.customer.name} — Sales History` : 'Customer History'}
        maxWidth="max-w-2xl"
      >
        {detail && (
          <div className="space-y-4">
            {detail.sales.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">
                No sales linked to this customer yet.
              </p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2">Invoice #</th>
                    <th className="py-2">Date</th>
                    <th className="py-2">Status</th>
                    <th className="py-2 text-right">Total</th>
                    <th className="py-2 text-right">Paid</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {detail.sales.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2 font-medium text-slate-900">{s.invoice_number}</td>
                      <td className="py-2 text-slate-500">{s.sale_date}</td>
                      <td className="py-2">
                        <StatusBadge
                          label={s.status === 'completed' ? s.payment_status : s.status}
                          variant={s.status === 'completed' ? 'success' : 'danger'}
                        />
                      </td>
                      <td className="py-2 text-right font-semibold">{formatInr(s.total_paise)}</td>
                      <td className="py-2 text-right">{formatInr(s.paid_paise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
