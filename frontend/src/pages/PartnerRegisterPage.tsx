import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  CheckCircle2,
  Download,
  Edit3,
  FileText,
  Handshake,
  Plus,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { EXPENSE_PAYMENT_METHODS, type PartnerEntryType } from '@bizops/shared';
import { apiRequest } from '../lib/api';
import {
  downloadCsv,
  downloadTablePdf,
  formatInr,
  formatInrPlain,
  rupeesInputToPaise,
  todayIsoDate,
} from '../lib/format';
import { useAuth } from '../context/AuthContext';
import {
  ConfirmDialog,
  EmptyState,
  LoadingSkeleton,
  Modal,
  StatCard,
  StatusBadge,
} from '../components/UiPrimitives';

interface PartnerRow {
  id: number;
  name: string;
  phone: string | null;
  email: string | null;
  share_bps: number;
  notes: string | null;
  is_active: number;
  expense_paid_paise: number;
  capital_in_paise: number;
  settlement_paise: number;
  drawing_paise: number;
  transfers_out_paise: number;
  transfers_in_paise: number;
  net_balance_paise: number;
}

interface SuggestedTransfer {
  from_partner_id: number;
  from_partner_name: string;
  to_partner_id: number;
  to_partner_name: string;
  amount_paise: number;
}

interface LedgerEntry {
  id: number;
  partner_id: number;
  partner_name: string;
  counterparty_partner_id: number | null;
  counterparty_partner_name: string | null;
  entry_type: PartnerEntryType;
  title: string;
  category: string | null;
  amount_paise: number;
  entry_date: string;
  payment_method: (typeof EXPENSE_PAYMENT_METHODS)[number];
  reference_no: string | null;
  notes: string | null;
  linked_expense_id: number | null;
  receipt_name: string | null;
  receipt_mime: string | null;
  has_receipt: number;
  recorded_by_name: string;
}

const ENTRY_TYPE_LABELS: Record<PartnerEntryType, string> = {
  expense_paid: 'Expense Paid',
  settlement: 'Settlement',
  partner_transfer: 'Partner Transfer',
  capital_in: 'Capital In',
  drawing: 'Drawing',
};

