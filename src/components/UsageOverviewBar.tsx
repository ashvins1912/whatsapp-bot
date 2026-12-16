import { AlertTriangle, ArrowUpRight, CheckCircle2, XCircle } from 'lucide-react';
import type { UsageSummaryResponse } from '../lib/api';
import { PLAN_DEFINITIONS, computeQuotaSummary } from '../lib/quotaRules';

interface UsageOverviewBarProps {
  usage: UsageSummaryResponse | null;
  loading: boolean;
  onOpenPlans: () => void;
}

export function UsageOverviewBar({ usage, loading, onOpenPlans }: UsageOverviewBarProps) {
  if (loading || !usage) {
    return (
      <section aria-label="Usage overview loading" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="bg-white border border-slate-200 rounded-xl p-5 animate-pulse">
            <div className="h-3.5 w-24 bg-slate-200 rounded" />
            <div className="mt-3 h-7 w-28 bg-slate-200 rounded" />
            <div className="mt-3 h-2 w-full bg-slate-100 rounded" />
          </div>
        ))}
      </section>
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

  const resetDateFormatted = new Date(usage.cycle_reset_at).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  const daysUntilReset = Math.max(
    0,
    Math.ceil((new Date(usage.cycle_reset_at).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
  );

  return (
    <section aria-label="Subscription usage overview" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
      {/* Card 1: Current Plan + Upgrade CTA */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-slate-500">Current Plan</span>
          <span className="text-xs font-medium text-slate-500 tabular-nums">
            {usage.plan_code === 'FREE' ? 'Free Tier' : 'Admin Approved'}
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
            <span>{usage.plan_code === 'BUSINESS' ? 'Manage Plan' : 'Request Upgrade'}</span>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
        <div className="mt-3 text-xs text-slate-500 flex items-center gap-1.5">
          <span>{usage.status === 'ACTIVE' ? 'Active access' : usage.status}</span>
          <span aria-hidden="true">·</span>
          <span>{usage.ai_enabled ? 'AI Agent enabled' : 'Keyword replies only'}</span>
        </div>
      </div>

      {/* Card 2: Monthly Messages Used + Color-Coded Progress Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-500">Monthly Outbound Replies</span>
          <span className={`inline-flex items-center gap-1 text-xs font-semibold ${statusTextColor}`}>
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
            aria-label="Monthly message quota usage"
            className="h-2 w-full rounded-full bg-slate-100 overflow-hidden"
          >
            <div
              className={`h-full rounded-full transition-all duration-200 ${barColor}`}
              style={{ width: `${quota.percentage}%` }}
            />
          </div>
          <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
            {quota.severity === 'exceeded'
              ? 'Quota exhausted — upgrade to resume bot replies'
              : quota.severity === 'warning'
                ? `${quota.remaining.toLocaleString()} replies remaining (near limit)`
                : `${quota.remaining.toLocaleString()} replies remaining`}
          </p>
        </div>
      </div>

      {/* Card 3: Connected Devices */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-500">Connected Devices</span>
          <span className="text-xs font-medium text-slate-500">GOWA Slots</span>
        </div>
        <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
          {usage.connected_devices} <span className="text-sm font-normal text-slate-400">/ {usage.max_devices}</span>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          {usage.connected_devices >= usage.max_devices
            ? 'All device slots assigned on current tier'
            : `${usage.max_devices - usage.connected_devices} slot${usage.max_devices - usage.connected_devices === 1 ? '' : 's'} available`}
        </p>
      </div>

      {/* Card 4: Next Quota Reset Date */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-500">Next Quota Reset</span>
          <span className="text-xs font-medium text-slate-500">30-day cycle</span>
        </div>
        <div className="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums">
          {resetDateFormatted}
        </div>
        <p className="mt-3 text-xs text-slate-500 tabular-nums">
          Resets automatically in {daysUntilReset} {daysUntilReset === 1 ? 'day' : 'days'}
        </p>
      </div>
    </section>
  );
}
