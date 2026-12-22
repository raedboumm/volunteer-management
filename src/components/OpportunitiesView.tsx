import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileText,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  cancelOpportunityRequest,
  createOpportunityRequest,
  deleteOpportunityRequest,
  fetchOpportunities,
  reviewOpportunityRequest,
  updateOpportunityRequest,
} from '../lib/api';
import { getTodayIsoDate } from '../lib/registry';
import {
  canUserCancelOpportunity,
  canUserDeleteOpportunity,
  canUserEditOpportunity,
  canUserReviewOpportunity,
  MOSQUE_SCOPE_LABELS,
} from '../lib/screening';
import {
  AGE_GROUPS,
  MADINAH_WORK_LOCATIONS,
  MAKKAH_WORK_LOCATIONS,
  MAX_SHIFT_HOURS,
  MAX_SHIFT_MINUTES,
  MIN_PUBLISH_BEFORE_START_DAYS,
  MIN_REQUEST_BEFORE_START_DAYS,
  MOSQUE_OPTIONS,
  OPPORTUNITY_STATUS_LABELS,
  OTHER_OPTION,
  PARTNER_TEAMS_AND_ENTITIES,
  PRH_AGENCIES,
  VOLUNTEER_FIELDS,
  WORK_SHIFT_PRESET_TIMES,
  addCalendarDays,
  calculateShiftDurationMinutes,
  diffCalendarDays,
  extractTimeRangesFromShiftText,
  formatShiftRangeLabel,
  parseTargetEntitiesList,
  serializeTargetEntitiesList,
  validateAdminReviewInput,
  validateOpportunityCancellationReason,
  validateOpportunityInput,
} from '../lib/volunteer';
import { PrintModalLoadingFallback } from './LazyLoadingFallback';
import { useToast } from './ToastProvider';

const OfficialN1PrintModal = lazy(() =>
  import('./OfficialFormsPreview').then((m) => ({
    default: m.OfficialN1PrintModal,
  }))
);
import type {
  AuthUser,
  GenderRequirement,
  MosqueType,
  OpportunityAdminReviewInput,
  OpportunityFormInput,
  OpportunityStatus,
  VolunteerOpportunity,
} from '../lib/types';

interface OpportunitiesViewProps {
  currentUser: AuthUser;
  initialStatusFilter?: 'all' | OpportunityStatus;
  onOpenScreeningForOpportunity: (opportunityId: number) => void;
  onOpenHoursForOpportunity: (opportunityId: number) => void;
  onOpenClosingForOpportunity: (opportunityId: number) => void;
}

