import { AlertTriangle, ArrowUpRight, CheckCircle2, XCircle } from 'lucide-react';
import type { UsageSummaryResponse } from '../lib/api';
import { PLAN_DEFINITIONS, computeQuotaSummary } from '../lib/quotaRules';
import { useLocale } from '../lib/LocaleContext';

interface UsageOverviewBarProps {
  usage: UsageSummaryResponse | null;
  loading: boolean;
  compactOnMobile?: boolean;
  onOpenPlans: () => void;
}

export function UsageOverviewBar({
  usage,
  loading,
  compactOnMobile = false,
  onOpenPlans,
}: UsageOverviewBarProps) {
  const { t, language, formatPrice } = useLocale();

  if (loading || !usage) {
    return (
      <>
        <div className={`sm:hidden ${compactOnMobile ? 'h-12' : 'h-32'} bg-white border border-slate-200 rounded-xl animate-pulse`} />
        <section aria-label="Usage overview loading" className="hidden sm:grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="bg-white border border-slate-200 rounded-xl p-5 animate-pulse">
              <div className="h-3.5 w-24 bg-slate-200 rounded" />
              <div className="mt-3 h-7 w-28 bg-slate-200 rounded" />
              <div className="mt-3 h-2 w-full bg-slate-100 rounded" />
            </div>
          ))}
        </section>
      </>
    );
  }

  const plan = PLAN_DEFINITIONS[usage.plan_code];
  const quota = computeQuotaSummary(usage.messages_used_this_cycle, usage.monthly_message_limit);

  const barColor =
    quota.severity === 'exceeded'
      ? 'bg-red-600'
      : quota.severity === 'warning'
        ? 'bg-amber-500'
        : 'bg-emerald-600';

  const statusTextColor =
    quota.severity === 'exceeded'
      ? 'text-red-700'
      : quota.severity === 'warning'
        ? 'text-amber-700'
        : 'text-emerald-700';

  const dateLocale = language === 'hi-Latn' ? 'en-IN' : language;
  const resetDateFormatted = new Date(usage.cycle_reset_at).toLocaleDateString(dateLocale, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const shortResetDate = new Date(usage.cycle_reset_at).toLocaleDateString(dateLocale, {
    month: 'short',
    day: 'numeric',
  });

  const daysUntilReset = Math.max(
    0,
    Math.ceil((new Date(usage.cycle_reset_at).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
  );

  return (
    <>
      {/* Mobile Compact Summary (keeps primary view content above the fold) */}
      {compactOnMobile ? (
        <section
          aria-label={t('usage_current_plan')}
          className="sm:hidden bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3"
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-mono font-semibold text-slate-900 tabular-nums truncate">
                {quota.used.toLocaleString()}/{quota.limit.toLocaleString()} replies
              </span>
              <span className={`font-mono font-semibold tabular-nums shrink-0 ${statusTextColor}`}>
                {quota.percentage}%
              </span>
            </div>
            <div
              role="progressbar"
              aria-valuenow={quota.percentage}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={t('usage_monthly_replies')}
              className="mt-1.5 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden"
            >
              <div
                className={`h-full rounded-full transition-all duration-200 ${barColor}`}
                style={{ width: `${quota.percentage}%` }}
              />
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenPlans}
            className="min-h-[40px] inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 active:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>{plan.name}</span>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </section>
      ) : (
        <section
          aria-label={t('usage_current_plan')}
          className="sm:hidden bg-white border border-slate-200 rounded-xl p-4 space-y-3.5"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-500">
                {t('usage_current_plan')} · {formatPrice(plan.price_monthly)}
              </div>
              <div className="font-display text-xl font-bold text-slate-900 leading-tight">
                {plan.name}
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenPlans}
              className="min-h-[44px] inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 active:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>{usage.plan_code === 'BUSINESS' ? t('usage_manage_plan') : t('usage_request_upgrade')}</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="pt-3 border-t border-slate-100">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-lg font-semibold text-slate-900 tabular-nums">
                {quota.used.toLocaleString()}{' '}
                <span className="text-xs font-normal text-slate-400">/ {quota.limit.toLocaleString()} replies</span>
              </span>
              <span className={`inline-flex items-center gap-1 text-xs font-semibold tabular-nums ${statusTextColor}`}>
                {quota.severity === 'exceeded' ? (
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                ) : quota.severity === 'warning' ? (
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{quota.percentage}%</span>
              </span>
            </div>
            <div
              role="progressbar"
              aria-valuenow={quota.percentage}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={t('usage_monthly_replies')}
              className="mt-2 h-2 w-full rounded-full bg-slate-100 overflow-hidden"
            >
              <div
                className={`h-full rounded-full transition-all duration-200 ${barColor}`}
                style={{ width: `${quota.percentage}%` }}
              />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 pt-2.5 border-t border-slate-100 text-xs">
              <div>
                <div className="text-[11px] text-slate-500">{t('usage_connected_devices')}</div>
                <div className="font-mono font-semibold text-slate-900 tabular-nums">
                  {usage.connected_devices} / {usage.max_devices}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[11px] text-slate-500">{t('usage_next_reset')}</div>
                <div className="font-mono font-semibold text-slate-900 tabular-nums">
                  {shortResetDate} · {daysUntilReset}d
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Tablet & Desktop 4-Card Grid */}
      <section aria-label={t('usage_current_plan')} className="hidden sm:grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Card 1: Current Plan + Upgrade CTA */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 whitespace-nowrap">{t('usage_current_plan')}</span>
            <span className="text-xs font-medium text-slate-500 tabular-nums truncate">
              {usage.plan_code === 'FREE' ? t('usage_free_tier') : t('usage_admin_approved')} ·{' '}
              {formatPrice(plan.price_monthly)}
            </span>
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-3">
            <span className="font-display text-2xl font-bold text-slate-900">
              {plan.name}
            </span>
            <button
              type="button"
              onClick={onOpenPlans}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>{usage.plan_code === 'BUSINESS' ? t('usage_manage_plan') : t('usage_request_upgrade')}</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
          <div className="mt-3 text-xs text-slate-500 flex items-center gap-1.5">
            <span>{usage.status === 'ACTIVE' ? t('usage_active_access') : usage.status}</span>
            <span aria-hidden="true">·</span>
            <span>{usage.ai_enabled ? t('usage_ai_enabled') : t('usage_keyword_only')}</span>
          </div>
        </div>

        {/* Card 2: Monthly Messages Used + Color-Coded Progress Bar */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 whitespace-nowrap">{t('usage_monthly_replies')}</span>
            <span className={`inline-flex items-center gap-1 text-xs font-semibold shrink-0 ${statusTextColor}`}>
              {quota.severity === 'exceeded' ? (
                <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
              ) : quota.severity === 'warning' ? (
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span className="tabular-nums">{quota.percentage}%</span>
            </span>
          </div>

          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {quota.used.toLocaleString()} <span className="text-sm font-normal text-slate-400">/ {quota.limit.toLocaleString()}</span>
          </div>

          <div className="mt-3">
            <div
              role="progressbar"
              aria-valuenow={quota.percentage}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={t('usage_monthly_replies')}
              className="h-2 w-full rounded-full bg-slate-100 overflow-hidden"
            >
              <div
                className={`h-full rounded-full transition-all duration-200 ${barColor}`}
                style={{ width: `${quota.percentage}%` }}
              />
            </div>
            <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
              {quota.severity === 'exceeded'
                ? t('usage_quota_exceeded')
                : quota.severity === 'warning'
                  ? t('usage_replies_near_limit', { count: quota.remaining.toLocaleString() })
                  : t('usage_replies_remaining', { count: quota.remaining.toLocaleString() })}
            </p>
          </div>
        </div>

        {/* Card 3: Connected Devices */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 whitespace-nowrap">{t('usage_connected_devices')}</span>
            <span className="hidden 2xl:inline text-xs font-medium text-slate-500 whitespace-nowrap">{t('usage_gowa_slots')}</span>
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {usage.connected_devices} <span className="text-sm font-normal text-slate-400">/ {usage.max_devices}</span>
          </div>
          <p className="mt-3 text-xs text-slate-500">
            {usage.connected_devices >= usage.max_devices
              ? t('usage_all_slots_used')
              : t('usage_slots_available', {
                  count: usage.max_devices - usage.connected_devices,
                })}
          </p>
        </div>

        {/* Card 4: Next Quota Reset Date */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 whitespace-nowrap">{t('usage_next_reset')}</span>
            <span className="text-xs font-medium text-slate-500 whitespace-nowrap">{t('usage_30_day_cycle')}</span>
          </div>
          <div className="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {resetDateFormatted}
          </div>
          <p className="mt-3 text-xs text-slate-500 tabular-nums">
            {t('usage_resets_in_days', { days: daysUntilReset })}
          </p>
        </div>
      </section>
    </>
  );
}
