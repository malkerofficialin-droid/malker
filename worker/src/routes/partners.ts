import { Hono } from 'hono';
import {
  PARTNER_ENTRY_TYPES,
  partnerLedgerEntrySchema,
  partnerSchema,
} from '@bizops/shared';
import type { AppContextEnv } from '../types';
import { requireAuth, requireRole } from '../middleware/auth';
import { buildAuditStatement } from '../lib/audit';
import {
  ensureCustomExpenseCategoriesReady,
  ensurePartnerRegisterReady,
} from '../lib/schema';
import {
  parsePositiveIntId,
  sanitizeCsvLikeSearch,
  validateReceiptAttachment,
} from '../lib/validation';

export const partnerRoutes = new Hono<AppContextEnv>();

partnerRoutes.use('*', requireAuth, requireRole('owner', 'manager'), async (c, next) => {
  await ensureCustomExpenseCategoriesReady(c.env.DB);
  await ensurePartnerRegisterReady(c.env.DB);
  await next();
});

interface PartnerSummaryRow {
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

interface SuggestedSplitTransfer {
  from_partner_id: number;
  from_partner_name: string;
  to_partner_id: number;
  to_partner_name: string;
  amount_paise: number;
}

function computePartnerSplitSuggestions(partners: PartnerSummaryRow[]): SuggestedSplitTransfer[] {
  const active = partners.filter((p) => p.is_active === 1);
  if (active.length < 2) return [];

  // Net contribution per active partner (positive = contributed/paid for business, adjusted by settlements/transfers)
  const totalPool = active.reduce((sum, p) => sum + p.net_balance_paise, 0);
  if (totalPool === 0) return [];

  const totalSpecifiedShares = active.reduce((sum, p) => sum + p.share_bps, 0);
  const useCustomShares = totalSpecifiedShares === 10_000;

  let allocatedSum = 0;
  const deltas = active.map((p, idx) => {
    let fairShare = 0;
    if (idx === active.length - 1) {
      fairShare = totalPool - allocatedSum;
    } else if (useCustomShares) {
      fairShare = Math.round((totalPool * p.share_bps) / 10_000);
      allocatedSum += fairShare;
    } else {
      fairShare = Math.round(totalPool / active.length);
      allocatedSum += fairShare;
    }
    // Positive delta => partner over-contributed (is owed money); Negative delta => partner under-contributed (owes)
    return {
      id: p.id,
      name: p.name,
      delta: p.net_balance_paise - fairShare,
    };
  });

  const debtors = deltas
    .filter((d) => d.delta < 0)
    .map((d) => ({ ...d, amount: -d.delta }))
    .sort((a, b) => b.amount - a.amount);
  const creditors = deltas
    .filter((d) => d.delta > 0)
    .map((d) => ({ ...d, amount: d.delta }))
    .sort((a, b) => b.amount - a.amount);

  const transfers: SuggestedSplitTransfer[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const pay = Math.min(debtors[i].amount, creditors[j].amount);
    if (pay > 0) {
      transfers.push({
        from_partner_id: debtors[i].id,
        from_partner_name: debtors[i].name,
        to_partner_id: creditors[j].id,
        to_partner_name: creditors[j].name,
        amount_paise: pay,
      });
    }
    debtors[i].amount -= pay;
    creditors[j].amount -= pay;
    if (debtors[i].amount === 0) i++;
    if (creditors[j].amount === 0) j++;
  }

  return transfers;
}

partnerRoutes.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT
       p.*,
       COALESCE((SELECT SUM(amount_paise) FROM partner_ledger WHERE partner_id = p.id AND entry_type = 'expense_paid'), 0) AS expense_paid_paise,
       COALESCE((SELECT SUM(amount_paise) FROM partner_ledger WHERE partner_id = p.id AND entry_type = 'capital_in'), 0) AS capital_in_paise,
       COALESCE((SELECT SUM(amount_paise) FROM partner_ledger WHERE partner_id = p.id AND entry_type = 'settlement'), 0) AS settlement_paise,
       COALESCE((SELECT SUM(amount_paise) FROM partner_ledger WHERE partner_id = p.id AND entry_type = 'drawing'), 0) AS drawing_paise,
       COALESCE((SELECT SUM(amount_paise) FROM partner_ledger WHERE partner_id = p.id AND entry_type = 'partner_transfer'), 0) AS transfers_out_paise,
       COALESCE((SELECT SUM(amount_paise) FROM partner_ledger WHERE counterparty_partner_id = p.id AND entry_type = 'partner_transfer'), 0) AS transfers_in_paise
     FROM partners p
     ORDER BY p.is_active DESC, p.name ASC`,
  ).all<Omit<PartnerSummaryRow, 'net_balance_paise'>>();

  const partners: PartnerSummaryRow[] = results.map((p) => {
    const credits = p.expense_paid_paise + p.capital_in_paise + p.transfers_out_paise;
    const debits = p.settlement_paise + p.drawing_paise + p.transfers_in_paise;
    return {
      ...p,
      net_balance_paise: credits - debits,
    };
  });

  const splitSuggestions = computePartnerSplitSuggestions(partners);
  const totalUnsettledPaise = partners.reduce(
    (s, p) => s + (p.net_balance_paise > 0 ? p.net_balance_paise : 0),
    0,
  );
  const totalPartnerExpensesPaise = partners.reduce((s, p) => s + p.expense_paid_paise, 0);
  const totalSettledPaise = partners.reduce((s, p) => s + p.settlement_paise, 0);

  return c.json({
    partners,
    split_suggestions: splitSuggestions,
    totals: {
      total_partner_expenses_paise: totalPartnerExpensesPaise,
      total_settled_paise: totalSettledPaise,
      total_unsettled_paise: totalUnsettledPaise,
    },
  });
});

partnerRoutes.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = partnerSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid partner details' }, 400);
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const d = parsed.data;

  const res = await c.env.DB.prepare(
    `INSERT INTO partners (name, phone, email, share_bps, notes, is_active, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)`,
  )
    .bind(
      d.name,
      d.phone || null,
      d.email || null,
      d.share_bps,
      d.notes || null,
      d.is_active === false ? 0 : 1,
      nowIso,
    )
    .run();

  const id = res.meta.last_row_id;
  await buildAuditStatement(c.env.DB, {
    userId: user.id,
    username: user.username,
    action: 'PARTNER_CREATED',
    entityType: 'partner',
    entityId: id,
    details: { name: d.name, share_bps: d.share_bps },
    ipAddress: ip,
  }).run();

  const partner = await c.env.DB.prepare('SELECT * FROM partners WHERE id = ?1').bind(id).first();
  return c.json({ partner }, 201);
});

partnerRoutes.put('/:id', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid partner ID' }, 400);

  const body = await c.req.json().catch(() => null);
  const parsed = partnerSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid partner details' }, 400);
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const d = parsed.data;

  const res = await c.env.DB.prepare(
    `UPDATE partners
     SET name = ?1, phone = ?2, email = ?3, share_bps = ?4, notes = ?5, is_active = ?6, updated_at = ?7
     WHERE id = ?8`,
  )
    .bind(
      d.name,
      d.phone || null,
      d.email || null,
      d.share_bps,
      d.notes || null,
      d.is_active === false ? 0 : 1,
      nowIso,
      id,
    )
    .run();

  if (res.meta.changes === 0) return c.json({ error: 'Partner not found' }, 404);

  await buildAuditStatement(c.env.DB, {
    userId: user.id,
    username: user.username,
    action: 'PARTNER_UPDATED',
    entityType: 'partner',
    entityId: id,
    details: { name: d.name, share_bps: d.share_bps, is_active: d.is_active !== false },
    ipAddress: ip,
  }).run();

  const partner = await c.env.DB.prepare('SELECT * FROM partners WHERE id = ?1').bind(id).first();
  return c.json({ partner });
});

partnerRoutes.get('/ledger', async (c) => {
  const search = sanitizeCsvLikeSearch(c.req.query('search'));
  const partnerId = c.req.query('partner_id');
  const entryType = c.req.query('entry_type');
  const dateFrom = c.req.query('date_from');
  const dateTo = c.req.query('date_to');

  const where: string[] = [];
  const params: unknown[] = [];

  if (partnerId && partnerId !== 'all') {
    const pid = parsePositiveIntId(partnerId);
    if (!pid) return c.json({ error: 'Invalid partner_id filter' }, 400);
    params.push(pid);
    where.push(`(l.partner_id = ?${params.length} OR l.counterparty_partner_id = ?${params.length})`);
  }
  if (entryType && entryType !== 'all' && (PARTNER_ENTRY_TYPES as readonly string[]).includes(entryType)) {
    params.push(entryType);
    where.push(`l.entry_type = ?${params.length}`);
  }
  if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
    params.push(dateFrom);
    where.push(`l.entry_date >= ?${params.length}`);
  }
  if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
    params.push(dateTo);
    where.push(`l.entry_date <= ?${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    const idx = params.length;
    where.push(
      `(l.title LIKE ?${idx} OR COALESCE(l.notes, '') LIKE ?${idx} OR COALESCE(l.reference_no, '') LIKE ?${idx} OR p.name LIKE ?${idx})`,
    );
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const { results } = await c.env.DB.prepare(
    `SELECT
       l.id,
       l.partner_id,
       p.name AS partner_name,
       l.counterparty_partner_id,
       cp.name AS counterparty_partner_name,
       l.entry_type,
       l.title,
       l.category,
       l.amount_paise,
       l.entry_date,
       l.payment_method,
       l.reference_no,
       l.notes,
       l.linked_expense_id,
       l.receipt_name,
       l.receipt_mime,
       CASE WHEN l.receipt_data IS NOT NULL THEN 1 ELSE 0 END AS has_receipt,
       l.recorded_by,
       u.display_name AS recorded_by_name,
       l.created_at
     FROM partner_ledger l
     INNER JOIN partners p ON p.id = l.partner_id
     LEFT JOIN partners cp ON cp.id = l.counterparty_partner_id
     INNER JOIN users u ON u.id = l.recorded_by
     ${whereClause}
     ORDER BY l.entry_date DESC, l.id DESC
     LIMIT 300`,
  )
    .bind(...params)
    .all();

  return c.json({ entries: results });
});

