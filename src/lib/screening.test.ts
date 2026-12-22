import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import {
  buildSampleTemplateWorkbook,
  buildTawakkalnaWorkbook,
} from '../server/excelWorkbooks.ts';
import {
  MAX_XLSX_UPLOAD_BYTES,
  buildTawakkalnaExportRows,
  canUserAccessMosque,
  canUserAccessOpportunity,
  canUserCancelOpportunity,
  canUserDeleteOpportunity,
  canUserEditOpportunity,
  canUserExecutePermitCancellation,
  canUserImportOrScreenApplicants,
  canUserManageBlacklist,
  canUserManageHoursAndReports,
  canUserManageTeamUsers,
  canUserResubmitPermitCancellation,
  canUserReviewOpportunity,
  canUserScreenApplicants,
  canUserSubmitPermitCancellation,
  canUserViewAuditLogs,
  filterItemsByMosqueScope,
  filterOpportunitiesForUser,
  generateVolunteeringPlatformSampleRows,
  getUserRoleDisplayLabel,
  hasDelegatedPermission,
  neutralizeFormulaInjection,
  normalizeScopeForRole,
  parseApplicantsXlsxBuffer,
  parseDelegatedPermissions,
  parseVolunteeringPlatformRows,
  serializeDelegatedPermissions,
  tawakkalnaRowsToCsv,
  validateXlsxUploadMetadata,
} from './screening.ts';
import type { VolunteerApplicant, VolunteerOpportunity } from './types.ts';

test('RBAC & Makkah/Madinah mosque scope isolation enforces strict separation', () => {
  const admin = { role: 'admin' as const, mosqueScope: 'all' as const };
  const makkahSup = { role: 'supervisor' as const, mosqueScope: 'المسجد الحرام' as const };
  const madinahSup = { role: 'supervisor' as const, mosqueScope: 'المسجد النبوي' as const };
  const makkahOp = { role: 'operator' as const, mosqueScope: 'المسجد الحرام' as const };
  const madinahOp = { role: 'operator' as const, mosqueScope: 'المسجد النبوي' as const };

  assert.equal(canUserAccessMosque(admin, 'المسجد الحرام'), true);
  assert.equal(canUserAccessMosque(admin, 'المسجد النبوي'), true);
  assert.equal(canUserReviewOpportunity(admin, 'المسجد النبوي'), true);
  assert.equal(canUserViewAuditLogs(admin), true);

  assert.equal(canUserAccessMosque(makkahSup, 'المسجد الحرام'), true);
  assert.equal(canUserAccessMosque(makkahSup, 'المسجد النبوي'), false);
  assert.equal(canUserReviewOpportunity(makkahSup, 'المسجد الحرام'), true);
  assert.equal(canUserReviewOpportunity(makkahSup, 'المسجد النبوي'), false);
  assert.equal(canUserViewAuditLogs(makkahSup), true);

  assert.equal(canUserAccessMosque(madinahSup, 'المسجد النبوي'), true);
  assert.equal(canUserAccessMosque(madinahSup, 'المسجد الحرام'), false);

  assert.equal(canUserAccessMosque(makkahOp, 'المسجد الحرام'), true);
  assert.equal(canUserAccessMosque(makkahOp, 'المسجد النبوي'), false);
  assert.equal(canUserReviewOpportunity(makkahOp, 'المسجد الحرام'), false);
  assert.equal(canUserViewAuditLogs(makkahOp), false);

  assert.equal(canUserAccessMosque(madinahOp, 'المسجد النبوي'), true);
  assert.equal(canUserAccessMosque(madinahOp, 'المسجد الحرام'), false);

  const sampleItems = [
    { id: 1, mosque: 'المسجد الحرام' as const },
    { id: 2, mosque: 'المسجد النبوي' as const },
    { id: 3, mosque: 'المسجد الحرام' as const },
  ];
  assert.deepEqual(
    filterItemsByMosqueScope(sampleItems, makkahOp).map((i) => i.id),
    [1, 3]
  );
  assert.deepEqual(
    filterItemsByMosqueScope(sampleItems, madinahSup).map((i) => i.id),
    [2]
  );
  assert.deepEqual(
    filterItemsByMosqueScope(sampleItems, admin).map((i) => i.id),
    [1, 2, 3]
  );

  assert.equal(getUserRoleDisplayLabel(makkahSup), 'مشرف وضابط اتصال المسجد الحرام');
  assert.equal(getUserRoleDisplayLabel(madinahOp), 'موظف خدمة الوكالات · المسجد النبوي');
  assert.equal(
    getUserRoleDisplayLabel({
      role: 'agency',
      mosqueScope: 'المسجد الحرام',
      agencyName: 'وكالة الشؤون التوجيهية والإرشادية',
    }),
    'حساب وكالة الشؤون التوجيهية والإرشادية'
  );
});

