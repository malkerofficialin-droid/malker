import { useCallback, useEffect, useState } from 'react';
import {
  ArrowUpDown,
  BookOpen,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileText,
  Handshake,
  Landmark,
  Plus,
  RotateCcw,
  UserPlus,
} from 'lucide-react';
import { EXPENSE_PAYMENT_METHODS } from '@bizops/shared';
import { apiRequest } from '../lib/api';
import {
  downloadCsv,
  downloadTablePdf,
  formatDateTime,
  formatInr,
  formatInrPlain,
  paiseToRupeesInput,
  rupeesInputToPaise,
  todayIsoDate,
} from '../lib/format';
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
  partner_code: string;
  name: string;
  phone: string | null;
  email: string | null;
  joining_date: string;
  notes: string | null;
  is_active: number;
  approved_expenses_paise: number;
  pending_expenses_paise: number;
  reimbursements_received_paise: number;
  outstanding_reimbursement_paise: number;
  capital_contributed_paise: number;
}

interface PartnerExpenseRow {
  id: number;
  expense_code: string;
  partner_id: number;
  partner_name: string;
  partner_code: string;
  transaction_date: string;
  category: string;
  description: string;
  amount_paise: number;
  payment_method: (typeof EXPENSE_PAYMENT_METHODS)[number];
  notes: string | null;
  receipt_name: string | null;
  receipt_mime: string | null;
  has_receipt: number;
  status: 'pending' | 'approved' | 'reversed';
  linked_expense_id: number | null;
  reversal_reason: string | null;
  created_by_name: string;
  approved_by_name: string | null;
  reversed_by_name: string | null;
  created_at: string;
}

interface PartnerSettlementRow {
  id: number;
  settlement_code: string;
  partner_id: number;
  partner_name: string;
  partner_code: string;
  settlement_date: string;
  settlement_type: 'partial' | 'full';
  amount_paise: number;
  payment_method: (typeof EXPENSE_PAYMENT_METHODS)[number];
  payment_reference: string;
  notes: string | null;
  status: 'completed' | 'reversed';
  recorded_by_name: string;
  reversed_by_name: string | null;
}

interface PartnerCapitalRow {
  id: number;
  contribution_code: string;
  partner_id: number;
  partner_name: string;
  partner_code: string;
  contribution_date: string;
  amount_paise: number;
  payment_method: (typeof EXPENSE_PAYMENT_METHODS)[number];
  transaction_reference: string;
  notes: string | null;
  status: 'recorded' | 'reversed';
  recorded_by_name: string;
  reversed_by_name: string | null;
}

interface JournalRow {
  id: number;
  entry_date: string;
  reference_type: string;
  reference_code: string;
  partner_name: string | null;
  debit_account: string;
  credit_account: string;
  amount_paise: number;
  narration: string;
  created_by_name: string;
}

interface PartnerReportsData {
  partner_wise_expenses: Array<{
    partner_id: number;
    partner_code: string;
    partner_name: string;
    expense_count: number;
    total_approved_paise: number;
  }>;
  outstanding_reimbursements: Array<{
    partner_id: number;
    partner_code: string;
    partner_name: string;
    is_active: number;
    approved_expenses_paise: number;
    reimbursements_received_paise: number;
    outstanding_reimbursement_paise: number;
  }>;
  settlement_history: Array<{
    settlement_code: string;
    settlement_date: string;
    settlement_type: string;
    amount_paise: number;
    payment_method: string;
    payment_reference: string;
    partner_code: string;
    partner_name: string;
  }>;
  capital_contributions: Array<{
    contribution_code: string;
    contribution_date: string;
    amount_paise: number;
    payment_method: string;
    transaction_reference: string;
    notes: string | null;
    partner_code: string;
    partner_name: string;
  }>;
}

type ActiveTab = 'dashboard' | 'expenses' | 'settlements' | 'capital' | 'journal' | 'reports';

