import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  Calendar,
  CreditCard,
  IndianRupee,
  PackagePlus,
  ShoppingBag,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest } from '../lib/api';
import { formatInr, todayIsoDate } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { LoadingSkeleton, StatCard, StatusBadge } from '../components/UiPrimitives';
import type { NavPageId } from '../components/AppShell';

interface DashboardResponse {
  role: string;
  range: { from: string; to: string; preset: string };
  kpis: {
    sales_today_paise: number;
    sales_today_count: number;
    sales_month_paise: number;
    sales_month_count: number;
    period_revenue_paise: number | null;
    period_expenses_paise: number | null;
    period_purchases_paise: number | null;
    period_gross_profit_paise: number | null;
    period_net_profit_paise: number | null;
    inventory_value_paise: number | null;
    total_products: number;
    low_stock_count: number;
    out_of_stock_count: number;
  };
  low_stock_products: Array<{
    id: number;
    sku: string;
    name: string;
    stock_quantity: number;
    min_stock_threshold: number;
    category_name: string | null;
  }>;
  recent_sales: Array<{
    id: number;
    invoice_number: string;
    customer_name: string;
    total_paise: number;
    payment_method: string;
    payment_status: string;
    status: string;
    sale_date: string;
  }>;
  recent_expenses: Array<{
    id: number;
    title: string;
    category: string;
    amount_paise: number;
    expense_date: string;
    payment_method: string;
  }>;
  sales_performance: Array<{
    date: string;
    revenue_paise: number;
    gross_profit_paise?: number;
    order_count: number;
  }>;
  monthly_comparison: Array<{
    month: string;
    revenue_paise: number;
    expenses_paise: number;
    net_profit_paise: number;
  }>;
}

const PRESETS = [
  { id: 'today', label: 'Today' },
  { id: 'last_7_days', label: 'Last 7 days' },
  { id: 'last_30_days', label: 'Last 30 days' },
  { id: 'this_month', label: 'This month' },
  { id: 'custom', label: 'Custom range' },
];

