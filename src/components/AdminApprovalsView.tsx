import { useCallback, useEffect, useState } from 'react';
import { Check, RefreshCw, ShieldCheck, Users, X } from 'lucide-react';
import {
  ApiError,
  api,
  type AdminTenantItem,
  type PlanRequestItem,
} from '../lib/api';
import { useLocale } from '../lib/LocaleContext';
import { DbSslManagerCard } from './DbSslManagerCard';

interface AdminApprovalsViewProps {
  onApprovalChanged: () => Promise<void>;
}

export function AdminApprovalsView({ onApprovalChanged }: AdminApprovalsViewProps) {
  const { t } = useLocale();
  const [requests, setRequests] = useState<PlanRequestItem[]>([]);
  const [tenants, setTenants] = useState<AdminTenantItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [actingId, setActingId] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAdminOverview();
      setRequests(res.requests);
      setTenants(res.tenants);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to load administrator approval queue.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  async function handleReview(requestId: string, decision: 'approve' | 'reject') {
    setActingId(requestId);
    setError(null);
    const defaultNote =
      decision === 'approve'
        ? 'Approved for free access by administrator.'
        : 'Request declined by administrator.';
    const adminNote = (notesById[requestId] || '').trim() || defaultNote;

    try {
      if (decision === 'approve') {
        await api.approvePlanRequest(requestId, adminNote);
      } else {
        await api.rejectPlanRequest(requestId, adminNote);
      }
      await Promise.all([loadOverview(), onApprovalChanged()]);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Failed to update access request status.');
      }
    } finally {
      setActingId(null);
    }
  }

  const pendingRequests = requests.filter((r) => r.status === 'PENDING');
  const reviewedRequests = requests.filter((r) => r.status !== 'PENDING');

  return (
    <div className="space-y-4 sm:space-y-6">
      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Pending Plan Approval Queue */}
      <section aria-label="Pending plan access requests" className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-4 sm:px-6 sm:py-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
            <div>
              <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900">
                {t('admin_queue_title')}
              </h2>
              <p className="text-xs text-slate-600">
                {t('admin_queue_subtitle')}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={loadOverview}
            disabled={loading}
            className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer self-stretch sm:self-auto"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh Queue</span>
          </button>
        </div>

        {loading && requests.length === 0 ? (
          <div className="p-6 space-y-3">
            {[0, 1].map((i) => (
              <div key={i} className="h-24 rounded-lg bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : pendingRequests.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-slate-500">
            No pending plan upgrade requests right now. New user submissions will appear here for review.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {pendingRequests.map((req) => (
              <div
                key={req.id}
                className="p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-semibold text-slate-900">{req.user_name || 'Workspace User'}</span>
                    <span className="font-mono text-xs text-slate-500">{req.user_email}</span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="text-xs font-semibold text-emerald-700">
                      Requests {req.requested_plan}
                    </span>
                  </div>

                  <p className="text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2">
                    &ldquo;{req.user_note}&rdquo;
                  </p>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 font-mono tabular-nums">
                    <span>Current plan: {req.current_plan || 'FREE'}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Monthly replies: {(req.messages_used_this_cycle ?? 0).toLocaleString()} /{' '}
                      {(req.monthly_message_limit ?? 100).toLocaleString()}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>Channels: {req.device_count ?? 0}</span>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
                  <input
                    type="text"
                    aria-label={`Administrator note for ${req.user_email || req.id}`}
                    placeholder="Optional approval/decline note..."
                    value={notesById[req.id] || ''}
                    onChange={(e) =>
                      setNotesById((prev) => ({ ...prev, [req.id]: e.target.value }))
                    }
                    className="min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none sm:w-56"
                  />
                  <div className="grid grid-cols-2 sm:flex items-center gap-2">
                    <button
                      type="button"
                      disabled={actingId === req.id}
                      onClick={() => handleReview(req.id, 'approve')}
                      className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t('admin_approve_btn')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={actingId === req.id}
                      onClick={() => handleReview(req.id, 'reject')}
                      className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t('admin_decline_btn')}</span>
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Reviewed History */}
      {reviewedRequests.length > 0 && (
        <section aria-label="Reviewed access requests" className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 sm:px-6 py-4 border-b border-slate-200">
            <h3 className="font-display text-base font-semibold text-slate-900">
              Recent Review Decisions
            </h3>
          </div>
          <ul className="md:hidden divide-y divide-slate-200">
            {reviewedRequests.map((req) => (
              <li key={req.id} className="px-4 py-3.5 space-y-1 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-slate-900 truncate">{req.user_email || req.user_id}</span>
                  <span className={`font-semibold shrink-0 ${req.status === 'APPROVED' ? 'text-emerald-700' : 'text-red-700'}`}>
                    {req.status}
                  </span>
                </div>
                <div className="text-slate-600">{req.requested_plan} · {req.admin_note || '—'}</div>
              </li>
            ))}
          </ul>
          <div className="hidden md:block overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 font-medium text-slate-500">
                <tr>
                  <th scope="col" className="py-2.5 pl-6 pr-3">Account</th>
                  <th scope="col" className="py-2.5 px-3">Requested Plan</th>
                  <th scope="col" className="py-2.5 px-3">Decision</th>
                  <th scope="col" className="py-2.5 px-3">Admin Note</th>
                  <th scope="col" className="py-2.5 pl-3 pr-6 text-right">Reviewed At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {reviewedRequests.map((req) => (
                  <tr key={req.id}>
                    <td className="py-2.5 pl-6 pr-3 font-mono text-slate-800 whitespace-nowrap">
                      {req.user_email || req.user_id}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">
                      {req.requested_plan}
                    </td>
                    <td
                      className={`py-2.5 px-3 font-semibold ${
                        req.status === 'APPROVED' ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {req.status}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 max-w-xs truncate">
                      {req.admin_note || '—'}
                    </td>
                    <td className="py-2.5 pl-3 pr-6 text-right font-mono text-slate-500 tabular-nums whitespace-nowrap">
                      {req.reviewed_at
                        ? new Date(req.reviewed_at).toLocaleString('en-US', {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Tenant Directory */}
      <section aria-label="Tenant workspace directory" className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex items-center gap-2">
          <Users className="h-4 w-4 text-slate-600" aria-hidden="true" />
          <h3 className="font-display text-base font-semibold text-slate-900">
            {t('admin_tenants_title')} ({tenants.length})
          </h3>
        </div>
        <ul className="md:hidden divide-y divide-slate-200">
          {tenants.map((tenant) => (
            <li key={tenant.id} className="px-4 py-3.5 space-y-1 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 truncate">{tenant.name}</span>
                <span className="font-mono font-semibold text-slate-800 shrink-0">{tenant.plan_code}</span>
              </div>
              <div className="font-mono text-slate-500 truncate">{tenant.email}</div>
              <div className="flex items-center justify-between gap-2 font-mono text-slate-600 tabular-nums">
                <span>{tenant.messages_used.toLocaleString()} / {tenant.monthly_limit.toLocaleString()} replies</span>
                <span>{tenant.device_count} / {tenant.max_devices} channels</span>
              </div>
            </li>
          ))}
        </ul>
        <div className="hidden md:block overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 font-medium text-slate-500">
              <tr>
                <th scope="col" className="py-2.5 pl-6 pr-3">Name</th>
                <th scope="col" className="py-2.5 px-3">Email</th>
                <th scope="col" className="py-2.5 px-3">Role</th>
                <th scope="col" className="py-2.5 px-3">Plan</th>
                <th scope="col" className="py-2.5 px-3">Monthly Allowance</th>
                <th scope="col" className="py-2.5 pl-3 pr-6 text-right">Channels</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {tenants.map((t) => (
                <tr key={t.id}>
                  <td className="py-2.5 pl-6 pr-3 font-medium text-slate-900 whitespace-nowrap">
                    {t.name}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                    {t.email}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-slate-700">{t.role}</td>
                  <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">
                    {t.plan_code}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-slate-700 tabular-nums">
                    {t.messages_used.toLocaleString()} / {t.monthly_limit.toLocaleString()}
                  </td>
                  <td className="py-2.5 pl-3 pr-6 text-right font-mono text-slate-700 tabular-nums">
                    {t.device_count} / {t.max_devices}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <DbSslManagerCard />
    </div>
  );
}
