-- Migration 0003: Support custom expense categories

CREATE TABLE IF NOT EXISTS expense_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  description TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT OR IGNORE INTO expense_categories (name, description) VALUES
  ('Rent', 'Premises and facility rent'),
  ('Electricity', 'Power and electricity bills'),
  ('Internet', 'Internet and telecom services'),
  ('Transportation', 'Delivery, freight, and travel'),
  ('Packaging', 'Boxes, tape, bags, and packing supplies'),
  ('Marketing', 'Advertising and promotional spend'),
  ('Salaries', 'Staff payroll and wages'),
  ('Maintenance', 'Repairs and equipment upkeep'),
  ('Miscellaneous', 'Other general operating expenses');
