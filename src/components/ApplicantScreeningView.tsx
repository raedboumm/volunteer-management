import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  Search,
  ShieldAlert,
  Upload,
  UserCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  bulkUpdateApplicantsStatus,
  downloadTawakkalnaExport,
  downloadVolunteeringSampleTemplate,
  fetchOpportunities,
  fetchOpportunityApplicants,
  finalizeOpportunityScreening,
  importOpportunityApplicants,
  updateApplicantStatus,
} from '../lib/api';
import { formatTimestamp } from '../lib/registry';
import {
  APPLICANT_STATUS_LABELS,
  canUserImportOrScreenApplicants,
  canUserScreenApplicants,
  canUserSubmitPermitCancellation,
  parseApplicantsXlsxBuffer,
  validateXlsxUploadMetadata,
  type ParsedPlatformImportResult,
} from '../lib/screening';
import type { PermitCancellationPrefill } from './PermitCancellationsAndBlacklistView';
import { useToast } from './ToastProvider';
import type {
  ApplicantStatus,
  AuthUser,
  MosqueType,
  VolunteerApplicant,
  VolunteerOpportunity,
} from '../lib/types';

interface ApplicantScreeningViewProps {
  currentUser: AuthUser;
  initialOpportunityId?: number | null;
  onConsumeInitialOpportunity?: () => void;
  onOpenHoursForOpportunity: (opportunityId: number) => void;
  onOpenPermitCancellation?: (prefill: PermitCancellationPrefill) => void;
}

const STATUS_STYLE: Record<ApplicantStatus, { textClass: string; bgClass: string }> = {
  pending: { textClass: 'text-amber-800', bgClass: 'bg-amber-50 border-amber-200' },
  accepted: { textClass: 'text-[#006C35]', bgClass: 'bg-emerald-50 border-emerald-200' },
  rejected: { textClass: 'text-red-800', bgClass: 'bg-red-50 border-red-200' },
};

