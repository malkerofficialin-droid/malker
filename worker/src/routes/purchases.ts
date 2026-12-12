import { Hono } from 'hono';
import { createPurchaseSchema, recordPaymentSchema } from '@bizops/shared';
import type { AppContextEnv } from '../types';
import { requireAuth, requireRole } from '../middleware/auth';
import { buildAuditStatement } from '../lib/audit';
import { parsePositiveIntId, sanitizeCsvLikeSearch, todayIsoDate } from '../lib/validation';

export const purchaseRoutes = new Hono<AppContextEnv>();

purchaseRoutes.use('*', requireAuth, requireRole('owner', 'manager'));

async function generatePurchaseNumber(db: D1Database, dateStr: string): Promise<string> {
  const compactDate = dateStr.replace(/-/g, '');
  const countRow = await db
    .prepare('SELECT COUNT(*) AS cnt FROM purchases WHERE purchase_number LIKE ?1')
    .bind(`PO-${compactDate}-%`)
    .first<{ cnt: number }>();
  const nextSeq = (countRow?.cnt ?? 0) + 1;
  const rand = Math.floor(10 + Math.random() * 90);
  return `PO-${compactDate}-${String(nextSeq).padStart(4, '0')}-${rand}`;
}

purchaseRoutes.get('/', async (c) => {
  const search = sanitizeCsvLikeSearch(c.req.query('search'));
  const status = c.req.query('status');
  const paymentStatus = c.req.query('payment_status');
  const supplierId = c.req.query('supplier_id');

  const where: string[] = [];
  const params: unknown[] = [];

  if (search) {
    params.push(`%${search}%`);
    const idx = params.length;
    where.push(
      `(p.purchase_number LIKE ?${idx} OR COALESCE(p.supplier_invoice_no, '') LIKE ?${idx} OR s.name LIKE ?${idx})`,
    );
  }
  if (status && ['ordered', 'received', 'cancelled'].includes(status)) {
    params.push(status);
    where.push(`p.status = ?${params.length}`);
  }
  if (paymentStatus && ['unpaid', 'partial', 'paid'].includes(paymentStatus)) {
    params.push(paymentStatus);
    where.push(`p.payment_status = ?${params.length}`);
  }
  if (supplierId && supplierId !== 'all') {
    const sid = parsePositiveIntId(supplierId);
    if (!sid) return c.json({ error: 'Invalid supplier filter' }, 400);
    params.push(sid);
    where.push(`p.supplier_id = ?${params.length}`);
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const { results } = await c.env.DB.prepare(
    `SELECT
       p.*,
       s.name AS supplier_name,
       u.display_name AS created_by_name,
       (SELECT COALESCE(SUM(pi.quantity), 0) FROM purchase_items pi WHERE pi.purchase_id = p.id) AS item_count
     FROM purchases p
     INNER JOIN suppliers s ON s.id = p.supplier_id
     INNER JOIN users u ON u.id = p.user_id
     ${whereClause}
     ORDER BY p.order_date DESC, p.id DESC
     LIMIT 200`,
  )
    .bind(...params)
    .all();

  const summary = await c.env.DB.prepare(
    `SELECT
       COUNT(CASE WHEN status = 'ordered' THEN 1 END) AS pending_receipt_count,
       COALESCE(SUM(CASE WHEN status != 'cancelled' THEN total_paise - paid_paise ELSE 0 END), 0) AS total_outstanding_paise,
       COALESCE(SUM(CASE WHEN status = 'received' THEN total_paise ELSE 0 END), 0) AS total_received_paise
     FROM purchases`,
  ).first();

  return c.json({ purchases: results, summary });
});

purchaseRoutes.get('/:id', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid purchase ID' }, 400);

  const purchase = await c.env.DB.prepare(
    `SELECT
       p.*,
       s.name AS supplier_name,
       s.phone AS supplier_phone,
       s.email AS supplier_email,
       u.display_name AS created_by_name
     FROM purchases p
     INNER JOIN suppliers s ON s.id = p.supplier_id
     INNER JOIN users u ON u.id = p.user_id
     WHERE p.id = ?1`,
  )
    .bind(id)
    .first();

  if (!purchase) return c.json({ error: 'Purchase order not found' }, 404);

  const [itemsRes, paymentsRes] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM purchase_items WHERE purchase_id = ?1 ORDER BY id ASC')
      .bind(id)
      .all(),
    c.env.DB.prepare(
      `SELECT pay.*, u.display_name AS recorded_by_name
       FROM payments pay
       INNER JOIN users u ON u.id = pay.recorded_by
       WHERE pay.entity_type = 'purchase' AND pay.entity_id = ?1
       ORDER BY pay.created_at ASC`,
    )
      .bind(id)
      .all(),
  ]);

  return c.json({
    purchase,
    items: itemsRes.results,
    payments: paymentsRes.results,
  });
});

