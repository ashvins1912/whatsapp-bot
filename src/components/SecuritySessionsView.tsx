import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, Lock, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { ApiError, api, type SecurityOverviewResponse } from '../lib/api';

export function SecuritySessionsView() {
  const [data, setData] = useState<SecurityOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [revoking, setRevoking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getSecurityOverview();
      setData(res);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to load security overview.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  async function handleRevokeOthers() {
    setRevoking(true);
    setNotice(null);
    setError(null);
    try {
      const res = await api.revokeOtherSessions();
      setNotice(
        res.revoked_count > 0
          ? `Revoked ${res.revoked_count} other active session(s).`
          : 'No other active sessions found.'
      );
      await loadOverview();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Failed to revoke other sessions.');
      }
    } finally {
      setRevoking(false);
    }
  }

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="h-36 rounded-xl border border-slate-200 bg-white animate-pulse" />
        <div className="h-56 rounded-xl border border-slate-200 bg-white animate-pulse" />
      </div>
    );
  }

  const posture = data?.posture;

  return (
    <div className="space-y-6">
      {/* Cryptographic & Connection Protections */}
      <section aria-label="Security protections summary" className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-emerald-600" aria-hidden="true" />
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                Data, Session &amp; Database Security Controls
              </h2>
              <p className="text-sm text-slate-600">
                Active cryptographic and transport safeguards protecting your workspace credentials and database rows.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadOverview}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer self-start sm:self-auto"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>

        {posture && (
          <dl className="mt-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <dt className="text-xs font-medium text-slate-500">Password Hashing</dt>
              <dd className="mt-1 font-mono text-xs font-semibold text-slate-900">
                {posture.password_kdf}
              </dd>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <dt className="text-xs font-medium text-slate-500">At-Rest Prompt Encryption</dt>
              <dd className="mt-1 font-mono text-xs font-semibold text-slate-900">
                {posture.field_encryption}
              </dd>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <dt className="text-xs font-medium text-slate-500">Session Token Lifecycle</dt>
              <dd className="mt-1 font-mono text-xs font-semibold text-slate-900">
                {posture.session_model}
              </dd>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <dt className="text-xs font-medium text-slate-500">Database Connection &amp; TLS</dt>
              <dd className="mt-1 font-mono text-xs font-semibold text-slate-900">
                {posture.db_engine.toUpperCase()} · {posture.db_ssl_active ? 'TLS 1.2+ Verified' : 'Local Embedded WAL'}
              </dd>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <dt className="text-xs font-medium text-slate-500">Brute-Force Defense</dt>
              <dd className="mt-1 font-mono text-xs font-semibold text-slate-900">
                {posture.brute_force_lockout}
              </dd>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <dt className="text-xs font-medium text-slate-500">Transport Layer</dt>
              <dd className="mt-1 font-mono text-xs font-semibold text-slate-900">
                {posture.transport_tls ? 'HTTPS + HSTS + Partitioned Cookies' : 'Local HTTP Strict SameSite'}
              </dd>
            </div>
          </dl>
        )}
      </section>

      {/* Active Revocable Sessions */}
      <section aria-label="Active sessions" className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <KeyRound className="h-5 w-5 text-slate-700" aria-hidden="true" />
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                Active Revocable Sessions
              </h2>
              <p className="text-xs text-slate-600">
                Each session binds a hashed 15-minute JWT ID (jti) and rotating HttpOnly refresh token.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={revoking}
            onClick={handleRevokeOthers}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{revoking ? 'Revoking...' : 'Revoke All Other Sessions'}</span>
          </button>
        </div>

        {error && (
          <div role="alert" className="mx-6 mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="mx-6 mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {notice}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
            <thead className="bg-slate-50 text-xs font-medium text-slate-500">
              <tr>
                <th scope="col" className="py-3 pl-6 pr-3">Session</th>
                <th scope="col" className="py-3 px-3">IP Hash</th>
                <th scope="col" className="py-3 px-3">Client Agent</th>
                <th scope="col" className="py-3 px-3">Last Active</th>
                <th scope="col" className="py-3 pl-3 pr-6 text-right">Expires</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {(data?.active_sessions || []).map((sess) => (
                <tr key={sess.id} className="hover:bg-slate-50">
                  <td className="py-3 pl-6 pr-3 whitespace-nowrap">
                    {sess.is_current ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Current Session</span>
                      </span>
                    ) : (
                      <span className="text-xs text-slate-600">Active Session</span>
                    )}
                  </td>
                  <td className="py-3 px-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                    {sess.ip_fingerprint}
                  </td>
                  <td className="py-3 px-3 text-xs text-slate-700 max-w-xs truncate">
                    {sess.user_agent}
                  </td>
                  <td className="py-3 px-3 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                    {new Date(sess.last_seen_at).toLocaleString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </td>
                  <td className="py-3 pl-3 pr-6 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                    {new Date(sess.expires_at).toLocaleDateString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Security Audit Trail */}
      <section aria-label="Security audit trail" className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-200 flex items-center gap-2.5">
          <Lock className="h-5 w-5 text-slate-700" aria-hidden="true" />
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Security Audit Trail
            </h2>
            <p className="text-xs text-slate-600">
              Immutable server-side record of logins, lockouts, session revocations, and plan mutations.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
            <thead className="bg-slate-50 text-xs font-medium text-slate-500">
              <tr>
                <th scope="col" className="py-3 pl-6 pr-3">Event</th>
                <th scope="col" className="py-3 px-3">Detail</th>
                <th scope="col" className="py-3 px-3">IP Hash</th>
                <th scope="col" className="py-3 pl-3 pr-6 text-right">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {(data?.audit_logs || []).length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-6 py-8 text-center text-xs text-slate-500">
                    Security events will appear here after authentication and workspace actions.
                  </td>
                </tr>
              ) : (
                (data?.audit_logs || []).map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pl-6 pr-3 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                      {ev.event_type}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-slate-600">
                      {ev.detail}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {ev.ip_hash.slice(0, 12)}
                    </td>
                    <td className="py-2.5 pl-3 pr-6 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {new Date(ev.created_at).toLocaleString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
