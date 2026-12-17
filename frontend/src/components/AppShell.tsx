import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Bell,
  Boxes,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  CreditCard,
  Handshake,
  LayoutDashboard,
  LogOut,
  Menu,
  PackagePlus,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Truck,
  Users,
  X,
} from 'lucide-react';
import type { Role } from '@bizops/shared';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';

export type NavPageId =
  | 'dashboard'
  | 'inventory'
  | 'sales'
  | 'purchases'
  | 'expenses'
  | 'partners'
  | 'suppliers'
  | 'customers'
  | 'reports'
  | 'audit'
  | 'settings';

interface NavItem {
  id: NavPageId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: Role[];
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: ['owner', 'manager', 'staff'] },
  { id: 'inventory', label: 'Inventory', icon: Boxes, roles: ['owner', 'manager', 'staff'] },
  { id: 'sales', label: 'Sales', icon: ShoppingBag, roles: ['owner', 'manager', 'staff'] },
  { id: 'purchases', label: 'Purchases', icon: PackagePlus, roles: ['owner', 'manager'] },
  { id: 'expenses', label: 'Expenses', icon: CreditCard, roles: ['owner', 'manager'] },
  { id: 'partners', label: 'Partner Register', icon: Handshake, roles: ['owner', 'manager'] },
  { id: 'suppliers', label: 'Suppliers', icon: Truck, roles: ['owner', 'manager'] },
  { id: 'customers', label: 'Customers', icon: Users, roles: ['owner', 'manager', 'staff'] },
  { id: 'reports', label: 'Reports', icon: BarChart3, roles: ['owner', 'manager'] },
  { id: 'audit', label: 'Audit Logs', icon: ClipboardList, roles: ['owner'] },
  { id: 'settings', label: 'Settings', icon: Settings, roles: ['owner'] },
];

interface LowStockAlertItem {
  id: number;
  sku: string;
  name: string;
  stock_quantity: number;
  min_stock_threshold: number;
}

export function AppShell({
  activePage,
  onNavigate,
  globalSearch,
  onGlobalSearchChange,
  children,
}: {
  activePage: NavPageId;
  onNavigate: (page: NavPageId) => void;
  globalSearch: string;
  onGlobalSearchChange: (q: string) => void;
  children: React.ReactNode;
}) {
  const { user, logout } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [lowStockItems, setLowStockItems] = useState<LowStockAlertItem[]>([]);

  useEffect(() => {
    let active = true;
    apiRequest<{ products: LowStockAlertItem[] }>('/api/products?stock_status=low_stock')
      .then((res) => {
        if (active) setLowStockItems(res.products ?? []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activePage]);

  if (!user) return null;

  const visibleNav = NAV_ITEMS.filter((item) => item.roles.includes(user.role));
  const roleBadgeColor =
    user.role === 'owner'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
      : user.role === 'manager'
        ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
        : 'bg-amber-500/15 text-amber-300 border-amber-500/30';

  const handleSelectNav = (id: NavPageId) => {
    onNavigate(id);
    setMobileOpen(false);
  };

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Mobile Overlay */}
      {mobileOpen && (
        <div
          className="no-print fixed inset-0 z-40 bg-slate-900/60 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`no-print fixed inset-y-0 left-0 z-50 flex flex-col bg-slate-950 text-slate-200 transition-all duration-200 lg:static ${
          collapsed ? 'w-20' : 'w-64'
        } ${mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-800 px-4">
          <div className="flex items-center gap-2.5 overflow-hidden">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white shadow-sm">
              <ShieldCheck className="h-5 w-5" />
            </div>
            {!collapsed && (
              <div className="min-w-0">
                <p className="truncate text-sm font-bold tracking-tight text-white">BizOps</p>
                <p className="truncate text-[11px] text-slate-400">Internal ERP</p>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="hidden rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white lg:inline-flex"
            aria-label="Toggle sidebar"
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectNav(item.id)}
                title={collapsed ? item.label : undefined}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                } ${collapsed ? 'justify-center px-2' : ''}`}
              >
                <Icon className="h-4.5 w-4.5 shrink-0" />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 p-3">
          {!collapsed && (
            <div className="mb-3 rounded-lg bg-slate-900 p-3">
              <p className="truncate text-xs font-semibold text-white">{user.display_name}</p>
              <p className="truncate text-[11px] text-slate-400">@{user.username}</p>
              <span
                className={`mt-2 inline-block rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${roleBadgeColor}`}
              >
                {user.equal_access_mode
                  ? `${user.account_role ?? user.role} · full access`
                  : user.role}
              </span>
            </div>
          )}
          <button
            type="button"
            onClick={() => void logout()}
            className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-rose-300 hover:bg-rose-950/50 hover:text-rose-200 ${
              collapsed ? 'justify-center px-2' : ''
            }`}
            title="Sign out"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            {!collapsed && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-xs sm:px-6">
          <div className="flex flex-1 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="relative w-full max-w-md">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={globalSearch}
                onChange={(e) => onGlobalSearchChange(e.target.value)}
                placeholder="Quick filter in active module..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-9 text-sm text-slate-800 placeholder:text-slate-400 focus:border-slate-400 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="relative">
              <button
                type="button"
                onClick={() => setAlertsOpen((v) => !v)}
                className="relative rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50"
                aria-label="Low stock alerts"
              >
                <Bell className="h-4.5 w-4.5" />
                {lowStockItems.length > 0 && (
                  <span className="absolute -top-1 -right-1 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-white">
                    {lowStockItems.length}
                  </span>
                )}
              </button>
              {alertsOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-xl border border-slate-200 bg-white p-3 shadow-xl">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <span className="text-xs font-semibold text-slate-900">
                      Low Stock Alerts ({lowStockItems.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setAlertsOpen(false);
                        onNavigate('inventory');
                      }}
                      className="text-xs font-medium text-emerald-700 hover:underline"
                    >
                      View Inventory
                    </button>
                  </div>
                  <div className="mt-2 max-h-60 space-y-1.5 overflow-y-auto">
                    {lowStockItems.length === 0 ? (
                      <p className="py-4 text-center text-xs text-slate-500">
                        All active products are well stocked.
                      </p>
                    ) : (
                      lowStockItems.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between rounded-lg bg-amber-50/70 px-2.5 py-2 text-xs"
                        >
                          <div className="min-w-0 pr-2">
                            <p className="truncate font-medium text-slate-900">{item.name}</p>
                            <p className="text-[11px] text-slate-500">{item.sku}</p>
                          </div>
                          <span className="shrink-0 font-semibold text-amber-700">
                            {item.stock_quantity} / {item.min_stock_threshold}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="hidden text-right sm:block">
              <p className="text-xs font-semibold text-slate-900">{user.display_name}</p>
              <p className="text-[11px] capitalize text-slate-500">
                {user.equal_access_mode ? 'Full Access' : `${user.role} Access`}
              </p>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
