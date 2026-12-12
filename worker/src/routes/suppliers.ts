import { Hono } from 'hono';
import { supplierSchema } from '@bizops/shared';
import type { AppContextEnv } from '../types';
import { requireAuth, requireRole } from '../middleware/auth';
import { buildAuditStatement } from '../lib/audit';
import { parsePositiveIntId, sanitizeCsvLikeSearch } from '../lib/validation';

export const supplierRoutes = new Hono<AppContextEnv>();

supplierRoutes.use('*', requireAuth, requireRole('owner', 'manager'));

supplierRoutes.get('/', async (c) => {
  const search = sanitizeCsvLikeSearch(c.req.query('search'));
  const where = search
    ? `WHERE s.name LIKE ?1 OR COALESCE(s.phone, '') LIKE ?1 OR COALESCE(s.email, '') LIKE ?1`
    : '';

  const sql = `
    SELECT
      s.*,
      COUNT(DISTINCT CASE WHEN p.status != 'cancelled' THEN p.id END) AS purchase_count,
      COALESCE(SUM(CASE WHEN p.status != 'cancelled' THEN p.total_paise ELSE 0 END), 0) AS total_purchased_paise,
      COALESCE(SUM(CASE WHEN p.status != 'cancelled' THEN p.paid_paise ELSE 0 END), 0) AS total_paid_paise,
      COALESCE(SUM(CASE WHEN p.status != 'cancelled' THEN p.total_paise - p.paid_paise ELSE 0 END), 0) AS outstanding_paise
    FROM suppliers s
    LEFT JOIN purchases p ON p.supplier_id = s.id
    ${where}
    GROUP BY s.id
    ORDER BY s.is_active DESC, s.name ASC
  `;

  const stmt = search ? c.env.DB.prepare(sql).bind(`%${search}%`) : c.env.DB.prepare(sql);
  const { results } = await stmt.all();
  return c.json({ suppliers: results });
});

supplierRoutes.get('/:id', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid supplier ID' }, 400);

  const supplier = await c.env.DB.prepare(
    `SELECT
       s.*,
       COALESCE(SUM(CASE WHEN p.status != 'cancelled' THEN p.total_paise ELSE 0 END), 0) AS total_purchased_paise,
       COALESCE(SUM(CASE WHEN p.status != 'cancelled' THEN p.paid_paise ELSE 0 END), 0) AS total_paid_paise,
       COALESCE(SUM(CASE WHEN p.status != 'cancelled' THEN p.total_paise - p.paid_paise ELSE 0 END), 0) AS outstanding_paise
     FROM suppliers s
     LEFT JOIN purchases p ON p.supplier_id = s.id
     WHERE s.id = ?1
     GROUP BY s.id`,
  )
    .bind(id)
    .first();

  if (!supplier) return c.json({ error: 'Supplier not found' }, 404);

  const [productsRes, purchasesRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT id, sku, name, purchase_cost_paise, selling_price_paise, stock_quantity, min_stock_threshold, is_archived
       FROM products
       WHERE supplier_id = ?1
       ORDER BY name ASC`,
    )
      .bind(id)
      .all(),
    c.env.DB.prepare(
      `SELECT id, purchase_number, supplier_invoice_no, status, payment_status, total_paise, paid_paise, order_date, received_at
       FROM purchases
       WHERE supplier_id = ?1
       ORDER BY order_date DESC, id DESC
       LIMIT 100`,
    )
      .bind(id)
      .all(),
  ]);

  return c.json({
    supplier,
    products: productsRes.results,
    purchases: purchasesRes.results,
  });
});

supplierRoutes.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = supplierSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid supplier input' }, 400);
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const d = parsed.data;

  const res = await c.env.DB.prepare(
    `INSERT INTO suppliers (name, phone, email, address, gst_number, notes, is_active, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)`,
  )
    .bind(
      d.name,
      d.phone || null,
      d.email || null,
      d.address || null,
      d.gst_number || null,
      d.notes || null,
      d.is_active === false ? 0 : 1,
      nowIso,
    )
    .run();

  const id = res.meta.last_row_id;
  await buildAuditStatement(c.env.DB, {
    userId: user.id,
    username: user.username,
    action: 'SUPPLIER_CREATED',
    entityType: 'supplier',
    entityId: id,
    details: { name: d.name },
    ipAddress: ip,
  }).run();

  const supplier = await c.env.DB.prepare('SELECT * FROM suppliers WHERE id = ?1').bind(id).first();
  return c.json({ supplier }, 201);
});

supplierRoutes.put('/:id', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid supplier ID' }, 400);

  const body = await c.req.json().catch(() => null);
  const parsed = supplierSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid supplier input' }, 400);
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const d = parsed.data;

  const res = await c.env.DB.prepare(
    `UPDATE suppliers
     SET name = ?1, phone = ?2, email = ?3, address = ?4, gst_number = ?5, notes = ?6, is_active = ?7, updated_at = ?8
     WHERE id = ?9`,
  )
    .bind(
      d.name,
      d.phone || null,
      d.email || null,
      d.address || null,
      d.gst_number || null,
      d.notes || null,
      d.is_active === false ? 0 : 1,
      nowIso,
      id,
    )
    .run();

  if (res.meta.changes === 0) return c.json({ error: 'Supplier not found' }, 404);

  await buildAuditStatement(c.env.DB, {
    userId: user.id,
    username: user.username,
    action: 'SUPPLIER_UPDATED',
    entityType: 'supplier',
    entityId: id,
    details: { name: d.name },
    ipAddress: ip,
  }).run();

  const supplier = await c.env.DB.prepare('SELECT * FROM suppliers WHERE id = ?1').bind(id).first();
  return c.json({ supplier });
});
