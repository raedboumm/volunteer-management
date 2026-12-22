import { Suspense, lazy, useEffect, useState } from 'react';
import { LogOut, ShieldCheck } from 'lucide-react';
import { fetchDashboard, fetchMe, logout } from './lib/api';
import {
  canUserExecutePermitCancellation,
  canUserViewAuditLogs,
  getUserRoleDisplayLabel,
} from './lib/screening';
import { LoginView } from './components/LoginView';
import { ChangePasswordView } from './components/ChangePasswordView';
import { ViewLoadingFallback } from './components/LazyLoadingFallback';
import type { HoursAndClosingMode } from './components/HoursAndClosingView';
import type { PermitCancellationPrefill } from './components/PermitCancellationsAndBlacklistView';
import { ToastProvider } from './components/ToastProvider';
import type { AuthUser, OpportunityStatus } from './lib/types';

const VolunteerDashboardView = lazy(() =>
  import('./components/VolunteerDashboardView').then((m) => ({
    default: m.VolunteerDashboardView,
  }))
);
const OpportunitiesView = lazy(() =>
  import('./components/OpportunitiesView').then((m) => ({
    default: m.OpportunitiesView,
  }))
);
const ApplicantScreeningView = lazy(() =>
  import('./components/ApplicantScreeningView').then((m) => ({
    default: m.ApplicantScreeningView,
  }))
);
const HoursAndClosingView = lazy(() =>
  import('./components/HoursAndClosingView').then((m) => ({
    default: m.HoursAndClosingView,
  }))
);
const PermitCancellationsAndBlacklistView = lazy(() =>
  import('./components/PermitCancellationsAndBlacklistView').then((m) => ({
    default: m.PermitCancellationsAndBlacklistView,
  }))
);
const AdminGovernanceView = lazy(() =>
  import('./components/AdminGovernanceView').then((m) => ({
    default: m.AdminGovernanceView,
  }))
);

type ActiveTab =
  | 'dashboard'
  | 'opportunities'
  | 'screening'
  | 'records'
  | 'permits_blacklist'
  | 'governance';

export default function App() {
  return (
    <ToastProvider>
      <AppShell />
    </ToastProvider>
  );
}