export function ApplicantScreeningView({
  currentUser,
  initialOpportunityId = null,
  onConsumeInitialOpportunity,
  onOpenHoursForOpportunity,
  onOpenPermitCancellation,
}: ApplicantScreeningViewProps) {
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [opportunities, setOpportunities] = useState<VolunteerOpportunity[]>([]);
  const [selectedOppId, setSelectedOppId] = useState<number | null>(initialOpportunityId);
  const [activeOpp, setActiveOpp] = useState<VolunteerOpportunity | null>(null);
  const [applicants, setApplicants] = useState<VolunteerApplicant[]>([]);
  const [loadingOpps, setLoadingOpps] = useState(true);
  const [loadingApplicants, setLoadingApplicants] = useState(false);

  // Blacklist Enforcement Alerts
  const [blacklistAlert, setBlacklistAlert] = useState('');
  const [blockedImportHits, setBlockedImportHits] = useState<
    Array<{ fullName: string; idNumber: string; message: string }>
  >([]);

  // Filters & selection
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ApplicantStatus>('all');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);

  // Excel import preview state
  const [parsedImport, setParsedImport] = useState<ParsedPlatformImportResult | null>(null);
  const [importFilename, setImportFilename] = useState('');
  const [importing, setImporting] = useState(false);

  // Inline note editing
  const [editingNoteId, setEditingNoteId] = useState<number | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Finalize modal
  const [showFinalizeModal, setShowFinalizeModal] = useState(false);
  const [syncToN2OnFinalize, setSyncToN2OnFinalize] = useState(true);
  const [finalizing, setFinalizing] = useState(false);

  // Download loading
  const [downloadingFormat, setDownloadingFormat] = useState<'template' | 'xlsx' | 'csv' | null>(
    null
  );

  async function loadOpportunities() {
    setLoadingOpps(true);
    try {
      const res = await fetchOpportunities();
      setOpportunities(res.opportunities);
      if (res.opportunities.length > 0) {
        setSelectedOppId((prev) => {
          if (prev && res.opportunities.some((o) => o.id === prev)) return prev;
          if (
            initialOpportunityId &&
            res.opportunities.some((o) => o.id === initialOpportunityId)
          ) {
            return initialOpportunityId;
          }
          const withApplicants = res.opportunities.find((o) => o.applicantsCount > 0);
          return withApplicants?.id ?? res.opportunities[0].id;
        });
      } else {
        setSelectedOppId(null);
      }
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'تعذر تحميل الفرص التطوعية',
        message: err instanceof Error ? err.message : 'حدث خطأ غير متوقع.',
      });
    } finally {
      setLoadingOpps(false);
    }
  }

  async function loadApplicants(oppId: number) {
    setLoadingApplicants(true);
    setSelectedIds([]);
    try {
      const res = await fetchOpportunityApplicants(oppId);
      setActiveOpp(res.opportunity);
      setApplicants(res.applicants);
      setOpportunities((prev) =>
        prev.map((o) => (o.id === res.opportunity.id ? res.opportunity : o))
      );
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'تعذر تحميل قائمة المتقدمين',
        message: err instanceof Error ? err.message : 'حدث خطأ أثناء جلب بيانات الفرز.',
      });
    } finally {
      setLoadingApplicants(false);
    }
  }

  useEffect(() => {
    void loadOpportunities();
  }, []);

  useEffect(() => {
    if (initialOpportunityId && initialOpportunityId > 0) {
      setSelectedOppId(initialOpportunityId);
      onConsumeInitialOpportunity?.();
    }
  }, [initialOpportunityId]);

  useEffect(() => {
    setBlacklistAlert('');
    setBlockedImportHits([]);
    if (selectedOppId) {
      void loadApplicants(selectedOppId);
    } else {
      setActiveOpp(null);
      setApplicants([]);
    }
  }, [selectedOppId]);

  const counts = useMemo(() => {
    const summary = { total: applicants.length, pending: 0, accepted: 0, rejected: 0 };
    for (const a of applicants) {
      summary[a.screeningStatus] += 1;
    }
    return summary;
  }, [applicants]);

  const filteredApplicants = useMemo(() => {
    const q = search.trim().toLowerCase();
    return applicants.filter((a) => {
      if (statusFilter !== 'all' && a.screeningStatus !== statusFilter) return false;
      if (q) {
        const hay = `${a.fullName} ${a.idNumber} ${a.phone} ${a.skills} ${a.qualification}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [applicants, search, statusFilter]);

  async function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    const metaError = validateXlsxUploadMetadata(file);
    if (metaError) {
      showToast({
        variant: 'error',
        title: file.name.trim().toLowerCase().endsWith('.xlsx')
          ? 'حجم أو حالة الملف غير صالحة'
          : 'صيغة ملف غير مدعومة',
        message: metaError,
      });
      event.target.value = '';
      return;
    }

    try {
      const buffer = await file.arrayBuffer();
      const parsed = await parseApplicantsXlsxBuffer(buffer, file.name);
      setImportFilename(file.name);
      setParsedImport(parsed);

      if (parsed.rows.length === 0) {
        showToast({
          variant: 'warning',
          title: 'لم يتم استخراج متقدمين صالحين',
          message: 'تأكد من وجود أعمدة «الاسم الكامل» و«رقم الهوية» في الصف الأول من ملف Excel.',
        });
      }
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'تعذر قراءة ملف Excel',
        message: err instanceof Error ? err.message : 'تحقق من سلامة الملف وأعد المحاولة.',
      });
    } finally {
      event.target.value = '';
    }
  }

  async function handleConfirmImport() {
    if (!selectedOppId || !parsedImport || parsedImport.rows.length === 0) return;
    setImporting(true);
    setBlacklistAlert('');
    setBlockedImportHits([]);
    try {
      const res = await importOpportunityApplicants(selectedOppId, parsedImport.rows);
      setApplicants(res.applicants);
      setActiveOpp(res.opportunity);
      setOpportunities((prev) =>
        prev.map((o) => (o.id === res.opportunity.id ? res.opportunity : o))
      );
      setParsedImport(null);
      setImportFilename('');
      const hits = res.blockedHits ?? [];
      if (hits.length > 0) {
        setBlockedImportHits(hits);
        showToast({
          variant: 'warning',
          title: `تم استبعاد ${hits.length} متطوع مدرج في قائمة الحظر`,
          message: hits[0].message,
        });
      } else {
        showToast({
          variant: 'success',
          title: 'تم استيراد بيانات المتقدمين بنجاح',
          message: `إضافة ${res.insertedCount} متقدماً جديداً${
            res.updatedCount > 0 ? ` وتحديث ${res.updatedCount} سجل` : ''
          }.`,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'حدث خطأ أثناء حفظ البيانات المستوردة.';
      if (msg.includes('قائمة المحظورين')) {
        setBlacklistAlert(msg);
      }
      showToast({
        variant: 'error',
        title: 'تعذر استيراد المتقدمين',
        message: msg,
      });
    } finally {
      setImporting(false);
    }
  }

  async function handleDownloadTemplate() {
    setDownloadingFormat('template');
    try {
      const mosque: MosqueType =
        activeOpp?.mosque ??
        (currentUser.mosqueScope === 'المسجد النبوي' ? 'المسجد النبوي' : 'المسجد الحرام');
      const filename = await downloadVolunteeringSampleTemplate(mosque);
      showToast({
        variant: 'info',
        title: 'تم تنزيل نموذج منصة العمل التطوعي',
        message: `يمكنك تعبئة أو اختبار الاستيراد عبر الملف \u2066${filename}\u2069.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'تعذر تنزيل النموذج',
        message: err instanceof Error ? err.message : 'حدث خطأ.',
      });
    } finally {
      setDownloadingFormat(null);
    }
  }

  async function handleSingleStatusChange(
    applicant: VolunteerApplicant,
    nextStatus: ApplicantStatus,
    notesOverride?: string
  ) {
    setUpdatingId(applicant.id);
    setBlacklistAlert('');
    try {
      const res = await updateApplicantStatus(
        applicant.id,
        nextStatus,
        notesOverride !== undefined ? notesOverride : applicant.screeningNotes
      );
      setApplicants((prev) =>
        prev.map((a) => (a.id === res.applicant.id ? res.applicant : a))
      );
      setActiveOpp(res.opportunity);
      setOpportunities((prev) =>
        prev.map((o) => (o.id === res.opportunity.id ? res.opportunity : o))
      );
      setEditingNoteId(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'حدث خطأ.';
      if (msg.includes('قائمة المحظورين')) {
        setBlacklistAlert(msg);
      }
      showToast({
        variant: 'error',
        title: 'تعذر تحديث حالة المتقدم',
        message: msg,
      });
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleBulkStatus(nextStatus: ApplicantStatus) {
    if (!selectedOppId || selectedIds.length === 0) return;
    setBulkBusy(true);
    setBlacklistAlert('');
    try {
      const res = await bulkUpdateApplicantsStatus(selectedOppId, selectedIds, nextStatus);
      setApplicants(res.applicants);
      setActiveOpp(res.opportunity);
      setOpportunities((prev) =>
        prev.map((o) => (o.id === res.opportunity.id ? res.opportunity : o))
      );
      setSelectedIds([]);
      showToast({
        variant: 'success',
        title: 'تم تنفيذ الفرز الجماعي',
        message: `تم تحديث حالة ${res.updatedCount} متقدماً إلى (${APPLICANT_STATUS_LABELS[nextStatus]}).`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'حدث خطأ.';
      if (msg.includes('قائمة المحظورين')) {
        setBlacklistAlert(msg);
      }
      showToast({
        variant: 'error',
        title: 'تعذر تنفيذ الفرز الجماعي',
        message: msg,
      });
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleFinalizeConfirm() {
    if (!selectedOppId) return;
    setFinalizing(true);
    try {
      const res = await finalizeOpportunityScreening(selectedOppId, syncToN2OnFinalize);
      setActiveOpp(res.opportunity);
      setOpportunities((prev) =>
        prev.map((o) => (o.id === res.opportunity.id ? res.opportunity : o))
      );
      setShowFinalizeModal(false);
      showToast({
        variant: 'success',
        title: 'تم اعتماد القائمة النهائية للفرز',
        message: `اعتُمد ${res.acceptedCount} متطوعاً${
          res.syncedToN2Count > 0 ? ` وتم ترحيل ${res.syncedToN2Count} متطوعاً إلى كشف ن-2` : ''
        }. القائمة جاهزة للتصدير إلى منصة توكلنا.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'تعذر اعتماد القائمة النهائية',
        message: err instanceof Error ? err.message : 'حدث خطأ.',
      });
    } finally {
      setFinalizing(false);
    }
  }

  async function handleExportTawakkalna(format: 'xlsx' | 'csv') {
    if (!selectedOppId) return;
    setDownloadingFormat(format);
    try {
      const filename = await downloadTawakkalnaExport(selectedOppId, format);
      showToast({
        variant: 'success',
        title: 'تم تصدير قائمة منصة توكلنا',
        message: `تم تنزيل ملف الأسماء المعتمدة (\u2066${filename}\u2069) بصيغة جاهزة للرفع.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'تعذر التصدير لمنصة توكلنا',
        message: err instanceof Error ? err.message : 'تأكد من قبول متطوع واحد على الأقل.',
      });
    } finally {
      setDownloadingFormat(null);
    }
  }

  function toggleSelectAllFiltered() {
    const visibleIds = filteredApplicants.map((a) => a.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  }

  const capacityRatio = activeOpp
    ? Math.min(100, Math.round((counts.accepted / Math.max(activeOpp.volunteersNeeded, 1)) * 100))
    : 0;
  const canImportOrExportScreening = activeOpp
    ? canUserImportOrScreenApplicants(currentUser, activeOpp.mosque)
    : false;
  const canScreenApplicants = activeOpp
    ? canUserScreenApplicants(currentUser, activeOpp)
    : false;
  const sameAgencyOppsCount = activeOpp
    ? opportunities.filter((o) => o.agencyName === activeOpp.agencyName).length
    : 0;

  return (
    <div className="space-y-6">
      {/* Header & Opportunity Selector */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            استيراد المتقدمين والفرز والتصدير لمنصة توكلنا
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            إرفاق ملفات المتقدمين المسحوبة من منصة العمل التطوعي (Excel) داخل كل فرصة على حدة،
            وإتمام الفرز والاعتماد وتصدير قائمة توكلنا لكل فرصة بشكل مستقل.
          </p>
        </div>

        <div className="w-full lg:w-[26rem] shrink-0">
          <label htmlFor="screening-opp-select" className="block text-xs font-medium text-slate-700">
            اختر الفرصة التطوعية (قائمة متقدمين مستقلة لكل فرصة)
          </label>
          <select
            id="screening-opp-select"
            disabled={loadingOpps || opportunities.length === 0}
            value={selectedOppId ?? ''}
            onChange={(e) => setSelectedOppId(e.target.value ? Number(e.target.value) : null)}
            className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#006C35] focus:outline-none"
          >
            {opportunities.length === 0 ? (
              <option value="">لا توجد فرص متاحة في هذا النطاق</option>
            ) : (
              opportunities.map((opp) => (
                <option key={opp.id} value={opp.id}>
                  #{opp.id} · {opp.title} — {opp.agencyName} ({opp.acceptedApplicantsCount}/
                  {opp.volunteersNeeded})
                </option>
              ))
            )}
          </select>
        </div>
      </div>

      {/* Workflow Progress Strip (Clean editorial, zero-pill) */}
      <section
        aria-label="تسلسل سير العمل المعتمد للفرصة وقوائم المتقدمين"
        className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
      >
        <div className="text-xs">
          <span className="font-mono font-semibold text-[#006C35]">01.</span>{' '}
          <span className="font-semibold text-slate-900">رفع الفرصة من الوكالة (ن-1)</span>
          <p className="mt-1 text-slate-500">
            يرفع موظف الوكالة نموذج الفرصة مباشرة دون خطوة اعتماد ثنائي داخلي.
          </p>
        </div>
        <div className="text-xs">
          <span className="font-mono font-semibold text-[#006C35]">02.</span>{' '}
          <span className="font-semibold text-slate-900">الإطلاق في المنصة الخارجية</span>
          <p className="mt-1 text-slate-500">
            يستلم مشرف الحرم أو الموظف المفوض الطلب ويطلقه على منصة العمل التطوعي.
          </p>
        </div>
        <div className="text-xs">
          <span className="font-mono font-semibold text-[#006C35]">03.</span>{' '}
          <span className="font-semibold text-slate-900">إرفاق الأسماء والفرز داخل الفرصة</span>
          <p className="mt-1 text-slate-500">
            يرفق المشرف أو المفوض ملف Excel لكل فرصة، وتفرز الوكالة أو المشرف المتقدمين (قبول أو رفض فقط) وفق فرص كل جهة.
          </p>
        </div>
        <div className="text-xs">
          <span className="font-mono font-semibold text-[#006C35]">04.</span>{' '}
          <span className="font-semibold text-slate-900">تصدير قائمة توكلنا المعزولة</span>
          <p className="mt-1 text-slate-500">
            تُصدر القائمة النهائية لكل فرصة باستقلال تام حتى مع تعدد فرص الوكالة الواحدة.
          </p>
        </div>
      </section>

      {activeOpp ? (
        <>
          {/* Opportunity Summary + Capacity + Actions */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span className="font-mono font-semibold text-slate-700">#{activeOpp.id}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-[#006C35]">{activeOpp.mosque}</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeOpp.agencyName}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {activeOpp.startDate} إلى {activeOpp.endDate}
                  </span>
                  {activeOpp.screeningFinalizedAt ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-[#006C35]">
                        قائمة نهائية معتمدة ({formatTimestamp(activeOpp.screeningFinalizedAt)})
                      </span>
                    </>
                  ) : null}
                </div>
                <h2 className="text-lg font-bold text-slate-900">{activeOpp.title}</h2>
                <p className="text-xs text-slate-600 tabular-nums">
                  الموقع: {activeOpp.exactLocation} · الجنس المطلوب: {activeOpp.genderRequirement} ·
                  العدد المطلوب: <strong className="font-mono">{activeOpp.volunteersNeeded}</strong>{' '}
                  متطوع
                </p>
                {activeOpp.targetEntities ? (
                  <p className="text-xs text-[#003B1D] font-medium">
                    الجهات / الفرق المشاركة: {activeOpp.targetEntities}
                  </p>
                ) : null}
                {sameAgencyOppsCount > 1 ? (
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    عزل القوائم: توجد {sameAgencyOppsCount} فرص لنفس الوكالة — هذه القائمة معزولة
                    ومرتبطة بالفرصة #{activeOpp.id} فقط.
                  </p>
                ) : null}
              </div>

              {canImportOrExportScreening ? (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={counts.accepted === 0}
                    onClick={() => setShowFinalizeModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-[#006C35] hover:bg-emerald-100 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {activeOpp.screeningFinalizedAt
                        ? 'تحديث اعتماد القائمة النهائية'
                        : 'اعتماد القائمة النهائية'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={counts.accepted === 0 || downloadingFormat === 'csv'}
                    onClick={() => void handleExportTawakkalna('csv')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#006C35] px-4 py-2 text-xs font-medium text-white hover:bg-[#00552A] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {downloadingFormat === 'csv'
                        ? 'جاري التجهيز...'
                        : `تصدير لمنصة توكلنا CSV (${counts.accepted})`}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={counts.accepted === 0 || downloadingFormat === 'xlsx'}
                    onClick={() => void handleExportTawakkalna('xlsx')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{downloadingFormat === 'xlsx' ? 'جاري التجهيز...' : 'Excel'}</span>
                  </button>
                </div>
              ) : (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-700 shrink-0">
                  {currentUser.role === 'agency'
                    ? 'الفرز (قبول / رفض) متاح لفرص وكالتكم — الاعتماد وتصدير توكلنا عبر مشرف الحرم'
                    : 'متابعة للقراءة فقط (لم يُفوض لك مسار الفرز وتوكلنا)'}
                </div>
              )}
            </div>

            {/* Capacity Progress Bar */}
            <div className="pt-3 border-t border-slate-100 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
              <div className="lg:col-span-7">
                <div className="flex items-center justify-between text-xs mb-1.5 tabular-nums">
                  <span className="font-medium text-slate-700">
                    نسبة تغطية الاحتياج من المقبولين ({counts.accepted} من أصل{' '}
                    {activeOpp.volunteersNeeded})
                  </span>
                  <span className="font-mono font-semibold text-[#006C35]">{capacityRatio}%</span>
                </div>
                <div className="h-2.5 w-full rounded-sm bg-slate-100 overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      counts.accepted > activeOpp.volunteersNeeded ? 'bg-amber-600' : 'bg-[#006C35]'
                    }`}
                    style={{ width: `${capacityRatio}%` }}
                  />
                </div>
              </div>

              <div className="lg:col-span-5 flex flex-wrap items-center lg:justify-end gap-4 text-xs tabular-nums">
                <span>
                  إجمالي المتقدمين: <strong className="font-mono text-slate-900">{counts.total}</strong>
                </span>
                <span className="text-[#006C35]">
                  مقبول: <strong className="font-mono">{counts.accepted}</strong>
                </span>
                <span className="text-amber-700">
                  قيد الفرز: <strong className="font-mono">{counts.pending}</strong>
                </span>
                <span className="text-red-700">
                  مرفوض: <strong className="font-mono">{counts.rejected}</strong>
                </span>
              </div>
            </div>
          </section>

          {/* Excel Import Card (Supervisor / Delegated Staff only) */}
          {canImportOrExportScreening ? (
            <section
              aria-labelledby="excel-import-heading"
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
            >
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <h3 id="excel-import-heading" className="text-sm font-bold text-slate-900">
                    استيراد قائمة المتقدمين من منصة العمل التطوعي (Excel .xlsx) لهذه الفرصة (#{activeOpp.id})
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    ارفع ملف Excel بصيغة .xlsx فقط المسحوب من منصة العمل التطوعي (الحد الأقصى 5 ميجابايت،
                    5,000 صف، 20 عموداً) ليتم ربطه بهذه الفرصة فقط.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={downloadingFormat === 'template'}
                    onClick={() => void handleDownloadTemplate()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-[#006C35]" aria-hidden="true" />
                    <span>تنزيل نموذج Excel تجريبي</span>
                  </button>

                  <label className="inline-flex items-center gap-1.5 rounded-lg bg-[#003B1D] px-4 py-2 text-xs font-medium text-white hover:bg-[#00552A] cursor-pointer whitespace-nowrap">
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>رفع ملف Excel للمتقدمين</span>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".xlsx"
                      onChange={(e) => void handleFileSelect(e)}
                      className="sr-only"
                    />
                  </label>
                </div>
              </div>

            {parsedImport ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-xs space-y-1">
                    <p className="font-bold text-[#003B1D]">
                      معاينة الملف المرفوع:{' '}
                      <span dir="ltr" className="font-mono inline-block">
                        {importFilename}
                      </span>
                    </p>
                    <p className="text-slate-700 tabular-nums">
                      صفوف صالحة للاستيراد:{' '}
                      <strong className="font-mono text-[#006C35]">
                        {parsedImport.rows.length}
                      </strong>{' '}
                      · مكررات داخل الملف:{' '}
                      <strong className="font-mono">{parsedImport.duplicateCount}</strong> · صفوف
                      متجاهلة:{' '}
                      <strong className="font-mono">{parsedImport.skipped.length}</strong>
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setParsedImport(null);
                        setImportFilename('');
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      إلغاء
                    </button>
                    <button
                      type="button"
                      disabled={importing || parsedImport.rows.length === 0}
                      onClick={() => void handleConfirmImport()}
                      className="rounded-lg bg-[#006C35] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#00552A] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      {importing
                        ? 'جاري الاستيراد...'
                        : `اعتماد استيراد (${parsedImport.rows.length}) متقدم`}
                    </button>
                  </div>
                </div>

                {parsedImport.rows.length > 0 ? (
                  <div className="overflow-x-auto bg-white border border-slate-200 rounded-lg">
                    <table className="w-full text-right text-[11px]">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="px-3 py-2 font-medium">الاسم الكامل</th>
                          <th className="px-3 py-2 font-medium">رقم الهوية</th>
                          <th className="px-3 py-2 font-medium">الجوال</th>
                          <th className="px-3 py-2 font-medium">الجنس والمدينة</th>
                          <th className="px-3 py-2 font-medium">المؤهل والمهارات</th>
                          <th className="px-3 py-2 font-medium text-left">ساعات سابقة</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {parsedImport.rows.slice(0, 6).map((row) => (
                          <tr key={row.idNumber}>
                            <td className="px-3 py-2 font-medium text-slate-900">{row.fullName}</td>
                            <td className="px-3 py-2 font-mono text-slate-700" dir="ltr">
                              {row.idNumber}
                            </td>
                            <td className="px-3 py-2 font-mono text-slate-600" dir="ltr">
                              {row.phone || '—'}
                            </td>
                            <td className="px-3 py-2 text-slate-700">
                              {row.gender} · {row.city || '—'}
                            </td>
                            <td className="px-3 py-2 text-slate-600 max-w-xs truncate">
                              {[row.qualification, row.skills].filter(Boolean).join(' — ') || '—'}
                            </td>
                            <td className="px-3 py-2 text-left font-mono tabular-nums text-slate-800">
                              {row.previousHours}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {parsedImport.rows.length > 6 ? (
                      <div className="px-3 py-2 text-[11px] text-slate-500 border-t border-slate-100 tabular-nums">
                        وعدد {parsedImport.rows.length - 6} صفاً إضافياً جاهزاً للاستيراد.
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {parsedImport.skipped.length > 0 ? (
                  <div className="text-[11px] text-amber-900 space-y-0.5">
                    <p className="font-semibold">تنبيهات الصفوف المتجاهلة:</p>
                    {parsedImport.skipped.slice(0, 4).map((s, idx) => (
                      <p key={idx}>
                        صف {s.rowNumber}: {s.reason}
                        {s.rawName ? ` (${s.rawName})` : ''}
                      </p>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
            </section>
          ) : (
            <section className="rounded-xl border border-slate-200 bg-slate-50 px-5 py-3.5 text-xs text-slate-700">
              {currentUser.role === 'agency'
                ? 'يمكنكم قبول أو رفض المتقدمين وإضافة الملاحظات لفرص وكالتكم مباشرة أدناه؛ بينما يتولى مشرف الحرم والموظفون المفوضون استيراد ملف Excel واعتماد القائمة النهائية وتصدير قائمة منصة توكلنا.'
                : 'هذا العرض للقراءة فقط: الصلاحيات المفوضة لحسابك لا تتضمن استيراد قوائم المتقدمين أو اتخاذ قرار الفرز لهذه الفرصة.'}
            </section>
          )}

          {/* Persistent Blacklist Enforcement Alert */}
          {blacklistAlert || blockedImportHits.length > 0 ? (
            <div
              role="alert"
              className="rounded-xl border border-red-300 bg-red-50 px-5 py-4 text-xs text-red-900 space-y-2"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <ShieldAlert className="w-5 h-5 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1">
                    <p className="font-bold text-red-950">تنبيه منع من قائمة المحظورين</p>
                    {blacklistAlert ? <p className="leading-relaxed">{blacklistAlert}</p> : null}
                    {blockedImportHits.length > 0 ? (
                      <ul className="list-disc list-inside space-y-1 mt-1">
                        {blockedImportHits.map((hit) => (
                          <li key={hit.idNumber}>
                            <strong>{hit.fullName}</strong> (<span dir="ltr" className="font-mono">{hit.idNumber}</span>): {hit.message}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setBlacklistAlert('');
                    setBlockedImportHits([]);
                  }}
                  aria-label="إغلاق تنبيه الحظر"
                  className="p-1 text-red-700 hover:text-red-950 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          ) : null}

          {/* Screening Filter & Bulk Bar */}
          <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <label htmlFor="applicant-search" className="sr-only">
                  البحث في المتقدمين
                </label>
                <Search
                  className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="applicant-search"
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ابحث بالاسم أو رقم الهوية أو المهارات..."
                  className="block w-full rounded-lg border border-slate-300 bg-white pr-10 pl-3.5 py-2 text-xs text-slate-900 focus:border-[#006C35] focus:outline-none"
                />
              </div>

              <div
                role="group"
                aria-label="تصفية المتقدمين حسب حالة الفرز"
                className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg self-start"
              >
                {(
                  [
                    { value: 'all', label: `الكل (${counts.total})` },
                    { value: 'pending', label: `قيد الفرز (${counts.pending})` },
                    { value: 'accepted', label: `مقبول (${counts.accepted})` },
                    { value: 'rejected', label: `مرفوض (${counts.rejected})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.value}
                    type="button"
                    onClick={() => setStatusFilter(tab.value)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                      statusFilter === tab.value
                        ? 'bg-white text-[#006C35] shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {canScreenApplicants && selectedIds.length > 0 ? (
              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800 tabular-nums">
                  تم تحديد {selectedIds.length} متقدم
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => void handleBulkStatus('accepted')}
                    className="rounded-lg bg-[#006C35] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#00552A] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    قبول المحدد
                  </button>
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => void handleBulkStatus('rejected')}
                    className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-100 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    رفض المحدد
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50 cursor-pointer"
                  >
                    إلغاء التحديد
                  </button>
                </div>
              </div>
            ) : null}
          </section>

          {/* Applicants Table */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {loadingApplicants ? (
              <div className="p-8 text-center text-sm text-slate-500">
                جاري تحميل قائمة المتقدمين للفرصة...
              </div>
            ) : filteredApplicants.length === 0 ? (
              <div className="p-12 text-center space-y-3">
                <Users className="w-8 h-8 text-slate-300 mx-auto" aria-hidden="true" />
                <p className="text-sm font-medium text-slate-900">
                  {applicants.length === 0
                    ? 'لم يتم استيراد متقدمين لهذه الفرصة بعد'
                    : 'لا توجد أسماء مطابقة لمعايير التصفية'}
                </p>
                <p className="text-xs text-slate-500">
                  {canImportOrExportScreening
                    ? 'اسحب ملف Excel من منصة العمل التطوعي ثم ارفعه عبر زر «رفع ملف Excel للمتقدمين» أعلاه.'
                    : canScreenApplicants
                      ? 'ستظهر هنا قائمة المتقدمين لفرزهم (قبول أو رفض) فور إرفاق ملف Excel الخاص بهذه الفرصة من قِبل مشرف الحرم.'
                      : 'ستظهر هنا قائمة المتقدمين فور إرفاق ملف Excel الخاص بهذه الفرصة من قِبل مشرف الحرم.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      {canScreenApplicants ? (
                        <th className="px-3.5 py-3 w-10 text-center">
                          <input
                            type="checkbox"
                            aria-label="تحديد جميع المتقدمين المعروضين"
                            checked={
                              filteredApplicants.length > 0 &&
                              filteredApplicants.every((a) => selectedIds.includes(a.id))
                            }
                            onChange={toggleSelectAllFiltered}
                            className="rounded border-slate-300 text-[#006C35] focus:ring-[#006C35]"
                          />
                        </th>
                      ) : null}
                      <th className="px-3.5 py-3 font-medium">المتقدم</th>
                      <th className="px-3.5 py-3 font-medium whitespace-nowrap">رقم الهوية والجوال</th>
                      <th className="px-3.5 py-3 font-medium">المؤهل والمهارات</th>
                      <th className="px-3.5 py-3 font-medium text-left whitespace-nowrap">
                        ساعات سابقة
                      </th>
                      <th className="px-3.5 py-3 font-medium whitespace-nowrap">حالة الفرز</th>
                      {canScreenApplicants ? (
                        <th className="px-3.5 py-3 font-medium text-left whitespace-nowrap">
                          قرار الفرز
                        </th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredApplicants.map((applicant) => {
                      const isChecked = selectedIds.includes(applicant.id);
                      const statusStyle = STATUS_STYLE[applicant.screeningStatus];
                      const isBusy = updatingId === applicant.id;
                      return (
                        <tr key={applicant.id} className="hover:bg-slate-50/70 transition-colors">
                          {canScreenApplicants ? (
                            <td className="px-3.5 py-3 text-center">
                              <input
                                type="checkbox"
                                aria-label={`تحديد ${applicant.fullName}`}
                                checked={isChecked}
                                onChange={() =>
                                  setSelectedIds((prev) =>
                                    isChecked
                                      ? prev.filter((id) => id !== applicant.id)
                                      : [...prev, applicant.id]
                                  )
                                }
                                className="rounded border-slate-300 text-[#006C35] focus:ring-[#006C35]"
                              />
                            </td>
                          ) : null}
                          <td className="px-3.5 py-3">
                            <div className="font-semibold text-slate-900">{applicant.fullName}</div>
                            <div className="mt-0.5 text-[11px] text-slate-500">
                              {applicant.gender} · {applicant.ageGroup}
                              {applicant.city ? ` · ${applicant.city}` : ''}
                            </div>
                          </td>
                          <td className="px-3.5 py-3 font-mono text-slate-700 whitespace-nowrap">
                            <div dir="ltr" className="text-right">
                              {applicant.idNumber}
                            </div>
                            <div dir="ltr" className="text-[11px] text-slate-500 text-right">
                              {applicant.phone || '—'}
                            </div>
                          </td>
                          <td className="px-3.5 py-3 max-w-xs">
                            <div className="font-medium text-slate-800 truncate">
                              {applicant.qualification || '—'}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500 truncate">
                              {applicant.skills || '—'}
                            </div>
                            {canScreenApplicants && editingNoteId === applicant.id ? (
                              <div className="mt-1.5 flex items-center gap-1.5">
                                <input
                                  type="text"
                                  value={noteDraft}
                                  onChange={(e) => setNoteDraft(e.target.value)}
                                  placeholder="ملاحظة الفرز..."
                                  className="flex-1 rounded border border-slate-300 px-2 py-1 text-[11px] text-slate-900 focus:border-[#006C35] focus:outline-none"
                                />
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleSingleStatusChange(
                                      applicant,
                                      applicant.screeningStatus,
                                      noteDraft
                                    )
                                  }
                                  className="rounded bg-[#006C35] px-2 py-1 text-[11px] text-white cursor-pointer"
                                >
                                  حفظ
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingNoteId(null)}
                                  className="rounded border border-slate-300 px-2 py-1 text-[11px] text-slate-600 cursor-pointer"
                                >
                                  إلغاء
                                </button>
                              </div>
                            ) : (
                              <div className="mt-0.5 flex items-center gap-2 text-[11px]">
                                {applicant.screeningNotes ? (
                                  <span className="text-slate-600">{applicant.screeningNotes}</span>
                                ) : null}
                                {canScreenApplicants ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingNoteId(applicant.id);
                                      setNoteDraft(applicant.screeningNotes);
                                    }}
                                    className="text-[#006C35] hover:underline cursor-pointer"
                                  >
                                    {applicant.screeningNotes ? 'تعديل الملاحظة' : '+ إضافة ملاحظة'}
                                  </button>
                                ) : null}
                              </div>
                            )}
                          </td>
                          <td className="px-3.5 py-3 text-left font-mono font-semibold text-slate-800 tabular-nums whitespace-nowrap">
                            {applicant.previousHours}
                          </td>
                          <td className="px-3.5 py-3 whitespace-nowrap">
                            <span className={`inline-flex items-center gap-1 font-semibold ${statusStyle.textClass}`}>
                              {applicant.screeningStatus === 'accepted' ? (
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              ) : applicant.screeningStatus === 'rejected' ? (
                                <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                              ) : (
                                <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                              <span>{APPLICANT_STATUS_LABELS[applicant.screeningStatus]}</span>
                            </span>
                            {applicant.screenedByUsername ? (
                              <div className="mt-0.5 text-[10.5px] text-slate-500">
                                بواسطة{' '}
                                <span dir="ltr" className="font-mono">
                                  {applicant.screenedByUsername}
                                </span>
                              </div>
                            ) : null}
                          </td>
                          {canScreenApplicants ? (
                            <td className="px-3.5 py-3 text-left whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={isBusy || applicant.screeningStatus === 'accepted'}
                                  onClick={() => void handleSingleStatusChange(applicant, 'accepted')}
                                  className={`rounded-md border px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                                    applicant.screeningStatus === 'accepted'
                                      ? 'border-emerald-300 bg-emerald-100 text-[#003B1D] font-semibold'
                                      : 'border-emerald-200 bg-emerald-50 text-[#006C35] hover:bg-emerald-100'
                                  }`}
                                >
                                  قبول
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy || applicant.screeningStatus === 'rejected'}
                                  onClick={() => void handleSingleStatusChange(applicant, 'rejected')}
                                  className={`rounded-md border px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                                    applicant.screeningStatus === 'rejected'
                                      ? 'border-red-300 bg-red-100 text-red-900 font-semibold'
                                      : 'border-slate-200 bg-white text-red-700 hover:bg-red-50'
                                  }`}
                                >
                                  رفض
                                </button>
                                {onOpenPermitCancellation &&
                                canUserSubmitPermitCancellation(currentUser, activeOpp.mosque) ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onOpenPermitCancellation({
                                        agencyName: activeOpp.agencyName,
                                        mosque: activeOpp.mosque,
                                        opportunityId: activeOpp.id,
                                        opportunityOrEntityName: activeOpp.title,
                                        volunteerName: applicant.fullName,
                                        idNumber: applicant.idNumber,
                                      })
                                    }
                                    title="طلب إلغاء تصريح لهذا المتطوع"
                                    className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700 hover:bg-red-50 hover:text-red-800 hover:border-red-200 cursor-pointer"
                                  >
                                    إلغاء تصريح
                                  </button>
                                ) : null}
                              </div>
                            </td>
                          ) : null}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : !loadingOpps ? (
        <section className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500">
          لا توجد فرص تطوعية مسجلة في نطاقك حالياً لبدء الفرز.
        </section>
      ) : null}

      {/* Finalize Screening Modal */}
      {canImportOrExportScreening && showFinalizeModal && activeOpp ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="finalize-screening-title"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 id="finalize-screening-title" className="text-base font-bold text-slate-900">
                اعتماد القائمة النهائية للفرز
              </h2>
              <button
                type="button"
                onClick={() => setShowFinalizeModal(false)}
                aria-label="إغلاق نافذة الاعتماد"
                className="p-1 rounded text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-slate-700 space-y-2 leading-relaxed">
              <p>
                أنت على وشك اعتماد القائمة النهائية للمتطوعين المقبولين في فرصة{' '}
                <strong className="text-slate-900">«{activeOpp.title}»</strong>.
              </p>
              <p className="tabular-nums">
                عدد المتطوعين المقبولين المعتمدين:{' '}
                <strong className="font-mono text-[#006C35]">{counts.accepted}</strong> متطوع (من أصل{' '}
                <strong className="font-mono">{activeOpp.volunteersNeeded}</strong> مطلوباً).
              </p>
            </div>

            <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-[#F8FAF9] p-3 text-xs text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={syncToN2OnFinalize}
                onChange={(e) => setSyncToN2OnFinalize(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-[#006C35] focus:ring-[#006C35]"
              />
              <span>
                ترحيل بيانات المتطوعين المقبولين تلقائياً إلى كشف الساعات وسجل المتطوعين (ن-2)
                لتسهيل رصد ساعاتهم الميدانية لاحقاً.
              </span>
            </label>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setShowFinalizeModal(false);
                  onOpenHoursForOpportunity(activeOpp.id);
                }}
                className="text-xs text-[#006C35] hover:underline cursor-pointer"
              >
                الانتقال إلى كشف (ن-2)
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowFinalizeModal(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={finalizing}
                  onClick={() => void handleFinalizeConfirm()}
                  className="rounded-lg bg-[#006C35] px-4 py-2 text-xs font-medium text-white hover:bg-[#00552A] disabled:opacity-60 cursor-pointer"
                >
                  {finalizing ? 'جاري الاعتماد...' : 'تأكيد الاعتماد النهائي'}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
