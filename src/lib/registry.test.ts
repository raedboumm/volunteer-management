import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAuditSummary,
  buildCheckIdResponse,
  computeDashboardStats,
  filterIdRecords,
  getRecordValidityStatus,
  normalizeIdNumber,
  recordsToCsv,
  sanitizeUpsertResponseForViewer,
  validateIdFormInput,
} from './registry';
import type { IdRecord, IdRecordAuditEntry } from './types';

const SAMPLE_RECORDS: IdRecord[] = [
  {
    id: 1,
    idNumber: 'ID-1001',
    nationality: 'سعودي',
    dateOfBirth: '1990-04-12',
    startDate: '2024-01-01',
    expirationDate: '2029-01-01',
    createdByUserId: 1,
    createdByUsername: 'admin',
    createdAt: '2026-11-01T09:15:00.000Z',
    updatedByUserId: 1,
    updatedByUsername: 'admin',
    updatedAt: '2026-11-01T09:15:00.000Z',
    updateCount: 0,
  },
  {
    id: 2,
    idNumber: 'ID-1002',
    nationality: 'ألماني',
    dateOfBirth: '1988-07-19',
    startDate: '2021-11-25',
    expirationDate: '2026-11-25',
    createdByUserId: 2,
    createdByUsername: 'khalid.harbi',
    createdAt: '2026-11-05T14:20:00.000Z',
    updatedByUserId: 1,
    updatedByUsername: 'admin',
    updatedAt: '2026-11-10T11:05:00.000Z',
    updateCount: 1,
  },
  {
    id: 3,
    idNumber: 'ID-1003',
    nationality: 'كندي',
    dateOfBirth: '1995-02-03',
    startDate: '2020-05-01',
    expirationDate: '2026-10-01',
    createdByUserId: 2,
    createdByUsername: 'khalid.harbi',
    createdAt: '2026-11-08T16:40:00.000Z',
    updatedByUserId: 2,
    updatedByUsername: 'khalid.harbi',
    updatedAt: '2026-11-08T16:40:00.000Z',
    updateCount: 0,
  },
];

test('normalizeIdNumber trims, collapses spaces to hyphens, and uppercases', () => {
  assert.equal(normalizeIdNumber('  ab  1234 '), 'AB-1234');
  assert.equal(normalizeIdNumber('id-998877'), 'ID-998877');
});

test('validateIdFormInput enforces format, Arabic/Unicode nationality, plausible DOB, and date ordering', () => {
  const valid = validateIdFormInput(
    {
      idNumber: ' ps 88421 ',
      nationality: 'سعودي',
      dateOfBirth: '1991-06-15',
      startDate: '2024-03-01',
      expirationDate: '2029-03-01',
    },
    '2026-11-13'
  );
  assert.equal(valid.valid, true);
  assert.equal(valid.normalized?.idNumber, 'PS-88421');

  const badIdFormat = validateIdFormInput(
    {
      idNumber: 'AB--12',
      nationality: 'فرنسي',
      dateOfBirth: '1991-06-15',
      startDate: '2024-03-01',
      expirationDate: '2029-03-01',
    },
    '2026-11-13'
  );
  assert.equal(badIdFormat.valid, false);
  assert.ok(badIdFormat.errors.idNumber);

  const badNationality = validateIdFormInput(
    {
      idNumber: 'ID-2009',
      nationality: '12345',
      dateOfBirth: '1991-06-15',
      startDate: '2024-03-01',
      expirationDate: '2029-03-01',
    },
    '2026-11-13'
  );
  assert.equal(badNationality.valid, false);
  assert.ok(badNationality.errors.nationality);

  const invalidExpiry = validateIdFormInput(
    {
      idNumber: 'ID-2001',
      nationality: 'سعودي',
      dateOfBirth: '1991-06-15',
      startDate: '2025-05-01',
      expirationDate: '2025-05-01',
    },
    '2026-11-13'
  );
  assert.equal(invalidExpiry.valid, false);
  assert.ok(invalidExpiry.errors.expirationDate);

  const futureOrTodayDob = validateIdFormInput(
    {
      idNumber: 'ID-2002',
      nationality: 'سعودي',
      dateOfBirth: '2026-11-13',
      startDate: '2028-01-01',
      expirationDate: '2030-01-01',
    },
    '2026-11-13'
  );
  assert.equal(futureOrTodayDob.valid, false);
  assert.ok(futureOrTodayDob.errors.dateOfBirth);

  const implausibleOldDob = validateIdFormInput(
    {
      idNumber: 'ID-2003',
      nationality: 'سعودي',
      dateOfBirth: '1880-01-01',
      startDate: '2025-01-01',
      expirationDate: '2030-01-01',
    },
    '2026-11-13'
  );
  assert.equal(implausibleOldDob.valid, false);
  assert.ok(implausibleOldDob.errors.dateOfBirth);
});

