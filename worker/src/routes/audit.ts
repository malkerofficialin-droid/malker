import { Hono } from 'hono';
import type { AppContextEnv } from '../types';
import { requireAuth, requireRole } from '../middleware/auth';
import { sanitizeCsvLikeSearch } from '../lib/validation';

export const auditRoutes = new Hono<AppContextEnv>();

// Read-only audit trail restricted exclusively to Owner / Admin
auditRoutes.use('*', requireAuth, requireRole('owner'));

auditRoutes.get('/', async (c) => {
  const action = sanitizeCsvLikeSearch(c.req.query('action'));
  const entityType = sanitizeCsvLikeSearch(c.req.query('entity_type'));
  const username = sanitizeCsvLikeSearch(c.req.query('username'));
  const dateFrom = c.req.query('date_from');
  const dateTo = c.req.query('date_to');
  const limit = Math.min(500, Math.max(1, Number(c.req.query('limit') ?? '150') || 150));

  const where: string[] = [];
  const params: unknown[] = [];

  if (action && action !== 'all') {
    params.push(`%${action}%`);
    where.push(`action LIKE ?${params.length}`);
  }
  if (entityType && entityType !== 'all') {
    params.push(entityType);
    where.push(`entity_type = ?${params.length}`);
  }
  if (username) {
    params.push(`%${username}%`);
    where.push(`COALESCE(username, '') LIKE ?${params.length}`);
  }
  if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
    params.push(dateFrom);
    where.push(`substr(created_at, 1, 10) >= ?${params.length}`);
  }
  if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
    params.push(dateTo);
    where.push(`substr(created_at, 1, 10) <= ?${params.length}`);
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  params.push(limit);

  const { results } = await c.env.DB.prepare(
    `SELECT id, user_id, username, action, entity_type, entity_id, details, ip_address, created_at
     FROM audit_logs
     ${whereClause}
     ORDER BY created_at DESC, id DESC
     LIMIT ?${params.length}`,
  )
    .bind(...params)
    .all();

  return c.json({ logs: results });
});
