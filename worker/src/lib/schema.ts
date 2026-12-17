// Idempotent D1 schema initializer used as a fallback when D1 migrations
// have not been manually applied via CLI or D1 Console yet.

const SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY CHECK (id IN (1, 2, 3)),
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL UNIQUE CHECK (role IN ('owner', 'manager', 'staff')),
    password_hash TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    failed_login_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_login_attempts >= 0),
    locked_until TEXT,
    last_login_at TEXT,
    password_updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf_token TEXT NOT NULL,
    ip_address TEXT,
    user_agent TEXT,
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS rate_limits (
    key TEXT PRIMARY KEY,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    window_start TEXT NOT NULL,
    blocked_until TEXT,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    description TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS suppliers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT,
    email TEXT,
    address TEXT,
    gst_number TEXT,
    notes TEXT,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT,
    email TEXT,
    address TEXT,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sku TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
    description TEXT,
    purchase_cost_paise INTEGER NOT NULL CHECK (purchase_cost_paise >= 0),
    selling_price_paise INTEGER NOT NULL CHECK (selling_price_paise >= 0),
    stock_quantity INTEGER NOT NULL DEFAULT 0,
    min_stock_threshold INTEGER NOT NULL DEFAULT 5 CHECK (min_stock_threshold >= 0),
    allow_negative_override INTEGER NOT NULL DEFAULT 0 CHECK (allow_negative_override IN (0, 1)),
    image_data TEXT,
    is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_number TEXT NOT NULL UNIQUE,
    customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
    customer_name TEXT,
    customer_contact TEXT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'refunded', 'cancelled')),
    payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'upi', 'card', 'other')),
    payment_status TEXT NOT NULL CHECK (payment_status IN ('paid', 'partial', 'pending', 'refunded', 'cancelled')),
    subtotal_paise INTEGER NOT NULL CHECK (subtotal_paise >= 0),
    discount_paise INTEGER NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
    tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bps >= 0),
    tax_paise INTEGER NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
    total_paise INTEGER NOT NULL CHECK (total_paise >= 0),
    paid_paise INTEGER NOT NULL DEFAULT 0 CHECK (paid_paise >= 0),
    cogs_paise INTEGER NOT NULL DEFAULT 0 CHECK (cogs_paise >= 0),
    notes TEXT,
    sale_date TEXT NOT NULL,
    refunded_at TEXT,
    refunded_by INTEGER REFERENCES users(id),
    refund_reason TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS sale_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id),
    product_name TEXT NOT NULL,
    sku TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_price_paise INTEGER NOT NULL CHECK (unit_price_paise >= 0),
    unit_cost_paise INTEGER NOT NULL CHECK (unit_cost_paise >= 0),
    line_total_paise INTEGER NOT NULL CHECK (line_total_paise >= 0),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    purchase_number TEXT NOT NULL UNIQUE,
    supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
    supplier_invoice_no TEXT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'ordered' CHECK (status IN ('ordered', 'received', 'cancelled')),
    payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'partial', 'paid')),
    total_paise INTEGER NOT NULL CHECK (total_paise >= 0),
    paid_paise INTEGER NOT NULL DEFAULT 0 CHECK (paid_paise >= 0),
    order_date TEXT NOT NULL,
    received_at TEXT,
    received_by INTEGER REFERENCES users(id),
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS purchase_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id),
    product_name TEXT NOT NULL,
    sku TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_cost_paise INTEGER NOT NULL CHECK (unit_cost_paise >= 0),
    line_total_paise INTEGER NOT NULL CHECK (line_total_paise >= 0),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS expense_categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    description TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    expense_date TEXT NOT NULL,
    payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'upi', 'card', 'bank_transfer', 'other')),
    description TEXT,
    receipt_data TEXT,
    receipt_name TEXT,
    receipt_mime TEXT,
    recorded_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS stock_movements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL REFERENCES products(id),
    movement_type TEXT NOT NULL CHECK (movement_type IN ('sale_out', 'purchase_in', 'adjustment_in', 'adjustment_out', 'refund_in', 'cancel_in', 'initial')),
    quantity_delta INTEGER NOT NULL,
    quantity_before INTEGER NOT NULL,
    quantity_after INTEGER NOT NULL,
    reference_type TEXT CHECK (reference_type IN ('sale', 'purchase', 'manual', 'product')),
    reference_id INTEGER,
    reason TEXT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_type TEXT NOT NULL CHECK (entity_type IN ('sale', 'purchase')),
    entity_id INTEGER NOT NULL,
    amount_paise INTEGER NOT NULL,
    payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'upi', 'card', 'bank_transfer', 'other')),
    payment_date TEXT NOT NULL,
    reference_note TEXT,
    recorded_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    username TEXT,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    details TEXT,
    ip_address TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `INSERT OR IGNORE INTO app_settings (key, value) VALUES
    ('business_name', 'BizOps Enterprise'),
    ('business_address', ''),
    ('business_phone', ''),
    ('business_email', ''),
    ('business_gstin', ''),
    ('default_tax_rate_bps', '0'),
    ('invoice_prefix', 'INV'),
    ('allow_admin_negative_stock', '0'),
    ('equal_access_mode', '1')`,
  `INSERT OR IGNORE INTO categories (name, description) VALUES
    ('General', 'General merchandise and standard products')`,
  `INSERT OR IGNORE INTO expense_categories (name, description) VALUES
    ('Rent', 'Premises and facility rent'),
    ('Electricity', 'Power and electricity bills'),
    ('Internet', 'Internet and telecom services'),
    ('Transportation', 'Delivery, freight, and travel'),
    ('Packaging', 'Boxes, tape, bags, and packing supplies'),
    ('Marketing', 'Advertising and promotional spend'),
    ('Salaries', 'Staff payroll and wages'),
    ('Maintenance', 'Repairs and equipment upkeep'),
    ('Miscellaneous', 'Other general operating expenses')`,
  `CREATE TRIGGER IF NOT EXISTS prevent_negative_stock
   BEFORE UPDATE OF stock_quantity ON products
   FOR EACH ROW
   WHEN NEW.stock_quantity < 0 AND NEW.allow_negative_override = 0
   BEGIN
     SELECT RAISE(ABORT, 'INSUFFICIENT_STOCK');
   END`,
  `CREATE TRIGGER IF NOT EXISTS prevent_archived_product_sale
   BEFORE INSERT ON sale_items
   FOR EACH ROW
   WHEN (SELECT is_archived FROM products WHERE id = NEW.product_id) = 1
   BEGIN
     SELECT RAISE(ABORT, 'PRODUCT_ARCHIVED');
   END`,
  `CREATE TRIGGER IF NOT EXISTS prevent_audit_log_update
   BEFORE UPDATE ON audit_logs
   FOR EACH ROW
   BEGIN
     SELECT RAISE(ABORT, 'AUDIT_LOGS_IMMUTABLE');
   END`,
  `CREATE TRIGGER IF NOT EXISTS prevent_audit_log_delete
   BEFORE DELETE ON audit_logs
   FOR EACH ROW
   BEGIN
     SELECT RAISE(ABORT, 'AUDIT_LOGS_IMMUTABLE');
   END`,
  `CREATE TABLE IF NOT EXISTS partners (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT,
    email TEXT,
    share_bps INTEGER NOT NULL DEFAULT 0 CHECK (share_bps >= 0 AND share_bps <= 10000),
    notes TEXT,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS partner_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    partner_id INTEGER NOT NULL REFERENCES partners(id),
    counterparty_partner_id INTEGER REFERENCES partners(id),
    entry_type TEXT NOT NULL CHECK (entry_type IN ('expense_paid', 'settlement', 'partner_transfer', 'capital_in', 'drawing')),
    title TEXT NOT NULL,
    category TEXT,
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    entry_date TEXT NOT NULL,
    payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'upi', 'card', 'bank_transfer', 'other')),
    reference_no TEXT,
    notes TEXT,
    linked_expense_id INTEGER REFERENCES expenses(id) ON DELETE SET NULL,
    receipt_data TEXT,
    receipt_name TEXT,
    receipt_mime TEXT,
    recorded_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user_expires ON sessions(user_id, expires_at)`,
  `CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id)`,
  `CREATE INDEX IF NOT EXISTS idx_products_supplier ON products(supplier_id)`,
  `CREATE INDEX IF NOT EXISTS idx_products_archived_stock ON products(is_archived, stock_quantity, min_stock_threshold)`,
  `CREATE INDEX IF NOT EXISTS idx_sales_date_status ON sales(sale_date, status)`,
  `CREATE INDEX IF NOT EXISTS idx_sales_user ON sales(user_id, sale_date)`,
  `CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales(customer_id)`,
  `CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id)`,
  `CREATE INDEX IF NOT EXISTS idx_sale_items_product ON sale_items(product_id)`,
  `CREATE INDEX IF NOT EXISTS idx_purchases_supplier_status ON purchases(supplier_id, status)`,
  `CREATE INDEX IF NOT EXISTS idx_purchases_order_date ON purchases(order_date, status)`,
  `CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase ON purchase_items(purchase_id)`,
  `CREATE INDEX IF NOT EXISTS idx_purchase_items_product ON purchase_items(product_id)`,
  `CREATE INDEX IF NOT EXISTS idx_expenses_date_category ON expenses(expense_date, category)`,
  `CREATE INDEX IF NOT EXISTS idx_stock_movements_product_created ON stock_movements(product_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_payments_entity ON payments(entity_type, entity_id)`,
  `CREATE INDEX IF NOT EXISTS idx_audit_logs_created_action ON audit_logs(created_at, action)`,
  `CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_partner_ledger_partner ON partner_ledger(partner_id, entry_date)`,
  `CREATE INDEX IF NOT EXISTS idx_partner_ledger_counterparty ON partner_ledger(counterparty_partner_id)`,
  `CREATE INDEX IF NOT EXISTS idx_partner_ledger_date_type ON partner_ledger(entry_date, entry_type)`,
];