test('delegated permissions, independent agency isolation, and team delegation guards', () => {
  assert.deepEqual(
    parseDelegatedPermissions('review_opportunities,invalid,manage_screening,review_opportunities'),
    ['review_opportunities', 'manage_screening']
  );
  assert.equal(serializeDelegatedPermissions([]), 'none');
  assert.equal(
    serializeDelegatedPermissions(['manage_hours_reports', 'review_opportunities']),
    'manage_hours_reports,review_opportunities'
  );

  const makkahSup = {
    id: 2,
    role: 'supervisor' as const,
    mosqueScope: 'المسجد الحرام' as const,
    agencyName: 'الإدارة العامة للعمل التطوعي',
    delegatedPermissions: [],
  };
  const delegatedReviewer = {
    id: 4,
    role: 'operator' as const,
    mosqueScope: 'المسجد الحرام' as const,
    agencyName: 'الإدارة العامة للعمل التطوعي',
    delegatedPermissions: ['review_opportunities' as const, 'manage_screening' as const],
  };
  const nonDelegatedOp = {
    id: 5,
    role: 'operator' as const,
    mosqueScope: 'المسجد الحرام' as const,
    agencyName: 'الإدارة العامة للعمل التطوعي',
    delegatedPermissions: ['manage_hours_reports' as const],
  };
  const agencyTawjih = {
    id: 8,
    role: 'agency' as const,
    mosqueScope: 'المسجد الحرام' as const,
    agencyName: 'وكالة الشؤون التوجيهية والإرشادية',
    delegatedPermissions: [],
  };

  assert.equal(hasDelegatedPermission(makkahSup, 'manage_hours_reports'), true);
  assert.equal(canUserReviewOpportunity(delegatedReviewer, 'المسجد الحرام'), true);
  assert.equal(canUserReviewOpportunity(delegatedReviewer, 'المسجد النبوي'), false);
  assert.equal(canUserImportOrScreenApplicants(delegatedReviewer, 'المسجد الحرام'), true);
  assert.equal(canUserManageHoursAndReports(delegatedReviewer, 'المسجد الحرام'), false);

  assert.equal(canUserReviewOpportunity(nonDelegatedOp, 'المسجد الحرام'), false);
  assert.equal(canUserImportOrScreenApplicants(nonDelegatedOp, 'المسجد الحرام'), false);
  assert.equal(canUserManageHoursAndReports(nonDelegatedOp, 'المسجد الحرام'), true);

  assert.equal(canUserReviewOpportunity(agencyTawjih, 'المسجد الحرام'), false);
  assert.equal(canUserImportOrScreenApplicants(agencyTawjih, 'المسجد الحرام'), false);
  assert.equal(canUserManageHoursAndReports(agencyTawjih, 'المسجد الحرام'), false);
  assert.equal(canUserDeleteOpportunity(makkahSup, 'المسجد الحرام'), true);
  assert.equal(canUserDeleteOpportunity(delegatedReviewer, 'المسجد الحرام'), false);

  const oppSameAgencyPending = {
    mosque: 'المسجد الحرام' as const,
    agencyName: 'وكالة الشؤون التوجيهية والإرشادية',
    status: 'pending' as const,
    createdByUserId: 99,
  };
  const oppSameAgencyPublished = {
    ...oppSameAgencyPending,
    status: 'published' as const,
  };
  const oppOtherAgency = {
    mosque: 'المسجد الحرام' as const,
    agencyName: 'وكالة الشؤون الإعلامية',
    status: 'pending' as const,
    createdByUserId: 10,
  };

  assert.equal(canUserAccessOpportunity(agencyTawjih, oppSameAgencyPending), true);
  assert.equal(canUserAccessOpportunity(agencyTawjih, oppOtherAgency), false);
  assert.equal(canUserScreenApplicants(agencyTawjih, oppSameAgencyPending), true);
  assert.equal(canUserScreenApplicants(agencyTawjih, oppSameAgencyPublished), true);
  assert.equal(canUserScreenApplicants(agencyTawjih, oppOtherAgency), false);
  assert.equal(
    canUserScreenApplicants(agencyTawjih, {
      mosque: 'المسجد النبوي',
      agencyName: 'وكالة الشؤون التوجيهية والإرشادية',
    }),
    false
  );
  assert.equal(canUserScreenApplicants(delegatedReviewer, oppOtherAgency), true);
  assert.equal(canUserScreenApplicants(nonDelegatedOp, oppSameAgencyPending), false);
  assert.equal(canUserEditOpportunity(agencyTawjih, oppSameAgencyPending), true);
  assert.equal(canUserEditOpportunity(agencyTawjih, oppSameAgencyPublished), false);
  assert.deepEqual(
    filterOpportunitiesForUser(
      [oppSameAgencyPending, oppOtherAgency],
      agencyTawjih
    ).map((o) => o.agencyName),
    ['وكالة الشؤون التوجيهية والإرشادية']
  );

  assert.equal(canUserManageTeamUsers(makkahSup, delegatedReviewer), true);
  assert.equal(canUserManageTeamUsers(makkahSup, agencyTawjih), false);
  assert.equal(
    canUserManageTeamUsers(makkahSup, {
      role: 'operator',
      mosqueScope: 'المسجد النبوي',
    }),
    false
  );
  assert.equal(canUserManageTeamUsers(delegatedReviewer, nonDelegatedOp), false);
});

