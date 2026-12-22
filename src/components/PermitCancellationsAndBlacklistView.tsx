import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  FileWarning,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserX,
  X,
} from 'lucide-react';
import {
  adminUpdateBlacklistEntry,
  checkVolunteerId,
  createPermitCancellationRequest,
  executePermitCancellationRequest,
  fetchBlacklistEntries,
  fetchOpportunities,
  fetchPermitCancellations,
  resubmitPermitCancellationRequest,
  returnPermitCancellationRequest,
} from '../lib/api';
import { formatTimestamp } from '../lib/registry';
import {
  canUserExecutePermitCancellation,
  canUserManageBlacklist,
  canUserResubmitPermitCancellation,
  canUserSubmitPermitCancellation,
} from '../lib/screening';
import {
  MOSQUE_OPTIONS,
  PRH_AGENCIES,
  isValidStrictTenDigitId,
  normalizeStrictTenDigitId,
  validatePermitCancellationInput,
  validatePermitCancellationReturnNotes,
} from '../lib/volunteer';
import { useToast } from './ToastProvider';
import type {
  AuthUser,
  BlacklistEntry,
  BlacklistStatus,
  MosqueType,
  PermitCancellationRequest,
  VolunteerOpportunity,
} from '../lib/types';

export interface PermitCancellationPrefill {
  agencyName?: string;
  mosque?: MosqueType;
  opportunityId?: number | null;
  opportunityOrEntityName?: string;
  volunteerName?: string;
  idNumber?: string;
}

interface PermitCancellationsAndBlacklistViewProps {
  currentUser: AuthUser;
  prefill?: PermitCancellationPrefill | null;
  onConsumePrefill?: () => void;
  onDataMutated?: () => void;
}

interface VolunteerDraftRow {
  key: string;
  idNumber: string;
  volunteerName: string;
  lookupNote: string;
  alreadyBlacklisted: boolean;
}

function makeVolunteerDraftRow(
  initial?: Partial<Pick<VolunteerDraftRow, 'idNumber' | 'volunteerName'>>
): VolunteerDraftRow {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    idNumber: initial?.idNumber ?? '',
    volunteerName: initial?.volunteerName ?? '',
    lookupNote: '',
    alreadyBlacklisted: false,
  };
}

