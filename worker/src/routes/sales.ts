import { Hono } from 'hono';
import { createSaleSchema, recordPaymentSchema, refundSaleSchema } from '@bizops/shared';
import type { AppContextEnv } from '../types';
import { requireAuth, requireRole } from '../middleware/auth';
import { buildAuditStatement } from '../lib/audit';
import { parsePositiveIntId, sanitizeCsvLikeSearch, todayIsoDate } from '../lib/validation';

export const saleRoutes = new Hono<AppContextEnv>();

saleRoutes.use('*', requireAuth);

async function generateInvoiceNumber(db: D1Database, dateStr: string): Promise<string> {
  const prefixRow = await db
    .prepare("SELECT value FROM app_settings WHERE key = 'invoice_prefix'")
    .first<{ value: string }>();
  const prefix = (prefixRow?.value || 'INV').toUpperCase();
  const compactDate = dateStr.replace(/-/g, '');
  const countRow = await db
    .prepare('SELECT COUNT(*) AS cnt FROM sales WHERE invoice_number LIKE ?1')
    .bind(`${prefix}-${compactDate}-%`)
    .first<{ cnt: number }>();
  const nextSeq = (countRow?.cnt ?? 0) + 1;
  const rand = Math.floor(10 + Math.random() * 90);
  return `${prefix}-${compactDate}-${String(nextSeq).padStart(4, '0')}-${rand}`;
}

saleRoutes.get('/', async (c) => {
  const user = c.get('user');
  const search = sanitizeCsvLikeSearch(c.req.query('search'));
  const dateFrom = c.req.query('date_from');
  const dateTo = c.req.query('date_to');
  const status = c.req.query('status');
  const paymentStatus = c.req.query('payment_status');

  const where: string[] = [];
  const params: unknown[] = [];

  if (user.role === 'staff') {
    params.push(user.id);
    where.push(`s.user_id = ?${params.length}`);
  }

  if (search) {
    params.push(`%${search}%`);
    const idx = params.length;
    where.push(
      `(s.invoice_number LIKE ?${idx} OR COALESCE(s.customer_name, '') LIKE ?${idx} OR COALESCE(s.customer_contact, '') LIKE ?${idx} OR COALESCE(cu.name, '') LIKE ?${idx})`,
    );
  }

  if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
    params.push(dateFrom);
    where.push(`s.sale_date >= ?${params.length}`);
  }

  if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
    params.push(dateTo);
    where.push(`s.sale_date <= ?${params.length}`);
  }

  if (status && ['completed', 'refunded', 'cancelled'].includes(status)) {
    params.push(status);
    where.push(`s.status = ?${params.length}`);
  }

  if (
    paymentStatus &&
    ['paid', 'partial', 'pending', 'refunded', 'cancelled'].includes(paymentStatus)
  ) {
    params.push(paymentStatus);
    where.push(`s.payment_status = ?${params.length}`);
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const isFinancialAllowed = user.role === 'owner' || user.role === 'manager';

  const sql = `
    SELECT
      s.id,
      s.invoice_number,
      s.customer_id,
      COALESCE(cu.name, s.customer_name) AS customer_name,
      COALESCE(cu.phone, s.customer_contact) AS customer_contact,
      s.user_id,
      u.username AS cashier_username,
      u.display_name AS cashier_name,
      s.status,
      s.payment_method,
      s.payment_status,
      s.subtotal_paise,
      s.discount_paise,
      s.tax_rate_bps,
      s.tax_paise,
      s.total_paise,
      s.paid_paise,
      ${isFinancialAllowed ? 's.cogs_paise,' : 'NULL AS cogs_paise,'}
      s.sale_date,
      s.created_at,
      (SELECT COALESCE(SUM(si.quantity), 0) FROM sale_items si WHERE si.sale_id = s.id) AS item_count
    FROM sales s
    LEFT JOIN customers cu ON cu.id = s.customer_id
    INNER JOIN users u ON u.id = s.user_id
    ${whereClause}
    ORDER BY s.sale_date DESC, s.id DESC
    LIMIT 200
  `;

  const { results } = await c.env.DB.prepare(sql).bind(...params).all();
  return c.json({ sales: results });
});

