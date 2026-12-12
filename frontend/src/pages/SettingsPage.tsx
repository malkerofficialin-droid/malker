import { useCallback, useEffect, useState } from 'react';
import { KeyRound, Save, ShieldCheck, Unlock } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { LoadingSkeleton, Modal, StatusBadge } from '../components/UiPrimitives';

interface UserAccount {
  id: number;
  username: string;
  display_name: string;
  role: 'owner' | 'manager' | 'staff';
  is_active: number;
  failed_login_attempts: number;
  locked_until: string | null;
  last_login_at: string | null;
  password_updated_at: string;
}

interface BusinessSettings {
  business_name: string;
  business_address: string;
  business_phone: string;
  business_email: string;
  business_gstin: string;
  default_tax_rate_bps: number;
  invoice_prefix: string;
  allow_admin_negative_stock: boolean;
  equal_access_mode: boolean;
}

export function SettingsPage() {
  const { refreshSession } = useAuth();
  const [business, setBusiness] = useState<BusinessSettings | null>(null);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const [taxPct, setTaxPct] = useState('0');

  // Edit user modal
  const [editUser, setEditUser] = useState<UserAccount | null>(null);
  const [uUsername, setUUsername] = useState('');
  const [uDisplayName, setUDisplayName] = useState('');
  const [uIsActive, setUIsActive] = useState(true);
  const [uNewPassword, setUNewPassword] = useState('');

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ business: BusinessSettings; users: UserAccount[] }>(
        '/api/settings',
      );
      setBusiness(res.business);
      setTaxPct((res.business.default_tax_rate_bps / 100).toString());
      setUsers(res.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load settings');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSaveBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business) return;
    setSaving(true);
    setMessage('');
    setError('');
    try {
      await apiRequest('/api/settings/business', {
        method: 'PUT',
        body: JSON.stringify({
          ...business,
          default_tax_rate_bps: Math.max(0, Math.round((Number(taxPct) || 0) * 100)),
        }),
      });
      setMessage('Business profile & access settings saved.');
      await loadSettings();
      await refreshSession();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const openEditUser = (u: UserAccount) => {
    setEditUser(u);
    setUUsername(u.username);
    setUDisplayName(u.display_name);
    setUIsActive(u.is_active === 1);
    setUNewPassword('');
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editUser) return;
    setSaving(true);
    setMessage('');
    setError('');
    try {
      await apiRequest(`/api/settings/users/${editUser.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          username: uUsername.trim(),
          display_name: uDisplayName.trim(),
          is_active: uIsActive,
          ...(uNewPassword ? { new_password: uNewPassword } : {}),
        }),
      });
      setEditUser(null);
      setMessage(`Updated credentials for ${editUser.role} account.`);
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update account');
    } finally {
      setSaving(false);
    }
  };

  const handleUnlock = async (u: UserAccount) => {
    setSaving(true);
    setError('');
    try {
      await apiRequest(`/api/settings/users/${u.id}`, {
        method: 'PUT',
        body: JSON.stringify({ unlock_account: true }),
      });
      setMessage(`Unlocked ${u.username}.`);
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to unlock account');
    } finally {
      setSaving(false);
    }
  };

  if (loading && !business) return <LoadingSkeleton rows={6} />;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Settings & Access Control
        </h1>
        <p className="text-sm text-slate-500">
          Configure business details and securely manage the 3 internal user accounts
        </p>
      </div>

      {message && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* Access Policy Mode */}
      {business && (
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Account Permission Mode
                </h2>
                <p className="text-xs text-slate-500">
                  {business.equal_access_mode
                    ? 'Equal Full Access is ON — all 3 accounts have identical full access to every module, report, audit log, and setting.'
                    : 'Strict Role-Based Access is ON — Owner has full access, Manager manages operations/reports, Staff is limited to sales & stock view.'}
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                setMessage('');
                setError('');
                const nextMode = !business.equal_access_mode;
                try {
                  await apiRequest('/api/settings/business', {
                    method: 'PUT',
                    body: JSON.stringify({
                      ...business,
                      equal_access_mode: nextMode,
                    }),
                  });
                  setMessage(
                    nextMode
                      ? 'Equal Full Access enabled for all 3 accounts.'
                      : 'Strict Role-Based Access restored.',
                  );
                  await loadSettings();
                  await refreshSession();
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Failed to update access mode');
                } finally {
                  setSaving(false);
                }
              }}
              className={`shrink-0 rounded-lg px-4 py-2 text-xs font-semibold text-white transition-colors disabled:opacity-50 ${
                business.equal_access_mode
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-slate-900 hover:bg-slate-800'
              }`}
            >
              {business.equal_access_mode
                ? 'Equal Full Access: ON (Switch to Role-Based)'
                : 'Equal Full Access: OFF (Enable for All)'}
            </button>
          </div>
        </section>
      )}

      {/* Predefined 3 Accounts */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="mb-4">
          <h2 className="text-base font-semibold text-slate-900">
            Internal User Accounts (3 Predefined Roles)
          </h2>
          <p className="text-xs text-slate-500">
            Passwords are PBKDF2-SHA256 hashed server-side. Changing a password revokes active
            sessions for that account.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {users.map((u) => {
            const isLocked = Boolean(u.locked_until && u.locked_until > new Date().toISOString());
            return (
              <div
                key={u.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50 p-4"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      {u.role}
                    </span>
                    <StatusBadge
                      label={isLocked ? 'Locked' : u.is_active === 1 ? 'Active' : 'Disabled'}
                      variant={isLocked ? 'danger' : u.is_active === 1 ? 'success' : 'neutral'}
                    />
                  </div>
                  <p className="mt-2 text-sm font-bold text-slate-900">{u.display_name}</p>
                  <p className="text-xs text-slate-600">@{u.username}</p>
                  <p className="mt-2 text-[11px] text-slate-400">
                    Last login: {formatDateTime(u.last_login_at)}
                  </p>
                </div>

                <div className="mt-4 flex gap-2">
                  <button
                    type="button"
                    onClick={() => openEditUser(u)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    Update Credentials
                  </button>
                  {isLocked && (
                    <button
                      type="button"
                      onClick={() => void handleUnlock(u)}
                      className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-amber-700"
                    >
                      <Unlock className="h-3.5 w-3.5" />
                      Unlock
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Business Settings */}
      {business && (
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="mb-4 text-base font-semibold text-slate-900">
            Business Profile & Invoice Defaults
          </h2>
          <form onSubmit={handleSaveBusiness} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Business Name *
                </label>
                <input
                  type="text"
                  required
                  value={business.business_name}
                  onChange={(e) => setBusiness({ ...business, business_name: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">GSTIN / Tax ID</label>
                <input
                  type="text"
                  value={business.business_gstin}
                  onChange={(e) => setBusiness({ ...business, business_gstin: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">Phone</label>
                <input
                  type="text"
                  value={business.business_phone}
                  onChange={(e) => setBusiness({ ...business, business_phone: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Email</label>
                <input
                  type="email"
                  value={business.business_email}
                  onChange={(e) => setBusiness({ ...business, business_email: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">Address</label>
              <input
                type="text"
                value={business.business_address}
                onChange={(e) => setBusiness({ ...business, business_address: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Invoice Prefix *
                </label>
                <input
                  type="text"
                  required
                  value={business.invoice_prefix}
                  onChange={(e) => setBusiness({ ...business, invoice_prefix: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Default Tax (%)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="50"
                  value={taxPct}
                  onChange={(e) => setTaxPct(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-5 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                Save Business Settings
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Edit User Credentials Modal */}
      <Modal
        open={editUser !== null}
        onClose={() => setEditUser(null)}
        title={editUser ? `Update ${editUser.role.toUpperCase()} Account` : 'Update Account'}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSaveUser} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700">Username *</label>
            <input
              type="text"
              required
              minLength={3}
              value={uUsername}
              onChange={(e) => setUUsername(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">Display Name *</label>
            <input
              type="text"
              required
              value={uDisplayName}
              onChange={(e) => setUDisplayName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              New Password (leave blank to keep unchanged)
            </label>
            <input
              type="password"
              minLength={8}
              value={uNewPassword}
              onChange={(e) => setUNewPassword(e.target.value)}
              placeholder="Minimum 8 characters"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          {editUser?.role !== 'owner' && (
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={uIsActive}
                onChange={(e) => setUIsActive(e.target.checked)}
              />
              Account is active
            </label>
          )}
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => setEditUser(null)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white"
            >
              {saving ? 'Updating...' : 'Save Credentials'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
