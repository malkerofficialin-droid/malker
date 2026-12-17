import { Hono } from 'hono';
import {
  partnerCapitalSchema,
  partnerExpenseSchema,
  partnerReversalSchema,
  partnerSchema,
  partnerSettlementSchema,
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

async function generateCode(
  db: D1Database,
  table: 'partner_expenses' | 'partner_settlements' | 'partner_capital_contributions',
  column: 'expense_code' | 'settlement_code' | 'contribution_code',
  prefix: string,
  dateStr: string,
): Promise<string> {
  const compact = dateStr.replace(/-/g, '');
  const row = await db
    .prepare(`SELECT COUNT(*) AS cnt FROM ${table} WHERE ${column} LIKE ?1`)
    .bind(`${prefix}-${compact}-%`)
    .first<{ cnt: number }>();
  const seq = (row?.cnt ?? 0) + 1;
  const rand = Math.floor(10 + Math.random() * 90);
  return `${prefix}-${compact}-${String(seq).padStart(4, '0')}-${rand}`;
}

async function getPartnerBalance(
  db: D1Database,
  partnerId: number,
): Promise<{ approved_paise: number; reimbursed_paise: number; outstanding_paise: number }> {
  const row = await db
    .prepare(
      `SELECT
         COALESCE((SELECT SUM(amount_paise) FROM partner_expenses WHERE partner_id = ?1 AND status = 'approved'), 0) AS approved_paise,
         COALESCE((SELECT SUM(amount_paise) FROM partner_settlements WHERE partner_id = ?1 AND status = 'completed'), 0) AS reimbursed_paise`,
    )
    .bind(partnerId)
    .first<{ approved_paise: number; reimbursed_paise: number }>();

  const approved = row?.approved_paise ?? 0;
  const reimbursed = row?.reimbursed_paise ?? 0;
  return {
    approved_paise: approved,
    reimbursed_paise: reimbursed,
    outstanding_paise: approved - reimbursed,
  };
}

// ---------------------------------------------------------------------------
// 1. Partner Dashboard & Management (3 Founders)
// ---------------------------------------------------------------------------

partnerRoutes.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT
       p.*,
       COALESCE((SELECT SUM(amount_paise) FROM partner_expenses WHERE partner_id = p.id AND status = 'approved'), 0) AS approved_expenses_paise,
       COALESCE((SELECT SUM(amount_paise) FROM partner_expenses WHERE partner_id = p.id AND status = 'pending'), 0) AS pending_expenses_paise,
       COALESCE((SELECT SUM(amount_paise) FROM partner_settlements WHERE partner_id = p.id AND status = 'completed'), 0) AS reimbursements_received_paise,
       COALESCE((SELECT SUM(amount_paise) FROM partner_capital_contributions WHERE partner_id = p.id AND status = 'recorded'), 0) AS capital_contributed_paise
     FROM partners p
     ORDER BY p.is_active DESC, p.partner_code ASC`,
  ).all<{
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
    capital_contributed_paise: number;
    created_at: string;
    updated_at: string;
  }>();

  const partners = results.map((p) => ({
    ...p,
    outstanding_reimbursement_paise: p.approved_expenses_paise - p.reimbursements_received_paise,
  }));

  const totals = partners.reduce(
    (acc, p) => {
      acc.total_partner_expenses_paise += p.approved_expenses_paise;
      acc.total_pending_expenses_paise += p.pending_expenses_paise;
      acc.total_reimbursements_paise += p.reimbursements_received_paise;
      acc.outstanding_reimbursements_paise += p.outstanding_reimbursement_paise;
      acc.total_capital_contributions_paise += p.capital_contributed_paise;
      return acc;
    },
    {
      total_partner_expenses_paise: 0,
      total_pending_expenses_paise: 0,
      total_reimbursements_paise: 0,
      outstanding_reimbursements_paise: 0,
      total_capital_contributions_paise: 0,
    },
  );

  return c.json({ partners, totals });
});

partnerRoutes.post('/', async (c) => {
  const countRow = await c.env.DB.prepare('SELECT COUNT(*) AS cnt FROM partners').first<{
    cnt: number;
  }>();
  if ((countRow?.cnt ?? 0) >= 3) {
    return c.json(
      { error: 'Maximum of 3 founder partner profiles are supported.' },
      409,
    );
  }

  const body = await c.req.json().catch(() => null);
  const parsed = partnerSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid partner details' }, 400);
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const d = parsed.data;
  const nextSeq = (countRow?.cnt ?? 0) + 1;
  const partnerCode = (d.partner_code?.trim() || `PRT-${String(nextSeq).padStart(3, '0')}`).toUpperCase();

  try {
    const res = await c.env.DB.prepare(
      `INSERT INTO partners (
         partner_code, name, phone, email, joining_date, notes, is_active,
         created_by, updated_by, created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, ?9, ?9)`,
    )
      .bind(
        partnerCode,
        d.name,
        d.phone || null,
        d.email || null,
        d.joining_date,
        d.notes || null,
        d.is_active === false ? 0 : 1,
        user.id,
        nowIso,
      )
      .run();

    const id = res.meta.last_row_id;
    await buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'PARTNER_CREATED',
      entityType: 'partner',
      entityId: partnerCode,
      details: { name: d.name, joining_date: d.joining_date },
      ipAddress: ip,
    }).run();

    const partner = await c.env.DB.prepare('SELECT * FROM partners WHERE id = ?1').bind(id).first();
    return c.json({ partner }, 201);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      return c.json({ error: `Partner ID "${partnerCode}" already exists` }, 409);
    }
    throw err;
  }
});

partnerRoutes.put('/:id', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid partner ID' }, 400);

  const existing = await c.env.DB.prepare('SELECT * FROM partners WHERE id = ?1')
    .bind(id)
    .first<{ id: number; partner_code: string }>();
  if (!existing) return c.json({ error: 'Partner not found' }, 404);

  const body = await c.req.json().catch(() => null);
  const parsed = partnerSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid partner details' }, 400);
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const d = parsed.data;
  const partnerCode = (d.partner_code?.trim() || existing.partner_code).toUpperCase();

  try {
    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE partners
         SET partner_code = ?1, name = ?2, phone = ?3, email = ?4, joining_date = ?5,
             notes = ?6, is_active = ?7, updated_by = ?8, updated_at = ?9
         WHERE id = ?10`,
      ).bind(
        partnerCode,
        d.name,
        d.phone || null,
        d.email || null,
        d.joining_date,
        d.notes || null,
        d.is_active === false ? 0 : 1,
        user.id,
        nowIso,
        id,
      ),
      buildAuditStatement(c.env.DB, {
        userId: user.id,
        username: user.username,
        action: 'PARTNER_UPDATED',
        entityType: 'partner',
        entityId: partnerCode,
        details: { name: d.name, is_active: d.is_active !== false },
        ipAddress: ip,
      }),
    ]);

    const partner = await c.env.DB.prepare('SELECT * FROM partners WHERE id = ?1').bind(id).first();
    return c.json({ partner });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      return c.json({ error: `Partner ID "${partnerCode}" already exists` }, 409);
    }
    throw err;
  }
});

