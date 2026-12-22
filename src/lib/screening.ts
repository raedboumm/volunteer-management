import type ExcelJS from 'exceljs';
import { isValidStrictTenDigitId, normalizeStrictTenDigitId } from './volunteer.ts';
import type {
  ApplicantImportRow,
  ApplicantStatus,
  AuthUser,
  DelegatedPermission,
  MosqueScope,
  MosqueType,
  PermitCancellationRequest,
  UserRole,
  VolunteerApplicant,
  VolunteerGender,
  VolunteerOpportunity,
} from './types.ts';

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'الأدمن العام (إدارة العمل التطوعي)',
  supervisor: 'مشرف الحرم وضابط الاتصال العام',
  operator: 'موظف مفوض (فريق خدمة الوكالات)',
  agency: 'حساب وكالة مستقل',
};

export const DELEGATED_PERMISSIONS: readonly DelegatedPermission[] = [
  'review_opportunities',
  'manage_screening',
  'manage_hours_reports',
];

export const DELEGATED_PERMISSION_LABELS: Record<DelegatedPermission, string> = {
  review_opportunities: 'مراجعة وإطلاق الفرص (ن-1)',
  manage_screening: 'إرفاق قوائم الأسماء والفرز وتوكلنا',
  manage_hours_reports: 'رصد الساعات (ن-2) وتقارير الإغلاق (ن-3)',
};

export const MOSQUE_SCOPE_LABELS: Record<MosqueScope, string> = {
  all: 'الحرمين الشريفين (مكة والمدينة)',
  'المسجد الحرام': 'المسجد الحرام (مكة)',
  'المسجد النبوي': 'المسجد النبوي (المدينة)',
};

export const APPLICANT_STATUS_LABELS: Record<ApplicantStatus, string> = {
  pending: 'قيد الفرز',
  accepted: 'مقبول',
  rejected: 'مرفوض',
};

export const MAX_XLSX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_XLSX_UPLOAD_ROWS = 5000;
export const MAX_XLSX_UPLOAD_COLUMNS = 20;
const MAX_IMPORT_ROWS = MAX_XLSX_UPLOAD_ROWS;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const VALID_DELEGATED_SET = new Set<string>(DELEGATED_PERMISSIONS);

export function parseDelegatedPermissions(
  raw?: string | readonly string[] | null
): DelegatedPermission[] {
  if (!raw) return [];
  const parts = Array.isArray(raw) ? raw : String(raw).split(',');
  const out: DelegatedPermission[] = [];
  for (const part of parts) {
    const clean = String(part).trim();
    if (clean === 'none' || !clean) continue;
    if (VALID_DELEGATED_SET.has(clean) && !out.includes(clean as DelegatedPermission)) {
      out.push(clean as DelegatedPermission);
    }
  }
  return out;
}

export function serializeDelegatedPermissions(
  perms?: readonly DelegatedPermission[] | null
): string {
  const clean = parseDelegatedPermissions(perms ?? []);
  return clean.length > 0 ? clean.join(',') : 'none';
}

export function hasDelegatedPermission(
  user: Pick<AuthUser, 'role' | 'delegatedPermissions'>,
  permission: DelegatedPermission
): boolean {
  if (user.role === 'admin' || user.role === 'supervisor') return true;
  if (user.role === 'operator') {
    return Array.isArray(user.delegatedPermissions) && user.delegatedPermissions.includes(permission);
  }
  return false;
}

export function getUserRoleDisplayLabel(
  user: Pick<AuthUser, 'role' | 'mosqueScope' | 'agencyName'>
): string {
  if (user.role === 'admin') {
    return 'الأدمن العام · مكة والمدينة';
  }
  const mosqueShort = user.mosqueScope === 'المسجد الحرام' ? 'المسجد الحرام' : 'المسجد النبوي';
  if (user.role === 'supervisor') {
    return `مشرف وضابط اتصال ${mosqueShort}`;
  }
  if (user.role === 'agency') {
    return user.agencyName?.trim()
      ? `حساب ${user.agencyName.trim()}`
      : `حساب وكالة · ${mosqueShort}`;
  }
  return `موظف خدمة الوكالات · ${mosqueShort}`;
}

