import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword, verifyPassword, sha256Hex, generateRandomToken } from '../src/lib/crypto.ts';
import { validateProductImage, validateReceiptAttachment } from '../src/lib/validation.ts';
import { ensureThreeUsersInitialized } from '../src/lib/bootstrap.ts';
import {
  ensureCustomExpenseCategoriesReady,
  ensurePartnerRegisterReady,
} from '../src/lib/schema.ts';
import { buildSessionCookie, parseCookies } from '../src/lib/cookies.ts';

/**
 * Minimal D1-compatible shim backed by Node 24's built-in node:sqlite (real SQLite engine).
 * Implements atomic `batch()` via BEGIN IMMEDIATE / COMMIT / ROLLBACK.
 */
function createD1Shim(sqlite) {
  function wrapPrepared(sql) {
    let params = [];
    const stmt = {
      bind(...args) {
        params = args;
        return stmt;
      },
      _execute() {
        const compiled = sqlite.prepare(sql);
        const trimmed = sql.trim().toUpperCase();
        if (trimmed.startsWith('SELECT') || trimmed.startsWith('WITH')) {
          const rows = compiled.all(...params);
          return { results: rows, meta: { changes: 0, last_row_id: 0 } };
        }
        const info = compiled.run(...params);
        return {
          results: [],
          meta: {
            changes: Number(info.changes ?? 0),
            last_row_id: Number(info.lastInsertRowid ?? 0),
          },
        };
      },
      async all() {
        return stmt._execute();
      },
      async first(col) {
        const compiled = sqlite.prepare(sql);
        const row = compiled.get(...params) ?? null;
        if (!row) return null;
        return col ? row[col] : row;
      },
      async run() {
        return stmt._execute();
      },
    };
    return stmt;
  }

  return {
    prepare(sql) {
      return wrapPrepared(sql);
    },
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = [];
        for (const s of statements) {
          results.push(s._execute());
        }
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
    exec(sql) {
      sqlite.exec(sql);
    },
  };
}

function setupTestDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  const m1 = fs.readFileSync(
    path.resolve(process.cwd(), 'worker/migrations/0001_initial_schema.sql'),
    'utf8',
  );
  const m2 = fs.readFileSync(
    path.resolve(process.cwd(), 'worker/migrations/0002_triggers_and_indexes.sql'),
    'utf8',
  );
  sqlite.exec(m1);
  sqlite.exec(m2);
  return { sqlite, db: createD1Shim(sqlite) };
}

test('PBKDF2-SHA256 hashing & constant-time verification', async () => {
  const secret = 'Owner@Secure2026!';
  const hashed = await hashPassword(secret);
  assert.match(hashed, /^pbkdf2_sha256\$100000\$/);
  assert.equal(await verifyPassword(secret, hashed), true);
  assert.equal(await verifyPassword('WrongPassword', hashed), false);
});

test('File upload validation checks magic bytes and rejects invalid payloads', () => {
  const png1x1 =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  assert.equal(validateProductImage(png1x1), png1x1);
  assert.throws(() => validateProductImage('data:image/svg+xml;base64,PHN2Zz4='), /PNG, JPEG, and WebP/);
  assert.throws(() => validateProductImage('data:image/png;base64,bm90YXBuZw=='), /does not match/);
  const pdf = 'data:application/pdf;base64,JVBERi0xLjQK';
  const parsedPdf = validateReceiptAttachment(pdf, 'bill.pdf');
  assert.equal(parsedPdf?.mime, 'application/pdf');
});