partnerRoutes.get('/:id/history', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid partner ID' }, 400);

  const partner = await c.env.DB.prepare('SELECT * FROM partners WHERE id = ?1').bind(id).first();
  if (!partner) return c.json({ error: 'Partner not found' }, 404);

  const [balance, expensesRes, settlementsRes, capitalRes] = await Promise.all([
    getPartnerBalance(c.env.DB, id),
    c.env.DB.prepare(
      `SELECT id, expense_code, transaction_date, category, description, amount_paise, payment_method, status, linked_expense_id, created_at
       FROM partner_expenses WHERE partner_id = ?1 ORDER BY transaction_date DESC, id DESC LIMIT 100`,
    )
      .bind(id)
      .all(),
    c.env.DB.prepare(
      `SELECT id, settlement_code, settlement_date, settlement_type, amount_paise, payment_method, payment_reference, status, created_at
       FROM partner_settlements WHERE partner_id = ?1 ORDER BY settlement_date DESC, id DESC LIMIT 100`,
    )
      .bind(id)
      .all(),
    c.env.DB.prepare(
      `SELECT id, contribution_code, contribution_date, amount_paise, payment_method, transaction_reference, status, created_at
       FROM partner_capital_contributions WHERE partner_id = ?1 ORDER BY contribution_date DESC, id DESC LIMIT 100`,
    )
      .bind(id)
      .all(),
  ]);

  return c.json({
    partner,
    balance,
    expenses: expensesRes.results,
    settlements: settlementsRes.results,
    capital_contributions: capitalRes.results,
  });
});

// ---------------------------------------------------------------------------
// 2. Partner Expense Register
// ---------------------------------------------------------------------------