function splitLocations(raw: string): string[] {
  return raw
    .split(/[،,\n]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function buildDefaultForm(user: AuthUser): OpportunityFormInput {
  const today = getTodayIsoDate();
  const start = addCalendarDays(today, MIN_REQUEST_BEFORE_START_DAYS);
  const publish = addCalendarDays(start, -MIN_PUBLISH_BEFORE_START_DAYS);
  const end = addCalendarDays(start, 4);
  const lockedMosque: MosqueType =
    user.mosqueScope === 'المسجد النبوي' ? 'المسجد النبوي' : 'المسجد الحرام';
  const lockedCity = lockedMosque === 'المسجد النبوي' ? 'المدينة المنورة' : 'مكة المكرمة';
  const defaultShift = WORK_SHIFT_PRESET_TIMES[1];
  return {
    title: '',
    description: '',
    field: VOLUNTEER_FIELDS[0],
    city: lockedCity,
    mosque: lockedMosque,
    exactLocation: '',
    requestDate: today,
    publishDate: publish,
    startDate: start,
    endDate: end,
    shiftTimes: defaultShift.label,
    shiftStartTime: defaultShift.startTime,
    shiftEndTime: defaultShift.endTime,
    volunteerTasks: '',
    volunteersNeeded: 15,
    genderRequirement: 'الجميع',
    ageGroup: AGE_GROUPS[5],
    qualification: '',
    requiredSkills: '',
    requiresInterviews: false,
    agencyName: user.role === 'agency' ? user.agencyName || '' : '',
    targetEntities: '',
    liaisonName: user.fullName,
    liaisonPhone: '',
    liaisonEmail: '',
    approverName: '',
    approverSignature: '',
  };
}

export function OpportunitiesView({
  currentUser,
  initialStatusFilter = 'all',
  onOpenScreeningForOpportunity,
  onOpenHoursForOpportunity,
  onOpenClosingForOpportunity,
}: OpportunitiesViewProps) {
  const { showToast } = useToast();
  const isScopedSingleMosque = currentUser.mosqueScope !== 'all';
  const [opportunities, setOpportunities] = useState<VolunteerOpportunity[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [mosqueFilter, setMosqueFilter] = useState<'all' | MosqueType>(
    isScopedSingleMosque ? (currentUser.mosqueScope as MosqueType) : 'all'
  );
  const [statusFilter, setStatusFilter] = useState<'all' | OpportunityStatus>(initialStatusFilter);

  const isAgencyAccount = currentUser.role === 'agency';
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<OpportunityFormInput>(() => buildDefaultForm(currentUser));
  const [isCustomField, setIsCustomField] = useState(false);
  const [isCustomShift, setIsCustomShift] = useState(false);
  const [locationPresetChoice, setLocationPresetChoice] = useState<string>(MAKKAH_WORK_LOCATIONS[0]);
  const [customLocationDraft, setCustomLocationDraft] = useState('');
  const [targetEntityPreset, setTargetEntityPreset] = useState<string>(
    PARTNER_TEAMS_AND_ENTITIES[0]
  );
  const [customTargetEntityDraft, setCustomTargetEntityDraft] = useState('');
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<keyof OpportunityFormInput, string>>
  >({});
  const [saving, setSaving] = useState(false);

  const [reviewTarget, setReviewTarget] = useState<VolunteerOpportunity | null>(null);
  const [reviewForm, setReviewForm] = useState<OpportunityAdminReviewInput>({
    adminReceivedAt: getTodayIsoDate(),
    status: 'completed',
    deficiencyNotes: '',
    platformLaunchDate: getTodayIsoDate(),
    adminCoordinator: currentUser.fullName,
  });
  const [reviewErrors, setReviewErrors] = useState<
    Partial<Record<keyof OpportunityAdminReviewInput, string>>
  >({});
  const [savingReview, setSavingReview] = useState(false);

  const [cancelTarget, setCancelTarget] = useState<VolunteerOpportunity | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState('');
  const [savingCancel, setSavingCancel] = useState(false);

  const [previewOpp, setPreviewOpp] = useState<VolunteerOpportunity | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  useEffect(() => {
    setStatusFilter(initialStatusFilter);
  }, [initialStatusFilter]);

  async function loadData() {
    setLoading(true);
    setError('');
    try {
      const res = await fetchOpportunities({
        search,
        mosque: mosqueFilter,
        status: statusFilter,
      });
      setOpportunities(res.opportunities);
      setTotalCount(res.totalCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل الفرص التطوعية.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [search, mosqueFilter, statusFilter]);

  function openNewForm() {
    const nextForm = buildDefaultForm(currentUser);
    const defaultLocations =
      nextForm.mosque === 'المسجد النبوي' ? MADINAH_WORK_LOCATIONS : MAKKAH_WORK_LOCATIONS;
    setEditingId(null);
    setForm(nextForm);
    setIsCustomField(false);
    setIsCustomShift(false);
    setLocationPresetChoice(defaultLocations[0]);
    setCustomLocationDraft('');
    setTargetEntityPreset(PARTNER_TEAMS_AND_ENTITIES[0]);
    setCustomTargetEntityDraft('');
    setFieldErrors({});
    setShowForm(true);
  }

  function openEditForm(opp: VolunteerOpportunity) {
    const isPresetField = (VOLUNTEER_FIELDS as readonly string[]).includes(opp.field);
    const matchingPreset = WORK_SHIFT_PRESET_TIMES.find((p) => p.label === opp.shiftTimes);
    const parsedFromLabel = extractTimeRangesFromShiftText(opp.shiftTimes);
    const resolvedStartTime =
      opp.shiftStartTime || matchingPreset?.startTime || parsedFromLabel[0]?.startTime || '';
    const resolvedEndTime =
      opp.shiftEndTime || matchingPreset?.endTime || parsedFromLabel[0]?.endTime || '';
    const defaultLocations =
      opp.mosque === 'المسجد النبوي' ? MADINAH_WORK_LOCATIONS : MAKKAH_WORK_LOCATIONS;
    setEditingId(opp.id);
    setForm({
      title: opp.title,
      description: opp.description,
      field: opp.field,
      city: opp.city,
      mosque: opp.mosque,
      exactLocation: opp.exactLocation,
      publishDate: opp.publishDate,
      startDate: opp.startDate,
      endDate: opp.endDate,
      shiftTimes: opp.shiftTimes,
      shiftStartTime: resolvedStartTime,
      shiftEndTime: resolvedEndTime,
      volunteerTasks: opp.volunteerTasks,
      volunteersNeeded: opp.volunteersNeeded,
      genderRequirement: opp.genderRequirement,
      ageGroup: opp.ageGroup,
      qualification: opp.qualification,
      requiredSkills: opp.requiredSkills,
      requiresInterviews: opp.requiresInterviews,
      agencyName: isAgencyAccount ? currentUser.agencyName || opp.agencyName : opp.agencyName,
      targetEntities: opp.targetEntities ?? '',
      liaisonName: opp.liaisonName,
      liaisonPhone: opp.liaisonPhone,
      liaisonEmail: opp.liaisonEmail,
      approverName: opp.approverName ?? '',
      approverSignature: opp.approverSignature ?? '',
      requestDate: opp.requestDate,
    });
    setIsCustomField(!isPresetField);
    setIsCustomShift(!matchingPreset);
    setLocationPresetChoice(defaultLocations[0]);
    setCustomLocationDraft('');
    setTargetEntityPreset(PARTNER_TEAMS_AND_ENTITIES[0]);
    setCustomTargetEntityDraft('');
    setFieldErrors({});
    setShowForm(true);
  }

  function updateField<K extends keyof OpportunityFormInput>(
    key: K,
    value: OpportunityFormInput[K]
  ) {
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      if (key === 'mosque') {
        next.city = value === 'المسجد الحرام' ? 'مكة المكرمة' : 'المدينة المنورة';
      }
      return next;
    });
    if (key === 'mosque') {
      const presets =
        value === 'المسجد النبوي' ? MADINAH_WORK_LOCATIONS : MAKKAH_WORK_LOCATIONS;
      setLocationPresetChoice(presets[0]);
    }
    if (fieldErrors[key]) {
      setFieldErrors((prev) => ({ ...prev, [key]: undefined }));
    }
  }

  function addSelectedWorkLocation() {
    const candidate =
      locationPresetChoice === OTHER_OPTION
        ? customLocationDraft.trim()
        : locationPresetChoice.trim();
    if (!candidate) return;
    const currentLocations = splitLocations(form.exactLocation);
    if (!currentLocations.includes(candidate)) {
      updateField('exactLocation', [...currentLocations, candidate].join('، '));
    }
    if (locationPresetChoice === OTHER_OPTION) {
      setCustomLocationDraft('');
    }
  }

  function removeWorkLocation(locationToRemove: string) {
    const remaining = splitLocations(form.exactLocation).filter((loc) => loc !== locationToRemove);
    updateField('exactLocation', remaining.join('، '));
  }

  function addSelectedTargetEntity() {
    const candidate =
      targetEntityPreset === OTHER_OPTION
        ? customTargetEntityDraft.trim()
        : targetEntityPreset.trim();
    if (!candidate) return;
    const current = parseTargetEntitiesList(form.targetEntities ?? '');
    if (!current.includes(candidate)) {
      updateField('targetEntities', serializeTargetEntitiesList([...current, candidate]));
    }
    if (targetEntityPreset === OTHER_OPTION) {
      setCustomTargetEntityDraft('');
    }
  }

  function removeTargetEntity(entityToRemove: string) {
    const remaining = parseTargetEntitiesList(form.targetEntities ?? '').filter(
      (item) => item !== entityToRemove
    );
    updateField('targetEntities', serializeTargetEntitiesList(remaining));
  }

  async function handleFormSubmit(event: FormEvent) {
    event.preventDefault();
    const validation = validateOpportunityInput(form);
    if (!validation.valid || !validation.normalized) {
      setFieldErrors(validation.errors);
      showToast({
        variant: 'error',
        title: 'بيانات غير مكتملة في نموذج (ن-1)',
        message: Object.values(validation.errors)[0] || 'يرجى مراجعة الحقول المحددة.',
      });
      return;
    }

    setSaving(true);
    try {
      if (editingId) {
        await updateOpportunityRequest(editingId, validation.normalized);
        showToast({
          variant: 'success',
          title: 'تم تحديث طلب الفرصة (ن-1)',
          message: `تم حفظ التعديلات على "${validation.normalized.title}".`,
        });
      } else {
        await createOpportunityRequest(validation.normalized);
        showToast({
          variant: 'success',
          title: 'تم رفع طلب الفرصة التطوعية (ن-1)',
          message: `تم إرسال الطلب "${validation.normalized.title}" للإدارة العامة للمراجعة.`,
        });
      }
      setShowForm(false);
      setEditingId(null);
      await loadData();
    } catch (err) {
      const apiErr = err as Error & {
        fieldErrors?: Partial<Record<keyof OpportunityFormInput, string>>;
      };
      if (apiErr.fieldErrors) setFieldErrors(apiErr.fieldErrors);
      showToast({
        variant: 'error',
        title: 'تعذر حفظ الطلب',
        message: apiErr.message || 'حدث خطأ أثناء حفظ البيانات.',
      });
    } finally {
      setSaving(false);
    }
  }

  function openReviewModal(opp: VolunteerOpportunity) {
    const today = getTodayIsoDate();
    setReviewTarget(opp);
    setReviewForm({
      adminReceivedAt: opp.adminReceivedAt || today,
      status: opp.status === 'pending' ? 'published' : opp.status,
      deficiencyNotes: opp.deficiencyNotes || '',
      platformLaunchDate: opp.platformLaunchDate || opp.publishDate || today,
      adminCoordinator: opp.adminCoordinator || currentUser.fullName,
    });
    setReviewErrors({});
  }

  async function handleReviewSubmit(event: FormEvent) {
    event.preventDefault();
    if (!reviewTarget) return;
    const validation = validateAdminReviewInput(reviewForm);
    if (!validation.valid || !validation.normalized) {
      setReviewErrors(validation.errors);
      return;
    }

    setSavingReview(true);
    try {
      await reviewOpportunityRequest(reviewTarget.id, validation.normalized);
      showToast({
        variant: 'success',
        title: 'تم اعتماد مراجعة الإدارة العامة',
        message: `تم تحديث حالة الفرصة "${reviewTarget.title}" إلى (${OPPORTUNITY_STATUS_LABELS[validation.normalized.status]}).`,
      });
      setReviewTarget(null);
      await loadData();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'تعذر حفظ المراجعة',
        message: err instanceof Error ? err.message : 'حدث خطأ غير متوقع.',
      });
    } finally {
      setSavingReview(false);
    }
  }

  function openCancelModal(opp: VolunteerOpportunity) {
    setCancelTarget(opp);
    setCancelReason('');
    setCancelError('');
  }

  async function handleCancelSubmit(event: FormEvent) {
    event.preventDefault();
    if (!cancelTarget) return;
    const validation = validateOpportunityCancellationReason(cancelReason);
    if (!validation.valid) {
      setCancelError(validation.error ?? 'يرجى كتابة سبب الإلغاء.');
      return;
    }

    setSavingCancel(true);
    setCancelError('');
    try {
      await cancelOpportunityRequest(
        cancelTarget.id,
        validation.normalized ?? cancelReason.trim()
      );
      showToast({
        variant: 'info',
        title: 'تم إلغاء طلب الفرصة',
        message: `تم تحديث حالة الفرصة "${cancelTarget.title}" إلى (ملغاة) وإشعار المشرف المختص.`,
      });
      setCancelTarget(null);
      await loadData();
    } catch (err) {
      setCancelError(err instanceof Error ? err.message : 'تعذر إلغاء طلب الفرصة.');
    } finally {
      setSavingCancel(false);
    }
  }

  async function handleDelete(id: number) {
    try {
      await deleteOpportunityRequest(id);
      setConfirmDeleteId(null);
      showToast({
        variant: 'info',
        title: 'تم حذف الفرصة',
        message: 'تمت إزالة الفرصة التطوعية من السجل.',
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حذف الفرصة.');
    }
  }

  const minAllowedStartDate = addCalendarDays(form.requestDate, MIN_REQUEST_BEFORE_START_DAYS);
  const maxAllowedPublishDate = addCalendarDays(form.startDate, -MIN_PUBLISH_BEFORE_START_DAYS);
  const requestToStartDays = diffCalendarDays(form.requestDate, form.startDate);
  const publishToStartDays = diffCalendarDays(form.publishDate, form.startDate);
  const liveStartDateWarning =
    !Number.isNaN(requestToStartDays) && requestToStartDays < MIN_REQUEST_BEFORE_START_DAYS
      ? `تنبيه: يجب أن يكون تاريخ بدء الفرصة بعد تاريخ تقديم الطلب بـ ${MIN_REQUEST_BEFORE_START_DAYS} أيام على الأقل (أقرب تاريخ بدء متاح: ${minAllowedStartDate}).`
      : '';
  const livePublishDateWarning =
    form.publishDate && form.requestDate && form.publishDate < form.requestDate
      ? 'تنبيه: لا يمكن أن يكون تاريخ ظهور الفرصة بالمنصة قبل تاريخ تقديم الطلب.'
      : !Number.isNaN(publishToStartDays) && publishToStartDays < MIN_PUBLISH_BEFORE_START_DAYS
        ? `تنبيه: يجب أن يكون تاريخ ظهور الفرصة بالمنصة قبل موعد بدء الفرصة بيومين (${MIN_PUBLISH_BEFORE_START_DAYS} أيام) على الأقل.`
        : '';

  const shiftDurationMinutes = useMemo(() => {
    if (form.shiftStartTime && form.shiftEndTime) {
      return calculateShiftDurationMinutes(form.shiftStartTime, form.shiftEndTime);
    }
    const ranges = extractTimeRangesFromShiftText(form.shiftTimes);
    if (ranges.length === 1) return ranges[0].durationMinutes;
    if (ranges.length > 1) return ranges.reduce((s, r) => s + r.durationMinutes, 0);
    return null;
  }, [form.shiftStartTime, form.shiftEndTime, form.shiftTimes]);

  const isShiftExceeded =
    shiftDurationMinutes !== null && shiftDurationMinutes > MAX_SHIFT_MINUTES;
  const isShiftInvalidZero = shiftDurationMinutes !== null && shiftDurationMinutes <= 0;

  const agencyDropdownOptions = useMemo(() => {
    const list: string[] = [...PRH_AGENCIES];
    if (currentUser.agencyName && isAgencyAccount && !list.includes(currentUser.agencyName)) {
      list.unshift(currentUser.agencyName);
    } else if (form.agencyName && !list.includes(form.agencyName)) {
      list.unshift(form.agencyName);
    }
    return list;
  }, [currentUser.agencyName, form.agencyName, isAgencyAccount]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            الفرص التطوعية وطلبات الإطلاق (ن-1)
          </h1>
          <p className="mt-1 text-sm text-slate-600 tabular-nums">
            {isAgencyAccount
              ? `إدارة ومتابعة فرص (${currentUser.agencyName}) مباشرةً (${opportunities.length} من أصل ${totalCount} فرصة).`
              : `استقبال طلبات الوكالات المستقلة وإطلاقها على منصة العمل التطوعي (${opportunities.length} من أصل ${totalCount} فرصة).`}
          </p>
        </div>

        <button
          type="button"
          onClick={() => (showForm ? setShowForm(false) : openNewForm())}
          className="inline-flex items-center gap-2 rounded-lg bg-[#006C35] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#00552A] transition-colors cursor-pointer whitespace-nowrap self-start sm:self-auto"
        >
          {showForm ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
          <span>{showForm ? 'إغلاق نموذج الطلب' : 'طلب فرصة جديدة (ن-1)'}</span>
        </button>
      </div>

      {/* Form (ن-1) */}
      {showForm ? (
        <section
          aria-labelledby="n1-form-heading"
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-6"
        >
          <div className="border-b border-slate-200 pb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="n1-form-heading" className="text-base font-bold text-slate-900">
                {editingId ? 'تعديل طلب فرصة تطوعية (ن-1)' : 'نموذج طلب فرصة تطوعية جديد (ن-1)'}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                القيود النظامية: رفع الطلب قبل موعد بدء الفرصة بـ 4 أيام على الأقل، وظهور الفرصة
                بالمنصة قبل البدء بيومين على الأقل، والحد الأقصى للوردية 4 ساعات يومياً.
              </p>
            </div>
          </div>

          <form onSubmit={handleFormSubmit} className="space-y-6" noValidate>
            {/* Section 1 */}
            <div className="space-y-4">
              <h3 className="text-sm font-bold text-[#003B1D] border-b border-slate-100 pb-2">
                أولاً: بيانات الفرصة
              </h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="opp-title" className="block text-xs font-medium text-slate-700">
                    مسمى الفرصة
                  </label>
                  <input
                    id="opp-title"
                    type="text"
                    value={form.title}
                    onChange={(e) => updateField('title', e.target.value)}
                    placeholder="مثال: إرشاد السائلين بالساحات الشرقية"
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                  />
                  {fieldErrors.title ? (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.title}</p>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="opp-field" className="block text-xs font-medium text-slate-700">
                    مجال الفرصة *
                  </label>
                  <select
                    id="opp-field"
                    value={isCustomField ? OTHER_OPTION : form.field}
                    onChange={(e) => {
                      if (e.target.value === OTHER_OPTION) {
                        setIsCustomField(true);
                        updateField('field', '');
                      } else {
                        setIsCustomField(false);
                        updateField('field', e.target.value);
                      }
                    }}
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                  >
                    {VOLUNTEER_FIELDS.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                    <option value={OTHER_OPTION}>أخرى (كتابة مجال غير موجود)</option>
                  </select>
                  {isCustomField ? (
                    <input
                      id="opp-field-custom"
                      type="text"
                      value={form.field}
                      onChange={(e) => updateField('field', e.target.value)}
                      placeholder="اكتب اسم المجال التطوعي المطلوب..."
                      className="mt-2 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                    />
                  ) : null}
                  {fieldErrors.field ? (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.field}</p>
                  ) : null}
                </div>
              </div>

              <div>
                <label htmlFor="opp-desc" className="block text-xs font-medium text-slate-700">
                  وصف الفرصة
                </label>
                <textarea
                  id="opp-desc"
                  rows={2}
                  value={form.description}
                  onChange={(e) => updateField('description', e.target.value)}
                  placeholder="وصف واضح لأهداف الفرصة ونطاق العمل الميداني..."
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                />
                {fieldErrors.description ? (
                  <p className="mt-1 text-xs text-red-700">{fieldErrors.description}</p>
                ) : null}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="opp-mosque" className="block text-xs font-medium text-slate-700">
                    الحرم
                  </label>
                  <select
                    id="opp-mosque"
                    disabled={isScopedSingleMosque}
                    value={form.mosque}
                    onChange={(e) => updateField('mosque', e.target.value as MosqueType)}
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100 disabled:text-slate-700 focus:border-[#006C35] focus:outline-none"
                  >
                    {MOSQUE_OPTIONS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="opp-city" className="block text-xs font-medium text-slate-700">
                    المدينة
                  </label>
                  <input
                    id="opp-city"
                    type="text"
                    readOnly={isScopedSingleMosque}
                    value={form.city}
                    onChange={(e) => updateField('city', e.target.value)}
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm read-only:bg-slate-100 read-only:text-slate-700 focus:border-[#006C35] focus:outline-none"
                  />
                  {fieldErrors.city ? (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.city}</p>
                  ) : null}
                </div>
              </div>

              {/* Work Locations Selector & Removal */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="opp-location-preset" className="text-xs font-semibold text-slate-800">
                    موقع العمل تحديداً (تحديد أو حذف) *
                  </label>
                  {splitLocations(form.exactLocation).length > 0 ? (
                    <button
                      type="button"
                      onClick={() => updateField('exactLocation', '')}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-red-700 hover:underline cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>حذف جميع المواقع</span>
                    </button>
                  ) : null}
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <select
                    id="opp-location-preset"
                    value={locationPresetChoice}
                    onChange={(e) => setLocationPresetChoice(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                  >
                    {(form.mosque === 'المسجد النبوي'
                      ? MADINAH_WORK_LOCATIONS
                      : MAKKAH_WORK_LOCATIONS
                    ).map((loc) => (
                      <option key={loc} value={loc}>
                        {loc}
                      </option>
                    ))}
                    <option value={OTHER_OPTION}>موقع مخصص آخر...</option>
                  </select>

                  {locationPresetChoice === OTHER_OPTION ? (
                    <input
                      id="opp-location"
                      type="text"
                      value={customLocationDraft}
                      onChange={(e) => setCustomLocationDraft(e.target.value)}
                      placeholder="اكتب اسم الموقع أو البوابة..."
                      className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                    />
                  ) : null}

                  <button
                    type="button"
                    onClick={addSelectedWorkLocation}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#003B1D] px-4 py-2 text-xs font-medium text-white hover:bg-[#00552A] cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>تحديد وإضافة الموقع</span>
                  </button>
                </div>

                {splitLocations(form.exactLocation).length > 0 ? (
                  <div className="space-y-1.5">
                    <p className="text-[11px] text-slate-600">المواقع المحددة لهذه الفرصة:</p>
                    <div className="flex flex-wrap gap-2">
                      {splitLocations(form.exactLocation).map((loc) => (
                        <div
                          key={loc}
                          className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-white px-3 py-1.5 text-xs text-slate-800"
                        >
                          <span>{loc}</span>
                          <button
                            type="button"
                            onClick={() => removeWorkLocation(loc)}
                            aria-label={`حذف موقع ${loc}`}
                            className="inline-flex items-center gap-1 text-red-700 hover:text-red-900 font-medium cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>حذف</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500">
                    اختر موقعاً من القائمة أعلاه ثم اضغط «تحديد وإضافة الموقع» (يمكن إضافة أكثر من
                    موقع أو حذف أي موقع).
                  </p>
                )}

                {fieldErrors.exactLocation ? (
                  <p className="text-xs text-red-700">{fieldErrors.exactLocation}</p>
                ) : null}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label htmlFor="opp-req-date" className="block text-xs font-medium text-slate-700">
                    تاريخ تقديم الطلب *
                  </label>
                  <input
                    id="opp-req-date"
                    type="date"
                    dir="ltr"
                    value={form.requestDate}
                    onChange={(e) => updateField('requestDate', e.target.value)}
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-[#006C35] focus:outline-none"
                  />
                  {fieldErrors.requestDate ? (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.requestDate}</p>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="opp-pub-date" className="block text-xs font-medium text-slate-700">
                    تاريخ ظهور الفرصة بالمنصة *
                  </label>
                  <input
                    id="opp-pub-date"
                    type="date"
                    dir="ltr"
                    value={form.publishDate}
                    onChange={(e) => updateField('publishDate', e.target.value)}
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-[#006C35] focus:outline-none"
                  />
                  {fieldErrors.publishDate || livePublishDateWarning ? (
                    <p role="alert" className="mt-1 text-xs text-red-700 font-medium">
                      {fieldErrors.publishDate || livePublishDateWarning}
                    </p>
                  ) : (
                    <p className="mt-1 text-[11px] text-slate-500">
                      قبل البدء بيومين على الأقل (أقصى حد:{' '}
                      <span className="font-mono">{maxAllowedPublishDate}</span>)
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="opp-start-date" className="block text-xs font-medium text-slate-700">
                    تاريخ بدء الفرصة *
                  </label>
                  <input
                    id="opp-start-date"
                    type="date"
                    dir="ltr"
                    value={form.startDate}
                    onChange={(e) => updateField('startDate', e.target.value)}
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-[#006C35] focus:outline-none"
                  />
                  {fieldErrors.startDate || liveStartDateWarning ? (
                    <p role="alert" className="mt-1 text-xs text-red-700 font-medium">
                      {fieldErrors.startDate || liveStartDateWarning}
                    </p>
                  ) : (
                    <p className="mt-1 text-[11px] text-slate-500">
                      أقرب بدء مسموح (بعد الطلب بـ 4 أيام):{' '}
                      <span className="font-mono">{minAllowedStartDate}</span>
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="opp-end-date" className="block text-xs font-medium text-slate-700">
                    تاريخ النهاية *
                  </label>
                  <input
                    id="opp-end-date"
                    type="date"
                    dir="ltr"
                    value={form.endDate}
                    onChange={(e) => updateField('endDate', e.target.value)}
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-[#006C35] focus:outline-none"
                  />
                  {fieldErrors.endDate ? (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.endDate}</p>
                  ) : null}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="opp-shifts" className="block text-xs font-semibold text-slate-800">
                      أوقات العمل والوردية اليومية (الحد الأقصى 4 ساعات/يوم) *
                    </label>
                    {shiftDurationMinutes !== null ? (
                      <span
                        className={`text-[11px] font-semibold font-mono ${
                          isShiftExceeded || isShiftInvalidZero ? 'text-red-700' : 'text-[#006C35]'
                        }`}
                      >
                        المدة: {Math.round((shiftDurationMinutes / 60) * 10) / 10} / {MAX_SHIFT_HOURS} ساعات
                      </span>
                    ) : null}
                  </div>

                  <select
                    id="opp-shifts"
                    value={
                      isCustomShift
                        ? OTHER_OPTION
                        : WORK_SHIFT_PRESET_TIMES.some((p) => p.label === form.shiftTimes)
                          ? form.shiftTimes
                          : OTHER_OPTION
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === OTHER_OPTION) {
                        setIsCustomShift(true);
                        const start = form.shiftStartTime || '16:00';
                        const end = form.shiftEndTime || '20:00';
                        setForm((prev) => ({
                          ...prev,
                          shiftStartTime: start,
                          shiftEndTime: end,
                          shiftTimes: formatShiftRangeLabel(start, end),
                        }));
                      } else {
                        const preset = WORK_SHIFT_PRESET_TIMES.find((p) => p.label === val);
                        setIsCustomShift(false);
                        setForm((prev) => ({
                          ...prev,
                          shiftTimes: val,
                          shiftStartTime: preset?.startTime ?? '',
                          shiftEndTime: preset?.endTime ?? '',
                        }));
                        setFieldErrors((prev) => ({
                          ...prev,
                          shiftTimes: undefined,
                          shiftStartTime: undefined,
                          shiftEndTime: undefined,
                        }));
                      }
                    }}
                    className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                  >
                    {WORK_SHIFT_PRESET_TIMES.map((preset) => (
                      <option key={preset.label} value={preset.label}>
                        {preset.label}
                      </option>
                    ))}
                    <option value={OTHER_OPTION}>تحديد وقت بداية ونهاية مخصص (≤ 4 ساعات)</option>
                  </select>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="opp-shift-start" className="block text-[11px] font-medium text-slate-700">
                        وقت البداية *
                      </label>
                      <input
                        id="opp-shift-start"
                        type="time"
                        dir="ltr"
                        value={form.shiftStartTime ?? ''}
                        onChange={(e) => {
                          const nextStart = e.target.value;
                          const nextEnd = form.shiftEndTime ?? '';
                          const match = WORK_SHIFT_PRESET_TIMES.find(
                            (p) => p.startTime === nextStart && p.endTime === nextEnd
                          );
                          setIsCustomShift(!match);
                          setForm((prev) => ({
                            ...prev,
                            shiftStartTime: nextStart,
                            shiftTimes: match
                              ? match.label
                              : nextStart && nextEnd
                                ? formatShiftRangeLabel(nextStart, nextEnd)
                                : prev.shiftTimes,
                          }));
                          setFieldErrors((prev) => ({
                            ...prev,
                            shiftStartTime: undefined,
                            shiftEndTime: undefined,
                            shiftTimes: undefined,
                          }));
                        }}
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm focus:border-[#006C35] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="opp-shift-end" className="block text-[11px] font-medium text-slate-700">
                        وقت النهاية *
                      </label>
                      <input
                        id="opp-shift-end"
                        type="time"
                        dir="ltr"
                        value={form.shiftEndTime ?? ''}
                        onChange={(e) => {
                          const nextEnd = e.target.value;
                          const nextStart = form.shiftStartTime ?? '';
                          const match = WORK_SHIFT_PRESET_TIMES.find(
                            (p) => p.startTime === nextStart && p.endTime === nextEnd
                          );
                          setIsCustomShift(!match);
                          setForm((prev) => ({
                            ...prev,
                            shiftEndTime: nextEnd,
                            shiftTimes: match
                              ? match.label
                              : nextStart && nextEnd
                                ? formatShiftRangeLabel(nextStart, nextEnd)
                                : prev.shiftTimes,
                          }));
                          setFieldErrors((prev) => ({
                            ...prev,
                            shiftStartTime: undefined,
                            shiftEndTime: undefined,
                            shiftTimes: undefined,
                          }));
                        }}
                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm focus:border-[#006C35] focus:outline-none"
                      />
                    </div>
                  </div>

                  {isShiftExceeded ? (
                    <div
                      role="alert"
                      className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-800 flex items-start gap-2"
                    >
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>
                        تنبيه تجاوز المدة: الفارق بين وقت البداية والنهاية هو{' '}
                        {Math.round(((shiftDurationMinutes ?? 0) / 60) * 10) / 10} ساعة، والحد الأقصى
                        المسموح به للوردية هو {MAX_SHIFT_HOURS} ساعات في اليوم فقط.
                      </span>
                    </div>
                  ) : isShiftInvalidZero ? (
                    <p role="alert" className="text-xs text-red-700 font-medium">
                      يجب أن يختلف وقت نهاية الوردية عن وقت البداية.
                    </p>
                  ) : fieldErrors.shiftTimes || fieldErrors.shiftStartTime || fieldErrors.shiftEndTime ? (
                    <p role="alert" className="text-xs text-red-700 font-medium">
                      {fieldErrors.shiftEndTime || fieldErrors.shiftStartTime || fieldErrors.shiftTimes}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="opp-tasks" className="block text-xs font-medium text-slate-700">
                    مهام المتطوع
                  </label>
                  <input
                    id="opp-tasks"
                    type="text"
                    value={form.volunteerTasks}
                    onChange={(e) => updateField('volunteerTasks', e.target.value)}
                    placeholder="المهام الرئيسية المكلف بها المتطوع في الميدان"
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                  />
                  {fieldErrors.volunteerTasks ? (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.volunteerTasks}</p>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Section 2 */}
            <div className="space-y-4">
              <h3 className="text-sm font-bold text-[#003B1D] border-b border-slate-100 pb-2">
                ثانياً: المتطوعون المطلوبون
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label htmlFor="opp-needed" className="block text-xs font-medium text-slate-700">
                    عدد المتطوعين
                  </label>
                  <input
                    id="opp-needed"
                    type="number"
                    min={1}
                    max={5000}
                    value={form.volunteersNeeded}
                    onChange={(e) => updateField('volunteersNeeded', Number(e.target.value))}
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-[#006C35] focus:outline-none"
                  />
                  {fieldErrors.volunteersNeeded ? (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.volunteersNeeded}</p>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="opp-gender" className="block text-xs font-medium text-slate-700">
                    الجنس
                  </label>
                  <select
                    id="opp-gender"
                    value={form.genderRequirement}
                    onChange={(e) =>
                      updateField('genderRequirement', e.target.value as GenderRequirement)
                    }
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                  >
                    <option value="الجميع">الجميع</option>
                    <option value="ذكور">ذكور</option>
                    <option value="إناث">إناث</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="opp-age" className="block text-xs font-medium text-slate-700">
                    الفئة العمرية
                  </label>
                  <select
                    id="opp-age"
                    value={form.ageGroup}
                    onChange={(e) => updateField('ageGroup', e.target.value)}
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                  >
                    {AGE_GROUPS.map((ag) => (
                      <option key={ag} value={ag}>
                        {ag}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="opp-interviews" className="block text-xs font-medium text-slate-700">
                    تتطلب الفرصة مقابلات؟
                  </label>
                  <select
                    id="opp-interviews"
                    value={form.requiresInterviews ? 'yes' : 'no'}
                    onChange={(e) => updateField('requiresInterviews', e.target.value === 'yes')}
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                  >
                    <option value="no">لا</option>
                    <option value="yes">نعم</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="opp-qual" className="block text-xs font-medium text-slate-700">
                    المؤهل العلمي (إن لزم)
                  </label>
                  <input
                    id="opp-qual"
                    type="text"
                    value={form.qualification}
                    onChange={(e) => updateField('qualification', e.target.value)}
                    placeholder="اختياري — مثال: الثانوية العامة فأعلى"
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="opp-skills" className="block text-xs font-medium text-slate-700">
                    المهارات المطلوبة (اختياري)
                  </label>
                  <input
                    id="opp-skills"
                    type="text"
                    value={form.requiredSkills}
                    onChange={(e) => updateField('requiredSkills', e.target.value)}
                    placeholder="اختياري — مثال: التواصل الفعال، العمل الجماعي، لغة إضافية"
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                  />
                  {fieldErrors.requiredSkills ? (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.requiredSkills}</p>
                  ) : null}
                </div>
              </div>

              {/* Participating / Target Partner Teams & Entities */}
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label
                      htmlFor="opp-target-entity-preset"
                      className="text-xs font-semibold text-[#003B1D]"
                    >
                      الجهات أو الفرق المشاركة / المستهدفة في الفرصة (اختياري)
                    </label>
                    <p className="mt-0.5 text-[11px] text-slate-600">
                      مثال: إشراك فريق الدعم التقني من دراية أو متطوعي جمعية سبل الخيرية أو إضافة جهة مخصصة.
                    </p>
                  </div>
                  {parseTargetEntitiesList(form.targetEntities ?? '').length > 0 ? (
                    <button
                      type="button"
                      onClick={() => updateField('targetEntities', '')}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-red-700 hover:underline cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>حذف جميع الجهات</span>
                    </button>
                  ) : null}
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <select
                    id="opp-target-entity-preset"
                    value={targetEntityPreset}
                    onChange={(e) => setTargetEntityPreset(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                  >
                    {PARTNER_TEAMS_AND_ENTITIES.map((team) => (
                      <option key={team} value={team}>
                        {team}
                      </option>
                    ))}
                    <option value={OTHER_OPTION}>جهة أو فريق مخصص آخر...</option>
                  </select>

                  {targetEntityPreset === OTHER_OPTION ? (
                    <input
                      id="opp-target-entity-custom"
                      type="text"
                      value={customTargetEntityDraft}
                      onChange={(e) => setCustomTargetEntityDraft(e.target.value)}
                      placeholder="اكتب اسم الجهة أو الفريق التطوعي..."
                      className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                    />
                  ) : null}

                  <button
                    type="button"
                    onClick={addSelectedTargetEntity}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#006C35] px-4 py-2 text-xs font-medium text-white hover:bg-[#00552A] cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>إشراك الجهة / الفريق</span>
                  </button>
                </div>

                {parseTargetEntitiesList(form.targetEntities ?? '').length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {parseTargetEntitiesList(form.targetEntities ?? '').map((entity) => (
                      <div
                        key={entity}
                        className="inline-flex items-center gap-2 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-[#003B1D]"
                      >
                        <span>{entity}</span>
                        <button
                          type="button"
                          onClick={() => removeTargetEntity(entity)}
                          aria-label={`إزالة ${entity}`}
                          className="inline-flex items-center gap-1 text-red-700 hover:text-red-900 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>حذف</span>
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>

            {/* Section 3 */}
            <div className="space-y-4">
              <h3 className="text-sm font-bold text-[#003B1D] border-b border-slate-100 pb-2">
                ثالثاً: بيانات الوكالة والتنسيق المباشر (بدون اعتماد ثنائي داخلي)
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label htmlFor="opp-agency" className="block text-xs font-medium text-slate-700">
                    مسمى الوكالة أو الإدارة *
                  </label>
                  <select
                    id="opp-agency"
                    disabled={isAgencyAccount}
                    value={form.agencyName}
                    onChange={(e) => updateField('agencyName', e.target.value)}
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100 disabled:text-slate-700 focus:border-[#006C35] focus:outline-none"
                  >
                    {!isAgencyAccount ? (
                      <option value="">-- اختر مسمى الوكالة أو الإدارة --</option>
                    ) : null}
                    {agencyDropdownOptions.map((ag) => (
                      <option key={ag} value={ag}>
                        {ag}
                      </option>
                    ))}
                  </select>
                  {isAgencyAccount ? (
                    <p className="mt-1 text-[11px] text-[#006C35]">
                      مرتبط تلقائياً ومقيد بحساب وكالتك المستقل.
                    </p>
                  ) : fieldErrors.agencyName ? (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.agencyName}</p>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="opp-liaison" className="block text-xs font-medium text-slate-700">
                    منسق الطلب بالوكالة
                  </label>
                  <input
                    id="opp-liaison"
                    type="text"
                    value={form.liaisonName}
                    onChange={(e) => updateField('liaisonName', e.target.value)}
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                  />
                  {fieldErrors.liaisonName ? (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.liaisonName}</p>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="opp-phone" className="block text-xs font-medium text-slate-700">
                    جوال التواصل
                  </label>
                  <input
                    id="opp-phone"
                    type="tel"
                    dir="ltr"
                    value={form.liaisonPhone}
                    onChange={(e) => updateField('liaisonPhone', e.target.value)}
                    placeholder="05xxxxxxxx"
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-left font-mono text-sm focus:border-[#006C35] focus:outline-none"
                  />
                  {fieldErrors.liaisonPhone ? (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.liaisonPhone}</p>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="opp-email" className="block text-xs font-medium text-slate-700">
                    البريد الرسمي (@prh.gov.sa) *
                  </label>
                  <input
                    id="opp-email"
                    type="email"
                    dir="ltr"
                    value={form.liaisonEmail}
                    onChange={(e) => updateField('liaisonEmail', e.target.value)}
                    placeholder="name@prh.gov.sa"
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-left font-mono text-sm focus:border-[#006C35] focus:outline-none"
                  />
                  {fieldErrors.liaisonEmail ? (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.liaisonEmail}</p>
                  ) : (
                    <p className="mt-1 text-[11px] text-slate-500">
                      إلزامي: ينتهي بـ @prh.gov.sa فقط.
                    </p>
                  )}
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-[#F8FAF9] px-4 py-3 text-xs text-slate-700">
                يُرسل طلب الفرصة مباشرة من حساب الوكالة دون الحاجة لاعتماد ثنائي داخلي؛ ويتولى مشرف
                الحرم أو الموظف المفوض مراجعته وطرحه في منصة العمل التطوعي وإرفاق قائمة الأسماء داخل نفس
                الفرصة.
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-[#006C35] px-5 py-2.5 text-xs font-medium text-white hover:bg-[#00552A] disabled:opacity-60 cursor-pointer"
              >
                {saving
                  ? 'جاري الحفظ...'
                  : editingId
                    ? 'حفظ التعديلات على الطلب (ن-1)'
                    : 'رفع طلب الفرصة التطوعية (ن-1)'}
              </button>
            </div>
          </form>
        </section>
      ) : null}

      {/* Filters */}
      <section
        aria-label="تصفية الفرص التطوعية"
        className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <label htmlFor="opp-search" className="sr-only">
              البحث في الفرص التطوعية
            </label>
            <Search
              className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="opp-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث بمسمى الفرصة أو الوكالة أو الفرق المشاركة..."
              className="block w-full rounded-lg border border-slate-300 bg-white pr-10 pl-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#006C35] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isScopedSingleMosque ? (
              <div className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 whitespace-nowrap">
                النطاق: {MOSQUE_SCOPE_LABELS[currentUser.mosqueScope]}
              </div>
            ) : (
              <div
                role="group"
                aria-label="تصفية حسب الحرم"
                className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
              >
                {(
                  [
                    { value: 'all', label: 'الحرمين' },
                    { value: 'المسجد الحرام', label: 'المسجد الحرام' },
                    { value: 'المسجد النبوي', label: 'المسجد النبوي' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setMosqueFilter(opt.value)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      mosqueFilter === opt.value
                        ? 'bg-white text-[#006C35] shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            <select
              aria-label="تصفية حسب الحالة"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | OpportunityStatus)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#006C35] focus:outline-none"
            >
              <option value="all">جميع الحالات</option>
              <option value="pending">قيد المراجعة</option>
              <option value="completed">مكتمل ومعتمد</option>
              <option value="returned">أُعيد للنواقص</option>
              <option value="published">مطلقة على المنصة</option>
              <option value="closed">مغلقة ومنجزة</option>
              <option value="cancelled">ملغاة</option>
            </select>
          </div>
        </div>
      </section>

      {error ? (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {error}
        </div>
      ) : null}

      {/* Opportunities Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">جاري تحميل الفرص التطوعية...</div>
        ) : opportunities.length === 0 ? (
          <div className="p-12 text-center">
            <p className="text-sm font-medium text-slate-900">لا توجد فرص تطوعية مطابقة للتصفية</p>
            <button
              type="button"
              onClick={openNewForm}
              className="mt-4 rounded-lg bg-[#006C35] px-4 py-2 text-xs font-medium text-white hover:bg-[#00552A] cursor-pointer"
            >
              إنشاء طلب فرصة تطوعية (ن-1)
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-right text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-medium">الفرصة والوكالة</th>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">الحرم والموقع</th>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">الظهور وفترة التنفيذ</th>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">المتطوعون / الساعات</th>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">حالة الطلب (ن-1)</th>
                  <th className="px-4 py-3 font-medium text-left whitespace-nowrap">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {opportunities.map((opp) => (
                  <tr key={opp.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-4 py-3.5 min-w-[240px] max-w-xs">
                      <div className="font-semibold text-slate-900">{opp.title}</div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {opp.agencyName} · {opp.field}
                      </div>
                      {opp.targetEntities ? (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {parseTargetEntitiesList(opp.targetEntities).map((team) => (
                            <span
                              key={team}
                              className="inline-flex items-center whitespace-nowrap rounded border border-emerald-200 bg-emerald-50/70 px-1.5 py-0.5 text-[10px] font-medium text-[#003B1D]"
                            >
                              {team}
                            </span>
                          ))}
                        </div>
                      ) : null}
                      {opp.status === 'returned' && opp.deficiencyNotes ? (
                        <div className="mt-1 text-[11px] text-amber-800">
                          ملاحظة الإدارة: {opp.deficiencyNotes}
                        </div>
                      ) : null}
                      {opp.status === 'cancelled' && opp.cancellationReason ? (
                        <div className="mt-1 rounded border border-red-200 bg-red-50/80 px-2 py-1 text-[11px] text-red-800">
                          سبب الإلغاء: {opp.cancellationReason}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <div className="font-medium text-slate-900">{opp.mosque}</div>
                      <div className="mt-0.5 text-[11px] text-slate-500 max-w-[180px] truncate">
                        {opp.exactLocation}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-slate-700 tabular-nums whitespace-nowrap">
                      <div className="text-[11px] text-[#006C35] font-semibold">
                        ظهور: {opp.publishDate}
                      </div>
                      <div>بدء: {opp.startDate}</div>
                      <div className="text-[11px] text-slate-500">نهاية: {opp.endDate}</div>
                    </td>
                    <td className="px-4 py-3.5 font-mono tabular-nums whitespace-nowrap">
                      <div className="text-slate-900 font-semibold">
                        {opp.registeredVolunteersCount} / {opp.volunteersNeeded} متطوع
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#006C35]">
                        {opp.totalRecordedHours} ساعة مرصودة
                      </div>
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 font-semibold ${
                          opp.status === 'published' || opp.status === 'closed' || opp.status === 'completed'
                            ? 'text-[#006C35]'
                            : opp.status === 'cancelled'
                              ? 'text-slate-600'
                              : opp.status === 'returned'
                                ? 'text-red-700'
                                : 'text-amber-700'
                        }`}
                      >
                        {opp.status === 'cancelled' ? (
                          <XCircle className="w-3.5 h-3.5 text-red-600" aria-hidden="true" />
                        ) : opp.status === 'returned' ? (
                          <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : opp.status === 'pending' ? (
                          <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        {OPPORTUNITY_STATUS_LABELS[opp.status]}
                      </span>
                      {opp.status === 'cancelled' && opp.cancelledAt ? (
                        <div className="mt-0.5 text-[10px] font-mono text-slate-500">
                          أُلغي في {opp.cancelledAt.slice(0, 10)}
                        </div>
                      ) : opp.closingDeadlineState === 'overdue' ? (
                        <div className="mt-0.5 text-[11px] text-red-700">
                          متأخرة عن الإغلاق (ن-3)
                        </div>
                      ) : opp.closingDeadlineState === 'due_soon' ? (
                        <div className="mt-0.5 text-[11px] text-amber-700">
                          مطلوب الإغلاق خلال 3 أيام عمل
                        </div>
                      ) : null}
                    </td>
                    <td className="px-4 py-3.5 text-left whitespace-nowrap">
                      {confirmDeleteId === opp.id ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleDelete(opp.id)}
                            className="rounded bg-red-700 px-2 py-1 text-[11px] font-medium text-white hover:bg-red-800 cursor-pointer"
                          >
                            تأكيد الحذف
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setPreviewOpp(opp)}
                            aria-label={`معاينة نموذج ن-1 للفرصة ${opp.title}`}
                            title="معاينة وطباعة نموذج (ن-1)"
                            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5" />
                          </button>
                          {opp.status !== 'cancelled' &&
                          canUserReviewOpportunity(currentUser, opp.mosque) ? (
                            <button
                              type="button"
                              onClick={() => openReviewModal(opp)}
                              aria-label={`اعتماد الإدارة العامة للفرصة ${opp.title}`}
                              title="قسم الإدارة العامة والمشرف (رابعاً)"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-emerald-200 bg-emerald-50 text-[11px] font-medium text-[#006C35] hover:bg-emerald-100 cursor-pointer"
                            >
                              <ShieldCheck className="w-3 h-3" />
                              <span>مراجعة</span>
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => onOpenScreeningForOpportunity(opp.id)}
                            aria-label={`الفرز وتوكلنا للفرصة ${opp.title}`}
                            title="استيراد المتقدمين والفرز وتصدير توكلنا"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-emerald-200 bg-white text-[11px] font-medium text-[#006C35] hover:bg-emerald-50 cursor-pointer tabular-nums"
                          >
                            <UserCheck className="w-3 h-3" />
                            <span>
                              الفرز{opp.applicantsCount > 0 ? ` (${opp.acceptedApplicantsCount}/${opp.applicantsCount})` : ''}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenHoursForOpportunity(opp.id)}
                            aria-label={`رصد الساعات ن-2 للفرصة ${opp.title}`}
                            title="رصد الساعات (ن-2)"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            <Clock className="w-3 h-3" />
                            <span>ن-2</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenClosingForOpportunity(opp.id)}
                            aria-label={`تقرير الإغلاق ن-3 للفرصة ${opp.title}`}
                            title="تقرير الإغلاق (ن-3)"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            <ClipboardCheck className="w-3 h-3" />
                            <span>ن-3</span>
                          </button>
                          {canUserEditOpportunity(currentUser, opp) ? (
                            <button
                              type="button"
                              onClick={() => openEditForm(opp)}
                              aria-label={`تعديل ${opp.title}`}
                              title="تعديل الطلب"
                              className="p-1.5 rounded-md text-slate-500 hover:text-[#006C35] hover:bg-emerald-50 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          ) : null}
                          {canUserCancelOpportunity(currentUser, opp) ? (
                            <button
                              type="button"
                              onClick={() => openCancelModal(opp)}
                              aria-label={`إلغاء الطلب ${opp.title}`}
                              title="إلغاء طلب الفرصة"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-red-200 bg-red-50 text-[11px] font-medium text-red-700 hover:bg-red-100 cursor-pointer"
                            >
                              <Ban className="w-3 h-3" />
                              <span>إلغاء الطلب</span>
                            </button>
                          ) : null}
                          {canUserDeleteOpportunity(currentUser, opp.mosque) ? (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(opp.id)}
                              aria-label={`حذف ${opp.title}`}
                              title="حذف الفرصة"
                              className="p-1.5 rounded-md text-slate-500 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ) : null}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Admin Section 4 Review Modal */}
      {reviewTarget ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="review-modal-title"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h2 id="review-modal-title" className="text-base font-bold text-slate-900">
                  رابعاً: يُعبأ من الإدارة العامة
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">{reviewTarget.title}</p>
                <p className="text-[11px] text-[#006C35] font-mono mt-0.5">
                  تاريخ الظهور المطلوب: {reviewTarget.publishDate} · تاريخ البدء:{' '}
                  {reviewTarget.startDate}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                aria-label="إغلاق نافذة المراجعة"
                className="p-1 rounded text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleReviewSubmit} className="mt-4 space-y-4">
              <div>
                <label htmlFor="rev-status" className="block text-xs font-medium text-slate-700">
                  حالة الطلب
                </label>
                <select
                  id="rev-status"
                  value={reviewForm.status}
                  onChange={(e) =>
                    setReviewForm((prev) => ({
                      ...prev,
                      status: e.target.value as OpportunityStatus,
                    }))
                  }
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                >
                  <option value="completed">مكتمل ومعتمد</option>
                  <option value="published">مكتمل ومطلق على المنصة</option>
                  <option value="returned">أُعيد للنواقص</option>
                  <option value="closed">مغلقة ومنجزة</option>
                  <option value="pending">قيد المراجعة</option>
                </select>
              </div>

              {reviewForm.status === 'returned' ? (
                <div>
                  <label htmlFor="rev-notes" className="block text-xs font-medium text-slate-700">
                    أُعيد للنواقص (سبب الإعادة والملاحظات)
                  </label>
                  <textarea
                    id="rev-notes"
                    rows={3}
                    value={reviewForm.deficiencyNotes}
                    onChange={(e) =>
                      setReviewForm((prev) => ({ ...prev, deficiencyNotes: e.target.value }))
                    }
                    placeholder="تحديد النواقص المطلوب استكمالها من الوكالة..."
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                  />
                  {reviewErrors.deficiencyNotes ? (
                    <p className="mt-1 text-xs text-red-700">{reviewErrors.deficiencyNotes}</p>
                  ) : null}
                </div>
              ) : null}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="rev-received" className="block text-xs font-medium text-slate-700">
                    تاريخ استلام الطلب مكتملاً
                  </label>
                  <input
                    id="rev-received"
                    type="date"
                    dir="ltr"
                    value={reviewForm.adminReceivedAt}
                    onChange={(e) =>
                      setReviewForm((prev) => ({ ...prev, adminReceivedAt: e.target.value }))
                    }
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-[#006C35] focus:outline-none"
                  />
                  {reviewErrors.adminReceivedAt ? (
                    <p className="mt-1 text-xs text-red-700">{reviewErrors.adminReceivedAt}</p>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="rev-launch" className="block text-xs font-medium text-slate-700">
                    تاريخ إطلاق الفرصة على المنصة
                  </label>
                  <input
                    id="rev-launch"
                    type="date"
                    dir="ltr"
                    value={reviewForm.platformLaunchDate}
                    onChange={(e) =>
                      setReviewForm((prev) => ({ ...prev, platformLaunchDate: e.target.value }))
                    }
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-[#006C35] focus:outline-none"
                  />
                  {reviewErrors.platformLaunchDate ? (
                    <p className="mt-1 text-xs text-red-700">{reviewErrors.platformLaunchDate}</p>
                  ) : null}
                </div>
              </div>

              <div>
                <label htmlFor="rev-coord" className="block text-xs font-medium text-slate-700">
                  منسق الإدارة العامة
                </label>
                <input
                  id="rev-coord"
                  type="text"
                  value={reviewForm.adminCoordinator}
                  onChange={(e) =>
                    setReviewForm((prev) => ({ ...prev, adminCoordinator: e.target.value }))
                  }
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                />
                {reviewErrors.adminCoordinator ? (
                  <p className="mt-1 text-xs text-red-700">{reviewErrors.adminCoordinator}</p>
                ) : null}
              </div>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReviewTarget(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={savingReview}
                  className="rounded-lg bg-[#006C35] px-4 py-2 text-xs font-medium text-white hover:bg-[#00552A] disabled:opacity-60 cursor-pointer"
                >
                  {savingReview ? 'جاري الحفظ...' : 'اعتماد القرار'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Cancel Opportunity Request Modal */}
      {cancelTarget ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-opp-modal-title"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h2 id="cancel-opp-modal-title" className="text-base font-bold text-red-800">
                  إلغاء طلب الفرصة التطوعية
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">{cancelTarget.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                aria-label="إغلاق نافذة إلغاء الطلب"
                className="p-1 rounded text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCancelSubmit} className="mt-4 space-y-4">
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                سيتم تحويل حالة هذا الطلب إلى <strong>«ملغاة»</strong> وحفظ السبب في سجل المراجعة
                مع إشعار المشرف والإدارة العامة فوراً.
              </div>

              <div>
                <label
                  htmlFor="cancel-opp-reason"
                  className="block text-xs font-medium text-slate-700"
                >
                  سبب إلغاء طلب الفرصة *
                </label>
                <textarea
                  id="cancel-opp-reason"
                  rows={3}
                  value={cancelReason}
                  onChange={(e) => {
                    setCancelReason(e.target.value);
                    if (cancelError) setCancelError('');
                  }}
                  placeholder="يرجى توضيح سبب إلغاء الفرصة (5 أحرف على الأقل)..."
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-red-600 focus:outline-none"
                />
                {cancelError ? (
                  <p role="alert" className="mt-1 text-xs text-red-700">
                    {cancelError}
                  </p>
                ) : null}
              </div>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCancelTarget(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  تراجع
                </button>
                <button
                  type="submit"
                  disabled={savingCancel}
                  className="rounded-lg bg-red-700 px-4 py-2 text-xs font-medium text-white hover:bg-red-800 disabled:opacity-60 cursor-pointer"
                >
                  {savingCancel ? 'جاري التنفيذ...' : 'تأكيد إلغاء الطلب'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {previewOpp ? (
        <Suspense fallback={<PrintModalLoadingFallback />}>
          <OfficialN1PrintModal opportunity={previewOpp} onClose={() => setPreviewOpp(null)} />
        </Suspense>
      ) : null}
    </div>
  );
}
