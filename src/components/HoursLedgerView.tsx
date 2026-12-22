import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  UserX,
  Users,
  X,
} from 'lucide-react';
import {
  checkVolunteerId,
  createParticipationRecord,
  deleteParticipationRecord,
  downloadParticipationsN2Export,
  fetchOpportunities,
  fetchParticipations,
  fetchVolunteers,
  updateParticipationRecord,
} from '../lib/api';
import { NATIONALITIES } from '../lib/nationalities';
import {
  AGE_GROUPS,
  OTHER_OPTION,
  VOLUNTEER_FIELDS,
  formatBlacklistAlertMessage,
  isValidStrictTenDigitId,
  normalizeStrictTenDigitId,
  validateParticipationInput,
} from '../lib/volunteer';
import {
  canUserManageHoursAndReports,
  canUserSubmitPermitCancellation,
} from '../lib/screening';
import type { PermitCancellationPrefill } from './PermitCancellationsAndBlacklistView';
import { PrintModalLoadingFallback } from './LazyLoadingFallback';
import { useToast } from './ToastProvider';

const OfficialN2PrintModal = lazy(() =>
  import('./OfficialFormsPreview').then((m) => ({
    default: m.OfficialN2PrintModal,
  }))
);
import type {
  AuthUser,
  BlacklistEntry,
  ParticipationFormInput,
  VolunteerGender,
  VolunteerOpportunity,
  VolunteerParticipation,
  VolunteerProfile,
} from '../lib/types';

interface HoursLedgerViewProps {
  currentUser: AuthUser;
  initialOpportunityId?: number | 'all';
  onOpenPermitCancellation?: (prefill: PermitCancellationPrefill) => void;
}

