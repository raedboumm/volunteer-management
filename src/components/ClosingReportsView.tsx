import { Suspense, lazy, useEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  FileCheck2,
  Printer,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  fetchClosingReportContext,
  fetchClosingReports,
  fetchOpportunities,
  saveClosingReport,
} from '../lib/api';
import { getTodayIsoDate } from '../lib/registry';
import { canUserManageHoursAndReports } from '../lib/screening';
import {
  MAX_CLOSING_PHOTOS,
  PERFORMANCE_RATINGS,
  validateClosingReportInput,
} from '../lib/volunteer';
import { PrintModalLoadingFallback } from './LazyLoadingFallback';
import { useToast } from './ToastProvider';

const OfficialN3PrintModal = lazy(() =>
  import('./OfficialFormsPreview').then((m) => ({
    default: m.OfficialN3PrintModal,
  }))
);
import type {
  AuthUser,
  ClosingDeadlineState,
  ClosingReport,
  ClosingReportFormInput,
  FieldPhotoItem,
  PerformanceRating,
  VolunteerOpportunity,
} from '../lib/types';

interface ClosingReportsViewProps {
  currentUser: AuthUser;
  initialOpportunityId?: number | null;
  onConsumeInitialOpportunity?: () => void;
}

const DEADLINE_META: Record<
  ClosingDeadlineState,
  { label: string; colorClass: string }
> = {
  submitted: { label: 'تم رفع تقرير الإغلاق', colorClass: 'text-[#006C35]' },
  upcoming: { label: 'الفرصة سارية / لم تنتهِ بعد', colorClass: 'text-slate-600' },
  due_soon: { label: 'مطلوب خلال مهلة 3 أيام عمل', colorClass: 'text-amber-700' },
  overdue: { label: 'متأخر عن مهلة 3 أيام عمل', colorClass: 'text-red-700' },
};

