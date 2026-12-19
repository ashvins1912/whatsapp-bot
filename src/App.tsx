import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ChevronRight,
  CreditCard,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  UserCheck,
  Workflow,
  X,
} from 'lucide-react';
import {
  api,
  type PlanRequestItem,
  type SubscriptionInfo,
  type UsageSummaryResponse,
  type UserProfile,
  type WhatsAppDevice,
} from './lib/api';
import { getSupabaseClient } from './lib/supabase';
import { AuthPage } from './components/AuthPage';
import { UsageOverviewBar } from './components/UsageOverviewBar';
import { DeviceConnectCard } from './components/DeviceConnectCard';
import { useMessageHistory } from './lib/useMessageHistory';
import { MessageLogsTable } from './components/MessageLogsTable';
import { SubscriptionPlansModal } from './components/SubscriptionPlansModal';
import { AutomationGuideView } from './components/AutomationGuideView';
import { SecuritySessionsView } from './components/SecuritySessionsView';
import { AdminApprovalsView } from './components/AdminApprovalsView';
import { LocaleCurrencyBar } from './components/LocaleCurrencyBar';
import { OrdersPaymentsView } from './components/OrdersPaymentsView';
import { ConversationalAssistantView } from './components/ConversationalAssistantView';
import { useLocale } from './lib/LocaleContext';

type NavSection = 'overview' | 'orders' | 'logs' | 'assistant' | 'automation' | 'security' | 'admin';

