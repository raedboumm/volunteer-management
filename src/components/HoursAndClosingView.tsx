import { Suspense, lazy } from 'react';
import { ClipboardCheck, Clock } from 'lucide-react';
import { ViewLoadingFallback } from './LazyLoadingFallback';
import type { AuthUser } from '../lib/types';
import type { PermitCancellationPrefill } from './PermitCancellationsAndBlacklistView';

const ClosingReportsView = lazy(() =>
  import('./ClosingReportsView').then((m) => ({ default: m.ClosingReportsView }))
);
const HoursLedgerView = lazy(() =>
  import('./HoursLedgerView').then((m) => ({ default: m.HoursLedgerView }))
);

export type HoursAndClosingMode = 'hours' | 'closing';

interface HoursAndClosingViewProps {
  currentUser: AuthUser;
  mode: HoursAndClosingMode;
  onModeChange: (mode: HoursAndClosingMode) => void;
  hoursOppId: number | 'all';
  closingOppId: number | null;
  onConsumeClosingOpp: () => void;
  onOpenPermitCancellation?: (prefill: PermitCancellationPrefill) => void;
}

export function HoursAndClosingView({
  currentUser,
  mode,
  onModeChange,
  hoursOppId,
  closingOppId,
  onConsumeClosingOpp,
  onOpenPermitCancellation,
}: HoursAndClosingViewProps) {
  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div className="text-xs text-slate-600">
          إدارة السجل الميداني للفرص: رصد ساعات المتطوعين (ن-2) وتوثيق تقارير الإغلاق الختامية (ن-3)
        </div>

        <div
          role="tablist"
          aria-label="أقسام الساعات وتقارير الإغلاق"
          className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start sm:self-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'hours'}
            onClick={() => onModeChange('hours')}
            className={`inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              mode === 'hours'
                ? 'bg-white text-[#006C35] shadow-xs font-semibold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
            <span>الساعات والمتطوعون (ن-2)</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={mode === 'closing'}
            onClick={() => onModeChange('closing')}
            className={`inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              mode === 'closing'
                ? 'bg-white text-[#006C35] shadow-xs font-semibold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>تقارير الإغلاق (ن-3)</span>
          </button>
        </div>
      </div>

      <Suspense
        fallback={
          <ViewLoadingFallback
            message={
              mode === 'hours' ? 'جاري تحميل سجل الساعات...' : 'جاري تحميل تقارير الإغلاق...'
            }
          />
        }
      >
        {mode === 'hours' ? (
          <HoursLedgerView
            currentUser={currentUser}
            initialOpportunityId={hoursOppId}
            onOpenPermitCancellation={onOpenPermitCancellation}
          />
        ) : (
          <ClosingReportsView
            currentUser={currentUser}
            initialOpportunityId={closingOppId}
            onConsumeInitialOpportunity={onConsumeClosingOpp}
          />
        )}
      </Suspense>
    </div>
  );
}