test('getRecordValidityStatus classifies active, expiring_soon, and expired accurately', () => {
  assert.deepEqual(getRecordValidityStatus('2026-12-14', '2026-11-13'), {
    status: 'active',
    daysRemaining: 31,
  });
  assert.deepEqual(getRecordValidityStatus('2026-12-13', '2026-11-13'), {
    status: 'expiring_soon',
    daysRemaining: 30,
  });
  assert.deepEqual(getRecordValidityStatus('2026-11-13', '2026-11-13'), {
    status: 'expiring_soon',
    daysRemaining: 0,
  });
  assert.deepEqual(getRecordValidityStatus('2026-11-12', '2026-11-13'), {
    status: 'expired',
    daysRemaining: -1,
  });
});

test('filterIdRecords filters by search, validity status, nationality, actor, and date range', () => {
  const bySearch = filterIdRecords(
    SAMPLE_RECORDS,
    {
      search: 'ألماني',
      status: 'all',
      nationality: '',
      actor: '',
      startFrom: '',
      startTo: '',
    },
    '2026-11-13'
  );
  assert.equal(bySearch.length, 1);
  assert.equal(bySearch[0].idNumber, 'ID-1002');

  const byExpiring = filterIdRecords(
    SAMPLE_RECORDS,
    {
      search: '',
      status: 'expiring_soon',
      nationality: '',
      actor: '',
      startFrom: '',
      startTo: '',
    },
    '2026-11-13'
  );
  assert.equal(byExpiring.length, 1);
  assert.equal(byExpiring[0].idNumber, 'ID-1002');

  const byActor = filterIdRecords(
    SAMPLE_RECORDS,
    {
      search: '',
      status: 'all',
      nationality: '',
      actor: 'khalid.harbi',
      startFrom: '',
      startTo: '',
    },
    '2026-11-13'
  );
  assert.equal(byActor.length, 2);
});

test('computeDashboardStats aggregates counts and breakdowns accurately', () => {
  const auditEntries: IdRecordAuditEntry[] = [
    {
      id: 1,
      recordId: 1,
      idNumber: 'ID-1001',
      action: 'created',
      performedByUsername: 'admin',
      performedAt: '2026-11-01T09:15:00.000Z',
      summary: 'تم إنشاء سجل الهوية ID-1001 بواسطة admin في 2026-11-01 09:15:00 UTC',
      startDate: '2024-01-01',
      expirationDate: '2029-01-01',
      nationality: 'سعودي',
      dateOfBirth: '1990-04-12',
    },
    {
      id: 2,
      recordId: 2,
      idNumber: 'ID-1002',
      action: 'created',
      performedByUsername: 'khalid.harbi',
      performedAt: '2026-11-05T14:20:00.000Z',
      summary: 'تم إنشاء سجل الهوية ID-1002 بواسطة khalid.harbi في 2026-11-05 14:20:00 UTC',
      startDate: '2021-11-25',
      expirationDate: '2026-11-20',
      nationality: 'ألماني',
      dateOfBirth: '1988-07-19',
    },
    {
      id: 3,
      recordId: 2,
      idNumber: 'ID-1002',
      action: 'updated',
      performedByUsername: 'admin',
      performedAt: '2026-11-10T11:05:00.000Z',
      summary:
        'تم تحديث سجل الهوية ID-1002 بواسطة admin في 2026-11-10 11:05:00 UTC — التغييرات: تاريخ الانتهاء (2026-11-20 ← 2026-11-25)',
      startDate: '2021-11-25',
      expirationDate: '2026-11-25',
      nationality: 'ألماني',
      dateOfBirth: '1988-07-19',
    },
    {
      id: 4,
      recordId: 3,
      idNumber: 'ID-1003',
      action: 'created',
      performedByUsername: 'khalid.harbi',
      performedAt: '2026-11-08T16:40:00.000Z',
      summary: 'تم إنشاء سجل الهوية ID-1003 بواسطة khalid.harbi في 2026-11-08 16:40:00 UTC',
      startDate: '2020-05-01',
      expirationDate: '2026-10-01',
      nationality: 'كندي',
      dateOfBirth: '1995-02-03',
    },
  ];

  const stats = computeDashboardStats(SAMPLE_RECORDS, auditEntries, '2026-11-13');
  assert.equal(stats.totalRecords, 3);
  assert.equal(stats.activeCount, 1);
  assert.equal(stats.expiringSoonCount, 1);
  assert.equal(stats.expiredCount, 1);
  assert.equal(stats.totalUpdates, 1);
  assert.equal(stats.uniqueNationalities, 3);
  assert.equal(stats.actorBreakdown[0].totalActions, 2);
});

