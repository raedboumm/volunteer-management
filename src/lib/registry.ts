import type {
  ActorBreakdownItem,
  AuthUser,
  CheckIdResponse,
  DailyActivityItem,
  DashboardStats,
  IdFormInput,
  IdRecord,
  IdRecordAuditEntry,
  NationalityBreakdownItem,
  RecordFilterCriteria,
  RecordValidityStatus,
  UpsertRecordResponse,
} from './types.ts';

export const EXPIRING_SOON_THRESHOLD_DAYS = 30;
export const MAX_PLAUSIBLE_AGE_YEARS = 130;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ID_PATTERN = /^[A-Z0-9](?:[A-Z0-9]|[-_/](?=[A-Z0-9])){3,31}$/;
const NATIONALITY_PATTERN = /^[\p{L}][\p{L}\s'.-]{1,79}$/u;

export function normalizeIdNumber(raw: string): string {
  return raw.trim().replace(/\s+/g, '-').toUpperCase();
}

export function isValidIsoDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) {
    return false;
  }
  const [yearStr, monthStr, dayStr] = value.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

export function getTodayIsoDate(now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  const day = String(now.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function diffDaysIso(fromDate: string, toDate: string): number {
  const [fy, fm, fd] = fromDate.split('-').map(Number);
  const [ty, tm, td] = toDate.split('-').map(Number);
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((toUtc - fromUtc) / 86_400_000);
}

export function validateIdFormInput(
  input: IdFormInput,
  referenceDate: string = getTodayIsoDate()
): {
  valid: boolean;
  errors: Partial<Record<keyof IdFormInput, string>>;
  normalized?: IdFormInput;
} {
  const errors: Partial<Record<keyof IdFormInput, string>> = {};

  const normalizedId = normalizeIdNumber(input.idNumber ?? '');
  const nationality = (input.nationality ?? '').trim();
  const dateOfBirth = (input.dateOfBirth ?? '').trim();
  const startDate = (input.startDate ?? '').trim();
  const expirationDate = (input.expirationDate ?? '').trim();

  if (!normalizedId) {
    errors.idNumber = 'رقم الهوية مطلوب.';
  } else if (!ID_PATTERN.test(normalizedId)) {
    errors.idNumber =
      'يجب أن يتكون رقم الهوية من 4 إلى 32 حرفاً (أحرف إنجليزية أو أرقام مع فواصل مفردة مثل - أو _ أو /).';
  }

  if (!nationality) {
    errors.nationality = 'الجنسية مطلوبة.';
  } else if (!NATIONALITY_PATTERN.test(nationality)) {
    errors.nationality =
      'يجب أن تتكون الجنسية من 2 إلى 80 حرفاً وتحتوي على أحرف ومسافات فقط بدون أرقام أو رموز.';
  }

  const refYear = Number(referenceDate.slice(0, 4));
  const minPlausibleDob = `${String(refYear - MAX_PLAUSIBLE_AGE_YEARS).padStart(4, '0')}${referenceDate.slice(4)}`;

  if (!dateOfBirth) {
    errors.dateOfBirth = 'تاريخ الميلاد مطلوب.';
  } else if (!isValidIsoDate(dateOfBirth)) {
    errors.dateOfBirth = 'أدخل تاريخ ميلاد صحيحاً بصيغة (YYYY-MM-DD).';
  } else if (dateOfBirth >= referenceDate) {
    errors.dateOfBirth = 'يجب أن يكون تاريخ الميلاد تاريخاً سابقاً قبل اليوم.';
  } else if (dateOfBirth < minPlausibleDob) {
    errors.dateOfBirth = `يجب أن يكون تاريخ الميلاد منطقياً (خلال آخر ${MAX_PLAUSIBLE_AGE_YEARS} عاماً).`;
  }

  if (!startDate) {
    errors.startDate = 'تاريخ الإصدار مطلوب.';
  } else if (!isValidIsoDate(startDate)) {
    errors.startDate = 'أدخل تاريخ إصدار صحيحاً بصيغة (YYYY-MM-DD).';
  } else if (isValidIsoDate(dateOfBirth) && startDate <= dateOfBirth) {
    errors.startDate = 'يجب أن يكون تاريخ الإصدار بعد تاريخ الميلاد.';
  }

  if (!expirationDate) {
    errors.expirationDate = 'تاريخ الانتهاء مطلوب.';
  } else if (!isValidIsoDate(expirationDate)) {
    errors.expirationDate = 'أدخل تاريخ انتهاء صحيحاً بصيغة (YYYY-MM-DD).';
  } else if (isValidIsoDate(startDate) && expirationDate <= startDate) {
    errors.expirationDate = 'يجب أن يكون تاريخ الانتهاء بعد تاريخ الإصدار.';
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: {},
    normalized: {
      idNumber: normalizedId,
      nationality,
      dateOfBirth,
      startDate,
      expirationDate,
    },
  };
}

export function getRecordValidityStatus(
  expirationDate: string,
  referenceDate: string = getTodayIsoDate()
): { status: RecordValidityStatus; daysRemaining: number } {
  const daysRemaining = diffDaysIso(referenceDate, expirationDate);
  if (daysRemaining < 0) {
    return { status: 'expired', daysRemaining };
  }
  if (daysRemaining <= EXPIRING_SOON_THRESHOLD_DAYS) {
    return { status: 'expiring_soon', daysRemaining };
  }
  return { status: 'active', daysRemaining };
}

export function filterIdRecords(
  records: readonly IdRecord[],
  criteria: RecordFilterCriteria,
  referenceDate: string = getTodayIsoDate()
): IdRecord[] {
  const searchLower = criteria.search.trim().toLowerCase();
  const nationalityFilter = criteria.nationality.trim().toLowerCase();
  const actorFilter = criteria.actor.trim().toLowerCase();

  return records.filter((record) => {
    if (searchLower) {
      const haystack = [
        record.idNumber,
        record.nationality,
        record.createdByUsername,
        record.updatedByUsername,
        record.dateOfBirth,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(searchLower)) {
        return false;
      }
    }

    if (criteria.status !== 'all') {
      const { status } = getRecordValidityStatus(record.expirationDate, referenceDate);
      if (status !== criteria.status) {
        return false;
      }
    }

    if (nationalityFilter && record.nationality.toLowerCase() !== nationalityFilter) {
      return false;
    }

    if (actorFilter) {
      const matchesActor =
        record.createdByUsername.toLowerCase() === actorFilter ||
        record.updatedByUsername.toLowerCase() === actorFilter;
      if (!matchesActor) {
        return false;
      }
    }

    if (criteria.startFrom && record.startDate < criteria.startFrom) {
      return false;
    }
    if (criteria.startTo && record.startDate > criteria.startTo) {
      return false;
    }

    return true;
  });
}

export function computeDashboardStats(
  records: readonly IdRecord[],
  auditEntries: readonly IdRecordAuditEntry[] = [],
  referenceDate: string = getTodayIsoDate()
): DashboardStats {
  let activeCount = 0;
  let expiringSoonCount = 0;
  let expiredCount = 0;
  let totalUpdates = 0;

  const nationalityCounts = new Map<string, number>();
  const actorMap = new Map<string, { createdCount: number; updatedCount: number }>();

  for (const record of records) {
    const { status } = getRecordValidityStatus(record.expirationDate, referenceDate);
    if (status === 'active') activeCount += 1;
    else if (status === 'expiring_soon') expiringSoonCount += 1;
    else expiredCount += 1;

    totalUpdates += record.updateCount;

    nationalityCounts.set(
      record.nationality,
      (nationalityCounts.get(record.nationality) ?? 0) + 1
    );

    if (auditEntries.length === 0) {
      const creator = actorMap.get(record.createdByUsername) ?? {
        createdCount: 0,
        updatedCount: 0,
      };
      creator.createdCount += 1;
      actorMap.set(record.createdByUsername, creator);

      if (record.updateCount > 0) {
        const updater = actorMap.get(record.updatedByUsername) ?? {
          createdCount: 0,
          updatedCount: 0,
        };
        updater.updatedCount += record.updateCount;
        actorMap.set(record.updatedByUsername, updater);
      }
    }
  }

  if (auditEntries.length > 0) {
    for (const entry of auditEntries) {
      const stats = actorMap.get(entry.performedByUsername) ?? {
        createdCount: 0,
        updatedCount: 0,
      };
      if (entry.action === 'created') stats.createdCount += 1;
      else stats.updatedCount += 1;
      actorMap.set(entry.performedByUsername, stats);
    }
  }

  const totalRecords = records.length;
  const nationalityBreakdown: NationalityBreakdownItem[] = Array.from(nationalityCounts.entries())
    .map(([nationality, count]) => ({
      nationality,
      count,
      percentage: totalRecords > 0 ? Math.round((count / totalRecords) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.count - a.count || a.nationality.localeCompare(b.nationality, 'ar'));

  const actorBreakdown: ActorBreakdownItem[] = Array.from(actorMap.entries())
    .map(([username, counts]) => ({
      username,
      createdCount: counts.createdCount,
      updatedCount: counts.updatedCount,
      totalActions: counts.createdCount + counts.updatedCount,
    }))
    .sort((a, b) => b.totalActions - a.totalActions || a.username.localeCompare(b.username));

  const dayMap = new Map<string, { created: number; updated: number }>();
  if (auditEntries.length > 0) {
    for (const entry of auditEntries) {
      const date = entry.performedAt.slice(0, 10);
      const item = dayMap.get(date) ?? { created: 0, updated: 0 };
      if (entry.action === 'created') item.created += 1;
      else item.updated += 1;
      dayMap.set(date, item);
    }
  } else {
    for (const record of records) {
      const createdDate = record.createdAt.slice(0, 10);
      const item = dayMap.get(createdDate) ?? { created: 0, updated: 0 };
      item.created += 1;
      dayMap.set(createdDate, item);
      if (record.updateCount > 0) {
        const updatedDate = record.updatedAt.slice(0, 10);
        const upItem = dayMap.get(updatedDate) ?? { created: 0, updated: 0 };
        upItem.updated += record.updateCount;
        dayMap.set(updatedDate, upItem);
      }
    }
  }

  const recentDailyActivity: DailyActivityItem[] = Array.from(dayMap.entries())
    .map(([date, counts]) => ({
      date,
      created: counts.created,
      updated: counts.updated,
    }))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-30);

  return {
    totalRecords,
    activeCount,
    expiringSoonCount,
    expiredCount,
    totalUpdates,
    uniqueNationalities: nationalityCounts.size,
    nationalityBreakdown,
    actorBreakdown,
    recentDailyActivity,
  };
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function recordsToCsv(
  records: readonly IdRecord[],
  referenceDate: string = getTodayIsoDate()
): string {
  const headers = [
    'رقم الهوية',
    'الجنسية',
    'تاريخ الميلاد',
    'تاريخ الإصدار',
    'تاريخ الانتهاء',
    'حالة الصلاحية',
    'الأيام المتبقية',
    'أضيف بواسطة',
    'وقت الإضافة (UTC)',
    'آخر تحديث بواسطة',
    'وقت آخر تحديث (UTC)',
    'عدد التحديثات',
  ];

  const rows = records.map((record) => {
    const { status, daysRemaining } = getRecordValidityStatus(
      record.expirationDate,
      referenceDate
    );
    const statusLabel =
      status === 'active'
        ? 'ساري'
        : status === 'expiring_soon'
          ? 'ينتهي قريباً'
          : 'منتهي';

    return [
      record.idNumber,
      record.nationality,
      record.dateOfBirth,
      record.startDate,
      record.expirationDate,
      statusLabel,
      daysRemaining,
      record.createdByUsername,
      record.createdAt,
      record.updatedByUsername,
      record.updatedAt,
      record.updateCount,
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  // Include UTF-8 BOM so Excel opens Arabic CSV cleanly
  return '\uFEFF' + [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
}

export function formatAuditTimestampUtc(isoString: string): string {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const min = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss} UTC`;
}

export function buildAuditSummary(params: {
  action: 'created' | 'updated';
  idNumber: string;
  username: string;
  timestampIso: string;
  next: Pick<IdFormInput, 'nationality' | 'dateOfBirth' | 'startDate' | 'expirationDate'>;
  previous?: Pick<
    IdFormInput,
    'nationality' | 'dateOfBirth' | 'startDate' | 'expirationDate'
  > | null;
}): string {
  const ts = formatAuditTimestampUtc(params.timestampIso);
  if (params.action === 'created' || !params.previous) {
    return `تم إنشاء سجل الهوية ${params.idNumber} بواسطة ${params.username} في ${ts} (الجنسية: ${params.next.nationality}، الميلاد: ${params.next.dateOfBirth}، الإصدار: ${params.next.startDate}، الانتهاء: ${params.next.expirationDate})`;
  }

  const changes: string[] = [];
  if (params.previous.nationality !== params.next.nationality) {
    changes.push(`الجنسية (${params.previous.nationality} ← ${params.next.nationality})`);
  }
  if (params.previous.dateOfBirth !== params.next.dateOfBirth) {
    changes.push(`تاريخ الميلاد (${params.previous.dateOfBirth} ← ${params.next.dateOfBirth})`);
  }
  if (params.previous.startDate !== params.next.startDate) {
    changes.push(`تاريخ الإصدار (${params.previous.startDate} ← ${params.next.startDate})`);
  }
  if (params.previous.expirationDate !== params.next.expirationDate) {
    changes.push(
      `تاريخ الانتهاء (${params.previous.expirationDate} ← ${params.next.expirationDate})`
    );
  }

  if (changes.length === 0) {
    return `تم تحديث سجل الهوية ${params.idNumber} بواسطة ${params.username} في ${ts} — إعادة توثيق دون تغيير الحقول`;
  }

  return `تم تحديث سجل الهوية ${params.idNumber} بواسطة ${params.username} في ${ts} — التغييرات: ${changes.join('؛ ')}`;
}

export function formatTimestamp(isoString: string): string {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return new Intl.DateTimeFormat('ar-SA-u-nu-latn', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
}

export function redactForeignCreatorForViewer(
  record: IdRecord,
  viewer: Pick<AuthUser, 'id' | 'role'>
): IdRecord {
  if (viewer.role === 'admin' || record.createdByUserId === viewer.id) {
    return record;
  }
  return {
    ...record,
    createdByUserId: 0,
    createdByUsername: '',
    createdAt: '',
  };
}

export function buildCheckIdResponse(
  record: IdRecord | null,
  normalizedIdNumber: string,
  viewer: Pick<AuthUser, 'id' | 'role'>
): CheckIdResponse {
  if (!record) {
    return {
      exists: false,
      ownedByCurrentUser: false,
      normalizedIdNumber,
      record: null,
    };
  }

  const ownedByCurrentUser = record.updatedByUserId === viewer.id;
  const canViewDetails = viewer.role === 'admin' || ownedByCurrentUser;

  if (!canViewDetails) {
    return {
      exists: true,
      ownedByCurrentUser: false,
      normalizedIdNumber,
      record: null,
    };
  }

  return {
    exists: true,
    ownedByCurrentUser,
    normalizedIdNumber,
    record: redactForeignCreatorForViewer(record, viewer),
  };
}

export function sanitizeUpsertResponseForViewer(
  response: UpsertRecordResponse,
  viewer: Pick<AuthUser, 'id' | 'role'>,
  previousUpdatedByUserId: number | null
): UpsertRecordResponse {
  const sanitizedRecord = redactForeignCreatorForViewer(response.record, viewer);
  const duplicateWithOtherUser =
    response.action === 'updated' &&
    viewer.role !== 'admin' &&
    previousUpdatedByUserId !== null &&
    previousUpdatedByUserId !== viewer.id;

  return {
    ...response,
    record: sanitizedRecord,
    duplicateWithOtherUser,
    message: duplicateWithOtherUser
      ? `رقم الهوية ${sanitizedRecord.idNumber} مسجل مسبقاً لدى مستخدم آخر — تم تحديث السجل بالبيانات الجديدة بنجاح دون إنشاء سجل مكرر.`
      : response.message,
  };
}

