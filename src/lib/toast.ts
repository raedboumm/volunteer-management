import type { IdFormInput, UpsertRecordResponse } from './types.ts';

export type ToastVariant = 'success' | 'warning' | 'error' | 'info';

export interface ToastItem {
  id: string;
  variant: ToastVariant;
  title: string;
  message: string;
  durationMs: number;
  createdAt: number;
}

export interface NewToastInput {
  variant: ToastVariant;
  title: string;
  message: string;
  durationMs?: number;
}

export const DEFAULT_TOAST_DURATION_MS = 5000;
export const MAX_VISIBLE_TOASTS = 4;

export function enqueueToast(
  list: readonly ToastItem[],
  input: NewToastInput,
  now: number = Date.now(),
  id: string = `toast-${now}-${Math.random().toString(36).slice(2, 7)}`
): ToastItem[] {
  const item: ToastItem = {
    id,
    variant: input.variant,
    title: input.title,
    message: input.message,
    durationMs: input.durationMs ?? DEFAULT_TOAST_DURATION_MS,
    createdAt: now,
  };
  const next = [...list, item];
  if (next.length > MAX_VISIBLE_TOASTS) {
    return next.slice(next.length - MAX_VISIBLE_TOASTS);
  }
  return next;
}

export function dismissToast(list: readonly ToastItem[], id: string): ToastItem[] {
  return list.filter((item) => item.id !== id);
}

export function buildUpsertToastPayload(response: UpsertRecordResponse): NewToastInput {
  if (response.action === 'created') {
    return {
      variant: 'success',
      title: 'تمت إضافة سجل الهوية بنجاح',
      message: response.message,
    };
  }
  return {
    variant: 'warning',
    title: response.duplicateWithOtherUser
      ? 'تم تحديث الهوية المكررة دون إنشاء سجل جديد'
      : 'تم تحديث سجل الهوية القائم',
    message: response.message,
  };
}

export function buildValidationErrorToastPayload(
  errors: Partial<Record<keyof IdFormInput, string>>,
  fallbackMessage: string = 'يرجى مراجعة الحقول المحددة باللون الأحمر وتصحيحها قبل الإرسال.'
): NewToastInput {
  const errorMessages = Object.values(errors).filter(
    (msg): msg is string => typeof msg === 'string' && msg.trim().length > 0
  );
  const count = errorMessages.length;

  if (count === 0) {
    return {
      variant: 'error',
      title: 'فشل التحقق من صحة المدخلات',
      message: fallbackMessage,
    };
  }

  if (count === 1) {
    return {
      variant: 'error',
      title: 'فشل التحقق من صحة المدخلات',
      message: errorMessages[0],
    };
  }

  return {
    variant: 'error',
    title: 'فشل التحقق من صحة المدخلات',
    message: `يوجد ${count} أخطاء في البيانات المدخلة. ${errorMessages[0]}`,
  };
}
