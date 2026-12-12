-- Migration 0002: Triggers for atomic stock integrity and performance indexes

-- Enforce non-negative stock at the SQLite engine level unless explicit admin override is active
CREATE TRIGGER IF NOT EXISTS prevent_negative_stock
BEFORE UPDATE OF stock_quantity ON products
FOR EACH ROW
WHEN NEW.stock_quantity < 0 AND NEW.allow_negative_override = 0
BEGIN
  SELECT RAISE(ABORT, 'INSUFFICIENT_STOCK');
END;

-- Prevent selling archived products inside atomic batches
CREATE TRIGGER IF NOT EXISTS prevent_archived_product_sale
BEFORE INSERT ON sale_items
FOR EACH ROW
WHEN (SELECT is_archived FROM products WHERE id = NEW.product_id) = 1
BEGIN
  SELECT RAISE(ABORT, 'PRODUCT_ARCHIVED');
END;

-- Prevent tampering with audit logs (append-only enforcement)
CREATE TRIGGER IF NOT EXISTS prevent_audit_log_update
BEFORE UPDATE ON audit_logs
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'AUDIT_LOGS_IMMUTABLE');
END;

CREATE TRIGGER IF NOT EXISTS prevent_audit_log_delete
BEFORE DELETE ON audit_logs
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'AUDIT_LOGS_IMMUTABLE');
END;

-- Indexes for fast queries and reporting
CREATE INDEX IF NOT EXISTS idx_sessions_user_expires ON sessions(user_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_products_supplier ON products(supplier_id);
CREATE INDEX IF NOT EXISTS idx_products_archived_stock ON products(is_archived, stock_quantity, min_stock_threshold);
CREATE INDEX IF NOT EXISTS idx_sales_date_status ON sales(sale_date, status);
CREATE INDEX IF NOT EXISTS idx_sales_user ON sales(user_id, sale_date);
CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales(customer_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_product ON sale_items(product_id);
CREATE INDEX IF NOT EXISTS idx_purchases_supplier_status ON purchases(supplier_id, status);
CREATE INDEX IF NOT EXISTS idx_purchases_order_date ON purchases(order_date, status);
CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase ON purchase_items(purchase_id);
CREATE INDEX IF NOT EXISTS idx_purchase_items_product ON purchase_items(product_id);
CREATE INDEX IF NOT EXISTS idx_expenses_date_category ON expenses(expense_date, category);
CREATE INDEX IF NOT EXISTS idx_stock_movements_product_created ON stock_movements(product_id, created_at);
CREATE INDEX IF NOT EXISTS idx_payments_entity ON payments(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_action ON audit_logs(created_at, action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id, created_at);