export function PartnerRegisterPage({ globalSearch }: { globalSearch: string }) {
  const { user } = useAuth();
  const [partners, setPartners] = useState<PartnerRow[]>([]);
  const [splitSuggestions, setSplitSuggestions] = useState<SuggestedTransfer[]>([]);
  const [totals, setTotals] = useState<{
    total_partner_expenses_paise: number;
    total_settled_paise: number;
    total_unsettled_paise: number;
  } | null>(null);
  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [expenseCategories, setExpenseCategories] = useState<Array<{ id: number; name: string }>>(
    [],
  );

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Filters
  const [partnerFilter, setPartnerFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Partner Modal
  const [partnerModalOpen, setPartnerModalOpen] = useState(false);
  const [editingPartner, setEditingPartner] = useState<PartnerRow | null>(null);
  const [pName, setPName] = useState('');
  const [pPhone, setPPhone] = useState('');
  const [pEmail, setPEmail] = useState('');
  const [pSharePct, setPSharePct] = useState('0');
  const [pNotes, setPNotes] = useState('');
  const [pActive, setPActive] = useState(true);

  // Ledger Entry Modal
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [entryType, setEntryType] = useState<PartnerEntryType>('expense_paid');
  const [partnerId, setPartnerId] = useState('');
  const [counterpartyId, setCounterpartyId] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Miscellaneous');
  const [amountRupees, setAmountRupees] = useState('');
  const [entryDate, setEntryDate] = useState(todayIsoDate());
  const [paymentMethod, setPaymentMethod] =
    useState<(typeof EXPENSE_PAYMENT_METHODS)[number]>('upi');
  const [referenceNo, setReferenceNo] = useState('');
  const [notes, setNotes] = useState('');
  const [linkExpense, setLinkExpense] = useState(true);
  const [receiptData, setReceiptData] = useState<string | null>(null);
  const [receiptName, setReceiptName] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<LedgerEntry | null>(null);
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
      if (partnerFilter !== 'all') qs.set('partner_id', partnerFilter);
      if (typeFilter !== 'all') qs.set('entry_type', typeFilter);
      if (dateFrom) qs.set('date_from', dateFrom);
      if (dateTo) qs.set('date_to', dateTo);
      if (globalSearch.trim()) qs.set('search', globalSearch.trim());

      const [partnersRes, ledgerRes, catRes] = await Promise.all([
        apiRequest<{
          partners: PartnerRow[];
          split_suggestions: SuggestedTransfer[];
          totals: typeof totals;
        }>('/api/partners'),
        apiRequest<{ entries: LedgerEntry[] }>(`/api/partners/ledger?${qs.toString()}`),
        apiRequest<{ categories: Array<{ id: number; name: string }> }>('/api/expenses/categories'),
      ]);

      setPartners(partnersRes.partners);
      setSplitSuggestions(partnersRes.split_suggestions);
      setTotals(partnersRes.totals);
      setEntries(ledgerRes.entries);
      setExpenseCategories(catRes.categories);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load partner register');
    } finally {
      setLoading(false);
    }
  }, [partnerFilter, typeFilter, dateFrom, dateTo, globalSearch]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openCreatePartner = () => {
    setEditingPartner(null);
    setPName('');
    setPPhone('');
    setPEmail('');
    setPSharePct('0');
    setPNotes('');
    setPActive(true);
    setPartnerModalOpen(true);
  };

  const openEditPartner = (p: PartnerRow) => {
    setEditingPartner(p);
    setPName(p.name);
    setPPhone(p.phone ?? '');
    setPEmail(p.email ?? '');
    setPSharePct((p.share_bps / 100).toString());
    setPNotes(p.notes ?? '');
    setPActive(p.is_active === 1);
    setPartnerModalOpen(true);
  };

  const handleSavePartner = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        name: pName.trim(),
        phone: pPhone.trim() || null,
        email: pEmail.trim() || null,
        share_bps: Math.min(10_000, Math.max(0, Math.round((Number(pSharePct) || 0) * 100))),
        notes: pNotes.trim() || null,
        is_active: pActive,
      };
      if (editingPartner) {
        await apiRequest(`/api/partners/${editingPartner.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest('/api/partners', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      setPartnerModalOpen(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save partner');
    } finally {
      setSaving(false);
    }
  };

  const openEntryModal = (
    type: PartnerEntryType,
    prefill?: {
      partnerId?: number;
      counterpartyId?: number;
      amountPaise?: number;
      title?: string;
    },
  ) => {
    const activePartners = partners.filter((p) => p.is_active === 1);
    const defaultPartner = prefill?.partnerId ?? activePartners[0]?.id ?? partners[0]?.id;
    const defaultCounterparty =
      prefill?.counterpartyId ?? activePartners.find((p) => p.id !== defaultPartner)?.id;

    setEntryType(type);
    setPartnerId(defaultPartner ? String(defaultPartner) : '');
    setCounterpartyId(defaultCounterparty ? String(defaultCounterparty) : '');
    setTitle(prefill?.title ?? (type === 'settlement' ? 'Partner Expense Settlement' : ''));
    setCategory(expenseCategories[0]?.name ?? 'Miscellaneous');
    setAmountRupees(prefill?.amountPaise ? (prefill.amountPaise / 100).toFixed(2) : '');
    setEntryDate(todayIsoDate());
    setPaymentMethod('upi');
    setReferenceNo('');
    setNotes('');
    setLinkExpense(true);
    setReceiptData(null);
    setReceiptName(null);
    setEntryModalOpen(true);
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

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await apiRequest('/api/partners/ledger', {
        method: 'POST',
        body: JSON.stringify({
          partner_id: Number(partnerId),
          counterparty_partner_id:
            entryType === 'partner_transfer' && counterpartyId ? Number(counterpartyId) : null,
          entry_type: entryType,
          title: title.trim(),
          category: entryType === 'expense_paid' ? category : null,
          amount_paise: rupeesInputToPaise(amountRupees),
          entry_date: entryDate,
          payment_method: paymentMethod,
          reference_no: referenceNo.trim() || null,
          notes: notes.trim() || null,
          record_in_business_expenses: entryType === 'expense_paid' ? linkExpense : false,
          receipt_data: receiptData,
          receipt_name: receiptName,
        }),
      });
      setEntryModalOpen(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save register entry');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteEntry = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    setError('');
    try {
      await apiRequest(`/api/partners/ledger/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete entry');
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
      }>(`/api/partners/ledger/${id}/receipt`);
      setReceiptPreview({
        data: res.receipt_data,
        mime: res.receipt_mime,
        name: res.receipt_name || 'receipt',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load receipt');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Partner Expense & Settlement Register
          </h1>
          <p className="text-sm text-slate-500">
            Track out-of-pocket partner expenses, capital advances, reimbursements, and partner
            settlements
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              downloadCsv(
                `partner-register-${todayIsoDate()}.csv`,
                ['Date', 'Type', 'Partner', 'To Partner', 'Title', 'Category', 'Method', 'Ref', 'Amount (INR)'],
                entries.map((e) => [
                  e.entry_date,
                  ENTRY_TYPE_LABELS[e.entry_type],
                  e.partner_name,
                  e.counterparty_partner_name || '',
                  e.title,
                  e.category || '',
                  e.payment_method,
                  e.reference_no || '',
                  formatInrPlain(e.amount_paise),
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
                'Partner Expense & Settlement Register',
                `Generated on ${todayIsoDate()} · Unsettled Owed: INR ${formatInrPlain(totals?.total_unsettled_paise ?? 0)}`,
                ['Date', 'Type', 'Partner', 'Title', 'Method', 'Amount (INR)'],
                entries.map((e) => [
                  e.entry_date,
                  ENTRY_TYPE_LABELS[e.entry_type],
                  e.counterparty_partner_name
                    ? `${e.partner_name} -> ${e.counterparty_partner_name}`
                    : e.partner_name,
                  e.title,
                  e.payment_method.toUpperCase(),
                  formatInrPlain(e.amount_paise),
                ]),
                `partner-register-${todayIsoDate()}.pdf`,
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export PDF
          </button>
          <button
            type="button"
            onClick={openCreatePartner}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <UserPlus className="h-3.5 w-3.5" />
            Add Partner
          </button>
          {partners.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => openEntryModal('settlement')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Record Settlement
              </button>
              <button
                type="button"
                onClick={() => openEntryModal('expense_paid')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                Record Partner Expense
              </button>
            </>
          )}
        </div>
      </div>

      {totals && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard
            label="Partner-Paid Expenses"
            value={formatInr(totals.total_partner_expenses_paise)}
            subtext="Total paid out of pocket"
            icon={<Handshake className="h-5 w-5" />}
            tone="neutral"
          />
          <StatCard
            label="Business Reimbursements"
            value={formatInr(totals.total_settled_paise)}
            subtext="Settled back to partners"
            icon={<CheckCircle2 className="h-5 w-5" />}
            tone="positive"
          />
          <StatCard
            label="Total Unsettled Owed"
            value={formatInr(totals.total_unsettled_paise)}
            subtext="Outstanding credit across partners"
            icon={<ArrowRightLeft className="h-5 w-5" />}
            tone={totals.total_unsettled_paise > 0 ? 'warning' : 'positive'}
          />
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* Partner Balance Cards */}
      {partners.length === 0 && !loading ? (
        <EmptyState
          title="No partners added yet"
          description="Add your business partners first so you can record partner-paid expenses and settlements."
          action={
            <button
              type="button"
              onClick={openCreatePartner}
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white"
            >
              Add First Partner
            </button>
          }
        />
      ) : (
        partners.length > 0 && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {partners.map((p) => {
              const owed = p.net_balance_paise;
              return (
                <div
                  key={p.id}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-base font-bold text-slate-900">{p.name}</h3>
                          {p.is_active === 0 && <StatusBadge label="Inactive" variant="neutral" />}
                        </div>
                        <p className="text-xs text-slate-500">
                          {p.share_bps > 0 ? `Share: ${(p.share_bps / 100).toFixed(2)}%` : 'Equal split'}
                          {p.phone ? ` · ${p.phone}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => openEditPartner(p)}
                        title="Edit Partner"
                        className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="mt-4 grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3 text-xs">
                      <div>
                        <p className="text-slate-500">Expenses Paid</p>
                        <p className="font-semibold text-slate-900">
                          {formatInr(p.expense_paid_paise)}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Capital Added</p>
                        <p className="font-semibold text-slate-900">
                          {formatInr(p.capital_in_paise)}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Settled / Drawn</p>
                        <p className="font-semibold text-slate-900">
                          {formatInr(p.settlement_paise + p.drawing_paise)}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Partner Transfers</p>
                        <p className="font-semibold text-slate-900">
                          +{formatInr(p.transfers_out_paise)} / -{formatInr(p.transfers_in_paise)}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                    <div>
                      <p className="text-[11px] font-medium uppercase text-slate-400">
                        {owed > 0 ? 'Owed to Partner' : owed < 0 ? 'Partner Overdrawn' : 'Balanced'}
                      </p>
                      <p
                        className={`text-lg font-bold ${
                          owed > 0
                            ? 'text-emerald-700'
                            : owed < 0
                              ? 'text-rose-700'
                              : 'text-slate-700'
                        }`}
                      >
                        {formatInr(Math.abs(owed))}
                      </p>
                    </div>
                    {owed > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          openEntryModal('settlement', {
                            partnerId: p.id,
                            amountPaise: owed,
                            title: `Settlement to ${p.name}`,
                          })
                        }
                        className="rounded-lg bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                      >
                        Settle {formatInr(owed)}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}

      {/* Split / Equalizer Suggestions */}
      {splitSuggestions.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-amber-900">
            Suggested Partner-to-Partner Equalizer Transfers
          </h2>
          <p className="mt-0.5 text-xs text-amber-800">
            To equalize unsettled partner contributions directly between partners (by configured share
            % or equal split):
          </p>
          <div className="mt-3 flex flex-wrap gap-2.5">
            {splitSuggestions.map((s, idx) => (
              <div
                key={idx}
                className="flex items-center gap-3 rounded-lg border border-amber-200 bg-white px-3.5 py-2 text-xs shadow-2xs"
              >
                <span className="font-medium text-slate-800">
                  <strong>{s.from_partner_name}</strong> → <strong>{s.to_partner_name}</strong>:{' '}
                  <span className="font-bold text-emerald-700">{formatInr(s.amount_paise)}</span>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    openEntryModal('partner_transfer', {
                      partnerId: s.from_partner_id,
                      counterpartyId: s.to_partner_id,
                      amountPaise: s.amount_paise,
                      title: `Partner split settlement: ${s.from_partner_name} to ${s.to_partner_name}`,
                    })
                  }
                  className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"
                >
                  Record Transfer
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filters */}
      {partners.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
          <select
            value={partnerFilter}
            onChange={(e) => setPartnerFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All Partners</option>
            {partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All Entry Types</option>
            <option value="expense_paid">Expense Paid by Partner</option>
            <option value="settlement">Business Settlement</option>
            <option value="partner_transfer">Partner-to-Partner Transfer</option>
            <option value="capital_in">Capital Contribution</option>
            <option value="drawing">Drawing / Withdrawal</option>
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
      )}

      {/* Register Table */}
      {loading ? (
        <LoadingSkeleton rows={5} />
      ) : (
        partners.length > 0 &&
        (entries.length === 0 ? (
          <EmptyState
            title="No register entries yet"
            description="Record an out-of-pocket partner expense, capital contribution, or settlement."
          />
        ) : (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">Partner</th>
                    <th className="px-4 py-3">Details</th>
                    <th className="px-4 py-3">Method / Ref</th>
                    <th className="px-4 py-3 text-right">Amount</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {entries.map((item) => {
                    const variant =
                      item.entry_type === 'expense_paid' || item.entry_type === 'capital_in'
                        ? 'info'
                        : item.entry_type === 'settlement' ||
                            item.entry_type === 'partner_transfer'
                          ? 'success'
                          : 'warning';
                    return (
                      <tr key={item.id} className="hover:bg-slate-50/80">
                        <td className="px-4 py-3 text-xs whitespace-nowrap text-slate-600">
                          {item.entry_date}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge label={ENTRY_TYPE_LABELS[item.entry_type]} variant={variant} />
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold text-slate-900">
                          {item.partner_name}
                          {item.counterparty_partner_name && (
                            <span className="font-normal text-slate-500">
                              {' '}
                              → {item.counterparty_partner_name}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-slate-900">{item.title}</p>
                          <p className="text-[11px] text-slate-500">
                            {item.category ? `${item.category}` : ''}
                            {item.linked_expense_id ? ' · Synced to Business Expenses' : ''}
                            {item.notes ? ` · ${item.notes}` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          <span className="uppercase">{item.payment_method.replace('_', ' ')}</span>
                          {item.reference_no && (
                            <p className="text-[11px] text-slate-400">Ref: {item.reference_no}</p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-slate-900">
                          {formatInr(item.amount_paise)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            {item.has_receipt === 1 && (
                              <button
                                type="button"
                                onClick={() => void viewReceipt(item.id)}
                                title="View Receipt"
                                className="rounded-lg p-1.5 text-sky-600 hover:bg-sky-50"
                              >
                                <FileText className="h-4 w-4" />
                              </button>
                            )}
                            {user?.role === 'owner' && (
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(item)}
                                title="Delete Entry"
                                className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}

      {/* Add / Edit Partner Modal */}
      <Modal
        open={partnerModalOpen}
        onClose={() => setPartnerModalOpen(false)}
        title={editingPartner ? `Edit Partner — ${editingPartner.name}` : 'Add Business Partner'}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSavePartner} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Partner Name *</label>
              <input
                type="text"
                required
                value={pName}
                onChange={(e) => setPName(e.target.value)}
                placeholder="e.g., Rahul Sharma"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Share % (0 = Equal Split)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="100"
                value={pSharePct}
                onChange={(e) => setPSharePct(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Phone</label>
              <input
                type="text"
                value={pPhone}
                onChange={(e) => setPPhone(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Email</label>
              <input
                type="email"
                value={pEmail}
                onChange={(e) => setPEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">Notes</label>
            <input
              type="text"
              value={pNotes}
              onChange={(e) => setPNotes(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          {editingPartner && (
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={pActive}
                onChange={(e) => setPActive(e.target.checked)}
              />
              Partner is active
            </label>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => setPartnerModalOpen(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white"
            >
              {saving ? 'Saving...' : 'Save Partner'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Record Register Entry Modal */}
      <Modal
        open={entryModalOpen}
        onClose={() => setEntryModalOpen(false)}
        title="Record Partner Register Entry"
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSaveEntry} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Entry Type *</label>
              <select
                value={entryType}
                onChange={(e) => setEntryType(e.target.value as PartnerEntryType)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="expense_paid">Partner Paid Business Expense</option>
                <option value="settlement">Business Reimbursement / Settlement</option>
                <option value="partner_transfer">Partner-to-Partner Settlement</option>
                <option value="capital_in">Partner Capital / Advance In</option>
                <option value="drawing">Partner Drawing / Withdrawal</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                {entryType === 'partner_transfer' ? 'From Partner (Payer) *' : 'Partner *'}
              </label>
              <select
                required
                value={partnerId}
                onChange={(e) => setPartnerId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {partners.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {entryType === 'partner_transfer' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                To Partner (Recipient) *
              </label>
              <select
                required
                value={counterpartyId}
                onChange={(e) => setCounterpartyId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {partners
                  .filter((p) => String(p.id) !== partnerId)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Title / Description *</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Courier charges paid personally"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            {entryType === 'expense_paid' ? (
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Expense Category
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  {expenseCategories.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Reference # (UPI / UTR / Cheque)
                </label>
                <input
                  type="text"
                  value={referenceNo}
                  onChange={(e) => setReferenceNo(e.target.value)}
                  placeholder="Optional transaction ID"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            )}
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
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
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

          {entryType === 'expense_paid' && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Reference # (Optional)
                </label>
                <input
                  type="text"
                  value={referenceNo}
                  onChange={(e) => setReferenceNo(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex items-end pb-2">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={linkExpense}
                    onChange={(e) => setLinkExpense(e.target.checked)}
                  />
                  Also record in Business Operating Expenses (P&amp;L)
                </label>
              </div>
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

          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Receipt / Proof Attachment (PNG/JPEG/WebP/PDF, max 340 KB)
            </label>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,application/pdf"
              onChange={(e) => handleReceiptFile(e.target.files?.[0])}
              className="mt-1 text-xs text-slate-600"
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => setEntryModalOpen(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white"
            >
              {saving ? 'Saving...' : 'Save Entry'}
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

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDeleteEntry()}
        title={`Delete register entry "${deleteTarget?.title}"?`}
        description={
          deleteTarget?.linked_expense_id
            ? 'This will remove the partner register entry AND its linked Business Operating Expense record.'
            : 'This permanently deletes this entry from the partner register and logs it in the audit trail.'
        }
        confirmLabel="Delete Entry"
        loading={saving}
      />
    </div>
  );
}
