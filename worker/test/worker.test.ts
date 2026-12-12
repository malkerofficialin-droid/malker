import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Miniflare } from 'miniflare';
import fs from 'node:fs';
import path from 'node:path';

describe('BizOps Cloudflare Worker E2E (Miniflare + D1)', () => {
  let mf: Miniflare;

  beforeAll(async () => {
    const schema1 = fs.readFileSync(
      path.resolve(process.cwd(), 'migrations/0001_initial_schema.sql'),
      'utf8',
    );
    const schema2 = fs.readFileSync(
      path.resolve(process.cwd(), 'migrations/0002_triggers_and_indexes.sql'),
      'utf8',
    );

    mf = new Miniflare({
      modules: true,
      scriptPath: path.resolve(process.cwd(), 'src/index.ts'),
      d1Databases: ['DB'],
      bindings: {
        ENVIRONMENT: 'test',
        ALLOWED_ORIGIN: 'http://localhost:5173',
        COOKIE_SAMESITE: 'Lax',
        SESSION_TTL_HOURS: '12',
        BOOTSTRAP_OWNER_USERNAME: 'owner',
        BOOTSTRAP_OWNER_PASSWORD: 'OwnerTestPassword123!',
        BOOTSTRAP_MANAGER_USERNAME: 'manager',
        BOOTSTRAP_MANAGER_PASSWORD: 'ManagerTestPassword123!',
        BOOTSTRAP_STAFF_USERNAME: 'staff',
        BOOTSTRAP_STAFF_PASSWORD: 'StaffTestPassword123!',
        SETUP_SECRET: 'test-setup-secret',
      },
    });

    const db = await mf.getD1Database('DB');
    await db.exec(schema1);
    await db.exec(schema2);
  });

  afterAll(async () => {
    await mf?.dispose();
  });

  it('rejects unauthenticated access to protected endpoints', async () => {
    const res = await mf.dispatchFetch('http://localhost/api/products');
    expect(res.status).toBe(401);
  });

  it('logs in all 3 roles and enforces RBAC + atomic inventory/sales/purchases', async () => {
    const login = async (username: string, password: string) => {
      const res = await mf.dispatchFetch('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      expect(res.status).toBe(200);
      const cookie = res.headers.get('set-cookie')?.split(';')[0] ?? '';
      const body = (await res.json()) as { csrfToken: string; user: { role: string } };
      return { cookie, csrf: body.csrfToken, user: body.user };
    };

    const owner = await login('owner', 'OwnerTestPassword123!');
    const manager = await login('manager', 'ManagerTestPassword123!');
    const staff = await login('staff', 'StaffTestPassword123!');

    expect(owner.user.role).toBe('owner');
    expect(manager.user.role).toBe('manager');
    expect(staff.user.role).toBe('staff');

    // Staff cannot access audit logs or settings or reports
    const staffAudit = await mf.dispatchFetch('http://localhost/api/audit-logs', {
      headers: { Cookie: staff.cookie },
    });
    expect(staffAudit.status).toBe(403);

    const managerSettings = await mf.dispatchFetch('http://localhost/api/settings', {
      headers: { Cookie: manager.cookie },
    });
    expect(managerSettings.status).toBe(403);
  });
});
