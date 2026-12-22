import { useEffect, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { fetchAdminAuditLogs, fetchAdminUsers } from '../lib/api';
import { formatTimestamp } from '../lib/registry';
import { MOSQUE_SCOPE_LABELS } from '../lib/screening';
import type {
  AdminUserView,
  AuditEntityType,
  AuthUser,
  VolunteerAuditEntry,
} from '../lib/types';

const ENTITY_LABELS: Record<AuditEntityType, string> = {
  opportunity: 'فرصة تطوعية (ن-1)',
  applicant: 'الفرز وتوكلنا',
  participation: 'رصد ساعات (ن-2)',
  closing_report: 'تقرير إغلاق (ن-3)',
  permit_cancellation: 'إلغاء تصاريح',
  blacklist: 'سجل الحظر',
  volunteer: 'ملف متطوع',
  user: 'مستخدمون',
};

const ACTION_LABELS: Record<VolunteerAuditEntry['action'], { label: string; colorClass: string }> = {
  created: { label: 'إنشاء', colorClass: 'text-[#006C35]' },
  updated: { label: 'تحديث', colorClass: 'text-amber-700' },
  reviewed: { label: 'مراجعة الإدارة', colorClass: 'text-sky-700' },
  imported: { label: 'استيراد متقدمين', colorClass: 'text-emerald-700' },
  finalized: { label: 'اعتماد نهائي', colorClass: 'text-[#003B1D]' },
  closed: { label: 'إغلاق وتوثيق', colorClass: 'text-[#003B1D]' },
  cancelled: { label: 'إلغاء', colorClass: 'text-red-700' },
  executed: { label: 'تنفيذ فوري', colorClass: 'text-red-800' },
  blocked: { label: 'إدراج بالحظر', colorClass: 'text-red-800' },
  unblocked: { label: 'فك الحظر', colorClass: 'text-[#006C35]' },
  deleted: { label: 'حذف', colorClass: 'text-red-700' },
  lookup: { label: 'استعلام هوية', colorClass: 'text-slate-700' },
  login_success: { label: 'تسجيل دخول', colorClass: 'text-[#006C35]' },
  login_failed: { label: 'فشل دخول', colorClass: 'text-amber-700' },
  lockout: { label: 'قفل مؤقت للحساب', colorClass: 'text-red-800' },
  password_changed: { label: 'تغيير كلمة المرور', colorClass: 'text-sky-700' },
  disabled: { label: 'تعطيل حساب', colorClass: 'text-red-700' },
};

interface AdminAuditViewProps {
  currentUser: AuthUser;
}

export function AdminAuditView({ currentUser }: AdminAuditViewProps) {
  const [entries, setEntries] = useState<VolunteerAuditEntry[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [users, setUsers] = useState<AdminUserView[]>([]);
  const [search, setSearch] = useState('');
  const [entityType, setEntityType] = useState<'all' | AuditEntityType>('all');
  const [actorFilter, setActorFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function loadLogs() {
    setLoading(true);
    setError('');
    try {
      const res = await fetchAdminAuditLogs({
        search,
        entityType,
        actor: actorFilter,
      });
      setEntries(res.entries);
      setTotalCount(res.totalCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل سجل التدقيق.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void fetchAdminUsers()
      .then((res) => setUsers(res.users))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadLogs();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [search, entityType, actorFilter]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-slate-900">
            سجل التدقيق والرقابة
          </h2>
          <p className="mt-1 text-xs text-slate-600 tabular-nums">
            عرض {entries.length} من أصل {totalCount} حدثاً موثقاً · نطاق:{' '}
            {MOSQUE_SCOPE_LABELS[currentUser.mosqueScope]}.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadLogs()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap self-start sm:self-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>تحديث السجل</span>
        </button>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {error}
        </div>
      ) : null}

      <section
        aria-label="تصفية سجل التدقيق"
        className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
      >
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1">
          <div className="relative flex-1 max-w-md">
            <label htmlFor="audit-search" className="sr-only">
              البحث في سجل التدقيق
            </label>
            <Search
              className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="audit-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث برقم المرجع أو اسم المستخدم أو ملخص الحدث..."
              className="block w-full rounded-lg border border-slate-300 bg-white pr-10 pl-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
            />
          </div>

          <div className="w-full sm:w-52">
            <label htmlFor="audit-actor" className="sr-only">
              تصفية حسب المستخدم
            </label>
            <select
              id="audit-actor"
              value={actorFilter}
              onChange={(e) => setActorFilter(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#006C35] focus:outline-none"
            >
              <option value="">جميع المستخدمين</option>
              {users.map((u) => (
                <option key={u.id} value={u.username}>
                  {u.fullName} ({u.username})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div
          role="group"
          aria-label="تصفية حسب النموذج"
          className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg self-start"
        >
          {(
            [
              { value: 'all', label: 'الكل' },
              { value: 'opportunity', label: 'الفرص (ن-1)' },
              { value: 'applicant', label: 'الفرز وتوكلنا' },
              { value: 'participation', label: 'الساعات (ن-2)' },
              { value: 'closing_report', label: 'الإغلاق (ن-3)' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.value}
              type="button"
              onClick={() => setEntityType(tab.value)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                entityType === tab.value
                  ? 'bg-white text-[#006C35] shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">جاري تحميل سجل التدقيق...</div>
        ) : entries.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            لا توجد أحداث تدقيق مطابقة لمرشحات البحث المحددة.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-medium whitespace-nowrap text-right">
                    التاريخ والوقت
                  </th>
                  <th className="px-4 py-3 font-medium whitespace-nowrap text-right">النموذج</th>
                  <th className="px-4 py-3 font-medium whitespace-nowrap text-right">الإجراء</th>
                  <th className="px-4 py-3 font-medium whitespace-nowrap text-right">
                    الرمز المرجعي
                  </th>
                  <th className="px-4 py-3 font-medium whitespace-nowrap text-right">
                    المنفذ بواسطة
                  </th>
                  <th className="px-4 py-3 font-medium text-right">ملخص الحدث</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {entries.map((entry) => {
                  const actionMeta = ACTION_LABELS[entry.action] ?? {
                    label: entry.action,
                    colorClass: 'text-slate-700',
                  };
                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono text-slate-600 tabular-nums whitespace-nowrap align-top">
                        {formatTimestamp(entry.performedAt)}
                      </td>
                      <td className="px-4 py-3 text-slate-700 whitespace-nowrap align-top">
                        {ENTITY_LABELS[entry.entityType] ?? entry.entityType}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap align-top">
                        <span className={`font-semibold ${actionMeta.colorClass}`}>
                          {actionMeta.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono font-semibold text-slate-900 whitespace-nowrap align-top">
                        <span dir="ltr" className="inline-block">
                          {entry.referenceCode}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-800 whitespace-nowrap align-top">
                        <span dir="ltr" className="inline-block">
                          {entry.performedByUsername}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-700 leading-relaxed min-w-[280px]">
                        {entry.summary}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