export function normalizeScopeForRole(
  role: UserRole,
  requestedScope?: string
): { valid: true; scope: MosqueScope } | { valid: false; error: string } {
  if (role === 'admin') {
    return { valid: true, scope: 'all' };
  }
  if (requestedScope === 'المسجد الحرام' || requestedScope === 'المسجد النبوي') {
    return { valid: true, scope: requestedScope };
  }
  return {
    valid: false,
    error: 'يجب تحديد النطاق الجغرافي (المسجد الحرام أو المسجد النبوي) لحساب المشرف أو الموظف أو الوكالة.',
  };
}

export function canUserAccessMosque(
  user: Pick<AuthUser, 'role' | 'mosqueScope'>,
  mosque: MosqueType
): boolean {
  if (user.role === 'admin' && user.mosqueScope === 'all') {
    return true;
  }
  return user.mosqueScope === mosque;
}

export function canUserAccessOpportunity(
  user: Pick<AuthUser, 'role' | 'mosqueScope' | 'agencyName'>,
  opportunity: Pick<VolunteerOpportunity, 'mosque' | 'agencyName'>
): boolean {
  if (!canUserAccessMosque(user, opportunity.mosque)) return false;
  if (user.role === 'agency') {
    return opportunity.agencyName.trim() === (user.agencyName ?? '').trim();
  }
  return true;
}

export function canUserReviewOpportunity(
  user: Pick<AuthUser, 'role' | 'mosqueScope' | 'delegatedPermissions'>,
  mosque: MosqueType
): boolean {
  if (!canUserAccessMosque(user, mosque)) return false;
  if (user.role === 'admin' || user.role === 'supervisor') return true;
  if (user.role === 'operator') {
    return hasDelegatedPermission(user, 'review_opportunities');
  }
  return false;
}

export function canUserDeleteOpportunity(
  user: Pick<AuthUser, 'role' | 'mosqueScope'>,
  mosque: MosqueType
): boolean {
  if (!canUserAccessMosque(user, mosque)) return false;
  return user.role === 'admin' || user.role === 'supervisor';
}

export function canUserEditOpportunity(
  user: Pick<AuthUser, 'id' | 'role' | 'mosqueScope' | 'agencyName' | 'delegatedPermissions'>,
  opportunity: Pick<VolunteerOpportunity, 'mosque' | 'agencyName' | 'status' | 'createdByUserId'>
): boolean {
  if (!canUserAccessOpportunity(user, opportunity)) return false;
  if (user.role === 'admin' || user.role === 'supervisor') return true;
  if (user.role === 'operator' && hasDelegatedPermission(user, 'review_opportunities')) {
    return true;
  }
  if (user.role === 'agency') {
    return opportunity.status === 'pending' || opportunity.status === 'returned';
  }
  if (user.role === 'operator') {
    return (
      opportunity.createdByUserId === user.id &&
      (opportunity.status === 'pending' || opportunity.status === 'returned')
    );
  }
  return false;
}

export function canUserImportOrScreenApplicants(
  user: Pick<AuthUser, 'role' | 'mosqueScope' | 'delegatedPermissions'>,
  mosque: MosqueType
): boolean {
  if (!canUserAccessMosque(user, mosque)) return false;
  if (user.role === 'admin' || user.role === 'supervisor') return true;
  if (user.role === 'operator') {
    return hasDelegatedPermission(user, 'manage_screening');
  }
  return false;
}

export function canUserScreenApplicants(
  user: Pick<AuthUser, 'role' | 'mosqueScope' | 'agencyName' | 'delegatedPermissions'>,
  opportunity: Pick<VolunteerOpportunity, 'mosque' | 'agencyName'>
): boolean {
  if (!canUserAccessOpportunity(user, opportunity)) return false;
  if (user.role === 'admin' || user.role === 'supervisor') return true;
  if (user.role === 'agency') return true;
  if (user.role === 'operator') {
    return hasDelegatedPermission(user, 'manage_screening');
  }
  return false;
}