partnerRoutes.get('/expenses', async (c) => {
  const partnerId = c.req.query('partner_id');
  const category = c.req.query('category');
  const status = c.req.query('status');
  const dateFrom = c.req.query('date_from');
  const dateTo = c.req.query('date_to');
  const search = sanitizeCsvLikeSearch(c.req.query('search'));
  const sortBy = c.req.query('sort_by') ?? 'transaction_date';
  const sortDir = c.req.query('sort_dir') === 'asc' ? 'ASC' : 'DESC';

  const sortColMap: Record<string, string> = {
    transaction_date: 'pe.transaction_date',
    amount_paise: 'pe.amount_paise',
    expense_code: 'pe.expense_code',
    partner_name: 'p.name',
    category: 'pe.category',
  };
  const orderCol = sortColMap[sortBy] ?? 'pe.transaction_date';

  const where: string[] = [];
  const params: unknown[] = [];

  if (partnerId && partnerId !== 'all') {
    const pid = parsePositiveIntId(partnerId);
    if (!pid) return c.json({ error: 'Invalid partner filter' }, 400);
    params.push(pid);
    where.push(`pe.partner_id = ?${params.length}`);
  }
  if (category && category !== 'all') {
    params.push(category);
    where.push(`pe.category = ?${params.length} COLLATE NOCASE`);
  }
  if (status && ['pending', 'approved', 'reversed'].includes(status)) {
    params.push(status);
    where.push(`pe.status = ?${params.length}`);
  }
  if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
    params.push(dateFrom);
    where.push(`pe.transaction_date >= ?${params.length}`);
  }
  if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
    params.push(dateTo);
    where.push(`pe.transaction_date <= ?${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    const idx = params.length;
    where.push(
      `(pe.expense_code LIKE ?${idx} OR pe.description LIKE ?${idx} OR COALESCE(pe.notes, '') LIKE ?${idx} OR p.name LIKE ?${idx})`,
    );
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const { results } = await c.env.DB.prepare(
    `SELECT
       pe.id, pe.expense_code, pe.partner_id, p.name AS partner_name, p.partner_code,
       pe.transaction_date, pe.category, pe.description, pe.amount_paise, pe.payment_method,
       pe.notes, pe.receipt_name, pe.receipt_mime,
       CASE WHEN pe.receipt_data IS NOT NULL THEN 1 ELSE 0 END AS has_receipt,
       pe.status, pe.linked_expense_id, pe.reversal_reason, pe.approved_at, pe.reversed_at,
       pe.created_at, pe.updated_at,
       uc.display_name AS created_by_name,
       ua.display_name AS approved_by_name,
       ur.display_name AS reversed_by_name
     FROM partner_expenses pe
     INNER JOIN partners p ON p.id = pe.partner_id
     INNER JOIN users uc ON uc.id = pe.created_by
     LEFT JOIN users ua ON ua.id = pe.approved_by
     LEFT JOIN users ur ON ur.id = pe.reversed_by
     ${whereClause}
     ORDER BY ${orderCol} ${sortDir}, pe.id DESC
     LIMIT 300`,
  )
    .bind(...params)
    .all();

  return c.json({ expenses: results });
});

partnerRoutes.get('/expenses/:id/receipt', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid expense ID' }, 400);

  const row = await c.env.DB.prepare(
    'SELECT receipt_data, receipt_name, receipt_mime FROM partner_expenses WHERE id = ?1',
  )
    .bind(id)
    .first<{ receipt_data: string | null; receipt_name: string | null; receipt_mime: string | null }>();

  if (!row || !row.receipt_data) return c.json({ error: 'Receipt not found' }, 404);
  return c.json(row);
});

partnerRoutes.post('/expenses', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = partnerExpenseSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid partner expense' }, 400);
  }

  const d = parsed.data;
  const partner = await c.env.DB.prepare('SELECT id, partner_code, name, is_active FROM partners WHERE id = ?1')
    .bind(d.partner_id)
    .first<{ id: number; partner_code: string; name: string; is_active: number }>();
  if (!partner) return c.json({ error: 'Selected partner does not exist' }, 400);

  let attachment: { data: string; mime: string; name: string } | null = null;
  try {
    attachment = validateReceiptAttachment(d.receipt_data, d.receipt_name);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Invalid receipt' }, 400);
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const canApprove = user.role === 'owner' || user.role === 'manager';
  const approveNow = Boolean(d.approve_immediately && canApprove);
  const status = approveNow ? 'approved' : 'pending';
  const expenseCode = await generateCode(
    c.env.DB,
    'partner_expenses',
    'expense_code',
    'PEXP',
    d.transaction_date,
  );

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT OR IGNORE INTO expense_categories (name, created_at, updated_at) VALUES (?1, ?2, ?2)`,
    ).bind(d.category, nowIso),
  ];

  if (approveNow) {
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO expenses (
           title, category, amount_paise, expense_date, payment_method, description,
           receipt_data, receipt_name, receipt_mime, recorded_by, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)`,
      ).bind(
        `[${expenseCode}] ${d.description}`,
        d.category,
        d.amount_paise,
        d.transaction_date,
        d.payment_method,
        d.notes ? `Partner: ${partner.name} — ${d.notes}` : `Paid personally by ${partner.name}`,
        attachment?.data ?? null,
        attachment?.name ?? null,
        attachment?.mime ?? null,
        user.id,
        nowIso,
      ),
      c.env.DB.prepare(
        `INSERT INTO partner_expenses (
           expense_code, partner_id, transaction_date, category, description, amount_paise,
           payment_method, notes, receipt_data, receipt_name, receipt_mime,
           status, linked_expense_id, created_by, updated_by, approved_by, approved_at, created_at, updated_at
         )
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'approved', e.id, ?12, ?12, ?12, ?13, ?13, ?13
         FROM expenses e
         WHERE e.created_at = ?13 AND e.recorded_by = ?12 AND e.title = ?14
         ORDER BY e.id DESC LIMIT 1`,
      ).bind(
        expenseCode,
        d.partner_id,
        d.transaction_date,
        d.category,
        d.description,
        d.amount_paise,
        d.payment_method,
        d.notes || null,
        attachment?.data ?? null,
        attachment?.name ?? null,
        attachment?.mime ?? null,
        user.id,
        nowIso,
        `[${expenseCode}] ${d.description}`,
      ),
      c.env.DB.prepare(
        `INSERT INTO accounting_journal_entries (
           entry_date, reference_type, reference_id, reference_code, partner_id,
           debit_account, credit_account, amount_paise, narration, created_by, created_at
         )
         SELECT ?1, 'partner_expense', pe.id, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9
         FROM partner_expenses pe WHERE pe.expense_code = ?2`,
      ).bind(
        d.transaction_date,
        expenseCode,
        d.partner_id,
        `Expense: ${d.category}`,
        `Partner Payable: ${partner.name}`,
        d.amount_paise,
        `Partner expense approved: ${d.description}`,
        user.id,
        nowIso,
      ),
    );
  } else {
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO partner_expenses (
           expense_code, partner_id, transaction_date, category, description, amount_paise,
           payment_method, notes, receipt_data, receipt_name, receipt_mime,
           status, created_by, updated_by, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'pending', ?12, ?12, ?13, ?13)`,
      ).bind(
        expenseCode,
        d.partner_id,
        d.transaction_date,
        d.category,
        d.description,
        d.amount_paise,
        d.payment_method,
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
      action: approveNow ? 'PARTNER_EXPENSE_CREATED_AND_APPROVED' : 'PARTNER_EXPENSE_CREATED',
      entityType: 'partner_expense',
      entityId: expenseCode,
      details: {
        partner: partner.name,
        category: d.category,
        amount_paise: d.amount_paise,
        status,
      },
      ipAddress: ip,
    }),
  );

  await c.env.DB.batch(stmts);
  return c.json({ expense_code: expenseCode, status }, 201);
});