test('buildAuditSummary creates descriptive Arabic summaries for creation and field diffs', () => {
  const createdMsg = buildAuditSummary({
    action: 'created',
    idNumber: 'ID-1234',
    username: 'admin_user',
    timestampIso: '2026-10-27T10:30:00.000Z',
    next: {
      nationality: 'سعودي',
      dateOfBirth: '1990-01-01',
      startDate: '2025-01-01',
      expirationDate: '2030-01-01',
    },
  });
  assert.ok(createdMsg.includes('تم إنشاء سجل الهوية ID-1234 بواسطة admin_user في 2026-10-27 10:30:00 UTC'));

  const updatedMsg = buildAuditSummary({
    action: 'updated',
    idNumber: 'ID-1234',
    username: 'admin_user',
    timestampIso: '2026-10-27T10:35:00.000Z',
    previous: {
      nationality: 'سعودي',
      dateOfBirth: '1990-01-01',
      startDate: '2025-01-01',
      expirationDate: '2030-01-01',
    },
    next: {
      nationality: 'بريطاني',
      dateOfBirth: '1990-01-01',
      startDate: '2025-01-01',
      expirationDate: '2032-01-01',
    },
  });
  assert.ok(updatedMsg.includes('تم تحديث سجل الهوية ID-1234 بواسطة admin_user في 2026-10-27 10:35:00 UTC'));
  assert.ok(updatedMsg.includes('الجنسية (سعودي ← بريطاني)'));
  assert.ok(updatedMsg.includes('تاريخ الانتهاء (2030-01-01 ← 2032-01-01)'));
});

test('recordsToCsv generates properly escaped RFC-4180 Arabic CSV with UTF-8 BOM', () => {
  const recordsWithQuotes: IdRecord[] = [
    {
      ...SAMPLE_RECORDS[0],
      nationality: 'الكونغو، "الجمهورية"',
    },
  ];
  const csv = recordsToCsv(recordsWithQuotes, '2026-11-13');
  assert.ok(csv.startsWith('\uFEFFرقم الهوية,الجنسية,تاريخ الميلاد'));
  assert.ok(csv.includes('"الكونغو، ""الجمهورية"""'));
  assert.ok(csv.includes('ساري'));
});

test('buildCheckIdResponse hides other users record details from non-admin operators', () => {
  const foreignRecord = SAMPLE_RECORDS[0]; // createdByUserId: 1, updatedByUserId: 1 ('admin')
  const operatorCheck = buildCheckIdResponse(foreignRecord, 'ID-1001', {
    id: 2,
    role: 'operator',
  });
  assert.equal(operatorCheck.exists, true);
  assert.equal(operatorCheck.ownedByCurrentUser, false);
  assert.equal(operatorCheck.record, null);

  const ownRecord = SAMPLE_RECORDS[2]; // createdByUserId: 2, updatedByUserId: 2 ('khalid.harbi')
  const ownCheck = buildCheckIdResponse(ownRecord, 'ID-1003', {
    id: 2,
    role: 'operator',
  });
  assert.equal(ownCheck.exists, true);
  assert.equal(ownCheck.ownedByCurrentUser, true);
  assert.equal(ownCheck.record?.idNumber, 'ID-1003');

  const adminCheck = buildCheckIdResponse(ownRecord, 'ID-1003', {
    id: 1,
    role: 'admin',
  });
  assert.equal(adminCheck.exists, true);
  assert.equal(adminCheck.record?.createdByUsername, 'khalid.harbi');
});

test('sanitizeUpsertResponseForViewer marks foreign duplicates and redacts original creator for operators', () => {
  const updatedByOperator = sanitizeUpsertResponseForViewer(
    {
      action: 'updated',
      message: 'generic',
      record: {
        ...SAMPLE_RECORDS[0],
        updatedByUserId: 2,
        updatedByUsername: 'khalid.harbi',
        updateCount: 1,
      },
    },
    { id: 2, role: 'operator' },
    1
  );

  assert.equal(updatedByOperator.duplicateWithOtherUser, true);
  assert.equal(updatedByOperator.record.createdByUsername, '');
  assert.equal(updatedByOperator.record.createdAt, '');
  assert.ok(updatedByOperator.message.includes('دون إنشاء سجل مكرر'));

  const updatedByAdmin = sanitizeUpsertResponseForViewer(
    {
      action: 'updated',
      message: 'admin message',
      record: SAMPLE_RECORDS[0],
    },
    { id: 1, role: 'admin' },
    2
  );
  assert.equal(updatedByAdmin.duplicateWithOtherUser, false);
  assert.equal(updatedByAdmin.record.createdByUsername, 'admin');
});