export function canUserManageHoursAndReports(
  user: Pick<AuthUser, 'role' | 'mosqueScope' | 'delegatedPermissions'>,
  mosque: MosqueType
): boolean {
  if (!canUserAccessMosque(user, mosque)) return false;
  if (user.role === 'admin' || user.role === 'supervisor') return true;
  if (user.role === 'operator') {
    return hasDelegatedPermission(user, 'manage_hours_reports');
  }
  return false;
}

export function canUserManageTeamUsers(
  actor: Pick<AuthUser, 'role' | 'mosqueScope'>,
  target?: Pick<AuthUser, 'role' | 'mosqueScope'>
): boolean {
  if (actor.role === 'admin') return true;
  if (actor.role === 'supervisor') {
    if (!target) return true;
    return target.role === 'operator' && target.mosqueScope === actor.mosqueScope;
  }
  return false;
}

export function canUserCancelOpportunity(
  user: Pick<AuthUser, 'role' | 'mosqueScope' | 'agencyName' | 'delegatedPermissions'>,
  opportunity: Pick<VolunteerOpportunity, 'mosque' | 'agencyName' | 'status'>
): boolean {
  if (opportunity.status === 'cancelled' || opportunity.status === 'closed') return false;
  if (!canUserAccessOpportunity(user, opportunity)) return false;
  if (user.role === 'admin' || user.role === 'supervisor' || user.role === 'agency') return true;
  if (user.role === 'operator') {
    return hasDelegatedPermission(user, 'review_opportunities');
  }
  return false;
}

export function canUserSubmitPermitCancellation(
  user: Pick<AuthUser, 'role' | 'mosqueScope'>,
  mosque: MosqueType
): boolean {
  return canUserAccessMosque(user, mosque);
}

export function canUserExecutePermitCancellation(
  user: Pick<AuthUser, 'role' | 'mosqueScope'> & {
    delegatedPermissions?: DelegatedPermission[];
  },
  mosque: MosqueType
): boolean {
  if (!canUserAccessMosque(user, mosque)) return false;
  if (user.role === 'admin' || user.role === 'supervisor') return true;
  if (user.role === 'operator') {
    return (
      hasDelegatedPermission(user, 'review_opportunities') ||
      hasDelegatedPermission(user, 'manage_screening')
    );
  }
  return false;
}

export function canUserResubmitPermitCancellation(
  user: Pick<AuthUser, 'id' | 'role' | 'mosqueScope' | 'agencyName'> & {
    delegatedPermissions?: DelegatedPermission[];
  },
  request: Pick<PermitCancellationRequest, 'status' | 'mosque' | 'agencyName' | 'requestedByUserId'>
): boolean {
  if (request.status !== 'returned') return false;
  if (!canUserAccessMosque(user, request.mosque)) return false;
  if (user.role === 'admin' || user.role === 'supervisor') return true;
  if (user.role === 'agency') {
    return request.agencyName.trim() === (user.agencyName ?? '').trim();
  }
  if (user.role === 'operator') {
    return (
      request.requestedByUserId === user.id ||
      hasDelegatedPermission(user, 'review_opportunities') ||
      hasDelegatedPermission(user, 'manage_screening')
    );
  }
  return false;
}

export function canUserManageBlacklist(user: Pick<AuthUser, 'role'>): boolean {
  return user.role === 'admin';
}

export function canUserViewAuditLogs(user: Pick<AuthUser, 'role'>): boolean {
  return user.role === 'admin' || user.role === 'supervisor';
}

export function filterItemsByMosqueScope<T extends { mosque: MosqueType }>(
  items: readonly T[],
  user: Pick<AuthUser, 'role' | 'mosqueScope'>
): T[] {
  if (user.role === 'admin' && user.mosqueScope === 'all') {
    return [...items];
  }
  return items.filter((item) => item.mosque === user.mosqueScope);
}

export function filterOpportunitiesForUser<T extends { mosque: MosqueType; agencyName: string }>(
  items: readonly T[],
  user: Pick<AuthUser, 'role' | 'mosqueScope' | 'agencyName'>
): T[] {
  return items.filter((item) => canUserAccessOpportunity(user, item));
}