saleRoutes.get('/:id', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid sale ID' }, 400);

  const user = c.get('user');
  const isFinancialAllowed = user.role === 'owner' || user.role === 'manager';

  const sale = await c.env.DB.prepare(
    `SELECT
       s.id,
       s.invoice_number,
       s.customer_id,
       COALESCE(cu.name, s.customer_name) AS customer_name,
       COALESCE(cu.phone, s.customer_contact) AS customer_contact,
       cu.email AS customer_email,
       cu.address AS customer_address,
       s.user_id,
       u.username AS cashier_username,
       u.display_name AS cashier_name,
       s.status,
       s.payment_method,
       s.payment_status,
       s.subtotal_paise,
       s.discount_paise,
       s.tax_rate_bps,
       s.tax_paise,
       s.total_paise,
       s.paid_paise,
       ${isFinancialAllowed ? 's.cogs_paise,' : 'NULL AS cogs_paise,'}
       s.notes,
       s.sale_date,
       s.refunded_at,
       s.refunded_by,
       s.refund_reason,
       s.created_at
     FROM sales s
     LEFT JOIN customers cu ON cu.id = s.customer_id
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.id = ?1`,
  )
    .bind(id)
    .first<Record<string, unknown>>();

  if (!sale) return c.json({ error: 'Sale not found' }, 404);
  if (user.role === 'staff' && sale.user_id !== user.id) {
    return c.json({ error: 'Staff can only view their own sales' }, 403);
  }

  const [itemsRes, paymentsRes, settingsRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT
         id, sale_id, product_id, product_name, sku, quantity, unit_price_paise,
         ${isFinancialAllowed ? 'unit_cost_paise,' : 'NULL AS unit_cost_paise,'}
         line_total_paise
       FROM sale_items
       WHERE sale_id = ?1
       ORDER BY id ASC`,
    )
      .bind(id)
      .all(),
    c.env.DB.prepare(
      `SELECT p.*, u.display_name AS recorded_by_name
       FROM payments p
       INNER JOIN users u ON u.id = p.recorded_by
       WHERE p.entity_type = 'sale' AND p.entity_id = ?1
       ORDER BY p.created_at ASC`,
    )
      .bind(id)
      .all(),
    c.env.DB.prepare('SELECT key, value FROM app_settings').all<{ key: string; value: string }>(),
  ]);

  const business: Record<string, string> = {};
  for (const row of settingsRes.results) {
    business[row.key] = row.value;
  }

  return c.json({
    sale,
    items: itemsRes.results,
    payments: paymentsRes.results,
    business,
  });
});

saleRoutes.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = createSaleSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid sale data' }, 400);
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const d = parsed.data;
  const nowIso = new Date().toISOString();
  const saleDate = d.sale_date ?? todayIsoDate();

  if (d.allow_negative_stock && user.role !== 'owner') {
    return c.json(
      { error: 'Only an administrator (Owner) can permit negative stock sales' },
      403,
    );
  }

  // Merge duplicate product lines safely
  const mergedItemsMap = new Map<number, { product_id: number; quantity: number; custom_price?: number }>();
  for (const item of d.items) {
    const existing = mergedItemsMap.get(item.product_id);
    if (existing) {
      existing.quantity += item.quantity;
    } else {
      mergedItemsMap.set(item.product_id, {
        product_id: item.product_id,
        quantity: item.quantity,
        custom_price: item.unit_price_paise,
      });
    }
  }
  const mergedItems = Array.from(mergedItemsMap.values());

  // Fetch authoritative product records
  const productIds = mergedItems.map((i) => i.product_id);
  const placeholders = productIds.map((_, idx) => `?${idx + 1}`).join(', ');
  const { results: productRows } = await c.env.DB.prepare(
    `SELECT id, sku, name, purchase_cost_paise, selling_price_paise, stock_quantity, is_archived
     FROM products
     WHERE id IN (${placeholders})`,
  )
    .bind(...productIds)
    .all<{
      id: number;
      sku: string;
      name: string;
      purchase_cost_paise: number;
      selling_price_paise: number;
      stock_quantity: number;
      is_archived: number;
    }>();

  const productMap = new Map(productRows.map((p) => [p.id, p]));
  for (const item of mergedItems) {
    const p = productMap.get(item.product_id);
    if (!p) {
      return c.json({ error: `Product ID ${item.product_id} does not exist` }, 400);
    }
    if (p.is_archived === 1) {
      return c.json({ error: `Product "${p.name}" is archived and cannot be sold` }, 400);
    }
    if (!d.allow_negative_stock && p.stock_quantity < item.quantity) {
      return c.json(
        {
          error: `Insufficient stock for "${p.name}" (available: ${p.stock_quantity}, requested: ${item.quantity})`,
          code: 'INSUFFICIENT_STOCK',
        },
        409,
      );
    }
  }

  let subtotalPaise = 0;
  let cogsPaise = 0;
  const resolvedLines = mergedItems.map((item) => {
    const p = productMap.get(item.product_id)!;
    // Staff always uses authoritative selling_price_paise; owner/manager may override
    const unitPrice =
      user.role !== 'staff' && item.custom_price !== undefined
        ? item.custom_price
        : p.selling_price_paise;
    const lineTotal = unitPrice * item.quantity;
    subtotalPaise += lineTotal;
    cogsPaise += p.purchase_cost_paise * item.quantity;
    return {
      product: p,
      quantity: item.quantity,
      unitPrice,
      lineTotal,
    };
  });

  if (d.discount_paise > subtotalPaise) {
    return c.json({ error: 'Discount cannot exceed subtotal' }, 400);
  }

  const taxablePaise = subtotalPaise - d.discount_paise;
  const taxPaise = Math.round((taxablePaise * d.tax_rate_bps) / 10_000);
  const totalPaise = taxablePaise + taxPaise;

  let paidPaise = 0;
  if (d.payment_status === 'paid') {
    paidPaise = totalPaise;
  } else if (d.payment_status === 'partial') {
    paidPaise = d.paid_paise ?? 0;
    if (paidPaise <= 0 || paidPaise >= totalPaise) {
      return c.json(
        { error: 'For partial payment, paid amount must be greater than 0 and less than total' },
        400,
      );
    }
  } else {
    paidPaise = 0;
  }

  const allowNegativeFlag = d.allow_negative_stock && user.role === 'owner' ? 1 : 0;
  const invoiceNumber = await generateInvoiceNumber(c.env.DB, saleDate);

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO sales (
         invoice_number, customer_id, customer_name, customer_contact, user_id,
         status, payment_method, payment_status, subtotal_paise, discount_paise,
         tax_rate_bps, tax_paise, total_paise, paid_paise, cogs_paise, notes, sale_date,
         created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, 'completed', ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?17)`,
    ).bind(
      invoiceNumber,
      d.customer_id ?? null,
      d.customer_name || null,
      d.customer_contact || null,
      user.id,
      d.payment_method,
      d.payment_status,
      subtotalPaise,
      d.discount_paise,
      d.tax_rate_bps,
      taxPaise,
      totalPaise,
      paidPaise,
      cogsPaise,
      d.notes || null,
      saleDate,
      nowIso,
    ),
  ];

  for (const line of resolvedLines) {
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO sale_items (
           sale_id, product_id, product_name, sku, quantity, unit_price_paise, unit_cost_paise, line_total_paise, created_at
         )
         SELECT s.id, p.id, p.name, p.sku, ?2, ?3, p.purchase_cost_paise, ?4, ?5
         FROM sales s, products p
         WHERE s.invoice_number = ?1 AND p.id = ?6 AND p.is_archived = 0`,
      ).bind(invoiceNumber, line.quantity, line.unitPrice, line.lineTotal, nowIso, line.product.id),
    );

    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO stock_movements (
           product_id, movement_type, quantity_delta, quantity_before, quantity_after,
           reference_type, reference_id, reason, user_id, created_at
         )
         SELECT p.id, 'sale_out', -?2, p.stock_quantity, p.stock_quantity - ?2, 'sale', s.id, ?3, ?4, ?5
         FROM sales s, products p
         WHERE s.invoice_number = ?1 AND p.id = ?6`,
      ).bind(
        invoiceNumber,
        line.quantity,
        `Sale ${invoiceNumber}`,
        user.id,
        nowIso,
        line.product.id,
      ),
    );

    stmts.push(
      c.env.DB.prepare(
        `UPDATE products
         SET allow_negative_override = ?1, stock_quantity = stock_quantity - ?2, updated_at = ?3
         WHERE id = ?4 AND is_archived = 0`,
      ).bind(allowNegativeFlag, line.quantity, nowIso, line.product.id),
    );

    if (allowNegativeFlag === 1) {
      stmts.push(
        c.env.DB.prepare('UPDATE products SET allow_negative_override = 0 WHERE id = ?1').bind(
          line.product.id,
        ),
      );
    }
  }

  // Ensure sales.cogs_paise matches exact snapshot costs inserted in sale_items
  stmts.push(
    c.env.DB.prepare(
      `UPDATE sales
       SET cogs_paise = (SELECT COALESCE(SUM(quantity * unit_cost_paise), 0) FROM sale_items WHERE sale_id = sales.id)
       WHERE invoice_number = ?1`,
    ).bind(invoiceNumber),
  );

  if (paidPaise > 0) {
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO payments (
           entity_type, entity_id, amount_paise, payment_method, payment_date, reference_note, recorded_by, created_at
         )
         SELECT 'sale', id, ?2, ?3, ?4, ?5, ?6, ?7 FROM sales WHERE invoice_number = ?1`,
      ).bind(
        invoiceNumber,
        paidPaise,
        d.payment_method,
        saleDate,
        `Initial payment for ${invoiceNumber}`,
        user.id,
        nowIso,
      ),
    );
  }

  stmts.push(
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'SALE_CREATED',
      entityType: 'sale',
      entityId: invoiceNumber,
      details: {
        invoice_number: invoiceNumber,
        total_paise: totalPaise,
        payment_method: d.payment_method,
        payment_status: d.payment_status,
        item_count: resolvedLines.length,
        allow_negative_stock: allowNegativeFlag === 1,
      },
      ipAddress: ip,
    }),
  );

  try {
    await c.env.DB.batch(stmts);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('INSUFFICIENT_STOCK')) {
      return c.json(
        {
          error: 'Concurrent stock conflict: one or more items no longer have sufficient stock.',
          code: 'INSUFFICIENT_STOCK',
        },
        409,
      );
    }
    if (msg.includes('PRODUCT_ARCHIVED')) {
      return c.json({ error: 'Cannot sell an archived product' }, 409);
    }
    throw err;
  }

  const created = await c.env.DB.prepare('SELECT id, invoice_number FROM sales WHERE invoice_number = ?1')
    .bind(invoiceNumber)
    .first<{ id: number; invoice_number: string }>();

  return c.json({ sale: created }, 201);
});

saleRoutes.post('/:id/payments', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid sale ID' }, 400);

  const body = await c.req.json().catch(() => null);
  const parsed = recordPaymentSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid payment' }, 400);
  }

  const user = c.get('user');
  const ip = c.get('clientIp');

  const sale = await c.env.DB.prepare(
    'SELECT id, invoice_number, user_id, status, total_paise, paid_paise FROM sales WHERE id = ?1',
  )
    .bind(id)
    .first<{
      id: number;
      invoice_number: string;
      user_id: number;
      status: string;
      total_paise: number;
      paid_paise: number;
    }>();

  if (!sale) return c.json({ error: 'Sale not found' }, 404);
  if (user.role === 'staff' && sale.user_id !== user.id) {
    return c.json({ error: 'You can only record payments on your own sales' }, 403);
  }
  if (sale.status !== 'completed') {
    return c.json({ error: 'Cannot record payment on a refunded or cancelled sale' }, 400);
  }

  const remaining = sale.total_paise - sale.paid_paise;
  if (remaining <= 0) {
    return c.json({ error: 'Sale is already fully paid' }, 400);
  }
  if (parsed.data.amount_paise > remaining) {
    return c.json({ error: 'Payment amount exceeds remaining balance' }, 400);
  }

  const newPaid = sale.paid_paise + parsed.data.amount_paise;
  const newPaymentStatus = newPaid >= sale.total_paise ? 'paid' : 'partial';
  const nowIso = new Date().toISOString();
  const paymentDate = parsed.data.payment_date ?? todayIsoDate();

  await c.env.DB.batch([
    c.env.DB.prepare(
      'UPDATE sales SET paid_paise = ?1, payment_status = ?2, updated_at = ?3 WHERE id = ?4',
    ).bind(newPaid, newPaymentStatus, nowIso, id),
    c.env.DB.prepare(
      `INSERT INTO payments (entity_type, entity_id, amount_paise, payment_method, payment_date, reference_note, recorded_by, created_at)
       VALUES ('sale', ?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
    ).bind(
      id,
      parsed.data.amount_paise,
      parsed.data.payment_method,
      paymentDate,
      parsed.data.reference_note ?? `Payment for ${sale.invoice_number}`,
      user.id,
      nowIso,
    ),
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'SALE_PAYMENT_RECORDED',
      entityType: 'sale',
      entityId: sale.invoice_number,
      details: { amount_paise: parsed.data.amount_paise, new_paid_paise: newPaid },
      ipAddress: ip,
    }),
  ]);

  return c.json({ ok: true, paid_paise: newPaid, payment_status: newPaymentStatus });
});