function AppShell() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [booting, setBooting] = useState(true);
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [oppStatusFilter, setOppStatusFilter] = useState<'all' | OpportunityStatus>('all');
  const [screeningOppId, setScreeningOppId] = useState<number | null>(null);
  const [recordsMode, setRecordsMode] = useState<HoursAndClosingMode>('hours');
  const [hoursOppId, setHoursOppId] = useState<number | 'all'>('all');
  const [closingOppId, setClosingOppId] = useState<number | null>(null);
  const [permitPrefill, setPermitPrefill] = useState<PermitCancellationPrefill | null>(null);
  const [pendingPermitsBadge, setPendingPermitsBadge] = useState(0);
  const [returnedPermitsBadge, setReturnedPermitsBadge] = useState(0);

  async function refreshBadgeCounts(current: AuthUser | null) {
    if (!current || current.mustChangePassword) {
      setPendingPermitsBadge(0);
      setReturnedPermitsBadge(0);
      return;
    }
    try {
      const dash = await fetchDashboard();
      setPendingPermitsBadge(dash.stats.pendingPermitCancellationsCount ?? 0);
      setReturnedPermitsBadge(dash.stats.returnedPermitCancellationsCount ?? 0);
    } catch {
      // ignore badge fetch errors
    }
  }

  useEffect(() => {
    void fetchMe()
      .then((me) => {
        setUser(me);
        setActiveTab('dashboard');
        if (me && !me.mustChangePassword) {
          void refreshBadgeCounts(me);
        }
      })
      .finally(() => setBooting(false));
  }, []);

  async function handleSignOut() {
    await logout();
    setUser(null);
    setActiveTab('dashboard');
    setOppStatusFilter('all');
    setScreeningOppId(null);
    setRecordsMode('hours');
    setHoursOppId('all');
    setClosingOppId(null);
    setPermitPrefill(null);
    setPendingPermitsBadge(0);
    setReturnedPermitsBadge(0);
  }

  function handleNavigateOpportunities(status: 'all' | OpportunityStatus = 'all') {
    setOppStatusFilter(status);
    setActiveTab('opportunities');
  }

  function handleOpenScreeningForOpportunity(opportunityId: number) {
    setScreeningOppId(opportunityId);
    setActiveTab('screening');
  }

  function handleOpenHoursForOpportunity(opportunityId: number) {
    setHoursOppId(opportunityId);
    setRecordsMode('hours');
    setActiveTab('records');
  }

  function handleOpenClosingForOpportunity(opportunityId: number) {
    setClosingOppId(opportunityId);
    setRecordsMode('closing');
    setActiveTab('records');
  }

  function handleOpenPermitCancellation(prefill?: PermitCancellationPrefill) {
    setPermitPrefill(prefill ?? null);
    setActiveTab('permits_blacklist');
  }

  if (booting) {
    return (
      <div className="min-h-screen bg-[#F8FAF9] flex items-center justify-center text-sm text-slate-500">
        جاري التحقق من الجلسة...
      </div>
    );
  }

  if (!user) {
    return (
      <LoginView
        onSuccess={(authenticatedUser) => {
          setUser(authenticatedUser);
          setActiveTab('dashboard');
          setOppStatusFilter('all');
          setScreeningOppId(null);
          setHoursOppId('all');
          setClosingOppId(null);
          setPermitPrefill(null);
          if (!authenticatedUser.mustChangePassword) {
            void refreshBadgeCounts(authenticatedUser);
          }
        }}
      />
    );
  }

  if (user.mustChangePassword) {
    return (
      <ChangePasswordView
        currentUser={user}
        onSuccess={(updatedUser) => {
          setUser(updatedUser);
          setActiveTab('dashboard');
          void refreshBadgeCounts(updatedUser);
        }}
        onSignOut={handleSignOut}
      />
    );
  }

  const canSeeGovernance = canUserViewAuditLogs(user);
  const canExecutePermits =
    canUserExecutePermitCancellation(user, 'المسجد الحرام') ||
    canUserExecutePermitCancellation(user, 'المسجد النبوي');
  const permitNavBadge = canExecutePermits
    ? pendingPermitsBadge
    : user.role === 'agency'
      ? returnedPermitsBadge
      : 0;

  const navItems: Array<{
    id: ActiveTab;
    label: string;
    restricted?: boolean;
    badge?: number;
  }> = [
    { id: 'dashboard', label: 'لوحة التحكم' },
    { id: 'opportunities', label: 'الفرص التطوعية' },
    { id: 'screening', label: 'الفرز وتوكلنا' },
    { id: 'records', label: 'الساعات والتقارير' },
    {
      id: 'permits_blacklist',
      label: 'إلغاء التصاريح والحظر',
      badge: permitNavBadge > 0 ? permitNavBadge : undefined,
    },
    { id: 'governance', label: 'الحوكمة والفريق', restricted: true },
  ];

  const visibleNav = navItems.filter((item) => !item.restricted || canSeeGovernance);
  const roleLabel = getUserRoleDisplayLabel(user);

  return (
    <div className="min-h-screen bg-[#F8FAF9] flex flex-col overflow-x-clip">
      <header className="no-print bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('dashboard');
            }}
            className="inline-flex items-center gap-2.5 text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            <span className="w-8 h-8 rounded-lg bg-[#006C35] text-white inline-flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            </span>
            <span>إدارة العمل التطوعي</span>
          </a>

          <nav
            aria-label="التنقل الرئيسي"
            className="hidden md:flex items-center gap-4 lg:gap-5 text-sm font-medium overflow-x-auto"
          >
            {visibleNav.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id === 'opportunities') setOppStatusFilter('all');
                    if (item.id === 'records') {
                      setHoursOppId('all');
                    }
                    setActiveTab(item.id);
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  className={`py-5 border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                    isActive
                      ? 'border-[#006C35] text-[#006C35] font-semibold'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>{item.label}</span>
                  {item.badge ? (
                    <span className="rounded bg-red-600 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white leading-none">
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden lg:inline text-xs text-slate-600 whitespace-nowrap">
              <span dir="ltr" className="font-mono font-medium text-slate-900 inline-block">
                {user.username}
              </span>
              <span className="mx-1.5 text-slate-400" aria-hidden="true">
                ·
              </span>
              <span>{roleLabel}</span>
            </span>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>تسجيل الخروج</span>
            </button>
          </div>
        </div>

        {/* Mobile navigation row */}
        <nav
          aria-label="تنقل الجوال"
          className="md:hidden border-t border-slate-200 px-3 py-2 flex flex-wrap items-center gap-1.5 bg-[#F8FAF9]"
        >
          {visibleNav.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id === 'opportunities') setOppStatusFilter('all');
                  if (item.id === 'records') setHoursOppId('all');
                  setActiveTab(item.id);
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1 ${
                  isActive
                    ? 'bg-[#006C35] text-white'
                    : 'bg-white border border-slate-200 text-slate-700'
                }`}
              >
                <span>{item.label}</span>
                {item.badge ? (
                  <span className="rounded bg-red-600 px-1 py-0.5 font-mono text-[10px] font-bold text-white leading-none">
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>
      </header>

      <main id="top" className="flex-1 min-w-0 mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8 py-8">
        <Suspense fallback={<ViewLoadingFallback message="جاري تحميل القسم..." />}>
          {activeTab === 'dashboard' ? (
            <VolunteerDashboardView
              currentUser={user}
              onNavigateOpportunities={handleNavigateOpportunities}
              onNavigateScreening={() => {
                setScreeningOppId(null);
                setActiveTab('screening');
              }}
              onNavigateHours={() => {
                setHoursOppId('all');
                setRecordsMode('hours');
                setActiveTab('records');
              }}
              onNavigateClosing={() => {
                setRecordsMode('closing');
                setActiveTab('records');
              }}
              onNavigatePermits={() => setActiveTab('permits_blacklist')}
            />
          ) : null}

          {activeTab === 'opportunities' ? (
            <OpportunitiesView
              currentUser={user}
              initialStatusFilter={oppStatusFilter}
              onOpenScreeningForOpportunity={handleOpenScreeningForOpportunity}
              onOpenHoursForOpportunity={handleOpenHoursForOpportunity}
              onOpenClosingForOpportunity={handleOpenClosingForOpportunity}
            />
          ) : null}

          {activeTab === 'screening' ? (
            <ApplicantScreeningView
              currentUser={user}
              initialOpportunityId={screeningOppId}
              onConsumeInitialOpportunity={() => setScreeningOppId(null)}
              onOpenHoursForOpportunity={handleOpenHoursForOpportunity}
              onOpenPermitCancellation={handleOpenPermitCancellation}
            />
          ) : null}

          {activeTab === 'records' ? (
            <HoursAndClosingView
              currentUser={user}
              mode={recordsMode}
              onModeChange={setRecordsMode}
              hoursOppId={hoursOppId}
              closingOppId={closingOppId}
              onConsumeClosingOpp={() => setClosingOppId(null)}
              onOpenPermitCancellation={handleOpenPermitCancellation}
            />
          ) : null}

          {activeTab === 'permits_blacklist' ? (
            <PermitCancellationsAndBlacklistView
              currentUser={user}
              prefill={permitPrefill}
              onConsumePrefill={() => setPermitPrefill(null)}
              onDataMutated={() => void refreshBadgeCounts(user)}
            />
          ) : null}

          {activeTab === 'governance' && canSeeGovernance ? (
            <AdminGovernanceView currentUser={user} />
          ) : null}
        </Suspense>
      </main>
    </div>
  );
}