test('normalizeScopeForRole rejects scope=all for non-admin roles', () => {
  assert.deepEqual(normalizeScopeForRole('admin', 'المسجد الحرام'), {
    valid: true,
    scope: 'all',
  });
  assert.equal(normalizeScopeForRole('supervisor', 'all').valid, false);
  assert.equal(normalizeScopeForRole('agency', 'all').valid, false);
  assert.equal(normalizeScopeForRole('operator', '').valid, false);
  assert.deepEqual(normalizeScopeForRole('supervisor', 'المسجد النبوي'), {
    valid: true,
    scope: 'المسجد النبوي',
  });
  assert.deepEqual(normalizeScopeForRole('agency', 'المسجد الحرام'), {
    valid: true,
    scope: 'المسجد الحرام',
  });
});

test('parseVolunteeringPlatformRows parses Arabic & English headers, deduplicates IDs, and validates', () => {
  const sampleRows = generateVolunteeringPlatformSampleRows('المسجد الحرام');
  const duplicateRow = { ...sampleRows[0] };
  const invalidIdRow = {
    'الاسم الكامل': 'متقدم برقم ناقص',
    'رقم الهوية': '12',
    'الجوال': '0550000000',
  };
  const invalidElevenDigitRow = {
    'الاسم الكامل': 'متقدم بأحد عشر رقماً',
    'رقم الهوية': '10987654321',
    الجوال: '0550000001',
  };
  const arabicDigitsRow = {
    'الاسم الكامل': 'عبدالرحمن الشهري',
    'رقم الهوية': '١٠٩٨٧٦٥٤٣٩',
    الجوال: '0551112244',
  };
  const englishRow = {
    'Full Name': 'Omar Khalid Alharbi',
    'ID Number': '1098765432',
    Mobile: '0551112233',
    Gender: 'male',
    Age: '29',
    City: 'مكة المكرمة',
    Hours: '15.5',
  };

  const result = parseVolunteeringPlatformRows([
    ...sampleRows,
    duplicateRow,
    invalidIdRow,
    invalidElevenDigitRow,
    arabicDigitsRow,
    englishRow,
  ]);

  assert.equal(result.rows.length, 7);
  assert.equal(result.duplicateCount, 1);
  assert.equal(result.skipped.length, 3);
  assert.equal(result.rows[5].idNumber, '1098765439');
  assert.equal(result.rows[6].idNumber, '1098765432');
  assert.equal(result.rows[6].ageGroup, '25 - 34 سنة');
  assert.equal(result.rows[6].previousHours, 15.5);
});

