import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { EmptyState, LoadingSkeleton, StatusBadge } from '../components/UiPrimitives';

interface AuditRow {
  id: number;
  user_id: number | null;
  username: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details: string | null;
  ip_address: string | null;
  created_at: string;
}

export function AuditLogsPage({ globalSearch }: { globalSearch: string }) {
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [entityType, setEntityType] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ limit: '200' });
      if (entityType !== 'all') qs.set('entity_type', entityType);
      if (globalSearch.trim()) qs.set('action', globalSearch.trim());
      const res = await apiRequest<{ logs: AuditRow[] }>(`/api/audit-logs?${qs.toString()}`);
      setLogs(res.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load audit logs');
    } finally {
      setLoading(false);
    }
  }, [entityType, globalSearch]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Audit Logs</h1>
          <p className="text-sm text-slate-500">
            Immutable security and operational audit trail (Owner read-only access)
          </p>
        </div>

        <select
          value={entityType}
          onChange={(e) => setEntityType(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700"
        >
          <option value="all">All Entities</option>
          <option value="auth">Authentication</option>
          <option value="product">Products & Stock</option>
          <option value="sale">Sales & Refunds</option>
          <option value="purchase">Purchases</option>
          <option value="expense">Expenses</option>
          <option value="user">User Credentials</option>
          <option value="app_settings">Settings</option>
        </select>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <LoadingSkeleton rows={6} />
      ) : logs.length === 0 ? (
        <EmptyState
          title="No audit events found"
          description="Important logins, stock adjustments, sales, purchases, and user updates appear here."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">User</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Entity</th>
                  <th className="px-4 py-3">Details</th>
                  <th className="px-4 py-3">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((log) => {
                  const isAlert =
                    log.action.includes('FAILED') ||
                    log.action.includes('LOCKED') ||
                    log.action.includes('DELETED') ||
                    log.action.includes('REFUNDED');
                  return (
                    <tr key={log.id} className="hover:bg-slate-50/80">
                      <td className="px-4 py-3 whitespace-nowrap text-slate-500">
                        {formatDateTime(log.created_at)}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-900">
                        {log.username || 'system'}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge label={log.action} variant={isAlert ? 'danger' : 'info'} />
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {log.entity_type}
                        {log.entity_id ? ` #${log.entity_id}` : ''}
                      </td>
                      <td className="max-w-md truncate px-4 py-3 font-mono text-[11px] text-slate-500">
                        {log.details || '—'}
                      </td>
                      <td className="px-4 py-3 text-slate-500">{log.ip_address || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
