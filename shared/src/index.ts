import { z } from 'zod';

export const ROLES = ['owner', 'manager', 'staff'] as const;
export type Role = (typeof ROLES)[number];

export const EXPENSE_CATEGORIES = [
  'Rent',
  'Electricity',
  'Internet',
  'Transportation',
  'Packaging',
  'Marketing',
  'Salaries',
  'Maintenance',
  'Miscellaneous',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const SALE_PAYMENT_METHODS = ['cash', 'upi', 'card', 'other'] as const;
export type SalePaymentMethod = (typeof SALE_PAYMENT_METHODS)[number];

export const EXPENSE_PAYMENT_METHODS = ['cash', 'upi', 'card', 'bank_transfer', 'other'] as const;
export type ExpensePaymentMethod = (typeof EXPENSE_PAYMENT_METHODS)[number];

export const SALE_PAYMENT_STATUSES = ['paid', 'partial', 'pending', 'refunded', 'cancelled'] as const;
export type SalePaymentStatus = (typeof SALE_PAYMENT_STATUSES)[number];

export const PURCHASE_PAYMENT_STATUSES = ['unpaid', 'partial', 'paid'] as const;
export type PurchasePaymentStatus = (typeof PURCHASE_PAYMENT_STATUSES)[number];

export const PARTNER_ENTRY_TYPES = [
  'expense_paid',
  'settlement',
  'partner_transfer',
  'capital_in',
  'drawing',
] as const;
export type PartnerEntryType = (typeof PARTNER_ENTRY_TYPES)[number];

export const loginSchema = z.object({
  username: z.string().trim().min(2, 'Username is required').max(64),
  password: z.string().min(1, 'Password is required').max(128),
});

export const categorySchema = z.object({
  name: z.string().trim().min(1, 'Category name is required').max(80),
  description: z.string().trim().max(300).optional().nullable(),
});

export const productSchema = z.object({
  sku: z
    .string()
    .trim()
    .min(1, 'SKU is required')
    .max(64)
    .regex(/^[A-Za-z0-9._-]+$/, 'SKU may only contain letters, numbers, ., _, -'),
  name: z.string().trim().min(1, 'Product name is required').max(150),
  category_id: z.number().int().positive().nullable().optional(),
  supplier_id: z.number().int().positive().nullable().optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  purchase_cost_paise: z.number().int().min(0, 'Purchase cost must be >= 0').max(1_000_000_000),
  selling_price_paise: z.number().int().min(0, 'Selling price must be >= 0').max(1_000_000_000),
  stock_quantity: z.number().int().min(0, 'Initial stock cannot be negative').max(10_000_000),
  min_stock_threshold: z.number().int().min(0).max(1_000_000),
  image_data: z.string().max(400_000).nullable().optional(),
});

export const productUpdateSchema = productSchema.omit({ stock_quantity: true }).partial();

export const stockAdjustmentSchema = z.object({
  direction: z.enum(['in', 'out']),
  quantity: z.number().int().positive('Quantity must be > 0').max(1_000_000),
  reason: z.string().trim().min(2, 'Reason is required').max(300),
  allow_negative: z.boolean().optional(),
});

export const supplierSchema = z.object({
  name: z.string().trim().min(1, 'Supplier name is required').max(150),
  phone: z.string().trim().max(30).nullable().optional(),
  email: z.string().trim().email('Invalid email').max(150).or(z.literal('')).nullable().optional(),
  address: z.string().trim().max(400).nullable().optional(),
  gst_number: z.string().trim().max(30).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  is_active: z.boolean().optional(),
});

export const customerSchema = z.object({
  name: z.string().trim().min(1, 'Customer name is required').max(150),
  phone: z.string().trim().max(30).nullable().optional(),
  email: z.string().trim().email('Invalid email').max(150).or(z.literal('')).nullable().optional(),
  address: z.string().trim().max(400).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const saleItemInputSchema = z.object({
  product_id: z.number().int().positive(),
  quantity: z.number().int().positive('Quantity must be at least 1').max(100_000),
  unit_price_paise: z.number().int().min(0).max(1_000_000_000).optional(),
});

export const createSaleSchema = z.object({
  customer_id: z.number().int().positive().nullable().optional(),
  customer_name: z.string().trim().max(150).nullable().optional(),
  customer_contact: z.string().trim().max(80).nullable().optional(),
  items: z.array(saleItemInputSchema).min(1, 'Add at least one product').max(100),
  discount_paise: z.number().int().min(0).max(1_000_000_000).default(0),
  tax_rate_bps: z.number().int().min(0).max(5000).default(0), // basis points: 1800 = 18.00%
  payment_method: z.enum(SALE_PAYMENT_METHODS),
  payment_status: z.enum(['paid', 'partial', 'pending']),
  paid_paise: z.number().int().min(0).max(1_000_000_000).optional(),
  sale_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format').optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  allow_negative_stock: z.boolean().optional(),
});

export const refundSaleSchema = z.object({
  action: z.enum(['refund', 'cancel']),
  reason: z.string().trim().max(300).optional().nullable(),
});

export const recordPaymentSchema = z.object({
  amount_paise: z.number().int().positive('Payment amount must be > 0').max(1_000_000_000),
  payment_method: z.enum(EXPENSE_PAYMENT_METHODS),
  payment_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  reference_note: z.string().trim().max(250).nullable().optional(),
});

export const purchaseItemInputSchema = z.object({
  product_id: z.number().int().positive(),
  quantity: z.number().int().positive().max(100_000),
  unit_cost_paise: z.number().int().min(0).max(1_000_000_000),
});

export const createPurchaseSchema = z.object({
  supplier_id: z.number().int().positive('Supplier is required'),
  supplier_invoice_no: z.string().trim().max(100).nullable().optional(),
  items: z.array(purchaseItemInputSchema).min(1, 'Add at least one product').max(100),
  payment_status: z.enum(PURCHASE_PAYMENT_STATUSES).default('unpaid'),
  paid_paise: z.number().int().min(0).max(1_000_000_000).default(0),
  order_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const expenseSchema = z.object({
  title: z.string().trim().min(1, 'Expense title is required').max(150),
  category: z.string().trim().min(1, 'Category is required').max(80),
  amount_paise: z.number().int().positive('Amount must be > 0').max(1_000_000_000),
  expense_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
  payment_method: z.enum(EXPENSE_PAYMENT_METHODS),
  description: z.string().trim().max(600).nullable().optional(),
  receipt_data: z.string().max(450_000).nullable().optional(),
  receipt_name: z.string().trim().max(150).nullable().optional(),
  receipt_mime: z.string().trim().max(100).nullable().optional(),
});

export const partnerSchema = z.object({
  partner_code: z
    .string()
    .trim()
    .max(32)
    .regex(/^[A-Za-z0-9_-]+$/, 'Partner ID may only contain letters, numbers, _, -')
    .optional()
    .nullable(),
  name: z.string().trim().min(1, 'Full name is required').max(120),
  phone: z.string().trim().max(30).nullable().optional(),
  email: z.string().trim().email('Invalid email').max(150).or(z.literal('')).nullable().optional(),
  joining_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
  notes: z.string().trim().max(500).nullable().optional(),
  is_active: z.boolean().optional(),
});

export const partnerExpenseSchema = z.object({
  partner_id: z.number().int().positive('Partner is required'),
  transaction_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
  category: z.string().trim().min(1, 'Expense category is required').max(80),
  description: z.string().trim().min(1, 'Description is required').max(300),
  amount_paise: z.number().int().positive('Amount must be > 0').max(1_000_000_000),
  payment_method: z.enum(EXPENSE_PAYMENT_METHODS),
  notes: z.string().trim().max(600).nullable().optional(),
  approve_immediately: z.boolean().optional().default(true),
  receipt_data: z.string().max(450_000).nullable().optional(),
  receipt_name: z.string().trim().max(150).nullable().optional(),
  receipt_mime: z.string().trim().max(100).nullable().optional(),
});

export const partnerSettlementSchema = z.object({
  partner_id: z.number().int().positive('Partner is required'),
  settlement_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
  settlement_type: z.enum(['partial', 'full']),
  amount_paise: z.number().int().positive('Amount must be > 0').max(1_000_000_000),
  payment_method: z.enum(EXPENSE_PAYMENT_METHODS),
  payment_reference: z.string().trim().min(1, 'Payment reference is required').max(120),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const partnerCapitalSchema = z.object({
  partner_id: z.number().int().positive('Partner is required'),
  contribution_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
  amount_paise: z.number().int().positive('Amount must be > 0').max(1_000_000_000),
  payment_method: z.enum(EXPENSE_PAYMENT_METHODS),
  transaction_reference: z.string().trim().min(1, 'Transaction reference is required').max(120),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const partnerReversalSchema = z.object({
  reason: z.string().trim().max(300).optional().nullable(),
});

export const updateUserCredentialsSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 chars')
    .max(64)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Username may only contain letters, numbers, ., _, -')
    .optional(),
  display_name: z.string().trim().min(1).max(100).optional(),
  is_active: z.boolean().optional(),
  new_password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128)
    .optional(),
  unlock_account: z.boolean().optional(),
});

export const businessSettingsSchema = z.object({
  business_name: z.string().trim().min(1).max(120),
  business_address: z.string().trim().max(300).optional().default(''),
  business_phone: z.string().trim().max(40).optional().default(''),
  business_email: z.string().trim().max(120).optional().default(''),
  business_gstin: z.string().trim().max(40).optional().default(''),
  default_tax_rate_bps: z.number().int().min(0).max(5000).default(0),
  invoice_prefix: z
    .string()
    .trim()
    .min(2)
    .max(10)
    .regex(/^[A-Z0-9-]+$/i)
    .default('INV'),
  allow_admin_negative_stock: z.boolean().default(false),
  equal_access_mode: z.boolean().default(true),
});

export interface AuthUser {
  id: number;
  username: string;
  display_name: string;
  role: Role;
  account_role?: Role;
  equal_access_mode?: boolean;
  is_active: boolean;
  last_login_at: string | null;
}

export interface ApiErrorShape {
  error: string;
  code?: string;
  details?: unknown;
}
