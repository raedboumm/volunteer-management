import { getTodayIsoDate, isValidIsoDate, normalizeIdNumber } from './registry.ts';
import type {
  BlacklistEntry,
  BreakdownStatItem,
  ClosingDeadlineState,
  ClosingReport,
  ClosingReportFormInput,
  MosqueType,
  OpportunityAdminReviewInput,
  OpportunityFilterCriteria,
  OpportunityFormInput,
  OpportunityStatus,
  ParticipationFilterCriteria,
  ParticipationFormInput,
  PerformanceRating,
  PermitCancellationFormInput,
  PermitCancellationRequest,
  PermitCancellationVolunteerItem,
  VolunteerDashboardStats,
  VolunteerOpportunity,
  VolunteerParticipation,
  VolunteerProfile,
} from './types.ts';

export const VOLUNTEER_FIELDS = [
  'إرشاد وتوجيه',
  'خدمة ضيوف الرحمن',
  'ديني وتوعوي',
  'ترجمة ولغات',
  'كبار السن وذوي الإعاقة',
  'تنظيمي ولوجستي',
  'إعلامي وتقني',
  'صحي وإسعافي',
] as const;

export const OTHER_OPTION = 'أخرى' as const;

export const MAX_SHIFT_HOURS = 4;
export const MAX_SHIFT_MINUTES = MAX_SHIFT_HOURS * 60;
export const MIN_REQUEST_BEFORE_START_DAYS = 4;
export const MIN_PUBLISH_BEFORE_START_DAYS = 2;

export const WORK_SHIFT_PRESET_TIMES: ReadonlyArray<{
  label: string;
  startTime: string;
  endTime: string;
}> = [
  {
    label: 'فترة الفجر (04:00 ص - 08:00 ص)',
    startTime: '04:00',
    endTime: '08:00',
  },
  {
    label: 'الفترة الصباحية (08:00 ص - 12:00 م)',
    startTime: '08:00',
    endTime: '12:00',
  },
  {
    label: 'فترة الظهر (12:00 م - 04:00 م)',
    startTime: '12:00',
    endTime: '16:00',
  },
  {
    label: 'فترة العصر والمغرب (03:30 م - 07:30 م)',
    startTime: '15:30',
    endTime: '19:30',
  },
  {
    label: 'الفترة المسائية (04:00 م - 08:00 م)',
    startTime: '16:00',
    endTime: '20:00',
  },
  {
    label: 'فترة العشاء (08:00 م - 12:00 ص)',
    startTime: '20:00',
    endTime: '00:00',
  },
];

export const WORK_SHIFT_OPTIONS = WORK_SHIFT_PRESET_TIMES.map((p) => p.label);

export const MAKKAH_WORK_LOCATIONS = [
  'الساحة الشرقية - باب السلام',
  'الساحة الشرقية - باب السلام والممرات المؤدية للمسعى',
  'المسعى والمطاف - التوسعة السعودية الثالثة',
  'التوسعة السعودية الثالثة - البوابات الرئيسية',
  'صحن المطاف والأروقة المحيطة',
  'الساحة الشمالية - باب الملك فهد',
  'الساحة الغربية - باب الملك عبدالعزيز',
  'الساحة الجنوبية والمصليات المهيأة',
] as const;

export const MADINAH_WORK_LOCATIONS = [
  'الساحة الشمالية وبوابة 25 - المسارات المهيأة',
  'الروضة الشريفة والمصليات النسائية',
  'الساحة الشرقية - باب السلام',
  'الساحة الغربية - مراكز استقبال الزوار',
  'الساحة الجنوبية - نقاط العربات وكبار السن',
  'التوسعة الشرقية والشمالية بالمسجد النبوي',
] as const;

export const PRH_AGENCIES = [
  'وكالة الشؤون التوجيهية والإرشادية',
  'وكالة الشؤون الدينية والتوعوية',
  'وكالة شؤون المسجد النبوي',
  'وكالة الشؤون العلمية والتوجيهية بالمسجد النبوي',
  'وكالة الشؤون التطوعية وخدمة ضيوف الرحمن',
  'وكالة المسجد النبوي للشؤون التطوعية',
  'وكالة اللغات والترجمة',
  'وكالة العلاقات العامة والإعلام',
  'الإدارة العامة للعمل التطوعي والمسؤولية المجتمعية',
] as const;

export const PARTNER_TEAMS_AND_ENTITIES = [
  'فريق الدعم التقني من دراية',
  'متطوعو جمعية سبل الخيرية',
  'فريق إرشاد ودلالة الزوار',
  'فريق التنظيم الميداني وإدارة الحشود',
  'فريق الإسعاف والاستجابة السريعة',
] as const;

export function parseTargetEntitiesList(raw?: string | null): string[] {
  if (!raw) return [];
  const parts = String(raw)
    .split(/[،,]/)
    .map((item) => item.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const part of parts) {
    if (!out.includes(part)) {
      out.push(part);
    }
  }
  return out;
}

export function serializeTargetEntitiesList(items: readonly string[]): string {
  const unique = parseTargetEntitiesList(items.join('، '));
  return unique.join('، ').slice(0, 400);
}

export const MAX_CLOSING_PHOTOS = 4;
/** Max length of one photo's data URL (~1.5 MB image). The client sends ~1000px JPEGs well under this. */
export const MAX_CLOSING_PHOTO_DATA_URL_LENGTH = 2_000_000;
const CLOSING_PHOTO_DATA_URL_PATTERN = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export const AGE_GROUPS = [
  '18 - 24 سنة',
  '25 - 34 سنة',
  '35 - 44 سنة',
  '45 - 54 سنة',
  '55 سنة فأكثر',
  'الجميع (18 سنة فأكثر)',
] as const;

export const MOSQUE_OPTIONS: readonly MosqueType[] = ['المسجد الحرام', 'المسجد النبوي'];

export const OPPORTUNITY_STATUS_LABELS: Record<OpportunityStatus, string> = {
  pending: 'قيد المراجعة',
  completed: 'مكتمل ومعتمد',
  returned: 'أُعيد للنواقص',
  published: 'مطلقة على المنصة',
  closed: 'مغلقة ومنجزة',
  cancelled: 'ملغاة',
};

