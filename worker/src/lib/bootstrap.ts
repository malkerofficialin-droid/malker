import type { Env } from '../types.ts';
import { hashPassword } from './crypto.ts';
import { buildAuditStatement } from './audit.ts';

export interface BootstrapResult {
  initialized: boolean;
  message: string;
}

export function hasBootstrapSecrets(env: Env): boolean {
  return Boolean(
    env.BOOTSTRAP_OWNER_USERNAME &&
      env.BOOTSTRAP_OWNER_PASSWORD &&
      env.BOOTSTRAP_MANAGER_USERNAME &&
      env.BOOTSTRAP_MANAGER_PASSWORD &&
      env.BOOTSTRAP_STAFF_USERNAME &&
      env.BOOTSTRAP_STAFF_PASSWORD,
  );
}

export async function ensureThreeUsersInitialized(
  env: Env,
  forceReset = false,
): Promise<BootstrapResult> {
  const existing = await env.DB.prepare('SELECT COUNT(*) as count FROM users').first<{
    count: number;
  }>();

  if (!forceReset && existing && existing.count === 3) {
    return { initialized: false, message: 'Three user accounts already exist.' };
  }

  if (!hasBootstrapSecrets(env)) {
    throw new Error(
      'Initial user secrets are not configured. Set BOOTSTRAP_OWNER_*, BOOTSTRAP_MANAGER_*, and BOOTSTRAP_STAFF_* secrets.',
    );
  }

  const ownerUser = env.BOOTSTRAP_OWNER_USERNAME!.trim();
  const managerUser = env.BOOTSTRAP_MANAGER_USERNAME!.trim();
  const staffUser = env.BOOTSTRAP_STAFF_USERNAME!.trim();

  const uniqueNames = new Set([
    ownerUser.toLowerCase(),
    managerUser.toLowerCase(),
    staffUser.toLowerCase(),
  ]);
  if (uniqueNames.size !== 3) {
    throw new Error('The three predefined accounts must have unique usernames.');
  }

  const [ownerHash, managerHash, staffHash] = await Promise.all([
    hashPassword(env.BOOTSTRAP_OWNER_PASSWORD!),
    hashPassword(env.BOOTSTRAP_MANAGER_PASSWORD!),
    hashPassword(env.BOOTSTRAP_STAFF_PASSWORD!),
  ]);

  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO users (id, username, display_name, role, password_hash, is_active, failed_login_attempts, locked_until, password_updated_at, created_at, updated_at)
       VALUES (1, ?1, ?2, 'owner', ?3, 1, 0, NULL, ?4, ?4, ?4)
       ON CONFLICT(id) DO UPDATE SET
         username = excluded.username,
         display_name = excluded.display_name,
         password_hash = excluded.password_hash,
         is_active = 1,
         failed_login_attempts = 0,
         locked_until = NULL,
         password_updated_at = excluded.password_updated_at,
         updated_at = excluded.updated_at`,
    ).bind(ownerUser, env.BOOTSTRAP_OWNER_NAME?.trim() || 'Business Owner', ownerHash, now),
    env.DB.prepare(
      `INSERT INTO users (id, username, display_name, role, password_hash, is_active, failed_login_attempts, locked_until, password_updated_at, created_at, updated_at)
       VALUES (2, ?1, ?2, 'manager', ?3, 1, 0, NULL, ?4, ?4, ?4)
       ON CONFLICT(id) DO UPDATE SET
         username = excluded.username,
         display_name = excluded.display_name,
         password_hash = excluded.password_hash,
         is_active = 1,
         failed_login_attempts = 0,
         locked_until = NULL,
         password_updated_at = excluded.password_updated_at,
         updated_at = excluded.updated_at`,
    ).bind(managerUser, env.BOOTSTRAP_MANAGER_NAME?.trim() || 'Operations Manager', managerHash, now),
    env.DB.prepare(
      `INSERT INTO users (id, username, display_name, role, password_hash, is_active, failed_login_attempts, locked_until, password_updated_at, created_at, updated_at)
       VALUES (3, ?1, ?2, 'staff', ?3, 1, 0, NULL, ?4, ?4, ?4)
       ON CONFLICT(id) DO UPDATE SET
         username = excluded.username,
         display_name = excluded.display_name,
         password_hash = excluded.password_hash,
         is_active = 1,
         failed_login_attempts = 0,
         locked_until = NULL,
         password_updated_at = excluded.password_updated_at,
         updated_at = excluded.updated_at`,
    ).bind(staffUser, env.BOOTSTRAP_STAFF_NAME?.trim() || 'Sales Staff', staffHash, now),
    buildAuditStatement(env.DB, {
      userId: null,
      username: 'system',
      action: forceReset ? 'USERS_BOOTSTRAP_RESET' : 'USERS_BOOTSTRAP_INIT',
      entityType: 'users',
      entityId: '1,2,3',
      details: { usernames: [ownerUser, managerUser, staffUser] },
    }),
  ];

  await env.DB.batch(statements);
  return { initialized: true, message: 'Three user accounts initialized securely.' };
}