partnerRoutes.get('/ledger/:id/receipt', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid entry ID' }, 400);

  const row = await c.env.DB.prepare(
    'SELECT receipt_data, receipt_name, receipt_mime FROM partner_ledger WHERE id = ?1',
  )
    .bind(id)
    .first<{ receipt_data: string | null; receipt_name: string | null; receipt_mime: string | null }>();

  if (!row || !row.receipt_data) {
    return c.json({ error: 'Receipt not found' }, 404);
  }

  return c.json({
    receipt_data: row.receipt_data,
    receipt_name: row.receipt_name,
    receipt_mime: row.receipt_mime,
  });
});

partnerRoutes.post('/ledger', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = partnerLedgerEntrySchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid register entry' }, 400);
  }

  const d = parsed.data;
  const partner = await c.env.DB.prepare('SELECT id, name FROM partners WHERE id = ?1')
    .bind(d.partner_id)
    .first<{ id: number; name: string }>();
  if (!partner) return c.json({ error: 'Selected partner does not exist' }, 400);

  let counterpartyName: string | null = null;
  if (d.entry_type === 'partner_transfer') {
    if (!d.counterparty_partner_id) {
      return c.json({ error: 'Recipient partner is required for a partner-to-partner transfer' }, 400);
    }
    if (d.counterparty_partner_id === d.partner_id) {
      return c.json({ error: 'Payer and recipient partners must be different' }, 400);
    }
    const cp = await c.env.DB.prepare('SELECT id, name FROM partners WHERE id = ?1')
      .bind(d.counterparty_partner_id)
      .first<{ id: number; name: string }>();
    if (!cp) return c.json({ error: 'Recipient partner does not exist' }, 400);
    counterpartyName = cp.name;
  }

  let attachment: { data: string; mime: string; name: string } | null = null;
  try {
    attachment = validateReceiptAttachment(d.receipt_data, d.receipt_name);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Invalid receipt' }, 400);
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const expenseCategory = d.category?.trim() || 'Miscellaneous';
  const linkBusinessExpense = d.entry_type === 'expense_paid' && d.record_in_business_expenses;

  const stmts: D1PreparedStatement[] = [];

  if (linkBusinessExpense) {
    stmts.push(
      c.env.DB.prepare(
        `INSERT OR IGNORE INTO expense_categories (name, created_at, updated_at)
         VALUES (?1, ?2, ?2)`,
      ).bind(expenseCategory, nowIso),
      c.env.DB.prepare(
        `INSERT INTO expenses (
           title, category, amount_paise, expense_date, payment_method, description,
           receipt_data, receipt_name, receipt_mime, recorded_by, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)`,
      ).bind(
        d.title,
        expenseCategory,
        d.amount_paise,
        d.entry_date,
        d.payment_method,
        d.notes ? `Paid by partner ${partner.name}: ${d.notes}` : `Paid by partner ${partner.name}`,
        attachment?.data ?? null,
        attachment?.name ?? null,
        attachment?.mime ?? null,
        user.id,
        nowIso,
      ),
      c.env.DB.prepare(
        `INSERT INTO partner_ledger (
           partner_id, counterparty_partner_id, entry_type, title, category, amount_paise,
           entry_date, payment_method, reference_no, notes, linked_expense_id,
           receipt_data, receipt_name, receipt_mime, recorded_by, created_at, updated_at
         )
         SELECT ?1, NULL, 'expense_paid', ?2, ?3, ?4, ?5, ?6, ?7, ?8, e.id, ?9, ?10, ?11, ?12, ?13, ?13
         FROM expenses e
         WHERE e.created_at = ?13 AND e.recorded_by = ?12 AND e.title = ?2
         ORDER BY e.id DESC
         LIMIT 1`,
      ).bind(
        d.partner_id,
        d.title,
        expenseCategory,
        d.amount_paise,
        d.entry_date,
        d.payment_method,
        d.reference_no || null,
        d.notes || null,
        attachment?.data ?? null,
        attachment?.name ?? null,
        attachment?.mime ?? null,
        user.id,
        nowIso,
      ),
    );
  } else {
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO partner_ledger (
           partner_id, counterparty_partner_id, entry_type, title, category, amount_paise,
           entry_date, payment_method, reference_no, notes, linked_expense_id,
           receipt_data, receipt_name, receipt_mime, recorded_by, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, NULL, ?11, ?12, ?13, ?14, ?15, ?15)`,
      ).bind(
        d.partner_id,
        d.entry_type === 'partner_transfer' ? d.counterparty_partner_id : null,
        d.entry_type,
        d.title,
        d.entry_type === 'expense_paid' ? expenseCategory : null,
        d.amount_paise,
        d.entry_date,
        d.payment_method,
        d.reference_no || null,
        d.notes || null,
        attachment?.data ?? null,
        attachment?.name ?? null,
        attachment?.mime ?? null,
        user.id,
        nowIso,
      ),
    );
  }

  stmts.push(
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'PARTNER_LEDGER_CREATED',
      entityType: 'partner_ledger',
      entityId: partner.name,
      details: {
        entry_type: d.entry_type,
        title: d.title,
        amount_paise: d.amount_paise,
        counterparty: counterpartyName,
        linked_to_expenses: linkBusinessExpense,
      },
      ipAddress: ip,
    }),
  );

  await c.env.DB.batch(stmts);
  return c.json({ ok: true }, 201);
});

partnerRoutes.delete('/ledger/:id', requireRole('owner'), async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid entry ID' }, 400);

  const existing = await c.env.DB.prepare(
    'SELECT id, entry_type, title, amount_paise, linked_expense_id FROM partner_ledger WHERE id = ?1',
  )
    .bind(id)
    .first<{
      id: number;
      entry_type: string;
      title: string;
      amount_paise: number;
      linked_expense_id: number | null;
    }>();

  if (!existing) return c.json({ error: 'Register entry not found' }, 404);

  const user = c.get('user');
  const ip = c.get('clientIp');

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare('DELETE FROM partner_ledger WHERE id = ?1').bind(id),
  ];

  if (existing.linked_expense_id) {
    stmts.push(
      c.env.DB.prepare('DELETE FROM expenses WHERE id = ?1').bind(existing.linked_expense_id),
    );
  }

  stmts.push(
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'PARTNER_LEDGER_DELETED',
      entityType: 'partner_ledger',
      entityId: id,
      details: {
        entry_type: existing.entry_type,
        title: existing.title,
        amount_paise: existing.amount_paise,
        deleted_linked_expense: existing.linked_expense_id !== null,
      },
      ipAddress: ip,
    }),
  );

  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});
