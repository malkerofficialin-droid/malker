import { useCallback, useEffect, useState } from 'react';
import { Download, Edit3, FileText, Plus, Tag, Trash2 } from 'lucide-react';
import { EXPENSE_PAYMENT_METHODS } from '@bizops/shared';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest } from '../lib/api';
import {
  downloadCsv,
  downloadTablePdf,
  formatInr,
  formatInrPlain,
  paiseToRupeesInput,
  rupeesInputToPaise,
  todayIsoDate,
} from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { ConfirmDialog, EmptyState, LoadingSkeleton, Modal } from '../components/UiPrimitives';

interface ExpenseRow {
  id: number;
  title: string;
  category: string;
  amount_paise: number;
  expense_date: string;
  payment_method: (typeof EXPENSE_PAYMENT_METHODS)[number];
  description: string | null;
  receipt_name: string | null;
  receipt_mime: string | null;
  has_receipt: number;
  recorded_by_name: string;
}

interface ExpenseCategoryItem {
  id: number;
  name: string;
  description: string | null;
  expense_count?: number;
}

export function ExpensesPage({ globalSearch }: { globalSearch: string }) {
  const { user } = useAuth();
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
  const [categories, setCategories] = useState<ExpenseCategoryItem[]>([]);
  const [byCategory, setByCategory] = useState<
    Array<{ category: string; count: number; total_paise: number }>
  >([]);
  const [byMonth, setByMonth] = useState<Array<{ month: string; total_paise: number }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [categoryFilter, setCategoryFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ExpenseRow | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Miscellaneous');
  const [newCategoryName, setNewCategoryName] = useState('');
  const [addingCat, setAddingCat] = useState(false);
  const [catManagerOpen, setCatManagerOpen] = useState(false);
  const [catEditId, setCatEditId] = useState<number | null>(null);
  const [catEditName, setCatEditName] = useState('');
  const [amountRupees, setAmountRupees] = useState('');
  const [expenseDate, setExpenseDate] = useState(todayIsoDate());
  const [paymentMethod, setPaymentMethod] =
    useState<(typeof EXPENSE_PAYMENT_METHODS)[number]>('cash');
  const [description, setDescription] = useState('');
  const [receiptData, setReceiptData] = useState<string | null | undefined>(undefined);
  const [receiptName, setReceiptName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<ExpenseRow | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<{
    data: string;
    mime: string;
    name: string;
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (globalSearch.trim()) qs.set('search', globalSearch.trim());
      if (categoryFilter !== 'all') qs.set('category', categoryFilter);
      if (dateFrom) qs.set('date_from', dateFrom);
      if (dateTo) qs.set('date_to', dateTo);

      const [res, catRes] = await Promise.all([
        apiRequest<{
          expenses: ExpenseRow[];
          byCategory: typeof byCategory;
          byMonth: typeof byMonth;
        }>(`/api/expenses?${qs.toString()}`),
        apiRequest<{ categories: ExpenseCategoryItem[] }>('/api/expenses/categories'),
      ]);
      setExpenses(res.expenses);
      setByCategory(res.byCategory);
      setByMonth(res.byMonth);
      setCategories(catRes.categories);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load expenses');
    } finally {
      setLoading(false);
    }
  }, [globalSearch, categoryFilter, dateFrom, dateTo]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openCreate = () => {
    setEditing(null);
    setTitle('');
    setCategory(categories[0]?.name ?? 'Miscellaneous');
    setAmountRupees('');
    setExpenseDate(todayIsoDate());
    setPaymentMethod('cash');
    setDescription('');
    setReceiptData(undefined);
    setReceiptName(null);
    setFormOpen(true);
  };

  const handleAddCategory = async () => {
    if (!newCategoryName.trim()) return;
    setAddingCat(true);
    setError('');
    try {
      const res = await apiRequest<{ category: ExpenseCategoryItem }>('/api/expenses/categories', {
        method: 'POST',
        body: JSON.stringify({ name: newCategoryName.trim() }),
      });
      setNewCategoryName('');
      setCategories((prev) => [...prev, { ...res.category, expense_count: 0 }]);
      setCategory(res.category.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add expense category');
    } finally {
      setAddingCat(false);
    }
  };

  const handleRenameCategory = async (id: number) => {
    if (!catEditName.trim()) return;
    setAddingCat(true);
    setError('');
    try {
      await apiRequest(`/api/expenses/categories/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ name: catEditName.trim() }),
      });
      setCatEditId(null);
      setCatEditName('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rename category');
    } finally {
      setAddingCat(false);
    }
  };

  const handleDeleteCategory = async (id: number, name: string) => {
    setAddingCat(true);
    setError('');
    try {
      await apiRequest(`/api/expenses/categories/${id}`, { method: 'DELETE' });
      if (categoryFilter === name) setCategoryFilter('all');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete category');
    } finally {
      setAddingCat(false);
    }
  };

  const openEdit = (eRow: ExpenseRow) => {
    setEditing(eRow);
    setTitle(eRow.title);
    setCategory(eRow.category);
    setAmountRupees(paiseToRupeesInput(eRow.amount_paise));
    setExpenseDate(eRow.expense_date);
    setPaymentMethod(eRow.payment_method);
    setDescription(eRow.description ?? '');
    setReceiptData(undefined);
    setReceiptName(eRow.receipt_name);
    setFormOpen(true);
  };

  const handleReceiptFile = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 340 * 1024) {
      setError('Receipt attachment must be 340 KB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setReceiptData(reader.result);
        setReceiptName(file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        title: title.trim(),
        category,
        amount_paise: rupeesInputToPaise(amountRupees),
        expense_date: expenseDate,
        payment_method: paymentMethod,
        description: description.trim() || null,
        ...(receiptData !== undefined ? { receipt_data: receiptData, receipt_name: receiptName } : {}),
      };
      if (editing) {
        await apiRequest(`/api/expenses/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest('/api/expenses', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      setFormOpen(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save expense');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await apiRequest(`/api/expenses/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete expense');
    } finally {
      setSaving(false);
    }
  };

  const viewReceipt = async (id: number) => {
    try {
      const res = await apiRequest<{
        receipt_data: string;
        receipt_mime: string;
        receipt_name: string;
      }>(`/api/expenses/${id}/receipt`);
      setReceiptPreview({
        data: res.receipt_data,
        mime: res.receipt_mime,
        name: res.receipt_name || 'receipt',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load receipt');
    }
  };

  const totalPaise = expenses.reduce((s, e) => s + e.amount_paise, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Expense Management</h1>
          <p className="text-sm text-slate-500">
            Track operating expenses, receipts, and category breakdowns
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              downloadCsv(
                `expenses-${todayIsoDate()}.csv`,
                ['ID', 'Date', 'Title', 'Category', 'Method', 'Amount (INR)', 'Recorded By'],
                expenses.map((e) => [
                  e.id,
                  e.expense_date,
                  e.title,
                  e.category,
                  e.payment_method,
                  formatInrPlain(e.amount_paise),
                  e.recorded_by_name,
                ]),
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() =>
              downloadTablePdf(
                'Expense Report',
                `Generated on ${todayIsoDate()} · Total: INR ${formatInrPlain(totalPaise)}`,
                ['ID', 'Date', 'Title', 'Category', 'Method', 'Amount (INR)'],
                expenses.map((e) => [
                  e.id,
                  e.expense_date,
                  e.title,
                  e.category,
                  e.payment_method.toUpperCase(),
                  formatInrPlain(e.amount_paise),
                ]),
                `expense-report-${todayIsoDate()}.pdf`,
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export PDF
          </button>
          <button
            type="button"
            onClick={() => setCatManagerOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Tag className="h-3.5 w-3.5" />
            Categories
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            <Plus className="h-4 w-4" />
            Add Expense
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          />
        </div>
        <div className="text-sm font-semibold text-rose-700">
          Filtered Total: {formatInr(totalPaise)}
        </div>
      </div>

      {/* Charts */}
      {byCategory.length > 0 && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="mb-3 text-sm font-semibold text-slate-900">Expenses by Category</h2>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={byCategory.map((b) => ({
                    category: b.category,
                    amount: Number((b.total_paise / 100).toFixed(2)),
                  }))}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="category" tick={{ fontSize: 10 }} stroke="#64748b" />
                  <YAxis tick={{ fontSize: 11 }} stroke="#64748b" />
                  <Tooltip formatter={(val: number) => `₹${val.toLocaleString('en-IN')}`} />
                  <Bar dataKey="amount" name="Amount" fill="#e11d48" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="mb-3 text-sm font-semibold text-slate-900">Monthly Expense Trend</h2>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={byMonth.map((m) => ({
                    month: m.month,
                    amount: Number((m.total_paise / 100).toFixed(2)),
                  }))}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="#64748b" />
                  <YAxis tick={{ fontSize: 11 }} stroke="#64748b" />
                  <Tooltip formatter={(val: number) => `₹${val.toLocaleString('en-IN')}`} />
                  <Bar dataKey="amount" name="Expenses" fill="#0f172a" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <LoadingSkeleton rows={5} />
      ) : expenses.length === 0 ? (
        <EmptyState
          title="No expenses recorded"
          description="Add rent, utilities, salaries, transport, or miscellaneous operating expenses."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Title</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Method</th>
                  <th className="px-4 py-3">Recorded By</th>
                  <th className="px-4 py-3 text-right">Amount</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {expenses.map((ex) => (
                  <tr key={ex.id} className="hover:bg-slate-50/80">
                    <td className="px-4 py-3 text-xs text-slate-600">{ex.expense_date}</td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{ex.title}</p>
                      {ex.description && (
                        <p className="text-xs text-slate-400">{ex.description}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">{ex.category}</td>
                    <td className="px-4 py-3 text-xs uppercase text-slate-600">
                      {ex.payment_method.replace('_', ' ')}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">{ex.recorded_by_name}</td>
                    <td className="px-4 py-3 text-right font-semibold text-rose-700">
                      {formatInr(ex.amount_paise)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        {ex.has_receipt === 1 && (
                          <button
                            type="button"
                            onClick={() => void viewReceipt(ex.id)}
                            title="View Receipt"
                            className="rounded-lg p-1.5 text-sky-600 hover:bg-sky-50"
                          >
                            <FileText className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEdit(ex)}
                          title="Edit"
                          className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        {user?.role === 'owner' && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(ex)}
                            title="Delete"
                            className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="h-4 w-4" />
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
        title={editing ? 'Edit Expense' : 'Record New Expense'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Title *</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Shop Electricity Bill"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Category *</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
              <div className="mt-1.5 flex gap-1.5">
                <input
                  type="text"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  placeholder="Quick add custom category..."
                  className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs"
                />
                <button
                  type="button"
                  disabled={addingCat || !newCategoryName.trim()}
                  onClick={() => void handleAddCategory()}
                  className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200 disabled:opacity-50"
                >
                  Add
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Amount (INR) *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={amountRupees}
                onChange={(e) => setAmountRupees(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Date *</label>
              <input
                type="date"
                required
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Payment Method</label>
              <select
                value={paymentMethod}
                onChange={(e) =>
                  setPaymentMethod(e.target.value as (typeof EXPENSE_PAYMENT_METHODS)[number])
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase"
              >
                {EXPENSE_PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m.replace('_', ' ')}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">Description</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Receipt Attachment (PNG/JPEG/WebP/PDF, max 340 KB)
            </label>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,application/pdf"
              onChange={(e) => handleReceiptFile(e.target.files?.[0])}
              className="mt-1 text-xs text-slate-600"
            />
            {receiptName && <p className="mt-1 text-xs text-slate-500">Selected: {receiptName}</p>}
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
              {saving ? 'Saving...' : editing ? 'Update Expense' : 'Save Expense'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={receiptPreview !== null}
        onClose={() => setReceiptPreview(null)}
        title={receiptPreview?.name ?? 'Receipt Attachment'}
        maxWidth="max-w-2xl"
      >
        {receiptPreview &&
          (receiptPreview.mime === 'application/pdf' ? (
            <iframe
              src={receiptPreview.data}
              title={receiptPreview.name}
              className="h-[70vh] w-full rounded-lg border border-slate-200"
            />
          ) : (
            <img
              src={receiptPreview.data}
              alt={receiptPreview.name}
              className="mx-auto max-h-[70vh] rounded-lg border border-slate-200 object-contain"
            />
          ))}
      </Modal>

      <Modal
        open={catManagerOpen}
        onClose={() => {
          setCatManagerOpen(false);
          setCatEditId(null);
        }}
        title="Custom Expense Categories"
        subtitle="Add, rename, or delete expense categories"
        maxWidth="max-w-lg"
      >
        <div className="space-y-4">
          <div className="flex gap-2">
            <input
              type="text"
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              placeholder="New expense category (e.g., Fuel, Software)..."
              className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <button
              type="button"
              disabled={addingCat || !newCategoryName.trim()}
              onClick={() => void handleAddCategory()}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              Add
            </button>
          </div>

          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
            {categories.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                {catEditId === c.id ? (
                  <div className="flex flex-1 gap-2">
                    <input
                      type="text"
                      value={catEditName}
                      onChange={(e) => setCatEditName(e.target.value)}
                      className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1 text-sm"
                    />
                    <button
                      type="button"
                      disabled={addingCat}
                      onClick={() => void handleRenameCategory(c.id)}
                      className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-medium text-white"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setCatEditId(null)}
                      className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <>
                    <div>
                      <p className="text-sm font-medium text-slate-900">{c.name}</p>
                      <p className="text-[11px] text-slate-400">
                        {c.expense_count ?? 0} expense(s)
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setCatEditId(c.id);
                          setCatEditName(c.name);
                        }}
                        title="Rename category"
                        className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        disabled={addingCat}
                        onClick={() => void handleDeleteCategory(c.id, c.name)}
                        title="Delete category"
                        className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDelete()}
        title={`Delete expense "${deleteTarget?.title}"?`}
        description="This permanently removes the expense record and logs the deletion in the audit trail."
        confirmLabel="Delete Expense"
        loading={saving}
      />
    </div>
  );
}