export async function ensureSchemaInitialized(db: D1Database): Promise<void> {
  await db.batch(SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)));
}

export async function ensureCustomExpenseCategoriesReady(db: D1Database): Promise<void> {
  const statements: D1PreparedStatement[] = [
    db.prepare(`CREATE TABLE IF NOT EXISTS expense_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      description TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )`),
    db.prepare(`INSERT OR IGNORE INTO expense_categories (name, description) VALUES
      ('Rent', 'Premises and facility rent'),
      ('Electricity', 'Power and electricity bills'),
      ('Internet', 'Internet and telecom services'),
      ('Transportation', 'Delivery, freight, and travel'),
      ('Packaging', 'Boxes, tape, bags, and packing supplies'),
      ('Marketing', 'Advertising and promotional spend'),
      ('Salaries', 'Staff payroll and wages'),
      ('Maintenance', 'Repairs and equipment upkeep'),
      ('Miscellaneous', 'Other general operating expenses')`),
  ];

  const tableRow = await db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'expenses'")
    .first<{ sql: string | null }>();

  if (tableRow?.sql && tableRow.sql.includes('CHECK (category IN')) {
    statements.push(
      db.prepare(`CREATE TABLE expenses_migrated (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
        expense_date TEXT NOT NULL,
        payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'upi', 'card', 'bank_transfer', 'other')),
        description TEXT,
        receipt_data TEXT,
        receipt_name TEXT,
        receipt_mime TEXT,
        recorded_by INTEGER NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      )`),
      db.prepare('INSERT INTO expenses_migrated SELECT * FROM expenses'),
      db.prepare('DROP TABLE expenses'),
      db.prepare('ALTER TABLE expenses_migrated RENAME TO expenses'),
      db.prepare(
        'CREATE INDEX IF NOT EXISTS idx_expenses_date_category ON expenses(expense_date, category)',
      ),
    );
  }

  await db.batch(statements);
}