export function sanitizeCellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
}

/**
 * Neutralizes spreadsheet formula injection (=, +, -, @, tab, CR) when exporting CSV/XLSX.
 */
export function neutralizeFormulaInjection(value: unknown): string {
  const clean = sanitizeCellText(value);
  if (!clean) return '';
  if (/^[=+\-@\t\r]/.test(clean)) {
    return `'${clean}`;
  }
  return clean;
}

function normalizeHeaderKey(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '') // strip Arabic diacritics
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[_\-/.:]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function mapColumnField(normalizedHeader: string): keyof ApplicantImportRow | null {
  if (!normalizedHeader) return null;
  if (
    normalizedHeader === 'اسم المتطوع' ||
    normalizedHeader === 'الاسم الكامل' ||
    normalizedHeader === 'الاسم' ||
    normalizedHeader === 'الاسم الرباعي' ||
    normalizedHeader === 'full name' ||
    normalizedHeader === 'fullname' ||
    normalizedHeader === 'volunteer name' ||
    normalizedHeader === 'name'
  ) {
    return 'fullName';
  }
  if (
    normalizedHeader === 'رقم الهويه' ||
    normalizedHeader === 'الهويه الوطنيه' ||
    normalizedHeader === 'الهويه' ||
    normalizedHeader === 'رقم الهويه الاقامه' ||
    normalizedHeader === 'الهويه الاقامه' ||
    normalizedHeader === 'رقم الاقامه' ||
    normalizedHeader === 'id number' ||
    normalizedHeader === 'national id' ||
    normalizedHeader === 'idnumber' ||
    normalizedHeader === 'id'
  ) {
    return 'idNumber';
  }
  if (
    normalizedHeader === 'الجوال' ||
    normalizedHeader === 'رقم الجوال' ||
    normalizedHeader === 'رقم الهاتف' ||
    normalizedHeader === 'الهاتف' ||
    normalizedHeader === 'phone' ||
    normalizedHeader === 'mobile'
  ) {
    return 'phone';
  }
  if (
    normalizedHeader === 'البريد الالكتروني' ||
    normalizedHeader === 'البريد' ||
    normalizedHeader === 'الايميل' ||
    normalizedHeader === 'email'
  ) {
    return 'email';
  }
  if (
    normalizedHeader === 'الجنس' ||
    normalizedHeader === 'النوع' ||
    normalizedHeader === 'gender' ||
    normalizedHeader === 'sex'
  ) {
    return 'gender';
  }
  if (
    normalizedHeader === 'الفئه العمريه' ||
    normalizedHeader === 'العمر' ||
    normalizedHeader === 'age group' ||
    normalizedHeader === 'age'
  ) {
    return 'ageGroup';
  }
  if (
    normalizedHeader === 'المدينه' ||
    normalizedHeader === 'منطقه الاقامه' ||
    normalizedHeader === 'city'
  ) {
    return 'city';
  }
  if (
    normalizedHeader === 'المؤهل' ||
    normalizedHeader === 'المؤهل العلمي' ||
    normalizedHeader === 'التخصص' ||
    normalizedHeader === 'qualification' ||
    normalizedHeader === 'education'
  ) {
    return 'qualification';
  }
  if (
    normalizedHeader === 'المهارات' ||
    normalizedHeader === 'الخبرات' ||
    normalizedHeader === 'المجال' ||
    normalizedHeader === 'skills' ||
    normalizedHeader === 'experience'
  ) {
    return 'skills';
  }
  if (
    normalizedHeader === 'الساعات السابقه' ||
    normalizedHeader === 'اجمالي الساعات السابقه' ||
    normalizedHeader === 'ساعات التطوع السابقه' ||
    normalizedHeader === 'previous hours' ||
    normalizedHeader === 'hours'
  ) {
    return 'previousHours';
  }
  if (normalizedHeader === 'ملاحظات' || normalizedHeader === 'notes') {
    return 'notes';
  }
  return null;
}

