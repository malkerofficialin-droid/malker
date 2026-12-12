import { Hono } from 'hono';
import type { AppContextEnv } from '../types';
import { requireAuth, requireRole } from '../middleware/auth';
import { todayIsoDate } from '../lib/validation';

export const reportRoutes = new Hono<AppContextEnv>();

reportRoutes.use('*', requireAuth, requireRole('owner', 'manager'));

function getRange(fromParam?: string, toParam?: string): { from: string; to: string } {
  const today = todayIsoDate();
  const monthStart = `${today.slice(0, 7)}-01`;
  const from = fromParam && /^\d{4}-\d{2}-\d{2}$/.test(fromParam) ? fromParam : monthStart;
  const to = toParam && /^\d{4}-\d{2}-\d{2}$/.test(toParam) ? toParam : today;
  return from <= to ? { from, to } : { from: to, to: from };
}

reportRoutes.get('/overview', async (c) => {
  const { from, to } = getRange(c.req.query('date_from'), c.req.query('date_to'));
  const granularity = c.req.query('granularity') ?? 'daily'; // daily | weekly | monthly | yearly

  let groupExpr = 'sale_date';
  if (granularity === 'weekly') {
    groupExpr = "strftime('%Y-W%W', sale_date)";
  } else if (granularity === 'monthly') {
    groupExpr = 'substr(sale_date, 1, 7)';
  } else if (granularity === 'yearly') {
    groupExpr = 'substr(sale_date, 1, 4)';
  }

  const [
    pnlRow,
    refundedRow,
    salesSeriesRes,
    productSalesRes,
    slowMovingRes,
    valuationRes,
    expensesRes,
    purchasesRes,
    paymentBreakdownRes,
  ] = await Promise.all([
    c.env.DB.prepare(
      `SELECT
         COUNT(*) AS completed_orders,
         COALESCE(SUM(subtotal_paise), 0) AS gross_sales_paise,
         COALESCE(SUM(discount_paise), 0) AS discounts_paise,
         COALESCE(SUM(subtotal_paise - discount_paise), 0) AS revenue_paise,
         COALESCE(SUM(tax_paise), 0) AS tax_paise,
         COALESCE(SUM(total_paise), 0) AS total_billed_paise,
         COALESCE(SUM(paid_paise), 0) AS collected_paise,
         COALESCE(SUM(cogs_paise), 0) AS cogs_paise
       FROM sales
       WHERE status = 'completed' AND sale_date >= ?1 AND sale_date <= ?2`,
    )
      .bind(from, to)
      .first<{
        completed_orders: number;
        gross_sales_paise: number;
        discounts_paise: number;
        revenue_paise: number;
        tax_paise: number;
        total_billed_paise: number;
        collected_paise: number;
        cogs_paise: number;
      }>(),
    c.env.DB.prepare(
      `SELECT
         COUNT(*) AS cancelled_or_refunded_count,
         COALESCE(SUM(total_paise), 0) AS cancelled_or_refunded_paise
       FROM sales
       WHERE status IN ('refunded', 'cancelled') AND sale_date >= ?1 AND sale_date <= ?2`,
    )
      .bind(from, to)
      .first<{ cancelled_or_refunded_count: number; cancelled_or_refunded_paise: number }>(),
    c.env.DB.prepare(
      `SELECT
         ${groupExpr} AS period,
         COUNT(*) AS orders,
         COALESCE(SUM(subtotal_paise - discount_paise), 0) AS revenue_paise,
         COALESCE(SUM(cogs_paise), 0) AS cogs_paise,
         COALESCE(SUM(subtotal_paise - discount_paise - cogs_paise), 0) AS gross_profit_paise,
         COALESCE(SUM(tax_paise), 0) AS tax_paise,
         COALESCE(SUM(total_paise), 0) AS total_billed_paise
       FROM sales
       WHERE status = 'completed' AND sale_date >= ?1 AND sale_date <= ?2
       GROUP BY ${groupExpr}
       ORDER BY period ASC`,
    )
      .bind(from, to)
      .all(),
    c.env.DB.prepare(
      `SELECT
         p.id AS product_id,
         p.sku,
         p.name AS product_name,
         p.stock_quantity,
         COALESCE(SUM(si.quantity), 0) AS units_sold,
         COALESCE(SUM(si.line_total_paise), 0) AS revenue_paise,
         COALESCE(SUM(si.quantity * si.unit_cost_paise), 0) AS cogs_paise,
         COALESCE(SUM(si.line_total_paise - (si.quantity * si.unit_cost_paise)), 0) AS gross_profit_paise
       FROM sale_items si
       INNER JOIN sales s ON s.id = si.sale_id
       INNER JOIN products p ON p.id = si.product_id
       WHERE s.status = 'completed' AND s.sale_date >= ?1 AND s.sale_date <= ?2
       GROUP BY p.id
       ORDER BY units_sold DESC, revenue_paise DESC`,
    )
      .bind(from, to)
      .all(),
    c.env.DB.prepare(
      `SELECT
         p.id AS product_id,
         p.sku,
         p.name AS product_name,
         p.stock_quantity,
         p.purchase_cost_paise,
         COALESCE(SUM(CASE WHEN s.status = 'completed' AND s.sale_date >= ?1 AND s.sale_date <= ?2 THEN si.quantity ELSE 0 END), 0) AS units_sold
       FROM products p
       LEFT JOIN sale_items si ON si.product_id = p.id
       LEFT JOIN sales s ON s.id = si.sale_id
       WHERE p.is_archived = 0
       GROUP BY p.id
       HAVING units_sold <= 2 AND p.stock_quantity > 0
       ORDER BY units_sold ASC, p.stock_quantity DESC
       LIMIT 25`,
    )
      .bind(from, to)
      .all(),
    c.env.DB.prepare(
      `SELECT
         p.id, p.sku, p.name, c.name AS category_name, p.stock_quantity,
         p.purchase_cost_paise, p.selling_price_paise,
         (CASE WHEN p.stock_quantity > 0 THEN p.stock_quantity * p.purchase_cost_paise ELSE 0 END) AS cost_value_paise,
         (CASE WHEN p.stock_quantity > 0 THEN p.stock_quantity * p.selling_price_paise ELSE 0 END) AS retail_value_paise
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       WHERE p.is_archived = 0
       ORDER BY cost_value_paise DESC`,
    ).all(),
    c.env.DB.prepare(
      `SELECT category, COUNT(*) AS count, COALESCE(SUM(amount_paise), 0) AS total_paise
       FROM expenses
       WHERE expense_date >= ?1 AND expense_date <= ?2
       GROUP BY category
       ORDER BY total_paise DESC`,
    )
      .bind(from, to)
      .all<{ category: string; count: number; total_paise: number }>(),
    c.env.DB.prepare(
      `SELECT
         p.id, p.purchase_number, s.name AS supplier_name, p.status, p.payment_status,
         p.total_paise, p.paid_paise, p.order_date, p.received_at
       FROM purchases p
       INNER JOIN suppliers s ON s.id = p.supplier_id
       WHERE p.order_date >= ?1 AND p.order_date <= ?2
       ORDER BY p.order_date DESC, p.id DESC`,
    )
      .bind(from, to)
      .all(),
    c.env.DB.prepare(
      `SELECT
         payment_method,
         COUNT(*) AS count,
         COALESCE(SUM(total_paise), 0) AS total_paise
       FROM sales
       WHERE status = 'completed' AND sale_date >= ?1 AND sale_date <= ?2
       GROUP BY payment_method
       ORDER BY total_paise DESC`,
    )
      .bind(from, to)
      .all(),
  ]);

  const totalExpensesPaise = expensesRes.results.reduce((acc, r) => acc + r.total_paise, 0);
  const revenuePaise = pnlRow?.revenue_paise ?? 0;
  const cogsPaise = pnlRow?.cogs_paise ?? 0;
  const grossProfitPaise = revenuePaise - cogsPaise;
  const netProfitPaise = grossProfitPaise - totalExpensesPaise;

  return c.json({
    range: { from, to, granularity },
    pnl: {
      completed_orders: pnlRow?.completed_orders ?? 0,
      gross_sales_paise: pnlRow?.gross_sales_paise ?? 0,
      discounts_paise: pnlRow?.discounts_paise ?? 0,
      revenue_paise: revenuePaise,
      tax_paise: pnlRow?.tax_paise ?? 0,
      total_billed_paise: pnlRow?.total_billed_paise ?? 0,
      collected_paise: pnlRow?.collected_paise ?? 0,
      cogs_paise: cogsPaise,
      gross_profit_paise: grossProfitPaise,
      operating_expenses_paise: totalExpensesPaise,
      net_profit_paise: netProfitPaise,
      refunded_count: refundedRow?.cancelled_or_refunded_count ?? 0,
      refunded_paise: refundedRow?.cancelled_or_refunded_paise ?? 0,
    },
    sales_series: salesSeriesRes.results,
    product_sales: productSalesRes.results,
    best_selling: productSalesRes.results.slice(0, 10),
    slow_moving: slowMovingRes.results,
    inventory_valuation: valuationRes.results,
    expense_breakdown: expensesRes.results,
    purchases_report: purchasesRes.results,
    payment_breakdown: paymentBreakdownRes.results,
  });
});
