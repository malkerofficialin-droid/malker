import { Hono } from 'hono';
import {
  categorySchema,
  productSchema,
  productUpdateSchema,
  stockAdjustmentSchema,
} from '@bizops/shared';
import type { AppContextEnv } from '../types';
import { requireAuth, requireRole } from '../middleware/auth';
import { buildAuditStatement } from '../lib/audit';
import {
  parsePositiveIntId,
  sanitizeCsvLikeSearch,
  validateProductImage,
} from '../lib/validation';

export const productRoutes = new Hono<AppContextEnv>();

productRoutes.use('*', requireAuth);

productRoutes.get('/categories', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT c.*, COUNT(p.id) AS product_count
     FROM categories c
     LEFT JOIN products p ON p.category_id = c.id AND p.is_archived = 0
     GROUP BY c.id
     ORDER BY c.name ASC`,
  ).all();
  return c.json({ categories: results });
});

productRoutes.post('/categories', requireRole('owner', 'manager'), async (c) => {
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
      `INSERT INTO categories (name, description, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?3)`,
    )
      .bind(parsed.data.name, parsed.data.description ?? null, nowIso)
      .run();

    const id = res.meta.last_row_id;
    await buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'CATEGORY_CREATED',
      entityType: 'category',
      entityId: id,
      details: { name: parsed.data.name },
      ipAddress: ip,
    }).run();

    const category = await c.env.DB.prepare('SELECT * FROM categories WHERE id = ?1')
      .bind(id)
      .first();
    return c.json({ category }, 201);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      return c.json({ error: 'A category with that name already exists' }, 409);
    }
    throw err;
  }
});

productRoutes.put('/categories/:id', requireRole('owner', 'manager'), async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid category ID' }, 400);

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
      'UPDATE categories SET name = ?1, description = ?2, updated_at = ?3 WHERE id = ?4',
    )
      .bind(parsed.data.name, parsed.data.description ?? null, nowIso, id)
      .run();

    if (res.meta.changes === 0) return c.json({ error: 'Category not found' }, 404);

    await buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'CATEGORY_UPDATED',
      entityType: 'category',
      entityId: id,
      details: { name: parsed.data.name },
      ipAddress: ip,
    }).run();

    const category = await c.env.DB.prepare('SELECT * FROM categories WHERE id = ?1')
      .bind(id)
      .first();
    return c.json({ category });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      return c.json({ error: 'A category with that name already exists' }, 409);
    }
    throw err;
  }
});

productRoutes.delete('/categories/:id', requireRole('owner', 'manager'), async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid category ID' }, 400);

  const existing = await c.env.DB.prepare('SELECT id, name FROM categories WHERE id = ?1')
    .bind(id)
    .first<{ id: number; name: string }>();
  if (!existing) return c.json({ error: 'Category not found' }, 404);

  const user = c.get('user');
  const ip = c.get('clientIp');

  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE products SET category_id = NULL WHERE category_id = ?1').bind(id),
    c.env.DB.prepare('DELETE FROM categories WHERE id = ?1').bind(id),
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'CATEGORY_DELETED',
      entityType: 'category',
      entityId: id,
      details: { name: existing.name },
      ipAddress: ip,
    }),
  ]);

  return c.json({ ok: true });
});

productRoutes.get('/movements', requireRole('owner', 'manager'), async (c) => {
  const productIdParam = c.req.query('product_id');
  const limitParam = Math.min(200, Math.max(1, Number(c.req.query('limit') ?? '100') || 100));

  let query = `
    SELECT
      m.*,
      p.sku,
      p.name AS product_name,
      u.username,
      u.display_name AS user_display_name
    FROM stock_movements m
    INNER JOIN products p ON p.id = m.product_id
    INNER JOIN users u ON u.id = m.user_id
  `;
  const bindings: unknown[] = [];

  if (productIdParam) {
    const pid = parsePositiveIntId(productIdParam);
    if (!pid) return c.json({ error: 'Invalid product_id filter' }, 400);
    query += ' WHERE m.product_id = ?1';
    bindings.push(pid);
  }

  query += ` ORDER BY m.created_at DESC, m.id DESC LIMIT ?${bindings.length + 1}`;
  bindings.push(limitParam);

  const stmt = c.env.DB.prepare(query).bind(...bindings);
  const { results } = await stmt.all();
  return c.json({ movements: results });
});

productRoutes.get('/', async (c) => {
  const user = c.get('user');
  const search = sanitizeCsvLikeSearch(c.req.query('search'));
  const categoryId = c.req.query('category_id');
  const supplierId = c.req.query('supplier_id');
  const stockStatus = c.req.query('stock_status') ?? 'active';

  const where: string[] = [];
  const params: unknown[] = [];

  if (stockStatus === 'archived') {
    where.push('p.is_archived = 1');
  } else {
    where.push('p.is_archived = 0');
    if (stockStatus === 'low_stock') {
      where.push('p.stock_quantity > 0 AND p.stock_quantity <= p.min_stock_threshold');
    } else if (stockStatus === 'out_of_stock') {
      where.push('p.stock_quantity <= 0');
    } else if (stockStatus === 'in_stock') {
      where.push('p.stock_quantity > p.min_stock_threshold');
    } else if (stockStatus === 'available') {
      where.push('p.stock_quantity > 0');
    }
  }

  if (search) {
    const idx = params.length + 1;
    where.push(`(p.sku LIKE ?${idx} OR p.name LIKE ?${idx} OR COALESCE(p.description, '') LIKE ?${idx})`);
    params.push(`%${search}%`);
  }

  if (categoryId && categoryId !== 'all') {
    const cid = parsePositiveIntId(categoryId);
    if (!cid) return c.json({ error: 'Invalid category filter' }, 400);
    params.push(cid);
    where.push(`p.category_id = ?${params.length}`);
  }

  if (supplierId && supplierId !== 'all') {
    const sid = parsePositiveIntId(supplierId);
    if (!sid) return c.json({ error: 'Invalid supplier filter' }, 400);
    params.push(sid);
    where.push(`p.supplier_id = ?${params.length}`);
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const isFinancialAllowed = user.role === 'owner' || user.role === 'manager';

  const sql = `
    SELECT
      p.id,
      p.sku,
      p.name,
      p.category_id,
      c.name AS category_name,
      p.supplier_id,
      s.name AS supplier_name,
      p.description,
      ${isFinancialAllowed ? 'p.purchase_cost_paise' : 'NULL AS purchase_cost_paise'},
      p.selling_price_paise,
      p.stock_quantity,
      p.min_stock_threshold,
      p.image_data,
      p.is_archived,
      p.created_at,
      p.updated_at
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN suppliers s ON s.id = p.supplier_id
    ${whereClause}
    ORDER BY p.is_archived ASC, p.name ASC
  `;

  const { results } = await c.env.DB.prepare(sql).bind(...params).all();

  const summaryRow = await c.env.DB.prepare(
    `SELECT
       COUNT(*) AS total_products,
       COALESCE(SUM(CASE WHEN stock_quantity <= min_stock_threshold AND stock_quantity > 0 THEN 1 ELSE 0 END), 0) AS low_stock_count,
       COALESCE(SUM(CASE WHEN stock_quantity <= 0 THEN 1 ELSE 0 END), 0) AS out_of_stock_count,
       ${
         isFinancialAllowed
           ? 'COALESCE(SUM(CASE WHEN stock_quantity > 0 THEN stock_quantity * purchase_cost_paise ELSE 0 END), 0) AS inventory_cost_value_paise,'
           : 'NULL AS inventory_cost_value_paise,'
       }
       COALESCE(SUM(CASE WHEN stock_quantity > 0 THEN stock_quantity * selling_price_paise ELSE 0 END), 0) AS inventory_retail_value_paise
     FROM products
     WHERE is_archived = 0`,
  ).first();

  return c.json({ products: results, summary: summaryRow });
});

productRoutes.get('/:id', async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid product ID' }, 400);

  const user = c.get('user');
  const isFinancialAllowed = user.role === 'owner' || user.role === 'manager';

  const product = await c.env.DB.prepare(
    `SELECT
       p.id,
       p.sku,
       p.name,
       p.category_id,
       c.name AS category_name,
       p.supplier_id,
       s.name AS supplier_name,
       p.description,
       ${isFinancialAllowed ? 'p.purchase_cost_paise' : 'NULL AS purchase_cost_paise'},
       p.selling_price_paise,
       p.stock_quantity,
       p.min_stock_threshold,
       p.image_data,
       p.is_archived,
       p.created_at,
       p.updated_at
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     LEFT JOIN suppliers s ON s.id = p.supplier_id
     WHERE p.id = ?1`,
  )
    .bind(id)
    .first();

  if (!product) return c.json({ error: 'Product not found' }, 404);

  let movements: unknown[] = [];
  if (isFinancialAllowed) {
    const movRes = await c.env.DB.prepare(
      `SELECT m.*, u.username, u.display_name AS user_display_name
       FROM stock_movements m
       INNER JOIN users u ON u.id = m.user_id
       WHERE m.product_id = ?1
       ORDER BY m.created_at DESC, m.id DESC
       LIMIT 50`,
    )
      .bind(id)
      .all();
    movements = movRes.results;
  }

  return c.json({ product, movements });
});

productRoutes.post('/', requireRole('owner', 'manager'), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = productSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid product input' }, 400);
  }

  let validatedImage: string | null = null;
  try {
    validatedImage = validateProductImage(parsed.data.image_data);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Invalid image' }, 400);
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const data = parsed.data;

  try {
    const insertRes = await c.env.DB.prepare(
      `INSERT INTO products (
         sku, name, category_id, supplier_id, description,
         purchase_cost_paise, selling_price_paise, stock_quantity, min_stock_threshold,
         image_data, is_archived, created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, ?11, ?11)`,
    )
      .bind(
        data.sku,
        data.name,
        data.category_id ?? null,
        data.supplier_id ?? null,
        data.description ?? null,
        data.purchase_cost_paise,
        data.selling_price_paise,
        data.stock_quantity,
        data.min_stock_threshold,
        validatedImage,
        nowIso,
      )
      .run();

    const productId = insertRes.meta.last_row_id;
    const postStatements: D1PreparedStatement[] = [];

    if (data.stock_quantity > 0) {
      postStatements.push(
        c.env.DB.prepare(
          `INSERT INTO stock_movements (
             product_id, movement_type, quantity_delta, quantity_before, quantity_after,
             reference_type, reference_id, reason, user_id, created_at
           ) VALUES (?1, 'initial', ?2, 0, ?2, 'product', ?1, 'Initial opening stock', ?3, ?4)`,
        ).bind(productId, data.stock_quantity, user.id, nowIso),
      );
    }

    postStatements.push(
      buildAuditStatement(c.env.DB, {
        userId: user.id,
        username: user.username,
        action: 'PRODUCT_CREATED',
        entityType: 'product',
        entityId: productId,
        details: {
          sku: data.sku,
          name: data.name,
          purchase_cost_paise: data.purchase_cost_paise,
          selling_price_paise: data.selling_price_paise,
          stock_quantity: data.stock_quantity,
        },
        ipAddress: ip,
      }),
    );

    await c.env.DB.batch(postStatements);

    const product = await c.env.DB.prepare('SELECT * FROM products WHERE id = ?1')
      .bind(productId)
      .first();
    return c.json({ product }, 201);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      return c.json({ error: 'A product with this SKU already exists' }, 409);
    }
    if (msg.includes('FOREIGN KEY')) {
      return c.json({ error: 'Selected category or supplier does not exist' }, 400);
    }
    throw err;
  }
});

productRoutes.put('/:id', requireRole('owner', 'manager'), async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid product ID' }, 400);

  const existing = await c.env.DB.prepare('SELECT * FROM products WHERE id = ?1')
    .bind(id)
    .first<Record<string, unknown>>();
  if (!existing) return c.json({ error: 'Product not found' }, 404);

  const body = await c.req.json().catch(() => null);
  const parsed = productUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid product update' }, 400);
  }

  const data = parsed.data;
  let validatedImage: string | null | undefined = undefined;
  if (data.image_data !== undefined) {
    try {
      validatedImage = validateProductImage(data.image_data);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Invalid image' }, 400);
    }
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();

  try {
    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE products SET
           sku = ?1,
           name = ?2,
           category_id = ?3,
           supplier_id = ?4,
           description = ?5,
           purchase_cost_paise = ?6,
           selling_price_paise = ?7,
           min_stock_threshold = ?8,
           image_data = ?9,
           updated_at = ?10
         WHERE id = ?11`,
      ).bind(
        data.sku ?? existing.sku,
        data.name ?? existing.name,
        data.category_id !== undefined ? data.category_id : existing.category_id,
        data.supplier_id !== undefined ? data.supplier_id : existing.supplier_id,
        data.description !== undefined ? data.description : existing.description,
        data.purchase_cost_paise ?? existing.purchase_cost_paise,
        data.selling_price_paise ?? existing.selling_price_paise,
        data.min_stock_threshold ?? existing.min_stock_threshold,
        validatedImage !== undefined ? validatedImage : existing.image_data,
        nowIso,
        id,
      ),
      buildAuditStatement(c.env.DB, {
        userId: user.id,
        username: user.username,
        action: 'PRODUCT_UPDATED',
        entityType: 'product',
        entityId: id,
        details: {
          sku: data.sku ?? existing.sku,
          name: data.name ?? existing.name,
          changes: Object.keys(data),
        },
        ipAddress: ip,
      }),
    ]);

    const updated = await c.env.DB.prepare('SELECT * FROM products WHERE id = ?1').bind(id).first();
    return c.json({ product: updated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      return c.json({ error: 'A product with this SKU already exists' }, 409);
    }
    if (msg.includes('FOREIGN KEY')) {
      return c.json({ error: 'Selected category or supplier does not exist' }, 400);
    }
    throw err;
  }
});