purchaseRoutes.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = createPurchaseSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid purchase order' }, 400);
  }

  const d = parsed.data;
  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const orderDate = d.order_date ?? todayIsoDate();

  const supplier = await c.env.DB.prepare('SELECT id, name FROM suppliers WHERE id = ?1')
    .bind(d.supplier_id)
    .first<{ id: number; name: string }>();
  if (!supplier) return c.json({ error: 'Selected supplier does not exist' }, 400);

  // Merge duplicate product lines
  const merged = new Map<number, { product_id: number; quantity: number; unit_cost_paise: number }>();
  for (const item of d.items) {
    const existing = merged.get(item.product_id);
    if (existing) {
      existing.quantity += item.quantity;
      existing.unit_cost_paise = item.unit_cost_paise;
    } else {
      merged.set(item.product_id, { ...item });
    }
  }
  const items = Array.from(merged.values());

  const productIds = items.map((i) => i.product_id);
  const placeholders = productIds.map((_, idx) => `?${idx + 1}`).join(', ');
  const { results: productRows } = await c.env.DB.prepare(
    `SELECT id, sku, name FROM products WHERE id IN (${placeholders})`,
  )
    .bind(...productIds)
    .all<{ id: number; sku: string; name: string }>();

  const productMap = new Map(productRows.map((p) => [p.id, p]));
  for (const item of items) {
    if (!productMap.has(item.product_id)) {
      return c.json({ error: `Product ID ${item.product_id} does not exist` }, 400);
    }
  }

  let totalPaise = 0;
  for (const item of items) {
    totalPaise += item.quantity * item.unit_cost_paise;
  }

  let paidPaise = 0;
  if (d.payment_status === 'paid') {
    paidPaise = totalPaise;
  } else if (d.payment_status === 'partial') {
    paidPaise = d.paid_paise;
    if (paidPaise <= 0 || paidPaise >= totalPaise) {
      return c.json(
        { error: 'For partial payment, paid amount must be > 0 and < purchase total' },
        400,
      );
    }
  }

  const purchaseNumber = await generatePurchaseNumber(c.env.DB, orderDate);

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO purchases (
         purchase_number, supplier_id, supplier_invoice_no, user_id,
         status, payment_status, total_paise, paid_paise, order_date, notes,
         created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, 'ordered', ?5, ?6, ?7, ?8, ?9, ?10, ?10)`,
    ).bind(
      purchaseNumber,
      d.supplier_id,
      d.supplier_invoice_no || null,
      user.id,
      d.payment_status,
      totalPaise,
      paidPaise,
      orderDate,
      d.notes || null,
      nowIso,
    ),
  ];

  for (const item of items) {
    const p = productMap.get(item.product_id)!;
    const lineTotal = item.quantity * item.unit_cost_paise;
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO purchase_items (
           purchase_id, product_id, product_name, sku, quantity, unit_cost_paise, line_total_paise, created_at
         )
         SELECT id, ?2, ?3, ?4, ?5, ?6, ?7, ?8
         FROM purchases WHERE purchase_number = ?1`,
      ).bind(purchaseNumber, p.id, p.name, p.sku, item.quantity, item.unit_cost_paise, lineTotal, nowIso),
    );
  }

  if (paidPaise > 0) {
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO payments (
           entity_type, entity_id, amount_paise, payment_method, payment_date, reference_note, recorded_by, created_at
         )
         SELECT 'purchase', id, ?2, 'bank_transfer', ?3, ?4, ?5, ?6
         FROM purchases WHERE purchase_number = ?1`,
      ).bind(
        purchaseNumber,
        paidPaise,
        orderDate,
        `Initial payment for ${purchaseNumber}`,
        user.id,
        nowIso,
      ),
    );
  }

  stmts.push(
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'PURCHASE_CREATED',
      entityType: 'purchase',
      entityId: purchaseNumber,
      details: {
        supplier: supplier.name,
        total_paise: totalPaise,
        status: 'ordered',
      },
      ipAddress: ip,
    }),
  );

  await c.env.DB.batch(stmts);
  const created = await c.env.DB.prepare('SELECT id, purchase_number FROM purchases WHERE purchase_number = ?1')
    .bind(purchaseNumber)
    .first();

  return c.json({ purchase: created }, 201);
});

purchaseRoutes.post('/:id/receive', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid purchase ID' }, 400);

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();

  const body = (await c.req.json().catch(() => ({}))) as { update_cost?: boolean };
  const updateCost = body.update_cost !== false;

  const purchase = await c.env.DB.prepare(
    'SELECT id, purchase_number, status FROM purchases WHERE id = ?1',
  )
    .bind(id)
    .first<{ id: number; purchase_number: string; status: string }>();

  if (!purchase) return c.json({ error: 'Purchase order not found' }, 404);
  if (purchase.status !== 'ordered') {
    return c.json(
      { error: `Purchase order is already ${purchase.status} and cannot be received again` },
      409,
    );
  }

  const { results: items } = await c.env.DB.prepare(
    'SELECT product_id, quantity, unit_cost_paise FROM purchase_items WHERE purchase_id = ?1',
  )
    .bind(id)
    .all<{ product_id: number; quantity: number; unit_cost_paise: number }>();

  if (items.length === 0) {
    return c.json({ error: 'Purchase order has no items' }, 400);
  }

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE purchases
       SET status = 'received', received_at = ?1, received_by = ?2, updated_at = ?1
       WHERE id = ?3 AND status = 'ordered'`,
    ).bind(nowIso, user.id, id),
  ];

  for (const item of items) {
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO stock_movements (
           product_id, movement_type, quantity_delta, quantity_before, quantity_after,
           reference_type, reference_id, reason, user_id, created_at
         )
         SELECT id, 'purchase_in', ?1, stock_quantity, stock_quantity + ?1, 'purchase', ?2, ?3, ?4, ?5
         FROM products WHERE id = ?6`,
      ).bind(
        item.quantity,
        id,
        `Purchase received ${purchase.purchase_number}`,
        user.id,
        nowIso,
        item.product_id,
      ),
    );

    if (updateCost) {
      stmts.push(
        c.env.DB.prepare(
          `UPDATE products
           SET stock_quantity = stock_quantity + ?1, purchase_cost_paise = ?2, updated_at = ?3
           WHERE id = ?4`,
        ).bind(item.quantity, item.unit_cost_paise, nowIso, item.product_id),
      );
    } else {
      stmts.push(
        c.env.DB.prepare(
          'UPDATE products SET stock_quantity = stock_quantity + ?1, updated_at = ?2 WHERE id = ?3',
        ).bind(item.quantity, nowIso, item.product_id),
      );
    }
  }

  stmts.push(
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'PURCHASE_RECEIVED',
      entityType: 'purchase',
      entityId: purchase.purchase_number,
      details: { item_count: items.length, update_cost: updateCost },
      ipAddress: ip,
    }),
  );

  await c.env.DB.batch(stmts);
  return c.json({ ok: true, status: 'received' });
});

purchaseRoutes.post('/:id/cancel', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid purchase ID' }, 400);

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();

  const purchase = await c.env.DB.prepare(
    'SELECT id, purchase_number, status FROM purchases WHERE id = ?1',
  )
    .bind(id)
    .first<{ id: number; purchase_number: string; status: string }>();

  if (!purchase) return c.json({ error: 'Purchase order not found' }, 404);
  if (purchase.status !== 'ordered') {
    return c.json({ error: 'Only pending (ordered) purchase orders can be cancelled' }, 409);
  }

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE purchases SET status = 'cancelled', updated_at = ?1 WHERE id = ?2 AND status = 'ordered'`,
    ).bind(nowIso, id),
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'PURCHASE_CANCELLED',
      entityType: 'purchase',
      entityId: purchase.purchase_number,
      ipAddress: ip,
    }),
  ]);

  return c.json({ ok: true, status: 'cancelled' });
});