saleRoutes.post('/:id/refund', requireRole('owner', 'manager'), async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid sale ID' }, 400);

  const body = await c.req.json().catch(() => null);
  const parsed = refundSaleSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid refund request' }, 400);
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();

  const sale = await c.env.DB.prepare(
    'SELECT id, invoice_number, status, paid_paise, payment_method FROM sales WHERE id = ?1',
  )
    .bind(id)
    .first<{
      id: number;
      invoice_number: string;
      status: string;
      paid_paise: number;
      payment_method: string;
    }>();

  if (!sale) return c.json({ error: 'Sale not found' }, 404);
  if (sale.status !== 'completed') {
    return c.json({ error: `Sale is already ${sale.status}` }, 409);
  }

  const { results: items } = await c.env.DB.prepare(
    'SELECT product_id, quantity FROM sale_items WHERE sale_id = ?1',
  )
    .bind(id)
    .all<{ product_id: number; quantity: number }>();

  const targetStatus = parsed.data.action === 'cancel' ? 'cancelled' : 'refunded';
  const movementType = parsed.data.action === 'cancel' ? 'cancel_in' : 'refund_in';
  const auditAction = parsed.data.action === 'cancel' ? 'SALE_CANCELLED' : 'SALE_REFUNDED';
  const reasonText = parsed.data.reason?.trim() || null;

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE sales
       SET status = ?1, payment_status = ?1, refunded_at = ?2, refunded_by = ?3, refund_reason = ?4, updated_at = ?2
       WHERE id = ?5 AND status = 'completed'`,
    ).bind(targetStatus, nowIso, user.id, reasonText, id),
  ];

  for (const item of items) {
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO stock_movements (
           product_id, movement_type, quantity_delta, quantity_before, quantity_after,
           reference_type, reference_id, reason, user_id, created_at
         )
         SELECT id, ?1, ?2, stock_quantity, stock_quantity + ?2, 'sale', ?3, ?4, ?5, ?6
         FROM products WHERE id = ?7`,
      ).bind(
        movementType,
        item.quantity,
        id,
        reasonText
          ? `${targetStatus.toUpperCase()} ${sale.invoice_number}: ${reasonText}`
          : `${targetStatus.toUpperCase()} ${sale.invoice_number}`,
        user.id,
        nowIso,
        item.product_id,
      ),
    );

    stmts.push(
      c.env.DB.prepare(
        'UPDATE products SET stock_quantity = stock_quantity + ?1, updated_at = ?2 WHERE id = ?3',
      ).bind(item.quantity, nowIso, item.product_id),
    );
  }

  if (sale.paid_paise > 0) {
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO payments (entity_type, entity_id, amount_paise, payment_method, payment_date, reference_note, recorded_by, created_at)
         VALUES ('sale', ?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
      ).bind(
        id,
        -sale.paid_paise,
        sale.payment_method,
        todayIsoDate(),
        reasonText
          ? `Reversal for ${sale.invoice_number}: ${reasonText}`
          : `Reversal for ${sale.invoice_number}`,
        user.id,
        nowIso,
      ),
    );
  }

  stmts.push(
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: auditAction,
      entityType: 'sale',
      entityId: sale.invoice_number,
      details: { reason: reasonText, restored_items: items.length },
      ipAddress: ip,
    }),
  );

  await c.env.DB.batch(stmts);
  return c.json({ ok: true, status: targetStatus });
});