test('Database enforces max 3 predefined user accounts and immutable audit logs', async () => {
  const { db } = setupTestDb();
  const h1 = await hashPassword('Owner123!');
  const h2 = await hashPassword('Manager123!');
  const h3 = await hashPassword('Staff123!');

  await db.batch([
    db.prepare(
      `INSERT INTO users (id, username, display_name, role, password_hash) VALUES (1, 'owner', 'Owner', 'owner', ?1)`,
    ).bind(h1),
    db.prepare(
      `INSERT INTO users (id, username, display_name, role, password_hash) VALUES (2, 'manager', 'Manager', 'manager', ?1)`,
    ).bind(h2),
    db.prepare(
      `INSERT INTO users (id, username, display_name, role, password_hash) VALUES (3, 'staff', 'Staff', 'staff', ?1)`,
    ).bind(h3),
  ]);

  await assert.rejects(
    () =>
      db
        .prepare(
          `INSERT INTO users (id, username, display_name, role, password_hash) VALUES (4, 'rogue', 'Rogue', 'staff', ?1)`,
        )
        .bind(h3)
        .run(),
    /CHECK constraint failed/,
  );

  await db
    .prepare(
      `INSERT INTO audit_logs (user_id, username, action, entity_type) VALUES (1, 'owner', 'LOGIN_SUCCESS', 'auth')`,
    )
    .run();

  await assert.rejects(
    () => db.prepare(`UPDATE audit_logs SET action = 'TAMPERED' WHERE id = 1`).run(),
    /AUDIT_LOGS_IMMUTABLE/,
  );
  await assert.rejects(
    () => db.prepare(`DELETE FROM audit_logs WHERE id = 1`).run(),
    /AUDIT_LOGS_IMMUTABLE/,
  );
});

