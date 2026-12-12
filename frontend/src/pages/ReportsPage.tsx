import { useCallback, useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest } from '../lib/api';
import {
  downloadCsv,
  downloadTablePdf,
  formatInr,
  formatInrPlain,
  todayIsoDate,
} from '../lib/format';
import { LoadingSkeleton, StatCard, StatusBadge } from '../components/UiPrimitives';

interface ReportsResponse {
  range: { from: string; to: string; granularity: string };
  pnl: {
    completed_orders: number;
    gross_sales_paise: number;
    discounts_paise: number;
    revenue_paise: number;
    tax_paise: number;
    total_billed_paise: number;
    collected_paise: number;
    cogs_paise: number;
    gross_profit_paise: number;
    operating_expenses_paise: number;
    net_profit_paise: number;
    refunded_count: number;
    refunded_paise: number;
  };
  sales_series: Array<{
    period: string;
    orders: number;
    revenue_paise: number;
    cogs_paise: number;
    gross_profit_paise: number;
    total_billed_paise: number;
  }>;
  product_sales: Array<{
    product_id: number;
    sku: string;
    product_name: string;
    stock_quantity: number;
    units_sold: number;
    revenue_paise: number;
    cogs_paise: number;
    gross_profit_paise: number;
  }>;
  best_selling: Array<{ product_id: number; product_name: string; units_sold: number; revenue_paise: number }>;
  slow_moving: Array<{
    product_id: number;
    sku: string;
    product_name: string;
    stock_quantity: number;
    units_sold: number;
  }>;
  inventory_valuation: Array<{
    id: number;
    sku: string;
    name: string;
    category_name: string | null;
    stock_quantity: number;
    purchase_cost_paise: number;
    selling_price_paise: number;
    cost_value_paise: number;
    retail_value_paise: number;
  }>;
  expense_breakdown: Array<{ category: string; count: number; total_paise: number }>;
  purchases_report: Array<{
    id: number;
    purchase_number: string;
    supplier_name: string;
    status: string;
    payment_status: string;
    total_paise: number;
    paid_paise: number;
    order_date: string;
  }>;
  payment_breakdown: Array<{ payment_method: string; count: number; total_paise: number }>;
}

const PIE_COLORS = ['#059669', '#0284c7', '#d97706', '#64748b'];

