import { useState } from 'react';
import { Check, X } from 'lucide-react';
import { ApiError, api, type SubscriptionInfo } from '../lib/api';
import { PLAN_DEFINITIONS, type PlanCode } from '../lib/quotaRules';

interface SubscriptionPlansModalProps {
  open: boolean;
  currentPlan: PlanCode;
  connectedDevices: number;
  onClose: () => void;
  onUpgraded: (subscription: SubscriptionInfo) => void;
}

const ORDERED_PLANS: PlanCode[] = ['FREE', 'PRO', 'BUSINESS'];

export function SubscriptionPlansModal({
  open,
  currentPlan,
  connectedDevices,
  onClose,
  onUpgraded,
}: SubscriptionPlansModalProps) {
  const [loadingPlan, setLoadingPlan] = useState<PlanCode | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleSelectPlan(planCode: PlanCode) {
    if (planCode === currentPlan) return;
    setError(null);
    setLoadingPlan(planCode);
    try {
      const res = await api.upgradePlan(planCode);
      onUpgraded(res.subscription);
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to update plan. Please try again.');
      }
    } finally {
      setLoadingPlan(null);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="plans-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto"
    >
      <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-xl p-6 sm:p-8 my-auto">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="plans-modal-title" className="font-display text-xl sm:text-2xl font-bold text-slate-900">
              Subscription Plans &amp; Quota Limits
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Plan changes take effect immediately and update your n8n quota limits and device slots.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close subscription plans"
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {error && (
          <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-4">
          {ORDERED_PLANS.map((code) => {
            const plan = PLAN_DEFINITIONS[code];
            const isCurrent = code === currentPlan;
            const isRecommended = code === 'PRO';
            const blockedDowngrade = connectedDevices > plan.max_devices;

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
                      <span className="text-xs font-semibold text-emerald-700">Most Popular</span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-slate-600">{plan.audience}</p>

                  <div className="mt-4 flex items-baseline gap-1">
                    <span className="font-mono text-3xl font-bold text-slate-900 tabular-nums">
                      ${plan.price_monthly}
                    </span>
                    <span className="text-xs text-slate-500">/ month</span>
                  </div>

                  <div className="mt-4 pt-4 border-t border-slate-200 space-y-2 text-xs text-slate-700">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">WhatsApp Devices</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {plan.max_devices}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Monthly Replies</span>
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
                  <button
                    type="button"
                    disabled={isCurrent || loadingPlan !== null || blockedDowngrade}
                    onClick={() => handleSelectPlan(code)}
                    className={`w-full rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:cursor-not-allowed ${
                      isCurrent
                        ? 'bg-slate-100 text-slate-500 border border-slate-200'
                        : isRecommended
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-60'
                          : 'bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-60'
                    }`}
                  >
                    {loadingPlan === code
                      ? 'Updating Plan...'
                      : isCurrent
                        ? 'Current Plan'
                        : blockedDowngrade
                          ? `Requires <= ${plan.max_devices} device`
                          : `Select ${plan.name}`}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
