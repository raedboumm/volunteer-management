import { useState } from 'react';
import type { FormEvent } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import { login } from '../lib/api';
import type { AuthUser } from '../lib/types';

interface LoginViewProps {
  onSuccess: (user: AuthUser) => void;
}

export function LoginView({ onSuccess }: LoginViewProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (!username.trim() || !password) {
      setError('يرجى إدخال اسم المستخدم وكلمة المرور.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await login(username.trim(), password);
      onSuccess({
        ...result.user,
        mustChangePassword: Boolean(result.mustChangePassword ?? result.user.mustChangePassword),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل الدخول.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F8FAF9] flex flex-col justify-center px-4 py-12 sm:px-6 lg:px-8">
      <div className="mx-auto w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 border border-slate-200 bg-white rounded-xl overflow-hidden shadow-xs">
        <div className="lg:col-span-6 bg-[#003B1D] text-emerald-50 p-8 sm:p-10 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2.5 text-xs font-medium text-emerald-200">
              <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>رئاسة الشؤون الدينية بالمسجد الحرام والمسجد النبوي</span>
            </div>
            <h1 className="mt-4 text-2xl sm:text-3xl font-bold tracking-tight text-white [text-wrap:balance]">
              إدارة المتطوعين والفرص التطوعية
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-emerald-100/90">
              البوابة الموحدة للإدارة العامة للعمل التطوعي والمسؤولية المجتمعية لتنظيم طلبات الفرص
              التطوعية، ورصد الساعات الميدانية، واعتماد تقارير الإغلاق في المسجد الحرام والمسجد
              النبوي.
            </p>
          </div>

          <div className="mt-10 pt-6 border-t border-[#00552A] space-y-4 text-sm text-emerald-100">
            <div>
              <p className="font-semibold text-white">1. طلب مباشر من حساب الوكالة (ن-1)</p>
              <p className="mt-0.5 text-xs text-emerald-200/80">
                حساب مستقل لكل وكالة لرفع الفرص مباشرة دون اعتماد ثنائي داخلي، مع تحديد الجهات والفرق المشاركة.
              </p>
            </div>
            <div>
              <p className="font-semibold text-white">2. إطلاق المشرف وتفويض فريق خدمة الوكالات</p>
              <p className="mt-0.5 text-xs text-emerald-200/80">
                دور موحد لمشرف الحرم وضابط الاتصال العام مع تفويض مرن لمهام الموظفين التابعين.
              </p>
            </div>
            <div>
              <p className="font-semibold text-white">3. عزل قوائم المتقدمين والفرز وتوكلنا لكل فرصة</p>
              <p className="mt-0.5 text-xs text-emerald-200/80">
                استيراد ملف Excel وفرزه وتصديره لمنصة توكلنا داخل كل فرصة على حدة حتى لو تعددت الفرص لنفس الوكالة.
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-6 p-8 sm:p-10 flex flex-col justify-center">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">تسجيل الدخول للمتابعة</h2>
            <p className="mt-1 text-sm text-slate-600">
              أدخل بيانات الدخول المعتمدة للوصول إلى البوابة وفق صلاحيات الإدارة أو الحرم أو الوكالة.
            </p>
          </div>

          {error ? (
            <div
              role="alert"
              className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            >
              {error}
            </div>
          ) : null}

          <form onSubmit={handleSubmit} className="mt-6 space-y-5" noValidate>
            <div>
              <label htmlFor="login-username" className="block text-sm font-medium text-slate-700">
                اسم المستخدم
              </label>
              <input
                id="login-username"
                name="username"
                type="text"
                dir="ltr"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="username"
                className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-left font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="block text-sm font-medium text-slate-700">
                كلمة المرور
              </label>
              <div className="relative mt-1.5">
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  dir="ltr"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="block w-full rounded-lg border border-slate-300 bg-white pl-3.5 pr-11 py-2.5 text-left font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#006C35] focus:outline-none focus:ring-2 focus:ring-[#006C35]/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-800 focus-visible:outline-none cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#006C35] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#00552A] disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{submitting ? 'جاري التحقق...' : 'دخول'}</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