export function HoursLedgerView({
  currentUser,
  initialOpportunityId = 'all',
  onOpenPermitCancellation,
}: HoursLedgerViewProps) {
  const { showToast } = useToast();
  const [subTab, setSubTab] = useState<'ledger' | 'volunteers'>('ledger');

  const [opportunities, setOpportunities] = useState<VolunteerOpportunity[]>([]);
  const [participations, setParticipations] = useState<VolunteerParticipation[]>([]);
  const [volunteers, setVolunteers] = useState<VolunteerProfile[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedOppId, setSelectedOppId] = useState<number | 'all'>(initialOpportunityId);
  const [search, setSearch] = useState('');
  const [genderFilter, setGenderFilter] = useState<'all' | VolunteerGender>('all');

  const [showAddForm, setShowAddForm] = useState(false);
  const [editingRowId, setEditingRowId] = useState<number | null>(null);
  const [form, setForm] = useState<ParticipationFormInput>({
    opportunityId: typeof initialOpportunityId === 'number' ? initialOpportunityId : 0,
    volunteerName: '',
    idNumber: '',
    volunteeringField: VOLUNTEER_FIELDS[0],
    ageGroup: AGE_GROUPS[1],
    gender: 'ذكر',
    tasks: '',
    startDate: '',
    endDate: '',
    hoursCount: 8,
    notes: '',
    nationality: 'سعودي',
    phone: '',
  });
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<keyof ParticipationFormInput, string>>
  >({});
  const [matchedVolunteer, setMatchedVolunteer] = useState<VolunteerProfile | null>(null);
  const [blacklistedEntry, setBlacklistedEntry] = useState<BlacklistEntry | null>(null);
  const [blacklistLookupMessage, setBlacklistLookupMessage] = useState('');
  const [blacklistSubmitError, setBlacklistSubmitError] = useState('');
  const [saving, setSaving] = useState(false);
  const [showPrintN2, setShowPrintN2] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [inlineHoursDrafts, setInlineHoursDrafts] = useState<Record<number, string>>({});
  const [savingInlineId, setSavingInlineId] = useState<number | null>(null);

  useEffect(() => {
    setSelectedOppId(initialOpportunityId);
  }, [initialOpportunityId]);

  async function loadAll() {
    setLoading(true);
    try {
      const [oppRes, partRes, volRes] = await Promise.all([
        fetchOpportunities(),
        fetchParticipations({
          opportunityId: selectedOppId,
          search,
          gender: genderFilter,
        }),
        fetchVolunteers(),
      ]);
      setOpportunities(oppRes.opportunities);
      setParticipations(partRes.participations);
      setVolunteers(volRes.volunteers);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'تعذر تحميل البيانات',
        message: err instanceof Error ? err.message : 'حدث خطأ أثناء تحميل كشف الساعات.',
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAll();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [selectedOppId, search, genderFilter]);

  const activeOpportunity = useMemo(
    () =>
      selectedOppId === 'all'
        ? null
        : opportunities.find((o) => o.id === selectedOppId) ?? null,
    [opportunities, selectedOppId]
  );

  // Live duplicate / existing volunteer & blacklist check by strict 10-digit ID Number
  useEffect(() => {
    const norm = normalizeStrictTenDigitId(form.idNumber);
    if (!showAddForm || !isValidStrictTenDigitId(norm)) {
      setMatchedVolunteer(null);
      setBlacklistedEntry(null);
      setBlacklistLookupMessage('');
      setBlacklistSubmitError('');
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await checkVolunteerId(norm);
        if (!cancelled) {
          setMatchedVolunteer(res.volunteer ?? null);
          setBlacklistedEntry(res.blacklistEntry ?? null);
          setBlacklistLookupMessage(
            res.blacklisted
              ? res.blacklistMessage ||
                  (res.blacklistEntry ? formatBlacklistAlertMessage(res.blacklistEntry) : '')
              : ''
          );
          setBlacklistSubmitError('');
          if (res.volunteer && !editingRowId) {
            setForm((prev) => ({
              ...prev,
              volunteerName: prev.volunteerName || res.volunteer!.fullName,
              gender: res.volunteer!.gender,
              ageGroup: res.volunteer!.ageGroup,
              nationality: res.volunteer!.nationality,
              phone: res.volunteer!.phone ?? '',
            }));
          }
        }
      } catch {
        if (!cancelled) {
          setMatchedVolunteer(null);
          setBlacklistedEntry(null);
          setBlacklistLookupMessage('');
        }
      }
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [form.idNumber, showAddForm, editingRowId]);

  function openNewRowForm() {
    const targetOpp =
      activeOpportunity ?? opportunities[0] ?? null;
    setEditingRowId(null);
    setMatchedVolunteer(null);
    setBlacklistedEntry(null);
    setBlacklistLookupMessage('');
    setBlacklistSubmitError('');
    setFieldErrors({});
    setForm({
      opportunityId: targetOpp ? targetOpp.id : 0,
      volunteerName: '',
      idNumber: '',
      volunteeringField: targetOpp?.field ?? VOLUNTEER_FIELDS[0],
      ageGroup: AGE_GROUPS[1],
      gender: 'ذكر',
      tasks: targetOpp?.volunteerTasks ?? '',
      startDate: targetOpp?.startDate ?? '',
      endDate: targetOpp?.endDate ?? '',
      hoursCount: 8,
      notes: '',
      nationality: 'سعودي',
      phone: '',
    });
    setShowAddForm(true);
  }

  function openEditRowForm(row: VolunteerParticipation) {
    setEditingRowId(row.id);
    setMatchedVolunteer(null);
    setBlacklistedEntry(null);
    setBlacklistLookupMessage('');
    setBlacklistSubmitError('');
    setFieldErrors({});
    setForm({
      opportunityId: row.opportunityId,
      volunteerName: row.volunteerName,
      idNumber: row.idNumber,
      volunteeringField: row.volunteeringField,
      ageGroup: row.ageGroup,
      gender: row.gender,
      tasks: row.tasks,
      startDate: row.startDate,
      endDate: row.endDate,
      hoursCount: row.hoursCount,
      notes: row.notes,
    });
    setShowAddForm(true);
  }

  function handleOpportunitySelectInForm(oppId: number) {
    const opp = opportunities.find((o) => o.id === oppId);
    setForm((prev) => ({
      ...prev,
      opportunityId: oppId,
      volunteeringField: opp?.field ?? prev.volunteeringField,
      startDate: opp?.startDate ?? prev.startDate,
      endDate: opp?.endDate ?? prev.endDate,
      tasks: prev.tasks || opp?.volunteerTasks || '',
    }));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setBlacklistSubmitError('');
    const validation = validateParticipationInput(form);
    if (!validation.valid || !validation.normalized) {
      setFieldErrors(validation.errors);
      showToast({
        variant: 'error',
        title: 'بيانات غير مكتملة في كشف (ن-2)',
        message: Object.values(validation.errors)[0] || 'يرجى التحقق من الحقول المحددة.',
      });
      return;
    }

    setSaving(true);
    try {
      if (editingRowId) {
        await updateParticipationRecord(editingRowId, validation.normalized);
        showToast({
          variant: 'success',
          title: 'تم تحديث رصد الساعات (ن-2)',
          message: `تم تحديث ساعات المتطوع ${validation.normalized.volunteerName}.`,
        });
      } else {
        await createParticipationRecord(validation.normalized);
        showToast({
          variant: 'success',
          title: 'تم تسجيل ساعات المتطوع (ن-2)',
          message: `تم رصد ${validation.normalized.hoursCount} ساعة للمتطوع ${validation.normalized.volunteerName}.`,
        });
      }
      setShowAddForm(false);
      setEditingRowId(null);
      await loadAll();
    } catch (err) {
      const apiErr = err as Error & {
        fieldErrors?: Partial<Record<keyof ParticipationFormInput, string>>;
      };
      if (apiErr.fieldErrors) setFieldErrors(apiErr.fieldErrors);
      if (apiErr.message?.includes('قائمة المحظورين')) {
        setBlacklistSubmitError(apiErr.message);
      }
      showToast({
        variant: 'error',
        title: 'تعذر حفظ القيد',
        message: apiErr.message || 'حدث خطأ أثناء حفظ البيانات.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteRow(id: number) {
    try {
      await deleteParticipationRecord(id);
      setConfirmDeleteId(null);
      showToast({
        variant: 'info',
        title: 'تم حذف القيد',
        message: 'تمت إزالة سجل المشاركة من كشف (ن-2).',
      });
      await loadAll();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'تعذر الحذف',
        message: err instanceof Error ? err.message : 'حدث خطأ.',
      });
    }
  }

  async function handleSaveInlineHours(row: VolunteerParticipation) {
    const rawDraft = inlineHoursDrafts[row.id];
    const parsedHours = Number(rawDraft !== undefined ? rawDraft : row.hoursCount);
    if (!Number.isFinite(parsedHours) || parsedHours <= 0 || parsedHours > 1000) {
      showToast({
        variant: 'error',
        title: 'ساعات غير صالحة',
        message: 'عدد الساعات يجب أن يكون رقماً موجباً بين 0.5 و 1000.',
      });
      return;
    }
    setSavingInlineId(row.id);
    try {
      await updateParticipationRecord(row.id, {
        opportunityId: row.opportunityId,
        volunteerName: row.volunteerName,
        idNumber: row.idNumber,
        volunteeringField: row.volunteeringField,
        ageGroup: row.ageGroup,
        gender: row.gender,
        tasks: row.tasks,
        startDate: row.startDate,
        endDate: row.endDate,
        hoursCount: parsedHours,
        notes: row.notes,
      });
      setInlineHoursDrafts((prev) => {
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
      showToast({
        variant: 'success',
        title: 'تم تحديث ساعات المتطوع',
        message: `تم رصد ${parsedHours} ساعة للمتطوع ${row.volunteerName} على حدة.`,
      });
      await loadAll();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'تعذر حفظ الساعات',
        message: err instanceof Error ? err.message : 'حدث خطأ أثناء تحديث الساعات.',
      });
    } finally {
      setSavingInlineId(null);
    }
  }

  async function handleExport(format: 'csv' | 'json') {
    try {
      const filename = await downloadParticipationsN2Export(
        { opportunityId: selectedOppId, search, gender: genderFilter },
        format
      );
      showToast({
        variant: 'success',
        title: 'تم تصدير نموذج (ن-2)',
        message: `تم تنزيل الملف ${filename}.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'فشل التصدير',
        message: err instanceof Error ? err.message : 'تعذر التصدير.',
      });
    }
  }

  const totalHoursShown = useMemo(
    () => Math.round(participations.reduce((acc, p) => acc + p.hoursCount, 0) * 10) / 10,
    [participations]
  );

  const canManageAnyHours =
    currentUser.mosqueScope === 'all'
      ? canUserManageHoursAndReports(currentUser, 'المسجد الحرام')
      : canUserManageHoursAndReports(currentUser, currentUser.mosqueScope);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            المتطوعون ورصد الساعات (ن-2)
          </h1>
          <p className="mt-1 text-sm text-slate-600 tabular-nums">
            رصد حضور وساعات المتطوعين لكل فرصة تطوعية مع السجل الموحد للمتطوعين بدون تكرار.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            role="group"
            aria-label="التبديل بين رصد الساعات وسجل المتطوعين"
            className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
          >
            <button
              type="button"
              onClick={() => setSubTab('ledger')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                subTab === 'ledger'
                  ? 'bg-white text-[#006C35] shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
              <span>كشف الساعات (ن-2)</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('volunteers')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                subTab === 'volunteers'
                  ? 'bg-white text-[#006C35] shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5" aria-hidden="true" />
              <span>سجل المتطوعين ({volunteers.length})</span>
            </button>
          </div>

          {subTab === 'ledger' && canManageAnyHours ? (
            <button
              type="button"
              onClick={() => (showAddForm ? setShowAddForm(false) : openNewRowForm())}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#006C35] px-4 py-2 text-xs font-medium text-white hover:bg-[#00552A] cursor-pointer whitespace-nowrap"
            >
              {showAddForm ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              <span>{showAddForm ? 'إغلاق النموذج' : 'رصد مشاركة متطوع'}</span>
            </button>
          ) : null}
        </div>
      </div>

      {!canManageAnyHours ? (
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-5 py-3 text-xs text-slate-700">
          {currentUser.role === 'agency'
            ? 'عرض للقراءة فقط: رصد وتعديل ساعات المتطوعين (ن-2) يتم بواسطة مشرف الحرم أو الموظفين المفوضين؛ يمكنك معاينة كشوف فرص وكالتك وطباعتها وتصديرها.'
            : 'عرض للقراءة فقط: الصلاحيات المفوضة لحسابك لا تتضمن رصد أو تعديل الساعات التطوعية (ن-2).'}
        </div>
      ) : null}

      {subTab === 'ledger' ? (
        <>
          {/* Add/Edit N-2 Row Form */}
          {canManageAnyHours && showAddForm ? (
            <section
              aria-labelledby="n2-form-heading"
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
            >
              <div className="border-b border-slate-200 pb-3">
                <h2 id="n2-form-heading" className="text-base font-bold text-slate-900">
                  {editingRowId ? 'تعديل قيد رصد الساعات (ن-2)' : 'إضافة متطوع ورصد الساعات (ن-2)'}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  أدخل رقم الهوية للتحقق التلقائي من ملف المتطوع ومنع تكرار السجلات.
                </p>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                {(blacklistedEntry && blacklistedEntry.status === 'blocked') ||
                blacklistLookupMessage ||
                blacklistSubmitError ? (
                  <div
                    role="alert"
                    className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900 flex items-start gap-2.5"
                  >
                    <ShieldAlert className="w-5 h-5 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="space-y-1">
                      <p className="font-bold text-red-950">تنبيه منع من قائمة المحظورين</p>
                      <p className="leading-relaxed">
                        {blacklistSubmitError ||
                          blacklistLookupMessage ||
                          (blacklistedEntry ? formatBlacklistAlertMessage(blacklistedEntry) : '')}
                      </p>
                    </div>
                  </div>
                ) : null}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="md:col-span-2">
                    <label htmlFor="n2-opp" className="block text-xs font-medium text-slate-700">
                      الفرصة التطوعية
                    </label>
                    <select
                      id="n2-opp"
                      value={form.opportunityId}
                      onChange={(e) => handleOpportunitySelectInForm(Number(e.target.value))}
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                    >
                      <option value={0}>اختر الفرصة التطوعية...</option>
                      {opportunities.map((opp) => (
                        <option key={opp.id} value={opp.id}>
                          {opp.title} — {opp.agencyName} ({opp.mosque})
                        </option>
                      ))}
                    </select>
                    {fieldErrors.opportunityId ? (
                      <p className="mt-1 text-xs text-red-700">{fieldErrors.opportunityId}</p>
                    ) : null}
                  </div>

                  <div>
                    <label htmlFor="n2-id" className="block text-xs font-medium text-slate-700">
                      رقم الهوية / الإقامة (10 أرقام فقط) *
                    </label>
                    <input
                      id="n2-id"
                      type="text"
                      inputMode="numeric"
                      maxLength={10}
                      dir="ltr"
                      value={form.idNumber}
                      onChange={(e) => setForm((prev) => ({ ...prev, idNumber: e.target.value }))}
                      placeholder="10xxxxxxxx"
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-left font-mono text-sm focus:border-[#006C35] focus:outline-none"
                    />
                    {fieldErrors.idNumber ? (
                      <p className="mt-1 text-xs text-red-700">{fieldErrors.idNumber}</p>
                    ) : matchedVolunteer ? (
                      <p className="mt-1 text-[11px] text-[#006C35] flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          متطوع مسجل ({matchedVolunteer.totalHours} ساعة سابقة) — تمت تعبئة بياناته
                        </span>
                      </p>
                    ) : (
                      <p className="mt-1 text-[11px] text-slate-500">
                        يُقبل رقم هوية أو إقامة مكوّن من 10 أرقام فقط.
                      </p>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <label htmlFor="n2-name" className="block text-xs font-medium text-slate-700">
                      اسم المتطوع
                    </label>
                    <input
                      id="n2-name"
                      type="text"
                      value={form.volunteerName}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, volunteerName: e.target.value }))
                      }
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                    />
                    {fieldErrors.volunteerName ? (
                      <p className="mt-1 text-xs text-red-700">{fieldErrors.volunteerName}</p>
                    ) : null}
                  </div>

                  <div>
                    <label htmlFor="n2-field" className="block text-xs font-medium text-slate-700">
                      مجال التطوع
                    </label>
                    <select
                      id="n2-field"
                      value={
                        (VOLUNTEER_FIELDS as readonly string[]).includes(form.volunteeringField)
                          ? form.volunteeringField
                          : OTHER_OPTION
                      }
                      onChange={(e) => {
                        if (e.target.value === OTHER_OPTION) {
                          setForm((prev) => ({ ...prev, volunteeringField: '' }));
                        } else {
                          setForm((prev) => ({ ...prev, volunteeringField: e.target.value }));
                        }
                      }}
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                    >
                      {VOLUNTEER_FIELDS.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                      <option value={OTHER_OPTION}>أخرى (مجال مخصص)</option>
                    </select>
                    {!(VOLUNTEER_FIELDS as readonly string[]).includes(form.volunteeringField) ? (
                      <input
                        type="text"
                        value={form.volunteeringField}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, volunteeringField: e.target.value }))
                        }
                        placeholder="اكتب مجال التطوع..."
                        className="mt-2 block w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-[#006C35] focus:outline-none"
                      />
                    ) : null}
                  </div>

                  <div>
                    <label htmlFor="n2-age" className="block text-xs font-medium text-slate-700">
                      الفئة العمرية
                    </label>
                    <select
                      id="n2-age"
                      value={form.ageGroup}
                      onChange={(e) => setForm((prev) => ({ ...prev, ageGroup: e.target.value }))}
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                    >
                      {AGE_GROUPS.slice(0, 5).map((ag) => (
                        <option key={ag} value={ag}>
                          {ag}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="n2-gender" className="block text-xs font-medium text-slate-700">
                      الجنس
                    </label>
                    <select
                      id="n2-gender"
                      value={form.gender}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, gender: e.target.value as VolunteerGender }))
                      }
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                    >
                      <option value="ذكر">ذكر</option>
                      <option value="أنثى">أنثى</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <label htmlFor="n2-start" className="block text-xs font-medium text-slate-700">
                      تاريخ البداية
                    </label>
                    <input
                      id="n2-start"
                      type="date"
                      dir="ltr"
                      value={form.startDate}
                      onChange={(e) => setForm((prev) => ({ ...prev, startDate: e.target.value }))}
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-[#006C35] focus:outline-none"
                    />
                    {fieldErrors.startDate ? (
                      <p className="mt-1 text-xs text-red-700">{fieldErrors.startDate}</p>
                    ) : null}
                  </div>

                  <div>
                    <label htmlFor="n2-end" className="block text-xs font-medium text-slate-700">
                      تاريخ النهاية
                    </label>
                    <input
                      id="n2-end"
                      type="date"
                      dir="ltr"
                      value={form.endDate}
                      onChange={(e) => setForm((prev) => ({ ...prev, endDate: e.target.value }))}
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-[#006C35] focus:outline-none"
                    />
                    {fieldErrors.endDate ? (
                      <p className="mt-1 text-xs text-red-700">{fieldErrors.endDate}</p>
                    ) : null}
                  </div>

                  <div>
                    <label htmlFor="n2-hours" className="block text-xs font-medium text-slate-700">
                      عدد الساعات
                    </label>
                    <input
                      id="n2-hours"
                      type="number"
                      step="0.5"
                      min={0.5}
                      max={1000}
                      value={form.hoursCount}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, hoursCount: Number(e.target.value) }))
                      }
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-[#006C35] focus:outline-none"
                    />
                    {fieldErrors.hoursCount ? (
                      <p className="mt-1 text-xs text-red-700">{fieldErrors.hoursCount}</p>
                    ) : null}
                  </div>

                  <div>
                    <label htmlFor="n2-nat" className="block text-xs font-medium text-slate-700">
                      الجنسية
                    </label>
                    <input
                      id="n2-nat"
                      type="text"
                      list="n2-nat-list"
                      value={form.nationality ?? ''}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, nationality: e.target.value }))
                      }
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                    />
                    <datalist id="n2-nat-list">
                      {NATIONALITIES.map((nat) => (
                        <option key={nat} value={nat} />
                      ))}
                    </datalist>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="n2-tasks" className="block text-xs font-medium text-slate-700">
                      مهام المتطوع
                    </label>
                    <input
                      id="n2-tasks"
                      type="text"
                      value={form.tasks}
                      onChange={(e) => setForm((prev) => ({ ...prev, tasks: e.target.value }))}
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                    />
                    {fieldErrors.tasks ? (
                      <p className="mt-1 text-xs text-red-700">{fieldErrors.tasks}</p>
                    ) : null}
                  </div>

                  <div>
                    <label htmlFor="n2-notes" className="block text-xs font-medium text-slate-700">
                      ملاحظات
                    </label>
                    <input
                      id="n2-notes"
                      type="text"
                      value={form.notes}
                      onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
                      placeholder="اختياري"
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddForm(false)}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="rounded-lg bg-[#006C35] px-5 py-2 text-xs font-medium text-white hover:bg-[#00552A] disabled:opacity-60 cursor-pointer"
                  >
                    {saving ? 'جاري الحفظ...' : editingRowId ? 'تحديث القيد' : 'اعتماد الرصد'}
                  </button>
                </div>
              </form>
            </section>
          ) : null}

          {/* Filter & N-2 Header Strip */}
          <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-5">
                <label htmlFor="filter-n2-opp" className="block text-xs font-medium text-slate-600">
                  الفرصة التطوعية (تصفية كشف ن-2)
                </label>
                <select
                  id="filter-n2-opp"
                  value={selectedOppId === 'all' ? 'all' : String(selectedOppId)}
                  onChange={(e) =>
                    setSelectedOppId(e.target.value === 'all' ? 'all' : Number(e.target.value))
                  }
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#006C35] focus:outline-none"
                >
                  <option value="all">جميع الفرص التطوعية</option>
                  {opportunities.map((opp) => (
                    <option key={opp.id} value={opp.id}>
                      {opp.title} ({opp.agencyName})
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-4 relative">
                <label htmlFor="filter-n2-search" className="sr-only">
                  البحث باسم المتطوع أو الهوية
                </label>
                <Search
                  className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="filter-n2-search"
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ابحث باسم المتطوع أو رقم الهوية..."
                  className="block w-full rounded-lg border border-slate-300 bg-white pr-9 pl-3 py-2 text-xs text-slate-900 focus:border-[#006C35] focus:outline-none"
                />
              </div>

              <div className="md:col-span-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={participations.length === 0}
                  onClick={() => setShowPrintN2(true)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  معاينة نموذج (ن-2)
                </button>
                <button
                  type="button"
                  disabled={participations.length === 0}
                  onClick={() => void handleExport('csv')}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#006C35] px-3 py-2 text-xs font-medium text-white hover:bg-[#00552A] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>تصدير CSV</span>
                </button>
              </div>
            </div>

            {activeOpportunity ? (
              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-x-6 gap-y-1 text-xs text-slate-600">
                <span>
                  الوكالة المستفيدة:{' '}
                  <strong className="text-slate-900">{activeOpportunity.agencyName}</strong>
                </span>
                <span>
                  الفترة:{' '}
                  <strong className="font-mono text-slate-900">
                    {activeOpportunity.startDate} إلى {activeOpportunity.endDate}
                  </strong>
                </span>
                <span>
                  إجمالي الساعات المرصودة:{' '}
                  <strong className="font-mono text-[#006C35]">{totalHoursShown} ساعة</strong>
                </span>
              </div>
            ) : (
              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 tabular-nums">
                <div className="flex items-center gap-2">
                  <span>
                    عدد القيود المعروضة: <strong className="font-mono">{participations.length}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    إجمالي الساعات:{' '}
                    <strong className="font-mono text-[#006C35]">{totalHoursShown} ساعة</strong>
                  </span>
                </div>
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setGenderFilter('all')}
                    className={`px-2 py-1 rounded ${
                      genderFilter === 'all' ? 'bg-slate-200 text-slate-900 font-medium' : 'text-slate-600'
                    } cursor-pointer`}
                  >
                    الكل
                  </button>
                  <button
                    type="button"
                    onClick={() => setGenderFilter('ذكر')}
                    className={`px-2 py-1 rounded ${
                      genderFilter === 'ذكر' ? 'bg-slate-200 text-slate-900 font-medium' : 'text-slate-600'
                    } cursor-pointer`}
                  >
                    ذكر
                  </button>
                  <button
                    type="button"
                    onClick={() => setGenderFilter('أنثى')}
                    className={`px-2 py-1 rounded ${
                      genderFilter === 'أنثى' ? 'bg-slate-200 text-slate-900 font-medium' : 'text-slate-600'
                    } cursor-pointer`}
                  >
                    أنثى
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* N-2 Table */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {loading ? (
              <div className="p-8 text-center text-sm text-slate-500">جاري تحميل كشف الساعات...</div>
            ) : participations.length === 0 ? (
              <div className="p-12 text-center text-sm text-slate-500">
                لا توجد قيود ساعات مرصودة مطابقة للتصفية الحالية.
              </div>
            ) : (
              <>
                {canManageAnyHours ? (
                  <div className="px-4 py-2.5 bg-slate-50/70 border-b border-slate-200 text-[11px] text-slate-600">
                    يمكنك تعديل ساعات كل متطوع على حدة مباشرة من خانة «الساعات» ثم الضغط على «حفظ».
                  </div>
                ) : null}
                <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-4 py-3 font-medium whitespace-nowrap">اسم المتطوع</th>
                      <th className="px-4 py-3 font-medium whitespace-nowrap">رقم الهوية</th>
                      <th className="px-4 py-3 font-medium whitespace-nowrap">الفرصة والمجال</th>
                      <th className="px-4 py-3 font-medium whitespace-nowrap">الفئة / الجنس</th>
                      <th className="px-4 py-3 font-medium">مهام المتطوع</th>
                      <th className="px-4 py-3 font-medium whitespace-nowrap">الفترة</th>
                      <th className="px-4 py-3 font-medium text-left whitespace-nowrap">الساعات (لكل متطوع)</th>
                      {canManageAnyHours ? (
                        <th className="px-4 py-3 font-medium text-left whitespace-nowrap">إجراءات</th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {participations.map((row) => {
                      const canEditRow = canUserManageHoursAndReports(currentUser, row.mosque);
                      const draftValue =
                        inlineHoursDrafts[row.id] !== undefined
                          ? inlineHoursDrafts[row.id]
                          : String(row.hoursCount);
                      const isDirty = Number(draftValue) !== row.hoursCount;
                      return (
                      <tr key={row.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">
                          {row.volunteerName}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                          <span dir="ltr" className="inline-block">
                            {row.idNumber}
                          </span>
                        </td>
                        <td className="px-4 py-3 max-w-xs">
                          <div className="font-medium text-slate-900 truncate">
                            {row.opportunityTitle}
                          </div>
                          <div className="text-[11px] text-slate-500">{row.volunteeringField}</div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-slate-700">
                          {row.gender} · {row.ageGroup}
                        </td>
                        <td className="px-4 py-3 text-slate-700 max-w-xs">
                          <div className="truncate">{row.tasks}</div>
                          {row.notes ? (
                            <div className="text-[11px] text-slate-500 truncate">{row.notes}</div>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-600 whitespace-nowrap tabular-nums">
                          {row.startDate} / {row.endDate}
                        </td>
                        <td className="px-4 py-3 text-left whitespace-nowrap tabular-nums">
                          {canEditRow ? (
                            <div className="inline-flex items-center gap-1.5">
                              <input
                                type="number"
                                min={0.5}
                                max={1000}
                                step="0.5"
                                aria-label={`ساعات ${row.volunteerName}`}
                                value={draftValue}
                                onChange={(e) =>
                                  setInlineHoursDrafts((prev) => ({
                                    ...prev,
                                    [row.id]: e.target.value,
                                  }))
                                }
                                className="w-20 rounded border border-slate-300 bg-white px-2 py-1 text-left font-mono text-xs font-bold text-[#006C35] focus:border-[#006C35] focus:outline-none"
                              />
                              {isDirty ? (
                                <button
                                  type="button"
                                  disabled={savingInlineId === row.id}
                                  onClick={() => void handleSaveInlineHours(row)}
                                  className="rounded bg-[#006C35] px-2 py-1 text-[11px] font-medium text-white hover:bg-[#00552A] disabled:opacity-60 cursor-pointer"
                                >
                                  {savingInlineId === row.id ? '...' : 'حفظ'}
                                </button>
                              ) : null}
                            </div>
                          ) : (
                            <span className="font-mono font-bold text-[#006C35]">
                              {row.hoursCount}
                            </span>
                          )}
                        </td>
                        {canManageAnyHours ? (
                          <td className="px-4 py-3 text-left whitespace-nowrap">
                            {canEditRow ? (
                              confirmDeleteId === row.id ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteRow(row.id)}
                                    className="rounded bg-red-700 px-2 py-1 text-[11px] text-white cursor-pointer"
                                  >
                                    تأكيد
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="rounded border border-slate-300 px-2 py-1 text-[11px] cursor-pointer"
                                  >
                                    إلغاء
                                  </button>
                                </div>
                              ) : (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => openEditRowForm(row)}
                                    aria-label={`تعديل ساعات ${row.volunteerName}`}
                                    className="p-1.5 rounded-md text-slate-500 hover:text-[#006C35] hover:bg-emerald-50 cursor-pointer"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  {onOpenPermitCancellation &&
                                  canUserSubmitPermitCancellation(currentUser, row.mosque) ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onOpenPermitCancellation({
                                          agencyName: row.agencyName,
                                          mosque: row.mosque,
                                          opportunityId: row.opportunityId,
                                          opportunityOrEntityName: row.opportunityTitle,
                                          volunteerName: row.volunteerName,
                                          idNumber: row.idNumber,
                                        })
                                      }
                                      aria-label={`طلب إلغاء تصريح ${row.volunteerName}`}
                                      title="طلب إلغاء تصريح المتطوع"
                                      className="p-1.5 rounded-md text-slate-500 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                                    >
                                      <UserX className="w-3.5 h-3.5" />
                                    </button>
                                  ) : null}
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(row.id)}
                                    aria-label={`حذف قيد ${row.volunteerName}`}
                                    className="p-1.5 rounded-md text-slate-500 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )
                            ) : (
                              <span className="text-[11px] text-slate-400">—</span>
                            )}
                          </td>
                        ) : null}
                      </tr>
                    );
                    })}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </section>
        </>
      ) : (
        /* Unified Volunteers Directory */
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="text-base font-semibold text-slate-900">سجل المتطوعين الموحد</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              ملف موحد لكل متطوع برقم الهوية وإجمالي الساعات التطوعية التراكمية عبر جميع الفرص.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-medium">اسم المتطوع</th>
                  <th className="px-4 py-3 font-medium">رقم الهوية</th>
                  <th className="px-4 py-3 font-medium">الجنس والفئة العمرية</th>
                  <th className="px-4 py-3 font-medium">الجنسية</th>
                  <th className="px-4 py-3 font-medium">آخر مجال</th>
                  <th className="px-4 py-3 font-medium text-left">الفرص</th>
                  <th className="px-4 py-3 font-medium text-left">إجمالي الساعات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {volunteers.map((v) => (
                  <tr key={v.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">
                      {v.fullName}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap" dir="ltr">
                      {v.idNumber}
                    </td>
                    <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                      {v.gender} · {v.ageGroup}
                    </td>
                    <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{v.nationality}</td>
                    <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                      {v.lastField || '—'}
                    </td>
                    <td className="px-4 py-3 text-left font-mono text-slate-700 tabular-nums">
                      {v.participationsCount}
                    </td>
                    <td className="px-4 py-3 text-left font-mono font-bold text-[#006C35] tabular-nums">
                      {v.totalHours}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {showPrintN2 ? (
        <Suspense fallback={<PrintModalLoadingFallback />}>
          <OfficialN2PrintModal
            opportunity={activeOpportunity}
            participations={participations}
            onClose={() => setShowPrintN2(false)}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