export const PERFORMANCE_RATINGS: readonly PerformanceRating[] = [
  'ممتاز',
  'جيد جدًا',
  'جيد',
  'يحتاج تحسين',
];

const PRH_EMAIL_PATTERN = /^[^\s@]+@prh\.gov\.sa$/i;
const PHONE_PATTERN = /^(05\d{8}|\+?9665\d{8}|01\d{7,8})$/;
const STRICT_TEN_DIGIT_ID_PATTERN = /^\d{10}$/;

const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

/**
 * Normalizes a volunteer/applicant national or resident ID number by converting
 * Arabic-Indic / Persian numerals to ASCII digits and stripping whitespace.
 */
export function normalizeStrictTenDigitId(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  let str = String(raw).trim();
  let normalized = '';
  for (const ch of str) {
    const arIdx = ARABIC_INDIC_DIGITS.indexOf(ch);
    if (arIdx !== -1) {
      normalized += String(arIdx);
      continue;
    }
    const faIdx = PERSIAN_DIGITS.indexOf(ch);
    if (faIdx !== -1) {
      normalized += String(faIdx);
      continue;
    }
    if (!/\s/.test(ch)) {
      normalized += ch;
    }
  }
  return normalized;
}

export function isValidStrictTenDigitId(raw: unknown): boolean {
  return STRICT_TEN_DIGIT_ID_PATTERN.test(normalizeStrictTenDigitId(raw));
}

/**
 * Saudi workweek: Sunday (0) through Thursday (4). Friday (5) & Saturday (6) are weekend.
 */
export function isSaudiWorkingDay(utcDate: Date): boolean {
  const day = utcDate.getUTCDay();
  return day >= 0 && day <= 4;
}

export function diffCalendarDays(fromIso: string, toIso: string): number {
  if (!isValidIsoDate(fromIso) || !isValidIsoDate(toIso)) return Number.NaN;
  const [fy, fm, fd] = fromIso.split('-').map(Number);
  const [ty, tm, td] = toIso.split('-').map(Number);
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((toUtc - fromUtc) / 86_400_000);
}

