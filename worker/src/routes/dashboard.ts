import { Hono } from 'hono';
import type { AppContextEnv } from '../types';
import { requireAuth } from '../middleware/auth';
import { todayIsoDate } from '../lib/validation';

export const dashboardRoutes = new Hono<AppContextEnv>();

dashboardRoutes.use('*', requireAuth);

function resolveDateRange(
  preset: string | undefined,
  fromParam: string | undefined,
  toParam: string | undefined,
): { from: string; to: string; preset: string } {
  const today = todayIsoDate();
  const baseDate = new Date(`${today}T00:00:00Z`);

  if (
    preset === 'custom' &&
    fromParam &&
    toParam &&
    /^\d{4}-\d{2}-\d{2}$/.test(fromParam) &&
    /^\d{4}-\d{2}-\d{2}$/.test(toParam)
  ) {
    return fromParam <= toParam
      ? { from: fromParam, to: toParam, preset: 'custom' }
      : { from: toParam, to: fromParam, preset: 'custom' };
  }

  if (preset === 'today') {
    return { from: today, to: today, preset: 'today' };
  }
  if (preset === 'last_7_days') {
    const start = new Date(baseDate);
    start.setUTCDate(start.getUTCDate() - 6);
    return { from: start.toISOString().slice(0, 10), to: today, preset: 'last_7_days' };
  }
  if (preset === 'this_month') {
    return { from: `${today.slice(0, 7)}-01`, to: today, preset: 'this_month' };
  }

  // Default: last_30_days
  const start = new Date(baseDate);
  start.setUTCDate(start.getUTCDate() - 29);
  return { from: start.toISOString().slice(0, 10), to: today, preset: 'last_30_days' };
}