partnerRoutes.put('/expenses/:id', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid expense ID' }, 400);

  const existing = await c.env.DB.prepare('SELECT * FROM partner_expenses WHERE id = ?1')
    .bind(id)
    .first<{
      id: number;
      expense_code: string;
      partner_id: number;
      amount_paise: number;
      status: string;
      linked_expense_id: number | null;
      receipt_data: string | null;
      receipt_name: string | null;
      receipt_mime: string | null;
    }>();

  if (!existing) return c.json({ error: 'Partner expense not found' }, 404);
  if (existing.status === 'reversed') {
    return c.json({ error: 'Reversed expenses cannot be edited' }, 409);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = partnerExpenseSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid partner expense' }, 400);
  }

  const d = parsed.data;
  const partner = await c.env.DB.prepare('SELECT id, name FROM partners WHERE id = ?1')
    .bind(d.partner_id)
    .first<{ id: number; name: string }>();
  if (!partner) return c.json({ error: 'Selected partner does not exist' }, 400);

  // Protect reimbursement integrity if editing an already-approved expense
  if (existing.status === 'approved') {
    if (d.partner_id !== existing.partner_id) {
      const oldBal = await getPartnerBalance(c.env.DB, existing.partner_id);
      if (oldBal.approved_paise - existing.amount_paise < oldBal.reimbursed_paise) {
        return c.json(
          { error: 'Cannot change partner because reimbursements already cover this expense' },
          409,
        );
      }
    } else if (d.amount_paise < existing.amount_paise) {
      const bal = await getPartnerBalance(c.env.DB, existing.partner_id);
      const diff = existing.amount_paise - d.amount_paise;
      if (bal.approved_paise - diff < bal.reimbursed_paise) {
        return c.json(
          { error: 'Cannot reduce amount below already reimbursed total for this partner' },
          409,
        );
      }
    }
  }

  let receiptData = existing.receipt_data;
  let receiptName = existing.receipt_name;
  let receiptMime = existing.receipt_mime;
  if (d.receipt_data !== undefined) {
    if (!d.receipt_data) {
      receiptData = null;
      receiptName = null;
      receiptMime = null;
    } else {
      try {
        const attachment = validateReceiptAttachment(d.receipt_data, d.receipt_name);
        receiptData = attachment?.data ?? null;
        receiptName = attachment?.name ?? null;
        receiptMime = attachment?.mime ?? null;
      } catch (err) {
        return c.json({ error: err instanceof Error ? err.message : 'Invalid receipt' }, 400);
      }
    }
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT OR IGNORE INTO expense_categories (name, created_at, updated_at) VALUES (?1, ?2, ?2)`,
    ).bind(d.category, nowIso),
    c.env.DB.prepare(
      `UPDATE partner_expenses
       SET partner_id = ?1, transaction_date = ?2, category = ?3, description = ?4,
           amount_paise = ?5, payment_method = ?6, notes = ?7,
           receipt_data = ?8, receipt_name = ?9, receipt_mime = ?10,
           updated_by = ?11, updated_at = ?12
       WHERE id = ?13`,
    ).bind(
      d.partner_id,
      d.transaction_date,
      d.category,
      d.description,
      d.amount_paise,
      d.payment_method,
      d.notes || null,
      receiptData,
      receiptName,
      receiptMime,
      user.id,
      nowIso,
      id,
    ),
  ];

  if (existing.status === 'approved' && existing.linked_expense_id) {
    stmts.push(
      c.env.DB.prepare(
        `UPDATE expenses
         SET title = ?1, category = ?2, amount_paise = ?3, expense_date = ?4, payment_method = ?5,
             description = ?6, receipt_data = ?7, receipt_name = ?8, receipt_mime = ?9, updated_at = ?10
         WHERE id = ?11`,
      ).bind(
        `[${existing.expense_code}] ${d.description}`,
        d.category,
        d.amount_paise,
        d.transaction_date,
        d.payment_method,
        d.notes ? `Partner: ${partner.name} — ${d.notes}` : `Paid personally by ${partner.name}`,
        receiptData,
        receiptName,
        receiptMime,
        nowIso,
        existing.linked_expense_id,
      ),
    );
  }

  stmts.push(
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'PARTNER_EXPENSE_UPDATED',
      entityType: 'partner_expense',
      entityId: existing.expense_code,
      details: { amount_paise: d.amount_paise, category: d.category, partner: partner.name },
      ipAddress: ip,
    }),
  );

  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

partnerRoutes.post('/expenses/:id/approve', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid expense ID' }, 400);

  const pe = await c.env.DB.prepare(
    `SELECT pe.*, p.name AS partner_name
     FROM partner_expenses pe
     INNER JOIN partners p ON p.id = pe.partner_id
     WHERE pe.id = ?1`,
  )
    .bind(id)
    .first<{
      id: number;
      expense_code: string;
      partner_id: number;
      partner_name: string;
      transaction_date: string;
      category: string;
      description: string;
      amount_paise: number;
      payment_method: string;
      notes: string | null;
      receipt_data: string | null;
      receipt_name: string | null;
      receipt_mime: string | null;
      status: string;
      linked_expense_id: number | null;
    }>();

  if (!pe) return c.json({ error: 'Partner expense not found' }, 404);
  if (pe.status !== 'pending') {
    return c.json({ error: `Expense is already ${pe.status}` }, 409);
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const expenseTitle = `[${pe.expense_code}] ${pe.description}`;

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO expenses (
         title, category, amount_paise, expense_date, payment_method, description,
         receipt_data, receipt_name, receipt_mime, recorded_by, created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)`,
    ).bind(
      expenseTitle,
      pe.category,
      pe.amount_paise,
      pe.transaction_date,
      pe.payment_method,
      pe.notes ? `Partner: ${pe.partner_name} — ${pe.notes}` : `Paid personally by ${pe.partner_name}`,
      pe.receipt_data,
      pe.receipt_name,
      pe.receipt_mime,
      user.id,
      nowIso,
    ),
    c.env.DB.prepare(
      `UPDATE partner_expenses
       SET status = 'approved',
           approved_by = ?1,
           approved_at = ?2,
           updated_by = ?1,
           updated_at = ?2,
           linked_expense_id = (
             SELECT id FROM expenses
             WHERE created_at = ?2 AND recorded_by = ?1 AND title = ?3
             ORDER BY id DESC LIMIT 1
           )
       WHERE id = ?4 AND status = 'pending' AND linked_expense_id IS NULL`,
    ).bind(user.id, nowIso, expenseTitle, id),
    c.env.DB.prepare(
      `INSERT INTO accounting_journal_entries (
         entry_date, reference_type, reference_id, reference_code, partner_id,
         debit_account, credit_account, amount_paise, narration, created_by, created_at
       ) VALUES (?1, 'partner_expense', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
    ).bind(
      pe.transaction_date,
      id,
      pe.expense_code,
      pe.partner_id,
      `Expense: ${pe.category}`,
      `Partner Payable: ${pe.partner_name}`,
      pe.amount_paise,
      `Partner expense approved: ${pe.description}`,
      user.id,
      nowIso,
    ),
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'PARTNER_EXPENSE_APPROVED',
      entityType: 'partner_expense',
      entityId: pe.expense_code,
      details: { partner: pe.partner_name, amount_paise: pe.amount_paise },
      ipAddress: ip,
    }),
  ]);

  return c.json({ ok: true, status: 'approved' });
});

partnerRoutes.post('/expenses/:id/reverse', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid expense ID' }, 400);

  const body = await c.req.json().catch(() => ({}));
  const parsed = partnerReversalSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid reversal payload' }, 400);
  }

  const pe = await c.env.DB.prepare(
    `SELECT pe.*, p.name AS partner_name
     FROM partner_expenses pe
     INNER JOIN partners p ON p.id = pe.partner_id
     WHERE pe.id = ?1`,
  )
    .bind(id)
    .first<{
      id: number;
      expense_code: string;
      partner_id: number;
      partner_name: string;
      transaction_date: string;
      category: string;
      description: string;
      amount_paise: number;
      status: string;
      linked_expense_id: number | null;
    }>();

  if (!pe) return c.json({ error: 'Partner expense not found' }, 404);
  if (pe.status === 'reversed') {
    return c.json({ error: 'Expense is already reversed' }, 409);
  }

  if (pe.status === 'approved') {
    const bal = await getPartnerBalance(c.env.DB, pe.partner_id);
    if (bal.approved_paise - pe.amount_paise < bal.reimbursed_paise) {
      return c.json(
        {
          error:
            'Cannot reverse this approved expense because reimbursements already settled against it. Reverse the settlement first.',
        },
        409,
      );
    }
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const reasonText = parsed.data.reason?.trim() || null;

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE partner_expenses
       SET status = 'reversed', reversed_by = ?1, reversed_at = ?2, reversal_reason = ?3,
           linked_expense_id = NULL, updated_by = ?1, updated_at = ?2
       WHERE id = ?4 AND status != 'reversed'`,
    ).bind(user.id, nowIso, reasonText, id),
  ];

  if (pe.status === 'approved') {
    if (pe.linked_expense_id) {
      stmts.push(c.env.DB.prepare('DELETE FROM expenses WHERE id = ?1').bind(pe.linked_expense_id));
    }
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO accounting_journal_entries (
           entry_date, reference_type, reference_id, reference_code, partner_id,
           debit_account, credit_account, amount_paise, narration, created_by, created_at
         ) VALUES (?1, 'partner_expense', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
      ).bind(
        nowIso.slice(0, 10),
        id,
        pe.expense_code,
        pe.partner_id,
        `Partner Payable: ${pe.partner_name}`,
        `Expense: ${pe.category}`,
        pe.amount_paise,
        `REVERSAL of ${pe.expense_code}${reasonText ? `: ${reasonText}` : ''}`,
        user.id,
        nowIso,
      ),
    );
  }

  stmts.push(
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'PARTNER_EXPENSE_REVERSED',
      entityType: 'partner_expense',
      entityId: pe.expense_code,
      details: { previous_status: pe.status, amount_paise: pe.amount_paise, reason: reasonText },
      ipAddress: ip,
    }),
  );

  await c.env.DB.batch(stmts);
  return c.json({ ok: true, status: 'reversed' });
});

