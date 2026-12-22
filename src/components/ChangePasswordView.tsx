import { useState } from 'react';
import type { FormEvent } from 'react';
import { Eye, EyeOff, KeyRound, LogOut, ShieldAlert } from 'lucide-react';
import { changePassword } from '../lib/api';
import { PASSWORD_MIN_LENGTH, PASSWORD_POLICY_HINT, validatePasswordPolicy } from '../lib/password';
import type { AuthUser } from '../lib/types';

interface ChangePasswordViewProps {
  currentUser: AuthUser;
  onSuccess: (user: AuthUser) => void;
  onSignOut: () => Promise<void> | void;
}

export function ChangePasswordView({
  currentUser,
  onSuccess,
  onSignOut,
}: ChangePasswordViewProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');

    if (!currentPassword || !newPassword || !confirmPassword) {
      setError('يرجى تعبئة جميع الحقول المطلوبة.');
      return;
    }

    const policyCheck = validatePasswordPolicy(newPassword, currentUser.username);
    if (!policyCheck.valid) {
      setError(policyCheck.error);
      return;
    }

    if (newPassword === currentPassword) {
      setError('يجب أن تختلف كلمة المرور الجديدة عن كلمة المرور الحالية.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('كلمة المرور الجديدة وتأكيدها غير متطابقين.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await changePassword(currentPassword, newPassword);
      onSuccess({ ...res.user, mustChangePassword: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث كلمة المرور.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F8FAF9] flex flex-col justify-center px-4 py-12 sm:px-6 lg:px-8">
      <div className="mx-auto w-full max-w-lg border border-slate-200 bg-white rounded-xl p-8 shadow-xs space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="w-10 h-10 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 inline-flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-xl font-bold text-slate-900">تغيير كلمة المرور الإلزامي</h1>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                للمتابعة واستخدام البوابة للحساب{' '}
                <span dir="ltr" className="font-mono font-semibold text-slate-900">
                  {currentUser.username}
                </span>
                ، يرجى تعيين كلمة مرور شخصية جديدة.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void onSignOut()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>خروج</span>
          </button>
        </div>

        <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-[#003B1D] leading-relaxed">
          {PASSWORD_POLICY_HINT}
        </div>

        {error ? (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            {error}
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div>
            <label
              htmlFor="current-password"
              className="block text-sm font-medium text-slate-700"
            >
              كلمة المرور الحالية
            </label>
            <div className="relative mt-1.5">
              <input
                id="current-password"
                name="currentPassword"
                type={showPasswords ? 'text' : 'password'}
                dir="ltr"
                autoComplete="current-password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="••••••••"
                className="block w-full rounded-lg border border-slate-300 bg-white pl-3.5 pr-11 py-2.5 text-left font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
              />
              <button
                type="button"
                onClick={() => setShowPasswords((prev) => !prev)}
                aria-label={showPasswords ? 'إخفاء كلمات المرور' : 'إظهار كلمات المرور'}
                className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-800 focus-visible:outline-none cursor-pointer"
              >
                {showPasswords ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="new-password" className="block text-sm font-medium text-slate-700">
              كلمة المرور الجديدة ({PASSWORD_MIN_LENGTH}+ حرفاً)
            </label>
            <input
              id="new-password"
              name="newPassword"
              type={showPasswords ? 'text' : 'password'}
              dir="ltr"
              autoComplete="new-password"
              required
              minLength={PASSWORD_MIN_LENGTH}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="••••••••••••"
              className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-left font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
            />
          </div>

          <div>
            <label
              htmlFor="confirm-new-password"
              className="block text-sm font-medium text-slate-700"
            >
              تأكيد كلمة المرور الجديدة
            </label>
            <input
              id="confirm-new-password"
              name="confirmNewPassword"
              type={showPasswords ? 'text' : 'password'}
              dir="ltr"
              autoComplete="new-password"
              required
              minLength={PASSWORD_MIN_LENGTH}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="••••••••••••"
              className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-left font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#006C35] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#00552A] disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
          >
            <KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{submitting ? 'جاري التحديث...' : 'حفظ كلمة المرور والمتابعة'}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
