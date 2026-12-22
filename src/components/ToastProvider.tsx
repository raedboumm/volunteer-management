import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, RefreshCw, X } from 'lucide-react';
import {
  dismissToast as removeToastFromList,
  enqueueToast,
  type NewToastInput,
  type ToastItem,
  type ToastVariant,
} from '../lib/toast';

interface ToastContextValue {
  showToast: (input: NewToastInput) => string;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}

function getToastStyles(variant: ToastVariant): {
  container: string;
  iconWrapper: string;
  titleColor: string;
  Icon: typeof CheckCircle2;
  role: 'status' | 'alert';
} {
  switch (variant) {
    case 'success':
      return {
        container: 'border-emerald-200 bg-white',
        iconWrapper: 'bg-emerald-50 text-[#006C35]',
        titleColor: 'text-slate-900',
        Icon: CheckCircle2,
        role: 'status',
      };
    case 'warning':
      return {
        container: 'border-amber-200 bg-white',
        iconWrapper: 'bg-amber-50 text-amber-700',
        titleColor: 'text-slate-900',
        Icon: RefreshCw,
        role: 'status',
      };
    case 'error':
      return {
        container: 'border-red-200 bg-white',
        iconWrapper: 'bg-red-50 text-red-700',
        titleColor: 'text-red-900',
        Icon: AlertCircle,
        role: 'alert',
      };
    default:
      return {
        container: 'border-slate-200 bg-white',
        iconWrapper: 'bg-slate-100 text-slate-700',
        titleColor: 'text-slate-900',
        Icon: Info,
        role: 'status',
      };
  }
}

interface ToastCardProps {
  toast: ToastItem;
  onDismiss: (id: string) => void;
}

function ToastCard({ toast, onDismiss }: ToastCardProps) {
  const { container, iconWrapper, titleColor, Icon, role } = getToastStyles(toast.variant);
  const timerRef = useRef<number | null>(null);
  const remainingRef = useRef<number>(toast.durationMs);
  const startedAtRef = useRef<number>(Date.now());

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const startTimer = useCallback(() => {
    if (toast.durationMs <= 0) return;
    clearTimer();
    startedAtRef.current = Date.now();
    timerRef.current = window.setTimeout(() => {
      onDismiss(toast.id);
    }, Math.max(remainingRef.current, 200));
  }, [clearTimer, onDismiss, toast.durationMs, toast.id]);

  const pauseTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimer();
      const elapsed = Date.now() - startedAtRef.current;
      remainingRef.current = Math.max(remainingRef.current - elapsed, 400);
    }
  }, [clearTimer]);

  useEffect(() => {
    startTimer();
    return clearTimer;
  }, [startTimer, clearTimer]);

  return (
    <div
      role={role}
      aria-live={role === 'alert' ? 'assertive' : 'polite'}
      onMouseEnter={pauseTimer}
      onMouseLeave={startTimer}
      onFocus={pauseTimer}
      onBlur={startTimer}
      className={`toast-enter pointer-events-auto w-full rounded-xl border p-4 shadow-lg ${container}`}
    >
      <div className="flex items-start gap-3">
        <div
          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${iconWrapper}`}
          aria-hidden="true"
        >
          <Icon className="w-4 h-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className={`text-sm font-semibold leading-snug ${titleColor}`}>{toast.title}</p>
          <p className="mt-1 text-xs text-slate-600 leading-relaxed">{toast.message}</p>
        </div>
        <button
          type="button"
          onClick={() => onDismiss(toast.id)}
          aria-label="إغلاق الإشعار"
          className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => removeToastFromList(prev, id));
  }, []);

  const showToast = useCallback((input: NewToastInput): string => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => enqueueToast(prev, input, Date.now(), id));
    return id;
  }, []);

  return (
    <ToastContext.Provider value={{ showToast, dismissToast }}>
      {children}
      <section
        aria-label="الإشعارات"
        data-testid="toast-viewport"
        className="pointer-events-none fixed bottom-4 left-4 right-4 sm:right-auto sm:left-6 sm:w-[400px] z-50 flex flex-col gap-2.5"
      >
        {toasts.map((toast) => (
          <ToastCard key={toast.id} toast={toast} onDismiss={dismissToast} />
        ))}
      </section>
    </ToastContext.Provider>
  );
}