export function PermitCancellationsAndBlacklistView({
  currentUser,
  prefill = null,
  onConsumePrefill,
  onDataMutated,
}: PermitCancellationsAndBlacklistViewProps) {
  const { showToast } = useToast();
  const isAgencyLocked = currentUser.role === 'agency' && Boolean(currentUser.agencyName?.trim());
  const defaultMosque: MosqueType =
    currentUser.mosqueScope === 'المسجد النبوي' ? 'المسجد النبوي' : 'المسجد الحرام';

  const [subTab, setSubTab] = useState<'requests' | 'blacklist'>('requests');
  const [loading, setLoading] = useState(true);
  const [requests, setRequests] = useState<PermitCancellationRequest[]>([]);
  const [blacklistEntries, setBlacklistEntries] = useState<BlacklistEntry[]>([]);
  const [opportunities, setOpportunities] = useState<VolunteerOpportunity[]>([]);

  // Request Form State (Create or Edit Returned Request)
  const [showRequestForm, setShowRequestForm] = useState(
    currentUser.role === 'agency' || Boolean(prefill)
  );
  const [editingRequestId, setEditingRequestId] = useState<number | null>(null);
  const [editingReturnNotes, setEditingReturnNotes] = useState('');
  const [agencyName, setAgencyName] = useState(
    isAgencyLocked ? currentUser.agencyName!.trim() : PRH_AGENCIES[0]
  );
  const [mosque, setMosque] = useState<MosqueType>(defaultMosque);
  const [opportunityId, setOpportunityId] = useState<number | null>(null);
  const [opportunityOrEntityName, setOpportunityOrEntityName] = useState('');
  const [reason, setReason] = useState('');
  const [volunteerRows, setVolunteerRows] = useState<VolunteerDraftRow[]>([
    makeVolunteerDraftRow(),
  ]);
  const [submittingRequest, setSubmittingRequest] = useState(false);

  // Reviewer Actions State (Execute with/without Blacklist OR Return to Agency)
  const [executingId, setExecutingId] = useState<number | null>(null);
  const [returningId, setReturningId] = useState<number | null>(null);
  const [executionNotesById, setExecutionNotesById] = useState<Record<number, string>>({});
  const [blacklistChoiceById, setBlacklistChoiceById] = useState<Record<number, boolean>>({});
  const [returnNoteErrorById, setReturnNoteErrorById] = useState<Record<number, string>>({});

  // Blacklist Filters & Admin Actions
  const [blacklistSearch, setBlacklistSearch] = useState('');
  const [blacklistStatusFilter, setBlacklistStatusFilter] = useState<'all' | BlacklistStatus>('all');
  const [adminBusyId, setAdminBusyId] = useState<number | null>(null);
  const [editingEntry, setEditingEntry] = useState<BlacklistEntry | null>(null);
  const [editDraft, setEditDraft] = useState({
    reason: '',
    agencyName: '',
    opportunityOrEntityName: '',
    adminNotes: '',
  });
  const [savingEdit, setSavingEdit] = useState(false);

  const canManageBlacklist = canUserManageBlacklist(currentUser);

  async function loadAll(silent = false) {
    if (!silent) setLoading(true);
    try {
      const [reqRes, blRes, oppRes] = await Promise.all([
        fetchPermitCancellations(),
        fetchBlacklistEntries({
          search: blacklistSearch,
          status: blacklistStatusFilter,
        }),
        fetchOpportunities(),
      ]);
      setRequests(reqRes.requests);
      setBlacklistEntries(blRes.entries);
      setOpportunities(oppRes.opportunities);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'تعذر تحميل سجل إلغاء التصاريح والحظر',
        message: err instanceof Error ? err.message : 'حدث خطأ أثناء جلب البيانات.',
      });
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAll();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [blacklistSearch, blacklistStatusFilter]);

  useEffect(() => {
    if (!prefill) return;
    setSubTab('requests');
    setShowRequestForm(true);
    if (!isAgencyLocked && prefill.agencyName) {
      setAgencyName(prefill.agencyName);
    }
    if (currentUser.mosqueScope === 'all' && prefill.mosque) {
      setMosque(prefill.mosque);
    }
    if (prefill.opportunityId !== undefined) {
      setOpportunityId(prefill.opportunityId ?? null);
    }
    if (prefill.opportunityOrEntityName) {
      setOpportunityOrEntityName(prefill.opportunityOrEntityName);
    }
    if (prefill.idNumber || prefill.volunteerName) {
      setVolunteerRows([
        makeVolunteerDraftRow({
          idNumber: prefill.idNumber ?? '',
          volunteerName: prefill.volunteerName ?? '',
        }),
      ]);
    }
    onConsumePrefill?.();
  }, [prefill]);

  const agencySelectOptions = useMemo(() => {
    const list: string[] = [...PRH_AGENCIES];
    if (agencyName && !list.includes(agencyName)) {
      list.unshift(agencyName);
    }
    return list;
  }, [agencyName]);

  const pendingRequests = useMemo(
    () => requests.filter((r) => r.status === 'pending_execution'),
    [requests]
  );
  const returnedRequests = useMemo(
    () => requests.filter((r) => r.status === 'returned'),
    [requests]
  );
  const executedRequests = useMemo(
    () => requests.filter((r) => r.status === 'executed'),
    [requests]
  );
  const orderedRequests = useMemo(
    () =>
      currentUser.role === 'agency'
        ? [...returnedRequests, ...pendingRequests, ...executedRequests]
        : [...pendingRequests, ...returnedRequests, ...executedRequests],
    [currentUser.role, pendingRequests, returnedRequests, executedRequests]
  );
  const blockedCount = useMemo(
    () => blacklistEntries.filter((e) => e.status === 'blocked').length,
    [blacklistEntries]
  );

  function handleOpportunityChoice(rawId: string) {
    const id = rawId ? Number(rawId) : null;
    setOpportunityId(id);
    if (!id) return;
    const opp = opportunities.find((o) => o.id === id);
    if (!opp) return;
    setOpportunityOrEntityName(opp.title);
    if (currentUser.mosqueScope === 'all') {
      setMosque(opp.mosque);
    }
    if (!isAgencyLocked) {
      setAgencyName(opp.agencyName);
    }
  }

  async function lookupVolunteerRow(rowKey: string, rawId: string) {
    const norm = normalizeStrictTenDigitId(rawId);
    if (!isValidStrictTenDigitId(norm)) {
      showToast({
        variant: 'warning',
        title: 'رقم هوية غير مكتمل',
        message: 'أدخل 10 أرقام للهوية أولاً للبحث التلقائي في ملفات المتطوعين.',
      });
      return;
    }
    try {
      const res = await checkVolunteerId(norm);
      setVolunteerRows((prev) =>
        prev.map((row) => {
          if (row.key !== rowKey) return row;
          const nextName = row.volunteerName.trim()
            ? row.volunteerName
            : res.volunteer?.fullName ?? res.blacklistEntry?.volunteerName ?? '';
          const noteParts: string[] = [];
          if (res.volunteer) {
            noteParts.push(`متطوع مسجل (${res.volunteer.totalHours} س)`);
          } else {
            noteParts.push(res.exists ? 'مسجل خارج نطاق الجهة' : 'غير مسجل مسبقاً في ن-2');
          }
          const isBlacklisted = Boolean(res.blacklisted || res.blacklistEntry?.status === 'blocked');
          if (isBlacklisted) {
            noteParts.push(
              res.blacklistEntry?.reason
                ? `مدرج مسبقاً في الحظر (${res.blacklistEntry.reason})`
                : res.blacklistMessage ?? 'مدرج مسبقاً في الحظر'
            );
          }
          return {
            ...row,
            idNumber: norm,
            volunteerName: nextName,
            lookupNote: noteParts.join(' · '),
            alreadyBlacklisted: isBlacklisted,
          };
        })
      );
    } catch {
      // ignore lookup error
    }
  }

  function handleVolunteerIdChange(rowKey: string, val: string) {
    const cleaned = val;
    setVolunteerRows((prev) =>
      prev.map((row) =>
        row.key === rowKey
          ? { ...row, idNumber: cleaned, lookupNote: '', alreadyBlacklisted: false }
          : row
      )
    );
    const norm = normalizeStrictTenDigitId(cleaned);
    if (isValidStrictTenDigitId(norm)) {
      void lookupVolunteerRow(rowKey, norm);
    }
  }

  function resetRequestForm() {
    setEditingRequestId(null);
    setEditingReturnNotes('');
    setReason('');
    setOpportunityId(null);
    setOpportunityOrEntityName('');
    setVolunteerRows([makeVolunteerDraftRow()]);
    if (!isAgencyLocked) {
      setAgencyName(PRH_AGENCIES[0]);
    }
    setMosque(defaultMosque);
  }

  function startEditingReturnedRequest(req: PermitCancellationRequest) {
    setSubTab('requests');
    setEditingRequestId(req.id);
    setEditingReturnNotes(req.returnNotes);
    if (!isAgencyLocked) {
      setAgencyName(req.agencyName);
    }
    if (currentUser.mosqueScope === 'all') {
      setMosque(req.mosque);
    }
    setOpportunityId(req.opportunityId);
    setOpportunityOrEntityName(req.opportunityOrEntityName);
    setReason(req.reason);
    setVolunteerRows(
      req.volunteers.length > 0
        ? req.volunteers.map((v) =>
            makeVolunteerDraftRow({ idNumber: v.idNumber, volunteerName: v.volunteerName })
          )
        : [makeVolunteerDraftRow()]
    );
    setShowRequestForm(true);
    window.setTimeout(() => {
      document
        .getElementById('permit-cancel-form-heading')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  }

  async function handleSubmitCancellationRequest(event: FormEvent) {
    event.preventDefault();
    const validation = validatePermitCancellationInput({
      agencyName,
      mosque,
      opportunityId,
      opportunityOrEntityName,
      volunteers: volunteerRows.map((r) => ({
        volunteerName: r.volunteerName,
        idNumber: r.idNumber,
      })),
      reason,
    });

    if (!validation.valid || !validation.normalized) {
      showToast({
        variant: 'error',
        title: 'تحقق من بيانات طلب إلغاء التصريح',
        message: validation.error || 'يرجى استكمال جميع الحقول الإلزامية.',
      });
      return;
    }

    setSubmittingRequest(true);
    try {
      if (editingRequestId !== null) {
        const res = await resubmitPermitCancellationRequest(
          editingRequestId,
          validation.normalized
        );
        showToast({
          variant: 'success',
          title: 'تم تعديل وإعادة إرسال الطلب بنجاح',
          message: `أُعيد إرسال الطلب #${res.request.id} للموظف المختص والمشرف للمراجعة والتنفيذ.`,
        });
      } else {
        const res = await createPermitCancellationRequest(validation.normalized);
        showToast({
          variant: 'success',
          title: 'تم رفع طلب إلغاء التصريح بنجاح',
          message: `رقم الطلب #${res.request.id} بانتظار المراجعة أو التنفيذ الفوري من الموظف المختص.`,
        });
      }
      resetRequestForm();
      setShowRequestForm(false);
      await loadAll(true);
      onDataMutated?.();
    } catch (err) {
      showToast({
        variant: 'error',
        title: editingRequestId !== null ? 'تعذر إعادة إرسال الطلب' : 'تعذر رفع طلب إلغاء التصريح',
        message: err instanceof Error ? err.message : 'حدث خطأ أثناء حفظ الطلب.',
      });
    } finally {
      setSubmittingRequest(false);
    }
  }

  async function handleExecuteRequest(req: PermitCancellationRequest) {
    setExecutingId(req.id);
    setReturnNoteErrorById((prev) => ({ ...prev, [req.id]: '' }));
    try {
      const note = executionNotesById[req.id] ?? '';
      const addToBlacklist = blacklistChoiceById[req.id] !== false;
      const res = await executePermitCancellationRequest(req.id, {
        executionNotes: note,
        addToBlacklist,
      });
      showToast({
        variant: 'success',
        title: addToBlacklist
          ? 'تم تنفيذ إلغاء التصريح والإدراج بقائمة الحظر'
          : 'تم تنفيذ إلغاء التصريح فقط (بدون حظر)',
        message: addToBlacklist
          ? `تم تحديث حالة الطلب #${req.id} وإدراج (${res.addedBlacklistEntries.length}) متطوعاً في سجل الملغى تصاريحهم وقائمة الحظر.`
          : `تم تنفيذ إلغاء التصريح للطلب #${req.id} لعدد (${req.volunteers.length}) متطوعاً دون إدراجهم في قائمة الحظر.`,
      });
      await loadAll(true);
      onDataMutated?.();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'تعذر تنفيذ إلغاء التصريح',
        message: err instanceof Error ? err.message : 'حدث خطأ أثناء التنفيذ.',
      });
    } finally {
      setExecutingId(null);
    }
  }

  async function handleReturnRequest(req: PermitCancellationRequest) {
    const rawNote = executionNotesById[req.id] ?? '';
    const noteValidation = validatePermitCancellationReturnNotes(rawNote);
    if (!noteValidation.valid || !noteValidation.normalized) {
      const errMsg = noteValidation.error || 'يرجى كتابة سبب وملاحظات إعادة الطلب للوكالة.';
      setReturnNoteErrorById((prev) => ({ ...prev, [req.id]: errMsg }));
      showToast({
        variant: 'error',
        title: 'الملاحظات مطلوبة عند إعادة الطلب',
        message: errMsg,
      });
      return;
    }

    setReturnNoteErrorById((prev) => ({ ...prev, [req.id]: '' }));
    setReturningId(req.id);
    try {
      await returnPermitCancellationRequest(req.id, noteValidation.normalized);
      showToast({
        variant: 'info',
        title: 'تمت إعادة الطلب للوكالة',
        message: `أُعيد طلب إلغاء التصريح #${req.id} إلى (${req.agencyName}) مع توثيق الملاحظات.`,
      });
      await loadAll(true);
      onDataMutated?.();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'تعذر إعادة الطلب للوكالة',
        message: err instanceof Error ? err.message : 'حدث خطأ أثناء إعادة الطلب.',
      });
    } finally {
      setReturningId(null);
    }
  }

  async function handleAdminBlacklistAction(
    entry: BlacklistEntry,
    action: 'unblock' | 'keep'
  ) {
    if (!canManageBlacklist) return;
    setAdminBusyId(entry.id);
    try {
      await adminUpdateBlacklistEntry(entry.id, { action });
      showToast({
        variant: action === 'unblock' ? 'success' : 'info',
        title: action === 'unblock' ? 'تم فك الحظر وتحرير القيد' : 'تم تأكيد إبقاء الحظر',
        message:
          action === 'unblock'
            ? `تم رفع الحظر عن المتطوع ${entry.volunteerName} وإتاحة مشاركته مجدداً.`
            : `تم تأكيد استمرار حظر المتطوع ${entry.volunteerName} في السجل.`,
      });
      await loadAll(true);
      onDataMutated?.();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'تعذر تحديث سجل الحظر',
        message: err instanceof Error ? err.message : 'حدث خطأ.',
      });
    } finally {
      setAdminBusyId(null);
    }
  }

  function openEditBlacklistModal(entry: BlacklistEntry) {
    setEditingEntry(entry);
    setEditDraft({
      reason: entry.reason,
      agencyName: entry.agencyName,
      opportunityOrEntityName: entry.opportunityOrEntityName,
      adminNotes: entry.adminNotes,
    });
  }

  async function handleSaveBlacklistEdit(event: FormEvent) {
    event.preventDefault();
    if (!editingEntry || !canManageBlacklist) return;
    if (editDraft.reason.trim().length < 5) {
      showToast({
        variant: 'error',
        title: 'السبب مطلوب',
        message: 'يجب إدخال سبب واضح لا يقل عن 5 أحرف.',
      });
      return;
    }
    setSavingEdit(true);
    try {
      await adminUpdateBlacklistEntry(editingEntry.id, {
        action: 'edit',
        reason: editDraft.reason.trim(),
        agencyName: editDraft.agencyName.trim(),
        opportunityOrEntityName: editDraft.opportunityOrEntityName.trim(),
        adminNotes: editDraft.adminNotes.trim(),
      });
      showToast({
        variant: 'success',
        title: 'تم تحديث بيانات قيد الحظر',
        message: `حُدّث قيد المتطوع ${editingEntry.volunteerName} بنجاح.`,
      });
      setEditingEntry(null);
      await loadAll(true);
      onDataMutated?.();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'تعذر تعديل قيد الحظر',
        message: err instanceof Error ? err.message : 'حدث خطأ أثناء التعديل.',
      });
    } finally {
      setSavingEdit(false);
    }
  }

  const canSubmitForDefaultMosque = canUserSubmitPermitCancellation(currentUser, mosque);

  return (
    <div className="space-y-6">
      {/* Header & Sub-tabs */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            إلغاء تصاريح المتطوعين وسجل الحظر
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            رفع طلبات إلغاء بطاقة/تصريح المتطوعين، تنفيذ الإلغاء الفوري عبر المشرف، وإدارة سجل
            الملغى تصاريحهم وقائمة الحظر التلقائي.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto lg:shrink-0">
          <div
            role="tablist"
            aria-label="أقسام إلغاء التصاريح والحظر"
            className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg max-w-full"
          >
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'requests'}
              onClick={() => setSubTab('requests')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap tabular-nums ${
                subTab === 'requests'
                  ? 'bg-white text-[#006C35] shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileWarning className="w-3.5 h-3.5" aria-hidden="true" />
              <span>طلبات إلغاء التصاريح</span>
              {(currentUser.role === 'agency' ? returnedRequests.length : pendingRequests.length) > 0 ? (
                <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-900">
                  {currentUser.role === 'agency' ? returnedRequests.length : pendingRequests.length}
                </span>
              ) : null}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'blacklist'}
              onClick={() => setSubTab('blacklist')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap tabular-nums ${
                subTab === 'blacklist'
                  ? 'bg-white text-red-800 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
              <span>سجل الملغى تصاريحهم وقائمة الحظر</span>
              {blockedCount > 0 ? (
                <span className="rounded bg-red-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-red-900">
                  {blockedCount}
                </span>
              ) : null}
            </button>
          </div>

          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>تحديث</span>
          </button>

          {subTab === 'requests' && canSubmitForDefaultMosque ? (
            <button
              type="button"
              onClick={() => {
                if (showRequestForm) {
                  resetRequestForm();
                  setShowRequestForm(false);
                } else {
                  resetRequestForm();
                  setShowRequestForm(true);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#006C35] px-4 py-2 text-xs font-medium text-white hover:bg-[#00552A] cursor-pointer whitespace-nowrap"
            >
              {showRequestForm ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              <span>{showRequestForm ? 'إغلاق نموذج الطلب' : 'تقديم طلب إلغاء تصريح'}</span>
            </button>
          ) : null}
        </div>
      </div>

      {subTab === 'requests' ? (
        <div className="space-y-6">
          {/* Multi-volunteer Permit Cancellation Request Form */}
          {showRequestForm && canSubmitForDefaultMosque ? (
            <section
              aria-labelledby="permit-cancel-form-heading"
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
            >
              <div className="border-b border-slate-200 pb-3">
                <h2 id="permit-cancel-form-heading" className="text-base font-bold text-slate-900">
                  {editingRequestId !== null
                    ? `تعديل وإعادة إرسال طلب إلغاء التصريح #${editingRequestId}`
                    : 'نموذج طلب إلغاء بطاقة / تصريح متطوع'}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  يمكنك تحديد متطوع واحد أو أكثر في الطلب نفسه مع توضيح سبب الإلغاء، ليصل فوراً
                  إلى الموظف المختص والمشرف لاتخاذ القرار (تنفيذ الإلغاء مع الحظر أو بدونه، أو
                  إعادة الطلب للوكالة بالملاحظات).
                </p>
              </div>

              {editingRequestId !== null && editingReturnNotes ? (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">
                  <div className="font-bold">ملاحظات الموظف المختص لإعادة الطلب:</div>
                  <p className="mt-1 leading-relaxed">{editingReturnNotes}</p>
                </div>
              ) : null}

              <form onSubmit={handleSubmitCancellationRequest} className="space-y-5" noValidate>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label
                      htmlFor="permit-agency"
                      className="block text-xs font-medium text-slate-700"
                    >
                      مسمى الوكالة / الجهة الطالبة *
                    </label>
                    <select
                      id="permit-agency"
                      disabled={isAgencyLocked}
                      value={agencyName}
                      onChange={(e) => setAgencyName(e.target.value)}
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-700 focus:border-[#006C35] focus:outline-none"
                    >
                      {agencySelectOptions.map((agency) => (
                        <option key={agency} value={agency}>
                          {agency}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="permit-mosque"
                      className="block text-xs font-medium text-slate-700"
                    >
                      الحرم *
                    </label>
                    <select
                      id="permit-mosque"
                      disabled={currentUser.mosqueScope !== 'all'}
                      value={mosque}
                      onChange={(e) => setMosque(e.target.value as MosqueType)}
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-100 focus:border-[#006C35] focus:outline-none"
                    >
                      {MOSQUE_OPTIONS.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="permit-opp" className="block text-xs font-medium text-slate-700">
                      ربط بفرصة تطوعية (اختياري)
                    </label>
                    <select
                      id="permit-opp"
                      value={opportunityId ?? ''}
                      onChange={(e) => handleOpportunityChoice(e.target.value)}
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#006C35] focus:outline-none"
                    >
                      <option value="">إدخال اسم الفرصة / الجمعية يدوياً</option>
                      {opportunities.map((opp) => (
                        <option key={opp.id} value={opp.id}>
                          #{opp.id} · {opp.title} ({opp.agencyName})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="permit-entity"
                      className="block text-xs font-medium text-slate-700"
                    >
                      الفرصة التطوعية أو الجمعية *
                    </label>
                    <input
                      id="permit-entity"
                      type="text"
                      value={opportunityOrEntityName}
                      onChange={(e) => setOpportunityOrEntityName(e.target.value)}
                      placeholder="مثال: فريق إرشاد التائهين - جمعية سبل"
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#006C35] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="permit-reason"
                      className="block text-xs font-medium text-slate-700"
                    >
                      سبب إلغاء البطاقة / التصريح * (يُعتمد كسبب الحظر)
                    </label>
                    <input
                      id="permit-reason"
                      type="text"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="مثال: عدم الالتزام بالضوابط الميدانية وتكرار الغياب دون عذر"
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#006C35] focus:outline-none"
                    />
                  </div>
                </div>

                {/* Dynamic Volunteers List */}
                <div className="rounded-lg border border-slate-200 bg-[#F8FAF9] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-bold text-slate-900">
                        المتطوعون المطلوب إلغاء تصاريحهم ({volunteerRows.length})
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        أدخل رقم الهوية (10 أرقام) للبحث التلقائي وتعبئة الاسم من السجل إن وُجد.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setVolunteerRows((prev) => [...prev, makeVolunteerDraftRow()])
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#006C35] hover:bg-emerald-50 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>إضافة متطوع آخر</span>
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    {volunteerRows.map((row, index) => (
                      <div
                        key={row.key}
                        className="rounded-lg border border-slate-200 bg-white p-3 grid grid-cols-1 md:grid-cols-12 gap-3 items-start"
                      >
                        <div className="md:col-span-4">
                          <label
                            htmlFor={`permit-vol-id-${index}`}
                            className="block text-[11px] font-medium text-slate-700"
                          >
                            رقم الهوية / الإقامة (10 أرقام) #{index + 1} *
                          </label>
                          <div className="mt-1 flex items-center gap-1.5">
                            <input
                              id={`permit-vol-id-${index}`}
                              type="text"
                              inputMode="numeric"
                              maxLength={10}
                              dir="ltr"
                              value={row.idNumber}
                              onChange={(e) => handleVolunteerIdChange(row.key, e.target.value)}
                              placeholder="10xxxxxxxx"
                              className="block w-full rounded-lg border border-slate-300 px-3 py-1.5 text-left font-mono text-sm focus:border-[#006C35] focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => void lookupVolunteerRow(row.key, row.idNumber)}
                              className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                            >
                              تحقق
                            </button>
                          </div>
                          {row.lookupNote ? (
                            <p
                              className={`mt-1 text-[11px] ${
                                row.alreadyBlacklisted
                                  ? 'text-red-700 font-semibold'
                                  : 'text-[#006C35]'
                              }`}
                            >
                              {row.lookupNote}
                            </p>
                          ) : null}
                        </div>

                        <div className="md:col-span-7">
                          <label
                            htmlFor={`permit-vol-name-${index}`}
                            className="block text-[11px] font-medium text-slate-700"
                          >
                            اسم المتطوع الكامل #{index + 1} *
                          </label>
                          <input
                            id={`permit-vol-name-${index}`}
                            type="text"
                            value={row.volunteerName}
                            onChange={(e) =>
                              setVolunteerRows((prev) =>
                                prev.map((item) =>
                                  item.key === row.key
                                    ? { ...item, volunteerName: e.target.value }
                                    : item
                                )
                              )
                            }
                            placeholder="الاسم الثلاثي أو الرباعي للمتطوع"
                            className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-[#006C35] focus:outline-none"
                          />
                        </div>

                        <div className="md:col-span-1 flex md:justify-end md:pt-5">
                          {volunteerRows.length > 1 ? (
                            <button
                              type="button"
                              onClick={() =>
                                setVolunteerRows((prev) => prev.filter((item) => item.key !== row.key))
                              }
                              aria-label={`حذف المتطوع رقم ${index + 1}`}
                              className="rounded-lg border border-red-200 bg-red-50 p-1.5 text-red-700 hover:bg-red-100 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      resetRequestForm();
                      setShowRequestForm(false);
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={submittingRequest}
                    className="rounded-lg bg-red-700 px-5 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-60 cursor-pointer"
                  >
                    {submittingRequest
                      ? editingRequestId !== null
                        ? 'جاري إعادة الإرسال...'
                        : 'جاري رفع الطلب...'
                      : editingRequestId !== null
                        ? 'حفظ وإعادة إرسال الطلب'
                        : 'إرسال طلب إلغاء التصريح'}
                  </button>
                </div>
              </form>
            </section>
          ) : null}

          {/* Permit Cancellation Queue */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900">
                طلبات إلغاء التصاريح الواردة ({requests.length})
              </h2>
              <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
                {pendingRequests.length > 0 ? (
                  <span className="font-semibold text-amber-800">
                    {pendingRequests.length} بانتظار المراجعة والتنفيذ
                  </span>
                ) : null}
                {returnedRequests.length > 0 ? (
                  <span className="font-semibold text-orange-800">
                    {returnedRequests.length} مُعاد للوكالة للتعديل
                  </span>
                ) : null}
              </div>
            </div>

            {loading ? (
              <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                جاري تحميل طلبات إلغاء التصاريح...
              </div>
            ) : requests.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
                <UserX className="w-8 h-8 text-slate-300 mx-auto" aria-hidden="true" />
                <p className="text-sm font-medium text-slate-900">
                  لا توجد طلبات إلغاء تصاريح مسجلة حالياً
                </p>
                <p className="text-xs text-slate-500">
                  يمكن للوكالة أو الموظف المختص رفع طلب إلغاء بطاقة/تصريح عند الحاجة ليتم تنفيذه
                  أو مراجعته وإعادته بملاحظات واضحة.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {orderedRequests.map((req) => {
                  const isPending = req.status === 'pending_execution';
                  const isReturned = req.status === 'returned';
                  const isExecuted = req.status === 'executed';
                  const canExecute =
                    isPending && canUserExecutePermitCancellation(currentUser, req.mosque);
                  const canResubmit =
                    isReturned && canUserResubmitPermitCancellation(currentUser, req);
                  const addToBlacklist = blacklistChoiceById[req.id] !== false;
                  const noteErr = returnNoteErrorById[req.id] ?? '';
                  const busyAction = executingId === req.id || returningId === req.id;

                  return (
                    <article
                      key={req.id}
                      data-testid={`permit-request-card-${req.id}`}
                      className={`rounded-xl border p-5 space-y-3 ${
                        isPending
                          ? 'border-amber-300 bg-amber-50/40'
                          : isReturned
                            ? 'border-orange-300 bg-orange-50/50'
                            : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-mono font-bold text-slate-700">#{req.id}</span>
                            <span
                              className={`font-semibold ${
                                isPending
                                  ? 'text-amber-800'
                                  : isReturned
                                    ? 'text-orange-800'
                                    : 'text-[#006C35]'
                              }`}
                            >
                              {isPending
                                ? 'بانتظار المراجعة والتنفيذ'
                                : isReturned
                                  ? 'مُعاد للوكالة للمراجعة والتعديل'
                                  : req.blacklistApplied
                                    ? 'تم تنفيذ الإلغاء والإدراج في سجل الحظر'
                                    : 'تم تنفيذ الإلغاء فقط (دون إدراج في قائمة الحظر)'}
                            </span>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="font-medium text-slate-800">{req.mosque}</span>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="text-slate-700">{req.agencyName}</span>
                          </div>
                          <h3 className="text-sm font-bold text-slate-900">
                            {req.opportunityOrEntityName}
                          </h3>
                          <p className="text-xs text-red-900 bg-red-50 border border-red-200 rounded-md px-3 py-1.5">
                            <strong className="font-semibold">سبب الإلغاء:</strong> {req.reason}
                          </p>
                        </div>

                        <div className="text-[11px] text-slate-600 lg:text-left space-y-0.5 shrink-0 tabular-nums">
                          <div>
                            مقدم الطلب:{' '}
                            <span dir="ltr" className="font-mono font-semibold text-slate-900">
                              {req.requestedByUsername}
                            </span>
                          </div>
                          <div>تاريخ الرفع: {formatTimestamp(req.requestedAt)}</div>
                          {isReturned && req.returnedByUsername ? (
                            <div className="text-orange-800 font-medium">
                              أُعيد بواسطة{' '}
                              <span dir="ltr" className="font-mono">
                                {req.returnedByUsername}
                              </span>{' '}
                              · {formatTimestamp(req.returnedAt)}
                            </div>
                          ) : null}
                          {isExecuted ? (
                            <div className="text-[#006C35] font-medium">
                              نُفذ بواسطة{' '}
                              <span dir="ltr" className="font-mono">
                                {req.executedByUsername}
                              </span>{' '}
                              · {formatTimestamp(req.executedAt)}
                            </div>
                          ) : null}
                        </div>
                      </div>

                      {/* Volunteers included */}
                      <div className="pt-2 border-t border-slate-200/80">
                        <div className="text-[11px] font-semibold text-slate-700 mb-2">
                          المتطوعون المشمولون في الطلب ({req.volunteers.length}):
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {req.volunteers.map((vol) => (
                            <div
                              key={vol.idNumber}
                              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                            >
                              <span className="font-semibold text-slate-900">
                                {vol.volunteerName}
                              </span>
                              <span
                                dir="ltr"
                                className="font-mono text-[11px] text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded"
                              >
                                {vol.idNumber}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>

                      {isReturned ? (
                        <div className="pt-3 border-t border-orange-200 space-y-2.5">
                          <div className="rounded-lg border border-orange-300 bg-white px-3.5 py-2.5 text-xs text-orange-950">
                            <div className="font-bold flex items-center gap-1.5 text-orange-900">
                              <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>ملاحظات الموظف المختص عند إعادة الطلب للوكالة:</span>
                            </div>
                            <p className="mt-1 leading-relaxed">{req.returnNotes}</p>
                          </div>
                          {canResubmit ? (
                            <div className="flex justify-end">
                              <button
                                type="button"
                                onClick={() => startEditingReturnedRequest(req)}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-[#006C35] px-4 py-2 text-xs font-semibold text-white hover:bg-[#00552A] cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>تعديل وإعادة إرسال الطلب</span>
                              </button>
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      {canExecute ? (
                        <div className="pt-3 border-t border-amber-200 space-y-3">
                          <fieldset className="space-y-2">
                            <legend className="text-[11px] font-bold text-slate-800">
                              اختر إجراء التنفيذ الفوري للطلب:
                            </legend>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              <label
                                className={`flex items-start gap-2.5 rounded-lg border p-2.5 text-xs cursor-pointer transition-colors ${
                                  addToBlacklist
                                    ? 'border-red-400 bg-red-50/70 text-red-950'
                                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                <input
                                  type="radio"
                                  name={`permit-exec-mode-${req.id}`}
                                  checked={addToBlacklist}
                                  onChange={() =>
                                    setBlacklistChoiceById((prev) => ({
                                      ...prev,
                                      [req.id]: true,
                                    }))
                                  }
                                  className="mt-0.5 accent-red-700 cursor-pointer"
                                />
                                <div>
                                  <div className="font-semibold">
                                    تنفيذ الإلغاء + إدراج بقائمة الحظر
                                  </div>
                                  <div className="mt-0.5 text-[11px] opacity-85">
                                    إلغاء التصريح فوراً وحظر المتطوعين تلقائياً من الفرص والساعات.
                                  </div>
                                </div>
                              </label>

                              <label
                                className={`flex items-start gap-2.5 rounded-lg border p-2.5 text-xs cursor-pointer transition-colors ${
                                  !addToBlacklist
                                    ? 'border-emerald-500 bg-emerald-50/70 text-[#003B1D]'
                                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                <input
                                  type="radio"
                                  name={`permit-exec-mode-${req.id}`}
                                  checked={!addToBlacklist}
                                  onChange={() =>
                                    setBlacklistChoiceById((prev) => ({
                                      ...prev,
                                      [req.id]: false,
                                    }))
                                  }
                                  className="mt-0.5 accent-[#006C35] cursor-pointer"
                                />
                                <div>
                                  <div className="font-semibold">
                                    تنفيذ الإلغاء فقط (بدون إدراج في الحظر)
                                  </div>
                                  <div className="mt-0.5 text-[11px] opacity-85">
                                    يُنفذ إلغاء التصريح لهذا الطلب فقط دون إدراجهم بقائمة الحظر.
                                  </div>
                                </div>
                              </label>
                            </div>
                          </fieldset>

                          <div>
                            <label
                              htmlFor={`permit-review-note-${req.id}`}
                              className="block text-[11px] font-medium text-slate-700 mb-1"
                            >
                              ملاحظات الموظف (اختياري عند التنفيذ · إلزامي لذكر السبب عند إعادة
                              الطلب للوكالة)
                            </label>
                            <textarea
                              id={`permit-review-note-${req.id}`}
                              rows={2}
                              value={executionNotesById[req.id] ?? ''}
                              onChange={(e) => {
                                const nextVal = e.target.value;
                                setExecutionNotesById((prev) => ({
                                  ...prev,
                                  [req.id]: nextVal,
                                }));
                                if (noteErr && nextVal.trim().length >= 5) {
                                  setReturnNoteErrorById((prev) => ({ ...prev, [req.id]: '' }));
                                }
                              }}
                              placeholder="اكتب ملاحظات التنفيذ أو سبب إعادة الطلب لموظف الوكالة (مثال: يرجى توضيح سبب الإلغاء أو استكمال بيانات المتطوع)..."
                              className={`block w-full rounded-lg border bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none ${
                                noteErr
                                  ? 'border-red-400 focus:border-red-600'
                                  : 'border-slate-300 focus:border-[#006C35]'
                              }`}
                            />
                            {noteErr ? (
                              <p role="alert" className="mt-1 text-[11px] font-medium text-red-700">
                                {noteErr}
                              </p>
                            ) : null}
                          </div>

                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => void handleReturnRequest(req)}
                              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-400 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                            >
                              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>
                                {returningId === req.id
                                  ? 'جاري الإعادة...'
                                  : 'إعادة الطلب للوكالة'}
                              </span>
                            </button>

                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => void handleExecuteRequest(req)}
                              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-60 cursor-pointer whitespace-nowrap ${
                                addToBlacklist
                                  ? 'bg-red-700 hover:bg-red-800'
                                  : 'bg-[#006C35] hover:bg-[#00552A]'
                              }`}
                            >
                              <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>
                                {executingId === req.id
                                  ? 'جاري التنفيذ...'
                                  : addToBlacklist
                                    ? 'تنفيذ الإلغاء والإدراج بالحظر'
                                    : 'تنفيذ الإلغاء فقط (بدون حظر)'}
                              </span>
                            </button>
                          </div>
                        </div>
                      ) : req.executionNote ? (
                        <p className="text-[11px] text-slate-600">
                          <strong>ملاحظة التنفيذ:</strong> {req.executionNote}
                        </p>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      ) : (
        /* Cancelled Permits & Blacklist Registry */
        <div className="space-y-4">
          <div
            className={`rounded-xl border px-5 py-3.5 text-xs flex items-start gap-2.5 ${
              canManageBlacklist
                ? 'border-emerald-200 bg-emerald-50/70 text-[#003B1D]'
                : 'border-slate-200 bg-slate-50 text-slate-700'
            }`}
          >
            {canManageBlacklist ? (
              <ShieldCheck className="w-4 h-4 text-[#006C35] shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <div>
              {canManageBlacklist ? (
                <>
                  <strong>صلاحية الأدمن العام الحصرية:</strong> يمكنك فك الحظر عن المتطوع أو تأكيد
                  إبقاء الحظر أو تعديل بيانات القيد والسبب. أي متطوع بحالة «محظور حالياً» يُمنع
                  تلقائياً من القبول في الفرز أو رصد الساعات في نموذج (ن-2).
                </>
              ) : (
                <>
                  <strong>سجل الحوكمة والمنع التلقائي:</strong> يُدرج هنا تلقائياً كل متطوع نُفذ
                  طلب إلغاء تصريحه ويُمنع قبول ترشيحه أو رصد ساعاته. فك الحظر أو تعديل بياناته حصري
                  لحساب <strong>الأدمن العام</strong> فقط.
                </>
              )}
            </div>
          </div>

          <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <label htmlFor="blacklist-search" className="sr-only">
                البحث في سجل الملغى تصاريحهم وقائمة الحظر
              </label>
              <Search
                className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="blacklist-search"
                type="search"
                value={blacklistSearch}
                onChange={(e) => setBlacklistSearch(e.target.value)}
                placeholder="ابحث بالاسم أو رقم الهوية أو السبب أو الجهة..."
                className="block w-full rounded-lg border border-slate-300 bg-white pr-10 pl-3.5 py-2 text-xs text-slate-900 focus:border-[#006C35] focus:outline-none"
              />
            </div>

            <div
              role="group"
              aria-label="تصفية قائمة الحظر"
              className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start sm:self-auto"
            >
              {(
                [
                  { value: 'all', label: 'الكل' },
                  { value: 'blocked', label: 'محظور حالياً' },
                  { value: 'unblocked', label: 'تم فك الحظر' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setBlacklistStatusFilter(opt.value)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                    blacklistStatusFilter === opt.value
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {loading ? (
              <div className="p-8 text-center text-sm text-slate-500">
                جاري تحميل سجل الملغى تصاريحهم وقائمة الحظر...
              </div>
            ) : blacklistEntries.length === 0 ? (
              <div className="p-12 text-center space-y-2">
                <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" aria-hidden="true" />
                <p className="text-sm font-medium text-slate-900">
                  لا توجد قيود مطابقة في سجل الملغى تصاريحهم وقائمة الحظر
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-4 py-3 font-medium whitespace-nowrap">المتطوع ورقم الهوية</th>
                      <th className="px-4 py-3 font-medium whitespace-nowrap">الوكالة والجمعية / الفرصة</th>
                      <th className="px-4 py-3 font-medium whitespace-nowrap">تاريخ الإلغاء</th>
                      <th className="px-4 py-3 font-medium">سبب الإلغاء والحظر</th>
                      <th className="px-4 py-3 font-medium whitespace-nowrap">حالة الحظر</th>
                      {canManageBlacklist ? (
                        <th className="px-4 py-3 font-medium text-left whitespace-nowrap">
                          إجراءات الأدمن العام
                        </th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {blacklistEntries.map((entry) => {
                      const isBlocked = entry.status === 'blocked';
                      const busy = adminBusyId === entry.id;
                      return (
                        <tr key={entry.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="font-semibold text-slate-900">{entry.volunteerName}</div>
                            <div dir="ltr" className="mt-0.5 font-mono text-[11px] text-slate-600 text-right">
                              {entry.idNumber}
                            </div>
                          </td>
                          <td className="px-4 py-3 max-w-xs">
                            <div className="font-medium text-slate-900">{entry.agencyName}</div>
                            <div className="text-[11px] text-slate-600 truncate">
                              {entry.opportunityOrEntityName} ({entry.mosque})
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap tabular-nums">
                            {entry.cancelledDate}
                          </td>
                          <td className="px-4 py-3 max-w-sm text-slate-800">
                            <p className="leading-relaxed">{entry.reason}</p>
                            {entry.adminNotes ? (
                              <p className="mt-1 text-[11px] text-slate-500">
                                ملاحظة الأدمن: {entry.adminNotes}
                              </p>
                            ) : null}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 font-semibold ${
                                isBlocked ? 'text-red-700' : 'text-[#006C35]'
                              }`}
                            >
                              {isBlocked ? (
                                <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                              ) : (
                                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                              <span>{isBlocked ? 'محظور حالياً' : 'تم فك الحظر'}</span>
                            </span>
                            {entry.adminDecisionBy ? (
                              <div className="mt-0.5 text-[10.5px] text-slate-500">
                                قرار <span dir="ltr" className="font-mono">{entry.adminDecisionBy}</span>
                              </div>
                            ) : null}
                          </td>
                          {canManageBlacklist ? (
                            <td className="px-4 py-3 text-left whitespace-nowrap">
                              <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                {isBlocked ? (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleAdminBlacklistAction(entry, 'unblock')}
                                    className="rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-[#006C35] hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
                                  >
                                    فك الحظر / تحرير القيد
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleAdminBlacklistAction(entry, 'keep')}
                                  className="rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-medium text-red-800 hover:bg-red-100 disabled:opacity-50 cursor-pointer"
                                >
                                  {isBlocked ? 'إبقاء الحظر' : 'إعادة تفعيل الحظر'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditBlacklistModal(entry)}
                                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                                >
                                  تعديل
                                </button>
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
        </div>
      )}

      {/* Admin-only Edit Blacklist Entry Modal */}
      {canManageBlacklist && editingEntry ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-blacklist-title"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 id="edit-blacklist-title" className="text-base font-bold text-slate-900">
                  تعديل بيانات قيد الحظر
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {editingEntry.volunteerName} · <span dir="ltr" className="font-mono">{editingEntry.idNumber}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                aria-label="إغلاق نافذة التعديل"
                className="p-1 rounded text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveBlacklistEdit} className="space-y-3" noValidate>
              <div>
                <label htmlFor="bl-edit-agency" className="block text-xs font-medium text-slate-700">
                  الوكالة / الجهة الطالبة
                </label>
                <input
                  id="bl-edit-agency"
                  type="text"
                  value={editDraft.agencyName}
                  onChange={(e) => setEditDraft((prev) => ({ ...prev, agencyName: e.target.value }))}
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="bl-edit-entity" className="block text-xs font-medium text-slate-700">
                  الفرصة / الجمعية
                </label>
                <input
                  id="bl-edit-entity"
                  type="text"
                  value={editDraft.opportunityOrEntityName}
                  onChange={(e) =>
                    setEditDraft((prev) => ({ ...prev, opportunityOrEntityName: e.target.value }))
                  }
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="bl-edit-reason" className="block text-xs font-medium text-slate-700">
                  سبب الإلغاء والحظر *
                </label>
                <textarea
                  id="bl-edit-reason"
                  rows={2}
                  value={editDraft.reason}
                  onChange={(e) => setEditDraft((prev) => ({ ...prev, reason: e.target.value }))}
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="bl-edit-notes" className="block text-xs font-medium text-slate-700">
                  ملاحظات الأدمن العام
                </label>
                <textarea
                  id="bl-edit-notes"
                  rows={2}
                  value={editDraft.adminNotes}
                  onChange={(e) => setEditDraft((prev) => ({ ...prev, adminNotes: e.target.value }))}
                  placeholder="ملاحظات إدارية حول القرار..."
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#006C35] focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingEntry(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="rounded-lg bg-[#006C35] px-4 py-2 text-xs font-semibold text-white hover:bg-[#00552A] disabled:opacity-60 cursor-pointer"
                >
                  {savingEdit ? 'جاري الحفظ...' : 'حفظ التعديلات'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