dashboardRoutes.get('/', async (c) => {
  const user = c.get('user');
  const range = resolveDateRange(
    c.req.query('preset'),
    c.req.query('date_from'),
    c.req.query('date_to'),
  );
  const today = todayIsoDate();
  const monthStart = `${today.slice(0, 7)}-01`;
  const isStaff = user.role === 'staff';

  const inventoryStatsPromise = c.env.DB.prepare(
    `SELECT
       COUNT(*) AS total_products,
       COALESCE(SUM(CASE WHEN stock_quantity > 0 AND stock_quantity <= min_stock_threshold THEN 1 ELSE 0 END), 0) AS low_stock_count,
       COALESCE(SUM(CASE WHEN stock_quantity <= 0 THEN 1 ELSE 0 END), 0) AS out_of_stock_count,
       ${
         isStaff
           ? 'NULL AS inventory_value_paise'
           : 'COALESCE(SUM(CASE WHEN stock_quantity > 0 THEN stock_quantity * purchase_cost_paise ELSE 0 END), 0) AS inventory_value_paise'
       }
     FROM products
     WHERE is_archived = 0`,
  ).first<{
    total_products: number;
    low_stock_count: number;
    out_of_stock_count: number;
    inventory_value_paise: number | null;
  }>();

  const lowStockProductsPromise = c.env.DB.prepare(
    `SELECT p.id, p.sku, p.name, p.stock_quantity, p.min_stock_threshold, c.name AS category_name
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.is_archived = 0 AND p.stock_quantity <= p.min_stock_threshold
     ORDER BY p.stock_quantity ASC, p.name ASC
     LIMIT 10`,
  ).all();

  if (isStaff) {
    const [
      invStats,
      lowStockRes,
      salesTodayRow,
      salesMonthRow,
      recentSalesRes,
      salesSeriesRes,
    ] = await Promise.all([
      inventoryStatsPromise,
      lowStockProductsPromise,
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(total_paise), 0) AS total_paise, COUNT(*) AS count
         FROM sales WHERE status = 'completed' AND sale_date = ?1 AND user_id = ?2`,
      )
        .bind(today, user.id)
        .first<{ total_paise: number; count: number }>(),
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(total_paise), 0) AS total_paise, COUNT(*) AS count
         FROM sales WHERE status = 'completed' AND sale_date >= ?1 AND sale_date <= ?2 AND user_id = ?3`,
      )
        .bind(monthStart, today, user.id)
        .first<{ total_paise: number; count: number }>(),
      c.env.DB.prepare(
        `SELECT id, invoice_number, COALESCE(customer_name, 'Walk-in') AS customer_name,
                total_paise, payment_method, payment_status, status, sale_date, created_at
         FROM sales
         WHERE user_id = ?1
         ORDER BY sale_date DESC, id DESC
         LIMIT 8`,
      )
        .bind(user.id)
        .all(),
      c.env.DB.prepare(
        `SELECT sale_date AS date,
                COALESCE(SUM(total_paise), 0) AS revenue_paise,
                COUNT(*) AS order_count
         FROM sales
         WHERE status = 'completed' AND sale_date >= ?1 AND sale_date <= ?2 AND user_id = ?3
         GROUP BY sale_date
         ORDER BY sale_date ASC`,
      )
        .bind(range.from, range.to, user.id)
        .all(),
    ]);

    return c.json({
      role: user.role,
      range,
      kpis: {
        sales_today_paise: salesTodayRow?.total_paise ?? 0,
        sales_today_count: salesTodayRow?.count ?? 0,
        sales_month_paise: salesMonthRow?.total_paise ?? 0,
        sales_month_count: salesMonthRow?.count ?? 0,
        period_revenue_paise: null,
        period_expenses_paise: null,
        period_purchases_paise: null,
        period_gross_profit_paise: null,
        period_net_profit_paise: null,
        inventory_value_paise: null,
        total_products: invStats?.total_products ?? 0,
        low_stock_count: invStats?.low_stock_count ?? 0,
        out_of_stock_count: invStats?.out_of_stock_count ?? 0,
      },
      low_stock_products: lowStockRes.results,
      recent_sales: recentSalesRes.results,
      recent_expenses: [],
      sales_performance: salesSeriesRes.results,
      monthly_comparison: [],
    });
  }

  // Owner & Manager full financial dashboard
  const sixMonthsAgoDate = new Date(`${today}T00:00:00Z`);
  sixMonthsAgoDate.setUTCMonth(sixMonthsAgoDate.getUTCMonth() - 5);
  const sixMonthsStart = `${sixMonthsAgoDate.toISOString().slice(0, 7)}-01`;

  const [
    invStats,
    lowStockRes,
    salesTodayRow,
    salesMonthRow,
    periodSalesRow,
    periodExpensesRow,
    periodPurchasesRow,
    recentSalesRes,
    recentExpensesRes,
    salesSeriesRes,
    monthlyRevRes,
    monthlyExpRes,
  ] = await Promise.all([
    inventoryStatsPromise,
    lowStockProductsPromise,
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(total_paise), 0) AS total_paise, COUNT(*) AS count
       FROM sales WHERE status = 'completed' AND sale_date = ?1`,
    )
      .bind(today)
      .first<{ total_paise: number; count: number }>(),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(total_paise), 0) AS total_paise, COUNT(*) AS count
       FROM sales WHERE status = 'completed' AND sale_date >= ?1 AND sale_date <= ?2`,
    )
      .bind(monthStart, today)
      .first<{ total_paise: number; count: number }>(),
    c.env.DB.prepare(
      `SELECT
         COALESCE(SUM(subtotal_paise - discount_paise), 0) AS revenue_paise,
         COALESCE(SUM(total_paise), 0) AS billed_paise,
         COALESCE(SUM(cogs_paise), 0) AS cogs_paise,
         COUNT(*) AS order_count
       FROM sales
       WHERE status = 'completed' AND sale_date >= ?1 AND sale_date <= ?2`,
    )
      .bind(range.from, range.to)
      .first<{ revenue_paise: number; billed_paise: number; cogs_paise: number; order_count: number }>(),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(amount_paise), 0) AS total_paise
       FROM expenses
       WHERE expense_date >= ?1 AND expense_date <= ?2`,
    )
      .bind(range.from, range.to)
      .first<{ total_paise: number }>(),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(total_paise), 0) AS total_paise
       FROM purchases
       WHERE status = 'received' AND substr(received_at, 1, 10) >= ?1 AND substr(received_at, 1, 10) <= ?2`,
    )
      .bind(range.from, range.to)
      .first<{ total_paise: number }>(),
    c.env.DB.prepare(
      `SELECT s.id, s.invoice_number, COALESCE(cu.name, s.customer_name, 'Walk-in') AS customer_name,
              s.total_paise, s.payment_method, s.payment_status, s.status, s.sale_date, u.display_name AS cashier_name
       FROM sales s
       LEFT JOIN customers cu ON cu.id = s.customer_id
       INNER JOIN users u ON u.id = s.user_id
       ORDER BY s.sale_date DESC, s.id DESC
       LIMIT 8`,
    ).all(),
    c.env.DB.prepare(
      `SELECT e.id, e.title, e.category, e.amount_paise, e.expense_date, e.payment_method, u.display_name AS recorded_by_name
       FROM expenses e
       INNER JOIN users u ON u.id = e.recorded_by
       ORDER BY e.expense_date DESC, e.id DESC
       LIMIT 8`,
    ).all(),
    c.env.DB.prepare(
      `SELECT sale_date AS date,
              COALESCE(SUM(subtotal_paise - discount_paise), 0) AS revenue_paise,
              COALESCE(SUM(subtotal_paise - discount_paise - cogs_paise), 0) AS gross_profit_paise,
              COUNT(*) AS order_count
       FROM sales
       WHERE status = 'completed' AND sale_date >= ?1 AND sale_date <= ?2
       GROUP BY sale_date
       ORDER BY sale_date ASC`,
    )
      .bind(range.from, range.to)
      .all(),
    c.env.DB.prepare(
      `SELECT substr(sale_date, 1, 7) AS month,
              COALESCE(SUM(subtotal_paise - discount_paise), 0) AS revenue_paise,
              COALESCE(SUM(cogs_paise), 0) AS cogs_paise
       FROM sales
       WHERE status = 'completed' AND sale_date >= ?1
       GROUP BY substr(sale_date, 1, 7)
       ORDER BY month ASC`,
    )
      .bind(sixMonthsStart)
      .all<{ month: string; revenue_paise: number; cogs_paise: number }>(),
    c.env.DB.prepare(
      `SELECT substr(expense_date, 1, 7) AS month,
              COALESCE(SUM(amount_paise), 0) AS expenses_paise
       FROM expenses
       WHERE expense_date >= ?1
       GROUP BY substr(expense_date, 1, 7)
       ORDER BY month ASC`,
    )
      .bind(sixMonthsStart)
      .all<{ month: string; expenses_paise: number }>(),
  ]);

  const periodRevenue = periodSalesRow?.revenue_paise ?? 0;
  const periodCogs = periodSalesRow?.cogs_paise ?? 0;
  const periodExpenses = periodExpensesRow?.total_paise ?? 0;
  const periodGrossProfit = periodRevenue - periodCogs;
  const periodNetProfit = periodGrossProfit - periodExpenses;

  // Merge monthly revenue vs expenses cleanly
  const monthMap = new Map<
    string,
    { month: string; revenue_paise: number; expenses_paise: number; net_profit_paise: number }
  >();
  for (const r of monthlyRevRes.results) {
    monthMap.set(r.month, {
      month: r.month,
      revenue_paise: r.revenue_paise,
      expenses_paise: 0,
      net_profit_paise: r.revenue_paise - r.cogs_paise,
    });
  }
  for (const e of monthlyExpRes.results) {
    const existing = monthMap.get(e.month) ?? {
      month: e.month,
      revenue_paise: 0,
      expenses_paise: 0,
      net_profit_paise: 0,
    };
    existing.expenses_paise = e.expenses_paise;
    existing.net_profit_paise -= e.expenses_paise;
    monthMap.set(e.month, existing);
  }
  const monthlyComparison = Array.from(monthMap.values()).sort((a, b) =>
    a.month.localeCompare(b.month),
  );

  return c.json({
    role: user.role,
    range,
    kpis: {
      sales_today_paise: salesTodayRow?.total_paise ?? 0,
      sales_today_count: salesTodayRow?.count ?? 0,
      sales_month_paise: salesMonthRow?.total_paise ?? 0,
      sales_month_count: salesMonthRow?.count ?? 0,
      period_revenue_paise: periodRevenue,
      period_billed_paise: periodSalesRow?.billed_paise ?? 0,
      period_cogs_paise: periodCogs,
      period_expenses_paise: periodExpenses,
      period_purchases_paise: periodPurchasesRow?.total_paise ?? 0,
      period_gross_profit_paise: periodGrossProfit,
      period_net_profit_paise: periodNetProfit,
      inventory_value_paise: invStats?.inventory_value_paise ?? 0,
      total_products: invStats?.total_products ?? 0,
      low_stock_count: invStats?.low_stock_count ?? 0,
      out_of_stock_count: invStats?.out_of_stock_count ?? 0,
    },
    low_stock_products: lowStockRes.results,
    recent_sales: recentSalesRes.results,
    recent_expenses: recentExpensesRes.results,
    sales_performance: salesSeriesRes.results,
    monthly_comparison: monthlyComparison,
  });
});