productRoutes.post('/:id/adjust-stock', requireRole('owner', 'manager'), async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid product ID' }, 400);

  const body = await c.req.json().catch(() => null);
  const parsed = stockAdjustmentSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid stock adjustment' }, 400);
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const { direction, quantity, reason, allow_negative } = parsed.data;
  const delta = direction === 'in' ? quantity : -quantity;
  const movementType = direction === 'in' ? 'adjustment_in' : 'adjustment_out';

  if (allow_negative && user.role !== 'owner') {
    return c.json({ error: 'Only the business owner may permit negative stock' }, 403);
  }

  const product = await c.env.DB.prepare(
    'SELECT id, sku, name, stock_quantity, is_archived FROM products WHERE id = ?1',
  )
    .bind(id)
    .first<{ id: number; sku: string; name: string; stock_quantity: number; is_archived: number }>();

  if (!product) return c.json({ error: 'Product not found' }, 404);
  if (product.is_archived === 1) {
    return c.json({ error: 'Cannot adjust stock for an archived product' }, 400);
  }

  const overrideFlag = allow_negative && user.role === 'owner' ? 1 : 0;

  try {
    const stmts: D1PreparedStatement[] = [
      c.env.DB.prepare(
        `INSERT INTO stock_movements (
           product_id, movement_type, quantity_delta, quantity_before, quantity_after,
           reference_type, reference_id, reason, user_id, created_at
         )
         SELECT id, ?1, ?2, stock_quantity, stock_quantity + ?2, 'manual', id, ?3, ?4, ?5
         FROM products WHERE id = ?6`,
      ).bind(movementType, delta, reason, user.id, nowIso, id),
      c.env.DB.prepare(
        `UPDATE products
         SET allow_negative_override = ?1, stock_quantity = stock_quantity + ?2, updated_at = ?3
         WHERE id = ?4`,
      ).bind(overrideFlag, delta, nowIso, id),
    ];

    if (overrideFlag === 1) {
      stmts.push(
        c.env.DB.prepare('UPDATE products SET allow_negative_override = 0 WHERE id = ?1').bind(id),
      );
    }

    stmts.push(
      buildAuditStatement(c.env.DB, {
        userId: user.id,
        username: user.username,
        action: 'STOCK_ADJUSTED',
        entityType: 'product',
        entityId: id,
        details: {
          sku: product.sku,
          direction,
          quantity,
          delta,
          reason,
          override: overrideFlag === 1,
        },
        ipAddress: ip,
      }),
    );

    await c.env.DB.batch(stmts);
    const updated = await c.env.DB.prepare('SELECT * FROM products WHERE id = ?1').bind(id).first();
    return c.json({ product: updated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('INSUFFICIENT_STOCK')) {
      return c.json({ error: 'Insufficient stock: stock cannot fall below zero' }, 409);
    }
    throw err;
  }
});