export default function App() {
  const { t } = useLocale();
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [subscription, setSubscription] = useState<SubscriptionInfo | null>(null);
  const [usage, setUsage] = useState<UsageSummaryResponse | null>(null);
  const [devices, setDevices] = useState<WhatsAppDevice[]>([]);
  const [planRequests, setPlanRequests] = useState<PlanRequestItem[]>([]);
  const [dataLoading, setDataLoading] = useState(false);

  const [activeNav, setActiveNav] = useState<NavSection>('overview');
  const [plansModalOpen, setPlansModalOpen] = useState(false);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);
  const history=useMessageHistory(user?.id,activeNav==='overview'||activeNav==='logs');
  const logs=history.logs;

  const refreshDashboard = useCallback(async () => {
    setDataLoading(true);
    try {
      const [usageRes, devicesRes, reqRes] = await Promise.all([
        api.getUsage(),
        api.listDevices(),
        api.getPlanRequests(),
      ]);
      setUsage(usageRes);
      setDevices(devicesRes.devices);
      setPlanRequests(reqRes.requests);
    } catch {
      // Handled gracefully if session expired
    } finally {
      setDataLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await api.getSession();
        if (!active) return;
        if (res.authenticated && res.user && res.subscription) {
          setUser(res.user);
          setSubscription(res.subscription);
          return;
        }

        const providers = await api.getAuthProviders().catch(() => null);
        if (!active || !providers?.supabase_enabled) return;

        const sb = getSupabaseClient({
          url: providers.supabase_url,
          anonKey: providers.supabase_anon_key,
        });
        if (!sb) return;

        const { data } = await sb.auth.getSession();
        if (!active || !data.session?.access_token) return;

        const synced = await api.supabaseSyncSession(data.session.access_token);
        if (!active) return;
        setUser(synced.user);
        setSubscription(synced.subscription);
      } catch {
        // Fallback to AuthPage
      } finally {
        if (active) setBooting(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const syncDevicesQuietly = useCallback(async () => {
    try {
      const devicesRes = await api.listDevices();
      setDevices(devicesRes.devices);
    } catch {
      // Preserve current state cleanly on transient error
    }
  }, []);

  useEffect(() => {
    if (user) {
      refreshDashboard();
    }
  }, [user, refreshDashboard]);

  const hasWhatsAppDevice = devices.some((d) => (d.channel_type || 'WHATSAPP_GOWA') === 'WHATSAPP_GOWA');
  useEffect(() => {
    if (!user || !hasWhatsAppDevice) return;
    const runSync = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      void syncDevicesQuietly();
    };
    const timer = window.setInterval(runSync, 20_000);
    window.addEventListener('focus', runSync);
    document.addEventListener('visibilitychange', runSync);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', runSync);
      document.removeEventListener('visibilitychange', runSync);
    };
  }, [user, hasWhatsAppDevice, syncDevicesQuietly]);

  useEffect(() => {
    if (!moreSheetOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreSheetOpen(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [moreSheetOpen]);

  async function handleLogout() {
    setMoreSheetOpen(false);
    await api.logout();
    setUser(null);
    setSubscription(null);
    setUsage(null);
    setDevices([]);
    setPlanRequests([]);
    setActiveNav('overview');
  }

  function handleSelectNav(next: NavSection) {
    setActiveNav(next);
    setMoreSheetOpen(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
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
      <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4">
        <div className="text-sm font-medium text-slate-600">{t('loading_workspace')}</div>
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
  const isMoreActive = activeNav === 'security' || activeNav === 'admin' || activeNav === 'automation';

  const sectionLabel =
    activeNav === 'overview'
      ? t('nav_overview')
      : activeNav === 'orders'
        ? t('nav_orders')
        : activeNav === 'logs'
          ? t('nav_logs')
          : activeNav === 'assistant'
            ? 'Assistant'
            : activeNav === 'automation'
              ? t('nav_automation')
              : activeNav === 'admin'
                ? t('nav_admin')
                : t('nav_security');

  const mobileTabs: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Channels', icon: LayoutDashboard },
    { id: 'orders', label: 'Orders', icon: ShoppingBag },
    { id: 'logs', label: 'History', icon: Activity },
    { id: 'assistant', label: 'Assistant', icon: Sparkles },
  ];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row overflow-x-clip">
      {/* Desktop Left Workspace Sidebar */}
      <aside className="hidden lg:flex w-64 min-w-0 shrink-0 bg-white border-e border-slate-200 flex-col justify-between sticky top-0 h-screen">
        <div className="min-w-0 w-full">
          <div className="h-16 px-6 flex items-center gap-2.5 border-b border-slate-200">
            <div className="h-8 w-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
            </div>
            <span className="font-display text-lg font-bold tracking-tight text-slate-900">
              {t('brand_name')}
            </span>
          </div>

          <nav aria-label="Workspace navigation" className="p-3 flex flex-col gap-1">
            <button
              type="button"
              onClick={() => handleSelectNav('overview')}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeNav === 'overview'
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
              <span>{t('nav_overview')}</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelectNav('orders')}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeNav === 'orders'
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <ShoppingBag className="h-4 w-4" aria-hidden="true" />
              <span>{t('nav_orders')}</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelectNav('logs')}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeNav === 'logs'
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Activity className="h-4 w-4" aria-hidden="true" />
              <span>{t('nav_logs')}</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelectNav('assistant')}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeNav === 'assistant'
                  ? 'bg-emerald-50 text-emerald-800'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              <span>Assistant</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelectNav('automation')}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeNav === 'automation'
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Workflow className="h-4 w-4" aria-hidden="true" />
              <span>{t('nav_automation')}</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelectNav('security')}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeNav === 'security'
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>{t('nav_security')}</span>
            </button>

            {user.role === 'ADMIN' && (
              <button
                type="button"
                onClick={() => handleSelectNav('admin')}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeNav === 'admin'
                    ? 'bg-slate-100 text-slate-900'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <UserCheck className="h-4 w-4" aria-hidden="true" />
                <span>{t('nav_admin')}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setPlansModalOpen(true)}
              className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <CreditCard className="h-4 w-4" aria-hidden="true" />
              <span>{t('nav_plans')}</span>
            </button>
          </nav>
        </div>

        <div className="p-4 border-t border-slate-200">
          <LocaleCurrencyBar variant="sidebar" />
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
            <span>{t('sign_out')}</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Mobile Slim Single-Row Header (52px) + Desktop Breadcrumb Header (64px) */}
        <header className="sticky top-0 z-30 h-[52px] lg:h-16 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="lg:hidden h-7 w-7 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
            <div className="flex items-center gap-2 text-sm text-slate-600 min-w-0">
              <span className="hidden lg:inline truncate">{t('workspace')}</span>
              <span className="hidden lg:inline" aria-hidden="true">/</span>
              <h1 className="font-display text-[15px] lg:text-sm font-semibold text-slate-900 truncate">
                {sectionLabel}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPlansModalOpen(true)}
              aria-label={`${devices.length} of ${maxDevices} channels on ${currentPlan} plan. Open plans`}
              className="min-h-[44px] lg:min-h-0 px-2 lg:px-0 inline-flex items-center gap-1.5 text-xs font-mono font-medium text-slate-600 hover:text-emerald-700 tabular-nums whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>
                {devices.length}/{maxDevices} · {currentPlan}
              </span>
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 py-4 pb-24 lg:p-6 lg:pb-8 max-w-7xl w-full mx-auto space-y-4 lg:space-y-6">
          {pendingPlanRequest && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-amber-900">
              <span>{t('pending_plan_notice', { plan: pendingPlanRequest.requested_plan })}</span>
              <button
                type="button"
                onClick={() => setPlansModalOpen(true)}
                className="min-h-[36px] sm:min-h-0 font-semibold underline underline-offset-2 text-amber-950 hover:text-amber-700 whitespace-nowrap cursor-pointer self-start sm:self-auto"
              >
                {t('view_request')}
              </button>
            </div>
          )}

          <UsageOverviewBar
            usage={usage}
            loading={dataLoading && !usage}
            compactOnMobile={activeNav !== 'overview'}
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
              <MessageLogsTable logs={logs.slice(0,10)} loading={history.loading} onRefresh={history.refresh} error={history.error} updatedAt={history.updatedAt} />
            </>
          )}

          {activeNav === 'orders' && (
            <OrdersPaymentsView devices={devices} onRefreshDashboard={refreshDashboard} />
          )}

          {activeNav === 'logs' && (
            <MessageLogsTable logs={logs} loading={history.loading} onRefresh={history.refresh} error={history.error} updatedAt={history.updatedAt} />
          )}

          {(activeNav === 'assistant' || activeNav === 'automation') && (
            <div className="grid grid-cols-2 w-full sm:inline-flex sm:w-auto rounded-xl border border-slate-200 bg-white p-1 gap-1">
              <button
                type="button"
                onClick={() => handleSelectNav('assistant')}
                className={`min-h-[40px] px-3 sm:px-3.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  activeNav === 'assistant'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Assistant Chat</span>
              </button>
              <button
                type="button"
                onClick={() => handleSelectNav('automation')}
                className={`min-h-[40px] px-3 sm:px-3.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  activeNav === 'automation'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                <Workflow className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Reply Rules Tester</span>
              </button>
            </div>
          )}

          {activeNav === 'assistant' && (
            <ConversationalAssistantView devices={devices} userId={user.id} />
          )}

          {activeNav === 'automation' && (
            <AutomationGuideView devices={devices} onRefreshDashboard={refreshDashboard} />
          )}

          {activeNav === 'security' && <SecuritySessionsView isAdmin={user.role === 'ADMIN'} />}

          {activeNav === 'admin' && user.role === 'ADMIN' && (
            <AdminApprovalsView onApprovalChanged={refreshDashboard} />
          )}
        </main>
      </div>

      {/* Mobile Fixed Thumb-Zone Bottom Navigation Bar (60px + safe-area) */}
      <nav
        aria-label="Mobile workspace navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 safe-bottom"
      >
        <div className="grid grid-cols-5 h-[60px] items-stretch">
          {mobileTabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeNav === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => handleSelectNav(tab.id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[48px] text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap active:scale-95 ${
                  active ? 'text-emerald-700' : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-emerald-600"
                  />
                )}
                <Icon className="h-5 w-5" strokeWidth={active ? 2.25 : 1.75} aria-hidden="true" />
                <span className="leading-none tracking-tight">{tab.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            aria-expanded={moreSheetOpen}
            aria-label="More workspace options"
            onClick={() => setMoreSheetOpen(true)}
            className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[48px] text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap active:scale-95 ${
              isMoreActive || moreSheetOpen ? 'text-emerald-700' : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            {isMoreActive && (
              <span
                aria-hidden="true"
                className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-emerald-600"
              />
            )}
            <Menu className="h-5 w-5" strokeWidth={isMoreActive ? 2.25 : 1.75} aria-hidden="true" />
            <span className="leading-none tracking-tight">More</span>
          </button>
        </div>
      </nav>

      {/* Mobile "More" Bottom Sheet Drawer */}
      {moreSheetOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="More options"
          className="lg:hidden fixed inset-0 z-50 flex flex-col justify-end"
        >
          <div
            aria-hidden="true"
            onClick={() => setMoreSheetOpen(false)}
            className="absolute inset-0 bg-slate-900/50 backdrop-blur-[2px]"
          />
          <div className="relative bg-white rounded-t-3xl border-t border-slate-200 px-5 pt-2.5 pb-6 safe-bottom max-h-[85dvh] overflow-y-auto shadow-2xl">
            <div className="w-10 h-1 bg-slate-300 rounded-full mx-auto mb-3" aria-hidden="true" />

            <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-200">
              <div className="min-w-0">
                <div className="font-display text-sm font-bold text-slate-900 truncate">
                  {user.name} {user.role === 'ADMIN' ? '· Admin' : ''}
                </div>
                <div className="text-xs text-slate-500 truncate">{user.email}</div>
              </div>
              <button
                type="button"
                aria-label="Close menu"
                onClick={() => setMoreSheetOpen(false)}
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer shrink-0"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="py-2 divide-y divide-slate-100">
              <button
                type="button"
                onClick={() => {
                  setMoreSheetOpen(false);
                  setPlansModalOpen(true);
                }}
                className="w-full min-h-[52px] flex items-center justify-between gap-3 text-left text-sm font-medium text-slate-900 hover:text-emerald-700 cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <CreditCard className="h-5 w-5 text-slate-500" aria-hidden="true" />
                  <span>{t('nav_plans')}</span>
                </span>
                <span className="flex items-center gap-1.5 text-xs font-mono text-slate-500">
                  {currentPlan}
                  <ChevronRight className="h-4 w-4 text-slate-400" aria-hidden="true" />
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleSelectNav('automation')}
                className={`w-full min-h-[52px] flex items-center justify-between gap-3 text-left text-sm font-medium cursor-pointer ${
                  activeNav === 'automation' ? 'text-emerald-700' : 'text-slate-900'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Workflow className={`h-5 w-5 ${activeNav === 'automation' ? 'text-emerald-600' : 'text-slate-500'}`} aria-hidden="true" />
                  <span>{t('nav_automation')}</span>
                </span>
                <ChevronRight className="h-4 w-4 text-slate-400" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => handleSelectNav('security')}
                className={`w-full min-h-[52px] flex items-center justify-between gap-3 text-left text-sm font-medium cursor-pointer ${
                  activeNav === 'security' ? 'text-emerald-700' : 'text-slate-900'
                }`}
              >
                <span className="flex items-center gap-3">
                  <ShieldCheck className={`h-5 w-5 ${activeNav === 'security' ? 'text-emerald-600' : 'text-slate-500'}`} aria-hidden="true" />
                  <span>{t('nav_security')}</span>
                </span>
                <ChevronRight className="h-4 w-4 text-slate-400" aria-hidden="true" />
              </button>

              {user.role === 'ADMIN' && (
                <button
                  type="button"
                  onClick={() => handleSelectNav('admin')}
                  className={`w-full min-h-[52px] flex items-center justify-between gap-3 text-left text-sm font-medium cursor-pointer ${
                    activeNav === 'admin' ? 'text-emerald-700' : 'text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <UserCheck className={`h-5 w-5 ${activeNav === 'admin' ? 'text-emerald-600' : 'text-slate-500'}`} aria-hidden="true" />
                    <span>{t('nav_admin')}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 text-slate-400" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="pt-3 border-t border-slate-200">
              <LocaleCurrencyBar variant="sidebar" />
              <button
                type="button"
                onClick={handleLogout}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer active:scale-[0.98]"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span>{t('sign_out')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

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
