export type UserRole = 'admin' | 'supervisor' | 'operator' | 'agency';
export type MosqueScope = 'all' | 'المسجد الحرام' | 'المسجد النبوي';
export type UserStatus = 'active' | 'disabled';
export type RecordValidityStatus = 'active' | 'expiring_soon' | 'expired';
export type DelegatedPermission =
  | 'review_opportunities'
  | 'manage_screening'
  | 'manage_hours_reports';

export interface AuthUser {
  id: number;
  username: string;
  fullName: string;
  role: UserRole;
  mosqueScope: MosqueScope;
  status: UserStatus;
  agencyName?: string;
  delegatedPermissions?: DelegatedPermission[];
  mustChangePassword?: boolean;
}

export interface AdminUserView extends AuthUser {
  createdAt: string;
  lastLoginAt: string | null;
  createdRecordsCount: number;
  updatedRecordsCount: number;
}

// ============================================================================
// Legacy ID Registry Types (retained for backwards-compatible unit tests)
// ============================================================================
export interface IdFormInput {
  idNumber: string;
  startDate: string;
  expirationDate: string;
  nationality: string;
  dateOfBirth: string;
}

export interface IdRecord {
  id: number;
  idNumber: string;
  startDate: string;
  expirationDate: string;
  nationality: string;
  dateOfBirth: string;
  createdByUserId: number;
  createdByUsername: string;
  createdAt: string;
  updatedByUserId: number;
  updatedByUsername: string;
  updatedAt: string;
  updateCount: number;
}

export interface IdRecordAuditEntry {
  id: number;
  recordId: number;
  idNumber: string;
  action: 'created' | 'updated';
  performedByUsername: string;
  performedAt: string;
  summary: string;
  startDate: string;
  expirationDate: string;
  nationality: string;
  dateOfBirth: string;
}

export interface UpsertRecordResponse {
  action: 'created' | 'updated';
  message: string;
  record: IdRecord;
  duplicateWithOtherUser?: boolean;
}

export interface CheckIdResponse {
  exists: boolean;
  ownedByCurrentUser: boolean;
  normalizedIdNumber: string;
  record: IdRecord | null;
}

export interface RecordFilterCriteria {
  search: string;
  status: 'all' | RecordValidityStatus;
  nationality: string;
  actor: string;
  startFrom: string;
  startTo: string;
}

export interface NationalityBreakdownItem {
  nationality: string;
  count: number;
  percentage: number;
}

export interface ActorBreakdownItem {
  username: string;
  createdCount: number;
  updatedCount: number;
  totalActions: number;
}

export interface DailyActivityItem {
  date: string;
  created: number;
  updated: number;
}

export interface DashboardStats {
  totalRecords: number;
  activeCount: number;
  expiringSoonCount: number;
  expiredCount: number;
  totalUpdates: number;
  uniqueNationalities: number;
  nationalityBreakdown: NationalityBreakdownItem[];
  actorBreakdown: ActorBreakdownItem[];
  recentDailyActivity: DailyActivityItem[];
}

// ============================================================================
// Volunteer & Opportunities Management Types (ن-1 / ن-2 / ن-3)
// ============================================================================
export type MosqueType = 'المسجد الحرام' | 'المسجد النبوي';
export type GenderRequirement = 'ذكور' | 'إناث' | 'الجميع';
export type VolunteerGender = 'ذكر' | 'أنثى';
export type OpportunityStatus =
  | 'pending'
  | 'completed'
  | 'returned'
  | 'published'
  | 'closed'
  | 'cancelled';
export type PerformanceRating = 'ممتاز' | 'جيد جدًا' | 'جيد' | 'يحتاج تحسين';
export type ClosingDeadlineState = 'submitted' | 'upcoming' | 'due_soon' | 'overdue';

export interface OpportunityFormInput {
  // أولاً: بيانات الفرصة
  title: string;
  description: string;
  field: string;
  city: string;
  mosque: MosqueType;
  exactLocation: string;
  publishDate: string;
  startDate: string;
  endDate: string;
  shiftTimes: string;
  shiftStartTime?: string;
  shiftEndTime?: string;
  volunteerTasks: string;
  // ثانياً: المتطوعون المطلوبون
  volunteersNeeded: number;
  genderRequirement: GenderRequirement;
  ageGroup: string;
  qualification: string;
  requiredSkills: string;
  requiresInterviews: boolean;
  // ثالثاً: بيانات الوكالة وضابط الاتصال والفرق المشاركة
  agencyName: string;
  targetEntities?: string;
  liaisonName: string;
  liaisonPhone: string;
  liaisonEmail: string;
  approverName?: string;
  approverSignature?: string;
  requestDate: string;
}