export function addCalendarDays(isoDate: string, days: number): string {
  if (!isValidIsoDate(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const cursor = new Date(Date.UTC(y, m - 1, d + Math.trunc(days)));
  const yyyy = cursor.getUTCFullYear();
  const mm = String(cursor.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(cursor.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function isValidTime24(value: string): boolean {
  return /^([01]\d|2[0-3]):([0-5]\d)$/.test(value.trim());
}

export function time24ToMinutes(value: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function calculateShiftDurationMinutes(startTime: string, endTime: string): number | null {
  const start = time24ToMinutes(startTime);
  const end = time24ToMinutes(endTime);
  if (start === null || end === null) return null;
  if (start === end) return 0;
  // Support midnight crossover such as 20:00 -> 00:00 (240 min) or 21:00 -> 01:00 (240 min)
  if (end < start) {
    return 1440 - start + end;
  }
  return end - start;
}

export function formatTime24ToArabic12(time24: string): string {
  const mins = time24ToMinutes(time24);
  if (mins === null) return time24;
  const h24 = Math.floor(mins / 60);
  const mm = String(mins % 60).padStart(2, '0');
  const period = h24 >= 12 ? 'م' : 'ص';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, '0')}:${mm} ${period}`;
}

export function formatShiftRangeLabel(startTime: string, endTime: string): string {
  return `وردية مخصصة (${formatTime24ToArabic12(startTime)} - ${formatTime24ToArabic12(endTime)})`;
}

function parseArabicOr24HourToken(hourStr: string, minStr: string, suffix?: string): string | null {
  let h = Number(hourStr);
  const m = Number(minStr);
  if (!Number.isInteger(h) || !Number.isInteger(m) || m < 0 || m > 59 || h < 0 || h > 23) {
    return null;
  }
  if (suffix) {
    const cleanSuffix = suffix.trim().toLowerCase();
    if (cleanSuffix === 'م' || cleanSuffix === 'pm') {
      if (h < 12) h += 12;
    } else if (cleanSuffix === 'ص' || cleanSuffix === 'am') {
      if (h === 12) h = 0;
    }
  }
  if (h > 23) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function extractTimeRangesFromShiftText(
  shiftText: string
): Array<{ startTime: string; endTime: string; durationMinutes: number }> {
  const normalized = shiftText
    .replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC_DIGITS.indexOf(d)))
    .replace(/[–—]/g, '-');
  const regex =
    /(\d{1,2}):(\d{2})\s*(ص|م|am|pm)?\s*(?:-|إلى|الى|to)\s*(\d{1,2}):(\d{2})\s*(ص|م|am|pm)?/gi;
  const results: Array<{ startTime: string; endTime: string; durationMinutes: number }> = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(normalized)) !== null) {
    const startTime = parseArabicOr24HourToken(match[1], match[2], match[3]);
    const endTime = parseArabicOr24HourToken(match[4], match[5], match[6]);
    if (startTime && endTime) {
      const durationMinutes = calculateShiftDurationMinutes(startTime, endTime);
      if (durationMinutes !== null) {
        results.push({ startTime, endTime, durationMinutes });
      }
    }
  }
  return results;
}

export function addSaudiWorkingDays(isoDate: string, workingDays: number): string {
  if (!isValidIsoDate(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const cursor = new Date(Date.UTC(y, m - 1, d));
  let remaining = Math.max(0, Math.floor(workingDays));
  while (remaining > 0) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    if (isSaudiWorkingDay(cursor)) {
      remaining -= 1;
    }
  }
  const yyyy = cursor.getUTCFullYear();
  const mm = String(cursor.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(cursor.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function countSaudiWorkingDays(fromIso: string, toIso: string): number {
  if (!isValidIsoDate(fromIso) || !isValidIsoDate(toIso) || toIso <= fromIso) {
    return 0;
  }
  const [fy, fm, fd] = fromIso.split('-').map(Number);
  const [ty, tm, td] = toIso.split('-').map(Number);
  const cursor = new Date(Date.UTC(fy, fm - 1, fd));
  const end = new Date(Date.UTC(ty, tm - 1, td));
  let count = 0;
  while (cursor < end) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    if (isSaudiWorkingDay(cursor)) {
      count += 1;
    }
  }
  return count;
}

export function getClosingDeadlineStatus(
  endDate: string,
  hasClosingReport: boolean,
  referenceDate: string = getTodayIsoDate()
): { state: ClosingDeadlineState; workingDaysSinceEnd: number } {
  if (hasClosingReport) {
    return {
      state: 'submitted',
      workingDaysSinceEnd: countSaudiWorkingDays(endDate, referenceDate),
    };
  }
  if (!isValidIsoDate(endDate) || referenceDate <= endDate) {
    return { state: 'upcoming', workingDaysSinceEnd: 0 };
  }
  const workingDaysSinceEnd = countSaudiWorkingDays(endDate, referenceDate);
  if (workingDaysSinceEnd <= 3) {
    return { state: 'due_soon', workingDaysSinceEnd };
  }
  return { state: 'overdue', workingDaysSinceEnd };
}

export function validateOpportunityInput(input: OpportunityFormInput): {
  valid: boolean;
  errors: Partial<Record<keyof OpportunityFormInput, string>>;
  normalized?: OpportunityFormInput;
} {
  const errors: Partial<Record<keyof OpportunityFormInput, string>> = {};

  const title = (input.title ?? '').trim();
  const description = (input.description ?? '').trim();
  const field = (input.field ?? '').trim();
  const city = (input.city ?? '').trim();
  const mosque = input.mosque;
  const exactLocation = (input.exactLocation ?? '').trim();
  const publishDate = (input.publishDate ?? '').trim();
  const startDate = (input.startDate ?? '').trim();
  const endDate = (input.endDate ?? '').trim();
  const shiftTimes = (input.shiftTimes ?? '').trim();
  let shiftStartTime = (input.shiftStartTime ?? '').trim();
  let shiftEndTime = (input.shiftEndTime ?? '').trim();
  const volunteerTasks = (input.volunteerTasks ?? '').trim();
  const volunteersNeeded = Number(input.volunteersNeeded);
  const genderRequirement = input.genderRequirement;
  const ageGroup = (input.ageGroup ?? '').trim();
  const qualification = (input.qualification ?? '').trim();
  const requiredSkills = (input.requiredSkills ?? '').trim();
  const requiresInterviews = Boolean(input.requiresInterviews);
  const agencyName = (input.agencyName ?? '').trim();
  const targetEntities = serializeTargetEntitiesList(
    parseTargetEntitiesList(input.targetEntities ?? '')
  );
  const liaisonName = (input.liaisonName ?? '').trim();
  const liaisonPhone = (input.liaisonPhone ?? '').trim().replace(/\s+/g, '');
  const liaisonEmail = (input.liaisonEmail ?? '').trim();
  const approverName = (input.approverName ?? '').trim();
  const approverSignature = (input.approverSignature ?? '').trim();
  const requestDate = (input.requestDate ?? '').trim();

  if (title.length < 3) errors.title = 'مسمى الفرصة مطلوب (3 أحرف على الأقل).';
  if (description.length < 10) errors.description = 'وصف الفرصة مطلوب (10 أحرف على الأقل).';
  if (!field || field === OTHER_OPTION) {
    errors.field = 'يرجى تحديد أو كتابة مجال الفرصة التطوعية.';
  }
  if (!city) errors.city = 'المدينة مطلوبة.';
  if (mosque !== 'المسجد الحرام' && mosque !== 'المسجد النبوي') {
    errors.mosque = 'يجب تحديد الحرم (المسجد الحرام أو المسجد النبوي).';
  }
  if (!exactLocation) errors.exactLocation = 'موقع العمل تحديداً مطلوب (اختر موقعاً واحداً على الأقل).';

  const parsedRanges = shiftTimes ? extractTimeRangesFromShiftText(shiftTimes) : [];
  if (!shiftStartTime && !shiftEndTime && parsedRanges.length === 1) {
    shiftStartTime = parsedRanges[0].startTime;
    shiftEndTime = parsedRanges[0].endTime;
  }

  if (!shiftTimes || shiftTimes === OTHER_OPTION) {
    errors.shiftTimes = 'أوقات العمل أو الوردية اليومية مطلوبة.';
  } else if (shiftStartTime || shiftEndTime) {
    if (!isValidTime24(shiftStartTime)) {
      errors.shiftStartTime = 'وقت بداية الوردية غير صالح.';
    } else if (!isValidTime24(shiftEndTime)) {
      errors.shiftEndTime = 'وقت نهاية الوردية غير صالح.';
    } else {
      const durationMinutes = calculateShiftDurationMinutes(shiftStartTime, shiftEndTime);
      if (durationMinutes === null || durationMinutes <= 0) {
        errors.shiftEndTime = 'يجب أن يختلف وقت نهاية الوردية عن وقت البداية.';
      } else if (durationMinutes > MAX_SHIFT_MINUTES) {
        const hoursDisplay = Math.round((durationMinutes / 60) * 10) / 10;
        const msg = `الحد الأقصى للوردية الواحدة هو ${MAX_SHIFT_HOURS} ساعات في اليوم (المدة المحددة ${hoursDisplay} ساعة تتجاوز الحد المسموح).`;
        errors.shiftEndTime = msg;
        errors.shiftTimes = msg;
      }
    }
  } else if (parsedRanges.length > 1) {
    const totalMinutes = parsedRanges.reduce((sum, r) => sum + r.durationMinutes, 0);
    if (totalMinutes > MAX_SHIFT_MINUTES) {
      errors.shiftTimes = `لا يُسمح بتجاوز ${MAX_SHIFT_HOURS} ساعات عمل في اليوم للفرصة الواحدة.`;
    }
  } else if (parsedRanges.length === 1) {
    if (parsedRanges[0].durationMinutes <= 0) {
      errors.shiftTimes = 'يجب أن يكون وقت نهاية الوردية بعد وقت البداية.';
    } else if (parsedRanges[0].durationMinutes > MAX_SHIFT_MINUTES) {
      const hoursDisplay = Math.round((parsedRanges[0].durationMinutes / 60) * 10) / 10;
      errors.shiftTimes = `الحد الأقصى للوردية الواحدة هو ${MAX_SHIFT_HOURS} ساعات في اليوم (المدة المحددة ${hoursDisplay} ساعة تتجاوز الحد المسموح).`;
    }
  }

  if (!volunteerTasks) errors.volunteerTasks = 'مهام المتطوع مطلوبة.';

  if (!isValidIsoDate(requestDate)) {
    errors.requestDate = 'تاريخ إرسال الطلب غير صحيح.';
  }

  if (!isValidIsoDate(startDate)) {
    errors.startDate = 'تاريخ بداية الفرصة مطلوب وبصيغة صحيحة.';
  } else if (isValidIsoDate(requestDate)) {
    const daysBeforeStart = diffCalendarDays(requestDate, startDate);
    if (daysBeforeStart < MIN_REQUEST_BEFORE_START_DAYS) {
      const minStartDate = addCalendarDays(requestDate, MIN_REQUEST_BEFORE_START_DAYS);
      errors.startDate = `يجب أن يكون تاريخ تقديم الطلب قبل موعد بدء الفرصة بـ ${MIN_REQUEST_BEFORE_START_DAYS} أيام على الأقل (${minStartDate} أو بعده).`;
    }
  }

  if (!isValidIsoDate(publishDate)) {
    errors.publishDate = 'تاريخ ظهور الفرصة في المنصة إلزامي وبصيغة صحيحة.';
  } else {
    if (isValidIsoDate(requestDate) && publishDate < requestDate) {
      errors.publishDate = 'لا يمكن أن يكون تاريخ ظهور الفرصة قبل تاريخ تقديم الطلب.';
    } else if (isValidIsoDate(startDate)) {
      const leadDays = diffCalendarDays(publishDate, startDate);
      if (leadDays < MIN_PUBLISH_BEFORE_START_DAYS) {
        const maxPublishDate = addCalendarDays(startDate, -MIN_PUBLISH_BEFORE_START_DAYS);
        errors.publishDate = `يجب أن يسبق تاريخ ظهور الفرصة في المنصة موعد بدء الفرصة بيومين على الأقل (في ${maxPublishDate} أو قبله).`;
      }
    }
  }

  if (!isValidIsoDate(endDate)) {
    errors.endDate = 'تاريخ النهاية مطلوب.';
  } else if (isValidIsoDate(startDate) && endDate < startDate) {
    errors.endDate = 'يجب أن يكون تاريخ النهاية مساوياً لتاريخ البداية أو بعده.';
  }

  if (!Number.isInteger(volunteersNeeded) || volunteersNeeded < 1 || volunteersNeeded > 5000) {
    errors.volunteersNeeded = 'عدد المتطوعين يجب أن يكون رقماً صحيحاً بين 1 و 5000.';
  }

  if (genderRequirement !== 'ذكور' && genderRequirement !== 'إناث' && genderRequirement !== 'الجميع') {
    errors.genderRequirement = 'يرجى تحديد الجنس المطلوب.';
  }

  if (!ageGroup) errors.ageGroup = 'الفئة العمرية مطلوبة.';

  if (!agencyName) errors.agencyName = 'اسم الوكالة أو الإدارة مطلوب.';
  if (!liaisonName) errors.liaisonName = 'اسم ضابط الاتصال مطلوب.';
  if (!PHONE_PATTERN.test(liaisonPhone)) {
    errors.liaisonPhone = 'يرجى إدخال رقم جوال سعودي صحيح (مثال: 05xxxxxxxx).';
  }
  if (!PRH_EMAIL_PATTERN.test(liaisonEmail)) {
    errors.liaisonEmail = 'يجب إدخال البريد الرسمي لضابط الاتصال المنتهي بنطاق (@prh.gov.sa).';
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: {},
    normalized: {
      title,
      description,
      field,
      city,
      mosque,
      exactLocation,
      publishDate,
      startDate,
      endDate,
      shiftTimes,
      shiftStartTime,
      shiftEndTime,
      volunteerTasks,
      volunteersNeeded,
      genderRequirement,
      ageGroup,
      qualification,
      requiredSkills,
      requiresInterviews,
      agencyName,
      targetEntities,
      liaisonName,
      liaisonPhone,
      liaisonEmail,
      approverName,
      approverSignature,
      requestDate,
    },
  };
}

export function validateAdminReviewInput(input: OpportunityAdminReviewInput): {
  valid: boolean;
  errors: Partial<Record<keyof OpportunityAdminReviewInput, string>>;
  normalized?: OpportunityAdminReviewInput;
} {
  const errors: Partial<Record<keyof OpportunityAdminReviewInput, string>> = {};
  const status = input.status;
  const adminReceivedAt = (input.adminReceivedAt ?? '').trim();
  const deficiencyNotes = (input.deficiencyNotes ?? '').trim();
  const platformLaunchDate = (input.platformLaunchDate ?? '').trim();
  const adminCoordinator = (input.adminCoordinator ?? '').trim();

  const validStatuses: OpportunityStatus[] = [
    'pending',
    'completed',
    'returned',
    'published',
    'closed',
    'cancelled',
  ];
  if (!validStatuses.includes(status)) {
    errors.status = 'حالة الطلب المحددة غير صالحة.';
  }

  if (status === 'returned' && deficiencyNotes.length < 3) {
    errors.deficiencyNotes = 'عند إعادة الطلب للنواقص يجب توضيح أسباب الإعادة والملاحظات.';
  }

  if ((status === 'completed' || status === 'published') && !isValidIsoDate(adminReceivedAt)) {
    errors.adminReceivedAt = 'يرجى تحديد تاريخ استلام الطلب مكتملاً.';
  }

  if (status === 'published' && !isValidIsoDate(platformLaunchDate)) {
    errors.platformLaunchDate = 'يرجى تحديد تاريخ إطلاق الفرصة على المنصة.';
  }

  if (status !== 'pending' && !adminCoordinator) {
    errors.adminCoordinator = 'يرجى إدخال اسم منسق الإدارة العامة.';
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: {},
    normalized: {
      status,
      adminReceivedAt,
      deficiencyNotes,
      platformLaunchDate,
      adminCoordinator,
    },
  };
}

export function validateOpportunityCancellationReason(reason: unknown): {
  valid: boolean;
  error?: string;
  normalized?: string;
} {
  const clean = typeof reason === 'string' ? reason.trim() : '';
  if (clean.length < 5) {
    return { valid: false, error: 'يجب إدخال سبب واضح لإلغاء طلب الفرصة (5 أحرف على الأقل).' };
  }
  if (clean.length > 500) {
    return { valid: false, error: 'سبب الإلغاء طويل جداً (الحد الأقصى 500 حرف).' };
  }
  return { valid: true, normalized: clean };
}

export function validatePermitCancellationInput(input: PermitCancellationFormInput): {
  valid: boolean;
  error?: string;
  normalized?: PermitCancellationFormInput;
} {
  const agencyName = (input.agencyName ?? '').trim();
  const mosque = input.mosque;
  const opportunityId =
    input.opportunityId !== null && input.opportunityId !== undefined && Number(input.opportunityId) > 0
      ? Number(input.opportunityId)
      : null;
  const opportunityOrEntityName = (input.opportunityOrEntityName ?? '').trim();
  const reason = (input.reason ?? '').trim();

  if (!agencyName) {
    return { valid: false, error: 'اسم الوكالة أو الإدارة مطلوب في طلب إلغاء التصريح.' };
  }
  if (mosque !== 'المسجد الحرام' && mosque !== 'المسجد النبوي') {
    return { valid: false, error: 'يجب تحديد النطاق (المسجد الحرام أو المسجد النبوي).' };
  }
  if (opportunityOrEntityName.length < 2) {
    return { valid: false, error: 'يرجى تحديد الفرصة التطوعية أو الجمعية المعنية.' };
  }
  if (reason.length < 5) {
    return { valid: false, error: 'سبب إلغاء التصريح إلزامي (5 أحرف على الأقل).' };
  }
  if (reason.length > 500) {
    return { valid: false, error: 'سبب الإلغاء طويل جداً (الحد الأقصى 500 حرف).' };
  }

  const rawVolunteers = Array.isArray(input.volunteers) ? input.volunteers : [];
  if (rawVolunteers.length === 0) {
    return { valid: false, error: 'يجب إضافة متطوع واحد على الأقل في طلب إلغاء التصريح.' };
  }
  if (rawVolunteers.length > 100) {
    return { valid: false, error: 'الحد الأقصى في الطلب الواحد هو 100 متطوع.' };
  }

  const seenIds = new Set<string>();
  const volunteers: PermitCancellationVolunteerItem[] = [];
  for (let i = 0; i < rawVolunteers.length; i += 1) {
    const item = rawVolunteers[i];
    const volunteerName = (item?.volunteerName ?? '').trim();
    const idNumber = normalizeStrictTenDigitId(item?.idNumber ?? '');
    if (volunteerName.length < 3) {
      return {
        valid: false,
        error: `اسم المتطوع رقم (${i + 1}) غير مكتمل (3 أحرف على الأقل).`,
      };
    }
    if (!idNumber || !isValidStrictTenDigitId(idNumber)) {
      return {
        valid: false,
        error: `رقم الهوية للمتطوع (${volunteerName}) يجب أن يتكون من 10 أرقام فقط.`,
      };
    }
    if (seenIds.has(idNumber)) {
      return {
        valid: false,
        error: `تكرار رقم الهوية (${idNumber}) داخل نفس طلب الإلغاء.`,
      };
    }
    seenIds.add(idNumber);
    volunteers.push({ volunteerName: volunteerName.slice(0, 120), idNumber });
  }

  return {
    valid: true,
    normalized: {
      agencyName,
      mosque,
      opportunityId,
      opportunityOrEntityName: opportunityOrEntityName.slice(0, 160),
      volunteers,
      reason,
    },
  };
}

export function validatePermitCancellationReturnNotes(raw: unknown): {
  valid: boolean;
  error?: string;
  normalized?: string;
} {
  const clean = typeof raw === 'string' ? raw.trim() : '';
  if (clean.length < 5) {
    return {
      valid: false,
      error: 'يجب كتابة ملاحظات وسبب إعادة طلب إلغاء التصريح للوكالة (5 أحرف على الأقل).',
    };
  }
  if (clean.length > 500) {
    return {
      valid: false,
      error: 'ملاحظات الإعادة طويلة جداً (الحد الأقصى 500 حرف).',
    };
  }
  return { valid: true, normalized: clean };
}

export function formatBlacklistAlertMessage(
  entry: Pick<BlacklistEntry, 'reason' | 'cancelledDate' | 'agencyName' | 'opportunityOrEntityName'>
): string {
  const sourceLabel = entry.opportunityOrEntityName
    ? `${entry.agencyName} (${entry.opportunityOrEntityName})`
    : entry.agencyName;
  return `هذا المتطوع موجود في قائمة المحظورين، بسبب: ${entry.reason}، بتاريخ: ${entry.cancelledDate}، بناءً على طلب من: ${sourceLabel}`;
}

export function validateParticipationInput(input: ParticipationFormInput): {
  valid: boolean;
  errors: Partial<Record<keyof ParticipationFormInput, string>>;
  normalized?: ParticipationFormInput;
} {
  const errors: Partial<Record<keyof ParticipationFormInput, string>> = {};

  const opportunityId = Number(input.opportunityId);
  const volunteerName = (input.volunteerName ?? '').trim();
  const idNumber = normalizeStrictTenDigitId(input.idNumber ?? '');
  const volunteeringField = (input.volunteeringField ?? '').trim();
  const ageGroup = (input.ageGroup ?? '').trim();
  const gender = input.gender;
  const tasks = (input.tasks ?? '').trim();
  const startDate = (input.startDate ?? '').trim();
  const endDate = (input.endDate ?? '').trim();
  const hoursCount = Number(input.hoursCount);
  const notes = (input.notes ?? '').trim();
  const nationality = (input.nationality ?? '').trim() || 'سعودي';
  const phone = (input.phone ?? '').trim();

  if (!Number.isInteger(opportunityId) || opportunityId <= 0) {
    errors.opportunityId = 'يجب اختيار الفرصة التطوعية.';
  }
  if (volunteerName.length < 3) {
    errors.volunteerName = 'اسم المتطوع مطلوب (3 أحرف على الأقل).';
  }
  if (!idNumber || !isValidStrictTenDigitId(idNumber)) {
    errors.idNumber = 'رقم الهوية / الإقامة يجب أن يتكون من 10 أرقام فقط.';
  }
  if (!volunteeringField) {
    errors.volunteeringField = 'مجال التطوع مطلوب.';
  }
  if (!ageGroup) {
    errors.ageGroup = 'الفئة العمرية مطلوبة.';
  }
  if (gender !== 'ذكر' && gender !== 'أنثى') {
    errors.gender = 'يرجى تحديد الجنس (ذكر أو أنثى).';
  }
  if (!tasks) {
    errors.tasks = 'مهام المتطوع مطلوبة.';
  }
  if (!isValidIsoDate(startDate)) {
    errors.startDate = 'تاريخ البداية مطلوب.';
  }
  if (!isValidIsoDate(endDate)) {
    errors.endDate = 'تاريخ النهاية مطلوب.';
  } else if (isValidIsoDate(startDate) && endDate < startDate) {
    errors.endDate = 'تاريخ النهاية يجب أن يكون في تاريخ البداية أو بعده.';
  }
  if (!Number.isFinite(hoursCount) || hoursCount <= 0 || hoursCount > 1000) {
    errors.hoursCount = 'عدد الساعات يجب أن يكون رقماً موجباً (أكبر من 0 وحتى 1000).';
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: {},
    normalized: {
      opportunityId,
      volunteerName,
      idNumber,
      volunteeringField,
      ageGroup,
      gender,
      tasks,
      startDate,
      endDate,
      hoursCount: Math.round(hoursCount * 10) / 10,
      notes,
      nationality,
      phone,
    },
  };
}

export function validateClosingReportInput(input: ClosingReportFormInput): {
  valid: boolean;
  errors: Partial<Record<keyof ClosingReportFormInput, string>>;
  normalized?: ClosingReportFormInput;
} {
  const errors: Partial<Record<keyof ClosingReportFormInput, string>> = {};

  const opportunityId = Number(input.opportunityId);
  const referenceNumber = (input.referenceNumber ?? '').trim();
  const reportDate = (input.reportDate ?? '').trim();
  const attachmentsNote = (input.attachmentsNote ?? '').trim();
  const participatingVolunteersCount = Number(input.participatingVolunteersCount);
  const totalVolunteerHours = Number(input.totalVolunteerHours);
  const beneficiariesCount =
    input.beneficiariesCount === null || input.beneficiariesCount === undefined
      ? null
      : Number(input.beneficiariesCount);
  const achievement1 = (input.achievement1 ?? '').trim();
  const achievement2 = (input.achievement2 ?? '').trim();
  const achievement3 = (input.achievement3 ?? '').trim();
  const overallRating = input.overallRating;
  const distinguishedVolunteers = (input.distinguishedVolunteers ?? '').trim();
  const challenges = (input.challenges ?? '').trim();
  const suggestions = (input.suggestions ?? '').trim();
  const endorserName = (input.endorserName ?? '').trim();
  const endorserTitle = (input.endorserTitle ?? '').trim();
  const endorserSignature = (input.endorserSignature ?? '').trim();
  const endorserDate = (input.endorserDate ?? '').trim();

  if (!Number.isInteger(opportunityId) || opportunityId <= 0) {
    errors.opportunityId = 'يجب اختيار الفرصة التطوعية المرتبطة بالتقرير.';
  }
  if (!isValidIsoDate(reportDate)) {
    errors.reportDate = 'تاريخ التقرير مطلوب وبصيغة صحيحة.';
  }
  if (!Number.isInteger(participatingVolunteersCount) || participatingVolunteersCount < 0) {
    errors.participatingVolunteersCount = 'عدد المتطوعين المشاركين غير صالح.';
  }
  if (!Number.isFinite(totalVolunteerHours) || totalVolunteerHours < 0) {
    errors.totalVolunteerHours = 'إجمالي الساعات التطوعية غير صالح.';
  }
  if (
    beneficiariesCount === null ||
    Number.isNaN(beneficiariesCount) ||
    !Number.isInteger(beneficiariesCount) ||
    beneficiariesCount < 0
  ) {
    errors.beneficiariesCount = 'عدد المستفيدين إلزامي ويجب أن يكون رقماً صحيحاً غير سالب.';
  }
  if (achievement1.length < 3) {
    errors.achievement1 = 'يرجى توضيح أبرز عمل منجز على الأقل في البند رقم (1).';
  }
  if (!PERFORMANCE_RATINGS.includes(overallRating)) {
    errors.overallRating = 'يرجى تحديد التقييم العام لأداء المتطوعين.';
  }
  if (!endorserName) errors.endorserName = 'اسم المسؤول المعتمد بالوكالة مطلوب.';
  if (!endorserTitle) errors.endorserTitle = 'صفة المسؤول مطلوبة.';
  if (!endorserSignature) errors.endorserSignature = 'اعتماد / توقيع المسؤول مطلوب.';
  if (!isValidIsoDate(endorserDate)) errors.endorserDate = 'تاريخ الاعتماد مطلوب.';

  const fieldPhotos = Array.isArray(input.fieldPhotos)
    ? input.fieldPhotos
        .filter((p) => p && typeof p.dataUrl === 'string' && p.dataUrl.trim().length > 0)
        .slice(0, MAX_CLOSING_PHOTOS)
        .map((p, idx) => ({
          id: p.id || `photo-${idx + 1}`,
          dataUrl: p.dataUrl,
          caption: (p.caption ?? '').trim(),
        }))
    : [];

  if (fieldPhotos.length === 0) {
    errors.fieldPhotos = `يلزم إرفاق الصور الميدانية (من صورة واحدة إلى ${MAX_CLOSING_PHOTOS} صور كحد أقصى).`;
  } else if (
    fieldPhotos.some((p) => p.dataUrl.length > MAX_CLOSING_PHOTO_DATA_URL_LENGTH)
  ) {
    errors.fieldPhotos = 'حجم إحدى الصور الميدانية كبير جداً. يرجى اختيار صورة أصغر.';
  } else if (fieldPhotos.some((p) => !CLOSING_PHOTO_DATA_URL_PATTERN.test(p.dataUrl))) {
    errors.fieldPhotos = 'صيغة إحدى الصور الميدانية غير مدعومة (JPEG أو PNG أو WebP فقط).';
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: {},
    normalized: {
      opportunityId,
      referenceNumber,
      reportDate,
      attachmentsNote,
      participatingVolunteersCount,
      totalVolunteerHours: Math.round(totalVolunteerHours * 10) / 10,
      beneficiariesCount,
      achievement1,
      achievement2,
      achievement3,
      overallRating,
      distinguishedVolunteers,
      challenges,
      suggestions,
      fieldPhotos,
      endorserName,
      endorserTitle,
      endorserSignature,
      endorserDate,
      markOpportunityClosed: true,
    },
  };
}

export function filterOpportunities(
  opportunities: readonly VolunteerOpportunity[],
  criteria: OpportunityFilterCriteria
): VolunteerOpportunity[] {
  const q = criteria.search.trim().toLowerCase();
  const field = criteria.field.trim();
  return opportunities.filter((opp) => {
    if (criteria.mosque !== 'all' && opp.mosque !== criteria.mosque) return false;
    if (criteria.status !== 'all' && opp.status !== criteria.status) return false;
    if (field && opp.field !== field) return false;
    if (q) {
      const hay = [
        opp.title,
        opp.description,
        opp.agencyName,
        opp.targetEntities ?? '',
        opp.liaisonName,
        opp.exactLocation,
        opp.field,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function filterParticipations(
  rows: readonly VolunteerParticipation[],
  criteria: ParticipationFilterCriteria
): VolunteerParticipation[] {
  const q = criteria.search.trim().toLowerCase();
  const field = criteria.field.trim();
  return rows.filter((row) => {
    if (criteria.opportunityId !== 'all' && row.opportunityId !== criteria.opportunityId) {
      return false;
    }
    if (criteria.gender !== 'all' && row.gender !== criteria.gender) return false;
    if (field && row.volunteeringField !== field) return false;
    if (q) {
      const hay = [
        row.volunteerName,
        row.idNumber,
        row.opportunityTitle,
        row.agencyName,
        row.tasks,
        row.notes,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generates RFC-4180 CSV with UTF-8 BOM matching the exact columns of نموذج (ن-2).
 */
export function participationsToN2Csv(
  participations: readonly VolunteerParticipation[],
  opportunity?: Pick<VolunteerOpportunity, 'title' | 'description' | 'agencyName' | 'startDate' | 'endDate'> | null
): string {
  const lines: string[] = [];

  if (opportunity) {
    lines.push(
      [
        'نموذج طلب إغلاق الفرصة ورصد الساعات (ن-2)',
        `الفترة: من ${opportunity.startDate} إلى ${opportunity.endDate}`,
        `الوكالة المستفيدة: ${opportunity.agencyName}`,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
    lines.push(
      ['مسمى الفرصة', opportunity.title, 'وصف الفرصة', opportunity.description]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  const headers = [
    'اسم المتطوع',
    'رقم الهوية',
    'مجال التطوع',
    'الفئة العمرية',
    'الجنس',
    'مهام المتطوع',
    'تاريخ بداية ونهاية الفرصة',
    'عدد الساعات',
    'ملاحظات',
    'الفرصة التطوعية',
    'الوكالة المستفيدة',
  ];

  lines.push(headers.map(escapeCsvCell).join(','));

  for (const row of participations) {
    lines.push(
      [
        row.volunteerName,
        row.idNumber,
        row.volunteeringField,
        row.ageGroup,
        row.gender,
        row.tasks,
        `${row.startDate} إلى ${row.endDate}`,
        row.hoursCount,
        row.notes,
        row.opportunityTitle,
        row.agencyName,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  return '\uFEFF' + lines.join('\r\n');
}

const ARABIC_GREGORIAN_MONTHS = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
] as const;

export function formatArabicMonthLabel(monthKey: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey.trim());
  if (!match) return monthKey;
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const monthName = ARABIC_GREGORIAN_MONTHS[monthIdx];
  return monthName ? `${monthName} ${year}` : monthKey;
}

export function computeVolunteerDashboardStats(
  opportunities: readonly VolunteerOpportunity[],
  participations: readonly VolunteerParticipation[],
  volunteers: readonly VolunteerProfile[],
  closingReports: readonly ClosingReport[],
  referenceDate: string = getTodayIsoDate(),
  extraCounts?: {
    permitCancellations?: readonly PermitCancellationRequest[];
    blacklistEntries?: readonly BlacklistEntry[];
  }
): VolunteerDashboardStats {
  let pendingReviewCount = 0;
  let returnedCount = 0;
  let completedReadyCount = 0;
  let publishedCount = 0;
  let closedCount = 0;
  let cancelledCount = 0;
  let dueClosingReportsCount = 0;
  let overdueClosingReportsCount = 0;

  const currentMonthKey = (isValidIsoDate(referenceDate) ? referenceDate : getTodayIsoDate()).slice(
    0,
    7
  );

  const activeOpportunities = { total: 0, makkah: 0, madinah: 0 };
  const acceptedVolunteers = { total: 0, makkah: 0, madinah: 0 };
  const monthlyCompletedHours = { total: 0, makkah: 0, madinah: 0 };
  const makkahVolunteerIds = new Set<string>();
  const madinahVolunteerIds = new Set<string>();

  const mosqueMap = new Map<string, { count: number; hours: number }>();
  const fieldMap = new Map<string, { count: number; hours: number }>();
  const agencyMap = new Map<string, { count: number; hours: number }>();

  const reportByOpp = new Set(closingReports.map((r) => r.opportunityId));

  for (const opp of opportunities) {
    if (opp.status === 'pending') pendingReviewCount += 1;
    else if (opp.status === 'returned') returnedCount += 1;
    else if (opp.status === 'completed') completedReadyCount += 1;
    else if (opp.status === 'published') {
      publishedCount += 1;
      activeOpportunities.total += 1;
      if (opp.mosque === 'المسجد الحرام') activeOpportunities.makkah += 1;
      else if (opp.mosque === 'المسجد النبوي') activeOpportunities.madinah += 1;
    } else if (opp.status === 'closed') closedCount += 1;
    else if (opp.status === 'cancelled') cancelledCount += 1;

    const acceptedForOpp = Math.max(0, Number(opp.acceptedApplicantsCount) || 0);
    if (acceptedForOpp > 0 && opp.status !== 'cancelled') {
      acceptedVolunteers.total += acceptedForOpp;
      if (opp.mosque === 'المسجد الحرام') acceptedVolunteers.makkah += acceptedForOpp;
      else if (opp.mosque === 'المسجد النبوي') acceptedVolunteers.madinah += acceptedForOpp;
    }

    if (opp.status !== 'cancelled') {
      const deadline = getClosingDeadlineStatus(
        opp.endDate,
        reportByOpp.has(opp.id) || opp.hasClosingReport,
        referenceDate
      );
      if (deadline.state === 'due_soon') dueClosingReportsCount += 1;
      if (deadline.state === 'overdue') overdueClosingReportsCount += 1;
    }

    const mEntry = mosqueMap.get(opp.mosque) ?? { count: 0, hours: 0 };
    mEntry.count += 1;
    mosqueMap.set(opp.mosque, mEntry);

    const fEntry = fieldMap.get(opp.field) ?? { count: 0, hours: 0 };
    fEntry.count += 1;
    fieldMap.set(opp.field, fEntry);

    const aEntry = agencyMap.get(opp.agencyName) ?? { count: 0, hours: 0 };
    aEntry.count += 1;
    agencyMap.set(opp.agencyName, aEntry);
  }

  let totalVolunteerHours = 0;
  for (const p of participations) {
    totalVolunteerHours += p.hoursCount;

    const normalizedVolId = normalizeIdNumber(p.idNumber) || `vol-${p.volunteerId}`;
    if (p.mosque === 'المسجد الحرام') makkahVolunteerIds.add(normalizedVolId);
    else if (p.mosque === 'المسجد النبوي') madinahVolunteerIds.add(normalizedVolId);

    const participationDate = p.endDate || p.startDate || p.createdAt.slice(0, 10);
    if (participationDate.slice(0, 7) === currentMonthKey) {
      monthlyCompletedHours.total += p.hoursCount;
      if (p.mosque === 'المسجد الحرام') monthlyCompletedHours.makkah += p.hoursCount;
      else if (p.mosque === 'المسجد النبوي') monthlyCompletedHours.madinah += p.hoursCount;
    }

    const mEntry = mosqueMap.get(p.mosque) ?? { count: 0, hours: 0 };
    mEntry.hours += p.hoursCount;
    mosqueMap.set(p.mosque, mEntry);

    const fEntry = fieldMap.get(p.volunteeringField) ?? { count: 0, hours: 0 };
    fEntry.hours += p.hoursCount;
    fieldMap.set(p.volunteeringField, fEntry);

    const aEntry = agencyMap.get(p.agencyName) ?? { count: 0, hours: 0 };
    aEntry.hours += p.hoursCount;
    agencyMap.set(p.agencyName, aEntry);
  }

  totalVolunteerHours = Math.round(totalVolunteerHours * 10) / 10;
  monthlyCompletedHours.total = Math.round(monthlyCompletedHours.total * 10) / 10;
  monthlyCompletedHours.makkah = Math.round(monthlyCompletedHours.makkah * 10) / 10;
  monthlyCompletedHours.madinah = Math.round(monthlyCompletedHours.madinah * 10) / 10;

  let totalBeneficiaries = 0;
  for (const rep of closingReports) {
    if (rep.beneficiariesCount && rep.beneficiariesCount > 0) {
      totalBeneficiaries += rep.beneficiariesCount;
    }
  }

  const totalOpps = opportunities.length;
  const toBreakdown = (map: Map<string, { count: number; hours: number }>): BreakdownStatItem[] =>
    Array.from(map.entries())
      .map(([label, v]) => ({
        label,
        count: v.count,
        hours: Math.round(v.hours * 10) / 10,
        percentage: totalOpps > 0 ? Math.round((v.count / totalOpps) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.hours - a.hours || b.count - a.count);

  const statusBreakdown: Array<{ status: OpportunityStatus; label: string; count: number }> = [
    { status: 'published', label: OPPORTUNITY_STATUS_LABELS.published, count: publishedCount },
    { status: 'completed', label: OPPORTUNITY_STATUS_LABELS.completed, count: completedReadyCount },
    { status: 'pending', label: OPPORTUNITY_STATUS_LABELS.pending, count: pendingReviewCount },
    { status: 'returned', label: OPPORTUNITY_STATUS_LABELS.returned, count: returnedCount },
    { status: 'closed', label: OPPORTUNITY_STATUS_LABELS.closed, count: closedCount },
    { status: 'cancelled', label: OPPORTUNITY_STATUS_LABELS.cancelled, count: cancelledCount },
  ];

  const pendingPermitCancellationsCount = (extraCounts?.permitCancellations ?? []).filter(
    (req) => req.status === 'pending_execution'
  ).length;
  const returnedPermitCancellationsCount = (extraCounts?.permitCancellations ?? []).filter(
    (req) => req.status === 'returned'
  ).length;
  const activeBlacklistCount = (extraCounts?.blacklistEntries ?? []).filter(
    (entry) => entry.status === 'blocked'
  ).length;

  return {
    totalOpportunities: totalOpps,
    pendingReviewCount,
    returnedCount,
    completedReadyCount,
    publishedCount,
    closedCount,
    cancelledCount,
    pendingPermitCancellationsCount,
    returnedPermitCancellationsCount,
    activeBlacklistCount,
    dueClosingReportsCount,
    overdueClosingReportsCount,
    totalUniqueVolunteers: volunteers.length,
    totalParticipations: participations.length,
    totalVolunteerHours,
    totalBeneficiaries,
    currentMonthKey,
    activeOpportunities,
    acceptedVolunteers,
    monthlyCompletedHours,
    volunteerMosqueDistribution: {
      total: makkahVolunteerIds.size + madinahVolunteerIds.size,
      makkah: makkahVolunteerIds.size,
      madinah: madinahVolunteerIds.size,
    },
    mosqueBreakdown: toBreakdown(mosqueMap),
    fieldBreakdown: toBreakdown(fieldMap),
    statusBreakdown,
    topAgencies: toBreakdown(agencyMap).slice(0, 6),
  };
}