// ---------------------------------------------------------------------------
// 3. Settlement Management (Partial & Full Reimbursements)
// ---------------------------------------------------------------------------

partnerRoutes.get('/settlements', async (c) => {
  const partnerId = c.req.query('partner_id');
  const status = c.req.query('status');
  const dateFrom = c.req.query('date_from');
  const dateTo = c.req.query('date_to');
  const search = sanitizeCsvLikeSearch(c.req.query('search'));

  const where: string[] = [];
  const params: unknown[] = [];

  if (partnerId && partnerId !== 'all') {
    const pid = parsePositiveIntId(partnerId);
    if (!pid) return c.json({ error: 'Invalid partner filter' }, 400);
    params.push(pid);
    where.push(`ps.partner_id = ?${params.length}`);
  }
  if (status && ['completed', 'reversed'].includes(status)) {
    params.push(status);
    where.push(`ps.status = ?${params.length}`);
  }
  if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
    params.push(dateFrom);
    where.push(`ps.settlement_date >= ?${params.length}`);
  }
  if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
    params.push(dateTo);
    where.push(`ps.settlement_date <= ?${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    const idx = params.length;
    where.push(
      `(ps.settlement_code LIKE ?${idx} OR ps.payment_reference LIKE ?${idx} OR COALESCE(ps.notes, '') LIKE ?${idx} OR p.name LIKE ?${idx})`,
    );
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const { results } = await c.env.DB.prepare(
    `SELECT
       ps.*,
       p.name AS partner_name,
       p.partner_code,
       u.display_name AS recorded_by_name,
       ur.display_name AS reversed_by_name
     FROM partner_settlements ps
     INNER JOIN partners p ON p.id = ps.partner_id
     INNER JOIN users u ON u.id = ps.recorded_by
     LEFT JOIN users ur ON ur.id = ps.reversed_by
     ${whereClause}
     ORDER BY ps.settlement_date DESC, ps.id DESC
     LIMIT 300`,
  )
    .bind(...params)
    .all();

  return c.json({ settlements: results });
});

partnerRoutes.post('/settlements', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = partnerSettlementSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid settlement' }, 400);
  }

  const d = parsed.data;
  const partner = await c.env.DB.prepare('SELECT id, name FROM partners WHERE id = ?1')
    .bind(d.partner_id)
    .first<{ id: number; name: string }>();
  if (!partner) return c.json({ error: 'Selected partner does not exist' }, 400);

  // Prevent duplicate active payment reference for same partner
  const dupRef = await c.env.DB.prepare(
    `SELECT id, settlement_code FROM partner_settlements
     WHERE partner_id = ?1 AND payment_reference = ?2 COLLATE NOCASE AND status = 'completed'`,
  )
    .bind(d.partner_id, d.payment_reference)
    .first<{ id: number; settlement_code: string }>();
  if (dupRef) {
    return c.json(
      {
        error: `Duplicate reimbursement reference "${d.payment_reference}" already recorded (${dupRef.settlement_code}).`,
      },
      409,
    );
  }

  const bal = await getPartnerBalance(c.env.DB, d.partner_id);
  if (bal.outstanding_paise <= 0) {
    return c.json(
      { error: `${partner.name} has no outstanding approved reimbursement due.` },
      409,
    );
  }

  const effectiveAmount =
    d.settlement_type === 'full' ? bal.outstanding_paise : d.amount_paise;

  if (effectiveAmount > bal.outstanding_paise) {
    return c.json(
      {
        error: `Overpayment prevented: requested amount exceeds outstanding reimbursement (${(bal.outstanding_paise / 100).toFixed(2)} INR).`,
      },
      409,
    );
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const settlementCode = await generateCode(
    c.env.DB,
    'partner_settlements',
    'settlement_code',
    'PSET',
    d.settlement_date,
  );

  // Atomic guarded insert ensures concurrent settlement requests cannot overpay
  const insertRes = await c.env.DB.prepare(
    `INSERT INTO partner_settlements (
       settlement_code, partner_id, settlement_date, settlement_type, amount_paise,
       payment_method, payment_reference, notes, status, recorded_by, created_at
     )
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'completed', ?9, ?10
     WHERE (
       COALESCE((SELECT SUM(amount_paise) FROM partner_expenses WHERE partner_id = ?2 AND status = 'approved'), 0)
       - COALESCE((SELECT SUM(amount_paise) FROM partner_settlements WHERE partner_id = ?2 AND status = 'completed'), 0)
     ) >= ?5`,
  )
    .bind(
      settlementCode,
      d.partner_id,
      d.settlement_date,
      d.settlement_type,
      effectiveAmount,
      d.payment_method,
      d.payment_reference,
      d.notes || null,
      user.id,
      nowIso,
    )
    .run();

  if (insertRes.meta.changes === 0) {
    return c.json({ error: 'Concurrent settlement conflict: outstanding balance changed' }, 409);
  }

  const settlementId = insertRes.meta.last_row_id;
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO accounting_journal_entries (
         entry_date, reference_type, reference_id, reference_code, partner_id,
         debit_account, credit_account, amount_paise, narration, created_by, created_at
       ) VALUES (?1, 'partner_settlement', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
    ).bind(
      d.settlement_date,
      settlementId,
      settlementCode,
      d.partner_id,
      `Partner Payable: ${partner.name}`,
      `Cash / Bank (${d.payment_method.toUpperCase()})`,
      effectiveAmount,
      `${d.settlement_type.toUpperCase()} reimbursement to ${partner.name} (Ref: ${d.payment_reference})`,
      user.id,
      nowIso,
    ),
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'PARTNER_SETTLEMENT_CREATED',
      entityType: 'partner_settlement',
      entityId: settlementCode,
      details: {
        partner: partner.name,
        settlement_type: d.settlement_type,
        amount_paise: effectiveAmount,
        payment_reference: d.payment_reference,
      },
      ipAddress: ip,
    }),
  ]);

  return c.json({ settlement_code: settlementCode, amount_paise: effectiveAmount }, 201);
});

partnerRoutes.post('/settlements/:id/reverse', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid settlement ID' }, 400);

  const body = await c.req.json().catch(() => ({}));
  const parsed = partnerReversalSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid reversal payload' }, 400);
  }

  const ps = await c.env.DB.prepare(
    `SELECT ps.*, p.name AS partner_name
     FROM partner_settlements ps
     INNER JOIN partners p ON p.id = ps.partner_id
     WHERE ps.id = ?1`,
  )
    .bind(id)
    .first<{
      id: number;
      settlement_code: string;
      partner_id: number;
      partner_name: string;
      amount_paise: number;
      payment_method: string;
      status: string;
    }>();

  if (!ps) return c.json({ error: 'Settlement not found' }, 404);
  if (ps.status === 'reversed') return c.json({ error: 'Settlement is already reversed' }, 409);

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const reasonText = parsed.data.reason?.trim() || null;

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE partner_settlements
       SET status = 'reversed', reversed_by = ?1, reversed_at = ?2, reversal_reason = ?3
       WHERE id = ?4 AND status = 'completed'`,
    ).bind(user.id, nowIso, reasonText, id),
    c.env.DB.prepare(
      `INSERT INTO accounting_journal_entries (
         entry_date, reference_type, reference_id, reference_code, partner_id,
         debit_account, credit_account, amount_paise, narration, created_by, created_at
       ) VALUES (?1, 'partner_settlement', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
    ).bind(
      nowIso.slice(0, 10),
      id,
      ps.settlement_code,
      ps.partner_id,
      `Cash / Bank (${ps.payment_method.toUpperCase()})`,
      `Partner Payable: ${ps.partner_name}`,
      ps.amount_paise,
      `REVERSAL of ${ps.settlement_code}${reasonText ? `: ${reasonText}` : ''}`,
      user.id,
      nowIso,
    ),
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'PARTNER_SETTLEMENT_REVERSED',
      entityType: 'partner_settlement',
      entityId: ps.settlement_code,
      details: { partner: ps.partner_name, amount_paise: ps.amount_paise, reason: reasonText },
      ipAddress: ip,
    }),
  ]);

  return c.json({ ok: true, status: 'reversed' });
});

// ---------------------------------------------------------------------------
// 4. Capital Contribution Register (Separate Equity / Capital Register)
// ---------------------------------------------------------------------------

partnerRoutes.get('/capital', async (c) => {
  const partnerId = c.req.query('partner_id');
  const status = c.req.query('status');
  const dateFrom = c.req.query('date_from');
  const dateTo = c.req.query('date_to');
  const search = sanitizeCsvLikeSearch(c.req.query('search'));

  const where: string[] = [];
  const params: unknown[] = [];

  if (partnerId && partnerId !== 'all') {
    const pid = parsePositiveIntId(partnerId);
    if (!pid) return c.json({ error: 'Invalid partner filter' }, 400);
    params.push(pid);
    where.push(`pc.partner_id = ?${params.length}`);
  }
  if (status && ['recorded', 'reversed'].includes(status)) {
    params.push(status);
    where.push(`pc.status = ?${params.length}`);
  }
  if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
    params.push(dateFrom);
    where.push(`pc.contribution_date >= ?${params.length}`);
  }
  if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
    params.push(dateTo);
    where.push(`pc.contribution_date <= ?${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    const idx = params.length;
    where.push(
      `(pc.contribution_code LIKE ?${idx} OR pc.transaction_reference LIKE ?${idx} OR COALESCE(pc.notes, '') LIKE ?${idx} OR p.name LIKE ?${idx})`,
    );
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const { results } = await c.env.DB.prepare(
    `SELECT
       pc.*,
       p.name AS partner_name,
       p.partner_code,
       u.display_name AS recorded_by_name,
       ur.display_name AS reversed_by_name
     FROM partner_capital_contributions pc
     INNER JOIN partners p ON p.id = pc.partner_id
     INNER JOIN users u ON u.id = pc.recorded_by
     LEFT JOIN users ur ON ur.id = pc.reversed_by
     ${whereClause}
     ORDER BY pc.contribution_date DESC, pc.id DESC
     LIMIT 300`,
  )
    .bind(...params)
    .all();

  return c.json({ contributions: results });
});

partnerRoutes.post('/capital', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = partnerCapitalSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid capital contribution' }, 400);
  }

  const d = parsed.data;
  const partner = await c.env.DB.prepare('SELECT id, name FROM partners WHERE id = ?1')
    .bind(d.partner_id)
    .first<{ id: number; name: string }>();
  if (!partner) return c.json({ error: 'Selected partner does not exist' }, 400);

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const contributionCode = await generateCode(
    c.env.DB,
    'partner_capital_contributions',
    'contribution_code',
    'PCAP',
    d.contribution_date,
  );

  const res = await c.env.DB.prepare(
    `INSERT INTO partner_capital_contributions (
       contribution_code, partner_id, contribution_date, amount_paise,
       payment_method, transaction_reference, notes, status, recorded_by, updated_by, created_at, updated_at
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'recorded', ?8, ?8, ?9, ?9)`,
  )
    .bind(
      contributionCode,
      d.partner_id,
      d.contribution_date,
      d.amount_paise,
      d.payment_method,
      d.transaction_reference,
      d.notes || null,
      user.id,
      nowIso,
    )
    .run();

  const contributionId = res.meta.last_row_id;
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO accounting_journal_entries (
         entry_date, reference_type, reference_id, reference_code, partner_id,
         debit_account, credit_account, amount_paise, narration, created_by, created_at
       ) VALUES (?1, 'partner_capital', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
    ).bind(
      d.contribution_date,
      contributionId,
      contributionCode,
      d.partner_id,
      `Cash / Bank (${d.payment_method.toUpperCase()})`,
      `Partner Capital / Equity: ${partner.name}`,
      d.amount_paise,
      `Capital contribution by ${partner.name} (Ref: ${d.transaction_reference})`,
      user.id,
      nowIso,
    ),
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'PARTNER_CAPITAL_CREATED',
      entityType: 'partner_capital',
      entityId: contributionCode,
      details: {
        partner: partner.name,
        amount_paise: d.amount_paise,
        transaction_reference: d.transaction_reference,
      },
      ipAddress: ip,
    }),
  ]);

  return c.json({ contribution_code: contributionCode }, 201);
});