test('neutralizeFormulaInjection and Tawakkalna export protect against formula injection and filter accepted only', () => {
  assert.equal(neutralizeFormulaInjection('=cmd|"/C calc"!A0'), "'=cmd|\"/C calc\"!A0");
  assert.equal(neutralizeFormulaInjection('+123456'), "'+123456");
  assert.equal(neutralizeFormulaInjection('سعد العتيبي'), 'سعد العتيبي');

  const oppMakkah: Pick<VolunteerOpportunity, 'id' | 'mosque' | 'endDate'> = {
    id: 5,
    mosque: 'المسجد الحرام',
    endDate: '2026-12-03',
  };
  const oppMadinah: Pick<VolunteerOpportunity, 'id' | 'mosque' | 'endDate'> = {
    id: 8,
    mosque: 'المسجد النبوي',
    endDate: '2026-11-30',
  };

  const applicants: VolunteerApplicant[] = [
    {
      id: 1,
      opportunityId: 5,
      fullName: '=HYPERLINK("http://evil")',
      idNumber: '1049667445',
      phone: '0551122331',
      email: 'a@example.sa',
      gender: 'ذكر',
      ageGroup: '25 - 34 سنة',
      city: 'مكة المكرمة',
      qualification: 'بكالوريوس',
      skills: 'إرشاد',
      previousHours: 10,
      notes: '',
      screeningStatus: 'accepted',
      screeningNotes: '',
      screenedByUsername: 'makkah.sup',
      screenedAt: '2026-11-20T10:00:00.000Z',
      importedByUsername: 'khalid.harbi',
      importedAt: '2026-11-19T10:00:00.000Z',
    },
    {
      id: 2,
      opportunityId: 5,
      fullName: 'متقدم مرفوض',
      idNumber: '1098451202',
      phone: '0551122332',
      email: 'b@example.sa',
      gender: 'ذكر',
      ageGroup: '18 - 24 سنة',
      city: 'مكة المكرمة',
      qualification: 'ثانوية',
      skills: '',
      previousHours: 0,
      notes: '',
      screeningStatus: 'rejected',
      screeningNotes: 'عدم استيفاء الشرط',
      screenedByUsername: 'makkah.sup',
      screenedAt: '2026-11-20T10:00:00.000Z',
      importedByUsername: 'khalid.harbi',
      importedAt: '2026-11-19T10:00:00.000Z',
    },
  ];

  const rows = buildTawakkalnaExportRows(applicants, oppMakkah);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    DocumentNo: '1049667445',
    ReferenceNo: '1049667445',
    ExpirationDate: '2026-12-03 00:00:00',
    'CA.VolunteerNumber': 'MEK-48-5001',
    'CA.VolunteerType': 'فردي - منصة العمل التطوعي',
  });

  const madinahRows = buildTawakkalnaExportRows(applicants, oppMadinah);
  assert.equal(madinahRows[0]?.['CA.VolunteerNumber'], 'MED-48-8001');
  assert.equal(madinahRows[0]?.ExpirationDate, '2026-11-30 00:00:00');

  const csv = tawakkalnaRowsToCsv(rows);
  assert.equal(
    csv,
    '\uFEFFDocumentNo,ReferenceNo,ExpirationDate,CA.VolunteerNumber,CA.VolunteerType\r\n1049667445,1049667445,2026-12-03 00:00:00,MEK-48-5001,فردي - منصة العمل التطوعي\r\n'
  );
  assert.ok(!csv.includes('1098451202'));

  const wb = buildTawakkalnaWorkbook(rows);
  const ws = wb.getWorksheet('قائمة توكلنا المعتمدة');
  assert.ok(ws);
  assert.equal(ws.views?.[0]?.rightToLeft, false);
  assert.equal(ws.getCell('A1').value, 'DocumentNo');
  assert.equal(ws.getCell('B1').value, 'ReferenceNo');
  assert.equal(ws.getCell('C1').value, 'ExpirationDate');
  assert.equal(ws.getCell('D1').value, 'CA.VolunteerNumber');
  assert.equal(ws.getCell('E1').value, 'CA.VolunteerType');
  assert.equal(ws.getCell('A2').type, ExcelJS.ValueType.String);
  assert.equal(ws.getCell('A2').value, '1049667445');
  assert.equal(ws.getCell('A2').numFmt, '@');

  const tplWb = buildSampleTemplateWorkbook('المسجد الحرام');
  const tplWs = tplWb.getWorksheet('متقدمو المنصة');
  assert.ok(tplWs);
  assert.equal(tplWs.views?.[0]?.rightToLeft, true);
});