function normalizeGender(raw: string): VolunteerGender {
  const lower = raw.trim().toLowerCase();
  if (
    lower.includes('أنث') ||
    lower.includes('انث') ||
    lower === 'female' ||
    lower === 'f' ||
    lower === 'نسائي'
  ) {
    return 'أنثى';
  }
  return 'ذكر';
}

function normalizeAgeGroup(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '18 - 24 سنة';
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric) && numeric > 0 && numeric < 110) {
    if (numeric <= 24) return '18 - 24 سنة';
    if (numeric <= 34) return '25 - 34 سنة';
    if (numeric <= 44) return '35 - 44 سنة';
    if (numeric <= 54) return '45 - 54 سنة';
    return '55 سنة فأكثر';
  }
  return trimmed;
}

export interface ParsedPlatformImportResult {
  rows: ApplicantImportRow[];
  skipped: Array<{ rowNumber: number; reason: string; rawName?: string; rawId?: string }>;
  duplicateCount: number;
}

/**
 * Parses and validates raw spreadsheet objects exported from منصة العمل التطوعي.
 * Guards against prototype pollution keys and caps row count.
 */
export function parseVolunteeringPlatformRows(
  rawRows: ReadonlyArray<Record<string, unknown>>
): ParsedPlatformImportResult {
  const rows: ApplicantImportRow[] = [];
  const skipped: ParsedPlatformImportResult['skipped'] = [];
  const seenIds = new Set<string>();
  let duplicateCount = 0;

  const limited = rawRows.slice(0, MAX_IMPORT_ROWS);

  limited.forEach((rawObj, idx) => {
    const rowNumber = idx + 2; // 1-indexed header + row
    if (!rawObj || typeof rawObj !== 'object') {
      skipped.push({ rowNumber, reason: 'صف غير صالح' });
      return;
    }

    const mapped: Record<string, string> = Object.create(null);
    for (const [key, val] of Object.entries(rawObj)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      const field = mapColumnField(normalizeHeaderKey(key));
      if (field) {
        mapped[field] = sanitizeCellText(val);
      }
    }

    const fullName = mapped.fullName ?? '';
    const rawId = mapped.idNumber ?? '';
    const idNumber = normalizeStrictTenDigitId(rawId);

    if (!fullName && !idNumber) {
      return; // ignore blank trailing rows
    }

    if (fullName.length < 3) {
      skipped.push({
        rowNumber,
        reason: 'الاسم الكامل مفقود أو أقصر من 3 أحرف',
        rawName: fullName,
        rawId,
      });
      return;
    }

    if (!idNumber || !isValidStrictTenDigitId(idNumber)) {
      skipped.push({
        rowNumber,
        reason: 'رقم الهوية / الإقامة يجب أن يتكون من 10 أرقام فقط',
        rawName: fullName,
        rawId,
      });
      return;
    }

    if (seenIds.has(idNumber)) {
      duplicateCount += 1;
      skipped.push({
        rowNumber,
        reason: 'تكرار رقم الهوية داخل نفس الملف',
        rawName: fullName,
        rawId: idNumber,
      });
      return;
    }
    seenIds.add(idNumber);

    const parsedHours = Number(mapped.previousHours ?? 0);
    const previousHours =
      Number.isFinite(parsedHours) && parsedHours >= 0 && parsedHours <= 50000
        ? Math.round(parsedHours * 10) / 10
        : 0;

    rows.push({
      fullName: fullName.slice(0, 120),
      idNumber,
      phone: (mapped.phone ?? '').replace(/\s+/g, '').slice(0, 24),
      email: (mapped.email ?? '').slice(0, 120),
      gender: normalizeGender(mapped.gender ?? ''),
      ageGroup: normalizeAgeGroup(mapped.ageGroup ?? ''),
      city: (mapped.city ?? '').slice(0, 64),
      qualification: (mapped.qualification ?? '').slice(0, 100),
      skills: (mapped.skills ?? '').slice(0, 200),
      previousHours,
      notes: (mapped.notes ?? '').slice(0, 250),
    });
  });

  if (rawRows.length > MAX_IMPORT_ROWS) {
    skipped.push({
      rowNumber: MAX_IMPORT_ROWS + 2,
      reason: `تم تجاوز الحد الأقصى للاستيراد (${MAX_IMPORT_ROWS} متقدم لكل ملف).`,
    });
  }

  return { rows, skipped, duplicateCount };
}

