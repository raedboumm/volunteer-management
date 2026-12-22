import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { KeyRound, Shield, Trash2, UserPlus, X } from 'lucide-react';
import {
  createAdminUser,
  deleteAdminUser,
  fetchAdminUsers,
  updateAdminUser,
} from '../lib/api';
import { formatTimestamp } from '../lib/registry';
import {
  DELEGATED_PERMISSIONS,
  DELEGATED_PERMISSION_LABELS,
  MOSQUE_SCOPE_LABELS,
  ROLE_LABELS,
  canUserManageTeamUsers,
} from '../lib/screening';
import { OTHER_OPTION, PRH_AGENCIES } from '../lib/volunteer';
import {
  PASSWORD_MIN_LENGTH,
  PASSWORD_POLICY_HINT,
  validatePasswordPolicy,
} from '../lib/password';
import type {
  AdminUserView,
  AuthUser,
  DelegatedPermission,
  MosqueScope,
  UserRole,
} from '../lib/types';

interface AdminUsersViewProps {
  currentUser: AuthUser;
  readOnly?: boolean;
}

export function AdminUsersView({ currentUser, readOnly = false }: AdminUsersViewProps) {
  const isAdmin = currentUser.role === 'admin';
  const isSupervisor = currentUser.role === 'supervisor';
  const defaultScope: MosqueScope =
    currentUser.mosqueScope === 'المسجد النبوي' ? 'المسجد النبوي' : 'المسجد الحرام';

  const [users, setUsers] = useState<AdminUserView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newAgencyChoice, setNewAgencyChoice] = useState<string>(PRH_AGENCIES[0]);
  const [newAgencyCustom, setNewAgencyCustom] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('operator');
  const [newScope, setNewScope] = useState<MosqueScope>(defaultScope);
  const [newDelegatedPermissions, setNewDelegatedPermissions] = useState<DelegatedPermission[]>([
    'review_opportunities',
    'manage_screening',
  ]);
  const [creating, setCreating] = useState(false);

  const [resetTarget, setResetTarget] = useState<AdminUserView | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState('');
  const [savingReset, setSavingReset] = useState(false);
  const [savingDelegationId, setSavingDelegationId] = useState<number | null>(null);

  async function loadUsers() {
    setLoading(true);
    setError('');
    try {
      const res = await fetchAdminUsers();
      setUsers(res.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل حسابات المستخدمين.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadUsers();
  }, []);

  function handleNewRoleChange(nextRole: UserRole) {
    if (isSupervisor) {
      setNewRole('operator');
      setNewScope(defaultScope);
      return;
    }
    setNewRole(nextRole);
    if (nextRole === 'admin') {
      setNewScope('all');
    } else if (newScope === 'all') {
      setNewScope('المسجد الحرام');
    }
  }

  function toggleNewDelegatedPerm(perm: DelegatedPermission) {
    setNewDelegatedPermissions((prev) =>
      prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]
    );
  }

  async function handleCreateUser(event: FormEvent) {
    event.preventDefault();
    setError('');
    setNotice('');

    const effectiveRole: UserRole = isSupervisor ? 'operator' : newRole;
    const effectiveScope: MosqueScope =
      effectiveRole === 'admin' ? 'all' : isSupervisor ? defaultScope : newScope;
    const effectiveAgencyName =
      effectiveRole === 'agency'
        ? newAgencyChoice === OTHER_OPTION
          ? newAgencyCustom.trim()
          : newAgencyChoice
        : effectiveRole === 'operator' || effectiveRole === 'supervisor' || effectiveRole === 'admin'
          ? 'الإدارة العامة للعمل التطوعي'
          : undefined;

    if (effectiveRole === 'agency' && !effectiveAgencyName) {
      setError('يجب تحديد اسم الوكالة المستقلة عند إنشاء حساب وكالة.');
      return;
    }

    const passwordCheck = validatePasswordPolicy(newPassword, newUsername);
    if (!passwordCheck.valid) {
      setError(passwordCheck.error);
      return;
    }

    setCreating(true);
    try {
      const res = await createAdminUser({
        username: newUsername,
        fullName: newFullName,
        agencyName: effectiveAgencyName || undefined,
        password: newPassword,
        role: effectiveRole,
        mosqueScope: effectiveScope,
        delegatedPermissions: effectiveRole === 'operator' ? newDelegatedPermissions : [],
      });
      setUsers((prev) => [...prev, res.user]);
      setNotice(
        `تم إنشاء حساب "${res.user.username}" بصلاحية (${ROLE_LABELS[res.user.role]}) — نطاق: ${MOSQUE_SCOPE_LABELS[res.user.mosqueScope]}.`
      );
      setNewUsername('');
      setNewFullName('');
      setNewAgencyChoice(PRH_AGENCIES[0]);
      setNewAgencyCustom('');
      setNewPassword('');
      setNewRole('operator');
      setNewScope(defaultScope);
      setNewDelegatedPermissions(['review_opportunities', 'manage_screening']);
      setShowCreateForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إنشاء المستخدم.');
    } finally {
      setCreating(false);
    }
  }

  async function handleRoleChange(user: AdminUserView, nextRole: UserRole) {
    setError('');
    setNotice('');
    const nextScope: MosqueScope =
      nextRole === 'admin'
        ? 'all'
        : user.mosqueScope === 'all'
          ? 'المسجد الحرام'
          : user.mosqueScope;
    try {
      const res = await updateAdminUser(user.id, { role: nextRole, mosqueScope: nextScope });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? res.user : u)));
      setNotice(
        `تم تحديث صلاحية "${user.username}" إلى ${ROLE_LABELS[nextRole]} (${MOSQUE_SCOPE_LABELS[res.user.mosqueScope]}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث صلاحية المستخدم.');
    }
  }

  async function handleScopeChange(user: AdminUserView, nextScope: MosqueScope) {
    setError('');
    setNotice('');
    try {
      const res = await updateAdminUser(user.id, { role: user.role, mosqueScope: nextScope });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? res.user : u)));
      setNotice(
        `تم تحديث نطاق الحرم للمستخدم "${user.username}" إلى (${MOSQUE_SCOPE_LABELS[res.user.mosqueScope]}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث النطاق الجغرافي.');
    }
  }

  async function handleToggleStatus(user: AdminUserView) {
    setError('');
    setNotice('');
    const nextStatus = user.status === 'active' ? 'disabled' : 'active';
    try {
      const res = await updateAdminUser(user.id, { status: nextStatus });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? res.user : u)));
      setNotice(
        `حساب "${user.username}" أصبح الآن ${nextStatus === 'active' ? 'نشطاً' : 'معطلاً'}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تغيير حالة المستخدم.');
    }
  }

  async function handleDeleteUser(user: AdminUserView) {
    setError('');
    setNotice('');
    try {
      await deleteAdminUser(user.id);
      setUsers((prev) => prev.filter((u) => u.id !== user.id));
      setNotice(`تم حذف المستخدم "${user.username}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حذف المستخدم.');
    }
  }

  async function handleToggleDelegatedPermission(
    user: AdminUserView,
    perm: DelegatedPermission
  ) {
    setError('');
    setNotice('');
    setSavingDelegationId(user.id);
    const currentPerms = user.delegatedPermissions ?? [];
    const hasPerm = currentPerms.includes(perm);
    const nextPerms = hasPerm
      ? currentPerms.filter((p) => p !== perm)
      : [...currentPerms, perm];
    try {
      const res = await updateAdminUser(user.id, { delegatedPermissions: nextPerms });
      const savedPerms = res.user.delegatedPermissions ?? [];
      setUsers((prev) => prev.map((u) => (u.id === user.id ? res.user : u)));
      setNotice(
        `تم تحديث تفويضات "${user.username}" (${
          savedPerms.length > 0
            ? savedPerms.map((p) => DELEGATED_PERMISSION_LABELS[p]).join('، ')
            : 'بدون تفويضات نشطة'
        }).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث التفويضات.');
    } finally {
      setSavingDelegationId(null);
    }
  }

  async function handleResetPasswordSubmit(event: FormEvent) {
    event.preventDefault();
    if (!resetTarget) return;
    setError('');
    setNotice('');

    const passwordCheck = validatePasswordPolicy(resetPasswordValue, resetTarget.username);
    if (!passwordCheck.valid) {
      setError(passwordCheck.error);
      return;
    }

    setSavingReset(true);
    try {
      await updateAdminUser(resetTarget.id, { newPassword: resetPasswordValue });
      setNotice(`تم تحديث كلمة المرور للمستخدم "${resetTarget.username}".`);
      setResetTarget(null);
      setResetPasswordValue('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إعادة تعيين كلمة المرور.');
    } finally {
      setSavingReset(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-slate-900">
            {readOnly
              ? `فريق العمل في نطاق ${currentUser.mosqueScope}`
              : isSupervisor
                ? `فريق النطاق وتفويض المهام (${currentUser.mosqueScope})`
                : 'إدارة المستخدمين والصلاحيات والوكالات'}
          </h2>
          <p className="mt-1 text-xs text-slate-600">
            {readOnly
              ? `عرض حسابات المشرفين والموظفين المفوضين والوكالات في ${currentUser.mosqueScope} فقط.`
              : isSupervisor
                ? `إنشاء موظفي الفريق التابعين لك في ${currentUser.mosqueScope} وتوزيع المهام المفوضة (مراجعة ن-1، الفرز وتوكلنا، رصد الساعات والتقارير) دون المساس بحسابات الوكالات المستقلة.`
                : 'إدارة حسابات الأدمن العام، ومشرفي وضباط اتصال الحرمين، والموظفين المفوضين، وحسابات الوكالات المستقلة.'}
          </p>
        </div>

        {!readOnly ? (
          <button
            type="button"
            onClick={() => {
              setShowCreateForm((prev) => !prev);
              setError('');
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-[#006C35] px-4 py-2 text-xs font-medium text-white hover:bg-[#00552A] transition-colors cursor-pointer whitespace-nowrap self-start sm:self-auto"
          >
            <UserPlus className="w-4 h-4" aria-hidden="true" />
            <span>
              {showCreateForm
                ? 'إغلاق نموذج الإضافة'
                : isSupervisor
                  ? 'إضافة موظف للفريق'
                  : 'إنشاء مستخدم جديد'}
            </span>
          </button>
        ) : null}
      </div>

      {notice ? (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 flex items-center justify-between"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice('')}
            aria-label="إغلاق الإشعار"
            className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {error}
        </div>
      ) : null}

      {!readOnly && showCreateForm ? (
        <section
          aria-labelledby="create-user-heading"
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <h3 id="create-user-heading" className="text-base font-semibold text-slate-900">
            {isSupervisor
              ? `إضافة موظف مفوض جديد تحت إشراف (${currentUser.mosqueScope})`
              : 'بيانات الحساب الجديد'}
          </h3>
          <form onSubmit={handleCreateUser} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 items-end">
              <div>
                <label htmlFor="new-username" className="block text-xs font-medium text-slate-700">
                  اسم المستخدم
                </label>
                <input
                  id="new-username"
                  type="text"
                  dir="ltr"
                  required
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="fahad.qahtani"
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-left font-mono text-sm text-slate-900 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
                />
              </div>

              <div>
                <label htmlFor="new-fullname" className="block text-xs font-medium text-slate-700">
                  الاسم الكامل
                </label>
                <input
                  id="new-fullname"
                  type="text"
                  required
                  value={newFullName}
                  onChange={(e) => setNewFullName(e.target.value)}
                  placeholder="مثال: فهد القحطاني"
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
                />
              </div>

              <div>
                <label htmlFor="new-password" className="block text-xs font-medium text-slate-700">
                  كلمة المرور ({PASSWORD_MIN_LENGTH}+)
                </label>
                <input
                  id="new-password"
                  type="password"
                  dir="ltr"
                  required
                  minLength={PASSWORD_MIN_LENGTH}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-left font-mono text-sm text-slate-900 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
                />
              </div>

              <div>
                <label htmlFor="new-role" className="block text-xs font-medium text-slate-700">
                  الدور والصلاحية
                </label>
                {isSupervisor ? (
                  <div className="mt-1 rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-xs text-slate-700 font-medium">
                    موظف مفوض (فريق خدمة الوكالات)
                  </div>
                ) : (
                  <select
                    id="new-role"
                    value={newRole}
                    onChange={(e) => handleNewRoleChange(e.target.value as UserRole)}
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#006C35] focus:outline-none"
                  >
                    <option value="operator">موظف مفوض (فريق خدمة الوكالات)</option>
                    <option value="agency">حساب وكالة مستقل</option>
                    <option value="supervisor">مشرف الحرم وضابط الاتصال العام</option>
                    <option value="admin">الأدمن العام (شامل)</option>
                  </select>
                )}
              </div>

              <div>
                <label htmlFor="new-scope" className="block text-xs font-medium text-slate-700">
                  النطاق الجغرافي
                </label>
                {isSupervisor ? (
                  <div className="mt-1 rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-xs text-slate-700 font-medium">
                    {defaultScope}
                  </div>
                ) : (
                  <select
                    id="new-scope"
                    disabled={newRole === 'admin'}
                    value={newRole === 'admin' ? 'all' : newScope}
                    onChange={(e) => setNewScope(e.target.value as MosqueScope)}
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 disabled:bg-slate-100 disabled:text-slate-600 focus:border-[#006C35] focus:outline-none"
                  >
                    {newRole === 'admin' ? (
                      <option value="all">الحرمين الشريفين</option>
                    ) : (
                      <>
                        <option value="المسجد الحرام">المسجد الحرام</option>
                        <option value="المسجد النبوي">المسجد النبوي</option>
                      </>
                    )}
                  </select>
                )}
              </div>
            </div>

            {isAdmin && newRole === 'agency' ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 rounded-lg border border-emerald-200 bg-emerald-50/40 p-4">
                <div>
                  <label htmlFor="new-agency" className="block text-xs font-medium text-slate-700">
                    الوكالة المرتبطة بهذا الحساب (إلزامي) *
                  </label>
                  <select
                    id="new-agency"
                    value={newAgencyChoice}
                    onChange={(e) => setNewAgencyChoice(e.target.value)}
                    className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#006C35] focus:outline-none"
                  >
                    {PRH_AGENCIES.map((agency) => (
                      <option key={agency} value={agency}>
                        {agency}
                      </option>
                    ))}
                    <option value={OTHER_OPTION}>أخرى (إدخال اسم وكالة مخصصة)</option>
                  </select>
                </div>
                {newAgencyChoice === OTHER_OPTION ? (
                  <div>
                    <label htmlFor="new-agency-custom" className="block text-xs font-medium text-slate-700">
                      اسم الوكالة المخصصة *
                    </label>
                    <input
                      id="new-agency-custom"
                      type="text"
                      value={newAgencyCustom}
                      onChange={(e) => setNewAgencyCustom(e.target.value)}
                      placeholder="اكتب اسم الوكالة المستقلة..."
                      className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#006C35] focus:outline-none"
                    />
                  </div>
                ) : (
                  <div className="flex items-end text-xs text-slate-600 pb-1">
                    سيُقيد هذا الحساب تلقائياً بإتاحة ومتابعة فرص هذه الوكالة فقط.
                  </div>
                )}
              </div>
            ) : null}

            {(isSupervisor || newRole === 'operator') ? (
              <div className="rounded-lg border border-slate-200 bg-[#F8FAF9] p-4 space-y-2">
                <p className="text-xs font-semibold text-slate-900">
                  المهام المفوضة للموظف تحت إشرافك:
                </p>
                <div className="flex flex-wrap gap-4">
                  {DELEGATED_PERMISSIONS.map((perm) => (
                    <label
                      key={perm}
                      className="inline-flex items-center gap-2 text-xs text-slate-800 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={newDelegatedPermissions.includes(perm)}
                        onChange={() => toggleNewDelegatedPerm(perm)}
                        className="rounded border-slate-300 text-[#006C35] focus:ring-[#006C35]"
                      />
                      <span>{DELEGATED_PERMISSION_LABELS[perm]}</span>
                    </label>
                  ))}
                </div>
              </div>
            ) : null}

            <p className="text-xs text-slate-600 leading-relaxed">{PASSWORD_POLICY_HINT}</p>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={creating}
                className="rounded-lg bg-[#003B1D] px-5 py-2 text-xs font-medium text-white hover:bg-[#00552A] disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
              >
                {creating ? 'جاري الحفظ...' : 'حفظ وإنشاء الحساب'}
              </button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="relative bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">جاري تحميل المستخدمين...</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-2.5 py-2.5 font-medium text-right whitespace-nowrap">المستخدم</th>
                  <th className="px-2.5 py-2.5 font-medium text-right">الاسم والوكالة</th>
                  <th className="px-2.5 py-2.5 font-medium text-right">الدور</th>
                  <th className="px-2.5 py-2.5 font-medium text-right whitespace-nowrap">النطاق</th>
                  <th className="px-2.5 py-2.5 font-medium text-right">التفويضات الممنوحة</th>
                  <th className="px-2.5 py-2.5 font-medium text-right whitespace-nowrap">الحالة</th>
                  <th className="px-2.5 py-2.5 font-medium text-right whitespace-nowrap">النشاط وآخر دخول</th>
                  {!readOnly ? <th className="px-2.5 py-2.5 font-medium text-left whitespace-nowrap">إجراءات</th> : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {users.map((user) => {
                  const isSelf = user.id === currentUser.id;
                  const canManageRow = !readOnly && canUserManageTeamUsers(currentUser, user);
                  const canDelete =
                    canManageRow &&
                    !isSelf &&
                    user.createdRecordsCount === 0 &&
                    user.updatedRecordsCount === 0;
                  return (
                    <tr key={user.id} className="hover:bg-slate-50/70 align-top">
                      <td className="px-2.5 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        <span dir="ltr" className="inline-block">
                          {user.username}
                        </span>
                        {isSelf ? (
                          <span className="mr-1 font-sans font-normal text-slate-500">
                            (أنت)
                          </span>
                        ) : null}
                      </td>
                      <td className="px-2.5 py-2.5 text-slate-800 max-w-[165px]">
                        <p className="font-medium text-slate-900 leading-snug">{user.fullName}</p>
                        {user.agencyName ? (
                          <p className="mt-0.5 text-[11px] text-slate-500 truncate">
                            {user.agencyName}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-2.5 py-2.5 max-w-[155px]">
                        {!isAdmin || readOnly ? (
                          <span className="font-medium text-slate-800 leading-snug">{ROLE_LABELS[user.role]}</span>
                        ) : (
                          <select
                            id={`role-${user.id}`}
                            aria-label={`صلاحية ${user.username}`}
                            disabled={isSelf}
                            value={user.role}
                            onChange={(e) => void handleRoleChange(user, e.target.value as UserRole)}
                            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                          >
                            <option value="operator">موظف مفوض (خدمة الوكالات)</option>
                            <option value="agency">حساب وكالة مستقل</option>
                            <option value="supervisor">مشرف وضابط اتصال الحرم</option>
                            <option value="admin">الأدمن العام</option>
                          </select>
                        )}
                      </td>
                      <td className="px-2.5 py-2.5 whitespace-nowrap">
                        {!isAdmin || readOnly || user.role === 'admin' ? (
                          <span className="text-slate-700 font-medium">
                            {user.mosqueScope === 'all' ? 'الحرمين الشريفين' : user.mosqueScope}
                          </span>
                        ) : (
                          <select
                            id={`scope-${user.id}`}
                            aria-label={`نطاق ${user.username}`}
                            disabled={isSelf}
                            value={user.mosqueScope}
                            onChange={(e) =>
                              void handleScopeChange(user, e.target.value as MosqueScope)
                            }
                            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                          >
                            <option value="المسجد الحرام">المسجد الحرام</option>
                            <option value="المسجد النبوي">المسجد النبوي</option>
                          </select>
                        )}
                      </td>
                      <td className="px-2.5 py-2.5 min-w-[180px]">
                        {user.role === 'operator' ? (
                          canManageRow ? (
                            <div className="space-y-1">
                              {DELEGATED_PERMISSIONS.map((perm) => {
                                const checked = (user.delegatedPermissions ?? []).includes(perm);
                                return (
                                  <label
                                    key={perm}
                                    className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer whitespace-nowrap"
                                  >
                                    <input
                                      type="checkbox"
                                      disabled={savingDelegationId === user.id}
                                      checked={checked}
                                      onChange={() =>
                                        void handleToggleDelegatedPermission(user, perm)
                                      }
                                      className="rounded border-slate-300 text-[#006C35] focus:ring-[#006C35]"
                                    />
                                    <span>{DELEGATED_PERMISSION_LABELS[perm]}</span>
                                  </label>
                                );
                              })}
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-600">
                              {(user.delegatedPermissions ?? []).length > 0
                                ? (user.delegatedPermissions ?? [])
                                    .map((p) => DELEGATED_PERMISSION_LABELS[p])
                                    .join('، ')
                                : 'بدون تفويضات'}
                            </span>
                          )
                        ) : user.role === 'agency' ? (
                          <span className="text-[11px] font-medium text-[#003B1D]">
                            نطاق وكالة مستقل (الفرص وفرز المتقدمين قبول/رفض)
                          </span>
                        ) : user.role === 'supervisor' ? (
                          <span className="text-[11px] font-medium text-[#006C35]">
                            كامل مهام الإشراف والاتصال في النطاق
                          </span>
                        ) : (
                          <span className="text-[11px] font-medium text-[#006C35]">
                            صلاحية شاملة للحرمين
                          </span>
                        )}
                      </td>
                      <td className="px-2.5 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            user.status === 'active' ? 'text-[#006C35]' : 'text-red-700'
                          }`}
                        >
                          <Shield className="w-3.5 h-3.5" aria-hidden="true" />
                          {user.status === 'active' ? 'نشط' : 'معطل'}
                        </span>
                      </td>
                      <td className="px-2.5 py-2.5 text-slate-600 tabular-nums whitespace-nowrap">
                        <div className="font-mono text-[11px] text-slate-500">
                          {user.lastLoginAt ? formatTimestamp(user.lastLoginAt) : 'لم يدخل بعد'}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-700 font-medium">
                          الفرص: <span className="font-mono">{user.createdRecordsCount}</span>
                        </div>
                      </td>
                      {!readOnly ? (
                        <td className="px-2.5 py-2.5 text-left whitespace-nowrap">
                          {canManageRow ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setResetTarget(user);
                                  setResetPasswordValue('');
                                }}
                                aria-label={`تغيير كلمة المرور للمستخدم ${user.username}`}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                              >
                                <KeyRound className="w-3 h-3" aria-hidden="true" />
                                <span>كلمة المرور</span>
                              </button>

                              {!isSelf ? (
                                <button
                                  type="button"
                                  onClick={() => void handleToggleStatus(user)}
                                  aria-label={`${
                                    user.status === 'active' ? 'تعطيل' : 'تفعيل'
                                  } ${user.username}`}
                                  className={`rounded-md border px-2 py-1 text-[11px] font-medium cursor-pointer ${
                                    user.status === 'active'
                                      ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                      : 'border-emerald-200 bg-emerald-50 text-[#006C35] hover:bg-emerald-100'
                                  }`}
                                >
                                  {user.status === 'active' ? 'تعطيل' : 'تفعيل'}
                                </button>
                              ) : null}

                              {canDelete ? (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteUser(user)}
                                  aria-label={`حذف ${user.username}`}
                                  className="p-1 rounded-md text-slate-500 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              ) : null}
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">للقراءة فقط</span>
                          )}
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

      {resetTarget ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-password-title"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6">
            <div className="flex items-center justify-between">
              <h2 id="reset-password-title" className="text-base font-semibold text-slate-900">
                إعادة تعيين كلمة المرور للمستخدم{' '}
                <span dir="ltr" className="font-mono inline-block">
                  {resetTarget.username}
                </span>
              </h2>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                aria-label="إغلاق نافذة كلمة المرور"
                className="p-1 rounded text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleResetPasswordSubmit} className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="reset-password-input"
                  className="block text-xs font-medium text-slate-700"
                >
                  كلمة المرور الجديدة ({PASSWORD_MIN_LENGTH} حرفاً على الأقل)
                </label>
                <input
                  id="reset-password-input"
                  type="password"
                  dir="ltr"
                  required
                  minLength={PASSWORD_MIN_LENGTH}
                  value={resetPasswordValue}
                  onChange={(e) => setResetPasswordValue(e.target.value)}
                  className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-left font-mono text-sm text-slate-900 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
                />
                <p className="mt-1.5 text-[11px] text-slate-500 leading-relaxed">
                  {PASSWORD_POLICY_HINT}
                </p>
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={savingReset}
                  className="rounded-lg bg-[#006C35] px-4 py-2 text-xs font-medium text-white hover:bg-[#00552A] disabled:opacity-60 cursor-pointer"
                >
                  {savingReset ? 'جاري التحديث...' : 'تحديث كلمة المرور'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
