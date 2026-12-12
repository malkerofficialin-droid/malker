import { Hono } from 'hono';
import { categorySchema, expenseSchema } from '@bizops/shared';
import type { AppContextEnv } from '../types';
import { requireAuth, requireRole } from '../middleware/auth';
import { buildAuditStatement } from '../lib/audit';
import { ensureCustomExpenseCategoriesReady } from '../lib/schema';
import {
  parsePositiveIntId,
  sanitizeCsvLikeSearch,
  validateReceiptAttachment,
} from '../lib/validation';

export const expenseRoutes = new Hono<AppContextEnv>();

expenseRoutes.use('*', requireAuth, requireRole('owner', 'manager'), async (c, next) => {
  await ensureCustomExpenseCategoriesReady(c.env.DB);
  await next();
});

expenseRoutes.get('/categories', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT ec.*, COUNT(e.id) AS expense_count
     FROM expense_categories ec
     LEFT JOIN expenses e ON e.category = ec.name COLLATE NOCASE
     GROUP BY ec.id
     ORDER BY ec.name ASC`,
  ).all();
  return c.json({ categories: results });
});

expenseRoutes.post('/categories', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = categorySchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid category' }, 400);
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();

  try {
    const res = await c.env.DB.prepare(
      `INSERT INTO expense_categories (name, description, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?3)`,
    )
      .bind(parsed.data.name, parsed.data.description ?? null, nowIso)
      .run();

    const id = res.meta.last_row_id;
    await buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'EXPENSE_CATEGORY_CREATED',
      entityType: 'expense_category',
      entityId: id,
      details: { name: parsed.data.name },
      ipAddress: ip,
    }).run();

    const category = await c.env.DB.prepare('SELECT * FROM expense_categories WHERE id = ?1')
      .bind(id)
      .first();
    return c.json({ category }, 201);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      return c.json({ error: 'An expense category with that name already exists' }, 409);
    }
    throw err;
  }
});

expenseRoutes.put('/categories/:id', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid category ID' }, 400);

  const existing = await c.env.DB.prepare('SELECT id, name FROM expense_categories WHERE id = ?1')
    .bind(id)
    .first<{ id: number; name: string }>();
  if (!existing) return c.json({ error: 'Expense category not found' }, 404);

  const body = await c.req.json().catch(() => null);
  const parsed = categorySchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid category' }, 400);
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();

  try {
    await c.env.DB.batch([
      c.env.DB.prepare(
        'UPDATE expense_categories SET name = ?1, description = ?2, updated_at = ?3 WHERE id = ?4',
      ).bind(parsed.data.name, parsed.data.description ?? null, nowIso, id),
      c.env.DB.prepare(
        'UPDATE expenses SET category = ?1, updated_at = ?2 WHERE category = ?3 COLLATE NOCASE',
      ).bind(parsed.data.name, nowIso, existing.name),
      buildAuditStatement(c.env.DB, {
        userId: user.id,
        username: user.username,
        action: 'EXPENSE_CATEGORY_UPDATED',
        entityType: 'expense_category',
        entityId: id,
        details: { from: existing.name, to: parsed.data.name },
        ipAddress: ip,
      }),
    ]);

    const category = await c.env.DB.prepare('SELECT * FROM expense_categories WHERE id = ?1')
      .bind(id)
      .first();
    return c.json({ category });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      return c.json({ error: 'An expense category with that name already exists' }, 409);
    }
    throw err;
  }
});

expenseRoutes.delete('/categories/:id', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid category ID' }, 400);

  const existing = await c.env.DB.prepare('SELECT id, name FROM expense_categories WHERE id = ?1')
    .bind(id)
    .first<{ id: number; name: string }>();
  if (!existing) return c.json({ error: 'Expense category not found' }, 404);

  const used = await c.env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM expenses WHERE category = ?1 COLLATE NOCASE',
  )
    .bind(existing.name)
    .first<{ cnt: number }>();

  if ((used?.cnt ?? 0) > 0) {
    return c.json(
      {
        error: `Cannot delete "${existing.name}" because ${used?.cnt} expense(s) use it. Rename it instead.`,
      },
      409,
    );
  }

  const user = c.get('user');
  const ip = c.get('clientIp');

  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM expense_categories WHERE id = ?1').bind(id),
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'EXPENSE_CATEGORY_DELETED',
      entityType: 'expense_category',
      entityId: id,
      details: { name: existing.name },
      ipAddress: ip,
    }),
  ]);

  return c.json({ ok: true });
});

expenseRoutes.get('/', async (c) => {
  const search = sanitizeCsvLikeSearch(c.req.query('search'));
  const category = c.req.query('category');
  const dateFrom = c.req.query('date_from');
  const dateTo = c.req.query('date_to');

  const where: string[] = [];
  const params: unknown[] = [];

  if (search) {
    params.push(`%${search}%`);
    const idx = params.length;
    where.push(`(e.title LIKE ?${idx} OR COALESCE(e.description, '') LIKE ?${idx})`);
  }
  if (category && category !== 'all') {
    params.push(category);
    where.push(`e.category = ?${params.length} COLLATE NOCASE`);
  }
  if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
    params.push(dateFrom);
    where.push(`e.expense_date >= ?${params.length}`);
  }
  if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
    params.push(dateTo);
    where.push(`e.expense_date <= ?${params.length}`);
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

  const [listRes, categoryBreakdownRes, monthlyBreakdownRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT
         e.id,
         e.title,
         e.category,
         e.amount_paise,
         e.expense_date,
         e.payment_method,
         e.description,
         e.receipt_name,
         e.receipt_mime,
         CASE WHEN e.receipt_data IS NOT NULL THEN 1 ELSE 0 END AS has_receipt,
         e.recorded_by,
         u.display_name AS recorded_by_name,
         e.created_at,
         e.updated_at
       FROM expenses e
       INNER JOIN users u ON u.id = e.recorded_by
       ${whereClause}
       ORDER BY e.expense_date DESC, e.id DESC
       LIMIT 300`,
    )
      .bind(...params)
      .all(),
    c.env.DB.prepare(
      `SELECT e.category, COALESCE(SUM(e.amount_paise), 0) AS total_paise, COUNT(*) AS count
       FROM expenses e
       ${whereClause}
       GROUP BY e.category
       ORDER BY total_paise DESC`,
    )
      .bind(...params)
      .all(),
    c.env.DB.prepare(
      `SELECT substr(e.expense_date, 1, 7) AS month, COALESCE(SUM(e.amount_paise), 0) AS total_paise
       FROM expenses e
       ${whereClause}
       GROUP BY substr(e.expense_date, 1, 7)
       ORDER BY month ASC
       LIMIT 12`,
    )
      .bind(...params)
      .all(),
  ]);

  return c.json({
    expenses: listRes.results,
    byCategory: categoryBreakdownRes.results,
    byMonth: monthlyBreakdownRes.results,
  });
});

