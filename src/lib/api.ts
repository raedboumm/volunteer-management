import type {
  AdminUserView,
  ApplicantImportRow,
  ApplicantStatus,
  AuditEntityType,
  AuthUser,
  BlacklistEntry,
  BlacklistStatus,
  CheckVolunteerIdResponse,
  ClosingReport,
  ClosingReportFormInput,
  DelegatedPermission,
  MosqueScope,
  MosqueType,
  OpportunityAdminReviewInput,
  OpportunityFilterCriteria,
  OpportunityFormInput,
  ParticipationFilterCriteria,
  ParticipationFormInput,
  PermitCancellationFormInput,
  PermitCancellationRequest,
  UserRole,
  UserStatus,
  VolunteerApplicant,
  VolunteerAuditEntry,
  VolunteerDashboardStats,
  VolunteerOpportunity,
  VolunteerParticipation,
  VolunteerProfile,
} from './types';

const TOKEN_STORAGE_KEY = 'prh_volunteer_token';
export const SERVER_UNREACHABLE_MESSAGE = 'تعذر الاتصال بالخادم. يرجى المحاولة لاحقاً.';

export function getStoredToken(): string {
  try {
    return window.sessionStorage.getItem(TOKEN_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setStoredToken(token: string): void {
  try {
    if (token) {
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      headers,
    });
  } catch {
    throw new Error(SERVER_UNREACHABLE_MESSAGE);
  }

  const contentType = response.headers.get('content-type') ?? '';
  const isJsonResponse = contentType.toLowerCase().includes('application/json');

  if (!response.ok) {
    if (!isJsonResponse) {
      const err = new Error(SERVER_UNREACHABLE_MESSAGE) as Error & { status?: number };
      err.status = response.status;
      throw err;
    }

    let message = `فشل الطلب (${response.status})`;
    let fieldErrors: Record<string, string> | undefined;
    let errorCode: string | undefined;
    try {
      const body = (await response.json()) as {
        error?: string;
        errors?: Record<string, string>;
        code?: string;
      };
      if (body.error) {
        message = body.error;
      } else if (
        response.status === 404 ||
        response.status === 405 ||
        response.status >= 500
      ) {
        message = SERVER_UNREACHABLE_MESSAGE;
      }
      if (body.errors) fieldErrors = body.errors;
      if (body.code) errorCode = body.code;
    } catch {
      message = SERVER_UNREACHABLE_MESSAGE;
    }

    const err = new Error(message) as Error & {
      status?: number;
      fieldErrors?: Record<string, string>;
      code?: string;
    };
    err.status = response.status;
    err.fieldErrors = fieldErrors;
    if (errorCode) err.code = errorCode;
    throw err;
  }

  if (!isJsonResponse) {
    const err = new Error(SERVER_UNREACHABLE_MESSAGE) as Error & { status?: number };
    err.status = response.status;
    throw err;
  }

  try {
    return (await response.json()) as T;
  } catch {
    const err = new Error(SERVER_UNREACHABLE_MESSAGE) as Error & { status?: number };
    err.status = response.status;
    throw err;
  }
}

async function triggerAuthorizedDownload(url: string, fallbackFilename: string): Promise<string> {
  const token = getStoredToken();
  let response: Response;
  try {
    response = await fetch(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  } catch {
    throw new Error(SERVER_UNREACHABLE_MESSAGE);
  }

  const contentType = response.headers.get('content-type') ?? '';
  const isJsonResponse = contentType.toLowerCase().includes('application/json');

  if (!response.ok) {
    if (!isJsonResponse) {
      const err = new Error(SERVER_UNREACHABLE_MESSAGE) as Error & { status?: number };
      err.status = response.status;
      throw err;
    }

    let message = `فشل التنزيل (${response.status})`;
    try {
      const body = (await response.json()) as { error?: string };
      if (body.error) {
        message = body.error;
      } else if (
        response.status === 404 ||
        response.status === 405 ||
        response.status >= 500
      ) {
        message = SERVER_UNREACHABLE_MESSAGE;
      }
    } catch {
      message = SERVER_UNREACHABLE_MESSAGE;
    }
    const err = new Error(message) as Error & { status?: number };
    err.status = response.status;
    throw err;
  }

  if (contentType.toLowerCase().includes('text/html')) {
    const err = new Error(SERVER_UNREACHABLE_MESSAGE) as Error & { status?: number };
    err.status = response.status;
    throw err;
  }

  const disposition = response.headers.get('Content-Disposition') ?? '';
  const match = disposition.match(/filename="?([^";]+)"?/i);
  const filename = match?.[1] || fallbackFilename;

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(objectUrl);
  return filename;
}

export async function login(
  username: string,
  password: string
): Promise<{ user: AuthUser; token: string; mustChangePassword?: boolean }> {
  const result = await apiFetch<{ user: AuthUser; token: string; mustChangePassword?: boolean }>(
    '/api/auth/login',
    {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }
  );
  setStoredToken(result.token);
  return result;
}

export function changePassword(
  currentPassword: string,
  newPassword: string
): Promise<{ user: AuthUser }> {
  return apiFetch<{ user: AuthUser }>('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export async function fetchMe(): Promise<AuthUser | null> {
  const token = getStoredToken();
  if (!token) return null;

  try {
    const res = await apiFetch<{ user: AuthUser }>('/api/auth/me');
    return res.user;
  } catch (err) {
    const status = (err as { status?: number })?.status;
    if (status === 401 || status === 403) {
      setStoredToken('');
    }
    return null;
  }
}

export async function logout(): Promise<void> {
  const token = getStoredToken();
  try {
    if (token) {
      await apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
    }
  } catch {
    // Ignore transport failure on logout so local session token is still cleared
  } finally {
    setStoredToken('');
  }
}

// Dashboard
export function fetchDashboard(): Promise<{
  stats: VolunteerDashboardStats;
  recentAuditLogs: VolunteerAuditEntry[];
  usersCount: number;
}> {
  return apiFetch('/api/dashboard');
}

// Opportunities (ن-1)
export function fetchOpportunities(
  criteria?: Partial<OpportunityFilterCriteria>
): Promise<{ opportunities: VolunteerOpportunity[]; totalCount: number }> {
  const qs = new URLSearchParams();
  if (criteria?.search?.trim()) qs.set('search', criteria.search.trim());
  if (criteria?.mosque && criteria.mosque !== 'all') qs.set('mosque', criteria.mosque);
  if (criteria?.status && criteria.status !== 'all') qs.set('status', criteria.status);
  if (criteria?.field?.trim()) qs.set('field', criteria.field.trim());
  const suffix = qs.toString();
  return apiFetch(`/api/opportunities${suffix ? `?${suffix}` : ''}`);
}

export function createOpportunityRequest(
  input: OpportunityFormInput
): Promise<{ opportunity: VolunteerOpportunity }> {
  return apiFetch('/api/opportunities', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateOpportunityRequest(
  id: number,
  input: OpportunityFormInput
): Promise<{ opportunity: VolunteerOpportunity }> {
  return apiFetch(`/api/opportunities/${id}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export function reviewOpportunityRequest(
  id: number,
  review: OpportunityAdminReviewInput
): Promise<{ opportunity: VolunteerOpportunity }> {
  return apiFetch(`/api/opportunities/${id}/review`, {
    method: 'PATCH',
    body: JSON.stringify(review),
  });
}

export function cancelOpportunityRequest(
  id: number,
  reason: string
): Promise<{ opportunity: VolunteerOpportunity }> {
  return apiFetch(`/api/opportunities/${id}/cancel`, {
    method: 'PATCH',
    body: JSON.stringify({ reason }),
  });
}

export function deleteOpportunityRequest(id: number): Promise<{ ok: boolean }> {
  return apiFetch(`/api/opportunities/${id}`, { method: 'DELETE' });
}

// Applicant Screening & Tawakkalna Workflow (Stage 2)
export function fetchOpportunityApplicants(opportunityId: number): Promise<{
  opportunity: VolunteerOpportunity;
  applicants: VolunteerApplicant[];
}> {
  return apiFetch(`/api/opportunities/${opportunityId}/applicants`);
}

export function importOpportunityApplicants(
  opportunityId: number,
  rows: ApplicantImportRow[]
): Promise<{
  insertedCount: number;
  updatedCount: number;
  duplicateCount: number;
  skipped: Array<{ rowNumber: number; reason: string; rawName?: string; rawId?: string }>;
  blockedHits?: Array<{ fullName: string; idNumber: string; message: string }>;
  applicants: VolunteerApplicant[];
  opportunity: VolunteerOpportunity;
}> {
  return apiFetch(`/api/opportunities/${opportunityId}/applicants/import`, {
    method: 'POST',
    body: JSON.stringify({ rows }),
  });
}

export function updateApplicantStatus(
  applicantId: number,
  status: ApplicantStatus,
  screeningNotes?: string
): Promise<{
  applicant: VolunteerApplicant;
  opportunity: VolunteerOpportunity;
}> {
  return apiFetch(`/api/applicants/${applicantId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status, screeningNotes }),
  });
}

export function bulkUpdateApplicantsStatus(
  opportunityId: number,
  applicantIds: number[],
  status: ApplicantStatus,
  screeningNotes?: string
): Promise<{
  updatedCount: number;
  applicants: VolunteerApplicant[];
  opportunity: VolunteerOpportunity;
}> {
  return apiFetch(`/api/opportunities/${opportunityId}/applicants/bulk-status`, {
    method: 'POST',
    body: JSON.stringify({ applicantIds, status, screeningNotes }),
  });
}

export function finalizeOpportunityScreening(
  opportunityId: number,
  syncToN2: boolean
): Promise<{
  opportunity: VolunteerOpportunity;
  acceptedCount: number;
  syncedToN2Count: number;
}> {
  return apiFetch(`/api/opportunities/${opportunityId}/applicants/finalize`, {
    method: 'POST',
    body: JSON.stringify({ syncToN2 }),
  });
}

export function downloadVolunteeringSampleTemplate(mosque: MosqueType): Promise<string> {
  const qs = new URLSearchParams({ mosque });
  return triggerAuthorizedDownload(
    `/api/screening/sample-template?${qs.toString()}`,
    'volunteering-platform-template.xlsx'
  );
}

export function downloadTawakkalnaExport(
  opportunityId: number,
  format: 'xlsx' | 'csv'
): Promise<string> {
  const dateStamp = new Date().toISOString().slice(0, 10);
  return triggerAuthorizedDownload(
    `/api/opportunities/${opportunityId}/applicants/tawakkalna-export?format=${format}`,
    `tawakkalna-volunteers-opp-${opportunityId}-${dateStamp}.${format}`
  );
}

// Volunteers & Hours Ledger (ن-2)
export function checkVolunteerId(idNumber: string): Promise<CheckVolunteerIdResponse> {
  return apiFetch(`/api/volunteers/check/${encodeURIComponent(idNumber.trim())}`);
}

export function fetchVolunteers(): Promise<{ volunteers: VolunteerProfile[] }> {
  return apiFetch('/api/volunteers');
}

export function fetchParticipations(
  criteria?: Partial<ParticipationFilterCriteria>
): Promise<{ participations: VolunteerParticipation[]; totalCount: number }> {
  const qs = new URLSearchParams();
  if (criteria?.opportunityId && criteria.opportunityId !== 'all') {
    qs.set('opportunityId', String(criteria.opportunityId));
  }
  if (criteria?.search?.trim()) qs.set('search', criteria.search.trim());
  if (criteria?.field?.trim()) qs.set('field', criteria.field.trim());
  if (criteria?.gender && criteria.gender !== 'all') qs.set('gender', criteria.gender);
  const suffix = qs.toString();
  return apiFetch(`/api/participations${suffix ? `?${suffix}` : ''}`);
}

export function createParticipationRecord(
  input: ParticipationFormInput
): Promise<{ participation: VolunteerParticipation }> {
  return apiFetch('/api/participations', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateParticipationRecord(
  id: number,
  input: ParticipationFormInput
): Promise<{ participation: VolunteerParticipation }> {
  return apiFetch(`/api/participations/${id}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export function deleteParticipationRecord(id: number): Promise<{ ok: boolean }> {
  return apiFetch(`/api/participations/${id}`, { method: 'DELETE' });
}

export async function downloadParticipationsN2Export(
  criteria: Partial<ParticipationFilterCriteria>,
  format: 'csv' | 'json'
): Promise<string> {
  const qs = new URLSearchParams();
  qs.set('format', format);
  if (criteria.opportunityId && criteria.opportunityId !== 'all') {
    qs.set('opportunityId', String(criteria.opportunityId));
  }
  if (criteria.search?.trim()) qs.set('search', criteria.search.trim());
  if (criteria.field?.trim()) qs.set('field', criteria.field.trim());
  if (criteria.gender && criteria.gender !== 'all') qs.set('gender', criteria.gender);

  const dateStamp = new Date().toISOString().slice(0, 10);
  return triggerAuthorizedDownload(
    `/api/participations/export?${qs.toString()}`,
    `volunteer-hours-n2-${dateStamp}.${format}`
  );
}

// Closing Reports (ن-3)
export function fetchClosingReports(): Promise<{ reports: ClosingReport[] }> {
  return apiFetch('/api/closing-reports');
}

export function fetchClosingReportContext(opportunityId: number): Promise<{
  opportunity: VolunteerOpportunity;
  report: ClosingReport | null;
  n2Summary: { volunteersCount: number; totalHours: number; rowsCount: number };
}> {
  return apiFetch(`/api/closing-reports/opportunity/${opportunityId}`);
}

export function saveClosingReport(
  input: ClosingReportFormInput
): Promise<{ report: ClosingReport }> {
  return apiFetch('/api/closing-reports', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

// Permit Cancellations & Blacklist Governance
export function fetchPermitCancellations(): Promise<{ requests: PermitCancellationRequest[] }> {
  return apiFetch('/api/permit-cancellations');
}

export function createPermitCancellationRequest(
  input: PermitCancellationFormInput
): Promise<{ request: PermitCancellationRequest }> {
  return apiFetch('/api/permit-cancellations', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function executePermitCancellationRequest(
  id: number,
  options: string | { executionNotes?: string; addToBlacklist?: boolean } = ''
): Promise<{ request: PermitCancellationRequest; addedBlacklistEntries: BlacklistEntry[] }> {
  const payload =
    typeof options === 'string'
      ? { executionNotes: options, addToBlacklist: true }
      : {
          executionNotes: options.executionNotes ?? '',
          addToBlacklist: options.addToBlacklist !== false,
        };
  return apiFetch(`/api/permit-cancellations/${id}/execute`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function returnPermitCancellationRequest(
  id: number,
  returnNotes: string
): Promise<{ request: PermitCancellationRequest }> {
  return apiFetch(`/api/permit-cancellations/${id}/return`, {
    method: 'PATCH',
    body: JSON.stringify({ returnNotes }),
  });
}

export function resubmitPermitCancellationRequest(
  id: number,
  input: PermitCancellationFormInput
): Promise<{ request: PermitCancellationRequest }> {
  return apiFetch(`/api/permit-cancellations/${id}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export function fetchBlacklistEntries(params?: {
  search?: string;
  status?: 'all' | BlacklistStatus;
}): Promise<{ entries: BlacklistEntry[] }> {
  const qs = new URLSearchParams();
  if (params?.search?.trim()) qs.set('search', params.search.trim());
  if (params?.status && params.status !== 'all') qs.set('status', params.status);
  const suffix = qs.toString();
  return apiFetch(`/api/blacklist${suffix ? `?${suffix}` : ''}`);
}

export function adminUpdateBlacklistEntry(
  id: number,
  payload: {
    action: 'unblock' | 'keep' | 'edit';
    reason?: string;
    adminNotes?: string;
    opportunityOrEntityName?: string;
    agencyName?: string;
  }
): Promise<{ entry: BlacklistEntry }> {
  return apiFetch(`/api/blacklist/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

// Audit & Users (Admin & Scoped Supervisor)
export function fetchAdminAuditLogs(params: {
  search?: string;
  entityType?: 'all' | AuditEntityType;
  actor?: string;
}): Promise<{ entries: VolunteerAuditEntry[]; totalCount: number }> {
  const qs = new URLSearchParams();
  if (params.search?.trim()) qs.set('search', params.search.trim());
  if (params.entityType && params.entityType !== 'all') qs.set('entityType', params.entityType);
  if (params.actor?.trim()) qs.set('actor', params.actor.trim());
  const suffix = qs.toString();
  return apiFetch(`/api/admin/audit-logs${suffix ? `?${suffix}` : ''}`);
}

export function fetchAdminUsers(): Promise<{ users: AdminUserView[] }> {
  return apiFetch('/api/admin/users');
}

export function createAdminUser(payload: {
  username: string;
  fullName: string;
  password: string;
  role: UserRole;
  mosqueScope?: MosqueScope;
  agencyName?: string;
  delegatedPermissions?: DelegatedPermission[];
}): Promise<{ user: AdminUserView }> {
  return apiFetch('/api/admin/users', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateAdminUser(
  userId: number,
  updates: {
    fullName?: string;
    role?: UserRole;
    mosqueScope?: MosqueScope;
    status?: UserStatus;
    newPassword?: string;
    agencyName?: string;
    delegatedPermissions?: DelegatedPermission[];
  }
): Promise<{ user: AdminUserView }> {
  return apiFetch(`/api/admin/users/${userId}`, {
    method: 'PATCH',
    body: JSON.stringify(updates),
  });
}

export function deleteAdminUser(userId: number): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/users/${userId}`, {
    method: 'DELETE',
  });
}
