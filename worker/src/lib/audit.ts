export interface AuditParams {
  userId: number | null;
  username: string | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  details?: Record<string, unknown> | null;
  ipAddress?: string | null;
}

export function buildAuditStatement(db: D1Database, params: AuditParams): D1PreparedStatement {
  const detailsJson = params.details ? JSON.stringify(params.details) : null;
  const entityIdStr =
    params.entityId !== undefined && params.entityId !== null ? String(params.entityId) : null;

  return db
    .prepare(
      `INSERT INTO audit_logs (user_id, username, action, entity_type, entity_id, details, ip_address)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
    )
    .bind(
      params.userId,
      params.username,
      params.action,
      params.entityType,
      entityIdStr,
      detailsJson,
      params.ipAddress ?? null,
    );
}

export async function recordAuditLog(db: D1Database, params: AuditParams): Promise<void> {
  await buildAuditStatement(db, params).run();
}