test('ExcelJS sample template & Tawakkalna workbooks round-trip cleanly and neutralize formulas', async () => {
  const tplWb = buildSampleTemplateWorkbook('المسجد الحرام');
  const tplBuffer = await tplWb.xlsx.writeBuffer();
  const parsed = await parseApplicantsXlsxBuffer(
    tplBuffer as ArrayBuffer,
    'volunteering-platform-template.xlsx'
  );
  assert.equal(parsed.rows.length, 5);
  assert.equal(parsed.rows[0]?.idNumber, '1093456112');
  assert.equal(parsed.rows[0]?.phone, '0551234901');

  const twkWb = buildTawakkalnaWorkbook([
    {
      DocumentNo: neutralizeFormulaInjection('=1+1'),
      ReferenceNo: '1049667445',
      ExpirationDate: '2026-12-03 00:00:00',
      'CA.VolunteerNumber': 'MEK-48-5001',
      'CA.VolunteerType': 'فردي - منصة العمل التطوعي',
    },
  ]);
  const twkBuf = await twkWb.xlsx.writeBuffer();
  const reloaded = new ExcelJS.Workbook();
  await reloaded.xlsx.load(twkBuf);
  const ws = reloaded.getWorksheet('قائمة توكلنا المعتمدة');
  assert.ok(ws);
  assert.equal(ws.getCell('A2').value, "'=1+1");
  assert.equal(ws.getCell('A2').numFmt, '@');
});