export async function ensurePartnerRegisterReady(db: D1Database): Promise<void> {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS partners (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT,
      email TEXT,
      share_bps INTEGER NOT NULL DEFAULT 0 CHECK (share_bps >= 0 AND share_bps <= 10000),
      notes TEXT,
      is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS partner_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      partner_id INTEGER NOT NULL REFERENCES partners(id),
      counterparty_partner_id INTEGER REFERENCES partners(id),
      entry_type TEXT NOT NULL CHECK (entry_type IN ('expense_paid', 'settlement', 'partner_transfer', 'capital_in', 'drawing')),
      title TEXT NOT NULL,
      category TEXT,
      amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
      entry_date TEXT NOT NULL,
      payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'upi', 'card', 'bank_transfer', 'other')),
      reference_no TEXT,
      notes TEXT,
      linked_expense_id INTEGER REFERENCES expenses(id) ON DELETE SET NULL,
      receipt_data TEXT,
      receipt_name TEXT,
      receipt_mime TEXT,
      recorded_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )`),
    db.prepare(
      'CREATE INDEX IF NOT EXISTS idx_partner_ledger_partner ON partner_ledger(partner_id, entry_date)',
    ),
    db.prepare(
      'CREATE INDEX IF NOT EXISTS idx_partner_ledger_counterparty ON partner_ledger(counterparty_partner_id)',
    ),
    db.prepare(
      'CREATE INDEX IF NOT EXISTS idx_partner_ledger_date_type ON partner_ledger(entry_date, entry_type)',
    ),
  ]);
}
