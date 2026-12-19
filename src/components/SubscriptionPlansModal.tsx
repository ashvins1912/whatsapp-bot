import { useState, type FormEvent } from 'react';
import { Check, Clock, ShieldCheck, X } from 'lucide-react';
import {
  ApiError,
  api,
  type PlanRequestItem,
  type SubscriptionInfo,
} from '../lib/api';
import { PLAN_DEFINITIONS, type PlanCode } from '../lib/quotaRules';
import { useLocale } from '../lib/LocaleContext';
import { LocaleCurrencyBar } from './LocaleCurrencyBar';

interface SubscriptionPlansModalProps {
  open: boolean;
  currentPlan: PlanCode;
  connectedDevices: number;
  requests: PlanRequestItem[];
  onClose: () => void;
  onUpgraded: (subscription: SubscriptionInfo) => void;
  onRequestsChanged: () => Promise<void>;
}

const ORDERED_PLANS: PlanCode[] = ['FREE', 'PRO', 'BUSINESS'];

export function SubscriptionPlansModal({
  open,
  currentPlan,
  connectedDevices,
  requests,
  onClose,
  onUpgraded,
  onRequestsChanged,
}: SubscriptionPlansModalProps) {
  const { t, currency, countryCode, formatPrice } = useLocale();
  const [loadingPlan, setLoadingPlan] = useState<PlanCode | null>(null);
  const [requestTarget, setRequestTarget] = useState<'PRO' | 'BUSINESS' | null>(null);
  const [userNote, setUserNote] = useState('');
  const [submittingRequest, setSubmittingRequest] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  if (!open) return null;

  const pendingRequest = requests.find((r) => r.status === 'PENDING') || null;
  const latestReviewed = requests.find((r) => r.status !== 'PENDING') || null;

  async function handleSwitchFree() {
    if (currentPlan === 'FREE') return;
    setError(null);
    setSuccessMsg(null);
    setLoadingPlan('FREE');
    try {
      const res = await api.upgradePlan('FREE');
      onUpgraded(res.subscription);
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to switch plan. Please try again.');
      }
    } finally {
      setLoadingPlan(null);
    }
  }

  async function handleSubmitAccessRequest(e: FormEvent) {
    e.preventDefault();
    if (!requestTarget) return;
    const note = userNote.trim();
    if (note.length < 3) {
      setError('Please describe your bot use case (at least 3 characters) for the administrator.');
      return;
    }
    setError(null);
    setSuccessMsg(null);
    setSubmittingRequest(true);
    try {
      await api.requestPlanUpgrade({
        requested_plan: requestTarget,
        user_note: note,
      });
      setUserNote('');
      setRequestTarget(null);
      setSuccessMsg(
        `Access request for ${PLAN_DEFINITIONS[requestTarget].name} submitted. An administrator will review it shortly.`
      );
      await onRequestsChanged();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Failed to submit plan access request.');
      }
    } finally {
      setSubmittingRequest(false);
    }
  }

  async function handleCancelRequest(requestId: string) {
    setError(null);
    setSuccessMsg(null);
    setCancellingId(requestId);
    try {
      await api.cancelPlanRequest(requestId);
      setSuccessMsg('Pending access request cancelled.');
      await onRequestsChanged();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to cancel pending request.');
      }
    } finally {
      setCancellingId(null);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="plans-modal-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-0 sm:p-4 overflow-y-auto"
    >
      <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-t-3xl sm:rounded-xl p-5 sm:p-8 pt-2.5 sm:pt-8 safe-bottom max-h-[92dvh] overflow-y-auto sm:my-auto">
        <div className="sm:hidden w-10 h-1 bg-slate-300 rounded-full mx-auto mb-3" aria-hidden="true" />
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-3 min-w-0">
            <div>
              <h2 id="plans-modal-title" className="font-display text-lg sm:text-2xl font-bold text-slate-900">
                {t('plans_title')}
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-slate-600">
                {t('plans_subtitle', {
                  currency,
                  country: countryCode,
                  zeroPrice: formatPrice(0),
                })}
              </p>
            </div>
            <LocaleCurrencyBar variant="compact" />
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close subscription plans"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer shrink-0"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {error && (
          <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        {successMsg && (
          <div role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {successMsg}
          </div>
        )}

        {pendingRequest && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Clock className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="text-xs text-amber-900">
                <div className="font-semibold">
                  {t('pending_plan_notice', { plan: pendingRequest.requested_plan })}
                </div>
                <div className="mt-0.5 text-amber-800">
                  &ldquo;{pendingRequest.user_note}&rdquo;
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={cancellingId === pendingRequest.id}
              onClick={() => handleCancelRequest(pendingRequest.id)}
              className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60 whitespace-nowrap cursor-pointer self-start sm:self-auto"
            >
              {cancellingId === pendingRequest.id ? '...' : t('plans_cancel_request')}
            </button>
          </div>
        )}

        {!pendingRequest && latestReviewed && latestReviewed.status === 'REJECTED' && (
          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
            <span className="font-semibold text-slate-900">
              Previous {latestReviewed.requested_plan} request declined:
            </span>{' '}
            {latestReviewed.admin_note || 'No review note provided.'}
          </div>
        )}

        {requestTarget && !pendingRequest && (
          <form
            onSubmit={handleSubmitAccessRequest}
            className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                <span>Request Free {PLAN_DEFINITIONS[requestTarget].name} Access</span>
              </div>
              <button
                type="button"
                onClick={() => setRequestTarget(null)}
                className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
            <div>
              <label htmlFor="plan-request-note" className="block text-xs font-medium text-slate-700">
                Tell your workspace admin how you plan to use RelayWA
              </label>
              <input
                id="plan-request-note"
                type="text"
                autoFocus
                value={userNote}
                onChange={(e) => setUserNote(e.target.value)}
                placeholder="e.g. Answering customer order questions across WhatsApp and Instagram"
                className="mt-1.5 block w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
              />
            </div>
                <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRequestTarget(null)}
                className="min-h-[44px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3.5 py-2 sm:py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {t('channels_cancel')}
              </button>
              <button
                type="submit"
                disabled={submittingRequest}
                className="min-h-[44px] sm:min-h-0 rounded-lg bg-emerald-600 px-4 py-2 sm:py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
              >
                {submittingRequest ? '...' : t('plans_submit_request')}
              </button>
            </div>
          </form>
        )}

        <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-4">
          {ORDERED_PLANS.map((code) => {
            const plan = PLAN_DEFINITIONS[code];
            const isCurrent = code === currentPlan;
            const isRecommended = code === 'PRO';
            const blockedDowngrade = code === 'FREE' && connectedDevices > plan.max_devices;
            const isPendingForThisPlan = pendingRequest?.requested_plan === code;

            return (
              <div
                key={code}
                className={`rounded-xl border p-5 flex flex-col justify-between ${
                  isRecommended
                    ? 'border-emerald-600 bg-emerald-50/30'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-lg font-bold text-slate-900">{plan.name}</h3>
                    {isRecommended && (
                      <span className="text-xs font-semibold text-emerald-700">{t('plans_most_popular')}</span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-slate-600">{plan.audience}</p>

                  <div className="mt-4 flex flex-wrap items-baseline gap-1.5">
                    <span className="font-mono text-3xl font-bold text-slate-900 tabular-nums">
                      {formatPrice(0)}
                    </span>
                    <span className="text-xs text-slate-500">
                      {code === 'FREE'
                        ? t('plans_instant')
                        : t('plans_admin_approved', { price: formatPrice(plan.price_monthly) })}
                    </span>
                  </div>

                  <div className="mt-4 pt-4 border-t border-slate-200 space-y-2 text-xs text-slate-700">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">{t('plans_devices_label')}</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {plan.max_devices}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">{t('plans_replies_label')}</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {plan.monthly_message_limit.toLocaleString()}
                      </span>
                    </div>
                  </div>

                  <ul className="mt-4 space-y-2.5 text-sm text-slate-700">
                    {plan.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <Check className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                        <span className="text-xs leading-5">{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-6">
                  {code === 'FREE' ? (
                    <button
                      type="button"
                      disabled={isCurrent || loadingPlan !== null || blockedDowngrade}
                      onClick={handleSwitchFree}
                      className={`w-full min-h-[44px] rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:cursor-not-allowed ${
                        isCurrent
                          ? 'bg-slate-100 text-slate-500 border border-slate-200'
                          : 'bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-60'
                      }`}
                    >
                      {loadingPlan === 'FREE'
                        ? '...'
                        : isCurrent
                          ? t('plans_current_plan')
                          : blockedDowngrade
                            ? `<= ${plan.max_devices}`
                            : t('plans_switch_free')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isCurrent || Boolean(pendingRequest)}
                      onClick={() => {
                        setError(null);
                        setSuccessMsg(null);
                        setRequestTarget(code);
                      }}
                      className={`w-full min-h-[44px] rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:cursor-not-allowed ${
                        isCurrent
                          ? 'bg-slate-100 text-slate-500 border border-slate-200'
                          : isPendingForThisPlan
                            ? 'bg-amber-100 text-amber-900 border border-amber-200'
                            : isRecommended
                              ? 'bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-60'
                              : 'bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-60'
                      }`}
                    >
                      {isCurrent
                        ? t('plans_current_plan')
                        : isPendingForThisPlan
                          ? t('plans_pending_review')
                          : pendingRequest
                            ? t('plans_already_pending')
                            : t('plans_request_access', { plan: plan.name })}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