productRoutes.post('/:id/archive', requireRole('owner', 'manager'), async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid product ID' }, 400);

  const body = (await c.req.json().catch(() => ({}))) as { archived?: boolean };
  const archived = body.archived !== false ? 1 : 0;

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();

  const res = await c.env.DB.prepare(
    'UPDATE products SET is_archived = ?1, updated_at = ?2 WHERE id = ?3',
  )
    .bind(archived, nowIso, id)
    .run();

  if (res.meta.changes === 0) return c.json({ error: 'Product not found' }, 404);

  await buildAuditStatement(c.env.DB, {
    userId: user.id,
    username: user.username,
    action: archived === 1 ? 'PRODUCT_ARCHIVED' : 'PRODUCT_RESTORED',
    entityType: 'product',
    entityId: id,
    ipAddress: ip,
  }).run();

  const updated = await c.env.DB.prepare('SELECT * FROM products WHERE id = ?1').bind(id).first();
  return c.json({ product: updated });
});

productRoutes.delete('/:id', requireRole('owner', 'manager'), async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id) return c.json({ error: 'Invalid product ID' }, 400);

  const product = await c.env.DB.prepare('SELECT id, sku, name FROM products WHERE id = ?1')
    .bind(id)
    .first<{ id: number; sku: string; name: string }>();
  if (!product) return c.json({ error: 'Product not found' }, 404);

  const refs = await c.env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM sale_items WHERE product_id = ?1) AS sale_refs,
       (SELECT COUNT(*) FROM purchase_items WHERE product_id = ?1) AS purchase_refs`,
  )
    .bind(id)
    .first<{ sale_refs: number; purchase_refs: number }>();

  if ((refs?.sale_refs ?? 0) > 0 || (refs?.purchase_refs ?? 0) > 0) {
    return c.json(
      {
        error:
          'This product has existing sales or purchase history and cannot be permanently deleted. Archive it instead.',
      },
      409,
    );
  }

  const user = c.get('user');
  const ip = c.get('clientIp');

  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM stock_movements WHERE product_id = ?1').bind(id),
    c.env.DB.prepare('DELETE FROM products WHERE id = ?1').bind(id),
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'PRODUCT_DELETED',
      entityType: 'product',
      entityId: id,
      details: { sku: product.sku, name: product.name },
      ipAddress: ip,
    }),
  ]);

  return c.json({ ok: true });
});