async function compressImageFile(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('تعذر قراءة الصورة المحددة.'));
      el.src = objectUrl;
    });

    const maxDim = 1000;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('تعذر معالجة الصورة في المتصفح.');
    }
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', 0.82);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function ClosingReportsView({
  currentUser,
  initialOpportunityId = null,
  onConsumeInitialOpportunity,
}: ClosingReportsViewProps) {
  const { showToast } = useToast();

  const [opportunities, setOpportunities] = useState<VolunteerOpportunity[]>([]);
  const [reports, setReports] = useState<ClosingReport[]>([]);
  const [loading, setLoading] = useState(true);

  const [activeOpp, setActiveOpp] = useState<VolunteerOpportunity | null>(null);
  const [n2Summary, setN2Summary] = useState<{
    volunteersCount: number;
    totalHours: number;
    rowsCount: number;
  }>({ volunteersCount: 0, totalHours: 0, rowsCount: 0 });
  const [form, setForm] = useState<ClosingReportFormInput | null>(null);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<keyof ClosingReportFormInput, string>>
  >({});
  const [loadingContext, setLoadingContext] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);

  const [printReport, setPrintReport] = useState<ClosingReport | null>(null);

  async function loadAll() {
    setLoading(true);
    try {
      const [oppRes, repRes] = await Promise.all([
        fetchOpportunities(),
        fetchClosingReports(),
      ]);
      setOpportunities(oppRes.opportunities);
      setReports(repRes.reports);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'تعذر تحميل بيانات تقارير الإغلاق',
        message: err instanceof Error ? err.message : 'حدث خطأ غير متوقع.',
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function openReportEditor(opportunityId: number) {
    setLoadingContext(true);
    setFieldErrors({});
    try {
      const ctx = await fetchClosingReportContext(opportunityId);
      setActiveOpp(ctx.opportunity);
      setN2Summary(ctx.n2Summary);
      const today = getTodayIsoDate();
      if (ctx.report) {
        setForm({
          opportunityId: ctx.report.opportunityId,
          referenceNumber: ctx.report.referenceNumber,
          reportDate: ctx.report.reportDate,
          attachmentsNote: ctx.report.attachmentsNote,
          participatingVolunteersCount: ctx.report.participatingVolunteersCount,
          totalVolunteerHours: ctx.report.totalVolunteerHours,
          beneficiariesCount: ctx.report.beneficiariesCount,
          achievement1: ctx.report.achievement1,
          achievement2: ctx.report.achievement2,
          achievement3: ctx.report.achievement3,
          overallRating: ctx.report.overallRating,
          distinguishedVolunteers: ctx.report.distinguishedVolunteers,
          challenges: ctx.report.challenges,
          suggestions: ctx.report.suggestions,
          fieldPhotos: ctx.report.fieldPhotos,
          endorserName: ctx.report.endorserName,
          endorserTitle: ctx.report.endorserTitle,
          endorserSignature: ctx.report.endorserSignature,
          endorserDate: ctx.report.endorserDate,
          markOpportunityClosed: true,
        });
      } else {
        setForm({
          opportunityId: ctx.opportunity.id,
          referenceNumber: `ن-3-${ctx.opportunity.id}-${today.slice(0, 4)}`,
          reportDate: today,
          attachmentsNote: ctx.n2Summary.rowsCount > 0 ? 'كشف الساعات المعتمد (ن-2)' : '',
          participatingVolunteersCount: ctx.n2Summary.volunteersCount,
          totalVolunteerHours: ctx.n2Summary.totalHours,
          beneficiariesCount: null,
          achievement1: '',
          achievement2: '',
          achievement3: '',
          overallRating: 'ممتاز',
          distinguishedVolunteers: '',
          challenges: '',
          suggestions: '',
          fieldPhotos: [],
          endorserName: ctx.opportunity.approverName || currentUser.fullName,
          endorserTitle: 'مسؤول الوكالة المستفيدة',
          endorserSignature: ctx.opportunity.approverSignature || currentUser.fullName,
          endorserDate: today,
          markOpportunityClosed: true,
        });
      }
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'تعذر فتح نموذج تقرير الإغلاق',
        message: err instanceof Error ? err.message : 'حدث خطأ أثناء جلب سياق الفرصة.',
      });
    } finally {
      setLoadingContext(false);
    }
  }

  useEffect(() => {
    if (initialOpportunityId && initialOpportunityId > 0) {
      void openReportEditor(initialOpportunityId);
      onConsumeInitialOpportunity?.();
    }
  }, [initialOpportunityId]);

  function handleSyncFromN2() {
    if (!form) return;
    setForm({
      ...form,
      participatingVolunteersCount: n2Summary.volunteersCount,
      totalVolunteerHours: n2Summary.totalHours,
    });
    showToast({
      variant: 'info',
      title: 'تمت المزامنة من كشف الساعات (ن-2)',
      message: `تم تحديث الأعداد إلى ${n2Summary.volunteersCount} متطوعاً و ${n2Summary.totalHours} ساعة.`,
    });
  }

  async function handlePhotoUpload(event: ChangeEvent<HTMLInputElement>) {
    const files = event.target.files;
    if (!files || !form) return;
    const remainingSlots = Math.max(0, MAX_CLOSING_PHOTOS - form.fieldPhotos.length);
    if (remainingSlots === 0) {
      showToast({
        variant: 'warning',
        title: 'الحد الأقصى للصور',
        message: `4 صور كافية — الحد الأقصى المسموح به هو ${MAX_CLOSING_PHOTOS} صور ميدانية لكل تقرير إغلاق.`,
      });
      event.target.value = '';
      return;
    }

    setUploadingPhotos(true);
    try {
      const selectedFiles = Array.from(files).slice(0, remainingSlots);
      const uploaded: FieldPhotoItem[] = [];
      for (const file of selectedFiles) {
        const dataUrl = await compressImageFile(file);
        uploaded.push({
          id: `photo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          dataUrl,
          caption: file.name.replace(/\.[^.]+$/, ''),
        });
      }
      setForm((prev) =>
        prev ? { ...prev, fieldPhotos: [...prev.fieldPhotos, ...uploaded] } : prev
      );
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'تعذر إرفاق الصور',
        message: err instanceof Error ? err.message : 'تحقق من صيغة ملف الصورة.',
      });
    } finally {
      setUploadingPhotos(false);
      event.target.value = '';
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!form) return;
    const validation = validateClosingReportInput(form);
    if (!validation.valid || !validation.normalized) {
      setFieldErrors(validation.errors);
      const firstErr = Object.values(validation.errors).find(Boolean);
      showToast({
        variant: 'error',
        title: 'يرجى استكمال الحقول المطلوبة',
        message: firstErr || 'تأكد من صحة البيانات المدخلة في التقرير.',
      });
      return;
    }

    setSaving(true);
    setFieldErrors({});
    try {
      const res = await saveClosingReport(validation.normalized);
      showToast({
        variant: 'success',
        title: 'تم حفظ تقرير الإغلاق (ن-3)',
        message: `تم توثيق التقرير للفرصة "${res.report.opportunityTitle}" بنجاح.`,
      });
      await loadAll();
      setActiveOpp(null);
      setForm(null);
    } catch (err) {
      const apiErr = err as Error & {
        fieldErrors?: Partial<Record<keyof ClosingReportFormInput, string>>;
      };
      if (apiErr.fieldErrors) setFieldErrors(apiErr.fieldErrors);
      showToast({
        variant: 'error',
        title: 'تعذر حفظ تقرير الإغلاق',
        message: apiErr.message,
      });
    } finally {
      setSaving(false);
    }
  }

  const reportByOppId = new Map<number, ClosingReport>();
  for (const rep of reports) {
    reportByOppId.set(rep.opportunityId, rep);
  }

  const sortedOpportunities = [...opportunities].sort((a, b) => {
    const aUnlaunched = a.status === 'pending' || a.status === 'returned';
    const bUnlaunched = b.status === 'pending' || b.status === 'returned';
    if (aUnlaunched !== bUnlaunched) return aUnlaunched ? 1 : -1;
    const priority: Record<ClosingDeadlineState, number> = {
      overdue: 0,
      due_soon: 1,
      upcoming: 2,
      submitted: 3,
    };
    return priority[a.closingDeadlineState] - priority[b.closingDeadlineState];
  });

  const canManageAnyReports =
    currentUser.mosqueScope === 'all'
      ? canUserManageHoursAndReports(currentUser, 'المسجد الحرام')
      : canUserManageHoursAndReports(currentUser, currentUser.mosqueScope);
  const canManageActiveOpp = activeOpp
    ? canUserManageHoursAndReports(currentUser, activeOpp.mosque)
    : false;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            تقارير إغلاق الفرص التطوعية (ن-3)
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            إعداد واعتماد التقرير الختامي خلال 3 أيام عمل من انتهاء الفرصة، مع ربط الإحصاءات تلقائياً
            بكشف الساعات (ن-2) وإرفاق الصور الميدانية.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadAll()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap self-start sm:self-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>تحديث القائمة</span>
        </button>
      </div>

      {!canManageAnyReports ? (
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-5 py-3 text-xs text-slate-700">
          {currentUser.role === 'agency'
            ? 'عرض للقراءة فقط: إعداد واعتماد تقارير الإغلاق (ن-3) يتم بواسطة مشرف الحرم أو الموظفين المفوضين؛ يمكنك استعراض وطباعة التقارير المعتمدة لفرص وكالتك.'
            : 'عرض للقراءة فقط: الصلاحيات المفوضة لحسابك لا تتضمن إعداد أو اعتماد تقارير الإغلاق (ن-3).'}
        </div>
      ) : null}

      {/* Form Editor Modal/Section */}
      {loadingContext ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
          جاري تحميل بيانات الفرصة وتقرير الإغلاق...
        </div>
      ) : null}

      {activeOpp && form && canManageActiveOpp ? (
        <section
          aria-labelledby="closing-report-form-title"
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
            <div>
              <h2 id="closing-report-form-title" className="text-lg font-bold text-[#003B1D]">
                نموذج (ن-3) — {activeOpp.title}
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                {activeOpp.agencyName} · {activeOpp.mosque} ({activeOpp.startDate} إلى{' '}
                {activeOpp.endDate})
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {reportByOppId.has(activeOpp.id) ? (
                <button
                  type="button"
                  onClick={() => setPrintReport(reportByOppId.get(activeOpp.id) ?? null)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>معاينة الطباعة</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setActiveOpp(null);
                  setForm(null);
                }}
                aria-label="إغلاق نموذج تقرير الإغلاق"
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <form onSubmit={handleSubmit} noValidate className="space-y-6">
            {/* Header fields */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label
                  htmlFor="n3-ref"
                  className="block text-xs font-medium text-slate-700"
                >
                  الرقم المرجعي
                </label>
                <input
                  id="n3-ref"
                  type="text"
                  value={form.referenceNumber}
                  onChange={(e) => setForm({ ...form, referenceNumber: e.target.value })}
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
                />
              </div>

              <div>
                <label
                  htmlFor="n3-date"
                  className="block text-xs font-medium text-slate-700"
                >
                  تاريخ التقرير *
                </label>
                <input
                  id="n3-date"
                  type="date"
                  value={form.reportDate}
                  onChange={(e) => setForm({ ...form, reportDate: e.target.value })}
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
                />
                {fieldErrors.reportDate ? (
                  <p className="mt-1 text-xs text-red-700">{fieldErrors.reportDate}</p>
                ) : null}
              </div>

              <div>
                <label
                  htmlFor="n3-attachments"
                  className="block text-xs font-medium text-slate-700"
                >
                  المرفقات
                </label>
                <input
                  id="n3-attachments"
                  type="text"
                  value={form.attachmentsNote}
                  onChange={(e) => setForm({ ...form, attachmentsNote: e.target.value })}
                  placeholder="كشف الساعات (ن-2)، صور ميدانية"
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
                />
              </div>
            </div>

            {/* Section 2: Achievements */}
            <div className="border-t border-slate-200 pt-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#003B1D]">ثانياً: الإنجازات والأرقام الفعلية</h3>
                <button
                  type="button"
                  onClick={handleSyncFromN2}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-[#006C35] hover:bg-emerald-100 cursor-pointer whitespace-nowrap self-start sm:self-auto tabular-nums"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    مزامنة من كشف ن-2 ({n2Summary.volunteersCount} متطوع · {n2Summary.totalHours} ساعة)
                  </span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label
                    htmlFor="n3-volunteers-count"
                    className="block text-xs font-medium text-slate-700"
                  >
                    عدد المتطوعين المشاركين *
                  </label>
                  <input
                    id="n3-volunteers-count"
                    type="number"
                    min={0}
                    value={form.participatingVolunteersCount}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        participatingVolunteersCount: Number(e.target.value),
                      })
                    }
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
                  />
                  {fieldErrors.participatingVolunteersCount ? (
                    <p className="mt-1 text-xs text-red-700">
                      {fieldErrors.participatingVolunteersCount}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label
                    htmlFor="n3-total-hours"
                    className="block text-xs font-medium text-slate-700"
                  >
                    إجمالي الساعات التطوعية *
                  </label>
                  <input
                    id="n3-total-hours"
                    type="number"
                    min={0}
                    step="0.5"
                    value={form.totalVolunteerHours}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        totalVolunteerHours: Number(e.target.value),
                      })
                    }
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
                  />
                  {fieldErrors.totalVolunteerHours ? (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.totalVolunteerHours}</p>
                  ) : null}
                </div>

                <div>
                  <label
                    htmlFor="n3-beneficiaries"
                    className="block text-xs font-medium text-slate-700"
                  >
                    عدد المستفيدين *
                  </label>
                  <input
                    id="n3-beneficiaries"
                    type="number"
                    min={0}
                    required
                    value={form.beneficiariesCount ?? ''}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        beneficiariesCount:
                          e.target.value === '' ? null : Number(e.target.value),
                      })
                    }
                    placeholder="إلزامي — مثال: 1500"
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
                  />
                  {fieldErrors.beneficiariesCount ? (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.beneficiariesCount}</p>
                  ) : null}
                </div>
              </div>

              <div className="space-y-3">
                <p className="text-xs font-medium text-slate-700">أبرز 3 أعمال منجزة:</p>
                <div className="grid grid-cols-1 gap-3">
                  <div>
                    <label htmlFor="n3-ach-1" className="sr-only">
                      الإنجاز الأول
                    </label>
                    <input
                      id="n3-ach-1"
                      type="text"
                      value={form.achievement1}
                      onChange={(e) => setForm({ ...form, achievement1: e.target.value })}
                      placeholder="1. الإنجاز الأول (مطلوب) *"
                      className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
                    />
                    {fieldErrors.achievement1 ? (
                      <p className="mt-1 text-xs text-red-700">{fieldErrors.achievement1}</p>
                    ) : null}
                  </div>
                  <div>
                    <label htmlFor="n3-ach-2" className="sr-only">
                      الإنجاز الثاني
                    </label>
                    <input
                      id="n3-ach-2"
                      type="text"
                      value={form.achievement2}
                      onChange={(e) => setForm({ ...form, achievement2: e.target.value })}
                      placeholder="2. الإنجاز الثاني"
                      className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
                    />
                  </div>
                  <div>
                    <label htmlFor="n3-ach-3" className="sr-only">
                      الإنجاز الثالث
                    </label>
                    <input
                      id="n3-ach-3"
                      type="text"
                      value={form.achievement3}
                      onChange={(e) => setForm({ ...form, achievement3: e.target.value })}
                      placeholder="3. الإنجاز الثالث"
                      className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Section 3: Evaluation & Challenges */}
            <div className="border-t border-slate-200 pt-5 space-y-4">
              <h3 className="text-sm font-bold text-[#003B1D]">ثالثاً: تقييم الأداء والتحديات</h3>

              <div>
                <span className="block text-xs font-medium text-slate-700 mb-2">
                  التقييم العام لأداء المتطوعين *
                </span>
                <div className="flex flex-wrap gap-2">
                  {PERFORMANCE_RATINGS.map((rating: PerformanceRating) => {
                    const selected = form.overallRating === rating;
                    return (
                      <button
                        key={rating}
                        type="button"
                        onClick={() => setForm({ ...form, overallRating: rating })}
                        className={`rounded-lg border px-4 py-2 text-xs font-medium transition-colors cursor-pointer ${
                          selected
                            ? 'border-[#006C35] bg-[#006C35] text-white'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {rating}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label
                    htmlFor="n3-distinguished"
                    className="block text-xs font-medium text-slate-700"
                  >
                    متطوعون متميزون
                  </label>
                  <textarea
                    id="n3-distinguished"
                    rows={3}
                    value={form.distinguishedVolunteers}
                    onChange={(e) =>
                      setForm({ ...form, distinguishedVolunteers: e.target.value })
                    }
                    placeholder="أسماء المتطوعين المتميزين إن وجدوا..."
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="n3-challenges"
                    className="block text-xs font-medium text-slate-700"
                  >
                    التحديات والملاحظات
                  </label>
                  <textarea
                    id="n3-challenges"
                    rows={3}
                    value={form.challenges}
                    onChange={(e) => setForm({ ...form, challenges: e.target.value })}
                    placeholder="أبرز التحديات الميدانية التي واجهت التنفيذ..."
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="n3-suggestions"
                    className="block text-xs font-medium text-slate-700"
                  >
                    مقترحات للفرص القادمة
                  </label>
                  <textarea
                    id="n3-suggestions"
                    rows={3}
                    value={form.suggestions}
                    onChange={(e) => setForm({ ...form, suggestions: e.target.value })}
                    placeholder="توصيات التحسين للفرص المماثلة مستقبلاً..."
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
                  />
                </div>
              </div>
            </div>

            {/* Section 4: Field Photos */}
            <div className="border-t border-slate-200 pt-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#003B1D]">رابعاً: الصور الميدانية *</h3>
                  <p className="text-xs text-slate-500">
                    إلزامي: إرفاق صور توثيقية من موقع التنفيذ (بحد أقصى {MAX_CLOSING_PHOTOS} صور كافية، وتُضغط تلقائياً قبل الحفظ).
                  </p>
                </div>

                <label
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium whitespace-nowrap self-start sm:self-auto ${
                    form.fieldPhotos.length >= MAX_CLOSING_PHOTOS
                      ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                      : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50 cursor-pointer'
                  }`}
                >
                  <Camera className="w-4 h-4 text-[#006C35]" aria-hidden="true" />
                  <span>
                    {uploadingPhotos
                      ? 'جاري رفع الصور...'
                      : `إرفاق صور ميدانية (${form.fieldPhotos.length}/${MAX_CLOSING_PHOTOS})`}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    disabled={uploadingPhotos || form.fieldPhotos.length >= MAX_CLOSING_PHOTOS}
                    onChange={(e) => void handlePhotoUpload(e)}
                    className="sr-only"
                  />
                </label>
              </div>

              {fieldErrors.fieldPhotos ? (
                <p className="text-xs text-red-700 font-medium">{fieldErrors.fieldPhotos}</p>
              ) : null}

              {form.fieldPhotos.length === 0 ? (
                <div className="rounded-lg border border-dashed border-amber-300 bg-amber-50/40 p-6 text-center text-xs text-slate-600">
                  يلزم إرفاق صورة ميدانية واحدة على الأقل (وحتى {MAX_CLOSING_PHOTOS} صور) لاعتماد تقرير الإغلاق.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {form.fieldPhotos.map((photo, index) => (
                    <div
                      key={photo.id}
                      className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50"
                    >
                      <div className="relative h-36 bg-slate-100">
                        <img
                          src={photo.dataUrl}
                          alt={photo.caption || `صورة ميدانية ${index + 1}`}
                          className="w-full h-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setForm({
                              ...form,
                              fieldPhotos: form.fieldPhotos.filter((p) => p.id !== photo.id),
                            })
                          }
                          aria-label={`حذف الصورة ${index + 1}`}
                          className="absolute top-2 left-2 rounded-md bg-white/90 p-1.5 text-red-700 hover:bg-white shadow-xs cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="p-2.5">
                        <label htmlFor={`caption-${photo.id}`} className="sr-only">
                          وصف الصورة
                        </label>
                        <input
                          id={`caption-${photo.id}`}
                          type="text"
                          value={photo.caption}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              fieldPhotos: form.fieldPhotos.map((p) =>
                                p.id === photo.id ? { ...p, caption: e.target.value } : p
                              ),
                            })
                          }
                          placeholder="وصف مختصر للصورة..."
                          className="block w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#006C35] focus:outline-none"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Agency Endorsement */}
            <div className="border-t border-slate-200 pt-5 space-y-4">
              <h3 className="text-sm font-bold text-[#003B1D]">اعتماد الوكالة المستفيدة</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label
                    htmlFor="n3-endorser-name"
                    className="block text-xs font-medium text-slate-700"
                  >
                    اسم المسؤول *
                  </label>
                  <input
                    id="n3-endorser-name"
                    type="text"
                    value={form.endorserName}
                    onChange={(e) => setForm({ ...form, endorserName: e.target.value })}
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#006C35] focus:outline-none"
                  />
                  {fieldErrors.endorserName ? (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.endorserName}</p>
                  ) : null}
                </div>

                <div>
                  <label
                    htmlFor="n3-endorser-title"
                    className="block text-xs font-medium text-slate-700"
                  >
                    الصفة *
                  </label>
                  <input
                    id="n3-endorser-title"
                    type="text"
                    value={form.endorserTitle}
                    onChange={(e) => setForm({ ...form, endorserTitle: e.target.value })}
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#006C35] focus:outline-none"
                  />
                  {fieldErrors.endorserTitle ? (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.endorserTitle}</p>
                  ) : null}
                </div>

                <div>
                  <label
                    htmlFor="n3-endorser-sig"
                    className="block text-xs font-medium text-slate-700"
                  >
                    التوقيع الإلكتروني
                  </label>
                  <input
                    id="n3-endorser-sig"
                    type="text"
                    value={form.endorserSignature}
                    onChange={(e) => setForm({ ...form, endorserSignature: e.target.value })}
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#006C35] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="n3-endorser-date"
                    className="block text-xs font-medium text-slate-700"
                  >
                    التاريخ *
                  </label>
                  <input
                    id="n3-endorser-date"
                    type="date"
                    value={form.endorserDate}
                    onChange={(e) => setForm({ ...form, endorserDate: e.target.value })}
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#006C35] focus:outline-none"
                  />
                  {fieldErrors.endorserDate ? (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.endorserDate}</p>
                  ) : null}
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 pt-1">
                <input
                  type="checkbox"
                  checked={true}
                  disabled
                  className="rounded border-slate-300 text-[#006C35]"
                />
                <span>
                  يتم تحويل حالة الفرصة التطوعية تلقائياً إلى «مغلقة ومنجزة» عند اعتماد وحفظ التقرير (إلزامي)
                </span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 pt-4">
              <button
                type="button"
                onClick={() => {
                  setActiveOpp(null);
                  setForm(null);
                }}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-[#006C35] px-5 py-2 text-xs font-medium text-white hover:bg-[#00552A] disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'جاري الحفظ...' : 'حفظ واعتماد تقرير الإغلاق (ن-3)'}
              </button>
            </div>
          </form>
        </section>
      ) : null}

      {/* Opportunities & Closing Deadline Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">
            جاري تحميل قائمة الفرص وتقارير الإغلاق...
          </div>
        ) : sortedOpportunities.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            لا توجد فرص تطوعية مسجلة حتى الآن.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-medium">الفرصة التطوعية</th>
                  <th className="px-4 py-3 font-medium">الوكالة المستفيدة</th>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">تاريخ الانتهاء</th>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">كشف الساعات (ن-2)</th>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">حالة مهلة الإغلاق (3 أيام عمل)</th>
                  <th className="px-4 py-3 font-medium text-left">إجراءات التقرير</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {sortedOpportunities.map((opp) => {
                  const existingReport = reportByOppId.get(opp.id) ?? null;
                  const isUnlaunched = opp.status === 'pending' || opp.status === 'returned';
                  const meta = DEADLINE_META[opp.closingDeadlineState];
                  const canManageRow = canUserManageHoursAndReports(currentUser, opp.mosque);
                  return (
                    <tr key={opp.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3.5">
                        <p className="font-semibold text-slate-900">{opp.title}</p>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {opp.mosque} · {opp.field}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-slate-700">{opp.agencyName}</td>
                      <td className="px-4 py-3.5 font-mono text-slate-700 tabular-nums whitespace-nowrap">
                        {opp.endDate}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-slate-800 tabular-nums whitespace-nowrap">
                        {opp.registeredVolunteersCount} متطوع · {opp.totalRecordedHours} ساعة
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        {isUnlaunched ? (
                          <span className="inline-flex items-center gap-1.5 font-medium text-slate-500">
                            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              {opp.status === 'returned'
                                ? 'مُعاد للنواقص (ن-1)'
                                : 'بانتظار اعتماد وإطلاق الفرصة (ن-1)'}
                            </span>
                          </span>
                        ) : (
                          <span className={`inline-flex items-center gap-1.5 font-semibold ${meta.colorClass}`}>
                            {opp.closingDeadlineState === 'submitted' ? (
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : opp.closingDeadlineState === 'overdue' ? (
                              <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            <span>{meta.label}</span>
                            {opp.closingDeadlineState === 'due_soon' ||
                            opp.closingDeadlineState === 'overdue' ? (
                              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                                ({opp.workingDaysSinceEnd} يوم عمل)
                              </span>
                            ) : null}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-left whitespace-nowrap">
                        {isUnlaunched && !existingReport ? (
                          <span className="text-[11px] text-slate-400">
                            يُتاح الإغلاق بعد إطلاق الفرصة
                          </span>
                        ) : (
                          <div className="inline-flex items-center gap-2">
                            {canManageRow ? (
                              <button
                                type="button"
                                onClick={() => void openReportEditor(opp.id)}
                                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                                  existingReport
                                    ? 'border border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                                    : 'bg-[#006C35] text-white hover:bg-[#00552A]'
                                }`}
                              >
                                <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>
                                  {existingReport
                                    ? 'تعديل التقرير (ن-3)'
                                    : 'إعداد تقرير الإغلاق (ن-3)'}
                                </span>
                              </button>
                            ) : !existingReport ? (
                              <span className="text-[11px] text-slate-500">
                                بانتظار رفع التقرير من المشرف
                              </span>
                            ) : null}

                            {existingReport ? (
                              <button
                                type="button"
                                onClick={() => setPrintReport(existingReport)}
                                aria-label={`معاينة وطباعة تقرير ${opp.title}`}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                              >
                                <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>معاينة وطباعة</span>
                              </button>
                            ) : null}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {printReport ? (
        <Suspense fallback={<PrintModalLoadingFallback />}>
          <OfficialN3PrintModal report={printReport} onClose={() => setPrintReport(null)} />
        </Suspense>
      ) : null}
    </div>
  );
}