test('parseApplicantsXlsxBuffer rejects oversized files, wrong formats, >5000 rows, and >20 columns', async () => {
  // Wrong extension in metadata and buffer parser
  assert.ok(validateXlsxUploadMetadata({ name: 'legacy.xls', size: 1024 })?.includes('.xlsx'));
  assert.ok(validateXlsxUploadMetadata({ name: 'data.csv', size: 1024 })?.includes('.xlsx'));
  assert.ok(validateXlsxUploadMetadata({ name: 'macro.xlsm', size: 1024 })?.includes('.xlsx'));
  assert.equal(validateXlsxUploadMetadata({ name: 'valid.xlsx', size: 1024 }), null);

  await assert.rejects(
    () => parseApplicantsXlsxBuffer(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), 'applicants.csv'),
    /\.xlsx/
  );

  // Oversized file (> 5 MB) in both metadata check and buffer parser
  const oversizedMeta = validateXlsxUploadMetadata({
    name: 'huge.xlsx',
    size: MAX_XLSX_UPLOAD_BYTES + 1,
  });
  assert.ok(oversizedMeta?.includes('5 ميجابايت'));

  const oversizedBuf = new Uint8Array(MAX_XLSX_UPLOAD_BYTES + 10);
  oversizedBuf[0] = 0x50;
  oversizedBuf[1] = 0x4b;
  await assert.rejects(
    () => parseApplicantsXlsxBuffer(oversizedBuf, 'huge.xlsx'),
    /5 ميجابايت/
  );

  // Non-ZIP content disguised as .xlsx
  await assert.rejects(
    () => parseApplicantsXlsxBuffer(new TextEncoder().encode('not-a-zip-file'), 'fake.xlsx'),
    /صالحاً/
  );

  // Too many columns (> 20 columns)
  const wideWb = new ExcelJS.Workbook();
  const wideWs = wideWb.addWorksheet('Wide');
  wideWs.addRow(Array.from({ length: 21 }, (_, idx) => `Col${idx + 1}`));
  wideWs.addRow(Array.from({ length: 21 }, (_, idx) => `Val${idx + 1}`));
  const wideBuf = await wideWb.xlsx.writeBuffer();
  await assert.rejects(
    () => parseApplicantsXlsxBuffer(wideBuf as ArrayBuffer, 'wide.xlsx'),
    /20 عموداً/
  );

  // Too many rows (> 5,000 rows)
  const tallWb = new ExcelJS.Workbook();
  const tallWs = tallWb.addWorksheet('Tall');
  tallWs.addRow(['الاسم الكامل', 'رقم الهوية']);
  for (let i = 0; i < 5000; i += 1) {
    tallWs.addRow([`متطوع رقم ${i + 1}`, String(1000000000 + i)]);
  }
  const tallBuf = await tallWb.xlsx.writeBuffer();
  await assert.rejects(
    () => parseApplicantsXlsxBuffer(tallBuf as ArrayBuffer, 'tall.xlsx'),
    /5,000 صف/
  );
});

test('parseApplicantsXlsxBuffer ignores formulas and reads cached cell values only', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('FormulaTest');
  ws.addRow(['Full Name', 'ID Number', 'Mobile', 'Previous Hours', 'Notes']);
  // Formula with cached numeric & string values -> cached results only should be read
  ws.addRow([
    { formula: 'CONCATENATE("خالد ","الغامدي")', result: 'خالد الغامدي' },
    { formula: 'VALUE("1098765431")', result: '1098765431' },
    '0554433221',
    { formula: '10+25', result: 35 },
    { formula: 'HYPERLINK("http://evil.example","click")' }, // No cached result -> empty string
  ]);
  // Formula in ID without cached value -> ignored and skipped for missing ID
  ws.addRow([
    'متقدم بصيغة بدون قيمة مخزنة',
    { formula: '1000000000+1' },
    '0550000000',
    12,
    '',
  ]);

  const buffer = await wb.xlsx.writeBuffer();
  const parsed = await parseApplicantsXlsxBuffer(buffer as ArrayBuffer, 'formulas.xlsx');

  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0]?.fullName, 'خالد الغامدي');
  assert.equal(parsed.rows[0]?.idNumber, '1098765431');
  assert.equal(parsed.rows[0]?.previousHours, 35);
  assert.equal(parsed.rows[0]?.notes, '');
  assert.equal(parsed.skipped.length, 1);
  assert.equal(parsed.skipped[0]?.rawId, '');
});