export function ReportsPage() {
  const today = todayIsoDate();
  const [dateFrom, setDateFrom] = useState(`${today.slice(0, 7)}-01`);
  const [dateTo, setDateTo] = useState(today);
  const [granularity, setGranularity] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>(
    'daily',
  );
  const [tab, setTab] = useState<
    'sales' | 'products' | 'valuation' | 'expenses' | 'purchases'
  >('sales');
  const [data, setData] = useState<ReportsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadReports = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        date_from: dateFrom,
        date_to: dateTo,
        granularity,
      });
      const res = await apiRequest<ReportsResponse>(`/api/reports/overview?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load reports');
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo, granularity]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const exportActiveTab = (format: 'csv' | 'pdf') => {
    if (!data) return;
    const sub = `Period: ${data.range.from} to ${data.range.to}`;
    let title = 'Report';
    let headers: string[] = [];
    let rows: Array<Array<string | number>> = [];

    if (tab === 'sales') {
      title = `Sales & Gross Profit Report (${granularity})`;
      headers = ['Period', 'Orders', 'Revenue (INR)', 'COGS (INR)', 'Gross Profit (INR)', 'Total Billed (INR)'];
      rows = data.sales_series.map((s) => [
        s.period,
        s.orders,
        formatInrPlain(s.revenue_paise),
        formatInrPlain(s.cogs_paise),
        formatInrPlain(s.gross_profit_paise),
        formatInrPlain(s.total_billed_paise),
      ]);
    } else if (tab === 'products') {
      title = 'Product-Wise Sales Report';
      headers = ['SKU', 'Product', 'Units Sold', 'Revenue (INR)', 'COGS (INR)', 'Gross Profit (INR)'];
      rows = data.product_sales.map((p) => [
        p.sku,
        p.product_name,
        p.units_sold,
        formatInrPlain(p.revenue_paise),
        formatInrPlain(p.cogs_paise),
        formatInrPlain(p.gross_profit_paise),
      ]);
    } else if (tab === 'valuation') {
      title = 'Inventory Valuation Report';
      headers = ['SKU', 'Product', 'Stock', 'Unit Cost (INR)', 'Cost Value (INR)', 'Retail Value (INR)'];
      rows = data.inventory_valuation.map((v) => [
        v.sku,
        v.name,
        v.stock_quantity,
        formatInrPlain(v.purchase_cost_paise),
        formatInrPlain(v.cost_value_paise),
        formatInrPlain(v.retail_value_paise),
      ]);
    } else if (tab === 'expenses') {
      title = 'Operating Expenses Breakdown';
      headers = ['Category', 'Count', 'Total (INR)'];
      rows = data.expense_breakdown.map((e) => [
        e.category,
        e.count,
        formatInrPlain(e.total_paise),
      ]);
    } else {
      title = 'Purchase Orders Report';
      headers = ['PO #', 'Date', 'Supplier', 'Status', 'Payment', 'Total (INR)', 'Paid (INR)'];
      rows = data.purchases_report.map((p) => [
        p.purchase_number,
        p.order_date,
        p.supplier_name,
        p.status,
        p.payment_status,
        formatInrPlain(p.total_paise),
        formatInrPlain(p.paid_paise),
      ]);
    }

    const baseName = `${tab}-report-${data.range.from}-to-${data.range.to}`;
    if (format === 'csv') {
      downloadCsv(`${baseName}.csv`, headers, rows);
    } else {
      downloadTablePdf(title, sub, headers, rows, `${baseName}.pdf`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Reports & Financial Analytics
          </h1>
          <p className="text-sm text-slate-500">
            Profit & Loss calculated strictly from completed sales minus historical COGS and
            operating expenses
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => exportActiveTab('csv')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => exportActiveTab('pdf')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            Export PDF
          </button>
        </div>
      </div>

      {/* Date & Granularity Filter */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-medium text-slate-600">From:</span>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <span className="font-medium text-slate-600">To:</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          />
        </div>
        <select
          value={granularity}
          onChange={(e) =>
            setGranularity(e.target.value as 'daily' | 'weekly' | 'monthly' | 'yearly')
          }
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
        >
          <option value="daily">Daily Sales Report</option>
          <option value="weekly">Weekly Sales Report</option>
          <option value="monthly">Monthly Sales Report</option>
          <option value="yearly">Yearly Sales Report</option>
        </select>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {loading && !data ? (
        <LoadingSkeleton rows={6} />
      ) : (
        data && (
          <>
            {/* P&L Summary */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
              <StatCard
                label="Net Revenue"
                value={formatInr(data.pnl.revenue_paise)}
                subtext={`${data.pnl.completed_orders} orders · ${data.pnl.refunded_count} excluded`}
                icon={<span className="text-sm font-bold">₹</span>}
                tone="positive"
              />
              <StatCard
                label="COGS (Historical Cost)"
                value={formatInr(data.pnl.cogs_paise)}
                subtext="Cost of sold units"
                icon={<span className="text-sm font-bold">C</span>}
                tone="neutral"
              />
              <StatCard
                label="Gross Profit"
                value={formatInr(data.pnl.gross_profit_paise)}
                subtext="Revenue − COGS"
                icon={<span className="text-sm font-bold">GP</span>}
                tone={data.pnl.gross_profit_paise >= 0 ? 'positive' : 'negative'}
              />
              <StatCard
                label="Operating Expenses"
                value={formatInr(data.pnl.operating_expenses_paise)}
                subtext="Excludes unsold stock"
                icon={<span className="text-sm font-bold">EX</span>}
                tone="negative"
              />
              <StatCard
                label="Net Profit"
                value={formatInr(data.pnl.net_profit_paise)}
                subtext="Gross Profit − Expenses"
                icon={<span className="text-sm font-bold">NP</span>}
                tone={data.pnl.net_profit_paise >= 0 ? 'positive' : 'negative'}
              />
            </div>

            {/* Charts */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-2">
                <h2 className="mb-3 text-sm font-semibold text-slate-900">
                  Revenue vs Gross Profit ({granularity})
                </h2>
                <div className="h-60 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={data.sales_series.map((s) => ({
                        period: s.period,
                        revenue: Number((s.revenue_paise / 100).toFixed(2)),
                        grossProfit: Number((s.gross_profit_paise / 100).toFixed(2)),
                      }))}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="period" tick={{ fontSize: 11 }} stroke="#64748b" />
                      <YAxis tick={{ fontSize: 11 }} stroke="#64748b" />
                      <Tooltip formatter={(val: number) => `₹${val.toLocaleString('en-IN')}`} />
                      <Bar dataKey="revenue" name="Revenue" fill="#059669" radius={[4, 4, 0, 0]} />
                      <Bar
                        dataKey="grossProfit"
                        name="Gross Profit"
                        fill="#0f172a"
                        radius={[4, 4, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <h2 className="mb-3 text-sm font-semibold text-slate-900">
                  Payment Method Breakdown
                </h2>
                <div className="h-60 w-full">
                  {data.payment_breakdown.length === 0 ? (
                    <div className="flex h-full items-center justify-center text-xs text-slate-400">
                      No payments in range
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={data.payment_breakdown.map((p) => ({
                            name: p.payment_method.toUpperCase(),
                            value: Number((p.total_paise / 100).toFixed(2)),
                          }))}
                          dataKey="value"
                          nameKey="name"
                          outerRadius={80}
                          label
                        >
                          {data.payment_breakdown.map((_, idx) => (
                            <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip formatter={(val: number) => `₹${val.toLocaleString('en-IN')}`} />
                      </PieChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </div>
            </div>

            {/* Tabs */}
            <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
              <div className="flex flex-wrap gap-1 border-b border-slate-200 px-4 pt-3">
                {[
                  { id: 'sales', label: 'Sales & Profit Series' },
                  { id: 'products', label: 'Product Sales & Slow Movers' },
                  { id: 'valuation', label: 'Inventory Valuation' },
                  { id: 'expenses', label: 'Expense Breakdown' },
                  { id: 'purchases', label: 'Purchase Orders' },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id as typeof tab)}
                    className={`border-b-2 px-3 py-2 text-xs font-semibold transition-colors ${
                      tab === t.id
                        ? 'border-slate-900 text-slate-900'
                        : 'border-transparent text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="overflow-x-auto p-4">
                {tab === 'sales' && (
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2">Period</th>
                        <th className="py-2 text-right">Orders</th>
                        <th className="py-2 text-right">Revenue</th>
                        <th className="py-2 text-right">COGS</th>
                        <th className="py-2 text-right">Gross Profit</th>
                        <th className="py-2 text-right">Total Billed</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.sales_series.map((s) => (
                        <tr key={s.period}>
                          <td className="py-2 font-medium text-slate-900">{s.period}</td>
                          <td className="py-2 text-right">{s.orders}</td>
                          <td className="py-2 text-right">{formatInr(s.revenue_paise)}</td>
                          <td className="py-2 text-right">{formatInr(s.cogs_paise)}</td>
                          <td className="py-2 text-right font-semibold text-emerald-700">
                            {formatInr(s.gross_profit_paise)}
                          </td>
                          <td className="py-2 text-right">{formatInr(s.total_billed_paise)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {tab === 'products' && (
                  <div className="space-y-6">
                    <div>
                      <h3 className="mb-2 text-xs font-semibold uppercase text-slate-600">
                        Product-Wise Sales (Best Selling First)
                      </h3>
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500">
                            <th className="py-2">Product</th>
                            <th className="py-2 text-right">Units Sold</th>
                            <th className="py-2 text-right">Revenue</th>
                            <th className="py-2 text-right">COGS</th>
                            <th className="py-2 text-right">Gross Profit</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {data.product_sales.map((p) => (
                            <tr key={p.product_id}>
                              <td className="py-2 font-medium text-slate-900">
                                {p.product_name} <span className="text-slate-400">({p.sku})</span>
                              </td>
                              <td className="py-2 text-right font-semibold">{p.units_sold}</td>
                              <td className="py-2 text-right">{formatInr(p.revenue_paise)}</td>
                              <td className="py-2 text-right">{formatInr(p.cogs_paise)}</td>
                              <td className="py-2 text-right font-semibold text-emerald-700">
                                {formatInr(p.gross_profit_paise)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div>
                      <h3 className="mb-2 text-xs font-semibold uppercase text-amber-700">
                        Slow-Moving Stock (≤ 2 units sold in period)
                      </h3>
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500">
                            <th className="py-2">SKU</th>
                            <th className="py-2">Product</th>
                            <th className="py-2 text-right">On Hand</th>
                            <th className="py-2 text-right">Units Sold</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {data.slow_moving.map((p) => (
                            <tr key={p.product_id}>
                              <td className="py-2 text-slate-500">{p.sku}</td>
                              <td className="py-2 font-medium text-slate-900">{p.product_name}</td>
                              <td className="py-2 text-right">{p.stock_quantity}</td>
                              <td className="py-2 text-right">{p.units_sold}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {tab === 'valuation' && (
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2">SKU</th>
                        <th className="py-2">Product</th>
                        <th className="py-2 text-right">Stock</th>
                        <th className="py-2 text-right">Unit Cost</th>
                        <th className="py-2 text-right">Cost Value</th>
                        <th className="py-2 text-right">Retail Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.inventory_valuation.map((v) => (
                        <tr key={v.id}>
                          <td className="py-2 text-slate-500">{v.sku}</td>
                          <td className="py-2 font-medium text-slate-900">{v.name}</td>
                          <td className="py-2 text-right">{v.stock_quantity}</td>
                          <td className="py-2 text-right">{formatInr(v.purchase_cost_paise)}</td>
                          <td className="py-2 text-right font-semibold">
                            {formatInr(v.cost_value_paise)}
                          </td>
                          <td className="py-2 text-right text-emerald-700">
                            {formatInr(v.retail_value_paise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {tab === 'expenses' && (
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2">Category</th>
                        <th className="py-2 text-right">Entries</th>
                        <th className="py-2 text-right">Total Expense</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.expense_breakdown.map((e) => (
                        <tr key={e.category}>
                          <td className="py-2 font-medium text-slate-900">{e.category}</td>
                          <td className="py-2 text-right">{e.count}</td>
                          <td className="py-2 text-right font-semibold text-rose-700">
                            {formatInr(e.total_paise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {tab === 'purchases' && (
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2">PO #</th>
                        <th className="py-2">Date</th>
                        <th className="py-2">Supplier</th>
                        <th className="py-2">Status</th>
                        <th className="py-2 text-right">Total</th>
                        <th className="py-2 text-right">Paid</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.purchases_report.map((po) => (
                        <tr key={po.id}>
                          <td className="py-2 font-medium text-slate-900">{po.purchase_number}</td>
                          <td className="py-2 text-slate-500">{po.order_date}</td>
                          <td className="py-2">{po.supplier_name}</td>
                          <td className="py-2">
                            <StatusBadge
                              label={po.status}
                              variant={po.status === 'received' ? 'success' : 'warning'}
                            />
                          </td>
                          <td className="py-2 text-right font-semibold">
                            {formatInr(po.total_paise)}
                          </td>
                          <td className="py-2 text-right">{formatInr(po.paid_paise)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </>
        )
      )}
    </div>
  );
}
