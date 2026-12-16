import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CreditCard,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  ShieldCheck,
  UserCheck,
  Workflow,
} from 'lucide-react';
import {
  api,
  type MessageLogEntry,
  type PlanRequestItem,
  type SubscriptionInfo,
  type UsageSummaryResponse,
  type UserProfile,
  type WhatsAppDevice,
} from './lib/api';
import { AuthPage } from './components/AuthPage';
import { UsageOverviewBar } from './components/UsageOverviewBar';
import { DeviceConnectCard } from './components/DeviceConnectCard';
import { MessageLogsTable } from './components/MessageLogsTable';
import { SubscriptionPlansModal } from './components/SubscriptionPlansModal';
import { AutomationGuideView } from './components/AutomationGuideView';
import { SecuritySessionsView } from './components/SecuritySessionsView';
import { AdminApprovalsView } from './components/AdminApprovalsView';

type NavSection = 'overview' | 'logs' | 'automation' | 'security' | 'admin';

export default function App() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [subscription, setSubscription] = useState<SubscriptionInfo | null>(null);
  const [usage, setUsage] = useState<UsageSummaryResponse | null>(null);
  const [devices, setDevices] = useState<WhatsAppDevice[]>([]);
  const [logs, setLogs] = useState<MessageLogEntry[]>([]);
  const [planRequests, setPlanRequests] = useState<PlanRequestItem[]>([]);
  const [dataLoading, setDataLoading] = useState(false);

  const [activeNav, setActiveNav] = useState<NavSection>('overview');
  const [plansModalOpen, setPlansModalOpen] = useState(false);

  const refreshDashboard = useCallback(async () => {
    setDataLoading(true);
    try {
      const [usageRes, devicesRes, logsRes, reqRes] = await Promise.all([
        api.getUsage(),
        api.listDevices(),
        api.listLogs(),
        api.getPlanRequests(),
      ]);
      setUsage(usageRes);
      setDevices(devicesRes.devices);
      setLogs(logsRes.logs);
      setPlanRequests(reqRes.requests);
    } catch {
      // Handled gracefully if session expired
    } finally {
      setDataLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    api
      .getSession()
      .then((res) => {
        if (!active) return;
        if (res.authenticated && res.user && res.subscription) {
          setUser(res.user);
          setSubscription(res.subscription);
        }
      })
      .catch(() => {
        // Fallback to AuthPage
      })
      .finally(() => {
        if (active) setBooting(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (user) {
      refreshDashboard();
    }
  }, [user, refreshDashboard]);

  async function handleLogout() {
    await api.logout();
    setUser(null);
    setSubscription(null);
    setUsage(null);
    setDevices([]);
    setLogs([]);
    setPlanRequests([]);
    setActiveNav('overview');
  }

  function handleAuthSuccess(authedUser: UserProfile, sub: SubscriptionInfo) {
    setUser(authedUser);
    setSubscription(sub);
  }

  function handlePlanUpgraded(updatedSub: SubscriptionInfo) {
    setSubscription(updatedSub);
    refreshDashboard();
  }

  if (booting) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-sm font-medium text-slate-600">Loading RelayWA workspace...</div>
      </div>
    );
  }

  if (!user || !subscription) {
    return <AuthPage onSuccess={handleAuthSuccess} />;
  }

  const currentPlan = usage?.plan_code || subscription.plan_code;
  const maxDevices = usage?.max_devices || subscription.max_devices;
  const aiEnabled = usage?.ai_enabled ?? subscription.ai_enabled;
  const pendingPlanRequest = planRequests.find((r) => r.status === 'PENDING') || null;

  const sectionLabel =
    activeNav === 'overview'
      ? 'Overview & Devices'
      : activeNav === 'logs'
        ? 'Message Audit Log'
        : activeNav === 'automation'
          ? 'n8n Automation'
          : activeNav === 'admin'
            ? 'Admin Approvals'
            : 'Security & Sessions';

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Left Workspace Sidebar */}
      <aside className="w-full lg:w-64 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col justify-between shrink-0">
        <div>
          <div className="h-16 px-6 flex items-center gap-2.5 border-b border-slate-200">
            <div className="h-8 w-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center">
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
            </div>
            <span className="font-display text-lg font-bold tracking-tight text-slate-900">
              RelayWA
            </span>
          </div>

          <nav aria-label="Workspace navigation" className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveNav('overview')}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeNav === 'overview'
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
              <span>Overview &amp; Devices</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveNav('logs')}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeNav === 'logs'
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Activity className="h-4 w-4" aria-hidden="true" />
              <span>Audit Logs</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveNav('automation')}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeNav === 'automation'
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Workflow className="h-4 w-4" aria-hidden="true" />
              <span>n8n Automation</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveNav('security')}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeNav === 'security'
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>Security &amp; Sessions</span>
            </button>

            {user.role === 'ADMIN' && (
              <button
                type="button"
                onClick={() => setActiveNav('admin')}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeNav === 'admin'
                    ? 'bg-slate-100 text-slate-900'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <UserCheck className="h-4 w-4" aria-hidden="true" />
                <span>Admin Approvals</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setPlansModalOpen(true)}
              className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <CreditCard className="h-4 w-4" aria-hidden="true" />
              <span>Plans &amp; Quotas</span>
            </button>
          </nav>
        </div>

        <div className="hidden lg:block p-4 border-t border-slate-200">
          <div className="text-xs font-semibold text-slate-900 truncate">
            {user.name} {user.role === 'ADMIN' ? '· Admin' : ''}
          </div>
          <div className="text-xs text-slate-500 truncate">{user.email}</div>
          <button
            type="button"
            onClick={handleLogout}
            className="mt-3 w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-sm text-slate-600 min-w-0">
            <span className="hidden sm:inline truncate">Workspace</span>
            <span className="hidden sm:inline" aria-hidden="true">/</span>
            <span className="font-semibold text-slate-900 truncate">{sectionLabel}</span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:inline text-xs text-slate-500">
              {devices.length} / {maxDevices} devices · {currentPlan} tier
            </span>
            <button
              type="button"
              onClick={handleLogout}
              aria-label="Sign out"
              className="lg:hidden rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-7xl w-full mx-auto space-y-6">
          {pendingPlanRequest && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-amber-900">
              <span>
                Your free-access request for the{' '}
                <strong className="font-semibold">{pendingPlanRequest.requested_plan}</strong> plan is pending administrator review.
              </span>
              <button
                type="button"
                onClick={() => setPlansModalOpen(true)}
                className="font-semibold underline underline-offset-2 text-amber-950 hover:text-amber-700 whitespace-nowrap cursor-pointer self-start sm:self-auto"
              >
                View Request
              </button>
            </div>
          )}

          <UsageOverviewBar
            usage={usage}
            loading={dataLoading && !usage}
            onOpenPlans={() => setPlansModalOpen(true)}
          />

          {activeNav === 'overview' && (
            <>
              <DeviceConnectCard
                devices={devices}
                maxDevices={maxDevices}
                planCode={currentPlan}
                aiEnabled={aiEnabled}
                loading={dataLoading && devices.length === 0}
                onRefresh={refreshDashboard}
                onOpenPlans={() => setPlansModalOpen(true)}
              />
              <MessageLogsTable logs={logs.slice(0, 10)} loading={dataLoading && logs.length === 0} />
            </>
          )}

          {activeNav === 'logs' && (
            <MessageLogsTable logs={logs} loading={dataLoading && logs.length === 0} />
          )}

          {activeNav === 'automation' && (
            <AutomationGuideView devices={devices} onRefreshDashboard={refreshDashboard} />
          )}

          {activeNav === 'security' && <SecuritySessionsView />}

          {activeNav === 'admin' && user.role === 'ADMIN' && (
            <AdminApprovalsView onApprovalChanged={refreshDashboard} />
          )}
        </main>
      </div>

      <SubscriptionPlansModal
        open={plansModalOpen}
        currentPlan={currentPlan}
        connectedDevices={devices.length}
        requests={planRequests}
        onClose={() => setPlansModalOpen(false)}
        onUpgraded={handlePlanUpgraded}
        onRequestsChanged={refreshDashboard}
      />
    </div>
  );
}