test('Atomic sales, concurrent negative stock rollback, purchase receiving, refunds & P&L accounting', async () => {
  const { db } = setupTestDb();
  const h = await hashPassword('TestPass123!');

  await db.batch([
    db.prepare(`INSERT INTO users (id, username, display_name, role, password_hash) VALUES (1, 'owner', 'Owner', 'owner', ?1)`).bind(h),
    db.prepare(`INSERT INTO users (id, username, display_name, role, password_hash) VALUES (2, 'manager', 'Manager', 'manager', ?1)`).bind(h),
    db.prepare(`INSERT INTO users (id, username, display_name, role, password_hash) VALUES (3, 'staff', 'Staff', 'staff', ?1)`).bind(h),
    db.prepare(`INSERT INTO suppliers (id, name, phone) VALUES (1, 'Acme Traders', '9999999999')`),
    db.prepare(
      `INSERT INTO products (id, sku, name, supplier_id, purchase_cost_paise, selling_price_paise, stock_quantity, min_stock_threshold)
       VALUES (1, 'SKU-100', 'USB-C Hub', 1, 50000, 90000, 5, 2)`,
    ),
  ]);

  // 1. Purchase order created ('ordered') must NOT increase stock
  await db.batch([
    db.prepare(
      `INSERT INTO purchases (id, purchase_number, supplier_id, user_id, status, payment_status, total_paise, paid_paise, order_date)
       VALUES (1, 'PO-20261212-0001', 1, 2, 'ordered', 'unpaid', 250000, 0, '2026-12-12')`,
    ),
    db.prepare(
      `INSERT INTO purchase_items (purchase_id, product_id, product_name, sku, quantity, unit_cost_paise, line_total_paise)
       VALUES (1, 1, 'USB-C Hub', 'SKU-100', 5, 50000, 250000)`,
    ),
  ]);
  let prod = await db.prepare('SELECT stock_quantity FROM products WHERE id = 1').first();
  assert.equal(prod.stock_quantity, 5, 'PO creation must not add stock');

  // 2. Receiving PO atomically increases stock from 5 -> 10
  await db.batch([
    db.prepare(`UPDATE purchases SET status = 'received', received_at = '2026-12-12T10:00:00Z', received_by = 2 WHERE id = 1 AND status = 'ordered'`),
    db.prepare(`UPDATE products SET stock_quantity = stock_quantity + 5 WHERE id = 1`),
    db.prepare(
      `INSERT INTO stock_movements (product_id, movement_type, quantity_delta, quantity_before, quantity_after, reference_type, reference_id, user_id)
       VALUES (1, 'purchase_in', 5, 5, 10, 'purchase', 1, 2)`,
    ),
  ]);
  prod = await db.prepare('SELECT stock_quantity FROM products WHERE id = 1').first();
  assert.equal(prod.stock_quantity, 10);

  // 3. Complete a sale of 4 units (selling price 900.00 INR = 90000 paise, cost = 50000 paise)
  await db.batch([
    db.prepare(
      `INSERT INTO sales (invoice_number, user_id, status, payment_method, payment_status, subtotal_paise, discount_paise, tax_rate_bps, tax_paise, total_paise, paid_paise, cogs_paise, sale_date)
       VALUES ('INV-1', 3, 'completed', 'upi', 'paid', 360000, 0, 0, 0, 360000, 360000, 200000, '2026-12-12')`,
    ),
    db.prepare(
      `INSERT INTO sale_items (sale_id, product_id, product_name, sku, quantity, unit_price_paise, unit_cost_paise, line_total_paise)
       SELECT id, 1, 'USB-C Hub', 'SKU-100', 4, 90000, 50000, 360000 FROM sales WHERE invoice_number = 'INV-1'`,
    ),
    db.prepare(`UPDATE products SET stock_quantity = stock_quantity - 4 WHERE id = 1`),
  ]);
  prod = await db.prepare('SELECT stock_quantity FROM products WHERE id = 1').first();
  assert.equal(prod.stock_quantity, 6);

  // 4. Attempt concurrent/oversell of 7 units -> trigger must abort & roll back the ENTIRE batch!
  await assert.rejects(
    () =>
      db.batch([
        db.prepare(
          `INSERT INTO sales (invoice_number, user_id, status, payment_method, payment_status, subtotal_paise, discount_paise, tax_rate_bps, tax_paise, total_paise, paid_paise, cogs_paise, sale_date)
           VALUES ('INV-OVERSELL', 3, 'completed', 'cash', 'paid', 630000, 0, 0, 0, 630000, 630000, 350000, '2026-12-12')`,
        ),
        db.prepare(`UPDATE products SET stock_quantity = stock_quantity - 7 WHERE id = 1`),
      ]),
    /INSUFFICIENT_STOCK/,
  );

  // Verify INV-OVERSELL did NOT commit and stock remains 6
  const oversell = await db
    .prepare(`SELECT id FROM sales WHERE invoice_number = 'INV-OVERSELL'`)
    .first();
  assert.equal(oversell, null);
  prod = await db.prepare('SELECT stock_quantity FROM products WHERE id = 1').first();
  assert.equal(prod.stock_quantity, 6);

  // 5. Record an operating expense of 500.00 INR (50000 paise)
  await db
    .prepare(
      `INSERT INTO expenses (title, category, amount_paise, expense_date, payment_method, recorded_by)
       VALUES ('Electricity', 'Electricity', 50000, '2026-12-12', 'upi', 2)`,
    )
    .run();

  // Verify Financial P&L:
  // Revenue = 360000 (3600.00), COGS = 200000 (2000.00) -> Gross Profit = 160000 (1600.00)
  // Operating Expenses = 50000 (500.00) (Purchase of 250000 is inventory, NOT operating expense!)
  // Net Profit = 160000 - 50000 = 110000 (1100.00)
  const pnl = await db
    .prepare(
      `SELECT
         COALESCE(SUM(subtotal_paise - discount_paise), 0) AS revenue,
         COALESCE(SUM(cogs_paise), 0) AS cogs
       FROM sales WHERE status = 'completed'`,
    )
    .first();
  const exp = await db.prepare(`SELECT COALESCE(SUM(amount_paise), 0) AS total FROM expenses`).first();
  assert.equal(pnl.revenue - pnl.cogs, 160000);
  assert.equal(pnl.revenue - pnl.cogs - exp.total, 110000);

  // 6. Refund INV-1 -> restores stock to 10 and reduces completed revenue to 0
  await db.batch([
    db.prepare(`UPDATE sales SET status = 'refunded', payment_status = 'refunded' WHERE invoice_number = 'INV-1'`),
    db.prepare(`UPDATE products SET stock_quantity = stock_quantity + 4 WHERE id = 1`),
  ]);
  prod = await db.prepare('SELECT stock_quantity FROM products WHERE id = 1').first();
  assert.equal(prod.stock_quantity, 10);
  const pnlAfterRefund = await db
    .prepare(`SELECT COALESCE(SUM(subtotal_paise - discount_paise), 0) AS revenue FROM sales WHERE status = 'completed'`)
    .first();
  assert.equal(pnlAfterRefund.revenue, 0);

  // 7. Owner explicit negative stock override works and resets flag cleanly
  await db.batch([
    db.prepare(`UPDATE products SET allow_negative_override = 1, stock_quantity = stock_quantity - 15 WHERE id = 1`),
    db.prepare(`UPDATE products SET allow_negative_override = 0 WHERE id = 1`),
  ]);
  prod = await db.prepare('SELECT stock_quantity, allow_negative_override FROM products WHERE id = 1').first();
  assert.equal(prod.stock_quantity, -5);
  assert.equal(prod.allow_negative_override, 0);

  // 8. Token hashing sanity
  const tok = generateRandomToken(32);
  const hash = await sha256Hex(tok);
  assert.equal(hash.length, 64);
});