export interface OpportunityAdminReviewInput {
  adminReceivedAt: string;
  status: OpportunityStatus;
  deficiencyNotes: string;
  platformLaunchDate: string;
  adminCoordinator: string;
}

export interface VolunteerOpportunity extends OpportunityFormInput {
  id: number;
  // رابعاً: يُعبأ من الإدارة العامة
  status: OpportunityStatus;
  adminReceivedAt: string;
  deficiencyNotes: string;
  platformLaunchDate: string;
  adminCoordinator: string;
  // System metadata & live aggregates
  createdByUserId: number;
  createdByUsername: string;
  createdAt: string;
  updatedByUserId: number;
  updatedByUsername: string;
  updatedAt: string;
  registeredVolunteersCount: number;
  totalRecordedHours: number;
  hasClosingReport: boolean;
  closingDeadlineState: ClosingDeadlineState;
  workingDaysSinceEnd: number;
  screeningFinalizedAt: string;
  screeningFinalizedBy: string;
  applicantsCount: number;
  acceptedApplicantsCount: number;
  cancellationReason?: string;
  cancelledAt?: string;
  cancelledByUsername?: string;
}

// ============================================================================
// Applicant Screening & Tawakkalna Workflow Types (Stage 2)
// ============================================================================
export type ApplicantStatus = 'pending' | 'accepted' | 'rejected';

export interface ApplicantImportRow {
  fullName: string;
  idNumber: string;
  phone: string;
  email: string;
  gender: VolunteerGender;
  ageGroup: string;
  city: string;
  qualification: string;
  skills: string;
  previousHours: number;
  notes?: string;
}

export interface VolunteerApplicant extends ApplicantImportRow {
  id: number;
  opportunityId: number;
  screeningStatus: ApplicantStatus;
  screeningNotes: string;
  screenedByUsername: string;
  screenedAt: string;
  importedByUsername: string;
  importedAt: string;
}

export interface VolunteerProfile {
  id: number;
  idNumber: string;
  fullName: string;
  gender: VolunteerGender;
  ageGroup: string;
  nationality: string;
  phone?: string;
  qualification?: string;
  totalHours: number;
  participationsCount: number;
  lastField: string;
  createdAt: string;
  updatedAt: string;
}

export interface CheckVolunteerIdResponse {
  exists: boolean;
  blacklisted: boolean;
  blacklistMessage?: string;
  normalizedIdNumber?: string;
  volunteer?: VolunteerProfile | null;
  blacklistEntry?: BlacklistEntry | null;
}

// ============================================================================
// Permit Cancellations & Blacklist Governance Types
// ============================================================================
export type PermitCancellationStatus = 'pending_execution' | 'returned' | 'executed';
export type BlacklistStatus = 'blocked' | 'unblocked';

export interface PermitCancellationVolunteerItem {
  volunteerName: string;
  idNumber: string;
}

export interface PermitCancellationFormInput {
  agencyName: string;
  mosque: MosqueType;
  opportunityId?: number | null;
  opportunityOrEntityName: string;
  volunteers: PermitCancellationVolunteerItem[];
  reason: string;
}

export interface PermitCancellationRequest {
  id: number;
  agencyName: string;
  mosque: MosqueType;
  opportunityId: number | null;
  opportunityOrEntityName: string;
  volunteers: PermitCancellationVolunteerItem[];
  reason: string;
  status: PermitCancellationStatus;
  blacklistApplied: boolean;
  returnNotes: string;
  returnedByUserId: number | null;
  returnedByUsername: string;
  returnedAt: string;
  requestedByUserId: number;
  requestedByUsername: string;
  requestedAt: string;
  executedByUserId: number | null;
  executedByUsername: string;
  executedAt: string;
  executionNote: string;
}

export interface BlacklistEntry {
  id: number;
  volunteerName: string;
  idNumber: string;
  agencyName: string;
  mosque: MosqueType;
  opportunityOrEntityName: string;
  cancelledDate: string;
  reason: string;
  status: BlacklistStatus;
  sourceCancellationId: number | null;
  createdByUsername: string;
  createdAt: string;
  updatedAt: string;
  adminDecisionBy: string;
  adminDecisionAt: string;
  adminNotes: string;
}