purchaseRoutes.post('/:id/payments', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid purchase ID' }, 400);

  const body = await c.req.json().catch(() => null);
  const parsed = recordPaymentSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid payment' }, 400);
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const paymentDate = parsed.data.payment_date ?? todayIsoDate();

  const purchase = await c.env.DB.prepare(
    'SELECT id, purchase_number, status, total_paise, paid_paise FROM purchases WHERE id = ?1',
  )
    .bind(id)
    .first<{
      id: number;
      purchase_number: string;
      status: string;
      total_paise: number;
      paid_paise: number;
    }>();

  if (!purchase) return c.json({ error: 'Purchase order not found' }, 404);
  if (purchase.status === 'cancelled') {
    return c.json({ error: 'Cannot record payment on a cancelled purchase order' }, 400);
  }

  const remaining = purchase.total_paise - purchase.paid_paise;
  if (remaining <= 0) {
    return c.json({ error: 'Purchase order is already fully paid' }, 400);
  }
  if (parsed.data.amount_paise > remaining) {
    return c.json({ error: 'Payment amount exceeds outstanding balance' }, 400);
  }

  const newPaid = purchase.paid_paise + parsed.data.amount_paise;
  const newStatus = newPaid >= purchase.total_paise ? 'paid' : 'partial';

  await c.env.DB.batch([
    c.env.DB.prepare(
      'UPDATE purchases SET paid_paise = ?1, payment_status = ?2, updated_at = ?3 WHERE id = ?4',
    ).bind(newPaid, newStatus, nowIso, id),
    c.env.DB.prepare(
      `INSERT INTO payments (entity_type, entity_id, amount_paise, payment_method, payment_date, reference_note, recorded_by, created_at)
       VALUES ('purchase', ?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
    ).bind(
      id,
      parsed.data.amount_paise,
      parsed.data.payment_method,
      paymentDate,
      parsed.data.reference_note ?? `Supplier payment for ${purchase.purchase_number}`,
      user.id,
      nowIso,
    ),
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'PURCHASE_PAYMENT_RECORDED',
      entityType: 'purchase',
      entityId: purchase.purchase_number,
      details: { amount_paise: parsed.data.amount_paise, new_paid_paise: newPaid },
      ipAddress: ip,
    }),
  ]);

  return c.json({ ok: true, paid_paise: newPaid, payment_status: newStatus });
});