export function PartnerRegisterPage({ globalSearch }: { globalSearch: string }) {
  const [tab, setTab] = useState<ActiveTab>('dashboard');
  const [partners, setPartners] = useState<PartnerRow[]>([]);
  const [totals, setTotals] = useState<{
    total_partner_expenses_paise: number;
    total_pending_expenses_paise: number;
    total_reimbursements_paise: number;
    outstanding_reimbursements_paise: number;
    total_capital_contributions_paise: number;
  } | null>(null);
  const [expenseCategories, setExpenseCategories] = useState<Array<{ id: number; name: string }>>(
    [],
  );
  const [expenses, setExpenses] = useState<PartnerExpenseRow[]>([]);
  const [settlements, setSettlements] = useState<PartnerSettlementRow[]>([]);
  const [contributions, setContributions] = useState<PartnerCapitalRow[]>([]);
  const [journal, setJournal] = useState<JournalRow[]>([]);
  const [reports, setReports] = useState<PartnerReportsData | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // Filters
  const [partnerFilter, setPartnerFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState('transaction_date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [reportType, setReportType] = useState<
    'partner_wise' | 'outstanding' | 'settlements' | 'capital'
  >('partner_wise');

  // Partner Form Modal
  const [partnerModalOpen, setPartnerModalOpen] = useState(false);
  const [editingPartner, setEditingPartner] = useState<PartnerRow | null>(null);
  const [pCode, setPCode] = useState('');
  const [pName, setPName] = useState('');
  const [pPhone, setPPhone] = useState('');
  const [pEmail, setPEmail] = useState('');
  const [pJoiningDate, setPJoiningDate] = useState(todayIsoDate());
  const [pNotes, setPNotes] = useState('');
  const [pActive, setPActive] = useState(true);

  // Partner History Modal
  const [historyData, setHistoryData] = useState<{
    partner: PartnerRow;
    expenses: PartnerExpenseRow[];
    settlements: PartnerSettlementRow[];
    capital_contributions: PartnerCapitalRow[];
  } | null>(null);

  // Partner Expense Modal
  const [expModalOpen, setExpModalOpen] = useState(false);
  const [editingExp, setEditingExp] = useState<PartnerExpenseRow | null>(null);
  const [expPartnerId, setExpPartnerId] = useState('');
  const [expDate, setExpDate] = useState(todayIsoDate());
  const [expCategory, setExpCategory] = useState('Miscellaneous');
  const [expDesc, setExpDesc] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expMethod, setExpMethod] = useState<(typeof EXPENSE_PAYMENT_METHODS)[number]>('upi');
  const [expNotes, setExpNotes] = useState('');
  const [expApproveNow, setExpApproveNow] = useState(true);
  const [expReceiptData, setExpReceiptData] = useState<string | null | undefined>(undefined);
  const [expReceiptName, setExpReceiptName] = useState<string | null>(null);

  // Settlement Modal
  const [setModalOpen, setSetModalOpen] = useState(false);
  const [setPartnerId, setSetPartnerId] = useState('');
  const [setDate, setSetDate] = useState(todayIsoDate());
  const [setType, setSetType] = useState<'partial' | 'full'>('full');
  const [setAmount, setSetAmount] = useState('');
  const [setMethod, setSetMethod] =
    useState<(typeof EXPENSE_PAYMENT_METHODS)[number]>('bank_transfer');
  const [setRef, setSetRef] = useState('');
  const [setNotes, setSetNotes] = useState('');

  // Capital Contribution Modal
  const [capModalOpen, setCapModalOpen] = useState(false);
  const [capPartnerId, setCapPartnerId] = useState('');
  const [capDate, setCapDate] = useState(todayIsoDate());
  const [capAmount, setCapAmount] = useState('');
  const [capMethod, setCapMethod] =
    useState<(typeof EXPENSE_PAYMENT_METHODS)[number]>('bank_transfer');
  const [capRef, setCapRef] = useState('');
  const [capNotes, setCapNotes] = useState('');

  // Receipt Preview & Reversal Confirmation
  const [receiptPreview, setReceiptPreview] = useState<{
    data: string;
    mime: string;
    name: string;
  } | null>(null);
  const [reverseTarget, setReverseTarget] = useState<{
    kind: 'expense' | 'settlement' | 'capital';
    id: number;
    code: string;
    label: string;
  } | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const commonQs = new URLSearchParams();
      if (partnerFilter !== 'all') commonQs.set('partner_id', partnerFilter);
      if (dateFrom) commonQs.set('date_from', dateFrom);
      if (dateTo) commonQs.set('date_to', dateTo);
      if (globalSearch.trim()) commonQs.set('search', globalSearch.trim());

      const expQs = new URLSearchParams(commonQs);
      if (categoryFilter !== 'all') expQs.set('category', categoryFilter);
      if (statusFilter !== 'all') expQs.set('status', statusFilter);
      expQs.set('sort_by', sortBy);
      expQs.set('sort_dir', sortDir);

      const [dashRes, catRes, expRes, setRes, capRes, jRes, repRes] = await Promise.all([
        apiRequest<{ partners: PartnerRow[]; totals: typeof totals }>('/api/partners'),
        apiRequest<{ categories: Array<{ id: number; name: string }> }>('/api/expenses/categories'),
        apiRequest<{ expenses: PartnerExpenseRow[] }>(`/api/partners/expenses?${expQs.toString()}`),
        apiRequest<{ settlements: PartnerSettlementRow[] }>(
          `/api/partners/settlements?${commonQs.toString()}`,
        ),
        apiRequest<{ contributions: PartnerCapitalRow[] }>(
          `/api/partners/capital?${commonQs.toString()}`,
        ),
        apiRequest<{ entries: JournalRow[] }>(`/api/partners/journal?${commonQs.toString()}`),
        apiRequest<PartnerReportsData>(`/api/partners/reports?${commonQs.toString()}`),
      ]);

      setPartners(dashRes.partners);
      setTotals(dashRes.totals);
      setExpenseCategories(catRes.categories);
      setExpenses(expRes.expenses);
      setSettlements(setRes.settlements);
      setContributions(capRes.contributions);
      setJournal(jRes.entries);
      setReports(repRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load partner module');
    } finally {
      setLoading(false);
    }
  }, [partnerFilter, categoryFilter, statusFilter, dateFrom, dateTo, globalSearch, sortBy, sortDir]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Partner CRUD
  const openCreatePartner = () => {
    setEditingPartner(null);
    setPCode(`PRT-00${partners.length + 1}`);
    setPName('');
    setPPhone('');
    setPEmail('');
    setPJoiningDate(todayIsoDate());
    setPNotes('');
    setPActive(true);
    setPartnerModalOpen(true);
  };

  const openEditPartner = (p: PartnerRow) => {
    setEditingPartner(p);
    setPCode(p.partner_code);
    setPName(p.name);
    setPPhone(p.phone ?? '');
    setPEmail(p.email ?? '');
    setPJoiningDate(p.joining_date);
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
        partner_code: pCode.trim() || undefined,
        name: pName.trim(),
        phone: pPhone.trim() || null,
        email: pEmail.trim() || null,
        joining_date: pJoiningDate,
        notes: pNotes.trim() || null,
        is_active: pActive,
      };
      if (editingPartner) {
        await apiRequest(`/api/partners/${editingPartner.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest('/api/partners', { method: 'POST', body: JSON.stringify(payload) });
      }
      setPartnerModalOpen(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save partner');
    } finally {
      setSaving(false);
    }
  };

  const openPartnerHistory = async (id: number) => {
    try {
      const res = await apiRequest<NonNullable<typeof historyData>>(`/api/partners/${id}/history`);
      setHistoryData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load partner history');
    }
  };

  // Partner Expense CRUD
  const openCreateExpense = (prefillPartnerId?: number) => {
    const active = partners.find((p) => p.is_active === 1) ?? partners[0];
    setEditingExp(null);
    setExpPartnerId(String(prefillPartnerId ?? active?.id ?? ''));
    setExpDate(todayIsoDate());
    setExpCategory(expenseCategories[0]?.name ?? 'Miscellaneous');
    setExpDesc('');
    setExpAmount('');
    setExpMethod('upi');
    setExpNotes('');
    setExpApproveNow(true);
    setExpReceiptData(undefined);
    setExpReceiptName(null);
    setExpModalOpen(true);
  };

  const openEditExpense = (row: PartnerExpenseRow) => {
    setEditingExp(row);
    setExpPartnerId(String(row.partner_id));
    setExpDate(row.transaction_date);
    setExpCategory(row.category);
    setExpDesc(row.description);
    setExpAmount(paiseToRupeesInput(row.amount_paise));
    setExpMethod(row.payment_method);
    setExpNotes(row.notes ?? '');
    setExpReceiptData(undefined);
    setExpReceiptName(row.receipt_name);
    setExpModalOpen(true);
  };

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        partner_id: Number(expPartnerId),
        transaction_date: expDate,
        category: expCategory,
        description: expDesc.trim(),
        amount_paise: rupeesInputToPaise(expAmount),
        payment_method: expMethod,
        notes: expNotes.trim() || null,
        approve_immediately: expApproveNow,
        ...(expReceiptData !== undefined
          ? { receipt_data: expReceiptData, receipt_name: expReceiptName }
          : {}),
      };
      if (editingExp) {
        await apiRequest(`/api/partners/expenses/${editingExp.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest('/api/partners/expenses', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      setExpModalOpen(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save partner expense');
    } finally {
      setSaving(false);
    }
  };

  const handleApproveExpense = async (id: number) => {
    setSaving(true);
    setError('');
    try {
      await apiRequest(`/api/partners/expenses/${id}/approve`, { method: 'POST' });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to approve expense');
    } finally {
      setSaving(false);
    }
  };

  // Settlement
  const openSettlementModal = (prefillPartner?: PartnerRow) => {
    const target =
      prefillPartner ??
      partners.find((p) => p.outstanding_reimbursement_paise > 0) ??
      partners[0];
    setSetPartnerId(target ? String(target.id) : '');
    setSetDate(todayIsoDate());
    setSetType('full');
    setSetAmount(
      target && target.outstanding_reimbursement_paise > 0
        ? (target.outstanding_reimbursement_paise / 100).toFixed(2)
        : '',
    );
    setSetMethod('bank_transfer');
    setSetRef('');
    setSetNotes('');
    setSetModalOpen(true);
  };

  const handleSaveSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await apiRequest('/api/partners/settlements', {
        method: 'POST',
        body: JSON.stringify({
          partner_id: Number(setPartnerId),
          settlement_date: setDate,
          settlement_type: setType,
          amount_paise: rupeesInputToPaise(setAmount),
          payment_method: setMethod,
          payment_reference: setRef.trim(),
          notes: setNotes.trim() || null,
        }),
      });
      setSetModalOpen(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record settlement');
    } finally {
      setSaving(false);
    }
  };

  // Capital Contribution
  const openCapitalModal = (prefillPartnerId?: number) => {
    const active = partners.find((p) => p.is_active === 1) ?? partners[0];
    setCapPartnerId(String(prefillPartnerId ?? active?.id ?? ''));
    setCapDate(todayIsoDate());
    setCapAmount('');
    setCapMethod('bank_transfer');
    setCapRef('');
    setCapNotes('');
    setCapModalOpen(true);
  };

  const handleSaveCapital = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await apiRequest('/api/partners/capital', {
        method: 'POST',
        body: JSON.stringify({
          partner_id: Number(capPartnerId),
          contribution_date: capDate,
          amount_paise: rupeesInputToPaise(capAmount),
          payment_method: capMethod,
          transaction_reference: capRef.trim(),
          notes: capNotes.trim() || null,
        }),
      });
      setCapModalOpen(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record capital contribution');
    } finally {
      setSaving(false);
    }
  };

  const handleReverseConfirm = async () => {
    if (!reverseTarget) return;
    setSaving(true);
    setError('');
    try {
      const path =
        reverseTarget.kind === 'expense'
          ? `/api/partners/expenses/${reverseTarget.id}/reverse`
          : reverseTarget.kind === 'settlement'
            ? `/api/partners/settlements/${reverseTarget.id}/reverse`
            : `/api/partners/capital/${reverseTarget.id}/reverse`;
      await apiRequest(path, { method: 'POST', body: JSON.stringify({}) });
      setReverseTarget(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reverse transaction');
    } finally {
      setSaving(false);
    }
  };

  const handleReceiptUpload = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 340 * 1024) {
      setError('Receipt attachment must be 340 KB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setExpReceiptData(reader.result);
        setExpReceiptName(file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const viewReceipt = async (id: number) => {
    try {
      const res = await apiRequest<{
        receipt_data: string;
        receipt_mime: string;
        receipt_name: string;
      }>(`/api/partners/expenses/${id}/receipt`);
      setReceiptPreview({
        data: res.receipt_data,
        mime: res.receipt_mime,
        name: res.receipt_name || 'receipt',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load receipt');
    }
  };

  const exportReport = (format: 'csv' | 'pdf') => {
    if (!reports) return;
    const sub = `Generated ${todayIsoDate()}${dateFrom || dateTo ? ` · Range: ${dateFrom || '...'} to ${dateTo || '...'}` : ''}`;
    let title = 'Partner Report';
    let headers: string[] = [];
    let rows: Array<Array<string | number>> = [];

    if (reportType === 'partner_wise') {
      title = 'Partner-Wise Expense Report';
      headers = ['Partner ID', 'Partner Name', 'Approved Count', 'Approved Total (INR)'];
      rows = reports.partner_wise_expenses.map((r) => [
        r.partner_code,
        r.partner_name,
        r.expense_count,
        formatInrPlain(r.total_approved_paise),
      ]);
    } else if (reportType === 'outstanding') {
      title = 'Outstanding Reimbursement Report';
      headers = [
        'Partner ID',
        'Partner Name',
        'Approved Expenses (INR)',
        'Reimbursed (INR)',
        'Outstanding (INR)',
      ];
      rows = reports.outstanding_reimbursements.map((r) => [
        r.partner_code,
        r.partner_name,
        formatInrPlain(r.approved_expenses_paise),
        formatInrPlain(r.reimbursements_received_paise),
        formatInrPlain(r.outstanding_reimbursement_paise),
      ]);
    } else if (reportType === 'settlements') {
      title = 'Partner Settlement History Report';
      headers = ['Settlement ID', 'Date', 'Partner', 'Type', 'Method', 'Reference', 'Amount (INR)'];
      rows = reports.settlement_history.map((r) => [
        r.settlement_code,
        r.settlement_date,
        r.partner_name,
        r.settlement_type.toUpperCase(),
        r.payment_method.toUpperCase(),
        r.payment_reference,
        formatInrPlain(r.amount_paise),
      ]);
    } else {
      title = 'Partner Capital Contribution Report';
      headers = ['Contribution ID', 'Date', 'Partner', 'Method', 'Reference', 'Amount (INR)'];
      rows = reports.capital_contributions.map((r) => [
        r.contribution_code,
        r.contribution_date,
        r.partner_name,
        r.payment_method.toUpperCase(),
        r.transaction_reference,
        formatInrPlain(r.amount_paise),
      ]);
    }

    const base = `partner-${reportType}-${todayIsoDate()}`;
    if (format === 'csv') {
      downloadCsv(`${base}.csv`, headers, rows);
    } else {
      downloadTablePdf(title, sub, headers, rows, `${base}.pdf`);
    }
  };

  const selectedSetPartner = partners.find((p) => String(p.id) === setPartnerId);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Partner Expenses, Settlements &amp; Capital
          </h1>
          <p className="text-sm text-slate-500">
            Manage the 3 founders, approve personal business expenses, track reimbursements, and
            maintain separate equity capital records
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {partners.length < 3 && (
            <button
              type="button"
              onClick={openCreatePartner}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Add Founder ({partners.length}/3)
            </button>
          )}
          {partners.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => openCapitalModal()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Landmark className="h-3.5 w-3.5" />
                Record Capital
              </button>
              <button
                type="button"
                onClick={() => openSettlementModal()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Record Reimbursement
              </button>
              <button
                type="button"
                onClick={() => openCreateExpense()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Partner Expense
              </button>
            </>
          )}
        </div>
      </div>

      {/* Combined Partner Dashboard Cards */}
      {totals && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label="Total Partner Expenses"
            value={formatInr(totals.total_partner_expenses_paise)}
            subtext={
              totals.total_pending_expenses_paise > 0
                ? `+ ${formatInr(totals.total_pending_expenses_paise)} pending approval`
                : 'Approved personal business expenses'
            }
            icon={<Handshake className="h-5 w-5" />}
            tone="neutral"
          />
          <StatCard
            label="Total Reimbursements"
            value={formatInr(totals.total_reimbursements_paise)}
            subtext="Completed settlements paid back"
            icon={<CheckCircle2 className="h-5 w-5" />}
            tone="positive"
          />
          <StatCard
            label="Outstanding Reimbursements"
            value={formatInr(totals.outstanding_reimbursements_paise)}
            subtext="Approved Expenses − Reimbursements"
            icon={<ArrowUpDown className="h-5 w-5" />}
            tone={totals.outstanding_reimbursements_paise > 0 ? 'warning' : 'positive'}
          />
          <StatCard
            label="Total Capital Contributions"
            value={formatInr(totals.total_capital_contributions_paise)}
            subtext="Separate equity register"
            icon={<Landmark className="h-5 w-5" />}
            tone="positive"
          />
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap gap-1 border-b border-slate-200 bg-white px-4 pt-2 rounded-t-xl">
        {[
          { id: 'dashboard', label: 'Partner Dashboard & Founders' },
          { id: 'expenses', label: `Expense Register (${expenses.length})` },
          { id: 'settlements', label: `Settlements (${settlements.length})` },
          { id: 'capital', label: `Capital Contributions (${contributions.length})` },
          { id: 'journal', label: 'Accounting Journal' },
          { id: 'reports', label: 'Reports & Export' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as ActiveTab)}
            className={`border-b-2 px-3 py-2.5 text-xs font-semibold transition-colors ${
              tab === t.id
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Filters bar for Register / Journal / Reports */}
      {tab !== 'dashboard' && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
          <select
            value={partnerFilter}
            onChange={(e) => setPartnerFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All Founders / Partners</option>
            {partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.partner_code} — {p.name}
              </option>
            ))}
          </select>

          {tab === 'expenses' && (
            <>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
              >
                <option value="all">All Categories</option>
                {expenseCategories.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
              >
                <option value="all">All Statuses</option>
                <option value="approved">Approved</option>
                <option value="pending">Pending Approval</option>
                <option value="reversed">Reversed</option>
              </select>
              <select
                value={`${sortBy}:${sortDir}`}
                onChange={(e) => {
                  const [col, dir] = e.target.value.split(':');
                  setSortBy(col);
                  setSortDir(dir as 'asc' | 'desc');
                }}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
              >
                <option value="transaction_date:desc">Sort: Date (Newest)</option>
                <option value="transaction_date:asc">Sort: Date (Oldest)</option>
                <option value="amount_paise:desc">Sort: Amount (High → Low)</option>
                <option value="amount_paise:asc">Sort: Amount (Low → High)</option>
                <option value="partner_name:asc">Sort: Partner (A → Z)</option>
                <option value="expense_code:desc">Sort: Expense ID</option>
              </select>
            </>
          )}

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

      {loading && partners.length === 0 ? (
        <LoadingSkeleton rows={5} />
      ) : (
        <>
          {/* TAB 1: Partner Dashboard & Management */}
          {tab === 'dashboard' &&
            (partners.length === 0 ? (
              <EmptyState
                title="No founders registered yet"
                description="Create up to three founder partner profiles to track personal business expenses, reimbursements, and capital contributions."
                action={
                  <button
                    type="button"
                    onClick={openCreatePartner}
                    className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white"
                  >
                    Add First Founder
                  </button>
                }
              />
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                {partners.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                              {p.partner_code}
                            </span>
                            <StatusBadge
                              label={p.is_active === 1 ? 'Active' : 'Inactive'}
                              variant={p.is_active === 1 ? 'success' : 'neutral'}
                            />
                          </div>
                          <h3 className="mt-2 text-base font-bold text-slate-900">{p.name}</h3>
                          <p className="text-xs text-slate-500">
                            Joined {p.joining_date}
                            {p.phone ? ` · ${p.phone}` : ''}
                            {p.email ? ` · ${p.email}` : ''}
                          </p>
                        </div>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            onClick={() => void openPartnerHistory(p.id)}
                            title="Transaction History"
                            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
                          >
                            <Eye className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditPartner(p)}
                            title="Edit Founder"
                            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
                          >
                            <Edit3 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      <div className="mt-4 grid grid-cols-2 gap-2.5 rounded-lg bg-slate-50 p-3 text-xs">
                        <div>
                          <p className="text-slate-500">Approved Expenses</p>
                          <p className="font-semibold text-slate-900">
                            {formatInr(p.approved_expenses_paise)}
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">Reimbursed</p>
                          <p className="font-semibold text-emerald-700">
                            {formatInr(p.reimbursements_received_paise)}
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">Pending Approval</p>
                          <p className="font-semibold text-amber-700">
                            {formatInr(p.pending_expenses_paise)}
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">Capital Invested</p>
                          <p className="font-semibold text-slate-900">
                            {formatInr(p.capital_contributed_paise)}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                      <div>
                        <p className="text-[11px] font-medium uppercase text-slate-400">
                          Outstanding Reimbursement
                        </p>
                        <p
                          className={`text-lg font-bold ${
                            p.outstanding_reimbursement_paise > 0
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                          }`}
                        >
                          {formatInr(p.outstanding_reimbursement_paise)}
                        </p>
                      </div>

                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => openCreateExpense(p.id)}
                          className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          + Expense
                        </button>
                        {p.outstanding_reimbursement_paise > 0 && (
                          <button
                            type="button"
                            onClick={() => openSettlementModal(p)}
                            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                          >
                            Settle
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ))}

          {/* TAB 2: Partner Expense Register */}
          {tab === 'expenses' && (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 font-semibold uppercase tracking-wider text-slate-500">
                      <th className="px-4 py-3">Expense ID</th>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Partner</th>
                      <th className="px-4 py-3">Category &amp; Description</th>
                      <th className="px-4 py-3">Method</th>
                      <th className="px-4 py-3">Status &amp; Audit</th>
                      <th className="px-4 py-3 text-right">Amount</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {expenses.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                          No partner expenses match your filters.
                        </td>
                      </tr>
                    ) : (
                      expenses.map((ex) => (
                        <tr key={ex.id} className="hover:bg-slate-50/80">
                          <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                            {ex.expense_code}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap text-slate-600">
                            {ex.transaction_date}
                          </td>
                          <td className="px-4 py-3 font-medium text-slate-900">
                            {ex.partner_name}
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-semibold text-slate-900">{ex.description}</p>
                            <p className="text-[11px] text-slate-500">
                              {ex.category}
                              {ex.notes ? ` · ${ex.notes}` : ''}
                            </p>
                          </td>
                          <td className="px-4 py-3 uppercase text-slate-600">
                            {ex.payment_method.replace('_', ' ')}
                          </td>
                          <td className="px-4 py-3">
                            <StatusBadge
                              label={ex.status}
                              variant={
                                ex.status === 'approved'
                                  ? 'success'
                                  : ex.status === 'pending'
                                    ? 'warning'
                                    : 'danger'
                              }
                            />
                            <p className="mt-1 text-[10px] text-slate-400">
                              By {ex.created_by_name}
                              {ex.approved_by_name ? ` · Appr: ${ex.approved_by_name}` : ''}
                              {ex.reversed_by_name ? ` · Rev: ${ex.reversed_by_name}` : ''}
                            </p>
                          </td>
                          <td className="px-4 py-3 text-right font-semibold text-slate-900">
                            {formatInr(ex.amount_paise)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              {ex.has_receipt === 1 && (
                                <button
                                  type="button"
                                  onClick={() => void viewReceipt(ex.id)}
                                  title="View Receipt"
                                  className="rounded p-1.5 text-sky-600 hover:bg-sky-50"
                                >
                                  <FileText className="h-4 w-4" />
                                </button>
                              )}
                              {ex.status === 'pending' && (
                                <button
                                  type="button"
                                  onClick={() => void handleApproveExpense(ex.id)}
                                  title="Approve Expense"
                                  className="rounded bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
                                >
                                  Approve
                                </button>
                              )}
                              {ex.status !== 'reversed' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditExpense(ex)}
                                    title="Edit Expense"
                                    className="rounded p-1.5 text-slate-600 hover:bg-slate-100"
                                  >
                                    <Edit3 className="h-4 w-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setReverseTarget({
                                        kind: 'expense',
                                        id: ex.id,
                                        code: ex.expense_code,
                                        label: `${ex.expense_code} (${formatInr(ex.amount_paise)})`,
                                      })
                                    }
                                    title="Reverse / Cancel (Preserves History)"
                                    className="rounded p-1.5 text-rose-600 hover:bg-rose-50"
                                  >
                                    <RotateCcw className="h-4 w-4" />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: Settlement History */}
          {tab === 'settlements' && (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 font-semibold uppercase tracking-wider text-slate-500">
                      <th className="px-4 py-3">Settlement ID</th>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Partner</th>
                      <th className="px-4 py-3">Type</th>
                      <th className="px-4 py-3">Method &amp; Ref</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Amount</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {settlements.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                          No settlements recorded yet.
                        </td>
                      </tr>
                    ) : (
                      settlements.map((s) => (
                        <tr key={s.id} className="hover:bg-slate-50/80">
                          <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                            {s.settlement_code}
                          </td>
                          <td className="px-4 py-3 text-slate-600">{s.settlement_date}</td>
                          <td className="px-4 py-3 font-medium text-slate-900">{s.partner_name}</td>
                          <td className="px-4 py-3 uppercase">{s.settlement_type}</td>
                          <td className="px-4 py-3 text-slate-600">
                            <span className="uppercase">{s.payment_method.replace('_', ' ')}</span> ·{' '}
                            <span className="font-mono">{s.payment_reference}</span>
                          </td>
                          <td className="px-4 py-3">
                            <StatusBadge
                              label={s.status}
                              variant={s.status === 'completed' ? 'success' : 'danger'}
                            />
                            <p className="mt-1 text-[10px] text-slate-400">
                              By {s.recorded_by_name}
                              {s.reversed_by_name ? ` · Rev: ${s.reversed_by_name}` : ''}
                            </p>
                          </td>
                          <td className="px-4 py-3 text-right font-semibold text-emerald-700">
                            {formatInr(s.amount_paise)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {s.status === 'completed' && (
                              <button
                                type="button"
                                onClick={() =>
                                  setReverseTarget({
                                    kind: 'settlement',
                                    id: s.id,
                                    code: s.settlement_code,
                                    label: `${s.settlement_code} (${formatInr(s.amount_paise)})`,
                                  })
                                }
                                title="Reverse Settlement"
                                className="rounded p-1.5 text-rose-600 hover:bg-rose-50"
                              >
                                <RotateCcw className="h-4 w-4" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 4: Separate Capital Contribution Register */}
          {tab === 'capital' && (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 font-semibold uppercase tracking-wider text-slate-500">
                      <th className="px-4 py-3">Contribution ID</th>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Partner</th>
                      <th className="px-4 py-3">Method &amp; Ref</th>
                      <th className="px-4 py-3">Notes</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Amount</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {contributions.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                          No capital contributions recorded yet.
                        </td>
                      </tr>
                    ) : (
                      contributions.map((c) => (
                        <tr key={c.id} className="hover:bg-slate-50/80">
                          <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                            {c.contribution_code}
                          </td>
                          <td className="px-4 py-3 text-slate-600">{c.contribution_date}</td>
                          <td className="px-4 py-3 font-medium text-slate-900">{c.partner_name}</td>
                          <td className="px-4 py-3 text-slate-600">
                            <span className="uppercase">{c.payment_method.replace('_', ' ')}</span> ·{' '}
                            <span className="font-mono">{c.transaction_reference}</span>
                          </td>
                          <td className="px-4 py-3 text-slate-600">{c.notes || '—'}</td>
                          <td className="px-4 py-3">
                            <StatusBadge
                              label={c.status}
                              variant={c.status === 'recorded' ? 'info' : 'danger'}
                            />
                            <p className="mt-1 text-[10px] text-slate-400">
                              By {c.recorded_by_name}
                              {c.reversed_by_name ? ` · Rev: ${c.reversed_by_name}` : ''}
                            </p>
                          </td>
                          <td className="px-4 py-3 text-right font-semibold text-slate-900">
                            {formatInr(c.amount_paise)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {c.status === 'recorded' && (
                              <button
                                type="button"
                                onClick={() =>
                                  setReverseTarget({
                                    kind: 'capital',
                                    id: c.id,
                                    code: c.contribution_code,
                                    label: `${c.contribution_code} (${formatInr(c.amount_paise)})`,
                                  })
                                }
                                title="Reverse Contribution"
                                className="rounded p-1.5 text-rose-600 hover:bg-rose-50"
                              >
                                <RotateCcw className="h-4 w-4" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 5: Double-Entry Accounting Journal */}
          {tab === 'journal' && (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
              <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3 text-xs font-semibold text-slate-700">
                <BookOpen className="h-4 w-4" />
                Double-Entry Accounting Integration Journal
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="px-4 py-2.5">Date</th>
                      <th className="px-4 py-2.5">Ref Code</th>
                      <th className="px-4 py-2.5">Debit Account (Dr)</th>
                      <th className="px-4 py-2.5">Credit Account (Cr)</th>
                      <th className="px-4 py-2.5">Narration</th>
                      <th className="px-4 py-2.5 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {journal.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                          No accounting journal entries yet.
                        </td>
                      </tr>
                    ) : (
                      journal.map((j) => (
                        <tr key={j.id}>
                          <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">
                            {j.entry_date}
                          </td>
                          <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">
                            {j.reference_code}
                          </td>
                          <td className="px-4 py-2.5 font-medium text-emerald-700">
                            {j.debit_account}
                          </td>
                          <td className="px-4 py-2.5 font-medium text-sky-700">
                            {j.credit_account}
                          </td>
                          <td className="px-4 py-2.5 text-slate-600">{j.narration}</td>
                          <td className="px-4 py-2.5 text-right font-semibold text-slate-900">
                            {formatInr(j.amount_paise)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 6: Reports & Excel/PDF Export */}
          {tab === 'reports' && reports && (
            <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: 'partner_wise', label: 'Partner-Wise Expenses' },
                    { id: 'outstanding', label: 'Outstanding Reimbursements' },
                    { id: 'settlements', label: 'Settlement History' },
                    { id: 'capital', label: 'Capital Contributions' },
                  ].map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setReportType(r.id as typeof reportType)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                        reportType === r.id
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => exportReport('csv')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export Excel (CSV)
                  </button>
                  <button
                    type="button"
                    onClick={() => exportReport('pdf')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export PDF
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                {reportType === 'partner_wise' && (
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2">Partner ID</th>
                        <th className="py-2">Partner</th>
                        <th className="py-2 text-right">Approved Entries</th>
                        <th className="py-2 text-right">Total Approved Expenses</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {reports.partner_wise_expenses.map((r) => (
                        <tr key={r.partner_id}>
                          <td className="py-2 font-mono">{r.partner_code}</td>
                          <td className="py-2 font-medium text-slate-900">{r.partner_name}</td>
                          <td className="py-2 text-right">{r.expense_count}</td>
                          <td className="py-2 text-right font-semibold">
                            {formatInr(r.total_approved_paise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {reportType === 'outstanding' && (
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2">Partner ID</th>
                        <th className="py-2">Partner</th>
                        <th className="py-2 text-right">Approved Expenses</th>
                        <th className="py-2 text-right">Reimbursed</th>
                        <th className="py-2 text-right">Outstanding Reimbursement</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {reports.outstanding_reimbursements.map((r) => (
                        <tr key={r.partner_id}>
                          <td className="py-2 font-mono">{r.partner_code}</td>
                          <td className="py-2 font-medium text-slate-900">{r.partner_name}</td>
                          <td className="py-2 text-right">{formatInr(r.approved_expenses_paise)}</td>
                          <td className="py-2 text-right text-emerald-700">
                            {formatInr(r.reimbursements_received_paise)}
                          </td>
                          <td className="py-2 text-right font-bold text-amber-700">
                            {formatInr(r.outstanding_reimbursement_paise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {reportType === 'settlements' && (
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2">Settlement ID</th>
                        <th className="py-2">Date</th>
                        <th className="py-2">Partner</th>
                        <th className="py-2">Type</th>
                        <th className="py-2">Reference</th>
                        <th className="py-2 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {reports.settlement_history.map((r) => (
                        <tr key={r.settlement_code}>
                          <td className="py-2 font-mono">{r.settlement_code}</td>
                          <td className="py-2">{r.settlement_date}</td>
                          <td className="py-2 font-medium text-slate-900">{r.partner_name}</td>
                          <td className="py-2 uppercase">{r.settlement_type}</td>
                          <td className="py-2 font-mono">{r.payment_reference}</td>
                          <td className="py-2 text-right font-semibold text-emerald-700">
                            {formatInr(r.amount_paise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {reportType === 'capital' && (
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2">Contribution ID</th>
                        <th className="py-2">Date</th>
                        <th className="py-2">Partner</th>
                        <th className="py-2">Method</th>
                        <th className="py-2">Reference</th>
                        <th className="py-2 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {reports.capital_contributions.map((r) => (
                        <tr key={r.contribution_code}>
                          <td className="py-2 font-mono">{r.contribution_code}</td>
                          <td className="py-2">{r.contribution_date}</td>
                          <td className="py-2 font-medium text-slate-900">{r.partner_name}</td>
                          <td className="py-2 uppercase">{r.payment_method}</td>
                          <td className="py-2 font-mono">{r.transaction_reference}</td>
                          <td className="py-2 text-right font-semibold">
                            {formatInr(r.amount_paise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* Partner Form Modal */}
      <Modal
        open={partnerModalOpen}
        onClose={() => setPartnerModalOpen(false)}
        title={editingPartner ? `Edit Founder — ${editingPartner.name}` : 'Add Founder Profile'}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSavePartner} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Partner ID *</label>
              <input
                type="text"
                required
                value={pCode}
                onChange={(e) => setPCode(e.target.value)}
                placeholder="PRT-001"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Full Name *</label>
              <input
                type="text"
                required
                value={pName}
                onChange={(e) => setPName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Joining Date *</label>
              <input
                type="date"
                required
                value={pJoiningDate}
                onChange={(e) => setPJoiningDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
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
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
            <input type="checkbox" checked={pActive} onChange={(e) => setPActive(e.target.checked)} />
            Partner is active
          </label>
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
              {saving ? 'Saving...' : 'Save Founder'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Partner Expense Modal */}
      <Modal
        open={expModalOpen}
        onClose={() => setExpModalOpen(false)}
        title={editingExp ? `Edit ${editingExp.expense_code}` : 'Record Partner Expense'}
        subtitle="Personal business expense paid out-of-pocket by a founder"
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSaveExpense} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Partner *</label>
              <select
                required
                value={expPartnerId}
                onChange={(e) => setExpPartnerId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {partners.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.partner_code} — {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Expense Category *
              </label>
              <select
                value={expCategory}
                onChange={(e) => setExpCategory(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {expenseCategories.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">Description *</label>
            <input
              type="text"
              required
              value={expDesc}
              onChange={(e) => setExpDesc(e.target.value)}
              placeholder="e.g., Packaging tape & shipping boxes"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Amount (INR) *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={expAmount}
                onChange={(e) => setExpAmount(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Transaction Date *
              </label>
              <input
                type="date"
                required
                value={expDate}
                onChange={(e) => setExpDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Payment Method</label>
              <select
                value={expMethod}
                onChange={(e) =>
                  setExpMethod(e.target.value as (typeof EXPENSE_PAYMENT_METHODS)[number])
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
            <label className="block text-xs font-semibold text-slate-700">Notes</label>
            <input
              type="text"
              value={expNotes}
              onChange={(e) => setExpNotes(e.target.value)}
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
              onChange={(e) => handleReceiptUpload(e.target.files?.[0])}
              className="mt-1 text-xs text-slate-600"
            />
          </div>
          {!editingExp && (
            <label className="flex items-center gap-2 text-xs font-medium text-emerald-800">
              <input
                type="checkbox"
                checked={expApproveNow}
                onChange={(e) => setExpApproveNow(e.target.checked)}
              />
              Approve immediately &amp; integrate into Business Operating Expenses + Partner Payable
            </label>
          )}
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => setExpModalOpen(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white"
            >
              {saving ? 'Saving...' : editingExp ? 'Save Changes' : 'Save Expense'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Settlement Modal */}
      <Modal
        open={setModalOpen}
        onClose={() => setSetModalOpen(false)}
        title="Record Partner Reimbursement"
        subtitle="Overpayment and duplicate payment references are automatically blocked"
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSaveSettlement} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700">Partner *</label>
            <select
              required
              value={setPartnerId}
              onChange={(e) => {
                const pid = e.target.value;
                setSetPartnerId(pid);
                const p = partners.find((x) => String(x.id) === pid);
                if (setType === 'full' && p) {
                  setSetAmount(
                    p.outstanding_reimbursement_paise > 0
                      ? (p.outstanding_reimbursement_paise / 100).toFixed(2)
                      : '0.00',
                  );
                }
              }}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {partners.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (Outstanding: {formatInr(p.outstanding_reimbursement_paise)})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Settlement Type *
              </label>
              <select
                value={setType}
                onChange={(e) => {
                  const next = e.target.value as 'partial' | 'full';
                  setSetType(next);
                  if (next === 'full' && selectedSetPartner) {
                    setSetAmount(
                      selectedSetPartner.outstanding_reimbursement_paise > 0
                        ? (selectedSetPartner.outstanding_reimbursement_paise / 100).toFixed(2)
                        : '0.00',
                    );
                  }
                }}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="full">Full Settlement</option>
                <option value="partial">Partial Settlement</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Amount (INR) *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                disabled={setType === 'full'}
                value={setAmount}
                onChange={(e) => setSetAmount(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Settlement Date *
              </label>
              <input
                type="date"
                required
                value={setDate}
                onChange={(e) => setSetDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Payment Method</label>
              <select
                value={setMethod}
                onChange={(e) =>
                  setSetMethod(e.target.value as (typeof EXPENSE_PAYMENT_METHODS)[number])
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
            <label className="block text-xs font-semibold text-slate-700">
              Payment Reference * (UTR / Cheque / Receipt #)
            </label>
            <input
              type="text"
              required
              value={setRef}
              onChange={(e) => setSetRef(e.target.value)}
              placeholder="e.g., UTR402918392"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">Notes</label>
            <input
              type="text"
              value={setNotes}
              onChange={(e) => setSetNotes(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => setSetModalOpen(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              {saving ? 'Recording...' : 'Confirm Settlement'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Capital Contribution Modal */}
      <Modal
        open={capModalOpen}
        onClose={() => setCapModalOpen(false)}
        title="Record Capital Contribution"
        subtitle="Recorded separately as partner equity/capital (not mixed with expenses or reimbursements)"
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSaveCapital} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700">Partner *</label>
            <select
              required
              value={capPartnerId}
              onChange={(e) => setCapPartnerId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {partners.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.partner_code} — {p.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Amount (INR) *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={capAmount}
                onChange={(e) => setCapAmount(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Contribution Date *
              </label>
              <input
                type="date"
                required
                value={capDate}
                onChange={(e) => setCapDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Payment Method</label>
              <select
                value={capMethod}
                onChange={(e) =>
                  setCapMethod(e.target.value as (typeof EXPENSE_PAYMENT_METHODS)[number])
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
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Transaction Reference *
              </label>
              <input
                type="text"
                required
                value={capRef}
                onChange={(e) => setCapRef(e.target.value)}
                placeholder="NEFT/IMPS Ref"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">Notes</label>
            <input
              type="text"
              value={capNotes}
              onChange={(e) => setCapNotes(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => setCapModalOpen(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white"
            >
              {saving ? 'Recording...' : 'Record Capital'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Individual Partner History Modal */}
      <Modal
        open={historyData !== null}
        onClose={() => setHistoryData(null)}
        title={
          historyData
            ? `${historyData.partner.partner_code} — ${historyData.partner.name}`
            : 'Partner History'
        }
        maxWidth="max-w-3xl"
      >
        {historyData && (
          <div className="space-y-5 text-xs">
            <div>
              <h4 className="mb-2 font-semibold uppercase text-slate-600">
                Personal Business Expenses ({historyData.expenses.length})
              </h4>
              {historyData.expenses.length === 0 ? (
                <p className="text-slate-400">None recorded.</p>
              ) : (
                <div className="space-y-1">
                  {historyData.expenses.map((e) => (
                    <div
                      key={e.id}
                      className="flex items-center justify-between rounded border border-slate-100 px-3 py-2"
                    >
                      <span>
                        <strong className="font-mono">{e.expense_code}</strong> · {e.transaction_date}{' '}
                        · {e.description} ({e.status})
                      </span>
                      <span className="font-semibold">{formatInr(e.amount_paise)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h4 className="mb-2 font-semibold uppercase text-slate-600">
                Reimbursements ({historyData.settlements.length})
              </h4>
              {historyData.settlements.length === 0 ? (
                <p className="text-slate-400">None recorded.</p>
              ) : (
                <div className="space-y-1">
                  {historyData.settlements.map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between rounded border border-slate-100 px-3 py-2"
                    >
                      <span>
                        <strong className="font-mono">{s.settlement_code}</strong> · {s.settlement_date}{' '}
                        · Ref: {s.payment_reference} ({s.status})
                      </span>
                      <span className="font-semibold text-emerald-700">
                        {formatInr(s.amount_paise)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h4 className="mb-2 font-semibold uppercase text-slate-600">
                Capital Contributions ({historyData.capital_contributions.length})
              </h4>
              {historyData.capital_contributions.length === 0 ? (
                <p className="text-slate-400">None recorded.</p>
              ) : (
                <div className="space-y-1">
                  {historyData.capital_contributions.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between rounded border border-slate-100 px-3 py-2"
                    >
                      <span>
                        <strong className="font-mono">{c.contribution_code}</strong> ·{' '}
                        {c.contribution_date} · Ref: {c.transaction_reference} ({c.status})
                      </span>
                      <span className="font-semibold">{formatInr(c.amount_paise)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <p className="text-[11px] text-slate-400">
              Last updated {formatDateTime(historyData.partner.joining_date)}
            </p>
          </div>
        )}
      </Modal>

      {/* Receipt Preview */}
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

      {/* Reversal Confirmation */}
      <ConfirmDialog
        open={reverseTarget !== null}
        onClose={() => setReverseTarget(null)}
        onConfirm={() => void handleReverseConfirm()}
        title={`Reverse ${reverseTarget?.label}?`}
        description="Approved financial records are preserved in transaction history and reversed via an accounting reversal entry instead of permanent deletion."
        confirmLabel="Reverse Transaction"
        loading={saving}
      />
    </div>
  );
}