function extractExcelCellScalarValue(raw: ExcelJS.CellValue): string {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') {
    return String(raw);
  }
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? '' : raw.toISOString().slice(0, 10);
  }
  if (typeof raw === 'object') {
    // Ignore formulas/sharedFormulas completely; read cached result only
    if ('formula' in raw || 'sharedFormula' in raw) {
      const cached = raw.result;
      if (cached === null || cached === undefined) return '';
      if (typeof cached === 'string' || typeof cached === 'number' || typeof cached === 'boolean') {
        return String(cached);
      }
      if (cached instanceof Date) {
        return Number.isNaN(cached.getTime()) ? '' : cached.toISOString().slice(0, 10);
      }
      return '';
    }
    if ('richText' in raw && Array.isArray(raw.richText)) {
      return raw.richText
        .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
        .join('');
    }
    if ('text' in raw && typeof raw.text === 'string') {
      return raw.text;
    }
    if ('error' in raw) {
      return '';
    }
  }
  return '';
}

export function validateXlsxUploadMetadata(file: { name: string; size: number }): string | null {
  const lower = file.name.trim().toLowerCase();
  if (!lower.endsWith('.xlsx')) {
    return 'يرجى اختيار ملف Excel بصيغة .xlsx فقط مسحوب من منصة العمل التطوعي.';
  }
  if (file.size <= 0) {
    return 'ملف Excel فارغ ولا يحتوي على بيانات.';
  }
  if (file.size > MAX_XLSX_UPLOAD_BYTES) {
    return 'الحد الأقصى لحجم ملف Excel المستورد هو 5 ميجابايت.';
  }
  return null;
}

/**
 * Parses an uploaded .xlsx buffer using ExcelJS.
 * Enforces .xlsx-only, <= 5 MB, <= 5,000 rows, <= 20 columns, and reads cached cell values only
 * (ignoring formulas and macros).
 */
export async function parseApplicantsXlsxBuffer(
  buffer: ArrayBuffer | Uint8Array,
  filename?: string
): Promise<ParsedPlatformImportResult> {
  if (filename !== undefined) {
    const lower = filename.trim().toLowerCase();
    if (!lower.endsWith('.xlsx')) {
      throw new Error('يرجى اختيار ملف Excel بصيغة .xlsx فقط مسحوب من منصة العمل التطوعي.');
    }
  }

  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength === 0) {
    throw new Error('ملف Excel فارغ ولا يحتوي على بيانات.');
  }
  if (bytes.byteLength > MAX_XLSX_UPLOAD_BYTES) {
    throw new Error('الحد الأقصى لحجم ملف Excel المستورد هو 5 ميجابايت.');
  }
  if (bytes.byteLength < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error('الملف المرفوع ليس ملف .xlsx صالحاً.');
  }

  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  try {
    const arrayBufferSlice = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    );
    await workbook.xlsx.load(arrayBufferSlice as unknown as Parameters<ExcelJS.Xlsx['load']>[0], {
      ignoreNodes: ['oleObjects', 'controls'],
    });
  } catch {
    throw new Error('تعذر قراءة ملف .xlsx. تأكد من سلامة الملف وأنه بصيغة Excel .xlsx.');
  }

  const worksheet = workbook.worksheets[0];
  if (!worksheet) {
    throw new Error('الملف لا يحتوي على أي ورقة بيانات.');
  }

  if (worksheet.actualRowCount > MAX_XLSX_UPLOAD_ROWS) {
    throw new Error('تم تجاوز الحد الأقصى لعدد الصفوف المسموح به في ملف Excel (5,000 صف كحد أقصى).');
  }
  if (worksheet.actualColumnCount > MAX_XLSX_UPLOAD_COLUMNS) {
    throw new Error('تم تجاوز الحد الأقصى لعدد الأعمدة المسموح به في ملف Excel (20 عموداً كحد أقصى).');
  }

  const headerByCol = new Map<number, string>();
  const rawRows: Array<Record<string, unknown>> = [];
  let nonEmptyRowCount = 0;
  let headerParsed = false;

  worksheet.eachRow({ includeEmpty: false }, (row) => {
    const cellValues = new Map<number, string>();
    row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      if (colNumber > MAX_XLSX_UPLOAD_COLUMNS) {
        throw new Error('تم تجاوز الحد الأقصى لعدد الأعمدة المسموح به في ملف Excel (20 عموداً كحد أقصى).');
      }
      const val = sanitizeCellText(extractExcelCellScalarValue(cell.value));
      if (val !== '') {
        cellValues.set(colNumber, val);
      }
    });

    if (cellValues.size === 0) {
      return;
    }

    nonEmptyRowCount += 1;
    if (nonEmptyRowCount > MAX_XLSX_UPLOAD_ROWS) {
      throw new Error('تم تجاوز الحد الأقصى لعدد الصفوف المسموح به في ملف Excel (5,000 صف كحد أقصى).');
    }

    if (!headerParsed) {
      for (const [colNumber, headerVal] of cellValues.entries()) {
        if (!FORBIDDEN_KEYS.has(headerVal)) {
          headerByCol.set(colNumber, headerVal);
        }
      }
      headerParsed = true;
      return;
    }

    const rowObj: Record<string, unknown> = Object.create(null);
    for (const [colNumber, headerName] of headerByCol.entries()) {
      rowObj[headerName] = cellValues.get(colNumber) ?? '';
    }
    rawRows.push(rowObj);
  });

  return parseVolunteeringPlatformRows(rawRows);
}

