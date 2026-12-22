import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRH_AGENCIES,
  addSaudiWorkingDays,
  calculateShiftDurationMinutes,
  computeVolunteerDashboardStats,
  countSaudiWorkingDays,
  filterOpportunities,
  formatBlacklistAlertMessage,
  getClosingDeadlineStatus,
  parseTargetEntitiesList,
  participationsToN2Csv,
  serializeTargetEntitiesList,
  validateAdminReviewInput,
  validateClosingReportInput,
  MAX_CLOSING_PHOTO_DATA_URL_LENGTH,
  validateOpportunityCancellationReason,
  validateOpportunityInput,
  validateParticipationInput,
  validatePermitCancellationInput,
  validatePermitCancellationReturnNotes,
} from './volunteer';
import type {
  ClosingReport,
  OpportunityFormInput,
  VolunteerOpportunity,
  VolunteerParticipation,
  VolunteerProfile,
} from './types';

function makeValidOpportunityInput(overrides: Partial<OpportunityFormInput> = {}): OpportunityFormInput {
  return {
    title: 'إرشاد الزوار بالساحات الشرقية',
    description: 'توجيه وإرشاد المعتمرين والزوار في الساحات الشرقية للمسجد الحرام.',
    field: 'إرشاد وتوجيه',
    city: 'مكة المكرمة',
    mosque: 'المسجد الحرام',
    exactLocation: 'الساحة الشرقية - باب السلام',
    requestDate: '2026-11-16', // Monday
    publishDate: '2026-11-18', // 2 days before startDate (2026-11-20)
    startDate: '2026-11-20', // 4 days after requestDate (2026-11-16)
    endDate: '2026-11-25',
    shiftTimes: 'الفترة المسائية (04:00 م - 08:00 م)',
    shiftStartTime: '16:00',
    shiftEndTime: '20:00',
    volunteerTasks: 'استقبال الزوار وتوجيههم إلى المصليات والخدمات',
    volunteersNeeded: 20,
    genderRequirement: 'ذكور',
    ageGroup: '18 - 34 سنة',
    qualification: 'الثانوية العامة فأعلى',
    requiredSkills: 'مهارات التواصل واللباقة',
    requiresInterviews: false,
    agencyName: 'وكالة الشؤون التوجيهية والإرشادية',
    liaisonName: 'خالد الحربي',
    liaisonPhone: '0551234567',
    liaisonEmail: 'khalid@prh.gov.sa',
    approverName: 'عبدالعزيز الغامدي',
    approverSignature: 'معتمد إلكترونياً',
    ...overrides,
  };
}

test('addSaudiWorkingDays skips Friday and Saturday accurately', () => {
  // 2026-11-16 is Monday -> +2 working days = Wednesday 2026-11-18
  assert.equal(addSaudiWorkingDays('2026-11-16', 2), '2026-11-18');
  // 2026-11-19 is Thursday -> +1 working day = Sunday 2026-11-22 -> +2 = Monday 2026-11-23
  assert.equal(addSaudiWorkingDays('2026-11-19', 2), '2026-11-23');
  // 2026-11-20 is Friday -> +3 working days = Sunday(1), Monday(2), Tuesday(3) -> 2026-11-24
  assert.equal(addSaudiWorkingDays('2026-11-20', 3), '2026-11-24');
});

test('countSaudiWorkingDays counts Sun-Thu working days between ISO dates', () => {
  // Thu 2026-11-19 to Tue 2026-11-24 => Sun(22), Mon(23), Tue(24) = 3 working days
  assert.equal(countSaudiWorkingDays('2026-11-19', '2026-11-24'), 3);
  // Same or earlier date => 0
  assert.equal(countSaudiWorkingDays('2026-11-19', '2026-11-19'), 0);
});

