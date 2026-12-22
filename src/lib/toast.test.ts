import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_VISIBLE_TOASTS,
  buildUpsertToastPayload,
  buildValidationErrorToastPayload,
  dismissToast,
  enqueueToast,
  type ToastItem,
} from './toast.ts';
import type { IdRecord } from './types.ts';

const SAMPLE_RECORD: IdRecord = {
  id: 1,
  idNumber: 'NAT-409281',
  nationality: 'سعودي',
  dateOfBirth: '1990-01-01',
  startDate: '2024-01-01',
  expirationDate: '2029-01-01',
  createdByUserId: 1,
  createdByUsername: 'admin',
  createdAt: '2026-11-14T08:00:00.000Z',
  updatedByUserId: 1,
  updatedByUsername: 'admin',
  updatedAt: '2026-11-14T08:00:00.000Z',
  updateCount: 0,
};

test('enqueueToast appends toast items and caps stack at MAX_VISIBLE_TOASTS', () => {
  let list: ToastItem[] = [];
  for (let i = 1; i <= MAX_VISIBLE_TOASTS + 2; i += 1) {
    list = enqueueToast(
      list,
      { variant: 'success', title: `T${i}`, message: `M${i}` },
      1000 + i,
      `id-${i}`
    );
  }
  assert.equal(list.length, MAX_VISIBLE_TOASTS);
  assert.deepEqual(
    list.map((t) => t.id),
    ['id-3', 'id-4', 'id-5', 'id-6']
  );
});

test('dismissToast removes only the matching toast id', () => {
  const initial: ToastItem[] = [
    {
      id: 't1',
      variant: 'success',
      title: 'A',
      message: 'B',
      durationMs: 5000,
      createdAt: 1,
    },
    {
      id: 't2',
      variant: 'error',
      title: 'C',
      message: 'D',
      durationMs: 5000,
      createdAt: 2,
    },
  ];
  const next = dismissToast(initial, 't1');
  assert.equal(next.length, 1);
  assert.equal(next[0].id, 't2');
});

test('buildUpsertToastPayload builds distinct Arabic payloads for created and updated actions', () => {
  const created = buildUpsertToastPayload({
    action: 'created',
    message: 'تمت إضافة سجل جديد لرقم الهوية NAT-409281 بنجاح.',
    record: SAMPLE_RECORD,
  });
  assert.equal(created.variant, 'success');
  assert.equal(created.title, 'تمت إضافة سجل الهوية بنجاح');

  const updated = buildUpsertToastPayload({
    action: 'updated',
    message: 'رقم الهوية NAT-409281 مسجل مسبقاً — تم تحديث بيانات السجل بنجاح.',
    record: SAMPLE_RECORD,
  });
  assert.equal(updated.variant, 'warning');
  assert.equal(updated.title, 'تم تحديث سجل الهوية القائم');
});

test('buildValidationErrorToastPayload summarizes single and multiple validation failures in Arabic', () => {
  const single = buildValidationErrorToastPayload({ idNumber: 'رقم الهوية مطلوب.' });
  assert.equal(single.variant, 'error');
  assert.equal(single.title, 'فشل التحقق من صحة المدخلات');
  assert.equal(single.message, 'رقم الهوية مطلوب.');

  const multi = buildValidationErrorToastPayload({
    idNumber: 'رقم الهوية مطلوب.',
    nationality: 'الجنسية مطلوبة.',
    expirationDate: 'يجب أن يكون تاريخ الانتهاء بعد تاريخ الإصدار.',
  });
  assert.equal(multi.variant, 'error');
  assert.match(multi.message, /3 أخطاء/);
  assert.match(multi.message, /رقم الهوية مطلوب/);
});
