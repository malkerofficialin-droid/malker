import { Hono } from 'hono';
import { customerSchema } from '@bizops/shared';
import type { AppContextEnv } from '../types';
import { requireAuth, requireRole } from '../middleware/auth';
import { buildAuditStatement } from '../lib/audit';
import { parsePositiveIntId, sanitizeCsvLikeSearch } from '../lib/validation';

export const customerRoutes = new Hono<AppContextEnv>();

customerRoutes.use('*', requireAuth);

customerRoutes.get('/', async (c) => {
  const user = c.get('user');
  const search = sanitizeCsvLikeSearch(c.req.query('search'));
  const where = search
    ? `WHERE cu.name LIKE ?1 OR COALESCE(cu.phone, '') LIKE ?1 OR COALESCE(cu.email, '') LIKE ?1`
    : '';

  const staffFilter = user.role === 'staff' ? 'AND s.user_id = ' + Number(user.id) : '';

  const sql = `
    SELECT
      cu.*,
      COUNT(DISTINCT CASE WHEN s.status = 'completed' ${staffFilter} THEN s.id END) AS order_count,
      COALESCE(SUM(CASE WHEN s.status = 'completed' ${staffFilter} THEN s.total_paise ELSE 0 END), 0) AS total_spent_paise,
      COALESCE(SUM(CASE WHEN s.status = 'completed' ${staffFilter} THEN s.total_paise - s.paid_paise ELSE 0 END), 0) AS balance_due_paise
    FROM customers cu
    LEFT JOIN sales s ON s.customer_id = cu.id
    ${where}
    GROUP BY cu.id
    ORDER BY cu.name ASC
  `;

  const stmt = search ? c.env.DB.prepare(sql).bind(`%${search}%`) : c.env.DB.prepare(sql);
  const { results } = await stmt.all();
  return c.json({ customers: results });
});

customerRoutes.get('/:id', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid customer ID' }, 400);

  const user = c.get('user');
  const customer = await c.env.DB.prepare('SELECT * FROM customers WHERE id = ?1').bind(id).first();
  if (!customer) return c.json({ error: 'Customer not found' }, 404);

  const salesSql =
    user.role === 'staff'
      ? `SELECT id, invoice_number, status, payment_method, payment_status, total_paise, paid_paise, sale_date, created_at
         FROM sales WHERE customer_id = ?1 AND user_id = ?2 ORDER BY sale_date DESC, id DESC LIMIT 100`
      : `SELECT id, invoice_number, status, payment_method, payment_status, total_paise, paid_paise, sale_date, created_at
         FROM sales WHERE customer_id = ?1 ORDER BY sale_date DESC, id DESC LIMIT 100`;

  const salesStmt =
    user.role === 'staff'
      ? c.env.DB.prepare(salesSql).bind(id, user.id)
      : c.env.DB.prepare(salesSql).bind(id);

  const { results: sales } = await salesStmt.all();
  return c.json({ customer, sales });
});

customerRoutes.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = customerSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid customer input' }, 400);
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const d = parsed.data;

  const res = await c.env.DB.prepare(
    `INSERT INTO customers (name, phone, email, address, notes, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)`,
  )
    .bind(d.name, d.phone || null, d.email || null, d.address || null, d.notes || null, nowIso)
    .run();

  const id = res.meta.last_row_id;
  await buildAuditStatement(c.env.DB, {
    userId: user.id,
    username: user.username,
    action: 'CUSTOMER_CREATED',
    entityType: 'customer',
    entityId: id,
    details: { name: d.name },
    ipAddress: ip,
  }).run();

  const customer = await c.env.DB.prepare('SELECT * FROM customers WHERE id = ?1').bind(id).first();
  return c.json({ customer }, 201);
});

customerRoutes.put('/:id', requireRole('owner', 'manager'), async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid customer ID' }, 400);

  const body = await c.req.json().catch(() => null);
  const parsed = customerSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid customer input' }, 400);
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const d = parsed.data;

  const res = await c.env.DB.prepare(
    `UPDATE customers
     SET name = ?1, phone = ?2, email = ?3, address = ?4, notes = ?5, updated_at = ?6
     WHERE id = ?7`,
  )
    .bind(d.name, d.phone || null, d.email || null, d.address || null, d.notes || null, nowIso, id)
    .run();

  if (res.meta.changes === 0) return c.json({ error: 'Customer not found' }, 404);

  await buildAuditStatement(c.env.DB, {
    userId: user.id,
    username: user.username,
    action: 'CUSTOMER_UPDATED',
    entityType: 'customer',
    entityId: id,
    details: { name: d.name },
    ipAddress: ip,
  }).run();

  const customer = await c.env.DB.prepare('SELECT * FROM customers WHERE id = ?1').bind(id).first();
  return c.json({ customer });
});
