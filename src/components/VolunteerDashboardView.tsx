import { useEffect, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileWarning,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { fetchDashboard } from '../lib/api';
import { formatTimestamp } from '../lib/registry';
import {
  DELEGATED_PERMISSION_LABELS,
  MOSQUE_SCOPE_LABELS,
  canUserExecutePermitCancellation,
  canUserViewAuditLogs,
  hasDelegatedPermission,
} from '../lib/screening';
import { formatArabicMonthLabel } from '../lib/volunteer';
import type {
  AuthUser,
  MosqueScope,
  MosqueSplitMetric,
  OpportunityStatus,
  VolunteerAuditEntry,
  VolunteerDashboardStats,
} from '../lib/types';

interface VolunteerDashboardViewProps {
  currentUser: AuthUser;
  onNavigateOpportunities: (status?: 'all' | OpportunityStatus) => void;
  onNavigateScreening: () => void;
  onNavigateHours: () => void;
  onNavigateClosing: () => void;
  onNavigatePermits: () => void;
}

const CHART_COLORS = ['#006C35', '#0D9488', '#0284C7', '#B45309', '#475569', '#15803D'];

function FieldTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload?: { label: string; hours: number; count: number } }>;
}) {
  if (!active || !payload?.length || !payload[0]?.payload) return null;
  const item = payload[0].payload;
  return (
    <div dir="rtl" className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs shadow-md">
      <p className="font-semibold text-slate-900">{item.label}</p>
      <div className="mt-1 flex items-center gap-3 text-slate-600 tabular-nums">
        <span>
          الساعات: <strong className="font-mono text-slate-900">{item.hours}</strong>
        </span>
        <span aria-hidden="true">·</span>
        <span>
          الفرص: <strong className="font-mono text-slate-900">{item.count}</strong>
        </span>
      </div>
    </div>
  );
}

function VolunteerPieTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload?: { label: string; count: number; percentage: number } }>;
}) {
  if (!active || !payload?.length || !payload[0]?.payload) return null;
  const item = payload[0].payload;
  return (
    <div dir="rtl" className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs shadow-md">
      <p className="font-semibold text-slate-900">{item.label}</p>
      <div className="mt-1 flex items-center gap-3 text-slate-600 tabular-nums">
        <span>
          المتطوعون: <strong className="font-mono text-slate-900">{item.count}</strong>
        </span>
        <span aria-hidden="true">·</span>
        <span>
          النسبة: <strong className="font-mono text-slate-900">{item.percentage}%</strong>
        </span>
      </div>
    </div>
  );
}