expenseRoutes.get('/:id/receipt', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid expense ID' }, 400);

  const row = await c.env.DB.prepare(
    'SELECT receipt_data, receipt_name, receipt_mime FROM expenses WHERE id = ?1',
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

expenseRoutes.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = expenseSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid expense data' }, 400);
  }

  let attachment: { data: string; mime: string; name: string } | null = null;
  try {
    attachment = validateReceiptAttachment(parsed.data.receipt_data, parsed.data.receipt_name);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Invalid receipt' }, 400);
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const d = parsed.data;

  const res = await c.env.DB.prepare(
    `INSERT INTO expenses (
       title, category, amount_paise, expense_date, payment_method, description,
       receipt_data, receipt_name, receipt_mime, recorded_by, created_at, updated_at
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)`,
  )
    .bind(
      d.title,
      d.category,
      d.amount_paise,
      d.expense_date,
      d.payment_method,
      d.description || null,
      attachment?.data ?? null,
      attachment?.name ?? null,
      attachment?.mime ?? null,
      user.id,
      nowIso,
    )
    .run();

  const id = res.meta.last_row_id;
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT OR IGNORE INTO expense_categories (name, created_at, updated_at)
       VALUES (?1, ?2, ?2)`,
    ).bind(d.category, nowIso),
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'EXPENSE_CREATED',
      entityType: 'expense',
      entityId: id,
      details: { title: d.title, category: d.category, amount_paise: d.amount_paise },
      ipAddress: ip,
    }),
  ]);

  const created = await c.env.DB.prepare(
    `SELECT id, title, category, amount_paise, expense_date, payment_method, description, receipt_name, receipt_mime,
            CASE WHEN receipt_data IS NOT NULL THEN 1 ELSE 0 END AS has_receipt, recorded_by, created_at, updated_at
     FROM expenses WHERE id = ?1`,
  )
    .bind(id)
    .first();

  return c.json({ expense: created }, 201);
});

expenseRoutes.put('/:id', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid expense ID' }, 400);

  const existing = await c.env.DB.prepare('SELECT * FROM expenses WHERE id = ?1')
    .bind(id)
    .first<Record<string, unknown>>();
  if (!existing) return c.json({ error: 'Expense not found' }, 404);

  const body = await c.req.json().catch(() => null);
  const parsed = expenseSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid expense data' }, 400);
  }

  let receiptData = existing.receipt_data as string | null;
  let receiptName = existing.receipt_name as string | null;
  let receiptMime = existing.receipt_mime as string | null;

  if (parsed.data.receipt_data !== undefined) {
    if (parsed.data.receipt_data === null || parsed.data.receipt_data === '') {
      receiptData = null;
      receiptName = null;
      receiptMime = null;
    } else {
      try {
        const attachment = validateReceiptAttachment(
          parsed.data.receipt_data,
          parsed.data.receipt_name,
        );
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
  const d = parsed.data;

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT OR IGNORE INTO expense_categories (name, created_at, updated_at)
       VALUES (?1, ?2, ?2)`,
    ).bind(d.category, nowIso),
    c.env.DB.prepare(
      `UPDATE expenses
       SET title = ?1, category = ?2, amount_paise = ?3, expense_date = ?4, payment_method = ?5,
           description = ?6, receipt_data = ?7, receipt_name = ?8, receipt_mime = ?9, updated_at = ?10
       WHERE id = ?11`,
    ).bind(
      d.title,
      d.category,
      d.amount_paise,
      d.expense_date,
      d.payment_method,
      d.description || null,
      receiptData,
      receiptName,
      receiptMime,
      nowIso,
      id,
    ),
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'EXPENSE_UPDATED',
      entityType: 'expense',
      entityId: id,
      details: { title: d.title, category: d.category, amount_paise: d.amount_paise },
      ipAddress: ip,
    }),
  ]);

  const updated = await c.env.DB.prepare(
    `SELECT id, title, category, amount_paise, expense_date, payment_method, description, receipt_name, receipt_mime,
            CASE WHEN receipt_data IS NOT NULL THEN 1 ELSE 0 END AS has_receipt, recorded_by, created_at, updated_at
     FROM expenses WHERE id = ?1`,
  )
    .bind(id)
    .first();

  return c.json({ expense: updated });
});

expenseRoutes.delete('/:id', requireRole('owner'), async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid expense ID' }, 400);

  const existing = await c.env.DB.prepare('SELECT id, title, amount_paise FROM expenses WHERE id = ?1')
    .bind(id)
    .first<{ id: number; title: string; amount_paise: number }>();
  if (!existing) return c.json({ error: 'Expense not found' }, 404);

  const user = c.get('user');
  const ip = c.get('clientIp');

  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM expenses WHERE id = ?1').bind(id),
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'EXPENSE_DELETED',
      entityType: 'expense',
      entityId: id,
      details: { title: existing.title, amount_paise: existing.amount_paise },
      ipAddress: ip,
    }),
  ]);

  return c.json({ ok: true });
});
