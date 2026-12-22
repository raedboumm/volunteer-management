import { Loader2 } from 'lucide-react';

export function ViewLoadingFallback({
  message = 'جاري تحميل البيانات...',
}: {
  message?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-2xl border border-slate-200 bg-white px-6 py-16 flex flex-col items-center justify-center gap-3 text-slate-600 shadow-xs"
    >
      <Loader2 className="w-6 h-6 text-[#006C35] animate-spin" aria-hidden="true" />
      <p className="text-sm font-medium">{message}</p>
    </div>
  );
}

export function PrintModalLoadingFallback({
  message = 'جاري تجهيز معاينة النموذج الرسمي...',
}: {
  message?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
    >
      <div className="rounded-2xl border border-slate-200 bg-white px-8 py-6 flex items-center gap-3 text-slate-700 shadow-lg">
        <Loader2 className="w-5 h-5 text-[#006C35] animate-spin shrink-0" aria-hidden="true" />
        <span className="text-sm font-medium">{message}</span>
      </div>
    </div>
  );
}