test('RBAC enforces opportunity cancellation, permit cancellation execution, and admin-only blacklist management', () => {
  const admin = {
    role: 'admin' as const,
    mosqueScope: 'all' as const,
    agencyName: 'الإدارة العامة',
    delegatedPermissions: [],
  };
  const makkahSup = {
    role: 'supervisor' as const,
    mosqueScope: 'المسجد الحرام' as const,
    agencyName: 'الإدارة العامة',
    delegatedPermissions: [],
  };
  const makkahOp = {
    role: 'operator' as const,
    mosqueScope: 'المسجد الحرام' as const,
    agencyName: 'الإدارة العامة',
    delegatedPermissions: [],
  };
  const agencyTawjih = {
    role: 'agency' as const,
    mosqueScope: 'المسجد الحرام' as const,
    agencyName: 'وكالة الشؤون التوجيهية والإرشادية',
    delegatedPermissions: [],
  };

  const oppTawjih = {
    mosque: 'المسجد الحرام' as const,
    agencyName: 'وكالة الشؤون التوجيهية والإرشادية',
    status: 'published' as const,
  };
  const oppClosed = { ...oppTawjih, status: 'closed' as const };
  const oppOtherAgency = { ...oppTawjih, agencyName: 'وكالة اللغات والترجمة' };

  assert.equal(canUserCancelOpportunity(agencyTawjih, oppTawjih), true);
  assert.equal(canUserCancelOpportunity(agencyTawjih, oppClosed), false);
  assert.equal(canUserCancelOpportunity(agencyTawjih, oppOtherAgency), false);
  assert.equal(canUserCancelOpportunity(makkahOp, oppTawjih), false);
  assert.equal(canUserCancelOpportunity(makkahSup, oppTawjih), true);

  assert.equal(canUserSubmitPermitCancellation(agencyTawjih, 'المسجد الحرام'), true);
  assert.equal(canUserSubmitPermitCancellation(agencyTawjih, 'المسجد النبوي'), false);

  assert.equal(canUserExecutePermitCancellation(agencyTawjih, 'المسجد الحرام'), false);
  assert.equal(canUserExecutePermitCancellation(makkahOp, 'المسجد الحرام'), false);
  assert.equal(canUserExecutePermitCancellation(makkahSup, 'المسجد الحرام'), true);
  assert.equal(canUserExecutePermitCancellation(makkahSup, 'المسجد النبوي'), false);
  assert.equal(canUserExecutePermitCancellation(admin, 'المسجد النبوي'), true);

  assert.equal(canUserManageBlacklist(admin), true);
  assert.equal(canUserManageBlacklist(makkahSup), false);
  assert.equal(canUserManageBlacklist(makkahOp), false);
  assert.equal(canUserManageBlacklist(agencyTawjih), false);

  const delegatedOp = {
    id: 10,
    role: 'operator' as const,
    mosqueScope: 'المسجد الحرام' as const,
    agencyName: 'فريق خدمة الوكالات',
    delegatedPermissions: ['review_opportunities' as const],
  };
  assert.equal(canUserExecutePermitCancellation(delegatedOp, 'المسجد الحرام'), true);
  assert.equal(canUserExecutePermitCancellation(delegatedOp, 'المسجد النبوي'), false);

  const returnedReq = {
    status: 'returned' as const,
    mosque: 'المسجد الحرام' as const,
    agencyName: 'وكالة الشؤون التوجيهية والإرشادية',
    requestedByUserId: 99,
  };
  assert.equal(canUserResubmitPermitCancellation({ ...agencyTawjih, id: 88 }, returnedReq), true);
  assert.equal(
    canUserResubmitPermitCancellation(
      { ...agencyTawjih, id: 88, agencyName: 'وكالة اللغات والترجمة' },
      returnedReq
    ),
    false
  );
  assert.equal(
    canUserResubmitPermitCancellation(
      { ...agencyTawjih, id: 88 },
      { ...returnedReq, status: 'pending_execution' }
    ),
    false
  );
});