test('validateOpportunityInput enforces N-1 2-working-day publish rule and field validations', () => {
  const valid = validateOpportunityInput(makeValidOpportunityInput({ requiredSkills: '' }));
  assert.equal(valid.valid, true);
  assert.equal(valid.normalized?.liaisonPhone, '0551234567');
  assert.equal(valid.normalized?.requiredSkills, '');

  // Start date less than 4 days from requestDate
  const tooEarlyStart = validateOpportunityInput(
    makeValidOpportunityInput({
      requestDate: '2026-11-16',
      publishDate: '2026-11-17',
      startDate: '2026-11-19', // only 3 days after requestDate
      endDate: '2026-11-25',
    })
  );
  assert.equal(tooEarlyStart.valid, false);
  assert.ok(tooEarlyStart.errors.startDate);

  // Publish date less than 2 calendar days before startDate
  const tooLatePublish = validateOpportunityInput(
    makeValidOpportunityInput({
      requestDate: '2026-11-16',
      publishDate: '2026-11-19', // only 1 day before 2026-11-20
      startDate: '2026-11-20',
      endDate: '2026-11-25',
    })
  );
  assert.equal(tooLatePublish.valid, false);
  assert.ok(tooLatePublish.errors.publishDate);

  // Publish date before requestDate
  const publishBeforeRequest = validateOpportunityInput(
    makeValidOpportunityInput({
      requestDate: '2026-11-16',
      publishDate: '2026-11-15',
      startDate: '2026-11-20',
      endDate: '2026-11-25',
    })
  );
  assert.equal(publishBeforeRequest.valid, false);
  assert.ok(publishBeforeRequest.errors.publishDate);

  const nonPrhEmail = validateOpportunityInput(
    makeValidOpportunityInput({
      liaisonEmail: 'khalid@gmail.com',
      liaisonPhone: '123',
    })
  );
  assert.equal(nonPrhEmail.valid, false);
  assert.ok(nonPrhEmail.errors.liaisonEmail);
  assert.ok(nonPrhEmail.errors.liaisonPhone);

  const emptyOtherField = validateOpportunityInput(
    makeValidOpportunityInput({ field: 'أخرى', shiftTimes: 'أخرى' })
  );
  assert.equal(emptyOtherField.valid, false);
  assert.ok(emptyOtherField.errors.field);
  assert.ok(emptyOtherField.errors.shiftTimes);

  const directAgencySubmission = validateOpportunityInput(
    makeValidOpportunityInput({
      approverName: '',
      approverSignature: '',
      targetEntities: 'فريق الدعم التقني من دراية، متطوعو جمعية سبل الخيرية، فريق الدعم التقني من دراية',
    })
  );
  assert.equal(directAgencySubmission.valid, true);
  assert.equal(directAgencySubmission.normalized?.approverName, '');
  assert.equal(
    directAgencySubmission.normalized?.targetEntities,
    'فريق الدعم التقني من دراية، متطوعو جمعية سبل الخيرية'
  );
  assert.deepEqual(parseTargetEntitiesList('فريق أ, فريق ب، فريق أ'), ['فريق أ', 'فريق ب']);
  assert.equal(
    serializeTargetEntitiesList(['فريق الدعم التقني من دراية', 'متطوعو جمعية سبل الخيرية']),
    'فريق الدعم التقني من دراية، متطوعو جمعية سبل الخيرية'
  );
});

test('validateAdminReviewInput requires deficiency notes when returned and dates when approved', () => {
  const returnedMissingNotes = validateAdminReviewInput({
    status: 'returned',
    adminReceivedAt: '',
    deficiencyNotes: '',
    platformLaunchDate: '',
    adminCoordinator: 'منسق الإدارة',
  });
  assert.equal(returnedMissingNotes.valid, false);
  assert.ok(returnedMissingNotes.errors.deficiencyNotes);

  const validPublish = validateAdminReviewInput({
    status: 'published',
    adminReceivedAt: '2026-11-16',
    deficiencyNotes: '',
    platformLaunchDate: '2026-11-18',
    adminCoordinator: 'عبدالعزيز الغامدي',
  });
  assert.equal(validPublish.valid, true);
});