export interface TawakkalnaExportRow {
  DocumentNo: string;
  ReferenceNo: string;
  ExpirationDate: string;
  'CA.VolunteerNumber': string;
  'CA.VolunteerType': string;
}

const TAWAKKALNA_VOLUNTEER_TYPE = 'فردي - منصة العمل التطوعي';

function formatTawakkalnaExpirationDate(rawEndDate: string): string {
  const trimmed = sanitizeCellText(rawEndDate);
  const dateMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  if (dateMatch) {
    return `${dateMatch[1]} 00:00:00`;
  }
  return trimmed;
}

function getShortHijriYear(rawIsoDate: string): string {
  const dateMatch = sanitizeCellText(rawIsoDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
  const targetDate = dateMatch
    ? new Date(Date.UTC(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3])))
    : new Date();
  try {
    const formatted = new Intl.DateTimeFormat('en-US-u-ca-islamic-umalqura', {
      year: 'numeric',
      timeZone: 'UTC',
    }).format(targetDate);
    const digits = formatted
      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .replace(/\D/g, '');
    if (digits.length >= 2) {
      return digits.slice(-2);
    }
  } catch {
    // Fallback if Islamic Um al-Qura calendar is unavailable in runtime
  }
  return '48';
}

function buildTawakkalnaVolunteerNumber(
  mosque: MosqueType,
  endDate: string,
  opportunityId: number | undefined,
  index: number
): string {
  const mosquePrefix = mosque === 'المسجد النبوي' ? 'MED' : 'MEK';
  const hijriYear2 = getShortHijriYear(endDate);
  const oppBase = opportunityId && Number.isInteger(opportunityId) && opportunityId > 0 ? opportunityId : 1;
  const sequence = String(oppBase * 1000 + index + 1).padStart(4, '0');
  return `${mosquePrefix}-${hijriYear2}-${sequence}`;
}

export function buildTawakkalnaExportRows(
  applicants: readonly VolunteerApplicant[],
  opportunity: Pick<VolunteerOpportunity, 'mosque' | 'endDate'> & { id?: number }
): TawakkalnaExportRow[] {
  const accepted = applicants.filter((a) => a.screeningStatus === 'accepted');
  const expirationDate = formatTawakkalnaExpirationDate(opportunity.endDate);
  return accepted.map((applicant, idx) => {
    const idValue = neutralizeFormulaInjection(
      normalizeStrictTenDigitId(applicant.idNumber) || applicant.idNumber
    );
    return {
      DocumentNo: idValue,
      ReferenceNo: idValue,
      ExpirationDate: neutralizeFormulaInjection(expirationDate),
      'CA.VolunteerNumber': buildTawakkalnaVolunteerNumber(
        opportunity.mosque,
        opportunity.endDate,
        opportunity.id,
        idx
      ),
      'CA.VolunteerType': TAWAKKALNA_VOLUNTEER_TYPE,
    };
  });
}

