import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, Lock, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { ApiError, api, type SecurityOverviewResponse } from '../lib/api';
import { useLocale } from '../lib/LocaleContext';
import { DbSslManagerCard } from './DbSslManagerCard';
import { PrivacyEncryptionPanel } from './PrivacyEncryptionPanel';

const FRIENDLY_EVENT_LABELS: Record<string, string> = {
  LOGIN_SUCCESS: 'Signed In',
  LOGIN_FAILED_LOCKED: 'Sign-In Temporarily Locked',
  REGISTER_SUCCESS: 'Account Created',
  SUPABASE_AUTH_SYNC: 'Verified Sign-In',
  TOKEN_REUSE_DETECTED: 'Suspicious Token Blocked',
  SESSIONS_REVOKED_OTHERS: 'Other Devices Signed Out',
  DEVICE_CREATED: 'Channel Added',
  DEVICE_DELETED: 'Channel Removed',
  PLAN_UPGRADED: 'Plan Updated',
  PLAN_REQUEST_SUBMITTED: 'Plan Upgrade Requested',
  PLAN_REQUEST_APPROVED: 'Plan Request Approved',
  PLAN_REQUEST_REJECTED: 'Plan Request Declined',
  ADMIN_CLAIMED: 'Admin Setup Completed',
  DB_SSL_CERT_ADDED: 'Database Certificate Added',
  DB_SSL_CERT_REMOVED: 'Database Certificate Removed',
  DB_SSL_POLICY_UPDATED: 'Database SSL Level Updated',
  DB_SSL_FOLDER_RESCANNED: 'Certificate Folder Rescanned',
};

function formatFriendlyDeviceAgent(ua: string): string {
  const lower = ua.toLowerCase();
  if (lower.includes('iphone') || lower.includes('ipad')) return 'iPhone / iPad Browser';
  if (lower.includes('android')) return 'Android Phone / Tablet';
  if (lower.includes('macintosh') || lower.includes('mac os')) return 'Mac Browser';
  if (lower.includes('windows')) return 'Windows Browser';
  if (lower.includes('linux')) return 'Linux / Desktop Browser';
  return 'Web Browser';
}

interface SecuritySessionsViewProps {
  isAdmin?: boolean;
}

