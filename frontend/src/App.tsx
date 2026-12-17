import { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AppShell, NAV_ITEMS, type NavPageId } from './components/AppShell';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { InventoryPage } from './pages/InventoryPage';
import { SalesPage } from './pages/SalesPage';
import { PurchasesPage } from './pages/PurchasesPage';
import { ExpensesPage } from './pages/ExpensesPage';
import { PartnerRegisterPage } from './pages/PartnerRegisterPage';
import { SuppliersPage } from './pages/SuppliersPage';
import { CustomersPage } from './pages/CustomersPage';
import { ReportsPage } from './pages/ReportsPage';
import { AuditLogsPage } from './pages/AuditLogsPage';
import { SettingsPage } from './pages/SettingsPage';

function AuthenticatedApp() {
  const { user, loading } = useAuth();
  const [activePage, setActivePage] = useState<NavPageId>('dashboard');
  const [globalSearch, setGlobalSearch] = useState('');

  useEffect(() => {
    if (!user) return;
    const allowed = NAV_ITEMS.filter((i) => i.roles.includes(user.role)).map((i) => i.id);
    if (!allowed.includes(activePage)) {
      setActivePage('dashboard');
    }
  }, [user, activePage]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="text-sm font-medium text-slate-500">Verifying secure session...</div>
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  const handleNavigate = (page: NavPageId) => {
    setActivePage(page);
    setGlobalSearch('');
  };

  return (
    <AppShell
      activePage={activePage}
      onNavigate={handleNavigate}
      globalSearch={globalSearch}
      onGlobalSearchChange={setGlobalSearch}
    >
      {activePage === 'dashboard' && <DashboardPage onNavigate={handleNavigate} />}
      {activePage === 'inventory' && <InventoryPage globalSearch={globalSearch} />}
      {activePage === 'sales' && <SalesPage globalSearch={globalSearch} />}
      {activePage === 'purchases' && <PurchasesPage globalSearch={globalSearch} />}
      {activePage === 'expenses' && <ExpensesPage globalSearch={globalSearch} />}
      {activePage === 'partners' && <PartnerRegisterPage globalSearch={globalSearch} />}
      {activePage === 'suppliers' && <SuppliersPage globalSearch={globalSearch} />}
      {activePage === 'customers' && <CustomersPage globalSearch={globalSearch} />}
      {activePage === 'reports' && <ReportsPage />}
      {activePage === 'audit' && <AuditLogsPage globalSearch={globalSearch} />}
      {activePage === 'settings' && <SettingsPage />}
    </AppShell>
  );
}

export function App() {
  return (
    <AuthProvider>
      <AuthenticatedApp />
    </AuthProvider>
  );
}

export default App;