export const TAWAKKALNA_EXPORT_HEADERS: Array<keyof TawakkalnaExportRow> = [
  'DocumentNo',
  'ReferenceNo',
  'ExpirationDate',
  'CA.VolunteerNumber',
  'CA.VolunteerType',
];

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function tawakkalnaRowsToCsv(rows: readonly TawakkalnaExportRow[]): string {
  const headers = TAWAKKALNA_EXPORT_HEADERS;
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCsvCell(row[h])).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

export function generateVolunteeringPlatformSampleRows(mosque: MosqueType): Array<Record<string, string | number>> {
  const city = mosque === 'المسجد الحرام' ? 'مكة المكرمة' : 'المدينة المنورة';
  return [
    {
      'الاسم الكامل': 'بندر بن صالح المحمادي',
      'رقم الهوية': '1093456112',
      'رقم الجوال': '0551234901',
      'البريد الإلكتروني': 'bandar.m@example.sa',
      'الجنس': 'ذكر',
      'الفئة العمرية': '25 - 34 سنة',
      'المدينة': city,
      'المؤهل العلمي': 'بكالوريوس شريعة',
      'المهارات': 'إرشاد الزوار، العمل الجماعي، الإنجليزية',
      'الساعات السابقة': 48,
      'ملاحظات': 'خبرة موسم رمضان',
    },
    {
      'الاسم الكامل': 'عبدالله بن حسن القرشي',
      'رقم الهوية': '1102345678',
      'رقم الجوال': '0509876123',
      'البريد الإلكتروني': 'a.qurashi@example.sa',
      'الجنس': 'ذكر',
      'الفئة العمرية': '18 - 24 سنة',
      'المدينة': city,
      'المؤهل العلمي': 'طالب جامعي',
      'المهارات': 'تنظيم الحشود، خدمة ضيوف الرحمن',
      'الساعات السابقة': 22,
      'ملاحظات': '',
    },
    {
      'الاسم الكامل': 'فاطمة بنت عبدالرحمن الأنصاري',
      'رقم الهوية': '1087654329',
      'رقم الجوال': '0543219870',
      'البريد الإلكتروني': 'fatima.a@example.sa',
      'الجنس': 'أنثى',
      'الفئة العمرية': '25 - 34 سنة',
      'المدينة': city,
      'المؤهل العلمي': 'بكالوريوس ترجمة',
      'المهارات': 'الترجمة الفورية، الإنجليزية والفرنسية',
      'الساعات السابقة': 64,
      'ملاحظات': 'متطوعة متميزة',
    },
    {
      'الاسم الكامل': 'محمد بن إبراهيم الثبيتي',
      'رقم الهوية': '1074561230',
      'رقم الجوال': '0567890124',
      'البريد الإلكتروني': 'm.thubaiti@example.sa',
      'الجنس': 'ذكر',
      'الفئة العمرية': '35 - 44 سنة',
      'المدينة': city,
      'المؤهل العلمي': 'ماجستير إدارة عامة',
      'المهارات': 'القيادة الميدانية، إدارة الفرق',
      'الساعات السابقة': 90,
      'ملاحظات': '',
    },
    {
      'الاسم الكامل': 'أنس بن طلال الجهني',
      'رقم الهوية': '1119988776',
      'رقم الجوال': '0534455667',
      'البريد الإلكتروني': 'anas.j@example.sa',
      'الجنس': 'ذكر',
      'الفئة العمرية': '18 - 24 سنة',
      'المدينة': city,
      'المؤهل العلمي': 'الثانوية العامة',
      'المهارات': 'الإسعافات الأولية، خدمة كبار السن',
      'الساعات السابقة': 12,
      'ملاحظات': '',
    },
  ];
}