export function SecuritySessionsView({ isAdmin = false }: SecuritySessionsViewProps) {
  const { t } = useLocale();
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
        setError('Unable to load account protection details.');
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
          ? `Signed out ${res.revoked_count} other device(s).`
          : 'No other devices are currently signed in.'
      );
      await loadOverview();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Could not sign out other devices.');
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
    <div className="space-y-4 sm:space-y-6">
      {/* Account & Data Protection Summary */}
      <section aria-label="Account protection summary" className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-200">
          <div className="flex items-start sm:items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
            <div>
              <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900">
                {t('sec_title')}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600">
                {t('sec_subtitle')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadOverview}
            className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer self-stretch sm:self-auto"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>

        {posture && (
          <dl className="mt-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <dt className="text-xs font-medium text-slate-500">Password Safety</dt>
              <dd className="mt-1 text-xs font-semibold text-slate-900">
                {posture.password_kdf}
              </dd>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <dt className="text-xs font-medium text-slate-500">Connected App Keys</dt>
              <dd className="mt-1 text-xs font-semibold text-slate-900">
                {posture.field_encryption}
              </dd>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <dt className="text-xs font-medium text-slate-500">Sign-In Protection</dt>
              <dd className="mt-1 text-xs font-semibold text-slate-900">
                {posture.session_model}
              </dd>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <dt className="text-xs font-medium text-slate-500">Data Storage</dt>
              <dd className="mt-1 text-xs font-semibold text-slate-900">
                {posture.db_engine} ·{' '}
                {posture.db_ssl_mode === 'verify-full'
                  ? 'Verify Full TLS'
                  : posture.db_ssl_mode === 'verify-ca'
                    ? 'Verify CA TLS'
                    : posture.db_ssl_mode === 'require'
                      ? 'Encrypted TLS'
                      : posture.db_ssl_active
                        ? 'Encrypted Connection'
                        : 'Protected Local Vault'}
                {(posture.db_cert_count ?? 0) > 0
                  ? ` (${posture.db_cert_count} CA cert${posture.db_cert_count === 1 ? '' : 's'})`
                  : ''}
              </dd>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <dt className="text-xs font-medium text-slate-500">Guessing Protection</dt>
              <dd className="mt-1 text-xs font-semibold text-slate-900">
                {posture.brute_force_lockout}
              </dd>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <dt className="text-xs font-medium text-slate-500">Browser Connection</dt>
              <dd className="mt-1 text-xs font-semibold text-slate-900">
                {posture.transport_tls ? 'Private Encrypted HTTPS' : 'Protected Private Connection'}
              </dd>
            </div>
          </dl>
        )}
      </section>

      <PrivacyEncryptionPanel />

      {isAdmin && <DbSslManagerCard />}

      {/* Signed-In Devices */}
      <section aria-label="Signed-in devices" className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-4 sm:px-6 sm:py-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4">
          <div className="flex items-start sm:items-center gap-2.5">
            <KeyRound className="h-5 w-5 text-slate-700 shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
            <div>
              <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900">
                {t('sec_sessions_title')}
              </h2>
              <p className="text-xs text-slate-600">
                Each device uses a private sign-in key that you can disconnect here anytime.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={revoking}
            onClick={handleRevokeOthers}
            className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{revoking ? '...' : t('sec_revoke_others')}</span>
          </button>
        </div>

        {error && (
          <div role="alert" className="mx-4 sm:mx-6 mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="mx-4 sm:mx-6 mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {notice}
          </div>
        )}

        {/* Mobile Sessions List */}
        <ul className="md:hidden divide-y divide-slate-200 bg-white">
          {(data?.active_sessions || []).map((sess) => (
            <li key={sess.id} className="px-4 py-3.5 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 truncate">
                  {formatFriendlyDeviceAgent(sess.user_agent)}
                </span>
                {sess.is_current ? (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 shrink-0">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>This Device</span>
                  </span>
                ) : (
                  <span className="text-xs text-slate-500 shrink-0">Signed In</span>
                )}
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500 tabular-nums">
                <span className="truncate">{sess.ip_fingerprint}</span>
                <span className="shrink-0">
                  {new Date(sess.last_seen_at).toLocaleString('en-US', {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
            </li>
          ))}
        </ul>

        <div className="hidden md:block overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
            <thead className="bg-slate-50 text-xs font-medium text-slate-500">
              <tr>
                <th scope="col" className="py-3 pl-6 pr-3">Status</th>
                <th scope="col" className="py-3 px-3">Device ID</th>
                <th scope="col" className="py-3 px-3">Browser / App</th>
                <th scope="col" className="py-3 px-3">Last Active</th>
                <th scope="col" className="py-3 pl-3 pr-6 text-right">Valid Until</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {(data?.active_sessions || []).map((sess) => (
                <tr key={sess.id} className="hover:bg-slate-50">
                  <td className="py-3 pl-6 pr-3 whitespace-nowrap">
                    {sess.is_current ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>This Device</span>
                      </span>
                    ) : (
                      <span className="text-xs text-slate-600">Signed In</span>
                    )}
                  </td>
                  <td className="py-3 px-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                    {sess.ip_fingerprint}
                  </td>
                  <td className="py-3 px-3 text-xs text-slate-700 max-w-xs truncate">
                    {formatFriendlyDeviceAgent(sess.user_agent)}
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

      {/* Recent Security Activity */}
      <section aria-label="Recent security activity" className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-4 sm:px-6 sm:py-5 border-b border-slate-200 flex items-start sm:items-center gap-2.5">
          <Lock className="h-5 w-5 text-slate-700 shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
          <div>
            <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900">
              {t('sec_audit_title')}
            </h2>
            <p className="text-xs text-slate-600">
              A timeline of recent sign-ins, plan changes, and connected channel updates.
            </p>
          </div>
        </div>

        {/* Mobile Activity List */}
        <ul className="md:hidden divide-y divide-slate-200 bg-white">
          {(data?.audit_logs || []).length === 0 ? (
            <li className="px-4 py-8 text-center text-xs text-slate-500">
              Recent account activity will appear here as you sign in and manage channels.
            </li>
          ) : (
            (data?.audit_logs || []).map((ev) => (
              <li key={ev.id} className="px-4 py-3.5 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 truncate">
                    {FRIENDLY_EVENT_LABELS[ev.event_type] || ev.event_type}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                    {new Date(ev.created_at).toLocaleString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
                <p className="text-xs text-slate-600 break-words">{ev.detail}</p>
              </li>
            ))
          )}
        </ul>

        <div className="hidden md:block overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
            <thead className="bg-slate-50 text-xs font-medium text-slate-500">
              <tr>
                <th scope="col" className="py-3 pl-6 pr-3">Activity</th>
                <th scope="col" className="py-3 px-3">Details</th>
                <th scope="col" className="py-3 px-3">Reference</th>
                <th scope="col" className="py-3 pl-3 pr-6 text-right">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {(data?.audit_logs || []).length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-6 py-8 text-center text-xs text-slate-500">
                    Recent account activity will appear here as you sign in and manage channels.
                  </td>
                </tr>
              ) : (
                (data?.audit_logs || []).map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pl-6 pr-3 text-xs font-semibold text-slate-900 whitespace-nowrap">
                      {FRIENDLY_EVENT_LABELS[ev.event_type] || ev.event_type}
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
