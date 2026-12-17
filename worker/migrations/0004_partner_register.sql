-- Migration 0004: Partner Expense & Settlement Register

CREATE TABLE IF NOT EXISTS partners (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  share_bps INTEGER NOT NULL DEFAULT 0 CHECK (share_bps >= 0 AND share_bps <= 10000),
  notes TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS partner_ledger (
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
);

CREATE INDEX IF NOT EXISTS idx_partner_ledger_partner ON partner_ledger(partner_id, entry_date);
CREATE INDEX IF NOT EXISTS idx_partner_ledger_counterparty ON partner_ledger(counterparty_partner_id);
CREATE INDEX IF NOT EXISTS idx_partner_ledger_date_type ON partner_ledger(entry_date, entry_type);