test('Bootstrap initializes 3 predefined users and cookies enforce HttpOnly + Secure', async () => {
  const { db } = setupTestDb();
  const env = {
    DB: db,
    ENVIRONMENT: 'production',
    COOKIE_SAMESITE: 'Lax',
    BOOTSTRAP_OWNER_USERNAME: 'owner',
    BOOTSTRAP_OWNER_PASSWORD: 'Owner@Password123',
    BOOTSTRAP_MANAGER_USERNAME: 'manager',
    BOOTSTRAP_MANAGER_PASSWORD: 'Manager@Password123',
    BOOTSTRAP_STAFF_USERNAME: 'staff',
    BOOTSTRAP_STAFF_PASSWORD: 'Staff@Password123',
  };

  const res = await ensureThreeUsersInitialized(env, false);
  assert.equal(res.initialized, true);

  const users = await db.prepare('SELECT id, username, role, password_hash FROM users ORDER BY id').all();
  assert.equal(users.results.length, 3);
  assert.deepEqual(
    users.results.map((u) => u.role),
    ['owner', 'manager', 'staff'],
  );
  assert.equal(await verifyPassword('Owner@Password123', users.results[0].password_hash), true);
  assert.equal(await verifyPassword('Manager@Password123', users.results[1].password_hash), true);
  assert.equal(await verifyPassword('Staff@Password123', users.results[2].password_hash), true);

  // Second run without forceReset is idempotent
  const second = await ensureThreeUsersInitialized(env, false);
  assert.equal(second.initialized, false);

  const cookieHeader = buildSessionCookie('tok123', 3600, 'https://app.example.com/api/auth/login', env);
  assert.match(cookieHeader, /HttpOnly/);
  assert.match(cookieHeader, /Secure/);
  assert.match(cookieHeader, /SameSite=Lax/);
  const parsed = parseCookies('foo=bar; bizops_session=tok123');
  assert.equal(parsed.bizops_session, 'tok123');
});

test('Auto-schema bootstrap works on a completely empty D1 database', async () => {
  const blankSqlite = new DatabaseSync(':memory:');
  blankSqlite.exec('PRAGMA foreign_keys = ON;');
  const blankDb = createD1Shim(blankSqlite);

  const env = {
    DB: blankDb,
    BOOTSTRAP_OWNER_USERNAME: 'owner',
    BOOTSTRAP_OWNER_PASSWORD: 'Owner@Password123',
    BOOTSTRAP_MANAGER_USERNAME: 'manager',
    BOOTSTRAP_MANAGER_PASSWORD: 'Manager@Password123',
    BOOTSTRAP_STAFF_USERNAME: 'staff',
    BOOTSTRAP_STAFF_PASSWORD: 'Staff@Password123',
  };

  const res = await ensureThreeUsersInitialized(env, false);
  assert.equal(res.initialized, true);
  const countRow = await blankDb.prepare('SELECT COUNT(*) AS cnt FROM users').first();
  assert.equal(countRow.cnt, 3);
  const catRow = await blankDb.prepare('SELECT name FROM categories').first();
  assert.equal(catRow.name, 'General');
});