export function VolunteerDashboardView({
  currentUser,
  onNavigateOpportunities,
  onNavigateScreening,
  onNavigateHours,
  onNavigateClosing,
  onNavigatePermits,
}: VolunteerDashboardViewProps) {
  const [stats, setStats] = useState<VolunteerDashboardStats | null>(null);
  const [recentLogs, setRecentLogs] = useState<VolunteerAuditEntry[]>([]);
  const [usersCount, setUsersCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      const res = await fetchDashboard();
      setStats(res.stats);
      setRecentLogs(res.recentAuditLogs);
      setUsersCount(res.usersCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات لوحة التحكم.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-8 w-72 bg-slate-200 rounded animate-pulse" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[1, 2, 3].map((idx) => (
            <div key={idx} className="h-44 bg-white border border-slate-200 rounded-xl p-5" />
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((idx) => (
            <div key={idx} className="h-24 bg-white border border-slate-200 rounded-xl p-4" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !stats) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-800">
        <p className="font-semibold">تعذر تحميل لوحة التحكم</p>
        <p className="mt-1">{error || 'حدث خطأ غير معروف'}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="mt-4 rounded-lg bg-red-700 px-4 py-2 text-xs font-medium text-white hover:bg-red-800 cursor-pointer"
        >
          إعادة المحاولة
        </button>
      </div>
    );
  }

  const totalHours = Math.max(stats.totalVolunteerHours, 1);

  const allPieSlices = [
    {
      key: 'makkah',
      label: 'المسجد الحرام' as const,
      count: stats.volunteerMosqueDistribution.makkah,
      color: '#006C35',
    },
    {
      key: 'madinah',
      label: 'المسجد النبوي' as const,
      count: stats.volunteerMosqueDistribution.madinah,
      color: '#0D9488',
    },
  ];
  const scopedPieLegend = allPieSlices.filter(
    (slice) => currentUser.mosqueScope === 'all' || slice.label === currentUser.mosqueScope
  );
  const scopedPieTotal = scopedPieLegend.reduce((sum, slice) => sum + slice.count, 0);
  const pieChartData = scopedPieLegend
    .map((slice) => ({
      ...slice,
      percentage: scopedPieTotal > 0 ? Math.round((slice.count / scopedPieTotal) * 1000) / 10 : 0,
    }))
    .filter((slice) => slice.count > 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            لوحة إدارة العمل التطوعي
          </h1>
          <p className="mt-1 text-sm text-slate-600 tabular-nums">
            متابعة طلبات الفرص (ن-1)، والفرز وتوكلنا، والساعات (ن-2)، وتقارير الإغلاق (ن-3) ·{' '}
            <strong className="font-semibold text-[#003B1D]">
              {MOSQUE_SCOPE_LABELS[currentUser.mosqueScope]}
            </strong>
            {currentUser.role === 'admin' || currentUser.role === 'supervisor' ? (
              <> · {usersCount} حسابات في النطاق.</>
            ) : currentUser.role === 'agency' ? (
              <> · حساب وكالة مستقل ({currentUser.agencyName || 'الوكالة المستفيدة'}).</>
            ) : (
              <>
                {' '}
                · المفوض:{' '}
                {(currentUser.delegatedPermissions ?? []).length > 0
                  ? (currentUser.delegatedPermissions ?? [])
                      .map((perm) => DELEGATED_PERMISSION_LABELS[perm])
                      .join('، ')
                  : 'عرض عام للفرص دون مهام مفوضة'}
                .
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>تحديث</span>
          </button>
          <button
            type="button"
            onClick={onNavigateScreening}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-[#006C35] hover:bg-emerald-100 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>الفرز وتوكلنا</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateOpportunities('all')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#006C35] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#00552A] transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>استعراض الفرص التطوعية</span>
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Actionable workflow alerts */}
      {(() => {
        const canExecutePermits =
          canUserExecutePermitCancellation(currentUser, 'المسجد الحرام') ||
          canUserExecutePermitCancellation(currentUser, 'المسجد النبوي');
        const showPendingPermits = canExecutePermits && stats.pendingPermitCancellationsCount > 0;
        const showReturnedPermits =
          !canExecutePermits && (stats.returnedPermitCancellationsCount ?? 0) > 0;
        const showPendingOpps =
          hasDelegatedPermission(currentUser, 'review_opportunities') &&
          stats.pendingReviewCount > 0;
        const showClosing =
          stats.dueClosingReportsCount > 0 || stats.overdueClosingReportsCount > 0;
        const showCancelledOpps = stats.cancelledCount > 0;
        const showBlacklistNotice = stats.activeBlacklistCount > 0;

        if (
          !showPendingPermits &&
          !showReturnedPermits &&
          !showPendingOpps &&
          stats.returnedCount === 0 &&
          !showClosing &&
          !showCancelledOpps &&
          !showBlacklistNotice
        ) {
          return null;
        }

        return (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {showPendingPermits ? (
              <button
                type="button"
                onClick={onNavigatePermits}
                className="text-right rounded-xl border border-red-200 bg-red-50 px-5 py-4 flex items-center justify-between gap-4 hover:bg-red-100/70 transition-colors cursor-pointer"
              >
                <div className="flex items-start gap-3">
                  <FileWarning className="w-5 h-5 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-semibold text-red-950 tabular-nums">
                      {stats.pendingPermitCancellationsCount} طلب إلغاء بطاقة / تصريح متطوع بانتظار التنفيذ الفوري
                    </p>
                    <p className="mt-0.5 text-xs text-red-800">
                      انتقل إلى قسم إلغاء التصاريح والحظر لتنفيذ الإلغاء (مع الحظر أو بدونه) أو إعادة الطلب للوكالة.
                    </p>
                  </div>
                </div>
                <ArrowLeft className="w-4 h-4 text-red-700 shrink-0" aria-hidden="true" />
              </button>
            ) : null}

            {showReturnedPermits ? (
              <button
                type="button"
                onClick={onNavigatePermits}
                className="text-right rounded-xl border border-orange-300 bg-orange-50 px-5 py-4 flex items-center justify-between gap-4 hover:bg-orange-100/70 transition-colors cursor-pointer"
              >
                <div className="flex items-start gap-3">
                  <FileWarning className="w-5 h-5 text-orange-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-semibold text-orange-950 tabular-nums">
                      {stats.returnedPermitCancellationsCount} طلب إلغاء تصريح أُعيد للوكالة للمراجعة والتعديل
                    </p>
                    <p className="mt-0.5 text-xs text-orange-800">
                      راجع ملاحظات الموظف المختص وعدّل الطلب لإعادة إرساله.
                    </p>
                  </div>
                </div>
                <ArrowLeft className="w-4 h-4 text-orange-700 shrink-0" aria-hidden="true" />
              </button>
            ) : null}

            {showPendingOpps ? (
              <button
                type="button"
                onClick={() => onNavigateOpportunities('pending')}
                className="text-right rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 flex items-center justify-between gap-4 hover:bg-amber-100/70 transition-colors cursor-pointer"
              >
                <div className="flex items-start gap-3">
                  <CalendarClock className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-semibold text-amber-950 tabular-nums">
                      {stats.pendingReviewCount} طلب فرصة (ن-1) بانتظار المراجعة والاعتماد
                    </p>
                    <p className="mt-0.5 text-xs text-amber-800">
                      انقر لاستعراض الطلبات الواردة وتعبئة قسم الإدارة العامة (رابعاً).
                    </p>
                  </div>
                </div>
                <ArrowLeft className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
              </button>
            ) : stats.returnedCount > 0 ? (
              <button
                type="button"
                onClick={() => onNavigateOpportunities('returned')}
                className="text-right rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 flex items-center justify-between gap-4 hover:bg-amber-100/70 transition-colors cursor-pointer"
              >
                <div className="flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-semibold text-amber-950 tabular-nums">
                      {stats.returnedCount} طلب أُعيد للنواقص ويتطلب استكمال البيانات
                    </p>
                    <p className="mt-0.5 text-xs text-amber-800">
                      راجع ملاحظات منسق الإدارة العامة وأعد إرسال الطلب.
                    </p>
                  </div>
                </div>
                <ArrowLeft className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
              </button>
            ) : null}

            {showClosing ? (
              <button
                type="button"
                onClick={onNavigateClosing}
                className={`text-right rounded-xl border px-5 py-4 flex items-center justify-between gap-4 transition-colors cursor-pointer ${
                  stats.overdueClosingReportsCount > 0
                    ? 'border-red-200 bg-red-50 hover:bg-red-100/70'
                    : 'border-amber-200 bg-amber-50 hover:bg-amber-100/70'
                }`}
              >
                <div className="flex items-start gap-3">
                  <AlertTriangle
                    className={`w-5 h-5 shrink-0 mt-0.5 ${
                      stats.overdueClosingReportsCount > 0 ? 'text-red-700' : 'text-amber-700'
                    }`}
                    aria-hidden="true"
                  />
                  <div>
                    <p
                      className={`text-sm font-semibold tabular-nums ${
                        stats.overdueClosingReportsCount > 0 ? 'text-red-950' : 'text-amber-950'
                      }`}
                    >
                      فرص منتهية تتطلب رفع تقرير الإغلاق (ن-3) ورصد الساعات (ن-2)
                    </p>
                    <p
                      className={`mt-0.5 text-xs tabular-nums ${
                        stats.overdueClosingReportsCount > 0 ? 'text-red-800' : 'text-amber-800'
                      }`}
                    >
                      {stats.overdueClosingReportsCount > 0
                        ? `${stats.overdueClosingReportsCount} متجاوزة لمهلة 3 أيام عمل · ${stats.dueClosingReportsCount} ضمن المهلة النظامية.`
                        : `${stats.dueClosingReportsCount} فرصة منتهية ضمن مهلة الرفع النظامية (3 أيام عمل).`}
                    </p>
                  </div>
                </div>
                <ArrowLeft
                  className={`w-4 h-4 shrink-0 ${
                    stats.overdueClosingReportsCount > 0 ? 'text-red-700' : 'text-amber-700'
                  }`}
                  aria-hidden="true"
                />
              </button>
            ) : null}

            {showCancelledOpps ? (
              <button
                type="button"
                onClick={() => onNavigateOpportunities('cancelled')}
                className="text-right rounded-xl border border-slate-300 bg-slate-50 px-5 py-4 flex items-center justify-between gap-4 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <div className="flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 text-slate-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900 tabular-nums">
                      {stats.cancelledCount} طلب فرصة تطوعية بحالة «ملغاة»
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600">
                      انقر لاستعراض طلبات الفرص الملغاة وأسباب إلغائها الموثقة.
                    </p>
                  </div>
                </div>
                <ArrowLeft className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
              </button>
            ) : null}

            {showBlacklistNotice ? (
              <button
                type="button"
                onClick={onNavigatePermits}
                className="text-right rounded-xl border border-slate-200 bg-white px-5 py-4 flex items-center justify-between gap-4 hover:border-red-300 transition-colors cursor-pointer"
              >
                <div className="flex items-start gap-3">
                  <ShieldAlert className="w-5 h-5 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900 tabular-nums">
                      سجل الملغى تصاريحهم وقائمة الحظر ({stats.activeBlacklistCount} محظور حالياً)
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600">
                      يُمنع قبول أو رصد ساعات أي متطوع مدرج في السجل لحين قرار الأدمن العام.
                    </p>
                  </div>
                </div>
                <ArrowLeft className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        );
      })()}

      {/* Primary 3-Column Summary Cards (Active Opportunities, Accepted Volunteers, Monthly Hours) */}
      <section aria-label="ملخص المؤشرات الرئيسية وتقسيم الحرمين" className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <SummarySplitCard
          title="الفرص النشطة"
          subtitle="الفرص المطلقة على المنصة حالياً"
          unitLabel="فرصة"
          metric={stats.activeOpportunities}
          mosqueScope={currentUser.mosqueScope}
          icon={<ClipboardList className="w-4 h-4 text-[#006C35]" aria-hidden="true" />}
          onClick={() => onNavigateOpportunities('published')}
        />
        <SummarySplitCard
          title="المتطوعون المقبولون"
          subtitle="معتمدون في قوائم الفرز وتوكلنا"
          unitLabel="متطوع"
          metric={stats.acceptedVolunteers}
          mosqueScope={currentUser.mosqueScope}
          icon={<UserCheck className="w-4 h-4 text-[#006C35]" aria-hidden="true" />}
          onClick={onNavigateScreening}
        />
        <SummarySplitCard
          title="ساعات التطوع المنجزة هذا الشهر"
          subtitle={`خلال شهر ${formatArabicMonthLabel(stats.currentMonthKey)}`}
          unitLabel="ساعة"
          metric={stats.monthlyCompletedHours}
          mosqueScope={currentUser.mosqueScope}
          icon={<Clock className="w-4 h-4 text-[#006C35]" aria-hidden="true" />}
          onClick={onNavigateHours}
        />
      </section>

      {/* Secondary 4-Column Cumulative Overview Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onNavigateOpportunities('all')}
          className="text-right bg-white border border-slate-200 hover:border-[#006C35]/40 rounded-xl p-4 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>إجمالي الفرص التطوعية</span>
            <ClipboardList className="w-4 h-4 text-slate-400" aria-hidden="true" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {stats.totalOpportunities}
          </div>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {stats.publishedCount} مطلقة · {stats.closedCount} مغلقة ومنجزة
          </p>
        </button>

        <button
          type="button"
          onClick={onNavigateHours}
          className="text-right bg-white border border-slate-200 hover:border-[#006C35]/40 rounded-xl p-4 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[#006C35]">
            <span>إجمالي الساعات التراكمي</span>
            <Clock className="w-4 h-4 text-[#006C35]" aria-hidden="true" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {stats.totalVolunteerHours}
          </div>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            عبر {stats.totalParticipations} مشاركة مرصودة في نموذج (ن-2)
          </p>
        </button>

        <button
          type="button"
          onClick={onNavigateHours}
          className="text-right bg-white border border-slate-200 hover:border-[#006C35]/40 rounded-xl p-4 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-600">
            <span>المتطوعون (بدون تكرار / بتكرار)</span>
            <Users className="w-4 h-4 text-slate-400" aria-hidden="true" />
          </div>
          <div className="mt-2 grid grid-cols-2 gap-3 items-baseline tabular-nums">
            <div>
              <div className="text-xl font-bold tracking-tight text-slate-900">
                {stats.totalUniqueVolunteers.toLocaleString('en-US')}
              </div>
              <div className="text-[11px] font-medium text-[#006C35]">بدون تكرار</div>
            </div>
            <div className="border-r border-slate-200 pr-3">
              <div className="text-xl font-bold tracking-tight text-slate-900">
                {stats.totalParticipations.toLocaleString('en-US')}
              </div>
              <div className="text-[11px] font-medium text-slate-500">بتكرار المشاركات</div>
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={onNavigateClosing}
          className="text-right bg-white border border-slate-200 hover:border-[#006C35]/40 rounded-xl p-4 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[#006C35]">
            <span>المستفيدون الموثقون</span>
            <CheckCircle2 className="w-4 h-4 text-[#006C35]" aria-hidden="true" />
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {stats.totalBeneficiaries.toLocaleString('en-US')}
          </div>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            من تقارير الإغلاق المعتمدة (ن-3)
          </p>
        </button>
      </div>

      {/* Charts Grid: Field Hours BarChart + Volunteer Mosque PieChart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section
          aria-labelledby="field-hours-heading"
          className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 flex flex-col"
        >
          <div className="pb-4 border-b border-slate-200">
            <h2 id="field-hours-heading" className="text-base font-semibold text-slate-900">
              توزيع الساعات التطوعية حسب المجال
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              إجمالي الساعات المرصودة في نموذج (ن-2) لكل مجال تطوعي
            </p>
          </div>
          {stats.fieldBreakdown.length === 0 ? (
            <div className="py-14 text-center text-sm text-slate-500">لا توجد ساعات مرصودة بعد.</div>
          ) : (
            <div dir="ltr" className="mt-5 h-[260px] w-full">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <BarChart
                  data={stats.fieldBreakdown}
                  layout="vertical"
                  margin={{ top: 4, right: 20, left: 4, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#E2E8F0" />
                  <XAxis
                    type="number"
                    tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'IBM Plex Mono, monospace' }}
                    axisLine={{ stroke: '#E2E8F0' }}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="label"
                    width={126}
                    tick={{ fill: '#1E293B', fontSize: 12, fontWeight: 500 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip cursor={{ fill: 'rgba(0, 108, 53, 0.06)' }} content={<FieldTooltip />} />
                  <Bar dataKey="hours" radius={[0, 5, 5, 0]} maxBarSize={22}>
                    {stats.fieldBreakdown.map((entry, idx) => (
                      <Cell key={entry.label} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section
          aria-labelledby="volunteer-mosque-pie-heading"
          className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between"
        >
          <div className="pb-4 border-b border-slate-200">
            <h2 id="volunteer-mosque-pie-heading" className="text-base font-semibold text-slate-900">
              {currentUser.mosqueScope === 'all'
                ? 'توزيع المتطوعين بين الحرمين'
                : `توزيع المتطوعين في ${currentUser.mosqueScope}`}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
              {currentUser.mosqueScope === 'all'
                ? 'نسبة وأعداد المتطوعين الفريدين (بدون تكرار أرقام الهويات) بين المسجد الحرام والمسجد النبوي'
                : `عدد المتطوعين الفريدين (بدون تكرار) المسجلين في نطاق ${currentUser.mosqueScope}`}
            </p>
          </div>

          {pieChartData.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-500">
              لا توجد مشاركات متطوعين مرصودة بعد.
            </div>
          ) : (
            <div className="mt-4 flex-1 flex flex-col justify-between gap-4">
              <div dir="ltr" className="relative h-[210px] w-full">
                <div
                  dir="rtl"
                  className="pointer-events-none absolute inset-0 z-0 flex flex-col items-center justify-center text-center"
                >
                  <span className="text-[11px] font-medium text-slate-500">إجمالي المشاركين</span>
                  <span className="text-2xl font-bold font-mono text-slate-900 tabular-nums">
                    {scopedPieTotal.toLocaleString('en-US')}
                  </span>
                </div>
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <PieChart>
                    <Pie
                      data={pieChartData}
                      dataKey="count"
                      nameKey="label"
                      cx="50%"
                      cy="50%"
                      innerRadius={56}
                      outerRadius={84}
                      paddingAngle={pieChartData.length > 1 ? 3 : 0}
                      stroke="#FFFFFF"
                      strokeWidth={2}
                    >
                      {pieChartData.map((entry) => (
                        <Cell key={entry.key} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      wrapperStyle={{ zIndex: 30, outline: 'none' }}
                      content={<VolunteerPieTooltip />}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>

              <div className="pt-3 border-t border-slate-100 space-y-2 text-xs tabular-nums">
                {scopedPieLegend.map((item) => {
                  const pct =
                    scopedPieTotal > 0 ? Math.round((item.count / scopedPieTotal) * 1000) / 10 : 0;
                  return (
                    <div key={item.key} className="flex items-center justify-between gap-3">
                      <span className="flex items-center gap-2 font-medium text-slate-800">
                        <span
                          className="w-2.5 h-2.5 rounded-xs shrink-0"
                          style={{ backgroundColor: item.color }}
                          aria-hidden="true"
                        />
                        <span>{item.label}</span>
                      </span>
                      <span className="text-slate-600">
                        <strong className="font-mono text-slate-900">
                          {item.count.toLocaleString('en-US')}
                        </strong>{' '}
                        متطوع · <strong className="font-mono text-slate-900">{pct}%</strong>
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Middle 2-Column: Statuses/Mosque Hours + Top Agencies */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section
          aria-labelledby="mosque-split-heading"
          className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between"
        >
          <div>
            <div className="pb-4 border-b border-slate-200">
              <h2 id="mosque-split-heading" className="text-base font-semibold text-slate-900">
                {currentUser.mosqueScope === 'all'
                  ? 'الساعات والفرص وحالات الطلبات'
                  : `إحصاءات ${currentUser.mosqueScope} وحالات الطلبات`}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {currentUser.mosqueScope === 'all'
                  ? 'المسجد الحرام والمسجد النبوي وحالة دورة حياة الفرص (ن-1)'
                  : `بيانات معزولة لنطاق ${currentUser.mosqueScope} فقط`}
              </p>
            </div>

            <div className="mt-4 space-y-4">
              {stats.mosqueBreakdown
                .filter((m) => currentUser.mosqueScope === 'all' || m.label === currentUser.mosqueScope)
                .map((m) => {
                  const pct = Math.round((m.hours / totalHours) * 100);
                  return (
                    <div key={m.label}>
                      <div className="flex items-center justify-between text-xs mb-1.5 tabular-nums">
                        <span className="font-semibold text-slate-900">{m.label}</span>
                        <span className="text-slate-600">
                          <strong className="font-mono text-slate-900">{m.hours}</strong> ساعة ·{' '}
                          {m.count} فرص ({pct}%)
                        </span>
                      </div>
                      <div className="h-2.5 w-full rounded-sm bg-slate-100 overflow-hidden">
                        <div
                          className={m.label === 'المسجد الحرام' ? 'h-full bg-[#006C35]' : 'h-full bg-[#0D9488]'}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-200">
            <h3 className="text-xs font-semibold text-slate-700 mb-3">حالات الفرص (ن-1)</h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {stats.statusBreakdown.map((item) => (
                <button
                  key={item.status}
                  type="button"
                  onClick={() => onNavigateOpportunities(item.status)}
                  className="text-right rounded-lg border border-slate-200 bg-[#F8FAF9] px-3 py-2 hover:border-[#006C35]/40 transition-colors cursor-pointer"
                >
                  <div className="text-[11px] text-slate-600 truncate">{item.label}</div>
                  <div className="mt-0.5 text-base font-bold font-mono text-slate-900 tabular-nums">
                    {item.count}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </section>

        <section
          aria-labelledby="agencies-heading"
          className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6"
        >
          <div className="pb-4 border-b border-slate-200">
            <h2 id="agencies-heading" className="text-base font-semibold text-slate-900">
              الوكالات المستفيدة الأعلى مساهمة
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              عدد الفرص والساعات التطوعية المرصودة لكل وكالة
            </p>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 font-medium text-right">الوكالة / الإدارة</th>
                  <th className="py-2.5 font-medium text-left">الفرص</th>
                  <th className="py-2.5 font-medium text-left">الساعات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stats.topAgencies.map((agency) => (
                  <tr key={agency.label}>
                    <td className="py-2.5 font-medium text-slate-900">{agency.label}</td>
                    <td className="py-2.5 text-left font-mono text-slate-700 tabular-nums">
                      {agency.count}
                    </td>
                    <td className="py-2.5 text-left font-mono font-semibold text-[#006C35] tabular-nums">
                      {agency.hours}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Bottom: Recent Activity (Visible to Admin & Supervisors only) */}
      {canUserViewAuditLogs(currentUser) ? (
        <section
          aria-labelledby="recent-volunteer-audit"
          className="bg-white border border-slate-200 rounded-xl p-6"
        >
          <div className="pb-4 border-b border-slate-200">
            <h2 id="recent-volunteer-audit" className="text-base font-semibold text-slate-900">
              أحدث العمليات الميدانية والإدارية
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              سجل الحركة الزمني لطلبات الفرص (ن-1)، ورصد الساعات (ن-2)، وتقارير الإغلاق (ن-3)
            </p>
          </div>
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-x-8 divide-y md:divide-y-0 mt-2">
            {recentLogs.slice(0, 6).map((log) => (
              <li key={log.id} className="py-3 text-xs border-b border-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span dir="ltr" className="font-mono font-semibold text-[#006C35]">
                      {log.referenceCode}
                    </span>
                    <span className="text-slate-400" aria-hidden="true">
                      ·
                    </span>
                    <span dir="ltr" className="font-mono text-slate-700">
                      {log.performedByUsername}
                    </span>
                  </div>
                  <span className="font-mono text-slate-500 tabular-nums">
                    {formatTimestamp(log.performedAt)}
                  </span>
                </div>
                <p className="mt-1 text-slate-700 leading-relaxed">{log.summary}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

interface SummarySplitCardProps {
  title: string;
  subtitle: string;
  unitLabel: string;
  metric: MosqueSplitMetric;
  mosqueScope: MosqueScope;
  icon: ReactNode;
  onClick: () => void;
}

function SummarySplitCard({
  title,
  subtitle,
  unitLabel,
  metric,
  mosqueScope,
  icon,
  onClick,
}: SummarySplitCardProps) {
  const showMakkah = mosqueScope === 'all' || mosqueScope === 'المسجد الحرام';
  const showMadinah = mosqueScope === 'all' || mosqueScope === 'المسجد النبوي';
  const safeTotal = metric.total > 0 ? metric.total : 0;
  const makkahPct = safeTotal > 0 ? Math.round((metric.makkah / safeTotal) * 100) : 0;
  const madinahPct = safeTotal > 0 ? Math.max(0, 100 - makkahPct) : 0;

  return (
    <button
      type="button"
      onClick={onClick}
      className="text-right bg-white border border-slate-200 hover:border-[#006C35]/50 rounded-xl p-5 transition-colors cursor-pointer flex flex-col justify-between"
    >
      <div>
        <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#003B1D]">
          <span>{title}</span>
          {icon}
        </div>
        <div className="mt-2.5 flex items-baseline gap-2 tabular-nums">
          <span className="text-3xl font-bold tracking-tight text-slate-900 font-mono">
            {metric.total.toLocaleString('en-US')}
          </span>
          <span className="text-xs font-medium text-slate-500">{unitLabel}</span>
        </div>
        <p className="mt-1 text-xs text-slate-500">{subtitle}</p>
      </div>

      <div className="mt-4 pt-3.5 border-t border-slate-100 space-y-2">
        {mosqueScope === 'all' ? (
          <div className="h-1.5 w-full rounded-sm bg-slate-100 overflow-hidden flex">
            {safeTotal > 0 ? (
              <>
                <div
                  className="h-full bg-[#006C35]"
                  style={{ width: `${makkahPct}%` }}
                  aria-hidden="true"
                />
                <div
                  className="h-full bg-[#0D9488]"
                  style={{ width: `${madinahPct}%` }}
                  aria-hidden="true"
                />
              </>
            ) : null}
          </div>
        ) : null}

        <div className="space-y-1.5 text-xs tabular-nums">
          {showMakkah ? (
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-700 font-medium flex items-center gap-2">
                <span className="w-2 h-2 rounded-xs bg-[#006C35] shrink-0" aria-hidden="true" />
                <span>المسجد الحرام</span>
              </span>
              <span className="font-mono font-semibold text-slate-900">
                {metric.makkah.toLocaleString('en-US')}
              </span>
            </div>
          ) : null}

          {showMadinah ? (
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-700 font-medium flex items-center gap-2">
                <span className="w-2 h-2 rounded-xs bg-[#0D9488] shrink-0" aria-hidden="true" />
                <span>المسجد النبوي</span>
              </span>
              <span className="font-mono font-semibold text-slate-900">
                {metric.madinah.toLocaleString('en-US')}
              </span>
            </div>
          ) : null}
        </div>
      </div>
    </button>
  );
}