partnerRoutes.post('/capital/:id/reverse', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid contribution ID' }, 400);

  const body = await c.req.json().catch(() => ({}));
  const parsed = partnerReversalSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid reversal payload' }, 400);
  }

  const pc = await c.env.DB.prepare(
    `SELECT pc.*, p.name AS partner_name
     FROM partner_capital_contributions pc
     INNER JOIN partners p ON p.id = pc.partner_id
     WHERE pc.id = ?1`,
  )
    .bind(id)
    .first<{
      id: number;
      contribution_code: string;
      partner_id: number;
      partner_name: string;
      amount_paise: number;
      payment_method: string;
      status: string;
    }>();

  if (!pc) return c.json({ error: 'Capital contribution not found' }, 404);
  if (pc.status === 'reversed') return c.json({ error: 'Contribution is already reversed' }, 409);

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const reasonText = parsed.data.reason?.trim() || null;

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE partner_capital_contributions
       SET status = 'reversed', reversed_by = ?1, reversed_at = ?2, reversal_reason = ?3, updated_by = ?1, updated_at = ?2
       WHERE id = ?4 AND status = 'recorded'`,
    ).bind(user.id, nowIso, reasonText, id),
    c.env.DB.prepare(
      `INSERT INTO accounting_journal_entries (
         entry_date, reference_type, reference_id, reference_code, partner_id,
         debit_account, credit_account, amount_paise, narration, created_by, created_at
       ) VALUES (?1, 'partner_capital', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
    ).bind(
      nowIso.slice(0, 10),
      id,
      pc.contribution_code,
      pc.partner_id,
      `Partner Capital / Equity: ${pc.partner_name}`,
      `Cash / Bank (${pc.payment_method.toUpperCase()})`,
      pc.amount_paise,
      `REVERSAL of ${pc.contribution_code}${reasonText ? `: ${reasonText}` : ''}`,
      user.id,
      nowIso,
    ),
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'PARTNER_CAPITAL_REVERSED',
      entityType: 'partner_capital',
      entityId: pc.contribution_code,
      details: { partner: pc.partner_name, amount_paise: pc.amount_paise, reason: reasonText },
      ipAddress: ip,
    }),
  ]);

  return c.json({ ok: true, status: 'reversed' });
});