test('validateParticipationInput validates N-2 volunteer hours and normalizes ID number', () => {
  const valid = validateParticipationInput({
    opportunityId: 1,
    volunteerName: 'سعد بن محمد العتيبي',
    idNumber: ' 1098234511 ',
    volunteeringField: 'إرشاد وتوجيه',
    ageGroup: '25 - 34 سنة',
    gender: 'ذكر',
    tasks: 'توجيه الزوار في الممرات',
    startDate: '2026-11-10',
    endDate: '2026-11-14',
    hoursCount: 18.5,
    notes: 'التزام تام',
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.normalized?.idNumber, '1098234511');
  assert.equal(valid.normalized?.hoursCount, 18.5);

  const invalidElevenDigitId = validateParticipationInput({
    opportunityId: 1,
    volunteerName: 'أحمد علي',
    idNumber: '10982345112',
    volunteeringField: 'إرشاد وتوجيه',
    ageGroup: '25 - 34 سنة',
    gender: 'ذكر',
    tasks: 'مهمة',
    startDate: '2026-11-10',
    endDate: '2026-11-14',
    hoursCount: 8,
    notes: '',
  });
  assert.equal(invalidElevenDigitId.valid, false);
  assert.ok(invalidElevenDigitId.errors.idNumber);

  const invalidHours = validateParticipationInput({
    opportunityId: 1,
    volunteerName: 'أحمد علي',
    idNumber: '١٠٩٨٢٣٤٥١١',
    volunteeringField: 'إرشاد وتوجيه',
    ageGroup: '25 - 34 سنة',
    gender: 'ذكر',
    tasks: 'مهمة',
    startDate: '2026-11-10',
    endDate: '2026-11-14',
    hoursCount: 0,
    notes: '',
  });
  assert.equal(invalidHours.valid, false);
  assert.ok(invalidHours.errors.hoursCount);
  assert.equal(invalidHours.errors.idNumber, undefined);
});

test('validateClosingReportInput enforces mandatory beneficiaries, 1-4 photos, and forced close status', () => {
  const samplePhoto = { id: 'p1', dataUrl: 'data:image/png;base64,AAAA', caption: 'صورة' };
  const valid = validateClosingReportInput({
    opportunityId: 1,
    referenceNumber: 'PRH-1448-01',
    reportDate: '2026-11-16',
    attachmentsNote: 'كشف الساعات ن-2',
    participatingVolunteersCount: 12,
    totalVolunteerHours: 180,
    beneficiariesCount: 3500,
    achievement1: 'إرشاد أكثر من 3500 زائر بالساحات الشرقية',
    achievement2: 'تنظيم تدفق المصلين خلال أوقات الذروة',
    achievement3: '',
    overallRating: 'ممتاز',
    distinguishedVolunteers: 'سعد العتيبي',
    challenges: 'ازدحام وقت صلاة العشاء',
    suggestions: 'زيادة عدد المتطوعين يوم الجمعة',
    fieldPhotos: [samplePhoto, samplePhoto, samplePhoto, samplePhoto, samplePhoto],
    endorserName: 'د. ناصر الشهري',
    endorserTitle: 'مدير الوكالة',
    endorserSignature: 'معتمد',
    endorserDate: '2026-11-16',
    markOpportunityClosed: false,
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.normalized?.fieldPhotos.length, 4);
  assert.equal(valid.normalized?.markOpportunityClosed, true);

  const missingRequired = validateClosingReportInput({
    opportunityId: 1,
    referenceNumber: '',
    reportDate: '2026-11-16',
    attachmentsNote: '',
    participatingVolunteersCount: 5,
    totalVolunteerHours: 40,
    beneficiariesCount: null,
    achievement1: '',
    achievement2: '',
    achievement3: '',
    overallRating: 'ممتاز',
    distinguishedVolunteers: '',
    challenges: '',
    suggestions: '',
    fieldPhotos: [],
    endorserName: '',
    endorserTitle: '',
    endorserSignature: '',
    endorserDate: '2026-11-16',
  });
  assert.equal(missingRequired.valid, false);
  assert.ok(missingRequired.errors.beneficiariesCount);
  assert.ok(missingRequired.errors.fieldPhotos);
  assert.ok(missingRequired.errors.achievement1);
  assert.ok(missingRequired.errors.endorserName);
});

test('getClosingDeadlineStatus enforces 3-working-day closing deadline rule', () => {
  assert.equal(getClosingDeadlineStatus('2026-11-10', true, '2026-11-25').state, 'submitted');
  assert.equal(getClosingDeadlineStatus('2026-11-20', false, '2026-11-16').state, 'upcoming');
  // Ended Thu 2026-11-12, reference Sun 2026-11-15 -> 1 working day => due_soon
  assert.equal(getClosingDeadlineStatus('2026-11-12', false, '2026-11-15').state, 'due_soon');
  // Ended Mon 2026-11-09, reference Sun 2026-11-15 -> Tue(1), Wed(2), Thu(3), Sun(4) => overdue
  assert.equal(getClosingDeadlineStatus('2026-11-09', false, '2026-11-15').state, 'overdue');
});

test('participationsToN2Csv emits UTF-8 BOM and all N-2 columns', () => {
  const sampleRow: VolunteerParticipation = {
    id: 1,
    opportunityId: 1,
    opportunityTitle: 'إرشاد الزوار',
    agencyName: 'وكالة الإرشاد',
    mosque: 'المسجد الحرام',
    volunteerId: 10,
    volunteerName: 'فهد القحطاني',
    idNumber: '1044556677',
    volunteeringField: 'إرشاد وتوجيه',
    ageGroup: '25 - 34 سنة',
    gender: 'ذكر',
    tasks: 'توجيه المصلين',
    startDate: '2026-11-01',
    endDate: '2026-11-05',
    hoursCount: 24,
    notes: 'متميز',
    recordedByUserId: 1,
    recordedByUsername: 'admin',
    createdAt: '2026-11-05T10:00:00.000Z',
    updatedAt: '2026-11-05T10:00:00.000Z',
  };
  const csv = participationsToN2Csv([sampleRow]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('اسم المتطوع,رقم الهوية,مجال التطوع'));
  assert.ok(csv.includes('فهد القحطاني,1044556677,إرشاد وتوجيه'));
});

test('computeVolunteerDashboardStats and filterOpportunities summarize metrics accurately', () => {
  const opps: VolunteerOpportunity[] = [
    {
      ...makeValidOpportunityInput({ mosque: 'المسجد الحرام', field: 'إرشاد وتوجيه' }),
      id: 1,
      status: 'closed',
      adminReceivedAt: '2026-11-01',
      deficiencyNotes: '',
      platformLaunchDate: '2026-11-02',
      adminCoordinator: 'admin',
      createdByUserId: 1,
      createdByUsername: 'admin',
      createdAt: '2026-11-01T08:00:00.000Z',
      updatedByUserId: 1,
      updatedByUsername: 'admin',
      updatedAt: '2026-11-10T08:00:00.000Z',
      registeredVolunteersCount: 1,
      totalRecordedHours: 20,
      hasClosingReport: true,
      closingDeadlineState: 'submitted',
      workingDaysSinceEnd: 0,
      screeningFinalizedAt: '',
      screeningFinalizedBy: '',
      applicantsCount: 0,
      acceptedApplicantsCount: 0,
    },
    {
      ...makeValidOpportunityInput({ mosque: 'المسجد النبوي', field: 'ترجمة ولغات', endDate: '2026-11-05' }),
      id: 2,
      status: 'published',
      adminReceivedAt: '2026-11-01',
      deficiencyNotes: '',
      platformLaunchDate: '2026-11-02',
      adminCoordinator: 'admin',
      createdByUserId: 2,
      createdByUsername: 'khalid.harbi',
      createdAt: '2026-11-01T08:00:00.000Z',
      updatedByUserId: 2,
      updatedByUsername: 'khalid.harbi',
      updatedAt: '2026-11-05T08:00:00.000Z',
      registeredVolunteersCount: 1,
      totalRecordedHours: 15,
      hasClosingReport: false,
      closingDeadlineState: 'overdue',
      workingDaysSinceEnd: 6,
      screeningFinalizedAt: '',
      screeningFinalizedBy: '',
      applicantsCount: 0,
      acceptedApplicantsCount: 0,
    },
  ];

  const participations: VolunteerParticipation[] = [
    {
      id: 1,
      opportunityId: 1,
      opportunityTitle: opps[0].title,
      agencyName: opps[0].agencyName,
      mosque: 'المسجد الحرام',
      volunteerId: 1,
      volunteerName: 'أحمد',
      idNumber: '1011223344',
      volunteeringField: 'إرشاد وتوجيه',
      ageGroup: '25 - 34 سنة',
      gender: 'ذكر',
      tasks: 'إرشاد',
      startDate: '2026-11-01',
      endDate: '2026-11-04',
      hoursCount: 20,
      notes: '',
      recordedByUserId: 1,
      recordedByUsername: 'admin',
      createdAt: '2026-11-04T10:00:00.000Z',
      updatedAt: '2026-11-04T10:00:00.000Z',
    },
  ];

  const volunteers: VolunteerProfile[] = [
    {
      id: 1,
      idNumber: '1011223344',
      fullName: 'أحمد',
      gender: 'ذكر',
      ageGroup: '25 - 34 سنة',
      nationality: 'سعودي',
      phone: '0550000001',
      qualification: 'بكالوريوس',
      totalHours: 20,
      participationsCount: 1,
      lastField: 'إرشاد وتوجيه',
      createdAt: '2026-11-01T08:00:00.000Z',
      updatedAt: '2026-11-04T10:00:00.000Z',
    },
  ];

  const reports: ClosingReport[] = [
    {
      id: 1,
      opportunityId: 1,
      referenceNumber: 'R-01',
      reportDate: '2026-11-10',
      attachmentsNote: '',
      participatingVolunteersCount: 1,
      totalVolunteerHours: 20,
      beneficiariesCount: 500,
      achievement1: 'إنجاز',
      achievement2: '',
      achievement3: '',
      overallRating: 'ممتاز',
      distinguishedVolunteers: '',
      challenges: '',
      suggestions: '',
      fieldPhotos: [],
      endorserName: 'مسؤول',
      endorserTitle: 'مدير',
      endorserSignature: 'توقيع',
      endorserDate: '2026-11-10',
      agencyName: opps[0].agencyName,
      opportunityTitle: opps[0].title,
      mosque: 'المسجد الحرام',
      exactLocation: opps[0].exactLocation,
      startDate: opps[0].startDate,
      endDate: opps[0].endDate,
      liaisonName: opps[0].liaisonName,
      submittedByUserId: 1,
      submittedByUsername: 'admin',
      createdAt: '2026-11-10T10:00:00.000Z',
      updatedAt: '2026-11-10T10:00:00.000Z',
    },
  ];

  opps[0].acceptedApplicantsCount = 4;
  opps[1].acceptedApplicantsCount = 7;

  participations.push(
    {
      ...participations[0],
      id: 2,
      opportunityId: 2,
      mosque: 'المسجد النبوي',
      startDate: '2026-11-10',
      endDate: '2026-11-15',
      hoursCount: 15,
    },
    {
      ...participations[0],
      id: 3,
      opportunityId: 1,
      mosque: 'المسجد الحرام',
      startDate: '2026-10-10',
      endDate: '2026-10-14',
      hoursCount: 30,
    }
  );

  const stats = computeVolunteerDashboardStats(opps, participations, volunteers, reports, '2026-11-16');
  assert.equal(stats.totalOpportunities, 2);
  assert.equal(stats.closedCount, 1);
  assert.equal(stats.publishedCount, 1);
  assert.equal(stats.overdueClosingReportsCount, 1);
  assert.equal(stats.totalVolunteerHours, 65);
  assert.equal(stats.totalBeneficiaries, 500);

  assert.equal(stats.currentMonthKey, '2026-11');
  assert.deepEqual(stats.activeOpportunities, { total: 1, makkah: 0, madinah: 1 });
  assert.deepEqual(stats.acceptedVolunteers, { total: 11, makkah: 4, madinah: 7 });
  assert.deepEqual(stats.monthlyCompletedHours, { total: 35, makkah: 20, madinah: 15 });
  // Participation #1 and #3 share the same idNumber in المسجد الحرام -> 1 unique Makkah, #2 is in المسجد النبوي -> 1 unique Madinah
  assert.deepEqual(stats.volunteerMosqueDistribution, { total: 2, makkah: 1, madinah: 1 });

  opps[0].targetEntities = 'فريق الدعم التقني من دراية';

  const nabawiOnly = filterOpportunities(opps, {
    search: '',
    mosque: 'المسجد النبوي',
    status: 'all',
    field: '',
  });
  assert.equal(nabawiOnly.length, 1);
  assert.equal(nabawiOnly[0].id, 2);

  const byPartnerTeam = filterOpportunities(opps, {
    search: 'دراية',
    mosque: 'all',
    status: 'all',
    field: '',
  });
  assert.equal(byPartnerTeam.length, 1);
  assert.equal(byPartnerTeam[0].id, 1);
});

test('enforces max 4-hour daily shift rule, supports midnight crossover, and validates agency/cancellation/blacklist helpers', () => {
  assert.ok(PRH_AGENCIES.length >= 5);
  assert.equal(calculateShiftDurationMinutes('16:00', '20:00'), 240);
  assert.equal(calculateShiftDurationMinutes('20:00', '00:00'), 240);
  assert.equal(calculateShiftDurationMinutes('16:00', '22:00'), 360);

  // Valid midnight wrap shift (exactly 4 hours)
  const validMidnight = validateOpportunityInput(
    makeValidOpportunityInput({
      shiftTimes: 'فترة العشاء (08:00 م - 12:00 ص)',
      shiftStartTime: '20:00',
      shiftEndTime: '00:00',
    })
  );
  assert.equal(validMidnight.valid, true);

  // Reject explicit >4h shift
  const over4hExplicit = validateOpportunityInput(
    makeValidOpportunityInput({
      shiftTimes: 'وردية مخصصة (04:00 م - 10:00 م)',
      shiftStartTime: '16:00',
      shiftEndTime: '22:00',
    })
  );
  assert.equal(over4hExplicit.valid, false);
  assert.ok(over4hExplicit.errors.shiftEndTime);
  assert.ok(over4hExplicit.errors.shiftTimes);

  // Reject >4h embedded in shiftTimes string even without explicit shiftStartTime/shiftEndTime
  const over4hParsedText = validateOpportunityInput(
    makeValidOpportunityInput({
      shiftTimes: 'الفترة المسائية 4:00 م - 10:00 م',
      shiftStartTime: '',
      shiftEndTime: '',
    })
  );
  assert.equal(over4hParsedText.valid, false);
  assert.ok(over4hParsedText.errors.shiftTimes);

  // Opportunity cancellation reason validation
  assert.equal(validateOpportunityCancellationReason('سبب').valid, false);
  assert.equal(
    validateOpportunityCancellationReason('تأجيل الفعالية من قِبل الوكالة المنظمة').valid,
    true
  );

  // Multi-volunteer permit cancellation validation
  const invalidPermit = validatePermitCancellationInput({
    agencyName: PRH_AGENCIES[0],
    mosque: 'المسجد الحرام',
    opportunityId: null,
    opportunityOrEntityName: 'مبادرة سبل',
    volunteers: [
      { volunteerName: 'فهد القحطاني', idNumber: '1044556677' },
      { volunteerName: 'فهد القحطاني', idNumber: '1044556677' },
    ],
    reason: 'تكرار الغياب عن الورديات دون عذر',
  });
  assert.equal(invalidPermit.valid, false);
  assert.match(invalidPermit.error ?? '', /تكرار/);

  const validPermit = validatePermitCancellationInput({
    agencyName: PRH_AGENCIES[0],
    mosque: 'المسجد الحرام',
    opportunityId: 3,
    opportunityOrEntityName: 'إرشاد السائلين - جمعية سبل',
    volunteers: [
      { volunteerName: 'فهد القحطاني', idNumber: '1044556677' },
      { volunteerName: 'سارة الغامدي', idNumber: '١٠٩٩٨٨٧٧٦٦' },
    ],
    reason: 'عدم الالتزام بالضوابط الميدانية وتكرار الغياب',
  });
  assert.equal(validPermit.valid, true);
  assert.equal(validPermit.normalized?.volunteers[1].idNumber, '1099887766');

  const formattedAlert = formatBlacklistAlertMessage({
    reason: 'تكرار الغياب دون عذر',
    cancelledDate: '2026-11-20',
    agencyName: 'وكالة الشؤون التوجيهية والإرشادية',
    opportunityOrEntityName: 'إرشاد السائلين',
  });
  assert.equal(
    formattedAlert,
    'هذا المتطوع موجود في قائمة المحظورين، بسبب: تكرار الغياب دون عذر، بتاريخ: 2026-11-20، بناءً على طلب من: وكالة الشؤون التوجيهية والإرشادية (إرشاد السائلين)'
  );

  // Return notes validation
  assert.equal(validatePermitCancellationReturnNotes('').valid, false);
  assert.equal(validatePermitCancellationReturnNotes('ناقص').valid, false);
  const validReturnNote = validatePermitCancellationReturnNotes(
    '  يرجى توضيح رقم الفرصة وتحديد سبب الإلغاء بدقة  '
  );
  assert.equal(validReturnNote.valid, true);
  assert.equal(
    validReturnNote.normalized,
    'يرجى توضيح رقم الفرصة وتحديد سبب الإلغاء بدقة'
  );
});

test('validateClosingReportInput rejects oversized or non-image field photos', () => {
  const base = {
    opportunityId: 1,
    referenceNumber: 'PRH-1448-02',
    reportDate: '2026-11-16',
    attachmentsNote: '',
    participatingVolunteersCount: 5,
    totalVolunteerHours: 20,
    beneficiariesCount: 100,
    achievement1: 'إنجاز أول',
    achievement2: 'إنجاز ثانٍ',
    achievement3: '',
    overallRating: 'ممتاز' as const,
    distinguishedVolunteers: '',
    challenges: '',
    suggestions: '',
    endorserName: 'مسؤول',
    endorserTitle: 'مدير',
    endorserSignature: 'معتمد',
    endorserDate: '2026-11-16',
    markOpportunityClosed: true,
  };
  const jpeg = { id: 'p1', dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', caption: '' };
  assert.equal(validateClosingReportInput({ ...base, fieldPhotos: [jpeg] }).valid, true);

  const oversized = {
    ...jpeg,
    dataUrl: 'data:image/jpeg;base64,' + 'A'.repeat(MAX_CLOSING_PHOTO_DATA_URL_LENGTH),
  };
  const tooBig = validateClosingReportInput({ ...base, fieldPhotos: [jpeg, oversized] });
  assert.equal(tooBig.valid, false);
  assert.ok(tooBig.errors.fieldPhotos);

  for (const dataUrl of [
    'data:text/html;base64,PHNjcmlwdD4=',
    'data:image/svg+xml;base64,PHN2Zz4=',
    'javascript:alert(1)',
    'data:image/png;base64,not base64!',
  ]) {
    const bad = validateClosingReportInput({ ...base, fieldPhotos: [{ ...jpeg, dataUrl }] });
    assert.equal(bad.valid, false, dataUrl);
    assert.ok(bad.errors.fieldPhotos, dataUrl);
  }
});