export function DashboardPage({ onNavigate }: { onNavigate: (page: NavPageId) => void }) {
  const { user } = useAuth();
  const [preset, setPreset] = useState('last_30_days');
  const [dateFrom, setDateFrom] = useState(todayIsoDate());
  const [dateTo, setDateTo] = useState(todayIsoDate());
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ preset });
      if (preset === 'custom') {
        qs.set('date_from', dateFrom);
        qs.set('date_to', dateTo);
      }
      const res = await apiRequest<DashboardResponse>(`/api/dashboard?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard');
    } finally {
      setLoading(false);
    }
  }, [preset, dateFrom, dateTo]);

  useEffect(() => {
    void fetchDashboard();
  }, [fetchDashboard]);

  const isStaff = user?.role === 'staff';

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Business Dashboard</h1>
          <p className="text-sm text-slate-500">
            {isStaff
              ? 'Your sales summary and current stock availability'
              : `Live financial & inventory metrics (${data?.range.from ?? ''} to ${data?.range.to ?? ''})`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-white p-1 shadow-xs">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPreset(p.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  preset === p.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {preset === 'custom' && (
            <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5">
              <Calendar className="h-4 w-4 text-slate-400" />
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="text-xs text-slate-700 focus:outline-none"
              />
              <span className="text-xs text-slate-400">to</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="text-xs text-slate-700 focus:outline-none"
              />
            </div>
          )}
        </div>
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
            {/* KPI Grid */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard
                label={isStaff ? 'My Sales Today' : 'Total Sales Today'}
                value={formatInr(data.kpis.sales_today_paise)}
                subtext={`${data.kpis.sales_today_count} completed order(s)`}
                icon={<ShoppingBag className="h-5 w-5" />}
                tone="positive"
              />
              <StatCard
                label={isStaff ? 'My Sales This Month' : 'Total Sales This Month'}
                value={formatInr(data.kpis.sales_month_paise)}
                subtext={`${data.kpis.sales_month_count} completed order(s)`}
                icon={<IndianRupee className="h-5 w-5" />}
                tone="positive"
              />

              {!isStaff && (
                <>
                  <StatCard
                    label="Gross Profit (Period)"
                    value={formatInr(data.kpis.period_gross_profit_paise)}
                    subtext={`Revenue ${formatInr(data.kpis.period_revenue_paise)}`}
                    icon={<TrendingUp className="h-5 w-5" />}
                    tone={
                      (data.kpis.period_gross_profit_paise ?? 0) >= 0 ? 'positive' : 'negative'
                    }
                  />
                  <StatCard
                    label="Net Profit (Period)"
                    value={formatInr(data.kpis.period_net_profit_paise)}
                    subtext={`Expenses ${formatInr(data.kpis.period_expenses_paise)}`}
                    icon={
                      (data.kpis.period_net_profit_paise ?? 0) >= 0 ? (
                        <TrendingUp className="h-5 w-5" />
                      ) : (
                        <TrendingDown className="h-5 w-5" />
                      )
                    }
                    tone={(data.kpis.period_net_profit_paise ?? 0) >= 0 ? 'positive' : 'negative'}
                  />
                  <StatCard
                    label="Total Expenses (Period)"
                    value={formatInr(data.kpis.period_expenses_paise)}
                    subtext="Operating expenses"
                    icon={<CreditCard className="h-5 w-5" />}
                    tone="negative"
                  />
                  <StatCard
                    label="Received Purchases (Period)"
                    value={formatInr(data.kpis.period_purchases_paise)}
                    subtext="Stock-in cost (not expensed)"
                    icon={<PackagePlus className="h-5 w-5" />}
                    tone="neutral"
                  />
                  <StatCard
                    label="Current Inventory Value"
                    value={formatInr(data.kpis.inventory_value_paise)}
                    subtext="At purchase cost"
                    icon={<Boxes className="h-5 w-5" />}
                    tone="neutral"
                  />
                </>
              )}

              <StatCard
                label="Products & Stock Health"
                value={`${data.kpis.total_products} Active`}
                subtext={`${data.kpis.low_stock_count} low stock · ${data.kpis.out_of_stock_count} out of stock`}
                icon={<AlertTriangle className="h-5 w-5" />}
                tone={
                  data.kpis.out_of_stock_count > 0
                    ? 'negative'
                    : data.kpis.low_stock_count > 0
                      ? 'warning'
                      : 'positive'
                }
              />
            </div>

            {/* Charts */}
            <div className={`grid grid-cols-1 gap-6 ${!isStaff ? 'lg:grid-cols-2' : ''}`}>
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">Sales Performance</h2>
                    <p className="text-xs text-slate-500">
                      Daily revenue over selected date filter
                    </p>
                  </div>
                </div>
                <div className="h-64 w-full">
                  {data.sales_performance.length === 0 ? (
                    <div className="flex h-full items-center justify-center text-xs text-slate-400">
                      No completed sales in this period
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart
                        data={data.sales_performance.map((d) => ({
                          date: d.date.slice(5),
                          revenue: Number((d.revenue_paise / 100).toFixed(2)),
                          grossProfit:
                            d.gross_profit_paise !== undefined
                              ? Number((d.gross_profit_paise / 100).toFixed(2))
                              : undefined,
                        }))}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke="#64748b" />
                        <YAxis tick={{ fontSize: 11 }} stroke="#64748b" />
                        <Tooltip formatter={(val: number) => `₹${val.toLocaleString('en-IN')}`} />
                        <Area
                          type="monotone"
                          dataKey="revenue"
                          name="Revenue"
                          stroke="#059669"
                          fill="#10b981"
                          fillOpacity={0.18}
                          strokeWidth={2}
                        />
                        {!isStaff && (
                          <Area
                            type="monotone"
                            dataKey="grossProfit"
                            name="Gross Profit"
                            stroke="#0f172a"
                            fill="#64748b"
                            fillOpacity={0.08}
                            strokeWidth={2}
                          />
                        )}
                      </AreaChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </div>

              {!isStaff && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
                  <div className="mb-4">
                    <h2 className="text-sm font-semibold text-slate-900">
                      Monthly Revenue vs Expenses
                    </h2>
                    <p className="text-xs text-slate-500">Last 6 months comparison</p>
                  </div>
                  <div className="h-64 w-full">
                    {data.monthly_comparison.length === 0 ? (
                      <div className="flex h-full items-center justify-center text-xs text-slate-400">
                        No monthly history available yet
                      </div>
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={data.monthly_comparison.map((m) => ({
                            month: m.month,
                            revenue: Number((m.revenue_paise / 100).toFixed(2)),
                            expenses: Number((m.expenses_paise / 100).toFixed(2)),
                          }))}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                          <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="#64748b" />
                          <YAxis tick={{ fontSize: 11 }} stroke="#64748b" />
                          <Tooltip formatter={(val: number) => `₹${val.toLocaleString('en-IN')}`} />
                          <Legend wrapperStyle={{ fontSize: 12 }} />
                          <Bar dataKey="revenue" name="Revenue" fill="#059669" radius={[4, 4, 0, 0]} />
                          <Bar
                            dataKey="expenses"
                            name="Expenses"
                            fill="#e11d48"
                            radius={[4, 4, 0, 0]}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Bottom Lists */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              {/* Low Stock Products */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900">Low / Out of Stock</h2>
                  <button
                    type="button"
                    onClick={() => onNavigate('inventory')}
                    className="text-xs font-medium text-emerald-700 hover:underline"
                  >
                    Manage
                  </button>
                </div>
                {data.low_stock_products.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-400">
                    All inventory levels are above threshold.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {data.low_stock_products.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0 pr-2">
                          <p className="truncate font-medium text-slate-900">{p.name}</p>
                          <p className="text-[11px] text-slate-500">{p.sku}</p>
                        </div>
                        <StatusBadge
                          label={`${p.stock_quantity} left`}
                          variant={p.stock_quantity <= 0 ? 'danger' : 'warning'}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recent Sales */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900">Recent Sales</h2>
                  <button
                    type="button"
                    onClick={() => onNavigate('sales')}
                    className="text-xs font-medium text-emerald-700 hover:underline"
                  >
                    View all
                  </button>
                </div>
                {data.recent_sales.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-400">No sales recorded yet.</p>
                ) : (
                  <div className="space-y-2">
                    {data.recent_sales.map((s) => (
                      <div
                        key={s.id}
                        className="flex items-center justify-between rounded-lg border border-slate-100 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0 pr-2">
                          <p className="truncate font-semibold text-slate-900">
                            {s.invoice_number}
                          </p>
                          <p className="truncate text-[11px] text-slate-500">
                            {s.customer_name} · {s.sale_date}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="font-semibold text-slate-900">
                            {formatInr(s.total_paise)}
                          </p>
                          <StatusBadge
                            label={s.status === 'completed' ? s.payment_status : s.status}
                            variant={
                              s.status !== 'completed'
                                ? 'danger'
                                : s.payment_status === 'paid'
                                  ? 'success'
                                  : 'warning'
                            }
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recent Expenses (Hidden for Staff) */}
              {!isStaff && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
                  <div className="mb-3 flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-slate-900">Recent Expenses</h2>
                    <button
                      type="button"
                      onClick={() => onNavigate('expenses')}
                      className="text-xs font-medium text-emerald-700 hover:underline"
                    >
                      View all
                    </button>
                  </div>
                  {data.recent_expenses.length === 0 ? (
                    <p className="py-8 text-center text-xs text-slate-400">
                      No expenses recorded yet.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {data.recent_expenses.map((e) => (
                        <div
                          key={e.id}
                          className="flex items-center justify-between rounded-lg border border-slate-100 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0 pr-2">
                            <p className="truncate font-medium text-slate-900">{e.title}</p>
                            <p className="text-[11px] text-slate-500">
                              {e.category} · {e.expense_date}
                            </p>
                          </div>
                          <span className="font-semibold text-rose-700">
                            -{formatInr(e.amount_paise)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        )
      )}
    </div>
  );
}