export interface ParticipationFormInput {
  opportunityId: number;
  volunteerName: string;
  idNumber: string;
  volunteeringField: string;
  ageGroup: string;
  gender: VolunteerGender;
  tasks: string;
  startDate: string;
  endDate: string;
  hoursCount: number;
  notes: string;
  nationality?: string;
  phone?: string;
}

export interface VolunteerParticipation {
  id: number;
  opportunityId: number;
  opportunityTitle: string;
  agencyName: string;
  mosque: MosqueType;
  volunteerId: number;
  volunteerName: string;
  idNumber: string;
  volunteeringField: string;
  ageGroup: string;
  gender: VolunteerGender;
  tasks: string;
  startDate: string;
  endDate: string;
  hoursCount: number;
  notes: string;
  recordedByUserId: number;
  recordedByUsername: string;
  createdAt: string;
  updatedAt: string;
}

export interface FieldPhotoItem {
  id: string;
  dataUrl: string;
  caption: string;
}

export interface ClosingReportFormInput {
  opportunityId: number;
  referenceNumber: string;
  reportDate: string;
  attachmentsNote: string;
  participatingVolunteersCount: number;
  totalVolunteerHours: number;
  beneficiariesCount: number | null;
  achievement1: string;
  achievement2: string;
  achievement3: string;
  overallRating: PerformanceRating;
  distinguishedVolunteers: string;
  challenges: string;
  suggestions: string;
  fieldPhotos: FieldPhotoItem[];
  endorserName: string;
  endorserTitle: string;
  endorserSignature: string;
  endorserDate: string;
  markOpportunityClosed?: boolean;
}

export interface ClosingReport extends ClosingReportFormInput {
  id: number;
  agencyName: string;
  opportunityTitle: string;
  mosque: MosqueType;
  exactLocation: string;
  startDate: string;
  endDate: string;
  liaisonName: string;
  submittedByUserId: number;
  submittedByUsername: string;
  createdAt: string;
  updatedAt: string;
}

export type AuditEntityType =
  | 'opportunity'
  | 'applicant'
  | 'participation'
  | 'closing_report'
  | 'permit_cancellation'
  | 'blacklist'
  | 'volunteer'
  | 'user';

export interface VolunteerAuditEntry {
  id: number;
  entityType: AuditEntityType;
  entityId: number;
  referenceCode: string;
  action:
    | 'created'
    | 'updated'
    | 'reviewed'
    | 'imported'
    | 'finalized'
    | 'closed'
    | 'cancelled'
    | 'executed'
    | 'blocked'
    | 'unblocked'
    | 'deleted'
    | 'lookup'
    | 'login_success'
    | 'login_failed'
    | 'lockout'
    | 'password_changed'
    | 'disabled';
  performedByUsername: string;
  performedAt: string;
  summary: string;
}

export interface OpportunityFilterCriteria {
  search: string;
  mosque: 'all' | MosqueType;
  status: 'all' | OpportunityStatus;
  field: string;
}

export interface ParticipationFilterCriteria {
  opportunityId: number | 'all';
  search: string;
  field: string;
  gender: 'all' | VolunteerGender;
}

export interface BreakdownStatItem {
  label: string;
  count: number;
  hours: number;
  percentage: number;
}

export interface MosqueSplitMetric {
  total: number;
  makkah: number;
  madinah: number;
}

export interface VolunteerDashboardStats {
  totalOpportunities: number;
  pendingReviewCount: number;
  returnedCount: number;
  completedReadyCount: number;
  publishedCount: number;
  closedCount: number;
  cancelledCount: number;
  pendingPermitCancellationsCount: number;
  returnedPermitCancellationsCount: number;
  activeBlacklistCount: number;
  dueClosingReportsCount: number;
  overdueClosingReportsCount: number;
  totalUniqueVolunteers: number;
  totalParticipations: number;
  totalVolunteerHours: number;
  totalBeneficiaries: number;
  currentMonthKey: string;
  activeOpportunities: MosqueSplitMetric;
  acceptedVolunteers: MosqueSplitMetric;
  monthlyCompletedHours: MosqueSplitMetric;
  volunteerMosqueDistribution: MosqueSplitMetric;
  mosqueBreakdown: BreakdownStatItem[];
  fieldBreakdown: BreakdownStatItem[];
  statusBreakdown: Array<{ status: OpportunityStatus; label: string; count: number }>;
  topAgencies: BreakdownStatItem[];
}