test('Custom expense categories migration removes legacy CHECK constraint cleanly', async () => {
  const legacySqlite = new DatabaseSync(':memory:');
  legacySqlite.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT);
    INSERT INTO users (id, username) VALUES (1, 'owner');
    CREATE TABLE expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN ('Rent', 'Miscellaneous')),
      amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
      expense_date TEXT NOT NULL,
      payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'upi', 'card', 'bank_transfer', 'other')),
      description TEXT,
      receipt_data TEXT,
      receipt_name TEXT,
      receipt_mime TEXT,
      recorded_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT '2026-12-12T00:00:00Z',
      updated_at TEXT NOT NULL DEFAULT '2026-12-12T00:00:00Z'
    );
    INSERT INTO expenses (title, category, amount_paise, expense_date, payment_method, recorded_by)
    VALUES ('Office Rent', 'Rent', 100000, '2026-12-12', 'upi', 1);
  `);
  const legacyDb = createD1Shim(legacySqlite);

  await ensureCustomExpenseCategoriesReady(legacyDb);

  // Inserting a custom category must now succeed while preserving existing row
  await legacyDb
    .prepare(
      `INSERT INTO expenses (title, category, amount_paise, expense_date, payment_method, recorded_by)
       VALUES ('Cloudflare Workers', 'Cloud Hosting', 50000, '2026-12-12', 'card', 1)`,
    )
    .run();

  const rows = await legacyDb.prepare('SELECT title, category FROM expenses ORDER BY id').all();
  assert.equal(rows.results.length, 2);
  assert.equal(rows.results[0].category, 'Rent');
  assert.equal(rows.results[1].category, 'Cloud Hosting');
});

test('Partner Expense, Settlement, Capital & Accounting Integration', async () => {
  const { db } = setupTestDb();
  const h = await hashPassword('TestPass123!');
  await db
    .prepare(
      `INSERT INTO users (id, username, display_name, role, password_hash) VALUES (1, 'owner', 'Owner', 'owner', ?1)`,
    )
    .bind(h)
    .run();

  await ensurePartnerRegisterReady(db);

  // Create 3 founders
  await db.batch([
    db.prepare(`INSERT INTO partners (id, partner_code, name, joining_date) VALUES (1, 'PRT-001', 'Founder 1', '2026-01-01')`),
    db.prepare(`INSERT INTO partners (id, partner_code, name, joining_date) VALUES (2, 'PRT-002', 'Founder 2', '2026-01-01')`),
    db.prepare(`INSERT INTO partners (id, partner_code, name, joining_date) VALUES (3, 'PRT-003', 'Founder 3', '2026-01-01')`),
  ]);

  // 1. Founder 1 records a pending expense (500.00 INR) and an approved expense (3000.00 INR)
  const ts = '2026-12-17T10:00:00Z';
  await db.batch([
    db.prepare(
      `INSERT INTO partner_expenses (expense_code, partner_id, transaction_date, category, description, amount_paise, payment_method, status, created_by, created_at, updated_at)
       VALUES ('PEXP-1', 1, '2026-12-17', 'Transportation', 'Courier Pending', 50000, 'cash', 'pending', 1, ?1, ?1)`,
    ).bind(ts),
    db.prepare(
      `INSERT INTO expenses (title, category, amount_paise, expense_date, payment_method, recorded_by, created_at, updated_at)
       VALUES ('[PEXP-2] Packaging Boxes', 'Packaging', 300000, '2026-12-17', 'upi', 1, ?1, ?1)`,
    ).bind(ts),
    db.prepare(
      `INSERT INTO partner_expenses (expense_code, partner_id, transaction_date, category, description, amount_paise, payment_method, status, linked_expense_id, created_by, approved_by, approved_at, created_at, updated_at)
       SELECT 'PEXP-2', 1, '2026-12-17', 'Packaging', 'Packaging Boxes', 300000, 'upi', 'approved', id, 1, 1, ?1, ?1, ?1
       FROM expenses WHERE created_at = ?1 LIMIT 1`,
    ).bind(ts),
    db.prepare(
      `INSERT INTO accounting_journal_entries (entry_date, reference_type, reference_id, reference_code, partner_id, debit_account, credit_account, amount_paise, narration, created_by)
       VALUES ('2026-12-17', 'partner_expense', 2, 'PEXP-2', 1, 'Expense: Packaging', 'Partner Payable: Founder 1', 300000, 'Approved partner expense', 1)`,
    ),
  ]);

  // Only approved expenses integrate into company expenses (count = 1, total = 300000)
  const expRow = await db.prepare('SELECT COUNT(*) AS cnt, COALESCE(SUM(amount_paise), 0) AS sum FROM expenses').first();
  assert.equal(expRow.cnt, 1);
  assert.equal(expRow.sum, 300000);

  // 2. Partial reimbursement of 1200.00 INR (120000 paise) succeeds; overpayment of 2000.00 INR (200000 paise) inserts 0 rows
  const settle1 = await db
    .prepare(
      `INSERT INTO partner_settlements (settlement_code, partner_id, settlement_date, settlement_type, amount_paise, payment_method, payment_reference, status, recorded_by)
       SELECT 'PSET-1', 1, '2026-12-17', 'partial', 120000, 'bank_transfer', 'UTR001', 'completed', 1
       WHERE (
         COALESCE((SELECT SUM(amount_paise) FROM partner_expenses WHERE partner_id = 1 AND status = 'approved'), 0)
         - COALESCE((SELECT SUM(amount_paise) FROM partner_settlements WHERE partner_id = 1 AND status = 'completed'), 0)
       ) >= 120000`,
    )
    .run();
  assert.equal(settle1.meta.changes, 1);

  const overpay = await db
    .prepare(
      `INSERT INTO partner_settlements (settlement_code, partner_id, settlement_date, settlement_type, amount_paise, payment_method, payment_reference, status, recorded_by)
       SELECT 'PSET-OVER', 1, '2026-12-17', 'partial', 200000, 'bank_transfer', 'UTR002', 'completed', 1
       WHERE (
         COALESCE((SELECT SUM(amount_paise) FROM partner_expenses WHERE partner_id = 1 AND status = 'approved'), 0)
         - COALESCE((SELECT SUM(amount_paise) FROM partner_settlements WHERE partner_id = 1 AND status = 'completed'), 0)
       ) >= 200000`,
    )
    .run();
  assert.equal(overpay.meta.changes, 0, 'Overpayment beyond outstanding balance must be blocked');

  // Formula check: Outstanding = 300000 - 120000 = 180000
  const bal = await db
    .prepare(
      `SELECT
         COALESCE((SELECT SUM(amount_paise) FROM partner_expenses WHERE partner_id = 1 AND status = 'approved'), 0)
         - COALESCE((SELECT SUM(amount_paise) FROM partner_settlements WHERE partner_id = 1 AND status = 'completed'), 0) AS outstanding`,
    )
    .first();
  assert.equal(bal.outstanding, 180000);

  // 3. Separate capital contribution does not affect business expenses or reimbursements
  await db
    .prepare(
      `INSERT INTO partner_capital_contributions (contribution_code, partner_id, contribution_date, amount_paise, payment_method, transaction_reference, status, recorded_by)
       VALUES ('PCAP-1', 2, '2026-12-17', 5000000, 'bank_transfer', 'NEFT999', 'recorded', 1)`,
    )
    .run();

  const expAfterCap = await db.prepare('SELECT COALESCE(SUM(amount_paise), 0) AS sum FROM expenses').first();
  assert.equal(expAfterCap.sum, 300000, 'Capital contributions must remain separate from expenses');
});