// ---------------------------------------------------------------------------
// 5. Accounting Journal & Reports
// ---------------------------------------------------------------------------

partnerRoutes.get('/journal', async (c) => {
  const dateFrom = c.req.query('date_from');
  const dateTo = c.req.query('date_to');
  const where: string[] = [];
  const params: unknown[] = [];

  if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
    params.push(dateFrom);
    where.push(`j.entry_date >= ?${params.length}`);
  }
  if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
    params.push(dateTo);
    where.push(`j.entry_date <= ?${params.length}`);
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const { results } = await c.env.DB.prepare(
    `SELECT j.*, p.name AS partner_name, u.display_name AS created_by_name
     FROM accounting_journal_entries j
     LEFT JOIN partners p ON p.id = j.partner_id
     INNER JOIN users u ON u.id = j.created_by
     ${whereClause}
     ORDER BY j.entry_date DESC, j.id DESC
     LIMIT 300`,
  )
    .bind(...params)
    .all();

  return c.json({ entries: results });
});

partnerRoutes.get('/reports', async (c) => {
  const dateFrom = c.req.query('date_from');
  const dateTo = c.req.query('date_to');
  const partnerId = c.req.query('partner_id');

  const expWhere: string[] = ["pe.status = 'approved'"];
  const setWhere: string[] = ["ps.status = 'completed'"];
  const capWhere: string[] = ["pc.status = 'recorded'"];

  const expParams: unknown[] = [];
  const setParams: unknown[] = [];
  const capParams: unknown[] = [];

  if (partnerId && partnerId !== 'all') {
    const pid = parsePositiveIntId(partnerId);
    if (!pid) return c.json({ error: 'Invalid partner filter' }, 400);
    expParams.push(pid);
    expWhere.push(`pe.partner_id = ?${expParams.length}`);
    setParams.push(pid);
    setWhere.push(`ps.partner_id = ?${setParams.length}`);
    capParams.push(pid);
    capWhere.push(`pc.partner_id = ?${capParams.length}`);
  }
  if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
    expParams.push(dateFrom);
    expWhere.push(`pe.transaction_date >= ?${expParams.length}`);
    setParams.push(dateFrom);
    setWhere.push(`ps.settlement_date >= ?${setParams.length}`);
    capParams.push(dateFrom);
    capWhere.push(`pc.contribution_date >= ?${capParams.length}`);
  }
  if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
    expParams.push(dateTo);
    expWhere.push(`pe.transaction_date <= ?${expParams.length}`);
    setParams.push(dateTo);
    setWhere.push(`ps.settlement_date <= ?${setParams.length}`);
    capParams.push(dateTo);
    capWhere.push(`pc.contribution_date <= ?${capParams.length}`);
  }

  const [partnerWiseRes, outstandingRes, settlementRes, capitalRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT
         p.id AS partner_id, p.partner_code, p.name AS partner_name,
         COUNT(pe.id) AS expense_count,
         COALESCE(SUM(pe.amount_paise), 0) AS total_approved_paise
       FROM partners p
       LEFT JOIN partner_expenses pe ON pe.partner_id = p.id AND ${expWhere.join(' AND ')}
       GROUP BY p.id
       ORDER BY total_approved_paise DESC, p.partner_code ASC`,
    )
      .bind(...expParams)
      .all(),
    c.env.DB.prepare(
      `SELECT
         p.id AS partner_id, p.partner_code, p.name AS partner_name, p.is_active,
         COALESCE((SELECT SUM(amount_paise) FROM partner_expenses WHERE partner_id = p.id AND status = 'approved'), 0) AS approved_expenses_paise,
         COALESCE((SELECT SUM(amount_paise) FROM partner_settlements WHERE partner_id = p.id AND status = 'completed'), 0) AS reimbursements_received_paise,
         (COALESCE((SELECT SUM(amount_paise) FROM partner_expenses WHERE partner_id = p.id AND status = 'approved'), 0)
          - COALESCE((SELECT SUM(amount_paise) FROM partner_settlements WHERE partner_id = p.id AND status = 'completed'), 0)) AS outstanding_reimbursement_paise
       FROM partners p
       ORDER BY outstanding_reimbursement_paise DESC, p.partner_code ASC`,
    ).all(),
    c.env.DB.prepare(
      `SELECT
         ps.settlement_code, ps.settlement_date, ps.settlement_type, ps.amount_paise,
         ps.payment_method, ps.payment_reference, p.partner_code, p.name AS partner_name
       FROM partner_settlements ps
       INNER JOIN partners p ON p.id = ps.partner_id
       WHERE ${setWhere.join(' AND ')}
       ORDER BY ps.settlement_date DESC, ps.id DESC`,
    )
      .bind(...setParams)
      .all(),
    c.env.DB.prepare(
      `SELECT
         pc.contribution_code, pc.contribution_date, pc.amount_paise,
         pc.payment_method, pc.transaction_reference, pc.notes, p.partner_code, p.name AS partner_name
       FROM partner_capital_contributions pc
       INNER JOIN partners p ON p.id = pc.partner_id
       WHERE ${capWhere.join(' AND ')}
       ORDER BY pc.contribution_date DESC, pc.id DESC`,
    )
      .bind(...capParams)
      .all(),
  ]);

  return c.json({
    partner_wise_expenses: partnerWiseRes.results,
    outstanding_reimbursements: outstandingRes.results,
    settlement_history: settlementRes.results,
    capital_contributions: capitalRes.results,
  });
});
