import type { DatabaseSync } from 'node:sqlite';
import { getTodayIsoDate } from '../lib/registry.ts';
import {
  canUserAccessOpportunity,
  canUserManageHoursAndReports,
  sanitizeCellText,
} from '../lib/screening.ts';
import {
  formatBlacklistAlertMessage,
  getClosingDeadlineStatus,
  isValidStrictTenDigitId,
  normalizeStrictTenDigitId,
} from '../lib/volunteer.ts';
import type {
  ApplicantImportRow,
  ApplicantStatus,
  AuthUser,
  BlacklistEntry,
  BlacklistStatus,
  CheckVolunteerIdResponse,
  ClosingReport,
  ClosingReportFormInput,
  FieldPhotoItem,
  MosqueType,
  OpportunityAdminReviewInput,
  OpportunityFormInput,
  OpportunityStatus,
  ParticipationFormInput,
  PerformanceRating,
  PermitCancellationFormInput,
  PermitCancellationRequest,
  PermitCancellationStatus,
  PermitCancellationVolunteerItem,
  VolunteerApplicant,
  VolunteerAuditEntry,
  VolunteerGender,
  VolunteerOpportunity,
  VolunteerParticipation,
  VolunteerProfile,
} from '../lib/types.ts';

const SEEDED_FIELD_PHOTO_SVG =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#F0F5F2"/><rect x="24" y="24" width="592" height="312" rx="14" fill="#FFFFFF" stroke="#006C35" stroke-width="3"/><text x="320" y="165" text-anchor="middle" font-family="Arial, sans-serif" font-size="24" font-weight="bold" fill="#003B1D">توثيق ميداني للفرصة التطوعية</text><text x="320" y="205" text-anchor="middle" font-family="Arial, sans-serif" font-size="16" fill="#006C35">الإدارة العامة للعمل التطوعي بالمسجد الحرام والمسجد النبوي</text></svg>'
  );

function buildSeededPhotosJson(caption: string): string {
  return JSON.stringify([
    {
      id: 'seed-photo-1',
      dataUrl: SEEDED_FIELD_PHOTO_SVG,
      caption,
    },
  ]);
}

export function ensureVolunteerSchemaAndSeed(db: DatabaseSync): void {
  const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (!userCols.some((c) => c.name === 'agency_name')) {
    db.exec("ALTER TABLE users ADD COLUMN agency_name TEXT NOT NULL DEFAULT ''");
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS opportunities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      field TEXT NOT NULL,
      city TEXT NOT NULL,
      mosque TEXT NOT NULL CHECK(mosque IN ('المسجد الحرام', 'المسجد النبوي')),
      exact_location TEXT NOT NULL,
      publish_date TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      shift_times TEXT NOT NULL,
      shift_start_time TEXT NOT NULL DEFAULT '',
      shift_end_time TEXT NOT NULL DEFAULT '',
      volunteer_tasks TEXT NOT NULL,
      volunteers_needed INTEGER NOT NULL,
      gender_requirement TEXT NOT NULL CHECK(gender_requirement IN ('ذكور', 'إناث', 'الجميع')),
      age_group TEXT NOT NULL,
      qualification TEXT NOT NULL DEFAULT '',
      required_skills TEXT NOT NULL,
      requires_interviews INTEGER NOT NULL DEFAULT 0,
      agency_name TEXT NOT NULL,
      target_entities TEXT NOT NULL DEFAULT '',
      liaison_name TEXT NOT NULL,
      liaison_phone TEXT NOT NULL,
      liaison_email TEXT NOT NULL,
      approver_name TEXT NOT NULL DEFAULT '',
      approver_signature TEXT NOT NULL DEFAULT '',
      request_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'completed', 'returned', 'published', 'closed', 'cancelled')),
      admin_received_at TEXT NOT NULL DEFAULT '',
      deficiency_notes TEXT NOT NULL DEFAULT '',
      platform_launch_date TEXT NOT NULL DEFAULT '',
      admin_coordinator TEXT NOT NULL DEFAULT '',
      cancellation_reason TEXT NOT NULL DEFAULT '',
      cancelled_at TEXT NOT NULL DEFAULT '',
      cancelled_by_username TEXT NOT NULL DEFAULT '',
      created_by_user_id INTEGER NOT NULL REFERENCES users(id),
      created_by_username TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_by_user_id INTEGER NOT NULL REFERENCES users(id),
      updated_by_username TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS volunteers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      id_number TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      gender TEXT NOT NULL CHECK(gender IN ('ذكر', 'أنثى')),
      age_group TEXT NOT NULL,
      nationality TEXT NOT NULL DEFAULT 'سعودي',
      phone TEXT NOT NULL DEFAULT '',
      qualification TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS opportunity_participations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      opportunity_id INTEGER NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
      volunteer_id INTEGER NOT NULL REFERENCES volunteers(id) ON DELETE CASCADE,
      volunteer_name TEXT NOT NULL,
      id_number TEXT NOT NULL,
      volunteering_field TEXT NOT NULL,
      age_group TEXT NOT NULL,
      gender TEXT NOT NULL CHECK(gender IN ('ذكر', 'أنثى')),
      tasks TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      hours_count REAL NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      recorded_by_user_id INTEGER NOT NULL REFERENCES users(id),
      recorded_by_username TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS closing_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      opportunity_id INTEGER NOT NULL UNIQUE REFERENCES opportunities(id) ON DELETE CASCADE,
      reference_number TEXT NOT NULL DEFAULT '',
      report_date TEXT NOT NULL,
      attachments_note TEXT NOT NULL DEFAULT '',
      participating_volunteers_count INTEGER NOT NULL,
      total_volunteer_hours REAL NOT NULL,
      beneficiaries_count INTEGER,
      achievement_1 TEXT NOT NULL,
      achievement_2 TEXT NOT NULL DEFAULT '',
      achievement_3 TEXT NOT NULL DEFAULT '',
      overall_rating TEXT NOT NULL CHECK(overall_rating IN ('ممتاز', 'جيد جدًا', 'جيد', 'يحتاج تحسين')),
      distinguished_volunteers TEXT NOT NULL DEFAULT '',
      challenges TEXT NOT NULL DEFAULT '',
      suggestions TEXT NOT NULL DEFAULT '',
      field_photos_json TEXT NOT NULL DEFAULT '[]',
      endorser_name TEXT NOT NULL,
      endorser_title TEXT NOT NULL,
      endorser_signature TEXT NOT NULL,
      endorser_date TEXT NOT NULL,
      submitted_by_user_id INTEGER NOT NULL REFERENCES users(id),
      submitted_by_username TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS volunteer_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL CHECK(entity_type IN ('opportunity', 'applicant', 'participation', 'closing_report', 'permit_cancellation', 'blacklist', 'volunteer', 'user')),
      entity_id INTEGER NOT NULL,
      reference_code TEXT NOT NULL,
      action TEXT NOT NULL CHECK(action IN ('created', 'updated', 'reviewed', 'imported', 'finalized', 'closed', 'cancelled', 'executed', 'blocked', 'unblocked', 'deleted', 'lookup', 'login_success', 'login_failed', 'lockout', 'password_changed', 'disabled')),
      performed_by_username TEXT NOT NULL,
      performed_at TEXT NOT NULL,
      summary TEXT NOT NULL,
      mosque TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS opportunity_applicants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      opportunity_id INTEGER NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
      full_name TEXT NOT NULL,
      id_number TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      gender TEXT NOT NULL CHECK(gender IN ('ذكر', 'أنثى')),
      age_group TEXT NOT NULL DEFAULT '18 - 24 سنة',
      city TEXT NOT NULL DEFAULT '',
      qualification TEXT NOT NULL DEFAULT '',
      skills TEXT NOT NULL DEFAULT '',
      previous_hours REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      screening_status TEXT NOT NULL DEFAULT 'pending' CHECK(screening_status IN ('pending', 'accepted', 'rejected')),
      screening_notes TEXT NOT NULL DEFAULT '',
      screened_by_username TEXT NOT NULL DEFAULT '',
      screened_at TEXT NOT NULL DEFAULT '',
      imported_by_username TEXT NOT NULL DEFAULT '',
      imported_at TEXT NOT NULL,
      UNIQUE(opportunity_id, id_number)
    );

    CREATE TABLE IF NOT EXISTS permit_cancellation_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      agency_name TEXT NOT NULL,
      mosque TEXT NOT NULL CHECK(mosque IN ('المسجد الحرام', 'المسجد النبوي')),
      opportunity_id INTEGER REFERENCES opportunities(id) ON DELETE SET NULL,
      opportunity_or_entity_name TEXT NOT NULL,
      volunteers_json TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending_execution' CHECK(status IN ('pending_execution', 'returned', 'executed')),
      blacklist_applied INTEGER NOT NULL DEFAULT 0,
      return_notes TEXT NOT NULL DEFAULT '',
      returned_by_user_id INTEGER,
      returned_by_username TEXT NOT NULL DEFAULT '',
      returned_at TEXT NOT NULL DEFAULT '',
      requested_by_user_id INTEGER NOT NULL REFERENCES users(id),
      requested_by_username TEXT NOT NULL,
      requested_at TEXT NOT NULL,
      executed_by_user_id INTEGER,
      executed_by_username TEXT NOT NULL DEFAULT '',
      executed_at TEXT NOT NULL DEFAULT '',
      execution_note TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS volunteer_blacklist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      volunteer_name TEXT NOT NULL,
      id_number TEXT NOT NULL UNIQUE,
      agency_name TEXT NOT NULL,
      mosque TEXT NOT NULL CHECK(mosque IN ('المسجد الحرام', 'المسجد النبوي')),
      opportunity_or_entity_name TEXT NOT NULL DEFAULT '',
      cancelled_date TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'blocked' CHECK(status IN ('blocked', 'unblocked')),
      source_cancellation_id INTEGER REFERENCES permit_cancellation_requests(id) ON DELETE SET NULL,
      created_by_username TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      admin_decision_by TEXT NOT NULL DEFAULT '',
      admin_decision_at TEXT NOT NULL DEFAULT '',
      admin_notes TEXT NOT NULL DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_opportunities_status ON opportunities(status);
    CREATE INDEX IF NOT EXISTS idx_opportunities_mosque ON opportunities(mosque);
    CREATE INDEX IF NOT EXISTS idx_volunteers_id_number ON volunteers(id_number);
    CREATE INDEX IF NOT EXISTS idx_participations_opp ON opportunity_participations(opportunity_id);
    CREATE INDEX IF NOT EXISTS idx_participations_vol ON opportunity_participations(volunteer_id);
    CREATE INDEX IF NOT EXISTS idx_v_audit_performed_at ON volunteer_audit_logs(performed_at);
    CREATE INDEX IF NOT EXISTS idx_applicants_opp ON opportunity_applicants(opportunity_id);
    CREATE INDEX IF NOT EXISTS idx_applicants_status ON opportunity_applicants(screening_status);
    CREATE INDEX IF NOT EXISTS idx_permit_cancel_status ON permit_cancellation_requests(status);
    CREATE INDEX IF NOT EXISTS idx_blacklist_id_status ON volunteer_blacklist(id_number, status);
  `);

  ensureOpportunitiesAndAuditMigrations(db);
  ensureApplicantsAndReportsMigrations(db);
  ensurePermitCancellationMigrations(db);
    // Demo data (fake opportunities, volunteers, hours, closing reports) is for development only.
  // Production deployments set SEED_DEMO_DATA=false so the real database starts empty.
  if (process.env.SEED_DEMO_DATA === 'false') return;
  seedVolunteerDataIfEmpty(db);
  seedApplicantsIfEmpty(db);
  ensurePhase3ConcurrentSeed(db);
}

function ensureOpportunitiesAndAuditMigrations(db: DatabaseSync): void {
  const oppCols = db.prepare('PRAGMA table_info(opportunities)').all() as Array<{ name: string }>;
  if (!oppCols.some((c) => c.name === 'screening_finalized_at')) {
    db.exec("ALTER TABLE opportunities ADD COLUMN screening_finalized_at TEXT NOT NULL DEFAULT ''");
  }
  if (!oppCols.some((c) => c.name === 'screening_finalized_by')) {
    db.exec("ALTER TABLE opportunities ADD COLUMN screening_finalized_by TEXT NOT NULL DEFAULT ''");
  }
  if (!oppCols.some((c) => c.name === 'target_entities')) {
    db.exec("ALTER TABLE opportunities ADD COLUMN target_entities TEXT NOT NULL DEFAULT ''");
  }
  if (!oppCols.some((c) => c.name === 'shift_start_time')) {
    db.exec("ALTER TABLE opportunities ADD COLUMN shift_start_time TEXT NOT NULL DEFAULT ''");
  }
  if (!oppCols.some((c) => c.name === 'shift_end_time')) {
    db.exec("ALTER TABLE opportunities ADD COLUMN shift_end_time TEXT NOT NULL DEFAULT ''");
  }
  if (!oppCols.some((c) => c.name === 'cancellation_reason')) {
    db.exec("ALTER TABLE opportunities ADD COLUMN cancellation_reason TEXT NOT NULL DEFAULT ''");
  }
  if (!oppCols.some((c) => c.name === 'cancelled_at')) {
    db.exec("ALTER TABLE opportunities ADD COLUMN cancelled_at TEXT NOT NULL DEFAULT ''");
  }
  if (!oppCols.some((c) => c.name === 'cancelled_by_username')) {
    db.exec("ALTER TABLE opportunities ADD COLUMN cancelled_by_username TEXT NOT NULL DEFAULT ''");
  }

  // Ensure opportunities status CHECK constraint supports 'cancelled'
  const oppSqlRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='opportunities'")
    .get() as { sql?: string } | undefined;
  const oppSql = oppSqlRow?.sql ?? '';
  if (!oppSql.includes("'cancelled'")) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE opportunities_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          description TEXT NOT NULL,
          field TEXT NOT NULL,
          city TEXT NOT NULL,
          mosque TEXT NOT NULL CHECK(mosque IN ('المسجد الحرام', 'المسجد النبوي')),
          exact_location TEXT NOT NULL,
          publish_date TEXT NOT NULL,
          start_date TEXT NOT NULL,
          end_date TEXT NOT NULL,
          shift_times TEXT NOT NULL,
          shift_start_time TEXT NOT NULL DEFAULT '',
          shift_end_time TEXT NOT NULL DEFAULT '',
          volunteer_tasks TEXT NOT NULL,
          volunteers_needed INTEGER NOT NULL,
          gender_requirement TEXT NOT NULL CHECK(gender_requirement IN ('ذكور', 'إناث', 'الجميع')),
          age_group TEXT NOT NULL,
          qualification TEXT NOT NULL DEFAULT '',
          required_skills TEXT NOT NULL,
          requires_interviews INTEGER NOT NULL DEFAULT 0,
          agency_name TEXT NOT NULL,
          target_entities TEXT NOT NULL DEFAULT '',
          liaison_name TEXT NOT NULL,
          liaison_phone TEXT NOT NULL,
          liaison_email TEXT NOT NULL,
          approver_name TEXT NOT NULL DEFAULT '',
          approver_signature TEXT NOT NULL DEFAULT '',
          request_date TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'completed', 'returned', 'published', 'closed', 'cancelled')),
          admin_received_at TEXT NOT NULL DEFAULT '',
          deficiency_notes TEXT NOT NULL DEFAULT '',
          platform_launch_date TEXT NOT NULL DEFAULT '',
          admin_coordinator TEXT NOT NULL DEFAULT '',
          cancellation_reason TEXT NOT NULL DEFAULT '',
          cancelled_at TEXT NOT NULL DEFAULT '',
          cancelled_by_username TEXT NOT NULL DEFAULT '',
          created_by_user_id INTEGER NOT NULL REFERENCES users(id),
          created_by_username TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_by_user_id INTEGER NOT NULL REFERENCES users(id),
          updated_by_username TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          screening_finalized_at TEXT NOT NULL DEFAULT '',
          screening_finalized_by TEXT NOT NULL DEFAULT ''
        );
      `);
      db.exec(`
        INSERT INTO opportunities_new (
          id, title, description, field, city, mosque, exact_location,
          publish_date, start_date, end_date, shift_times, shift_start_time, shift_end_time,
          volunteer_tasks, volunteers_needed, gender_requirement, age_group, qualification,
          required_skills, requires_interviews, agency_name, target_entities,
          liaison_name, liaison_phone, liaison_email, approver_name, approver_signature,
          request_date, status, admin_received_at, deficiency_notes, platform_launch_date,
          admin_coordinator, cancellation_reason, cancelled_at, cancelled_by_username,
          created_by_user_id, created_by_username, created_at,
          updated_by_user_id, updated_by_username, updated_at,
          screening_finalized_at, screening_finalized_by
        )
        SELECT
          id, title, description, field, city, mosque, exact_location,
          publish_date, start_date, end_date, shift_times, shift_start_time, shift_end_time,
          volunteer_tasks, volunteers_needed, gender_requirement, age_group, qualification,
          required_skills, requires_interviews, agency_name, target_entities,
          liaison_name, liaison_phone, liaison_email, approver_name, approver_signature,
          request_date, status, admin_received_at, deficiency_notes, platform_launch_date,
          admin_coordinator, cancellation_reason, cancelled_at, cancelled_by_username,
          created_by_user_id, created_by_username, created_at,
          updated_by_user_id, updated_by_username, updated_at,
          screening_finalized_at, screening_finalized_by
        FROM opportunities;
      `);
      db.exec('DROP TABLE opportunities;');
      db.exec('ALTER TABLE opportunities_new RENAME TO opportunities;');
      db.exec('CREATE INDEX IF NOT EXISTS idx_opportunities_status ON opportunities(status);');
      db.exec('CREATE INDEX IF NOT EXISTS idx_opportunities_mosque ON opportunities(mosque);');
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  const auditCols = db.prepare('PRAGMA table_info(volunteer_audit_logs)').all() as Array<{
    name: string;
  }>;
  const auditSqlRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='volunteer_audit_logs'")
    .get() as { sql?: string } | undefined;
  const auditSql = auditSqlRow?.sql ?? '';
  const hasMosqueCol = auditCols.some((c) => c.name === 'mosque');
  const hasModernAuditChecks =
    auditSql.includes("'permit_cancellation'") &&
    auditSql.includes("'blacklist'") &&
    auditSql.includes("'unblocked'") &&
    auditSql.includes("'volunteer'") &&
    auditSql.includes("'lookup'") &&
    auditSql.includes("'login_success'") &&
    auditSql.includes("'login_failed'") &&
    auditSql.includes("'lockout'") &&
    auditSql.includes("'password_changed'") &&
    auditSql.includes("'disabled'");

  if (!hasMosqueCol || !hasModernAuditChecks) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE volunteer_audit_logs_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          entity_type TEXT NOT NULL CHECK(entity_type IN ('opportunity', 'applicant', 'participation', 'closing_report', 'permit_cancellation', 'blacklist', 'volunteer', 'user')),
          entity_id INTEGER NOT NULL,
          reference_code TEXT NOT NULL,
          action TEXT NOT NULL CHECK(action IN ('created', 'updated', 'reviewed', 'imported', 'finalized', 'closed', 'cancelled', 'executed', 'blocked', 'unblocked', 'deleted', 'lookup', 'login_success', 'login_failed', 'lockout', 'password_changed', 'disabled')),
          performed_by_username TEXT NOT NULL,
          performed_at TEXT NOT NULL,
          summary TEXT NOT NULL,
          mosque TEXT NOT NULL DEFAULT ''
        );
      `);
      const mosqueExpr = hasMosqueCol
        ? "COALESCE(mosque, '')"
        : `CASE
             WHEN summary LIKE '%المسجد النبوي%' THEN 'المسجد النبوي'
             WHEN summary LIKE '%المسجد الحرام%' THEN 'المسجد الحرام'
             ELSE ''
           END`;
      db.exec(`
        INSERT INTO volunteer_audit_logs_new (id, entity_type, entity_id, reference_code, action, performed_by_username, performed_at, summary, mosque)
        SELECT id, entity_type, entity_id, reference_code, action, performed_by_username, performed_at, summary, ${mosqueExpr}
        FROM volunteer_audit_logs;
      `);
      db.exec('DROP TABLE volunteer_audit_logs;');
      db.exec('ALTER TABLE volunteer_audit_logs_new RENAME TO volunteer_audit_logs;');
      db.exec('CREATE INDEX IF NOT EXISTS idx_v_audit_performed_at ON volunteer_audit_logs(performed_at);');
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  // Backfill mosque on any logs tied to opportunities if empty
  db.exec(`
    UPDATE volunteer_audit_logs
    SET mosque = COALESCE(
      (SELECT o.mosque FROM opportunities o WHERE o.id = volunteer_audit_logs.entity_id AND volunteer_audit_logs.entity_type = 'opportunity'),
      mosque
    )
    WHERE entity_type = 'opportunity' AND mosque = '';
  `);

  // Normalize legacy >4h seeded shift labels if present
  db.prepare(
    `UPDATE opportunities SET shift_times = ?, shift_start_time = '08:00', shift_end_time = '12:00'
     WHERE shift_times = ?`
  ).run(
    'الفترة الصباحية (08:00 ص - 12:00 م)',
    'فترتان: الصباحية (8:00 ص - 12:00 م) والمسائية (4:00 م - 10:00 م)'
  );
  db.prepare(
    `UPDATE opportunities SET shift_times = ?, shift_start_time = '15:30', shift_end_time = '19:30'
     WHERE shift_times = ?`
  ).run('فترة العصر والمغرب (03:30 م - 07:30 م)', 'فترة العصر والمغرب (3:30 م - 8:30 م)');
  db.prepare(
    `UPDATE opportunities SET shift_times = ?, shift_start_time = '16:00', shift_end_time = '20:00'
     WHERE shift_times = ?`
  ).run('الفترة المسائية (04:00 م - 08:00 م)', 'الفترة المسائية (4:00 م - 10:00 م)');
}

function ensureApplicantsAndReportsMigrations(db: DatabaseSync): void {
  const appSqlRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='opportunity_applicants'")
    .get() as { sql?: string } | undefined;
  const appSql = appSqlRow?.sql ?? '';

  if (appSql.includes("'waitlisted'")) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        UPDATE opportunity_applicants
        SET screening_status = 'pending',
            screening_notes = CASE
              WHEN screening_notes IN ('احتياط', 'قائمة احتياط للفترة المسائية') THEN ''
              ELSE screening_notes
            END,
            screened_by_username = CASE
              WHEN screening_notes IN ('احتياط', 'قائمة احتياط للفترة المسائية') THEN ''
              ELSE screened_by_username
            END,
            screened_at = CASE
              WHEN screening_notes IN ('احتياط', 'قائمة احتياط للفترة المسائية') THEN ''
              ELSE screened_at
            END
        WHERE screening_status = 'waitlisted';
      `);
      db.exec(`
        CREATE TABLE opportunity_applicants_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          opportunity_id INTEGER NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
          full_name TEXT NOT NULL,
          id_number TEXT NOT NULL,
          phone TEXT NOT NULL DEFAULT '',
          email TEXT NOT NULL DEFAULT '',
          gender TEXT NOT NULL CHECK(gender IN ('ذكر', 'أنثى')),
          age_group TEXT NOT NULL DEFAULT '18 - 24 سنة',
          city TEXT NOT NULL DEFAULT '',
          qualification TEXT NOT NULL DEFAULT '',
          skills TEXT NOT NULL DEFAULT '',
          previous_hours REAL NOT NULL DEFAULT 0,
          notes TEXT NOT NULL DEFAULT '',
          screening_status TEXT NOT NULL DEFAULT 'pending' CHECK(screening_status IN ('pending', 'accepted', 'rejected')),
          screening_notes TEXT NOT NULL DEFAULT '',
          screened_by_username TEXT NOT NULL DEFAULT '',
          screened_at TEXT NOT NULL DEFAULT '',
          imported_by_username TEXT NOT NULL DEFAULT '',
          imported_at TEXT NOT NULL,
          UNIQUE(opportunity_id, id_number)
        );
      `);
      db.exec(`
        INSERT INTO opportunity_applicants_new
        SELECT * FROM opportunity_applicants;
      `);
      db.exec('DROP TABLE opportunity_applicants;');
      db.exec('ALTER TABLE opportunity_applicants_new RENAME TO opportunity_applicants;');
      db.exec('CREATE INDEX IF NOT EXISTS idx_applicants_opp ON opportunity_applicants(opportunity_id);');
      db.exec('CREATE INDEX IF NOT EXISTS idx_applicants_status ON opportunity_applicants(screening_status);');
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  // Ensure seeded closing reports include at least one documented field photo
  const defaultPhotoJson = buildSeededPhotosJson('صورة توثيقية معتمدة من التنفيذ الميداني');
  db.prepare(
    `UPDATE closing_reports
     SET field_photos_json = ?
     WHERE field_photos_json = '[]'`
  ).run(defaultPhotoJson);
}

function ensurePermitCancellationMigrations(db: DatabaseSync): void {
  const cols = db
    .prepare('PRAGMA table_info(permit_cancellation_requests)')
    .all() as Array<{ name: string }>;
  const sqlRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='permit_cancellation_requests'")
    .get() as { sql?: string } | undefined;
  const sql = sqlRow?.sql ?? '';

  const needsRebuild =
    !sql.includes("'returned'") ||
    !cols.some((c) => c.name === 'blacklist_applied') ||
    !cols.some((c) => c.name === 'return_notes') ||
    !cols.some((c) => c.name === 'returned_by_user_id') ||
    !cols.some((c) => c.name === 'returned_by_username') ||
    !cols.some((c) => c.name === 'returned_at');

  if (!needsRebuild) return;

  const hasBlacklistApplied = cols.some((c) => c.name === 'blacklist_applied');
  const hasReturnNotes = cols.some((c) => c.name === 'return_notes');
  const hasReturnedById = cols.some((c) => c.name === 'returned_by_user_id');
  const hasReturnedByUsername = cols.some((c) => c.name === 'returned_by_username');
  const hasReturnedAt = cols.some((c) => c.name === 'returned_at');

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(`
      CREATE TABLE permit_cancellation_requests_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        agency_name TEXT NOT NULL,
        mosque TEXT NOT NULL CHECK(mosque IN ('المسجد الحرام', 'المسجد النبوي')),
        opportunity_id INTEGER REFERENCES opportunities(id) ON DELETE SET NULL,
        opportunity_or_entity_name TEXT NOT NULL,
        volunteers_json TEXT NOT NULL,
        reason TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending_execution' CHECK(status IN ('pending_execution', 'returned', 'executed')),
        blacklist_applied INTEGER NOT NULL DEFAULT 0,
        return_notes TEXT NOT NULL DEFAULT '',
        returned_by_user_id INTEGER,
        returned_by_username TEXT NOT NULL DEFAULT '',
        returned_at TEXT NOT NULL DEFAULT '',
        requested_by_user_id INTEGER NOT NULL REFERENCES users(id),
        requested_by_username TEXT NOT NULL,
        requested_at TEXT NOT NULL,
        executed_by_user_id INTEGER,
        executed_by_username TEXT NOT NULL DEFAULT '',
        executed_at TEXT NOT NULL DEFAULT '',
        execution_note TEXT NOT NULL DEFAULT ''
      );
    `);

    const blacklistExpr = hasBlacklistApplied
      ? 'COALESCE(blacklist_applied, CASE WHEN status = \'executed\' THEN 1 ELSE 0 END)'
      : "CASE WHEN status = 'executed' THEN 1 ELSE 0 END";
    const returnNotesExpr = hasReturnNotes ? "COALESCE(return_notes, '')" : "''";
    const returnedByIdExpr = hasReturnedById ? 'returned_by_user_id' : 'NULL';
    const returnedByUserExpr = hasReturnedByUsername ? "COALESCE(returned_by_username, '')" : "''";
    const returnedAtExpr = hasReturnedAt ? "COALESCE(returned_at, '')" : "''";

    db.exec(`
      INSERT INTO permit_cancellation_requests_new (
        id, agency_name, mosque, opportunity_id, opportunity_or_entity_name,
        volunteers_json, reason, status, blacklist_applied, return_notes,
        returned_by_user_id, returned_by_username, returned_at,
        requested_by_user_id, requested_by_username, requested_at,
        executed_by_user_id, executed_by_username, executed_at, execution_note
      )
      SELECT
        id, agency_name, mosque, opportunity_id, opportunity_or_entity_name,
        volunteers_json, reason, status, ${blacklistExpr}, ${returnNotesExpr},
        ${returnedByIdExpr}, ${returnedByUserExpr}, ${returnedAtExpr},
        requested_by_user_id, requested_by_username, requested_at,
        executed_by_user_id, executed_by_username, executed_at, execution_note
      FROM permit_cancellation_requests;
    `);
    db.exec('DROP TABLE permit_cancellation_requests;');
    db.exec('ALTER TABLE permit_cancellation_requests_new RENAME TO permit_cancellation_requests;');
    db.exec('CREATE INDEX IF NOT EXISTS idx_permit_cancel_status ON permit_cancellation_requests(status);');
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

function seedVolunteerDataIfEmpty(db: DatabaseSync): void {
  const countRow = db.prepare('SELECT COUNT(*) AS count FROM opportunities').get() as {
    count: number;
  };
  if (countRow.count > 0) return;

  const users = db.prepare('SELECT id, username FROM users').all() as Array<{
    id: number;
    username: string;
  }>;
  const adminUser = users.find((u) => u.username === 'admin') ?? users[0];
  const khalidUser = users.find((u) => u.username === 'khalid.harbi') ?? adminUser;
  const sultanUser = users.find((u) => u.username === 'sultan.dosari') ?? adminUser;

  if (!adminUser) return;

  const insertOpp = db.prepare(`
    INSERT INTO opportunities (
      title, description, field, city, mosque, exact_location,
      publish_date, start_date, end_date, shift_times, volunteer_tasks,
      volunteers_needed, gender_requirement, age_group, qualification, required_skills, requires_interviews,
      agency_name, liaison_name, liaison_phone, liaison_email, approver_name, approver_signature, request_date,
      status, admin_received_at, deficiency_notes, platform_launch_date, admin_coordinator,
      created_by_user_id, created_by_username, created_at, updated_by_user_id, updated_by_username, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const seedOpps = [
    {
      title: 'إرشاد السائلين وتوجيه الزوار بالساحات الشرقية',
      description:
        'مبادرة ميدانية لإرشاد ضيوف الرحمن وتوجيههم نحو المصليات والمرافق والخدمات بالمسجد الحرام خلال فترات الذروة.',
      field: 'إرشاد وتوجيه',
      city: 'مكة المكرمة',
      mosque: 'المسجد الحرام',
      exactLocation: 'الساحة الشرقية - باب السلام والممرات المؤدية للمسعى',
      publishDate: '2026-10-25',
      startDate: '2026-10-28',
      endDate: '2026-11-05',
      shiftTimes: 'الفترة الصباحية (08:00 ص - 12:00 م)',
      volunteerTasks: 'استقبال الزوار، الرد على الاستفسارات المكانية، التوجيه للمصليات المخصصة',
      volunteersNeeded: 25,
      genderRequirement: 'ذكور',
      ageGroup: '18 - 34 سنة',
      qualification: 'الثانوية العامة فأعلى',
      requiredSkills: 'العمل الجماعي، مهارات التواصل واللباقة، معرفة جغرافية الحرم',
      requiresInterviews: 0,
      agencyName: 'وكالة الشؤون التوجيهية والإرشادية',
      liaisonName: 'خالد الحربي',
      liaisonPhone: '0554128901',
      liaisonEmail: 'k.harbi@prh.gov.sa',
      approverName: 'د. ناصر بن محمد الشهري',
      approverSignature: 'معتمد إلكترونياً - وكالة التوجيه',
      requestDate: '2026-10-21',
      status: 'closed',
      adminReceivedAt: '2026-10-22',
      deficiencyNotes: '',
      platformLaunchDate: '2026-10-25',
      adminCoordinator: 'عبدالعزيز الغامدي',
      userId: khalidUser.id,
      username: khalidUser.username,
      createdAt: '2026-10-21T09:00:00.000Z',
      updatedAt: '2026-11-07T14:30:00.000Z',
    },
    {
      title: 'خدمة كبار السن وذوي الإعاقة في المسجد النبوي',
      description:
        'مرافقة كبار السن وذوي الإعاقة وتسهيل وصولهم إلى الروضة الشريفة والمصليات المهيأة وتقديم العناية الميدانية لهم.',
      field: 'كبار السن وذوي الإعاقة',
      city: 'المدينة المنورة',
      mosque: 'المسجد النبوي',
      exactLocation: 'البوابة رقم (25) والجهة الغربية وساحات السلام',
      publishDate: '2026-11-01',
      startDate: '2026-11-03',
      endDate: '2026-11-10',
      shiftTimes: 'فترة العصر والمغرب (03:30 م - 07:30 م)',
      volunteerTasks: 'تيسير حركة العربات، الإرشاد الصوتي والبصري، مرافقة المستفيدين بأمان',
      volunteersNeeded: 18,
      genderRequirement: 'الجميع',
      ageGroup: '25 - 44 سنة',
      qualification: 'دبلوم أو بكالوريوس (يفضل في الخدمة الاجتماعية)',
      requiredSkills: 'الصبر وحسن التعامل، الإسعافات الأولية الأساسية',
      requiresInterviews: 1,
      agencyName: 'وكالة شؤون المسجد النبوي',
      liaisonName: 'سلطان الدوسري',
      liaisonPhone: '0507732190',
      liaisonEmail: 's.dosari@prh.gov.sa',
      approverName: 'أ. عبدالله بن سعد العوفي',
      approverSignature: 'معتمد - شؤون المسجد النبوي',
      requestDate: '2026-10-28',
      status: 'closed',
      adminReceivedAt: '2026-10-29',
      deficiencyNotes: '',
      platformLaunchDate: '2026-11-01',
      adminCoordinator: 'عبدالعزيز الغامدي',
      userId: sultanUser.id,
      username: sultanUser.username,
      createdAt: '2026-10-28T10:15:00.000Z',
      updatedAt: '2026-11-12T11:20:00.000Z',
    },
    {
      title: 'توزيع المصاحف والترجمات بلغات متعددة',
      description:
        'تنظيم وتوزيع نسخ المصحف الشريف والكتيبات الإرشادية المترجمة لضيوف الرحمن في الأروقة والساحات.',
      field: 'ديني وتوعوي',
      city: 'مكة المكرمة',
      mosque: 'المسجد الحرام',
      exactLocation: 'التوسعة السعودية الثالثة - البهو الرئيسي',
      publishDate: '2026-11-10',
      startDate: '2026-11-12',
      endDate: '2026-11-28',
      shiftTimes: 'الفترة الصباحية والمسائية حسب جدول المناوبات',
      volunteerTasks: 'فرز الإصدارات، التسليم المنظم للزوار، حصر الكميات اليومية',
      volunteersNeeded: 30,
      genderRequirement: 'الجميع',
      ageGroup: 'الجميع (18 سنة فأكثر)',
      qualification: 'لا يشترط مؤهل محدد',
      requiredSkills: 'إجادة لغة أجنبية واحدة على الأقل ميزة إضافية، التنظيم',
      requiresInterviews: 0,
      agencyName: 'وكالة الشؤون التوجيهية والإرشادية',
      liaisonName: 'خالد الحربي',
      liaisonPhone: '0554128901',
      liaisonEmail: 'k.harbi@prh.gov.sa',
      approverName: 'د. ناصر بن محمد الشهري',
      approverSignature: 'معتمد إلكترونياً - وكالة التوجيه',
      requestDate: '2026-11-05',
      status: 'published',
      adminReceivedAt: '2026-11-08',
      deficiencyNotes: '',
      platformLaunchDate: '2026-11-10',
      adminCoordinator: 'عبدالعزيز الغامدي',
      userId: khalidUser.id,
      username: khalidUser.username,
      createdAt: '2026-11-05T08:40:00.000Z',
      updatedAt: '2026-11-10T12:00:00.000Z',
    },
    {
      title: 'تنظيم حلقات تصحيح التلاوة والمقارئ القرآنية',
      description:
        'مساعدة المعلمين في تسجيل الحضور وتنظيم الصفوف وتوزيع المستلزمات لطلاب وطالبات حلقات القرآن الكريم.',
      field: 'ديني وتوعوي',
      city: 'المدينة المنورة',
      mosque: 'المسجد النبوي',
      exactLocation: 'التوسعة الشمالية - موقع الحلقات رقم (4)',
      publishDate: '2026-11-06',
      startDate: '2026-11-08',
      endDate: '2026-11-13',
      shiftTimes: 'بعد صلاة العصر حتى صلاة العشاء',
      volunteerTasks: 'تسجيل المستفيدين، ترتيب المقاعد والمصاحف، إعداد التقرير اليومي',
      volunteersNeeded: 12,
      genderRequirement: 'إناث',
      ageGroup: '18 - 24 سنة',
      qualification: 'طالبة جامعية أو خريجة',
      requiredSkills: 'الالتزام بالوقت، استخدام الأجهزة اللوحية للتسجيل',
      requiresInterviews: 0,
      agencyName: 'وكالة شؤون المسجد النبوي',
      liaisonName: 'سلطان الدوسري',
      liaisonPhone: '0507732190',
      liaisonEmail: 's.dosari@prh.gov.sa',
      approverName: 'أ. عبدالله بن سعد العوفي',
      approverSignature: 'معتمد - شؤون المسجد النبوي',
      requestDate: '2026-11-02',
      status: 'published',
      adminReceivedAt: '2026-11-03',
      deficiencyNotes: '',
      platformLaunchDate: '2026-11-06',
      adminCoordinator: 'عبدالعزيز الغامدي',
      userId: sultanUser.id,
      username: sultanUser.username,
      createdAt: '2026-11-02T11:10:00.000Z',
      updatedAt: '2026-11-13T18:00:00.000Z',
    },
    {
      title: 'الترجمة الفورية للخطب والدروس العلمية',
      description:
        'دعم الزوار غير الناطقين بالعربية في الوصول إلى منصات الترجمة الفورية وسماعات البث المباشر.',
      field: 'ترجمة ولغات',
      city: 'مكة المكرمة',
      mosque: 'المسجد الحرام',
      exactLocation: 'صحن المطاف والدور الأول - نقاط اللغات',
      publishDate: '2026-11-22',
      startDate: '2026-11-24',
      endDate: '2026-12-05',
      shiftTimes: 'أوقات الصلوات الخمس والجمعة',
      volunteerTasks: 'توجيه المستفيدين لتطبيق الترجمة، توزيع الأجهزة، دعم اللغات الحية',
      volunteersNeeded: 20,
      genderRequirement: 'الجميع',
      ageGroup: '25 - 34 سنة',
      qualification: 'بكالوريوس لغات وترجمة أو إجادة تامة للغة أجنبية',
      requiredSkills: 'الإنجليزية أو الفرنسية أو الأردية أو الإندونيسية',
      requiresInterviews: 1,
      agencyName: 'وكالة اللغات والترجمة',
      liaisonName: 'خالد الحربي',
      liaisonPhone: '0554128901',
      liaisonEmail: 'k.harbi@prh.gov.sa',
      approverName: 'د. فيصل المالكي',
      approverSignature: 'معتمد - وكالة اللغات',
      requestDate: '2026-11-15',
      status: 'pending',
      adminReceivedAt: '',
      deficiencyNotes: '',
      platformLaunchDate: '',
      adminCoordinator: '',
      userId: khalidUser.id,
      username: khalidUser.username,
      createdAt: '2026-11-15T13:20:00.000Z',
      updatedAt: '2026-11-15T13:20:00.000Z',
    },
    {
      title: 'الدعم الإعلامي وتوثيق المبادرات التطوعية',
      description:
        'التغطية الميدانية والتصوير الاحترافي للأنشطة التطوعية وإعداد المواد المرئية التوعوية.',
      field: 'إعلامي وتقني',
      city: 'المدينة المنورة',
      mosque: 'المسجد النبوي',
      exactLocation: 'الساحات الشمالية ومراكز الإعلام',
      publishDate: '2026-11-24',
      startDate: '2026-11-26',
      endDate: '2026-12-02',
      shiftTimes: 'فترتان مرنتان',
      volunteerTasks: 'التصوير الفوتوغرافي، المونتاج السريع، التوثيق الميداني',
      volunteersNeeded: 8,
      genderRequirement: 'ذكور',
      ageGroup: '18 - 34 سنة',
      qualification: 'خبرة في التصوير والمونتاج',
      requiredSkills: 'التصوير الفوتوغرافي، المونتاج، تحرير المحتوى',
      requiresInterviews: 1,
      agencyName: 'وكالة العلاقات العامة والإعلام',
      liaisonName: 'سلطان الدوسري',
      liaisonPhone: '0507732190',
      liaisonEmail: 's.dosari@prh.gov.sa',
      approverName: 'أ. تركي العتيبي',
      approverSignature: 'معتمد - الإعلام',
      requestDate: '2026-11-14',
      status: 'returned',
      adminReceivedAt: '2026-11-15',
      deficiencyNotes: 'يرجى تحديد ساعات المناوبات بدقة وإرفاق ضوابط التصوير الميداني المعتمدة.',
      platformLaunchDate: '',
      adminCoordinator: 'عبدالعزيز الغامدي',
      userId: sultanUser.id,
      username: sultanUser.username,
      createdAt: '2026-11-14T09:45:00.000Z',
      updatedAt: '2026-11-15T15:10:00.000Z',
    },
  ];

  const oppIds: number[] = [];
  for (const opp of seedOpps) {
    const res = insertOpp.run(
      opp.title,
      opp.description,
      opp.field,
      opp.city,
      opp.mosque,
      opp.exactLocation,
      opp.publishDate,
      opp.startDate,
      opp.endDate,
      opp.shiftTimes,
      opp.volunteerTasks,
      opp.volunteersNeeded,
      opp.genderRequirement,
      opp.ageGroup,
      opp.qualification,
      opp.requiredSkills,
      opp.requiresInterviews,
      opp.agencyName,
      opp.liaisonName,
      opp.liaisonPhone,
      opp.liaisonEmail,
      opp.approverName,
      opp.approverSignature,
      opp.requestDate,
      opp.status,
      opp.adminReceivedAt,
      opp.deficiencyNotes,
      opp.platformLaunchDate,
      opp.adminCoordinator,
      opp.userId,
      opp.username,
      opp.createdAt,
      opp.userId,
      opp.username,
      opp.updatedAt
    );
    oppIds.push(Number(res.lastInsertRowid));
  }

  // Seed volunteers
  const insertVol = db.prepare(`
    INSERT INTO volunteers (id_number, full_name, gender, age_group, nationality, phone, qualification, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const seedVolunteers = [
    ['1098451201', 'سعد بن محمد العتيبي', 'ذكر', '25 - 34 سنة', 'سعودي', '0551122331', 'بكالوريوس شريعة'],
    ['1104567892', 'عبدالرحمن بن علي الزهراني', 'ذكر', '18 - 24 سنة', 'سعودي', '0552233442', 'طالب جامعي'],
    ['1087341299', 'ماجد بن فهد السبيعي', 'ذكر', '25 - 34 سنة', 'سعودي', '0503344553', 'بكالوريوس إدارة'],
    ['1076123405', 'ياسر بن عبدالله المالكي', 'ذكر', '35 - 44 سنة', 'سعودي', '0564455664', 'ماجستير توجيه'],
    ['1112233445', 'نورة بنت سعد الجهني', 'أنثى', '18 - 24 سنة', 'سعودي', '0555566775', 'بكالوريوس دراسات إسلامية'],
    ['1065432188', 'سارة بنت خالد الحازمي', 'أنثى', '25 - 34 سنة', 'سعودي', '0546677886', 'بكالوريوس خدمة اجتماعية'],
    ['2298451120', 'طارق بن يوسف المصري', 'ذكر', '25 - 34 سنة', 'مصري', '0597788997', 'بكالوريوس لغات'],
    ['1092234118', 'تركي بن ناصر المطيري', 'ذكر', '18 - 24 سنة', 'سعودي', '0538899008', 'الثانوية العامة'],
    ['1123344556', 'ريم بنت عبدالعزيز الشهري', 'أنثى', '18 - 24 سنة', 'سعودي', '0559900119', 'طالبة جامعية'],
    ['1055112233', 'فيصل بن حمدان البلوي', 'ذكر', '35 - 44 سنة', 'سعودي', '0501122990', 'دبلوم عالي'],
  ] as const;

  const volIds: number[] = [];
  for (const v of seedVolunteers) {
    const res = insertVol.run(
      v[0],
      v[1],
      v[2],
      v[3],
      v[4],
      v[5],
      v[6],
      '2026-10-25T08:00:00.000Z',
      '2026-11-12T10:00:00.000Z'
    );
    volIds.push(Number(res.lastInsertRowid));
  }

  // Seed participations (ن-2)
  const insertPart = db.prepare(`
    INSERT INTO opportunity_participations (
      opportunity_id, volunteer_id, volunteer_name, id_number, volunteering_field, age_group, gender,
      tasks, start_date, end_date, hours_count, notes, recorded_by_user_id, recorded_by_username, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const seedParts = [
    [oppIds[0], volIds[0], seedVolunteers[0][1], seedVolunteers[0][0], 'إرشاد وتوجيه', seedVolunteers[0][3], 'ذكر', 'إرشاد الزوار عند باب السلام', '2026-10-28', '2026-11-05', 36, 'حضور منتظم وتفاعل متميز', khalidUser.id, khalidUser.username],
    [oppIds[0], volIds[1], seedVolunteers[1][1], seedVolunteers[1][0], 'إرشاد وتوجيه', seedVolunteers[1][3], 'ذكر', 'التوجيه للمصليات العلوية', '2026-10-28', '2026-11-05', 32, 'التزام تام بالمناوبة المسائية', khalidUser.id, khalidUser.username],
    [oppIds[0], volIds[2], seedVolunteers[2][1], seedVolunteers[2][0], 'إرشاد وتوجيه', seedVolunteers[2][3], 'ذكر', 'إرشاد الحشود وتخفيف التكدس', '2026-10-29', '2026-11-05', 28, '', khalidUser.id, khalidUser.username],
    [oppIds[0], volIds[6], seedVolunteers[6][1], seedVolunteers[6][0], 'إرشاد وتوجيه', seedVolunteers[6][3], 'ذكر', 'الرد على استفسارات الزوار باللغة الإنجليزية', '2026-10-28', '2026-11-04', 30, 'دعم ترجمة فوري', khalidUser.id, khalidUser.username],
    [oppIds[1], volIds[3], seedVolunteers[3][1], seedVolunteers[3][0], 'كبار السن وذوي الإعاقة', seedVolunteers[3][3], 'ذكر', 'مرافقة كبار السن بالبوابة 25', '2026-11-03', '2026-11-10', 40, 'قائد فريق ميداني', sultanUser.id, sultanUser.username],
    [oppIds[1], volIds[5], seedVolunteers[5][1], seedVolunteers[5][0], 'كبار السن وذوي الإعاقة', seedVolunteers[5][3], 'أنثى', 'مرافقة كبيرات السن لمصلى النساء', '2026-11-03', '2026-11-10', 35, 'أداء متميز', sultanUser.id, sultanUser.username],
    [oppIds[1], volIds[9], seedVolunteers[9][1], seedVolunteers[9][0], 'كبار السن وذوي الإعاقة', seedVolunteers[9][3], 'ذكر', 'تنظيم نقاط العربات الكهربائية', '2026-11-04', '2026-11-10', 25, '', sultanUser.id, sultanUser.username],
    [oppIds[2], volIds[0], seedVolunteers[0][1], seedVolunteers[0][0], 'ديني وتوعوي', seedVolunteers[0][3], 'ذكر', 'توزيع المصاحف المترجمة بالتوسعة الثالثة', '2026-11-12', '2026-11-15', 16, 'متطوع مستمر من الفرصة السابقة', khalidUser.id, khalidUser.username],
    [oppIds[2], volIds[7], seedVolunteers[7][1], seedVolunteers[7][0], 'ديني وتوعوي', seedVolunteers[7][3], 'ذكر', 'جرد وتجهيز حقائب المصاحف', '2026-11-12', '2026-11-15', 14, '', khalidUser.id, khalidUser.username],
    [oppIds[3], volIds[4], seedVolunteers[4][1], seedVolunteers[4][0], 'ديني وتوعوي', seedVolunteers[4][3], 'أنثى', 'تسجيل حضور طالبات حلقة التلاوة', '2026-11-08', '2026-11-13', 24, 'دقة عالية في الرصد', sultanUser.id, sultanUser.username],
    [oppIds[3], volIds[8], seedVolunteers[8][1], seedVolunteers[8][0], 'ديني وتوعوي', seedVolunteers[8][3], 'أنثى', 'توزيع المصاحف وتنظيم الصفوف', '2026-11-08', '2026-11-13', 22, '', sultanUser.id, sultanUser.username],
  ] as const;

  for (const p of seedParts) {
    insertPart.run(
      p[0],
      p[1],
      p[2],
      p[3],
      p[4],
      p[5],
      p[6],
      p[7],
      p[8],
      p[9],
      p[10],
      p[11],
      p[12],
      p[13],
      '2026-11-10T10:00:00.000Z',
      '2026-11-13T12:00:00.000Z'
    );
  }

  // Seed closing reports (ن-3) for the 2 closed opportunities
  const insertReport = db.prepare(`
    INSERT INTO closing_reports (
      opportunity_id, reference_number, report_date, attachments_note,
      participating_volunteers_count, total_volunteer_hours, beneficiaries_count,
      achievement_1, achievement_2, achievement_3,
      overall_rating, distinguished_volunteers, challenges, suggestions, field_photos_json,
      endorser_name, endorser_title, endorser_signature, endorser_date,
      submitted_by_user_id, submitted_by_username, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertReport.run(
    oppIds[0],
    'PRH-V-1448-012',
    '2026-11-07',
    'نموذج رصد الساعات (ن-2) + كشف الحضور اليومي',
    4,
    126,
    14500,
    'إرشاد وتوجيه أكثر من 14,500 زائر ومعتمر في الساحات الشرقية وباب السلام.',
    'تنظيم مسارات الدخول والخروج خلال أوقات الذروة لصلاة المغرب والعشاء بانسيابية تامة.',
    'تقديم الإرشاد الفوري بعدة لغات بالتعاون مع المتطوعين متعددي اللغات.',
    'ممتاز',
    'سعد بن محمد العتيبي، طارق بن يوسف المصري',
    'ارتفاع الكثافة البشرية ليلة الجمعة مما تطلب إعادة توزيع نقطتين ميدانيتين.',
    'إضافة لوحات إرشادية مضيئة إضافية وتزويد المتطوعين بأجهزة اتصال لاسلكي في المواسم.',
    buildSeededPhotosJson('إرشاد الزوار بالساحات الشرقية وباب السلام'),
    'د. ناصر بن محمد الشهري',
    'وكيل الشؤون التوجيهية والإرشادية',
    'معتمد إلكترونياً - وكالة التوجيه',
    '2026-11-07',
    khalidUser.id,
    khalidUser.username,
    '2026-11-07T14:30:00.000Z',
    '2026-11-07T14:30:00.000Z'
  );

  insertReport.run(
    oppIds[1],
    'PRH-V-1448-019',
    '2026-11-12',
    'نموذج رصد الساعات (ن-2) + صور ميدانية',
    3,
    100,
    4200,
    'تيسير وصول 4,200 مستفيد من كبار السن وذوي الإعاقة إلى المصليات المخصصة والروضة الشريفة.',
    'تشغيل نقطة استلام وتسليم العربات اليدوية عند البوابة 25 بكفاءة عالية.',
    'تدريب ميداني سريع للمتطوعين على قواعد التعامل الآمن مع ذوي الإعاقة.',
    'ممتاز',
    'ياسر بن عبدالله المالكي، سارة بنت خالد الحازمي',
    'الحاجة لزيادة عدد العربات الاحتياطية في الفترة المسائية.',
    'تخصيص مسار إضافي مظلل لعربات كبار السن وتمديد الفرصة خلال إجازة منتصف الفصل.',
    buildSeededPhotosJson('خدمة كبار السن وذوي الإعاقة بالمسجد النبوي'),
    'أ. عبدالله بن سعد العوفي',
    'مدير إدارة التطوع بوكالة المسجد النبوي',
    'معتمد - شؤون المسجد النبوي',
    '2026-11-12',
    sultanUser.id,
    sultanUser.username,
    '2026-11-12T11:20:00.000Z',
    '2026-11-12T11:20:00.000Z'
  );

  // Seed audit logs
  const insertAudit = db.prepare(`
    INSERT INTO volunteer_audit_logs (entity_type, entity_id, reference_code, action, performed_by_username, performed_at, summary)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const seedLogs: Array<[string, number, string, string, string, string, string]> = [
    ['opportunity', oppIds[0], `OPP-${oppIds[0]}`, 'created', khalidUser.username, '2026-10-21T09:00:00.000Z', 'تقديم طلب فرصة تطوعية (ن-1): إرشاد السائلين وتوجيه الزوار بالساحات الشرقية'],
    ['opportunity', oppIds[0], `OPP-${oppIds[0]}`, 'reviewed', adminUser.username, '2026-10-22T11:00:00.000Z', 'اعتماد وإطلاق الفرصة (ن-1) على المنصة — منسق الإدارة: عبدالعزيز الغامدي'],
    ['closing_report', 1, `N3-${oppIds[0]}`, 'closed', khalidUser.username, '2026-11-07T14:30:00.000Z', 'رفع تقرير إغلاق الفرصة (ن-3) بإجمالي 126 ساعة تطوعية و 4 متطوعين'],
    ['opportunity', oppIds[1], `OPP-${oppIds[1]}`, 'closed', sultanUser.username, '2026-11-12T11:20:00.000Z', 'اعتماد تقرير الإغلاق (ن-3) لفرصة خدمة كبار السن وذوي الإعاقة بالمسجد النبوي'],
    ['opportunity', oppIds[5], `OPP-${oppIds[5]}`, 'reviewed', adminUser.username, '2026-11-15T15:10:00.000Z', 'إعادة الطلب للنواقص: يرجى تحديد ساعات المناوبات بدقة وإرفاق ضوابط التصوير الميداني'],
    ['opportunity', oppIds[4], `OPP-${oppIds[4]}`, 'created', khalidUser.username, '2026-11-15T13:20:00.000Z', 'تقديم طلب فرصة تطوعية (ن-1): الترجمة الفورية للخطب والدروس العلمية'],
  ];

  for (const log of seedLogs) {
    insertAudit.run(...log);
  }
}

function seedApplicantsIfEmpty(db: DatabaseSync): void {
  const countRow = db.prepare('SELECT COUNT(*) AS count FROM opportunity_applicants').get() as {
    count: number;
  };
  if (countRow.count > 0) return;

  const opps = db
    .prepare('SELECT id, mosque, title, status FROM opportunities ORDER BY id ASC')
    .all() as Array<{ id: number; mosque: MosqueType; title: string; status: OpportunityStatus }>;
  if (opps.length === 0) return;

  const makkahOpp =
    opps.find((o) => o.mosque === 'المسجد الحرام' && o.status === 'published') ??
    opps.find((o) => o.mosque === 'المسجد الحرام');
  const madinahOpp =
    opps.find((o) => o.mosque === 'المسجد النبوي' && o.status === 'published') ??
    opps.find((o) => o.mosque === 'المسجد النبوي');

  const insertApplicant = db.prepare(`
    INSERT OR IGNORE INTO opportunity_applicants (
      opportunity_id, full_name, id_number, phone, email, gender, age_group, city,
      qualification, skills, previous_hours, notes, screening_status, screening_notes,
      screened_by_username, screened_at, imported_by_username, imported_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  if (makkahOpp) {
    const makkahRows: Array<[string, string, string, string, VolunteerGender, string, string, string, string, number, ApplicantStatus, string, string]> = [
      ['سعد بن محمد العتيبي', '1098451201', '0551122331', 'saad.o@example.sa', 'ذكر', '25 - 34 سنة', 'مكة المكرمة', 'بكالوريوس شريعة', 'إرشاد وتوجيه، الإنجليزية', 36, 'accepted', 'مرشح مثالي ولديه خبرة سابقة', 'makkah.sup'],
      ['تركي بن ناصر المطيري', '1092234118', '0538899008', 'turki.m@example.sa', 'ذكر', '18 - 24 سنة', 'مكة المكرمة', 'الثانوية العامة', 'التنظيم، توزيع الإصدارات', 14, 'accepted', 'التزام عالٍ في المواسم السابقة', 'makkah.sup'],
      ['طارق بن يوسف المصري', '2298451120', '0597788997', 'tariq.y@example.sa', 'ذكر', '25 - 34 سنة', 'جدة', 'بكالوريوس لغات', 'الإنجليزية والأردية', 30, 'accepted', 'إجادة لغات متعددة', 'khalid.harbi'],
      ['خالد بن عبدالعزيز السلمي', '1103344551', '0554411223', 'khalid.s@example.sa', 'ذكر', '18 - 24 سنة', 'مكة المكرمة', 'طالب جامعي', 'خدمة ضيوف الرحمن، التواصل', 8, 'pending', '', ''],
      ['مشاعل بنت فهد الزهراني', '1115566778', '0547788112', 'mashael.z@example.sa', 'أنثى', '25 - 34 سنة', 'مكة المكرمة', 'بكالوريوس دراسات إسلامية', 'التوجيه والإرشاد النسائي', 20, 'pending', '', ''],
      ['وليد بن حامد القرني', '1081122334', '0506677889', 'waleed.q@example.sa', 'ذكر', '35 - 44 سنة', 'الطائف', 'دبلوم إدارة', 'إدارة الحشود', 18, 'pending', '', ''],
    ];
    for (const r of makkahRows) {
      insertApplicant.run(
        makkahOpp.id,
        r[0],
        r[1],
        r[2],
        r[3],
        r[4],
        r[5],
        r[6],
        r[7],
        r[8],
        r[9],
        'مستورد من منصة العمل التطوعي',
        r[10],
        r[11],
        r[12],
        r[12] ? '2026-11-11T10:30:00.000Z' : '',
        'khalid.harbi',
        '2026-11-11T09:00:00.000Z'
      );
    }
  }

  if (madinahOpp) {
    const madinahRows: Array<[string, string, string, string, VolunteerGender, string, string, string, string, number, ApplicantStatus, string, string]> = [
      ['نورة بنت سعد الجهني', '1112233445', '0555566775', 'noura.j@example.sa', 'أنثى', '18 - 24 سنة', 'المدينة المنورة', 'بكالوريوس دراسات إسلامية', 'تنظيم حلقات التلاوة، الحاسب', 24, 'accepted', 'معتمدة ضمن القائمة النهائية', 'madinah.sup'],
      ['ريم بنت عبدالعزيز الشهري', '1123344556', '0559900119', 'reem.s@example.sa', 'أنثى', '18 - 24 سنة', 'المدينة المنورة', 'طالبة جامعية', 'تسجيل الحضور والعمل اللوحي', 22, 'accepted', 'معتمدة ضمن القائمة النهائية', 'madinah.sup'],
      ['سارة بنت خالد الحازمي', '1065432188', '0546677886', 'sara.h@example.sa', 'أنثى', '25 - 34 سنة', 'المدينة المنورة', 'بكالوريوس خدمة اجتماعية', 'الإرشاد والتنظيم النسائي', 35, 'accepted', 'معتمدة ضمن القائمة النهائية', 'madinah.sup'],
      ['هند بنت علي العوفي', '1097788991', '0502233445', 'hind.o@example.sa', 'أنثى', '25 - 34 سنة', 'المدينة المنورة', 'بكالوريوس تربية', 'التنسيق الميداني', 10, 'pending', '', ''],
      ['أحمد بن سالم الحجيلي', '1078899002', '0561122334', 'ahmad.h@example.sa', 'ذكر', '18 - 24 سنة', 'المدينة المنورة', 'ثانوية عامة', 'التنظيم', 4, 'rejected', 'الفرصة مخصصة للإناث فقط', 'madinah.sup'],
    ];
    for (const r of madinahRows) {
      insertApplicant.run(
        madinahOpp.id,
        r[0],
        r[1],
        r[2],
        r[3],
        r[4],
        r[5],
        r[6],
        r[7],
        r[8],
        r[9],
        'مستورد من منصة العمل التطوعي',
        r[10],
        r[11],
        r[12],
        '2026-11-07T14:00:00.000Z',
        'sultan.dosari',
        '2026-11-07T09:15:00.000Z'
      );
    }
    db.prepare(
      'UPDATE opportunities SET screening_finalized_at = ?, screening_finalized_by = ? WHERE id = ?'
    ).run('2026-11-07T15:00:00.000Z', 'madinah.sup', madinahOpp.id);
  }
}

function ensurePhase3ConcurrentSeed(db: DatabaseSync): void {
  // Backfill target partner teams/entities on seeded opportunities if empty
  db.prepare(
    `UPDATE opportunities SET target_entities = ? WHERE title = ? AND target_entities = ''`
  ).run('متطوعو جمعية سبل الخيرية', 'توزيع المصاحف والترجمات بلغات متعددة');

  db.prepare(
    `UPDATE opportunities SET target_entities = ? WHERE title = ? AND target_entities = ''`
  ).run(
    'فريق الدعم التقني من دراية، متطوعو جمعية سبل الخيرية',
    'الترجمة الفورية للخطب والدروس العلمية'
  );

  // Seed concurrent active opportunity for وكالة الشؤون التوجيهية والإرشادية with its own isolated applicant list
  const concurrentTitle = 'تنظيم المسارات الرقمية والإرشاد الذكي بالتوسعة الثالثة';
  const existing = db
    .prepare('SELECT id FROM opportunities WHERE title = ?')
    .get(concurrentTitle) as { id: number } | undefined;

  if (existing) return;

  const agencyUser =
    (db.prepare('SELECT id, username FROM users WHERE username = ?').get('agency.tawjih') as
      | { id: number; username: string }
      | undefined) ??
    (db.prepare('SELECT id, username FROM users WHERE username = ?').get('makkah.sup') as
      | { id: number; username: string }
      | undefined) ??
    (db.prepare('SELECT id, username FROM users LIMIT 1').get() as
      | { id: number; username: string }
      | undefined);

  if (!agencyUser) return;

  const res = db
    .prepare(
      `INSERT INTO opportunities (
        title, description, field, city, mosque, exact_location,
        publish_date, start_date, end_date, shift_times, volunteer_tasks,
        volunteers_needed, gender_requirement, age_group, qualification, required_skills, requires_interviews,
        agency_name, target_entities, liaison_name, liaison_phone, liaison_email, approver_name, approver_signature, request_date,
        status, admin_received_at, deficiency_notes, platform_launch_date, admin_coordinator,
        created_by_user_id, created_by_username, created_at, updated_by_user_id, updated_by_username, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', ?, '', ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      concurrentTitle,
      'مبادرة ميدانية متزامنة لتشغيل نقاط الإرشاد الرقمي والخرائط التفاعلية بالتعاون مع الفرق التقنية التطوعية في التوسعة الثالثة.',
      'إعلامي وتقني',
      'مكة المكرمة',
      'المسجد الحرام',
      'التوسعة السعودية الثالثة - البوابات الرئيسية',
      '2026-11-18',
      '2026-11-20',
      '2026-12-05',
      'الفترة المسائية (04:00 م - 08:00 م)',
      'توجيه الزوار عبر الخرائط الرقمية، دعم أجهزة الإرشاد الذكي، رصد الملاحظات التقنية',
      15,
      'ذكور',
      '18 - 34 سنة',
      'دبلوم أو بكالوريوس في التخصصات التقنية والإرشادية',
      'مهارات تقنية، التواصل باللغة الإنجليزية',
      0,
      'وكالة الشؤون التوجيهية والإرشادية',
      'فريق الدعم التقني من دراية',
      'مسفر بن أحمد الزهراني',
      '0554128901',
      'tawjih@prh.gov.sa',
      '',
      '',
      '2026-11-15',
      '2026-11-16',
      '2026-11-18',
      'م. بندر بن سعيد الزهراني',
      agencyUser.id,
      agencyUser.username,
      '2026-11-15T10:00:00.000Z',
      agencyUser.id,
      agencyUser.username,
      '2026-11-18T09:00:00.000Z'
    );

  const oppId = Number(res.lastInsertRowid);
  const insertApplicant = db.prepare(`
    INSERT OR IGNORE INTO opportunity_applicants (
      opportunity_id, full_name, id_number, phone, email, gender, age_group, city,
      qualification, skills, previous_hours, notes, screening_status, screening_notes,
      screened_by_username, screened_at, imported_by_username, imported_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const concurrentApplicants: Array<[string, string, string, string, VolunteerGender, string, string, string, string, number, ApplicantStatus, string, string]> = [
    ['معاذ بن خالد الحازمي', '1145566771', '0558811223', 'muath.h@example.sa', 'ذكر', '25 - 34 سنة', 'مكة المكرمة', 'بكالوريوس علوم حاسب', 'فريق الدعم التقني، شبكات وإرشاد رقمي', 42, 'accepted', 'مرشح ضمن فريق الدعم التقني من دراية', 'makkah.sup'],
    ['زياد بن عمر السلمي', '1145566772', '0507744112', 'ziyad.s@example.sa', 'ذكر', '18 - 24 سنة', 'جدة', 'بكالوريوس تقنية معلومات', 'دعم تقني، تطبيقات الخرائط', 18, 'pending', '', ''],
    ['تميم بن صالح الغامدي', '1145566773', '0563399881', 'tamim.g@example.sa', 'ذكر', '25 - 34 سنة', 'مكة المكرمة', 'دبلوم شبكات', 'إدارة الأنظمة الميدانية', 26, 'pending', '', ''],
  ];

  for (const r of concurrentApplicants) {
    insertApplicant.run(
      oppId,
      r[0],
      r[1],
      r[2],
      r[3],
      r[4],
      r[5],
      r[6],
      r[7],
      r[8],
      r[9],
      'قائمة مستقلة لفرصة المسارات الرقمية (منصة العمل التطوعي)',
      r[10],
      r[11],
      r[12],
      r[12] ? '2026-11-18T11:00:00.000Z' : '',
      'makkah.sup',
      '2026-11-18T10:30:00.000Z'
    );
  }
}

interface DbOpportunityRow {
  id: number;
  title: string;
  description: string;
  field: string;
  city: string;
  mosque: MosqueType;
  exact_location: string;
  publish_date: string;
  start_date: string;
  end_date: string;
  shift_times: string;
  shift_start_time: string;
  shift_end_time: string;
  volunteer_tasks: string;
  volunteers_needed: number;
  gender_requirement: 'ذكور' | 'إناث' | 'الجميع';
  age_group: string;
  qualification: string;
  required_skills: string;
  requires_interviews: number;
  agency_name: string;
  target_entities: string;
  liaison_name: string;
  liaison_phone: string;
  liaison_email: string;
  approver_name: string;
  approver_signature: string;
  request_date: string;
  status: OpportunityStatus;
  admin_received_at: string;
  deficiency_notes: string;
  platform_launch_date: string;
  admin_coordinator: string;
  cancellation_reason: string;
  cancelled_at: string;
  cancelled_by_username: string;
  created_by_user_id: number;
  created_by_username: string;
  created_at: string;
  updated_by_user_id: number;
  updated_by_username: string;
  updated_at: string;
  registered_volunteers_count: number;
  total_recorded_hours: number;
  has_closing_report: number;
  screening_finalized_at: string;
  screening_finalized_by: string;
  applicants_count: number;
  accepted_applicants_count: number;
}

function mapOpportunityRow(row: DbOpportunityRow): VolunteerOpportunity {
  const hasClosingReport = Boolean(row.has_closing_report);
  const deadline = getClosingDeadlineStatus(row.end_date, hasClosingReport, getTodayIsoDate());
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    field: row.field,
    city: row.city,
    mosque: row.mosque,
    exactLocation: row.exact_location,
    publishDate: row.publish_date,
    startDate: row.start_date,
    endDate: row.end_date,
    shiftTimes: row.shift_times,
    shiftStartTime: row.shift_start_time ?? '',
    shiftEndTime: row.shift_end_time ?? '',
    volunteerTasks: row.volunteer_tasks,
    volunteersNeeded: row.volunteers_needed,
    genderRequirement: row.gender_requirement,
    ageGroup: row.age_group,
    qualification: row.qualification,
    requiredSkills: row.required_skills,
    requiresInterviews: Boolean(row.requires_interviews),
    agencyName: row.agency_name,
    targetEntities: row.target_entities ?? '',
    liaisonName: row.liaison_name,
    liaisonPhone: row.liaison_phone,
    liaisonEmail: row.liaison_email,
    approverName: row.approver_name ?? '',
    approverSignature: row.approver_signature ?? '',
    requestDate: row.request_date,
    status: row.status,
    adminReceivedAt: row.admin_received_at,
    deficiencyNotes: row.deficiency_notes,
    platformLaunchDate: row.platform_launch_date,
    adminCoordinator: row.admin_coordinator,
    cancellationReason: row.cancellation_reason ?? '',
    cancelledAt: row.cancelled_at ?? '',
    cancelledByUsername: row.cancelled_by_username ?? '',
    createdByUserId: row.created_by_user_id,
    createdByUsername: row.created_by_username,
    createdAt: row.created_at,
    updatedByUserId: row.updated_by_user_id,
    updatedByUsername: row.updated_by_username,
    updatedAt: row.updated_at,
    registeredVolunteersCount: row.registered_volunteers_count ?? 0,
    totalRecordedHours: Math.round((row.total_recorded_hours ?? 0) * 10) / 10,
    hasClosingReport,
    closingDeadlineState: deadline.state,
    workingDaysSinceEnd: deadline.workingDaysSinceEnd,
    screeningFinalizedAt: row.screening_finalized_at ?? '',
    screeningFinalizedBy: row.screening_finalized_by ?? '',
    applicantsCount: row.applicants_count ?? 0,
    acceptedApplicantsCount: row.accepted_applicants_count ?? 0,
  };
}

export function insertVolunteerAudit(
  db: DatabaseSync,
  params: {
    entityType: VolunteerAuditEntry['entityType'];
    entityId: number;
    referenceCode: string;
    action: VolunteerAuditEntry['action'];
    performedByUsername: string;
    summary: string;
    mosque?: MosqueType | '';
  }
): void {
  db.prepare(
    `INSERT INTO volunteer_audit_logs (entity_type, entity_id, reference_code, action, performed_by_username, performed_at, summary, mosque)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.entityType,
    params.entityId,
    params.referenceCode,
    params.action,
    params.performedByUsername,
    new Date().toISOString(),
    params.summary,
    params.mosque ?? ''
  );
}

const OPPORTUNITY_SELECT_SQL = `
  SELECT o.*,
    (SELECT COUNT(DISTINCT p.volunteer_id) FROM opportunity_participations p WHERE p.opportunity_id = o.id) AS registered_volunteers_count,
    (SELECT COALESCE(SUM(p.hours_count), 0) FROM opportunity_participations p WHERE p.opportunity_id = o.id) AS total_recorded_hours,
    (SELECT COUNT(*) FROM closing_reports cr WHERE cr.opportunity_id = o.id) AS has_closing_report,
    (SELECT COUNT(*) FROM opportunity_applicants a WHERE a.opportunity_id = o.id) AS applicants_count,
    (SELECT COUNT(*) FROM opportunity_applicants a WHERE a.opportunity_id = o.id AND a.screening_status = 'accepted') AS accepted_applicants_count
  FROM opportunities o
`;

function buildOpportunityScopeClause(
  actor?: Pick<AuthUser, 'role' | 'mosqueScope' | 'agencyName'>,
  alias = 'o'
): { clauses: string[]; params: Array<string | number> } {
  const clauses: string[] = [];
  const params: Array<string | number> = [];
  if (!actor || (actor.role === 'admin' && actor.mosqueScope === 'all')) {
    return { clauses, params };
  }
  clauses.push(`${alias}.mosque = ?`);
  params.push(actor.mosqueScope);
  if (actor.role === 'agency') {
    clauses.push(`TRIM(${alias}.agency_name) = ?`);
    params.push((actor.agencyName ?? '').trim());
  }
  return { clauses, params };
}

export function listOpportunities(
  db: DatabaseSync,
  actor?: Pick<AuthUser, 'role' | 'mosqueScope' | 'agencyName'>
): VolunteerOpportunity[] {
  const scope = buildOpportunityScopeClause(actor, 'o');
  const whereSql = scope.clauses.length > 0 ? `WHERE ${scope.clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`${OPPORTUNITY_SELECT_SQL} ${whereSql} ORDER BY o.created_at DESC, o.id DESC`)
    .all(...scope.params) as unknown as DbOpportunityRow[];
  return rows.map(mapOpportunityRow);
}

export function getOpportunityById(db: DatabaseSync, id: number): VolunteerOpportunity | null {
  const row = db
    .prepare(`${OPPORTUNITY_SELECT_SQL} WHERE o.id = ?`)
    .get(id) as DbOpportunityRow | undefined;
  return row ? mapOpportunityRow(row) : null;
}

export function createOpportunity(
  db: DatabaseSync,
  input: OpportunityFormInput,
  actor: AuthUser
): VolunteerOpportunity {
  const nowIso = new Date().toISOString();
  const res = db
    .prepare(
      `INSERT INTO opportunities (
        title, description, field, city, mosque, exact_location,
        publish_date, start_date, end_date, shift_times, shift_start_time, shift_end_time, volunteer_tasks,
        volunteers_needed, gender_requirement, age_group, qualification, required_skills, requires_interviews,
        agency_name, target_entities, liaison_name, liaison_phone, liaison_email, approver_name, approver_signature, request_date,
        status, created_by_user_id, created_by_username, created_at, updated_by_user_id, updated_by_username, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.title,
      input.description,
      input.field,
      input.city,
      input.mosque,
      input.exactLocation,
      input.publishDate,
      input.startDate,
      input.endDate,
      input.shiftTimes,
      input.shiftStartTime ?? '',
      input.shiftEndTime ?? '',
      input.volunteerTasks,
      input.volunteersNeeded,
      input.genderRequirement,
      input.ageGroup,
      input.qualification,
      input.requiredSkills,
      input.requiresInterviews ? 1 : 0,
      input.agencyName,
      input.targetEntities ?? '',
      input.liaisonName,
      input.liaisonPhone,
      input.liaisonEmail,
      input.approverName ?? '',
      input.approverSignature ?? '',
      input.requestDate,
      actor.id,
      actor.username,
      nowIso,
      actor.id,
      actor.username,
      nowIso
    );

  const newId = Number(res.lastInsertRowid);
  insertVolunteerAudit(db, {
    entityType: 'opportunity',
    entityId: newId,
    referenceCode: `OPP-${newId}`,
    action: 'created',
    performedByUsername: actor.username,
    summary: `تقديم طلب فرصة تطوعية (ن-1): ${input.title} — ${input.mosque} (${input.agencyName})`,
    mosque: input.mosque,
  });

  return getOpportunityById(db, newId)!;
}

export function updateOpportunity(
  db: DatabaseSync,
  id: number,
  input: OpportunityFormInput,
  actor: AuthUser
): VolunteerOpportunity | null {
  const existing = getOpportunityById(db, id);
  if (!existing) return null;

  const nowIso = new Date().toISOString();
  // If an operator or agency edits a returned request, reset status back to pending for review
  const nextStatus: OpportunityStatus =
    (actor.role === 'operator' || actor.role === 'agency') && existing.status === 'returned'
      ? 'pending'
      : existing.status;

  db.prepare(
    `UPDATE opportunities SET
      title = ?, description = ?, field = ?, city = ?, mosque = ?, exact_location = ?,
      publish_date = ?, start_date = ?, end_date = ?, shift_times = ?, shift_start_time = ?, shift_end_time = ?, volunteer_tasks = ?,
      volunteers_needed = ?, gender_requirement = ?, age_group = ?, qualification = ?, required_skills = ?, requires_interviews = ?,
      agency_name = ?, target_entities = ?, liaison_name = ?, liaison_phone = ?, liaison_email = ?, approver_name = ?, approver_signature = ?, request_date = ?,
      status = ?, updated_by_user_id = ?, updated_by_username = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    input.title,
    input.description,
    input.field,
    input.city,
    input.mosque,
    input.exactLocation,
    input.publishDate,
    input.startDate,
    input.endDate,
    input.shiftTimes,
    input.shiftStartTime ?? '',
    input.shiftEndTime ?? '',
    input.volunteerTasks,
    input.volunteersNeeded,
    input.genderRequirement,
    input.ageGroup,
    input.qualification,
    input.requiredSkills,
    input.requiresInterviews ? 1 : 0,
    input.agencyName,
    input.targetEntities ?? '',
    input.liaisonName,
    input.liaisonPhone,
    input.liaisonEmail,
    input.approverName ?? '',
    input.approverSignature ?? '',
    input.requestDate,
    nextStatus,
    actor.id,
    actor.username,
    nowIso,
    id
  );

  insertVolunteerAudit(db, {
    entityType: 'opportunity',
    entityId: id,
    referenceCode: `OPP-${id}`,
    action: 'updated',
    performedByUsername: actor.username,
    summary: `تحديث بيانات الفرصة التطوعية (ن-1): ${input.title}`,
    mosque: input.mosque,
  });

  return getOpportunityById(db, id);
}

export function reviewOpportunity(
  db: DatabaseSync,
  id: number,
  review: OpportunityAdminReviewInput,
  actor: AuthUser
): VolunteerOpportunity | null {
  const existing = getOpportunityById(db, id);
  if (!existing) return null;

  const nowIso = new Date().toISOString();
  db.prepare(
    `UPDATE opportunities SET
      status = ?, admin_received_at = ?, deficiency_notes = ?, platform_launch_date = ?, admin_coordinator = ?,
      updated_by_user_id = ?, updated_by_username = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    review.status,
    review.adminReceivedAt,
    review.deficiencyNotes,
    review.platformLaunchDate,
    review.adminCoordinator,
    actor.id,
    actor.username,
    nowIso,
    id
  );

  const statusTextMap: Record<OpportunityStatus, string> = {
    pending: 'قيد المراجعة',
    completed: 'مكتمل ومعتمد',
    returned: `أُعيد للنواقص (${review.deficiencyNotes})`,
    published: `مطلقة على المنصة بتاريخ ${review.platformLaunchDate}`,
    closed: 'مغلقة',
    cancelled: 'ملغاة',
  };

  insertVolunteerAudit(db, {
    entityType: 'opportunity',
    entityId: id,
    referenceCode: `OPP-${id}`,
    action: 'reviewed',
    performedByUsername: actor.username,
    summary: `مراجعة الإدارة العامة للفرصة "${existing.title}": ${statusTextMap[review.status]} — منسق الإدارة: ${review.adminCoordinator || actor.fullName}`,
    mosque: existing.mosque,
  });

  return getOpportunityById(db, id);
}

export function cancelOpportunity(
  db: DatabaseSync,
  id: number,
  reason: string,
  actor: AuthUser
): VolunteerOpportunity | { error: string; status: number } {
  const existing = getOpportunityById(db, id);
  if (!existing) {
    return { error: 'الفرصة التطوعية غير موجودة.', status: 404 };
  }
  if (existing.status === 'cancelled') {
    return { error: 'طلب الفرصة ملغى مسبقاً.', status: 400 };
  }
  if (existing.status === 'closed') {
    return { error: 'لا يمكن إلغاء فرصة تم إغلاقها واعتماد تقريرها الختامي.', status: 400 };
  }

  const nowIso = new Date().toISOString();
  db.prepare(
    `UPDATE opportunities SET
      status = 'cancelled', cancellation_reason = ?, cancelled_at = ?, cancelled_by_username = ?,
      updated_by_user_id = ?, updated_by_username = ?, updated_at = ?
     WHERE id = ?`
  ).run(reason, nowIso, actor.username, actor.id, actor.username, nowIso, id);

  insertVolunteerAudit(db, {
    entityType: 'opportunity',
    entityId: id,
    referenceCode: `OPP-${id}`,
    action: 'cancelled',
    performedByUsername: actor.username,
    summary: `إلغاء طلب الفرصة التطوعية "${existing.title}" (${existing.agencyName}) — السبب: ${reason}`,
    mosque: existing.mosque,
  });

  return getOpportunityById(db, id)!;
}

export function deleteOpportunityById(db: DatabaseSync, id: number, actor: AuthUser): boolean {
  const existing = getOpportunityById(db, id);
  if (!existing) return false;
  const res = db.prepare('DELETE FROM opportunities WHERE id = ?').run(id);
  if (Number(res.changes) > 0) {
    insertVolunteerAudit(db, {
      entityType: 'opportunity',
      entityId: id,
      referenceCode: `OPP-${id}`,
      action: 'deleted',
      performedByUsername: actor.username,
      summary: `حذف الفرصة التطوعية: ${existing.title}`,
      mosque: existing.mosque,
    });
    return true;
  }
  return false;
}

function canUserAccessBlacklistEntry(
  actor: Pick<AuthUser, 'role' | 'mosqueScope' | 'agencyName'> | undefined,
  entry: Pick<BlacklistEntry, 'mosque' | 'agencyName'>
): boolean {
  if (!actor || (actor.role === 'admin' && actor.mosqueScope === 'all')) {
    return true;
  }
  if (entry.mosque !== actor.mosqueScope) {
    return false;
  }
  if (actor.role === 'agency') {
    return entry.agencyName.trim() === (actor.agencyName ?? '').trim();
  }
  return true;
}

function buildVolunteerProfilePayload(
  row: {
    id: number;
    id_number: string;
    full_name: string;
    gender: VolunteerGender;
    age_group: string;
    nationality: string;
    phone: string;
    qualification: string;
    total_hours: number;
    participations_count: number;
    last_field: string;
    created_at: string;
    updated_at: string;
  },
  omitAgencyRestricted: boolean
): VolunteerProfile {
  const base: VolunteerProfile = {
    id: row.id,
    idNumber: row.id_number,
    fullName: row.full_name,
    gender: row.gender,
    ageGroup: row.age_group,
    nationality: row.nationality,
    totalHours: Math.round((row.total_hours ?? 0) * 10) / 10,
    participationsCount: row.participations_count ?? 0,
    lastField: row.last_field,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (!omitAgencyRestricted) {
    base.phone = row.phone;
    base.qualification = row.qualification;
  }
  return base;
}

export function findVolunteerByIdNumber(
  db: DatabaseSync,
  rawIdNumber: string,
  actor: Pick<AuthUser, 'id' | 'username' | 'role' | 'mosqueScope' | 'agencyName'>
): CheckVolunteerIdResponse {
  const auditMosque: MosqueType | '' =
    actor.mosqueScope === 'المسجد الحرام' || actor.mosqueScope === 'المسجد النبوي'
      ? actor.mosqueScope
      : '';
  const normalized = normalizeStrictTenDigitId(rawIdNumber);
  if (!normalized || !isValidStrictTenDigitId(normalized)) {
    const cleanRef = sanitizeCellText(rawIdNumber).slice(0, 32) || 'invalid';
    insertVolunteerAudit(db, {
      entityType: 'volunteer',
      entityId: 0,
      referenceCode: cleanRef,
      action: 'lookup',
      performedByUsername: actor.username,
      summary: `محاولة استعلام عن رقم هوية غير صالح (${cleanRef}).`,
      mosque: auditMosque,
    });
    return { exists: false, blacklisted: false };
  }

  const blacklistEntry = getActiveBlacklistByIdNumber(db, normalized);
  const blacklisted = Boolean(blacklistEntry);
  const blacklistMessage = blacklistEntry
    ? formatBlacklistAlertMessage(blacklistEntry)
    : undefined;

  const globalVolRow = db
    .prepare('SELECT * FROM volunteers WHERE id_number = ?')
    .get(normalized) as
    | {
        id: number;
        id_number: string;
        full_name: string;
        gender: VolunteerGender;
        age_group: string;
        nationality: string;
        phone: string;
        qualification: string;
        created_at: string;
        updated_at: string;
      }
    | undefined;

  const globalAppRow = !globalVolRow
    ? (db
        .prepare('SELECT id FROM opportunity_applicants WHERE id_number = ? LIMIT 1')
        .get(normalized) as { id: number } | undefined)
    : undefined;

  const exists = Boolean(globalVolRow || globalAppRow);

  const scope = buildOpportunityScopeClause(actor, 'o');
  const scopeCondSql = scope.clauses.length > 0 ? `AND ${scope.clauses.join(' AND ')}` : '';
  let inScope = false;

  if (exists) {
    if (scope.clauses.length === 0) {
      inScope = true;
    } else {
      const hasParticipationInScope = globalVolRow
        ? db
            .prepare(
              `SELECT 1 FROM opportunity_participations p
               JOIN opportunities o ON o.id = p.opportunity_id
               WHERE p.volunteer_id = ? ${scopeCondSql}
               LIMIT 1`
            )
            .get(globalVolRow.id, ...scope.params)
        : undefined;

      const hasApplicantInScope = !hasParticipationInScope
        ? db
            .prepare(
              `SELECT 1 FROM opportunity_applicants a
               JOIN opportunities o ON o.id = a.opportunity_id
               WHERE a.id_number = ? ${scopeCondSql}
               LIMIT 1`
            )
            .get(normalized, ...scope.params)
        : undefined;

      inScope = Boolean(hasParticipationInScope || hasApplicantInScope);
    }
  }

  insertVolunteerAudit(db, {
    entityType: 'volunteer',
    entityId: inScope && globalVolRow ? globalVolRow.id : 0,
    referenceCode: normalized,
    action: 'lookup',
    performedByUsername: actor.username,
    summary: `استعلام عن رقم الهوية ${normalized} (${
      inScope ? 'عرض الملف ضمن النطاق' : 'مقيد خارج النطاق'
    }${blacklisted ? ' — مدرج في الحظر' : ''}).`,
    mosque: auditMosque,
  });

  if (!inScope) {
    return {
      exists,
      blacklisted,
      ...(blacklistMessage ? { blacklistMessage } : {}),
    };
  }

  const omitAgencyRestricted = actor.role === 'agency';
  const scopedBlacklistEntry =
    blacklistEntry && canUserAccessBlacklistEntry(actor, blacklistEntry) ? blacklistEntry : null;

  if (globalVolRow) {
    const aggRow = (
      scope.clauses.length > 0
        ? db
            .prepare(
              `SELECT
                (SELECT COALESCE(SUM(p.hours_count), 0)
                 FROM opportunity_participations p
                 JOIN opportunities o ON o.id = p.opportunity_id
                 WHERE p.volunteer_id = ? ${scopeCondSql}) AS total_hours,
                (SELECT COUNT(*)
                 FROM opportunity_participations p
                 JOIN opportunities o ON o.id = p.opportunity_id
                 WHERE p.volunteer_id = ? ${scopeCondSql}) AS participations_count,
                COALESCE((SELECT p.volunteering_field
                          FROM opportunity_participations p
                          JOIN opportunities o ON o.id = p.opportunity_id
                          WHERE p.volunteer_id = ? ${scopeCondSql}
                          ORDER BY p.updated_at DESC LIMIT 1), '') AS last_field`
            )
            .get(
              globalVolRow.id,
              ...scope.params,
              globalVolRow.id,
              ...scope.params,
              globalVolRow.id,
              ...scope.params
            )
        : db
            .prepare(
              `SELECT
                (SELECT COALESCE(SUM(p.hours_count), 0) FROM opportunity_participations p WHERE p.volunteer_id = ?) AS total_hours,
                (SELECT COUNT(*) FROM opportunity_participations p WHERE p.volunteer_id = ?) AS participations_count,
                COALESCE((SELECT p.volunteering_field FROM opportunity_participations p WHERE p.volunteer_id = ? ORDER BY p.updated_at DESC LIMIT 1), '') AS last_field`
            )
            .get(globalVolRow.id, globalVolRow.id, globalVolRow.id)
    ) as { total_hours: number; participations_count: number; last_field: string };

    return {
      exists: true,
      blacklisted,
      ...(blacklistMessage ? { blacklistMessage } : {}),
      normalizedIdNumber: normalized,
      volunteer: buildVolunteerProfilePayload(
        {
          ...globalVolRow,
          total_hours: aggRow?.total_hours ?? 0,
          participations_count: aggRow?.participations_count ?? 0,
          last_field: aggRow?.last_field ?? '',
        },
        omitAgencyRestricted
      ),
      blacklistEntry: scopedBlacklistEntry,
    };
  }

  // Fallback: check applicants directory strictly inside actor's scope
  const applicantRow = (
    scope.clauses.length > 0
      ? db
          .prepare(
            `SELECT a.full_name, a.gender, a.age_group, a.phone, a.qualification, a.imported_at
             FROM opportunity_applicants a
             JOIN opportunities o ON o.id = a.opportunity_id
             WHERE a.id_number = ? ${scopeCondSql}
             ORDER BY a.id DESC LIMIT 1`
          )
          .get(normalized, ...scope.params)
      : db
          .prepare(
            `SELECT full_name, gender, age_group, phone, qualification, imported_at
             FROM opportunity_applicants
             WHERE id_number = ?
             ORDER BY id DESC LIMIT 1`
          )
          .get(normalized)
  ) as
    | {
        full_name: string;
        gender: VolunteerGender;
        age_group: string;
        phone: string;
        qualification: string;
        imported_at: string;
      }
    | undefined;

  if (applicantRow) {
    return {
      exists: true,
      blacklisted,
      ...(blacklistMessage ? { blacklistMessage } : {}),
      normalizedIdNumber: normalized,
      volunteer: buildVolunteerProfilePayload(
        {
          id: 0,
          id_number: normalized,
          full_name: applicantRow.full_name,
          gender: applicantRow.gender,
          age_group: applicantRow.age_group,
          nationality: 'سعودي',
          phone: applicantRow.phone,
          qualification: applicantRow.qualification,
          total_hours: 0,
          participations_count: 0,
          last_field: '',
          created_at: applicantRow.imported_at,
          updated_at: applicantRow.imported_at,
        },
        omitAgencyRestricted
      ),
      blacklistEntry: scopedBlacklistEntry,
    };
  }

  return {
    exists,
    blacklisted,
    ...(blacklistMessage ? { blacklistMessage } : {}),
  };
}

export function listVolunteers(
  db: DatabaseSync,
  actor?: Pick<AuthUser, 'role' | 'mosqueScope' | 'agencyName'>
): VolunteerProfile[] {
  const scope = buildOpportunityScopeClause(actor, 'o');
  const scopeCondSql = scope.clauses.length > 0 ? `AND ${scope.clauses.join(' AND ')}` : '';

  const rows = (
    scope.clauses.length > 0
      ? db
          .prepare(
            `SELECT v.*,
              (SELECT COALESCE(SUM(p.hours_count), 0)
               FROM opportunity_participations p
               JOIN opportunities o ON o.id = p.opportunity_id
               WHERE p.volunteer_id = v.id ${scopeCondSql}) AS total_hours,
              (SELECT COUNT(*)
               FROM opportunity_participations p
               JOIN opportunities o ON o.id = p.opportunity_id
               WHERE p.volunteer_id = v.id ${scopeCondSql}) AS participations_count,
              COALESCE((SELECT p.volunteering_field
                        FROM opportunity_participations p
                        JOIN opportunities o ON o.id = p.opportunity_id
                        WHERE p.volunteer_id = v.id ${scopeCondSql}
                        ORDER BY p.updated_at DESC LIMIT 1), '') AS last_field
             FROM volunteers v
             WHERE EXISTS (
               SELECT 1 FROM opportunity_participations p
               JOIN opportunities o ON o.id = p.opportunity_id
               WHERE p.volunteer_id = v.id ${scopeCondSql}
             )
             ORDER BY total_hours DESC, v.full_name ASC`
          )
          .all(...scope.params, ...scope.params, ...scope.params, ...scope.params)
      : db
          .prepare(
            `SELECT v.*,
              (SELECT COALESCE(SUM(p.hours_count), 0) FROM opportunity_participations p WHERE p.volunteer_id = v.id) AS total_hours,
              (SELECT COUNT(*) FROM opportunity_participations p WHERE p.volunteer_id = v.id) AS participations_count,
              COALESCE((SELECT p.volunteering_field FROM opportunity_participations p WHERE p.volunteer_id = v.id ORDER BY p.updated_at DESC LIMIT 1), '') AS last_field
             FROM volunteers v
             ORDER BY total_hours DESC, v.full_name ASC`
          )
          .all()
  ) as Array<{
    id: number;
    id_number: string;
    full_name: string;
    gender: VolunteerGender;
    age_group: string;
    nationality: string;
    phone: string;
    qualification: string;
    total_hours: number;
    participations_count: number;
    last_field: string;
    created_at: string;
    updated_at: string;
  }>;

  const omitAgencyRestricted = actor?.role === 'agency';
  return rows.map((row) => buildVolunteerProfilePayload(row, omitAgencyRestricted));
}

interface DbParticipationRow {
  id: number;
  opportunity_id: number;
  opportunity_title: string;
  agency_name: string;
  mosque: MosqueType;
  volunteer_id: number;
  volunteer_name: string;
  id_number: string;
  volunteering_field: string;
  age_group: string;
  gender: VolunteerGender;
  tasks: string;
  start_date: string;
  end_date: string;
  hours_count: number;
  notes: string;
  recorded_by_user_id: number;
  recorded_by_username: string;
  created_at: string;
  updated_at: string;
}

function mapParticipationRow(row: DbParticipationRow): VolunteerParticipation {
  return {
    id: row.id,
    opportunityId: row.opportunity_id,
    opportunityTitle: row.opportunity_title,
    agencyName: row.agency_name,
    mosque: row.mosque,
    volunteerId: row.volunteer_id,
    volunteerName: row.volunteer_name,
    idNumber: row.id_number,
    volunteeringField: row.volunteering_field,
    ageGroup: row.age_group,
    gender: row.gender,
    tasks: row.tasks,
    startDate: row.start_date,
    endDate: row.end_date,
    hoursCount: row.hours_count,
    notes: row.notes,
    recordedByUserId: row.recorded_by_user_id,
    recordedByUsername: row.recorded_by_username,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listParticipations(
  db: DatabaseSync,
  opportunityId?: number,
  actor?: Pick<AuthUser, 'role' | 'mosqueScope' | 'agencyName'>
): VolunteerParticipation[] {
  const scope = buildOpportunityScopeClause(actor, 'o');
  const baseSql = `
    SELECT p.*, o.title AS opportunity_title, o.agency_name, o.mosque
    FROM opportunity_participations p
    JOIN opportunities o ON o.id = p.opportunity_id
  `;
  const clauses: string[] = [...scope.clauses];
  const params: Array<string | number> = [...scope.params];
  if (opportunityId) {
    clauses.push('p.opportunity_id = ?');
    params.push(opportunityId);
  }
  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`${baseSql} ${whereSql} ORDER BY p.updated_at DESC, p.id DESC`)
    .all(...params) as unknown as DbParticipationRow[];

  return rows.map(mapParticipationRow);
}

export function getParticipationById(
  db: DatabaseSync,
  id: number
): VolunteerParticipation | null {
  const row = db
    .prepare(
      `SELECT p.*, o.title AS opportunity_title, o.agency_name, o.mosque
       FROM opportunity_participations p
       JOIN opportunities o ON o.id = p.opportunity_id
       WHERE p.id = ?`
    )
    .get(id) as DbParticipationRow | undefined;
  return row ? mapParticipationRow(row) : null;
}

function upsertVolunteerProfile(
  db: DatabaseSync,
  input: ParticipationFormInput,
  nowIso: string
): number {
  const normalizedId = normalizeStrictTenDigitId(input.idNumber);
  const existing = db
    .prepare('SELECT id FROM volunteers WHERE id_number = ?')
    .get(normalizedId) as { id: number } | undefined;

  if (existing) {
    db.prepare(
      `UPDATE volunteers
       SET full_name = ?, gender = ?, age_group = ?, nationality = COALESCE(NULLIF(?, ''), nationality),
           phone = COALESCE(NULLIF(?, ''), phone), updated_at = ?
       WHERE id = ?`
    ).run(
      input.volunteerName,
      input.gender,
      input.ageGroup,
      input.nationality ?? '',
      input.phone ?? '',
      nowIso,
      existing.id
    );
    return existing.id;
  }

  const res = db
    .prepare(
      `INSERT INTO volunteers (id_number, full_name, gender, age_group, nationality, phone, qualification, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, '', ?, ?)`
    )
    .run(
      normalizedId,
      input.volunteerName,
      input.gender,
      input.ageGroup,
      input.nationality || 'سعودي',
      input.phone || '',
      nowIso,
      nowIso
    );
  return Number(res.lastInsertRowid);
}

export function createParticipation(
  db: DatabaseSync,
  input: ParticipationFormInput,
  actor: AuthUser
): VolunteerParticipation | { error: string; status: number } {
  const opp = getOpportunityById(db, input.opportunityId);
  if (!opp) {
    return { error: 'الفرصة التطوعية المحددة غير موجودة.', status: 404 };
  }

  const nowIso = new Date().toISOString();
  const normalizedId = normalizeStrictTenDigitId(input.idNumber);
  const blocked = getActiveBlacklistByIdNumber(db, normalizedId);
  if (blocked) {
    return { error: formatBlacklistAlertMessage(blocked), status: 409 };
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const volunteerId = upsertVolunteerProfile(db, input, nowIso);
    const res = db
      .prepare(
        `INSERT INTO opportunity_participations (
          opportunity_id, volunteer_id, volunteer_name, id_number, volunteering_field, age_group, gender,
          tasks, start_date, end_date, hours_count, notes, recorded_by_user_id, recorded_by_username, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.opportunityId,
        volunteerId,
        input.volunteerName,
        normalizedId,
        input.volunteeringField,
        input.ageGroup,
        input.gender,
        input.tasks,
        input.startDate,
        input.endDate,
        input.hoursCount,
        input.notes,
        actor.id,
        actor.username,
        nowIso,
        nowIso
      );

    const newId = Number(res.lastInsertRowid);
    insertVolunteerAudit(db, {
      entityType: 'participation',
      entityId: newId,
      referenceCode: `N2-${newId}`,
      action: 'created',
      performedByUsername: actor.username,
      summary: `رصد ساعات (ن-2): ${input.volunteerName} (${normalizedId}) — ${input.hoursCount} ساعة في "${opp.title}"`,
      mosque: opp.mosque,
    });

    db.exec('COMMIT');
    return listParticipations(db, input.opportunityId).find((p) => p.id === newId)!;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function updateParticipation(
  db: DatabaseSync,
  id: number,
  input: ParticipationFormInput,
  actor: AuthUser
): VolunteerParticipation | { error: string; status: number } {
  const existing = db
    .prepare('SELECT id, opportunity_id FROM opportunity_participations WHERE id = ?')
    .get(id) as { id: number; opportunity_id: number } | undefined;
  if (!existing) {
    return { error: 'سجل رصد الساعات غير موجود.', status: 404 };
  }

  const currentOpp = getOpportunityById(db, existing.opportunity_id);
  if (!currentOpp) {
    return { error: 'الفرصة التطوعية الحالية للسجل غير موجودة.', status: 404 };
  }
  if (
    !canUserAccessOpportunity(actor, currentOpp) ||
    !canUserManageHoursAndReports(actor, currentOpp.mosque)
  ) {
    return {
      error: 'تعديل قيود الساعات مقتصر على مشرف الحرم أو الموظف المفوض.',
      status: 403,
    };
  }

  const opp = getOpportunityById(db, input.opportunityId);
  if (!opp) {
    return { error: 'الفرصة التطوعية المحددة غير موجودة.', status: 404 };
  }
  if (
    !canUserAccessOpportunity(actor, opp) ||
    !canUserManageHoursAndReports(actor, opp.mosque)
  ) {
    return {
      error: 'غير مصرح لك بنقل قيد الساعات إلى فرصة في نطاق أو جهة أخرى.',
      status: 403,
    };
  }

  const nowIso = new Date().toISOString();
  const normalizedId = normalizeStrictTenDigitId(input.idNumber);
  const blocked = getActiveBlacklistByIdNumber(db, normalizedId);
  if (blocked) {
    return { error: formatBlacklistAlertMessage(blocked), status: 409 };
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const volunteerId = upsertVolunteerProfile(db, input, nowIso);
    db.prepare(
      `UPDATE opportunity_participations SET
        opportunity_id = ?, volunteer_id = ?, volunteer_name = ?, id_number = ?,
        volunteering_field = ?, age_group = ?, gender = ?, tasks = ?,
        start_date = ?, end_date = ?, hours_count = ?, notes = ?,
        recorded_by_user_id = ?, recorded_by_username = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      input.opportunityId,
      volunteerId,
      input.volunteerName,
      normalizedId,
      input.volunteeringField,
      input.ageGroup,
      input.gender,
      input.tasks,
      input.startDate,
      input.endDate,
      input.hoursCount,
      input.notes,
      actor.id,
      actor.username,
      nowIso,
      id
    );

    insertVolunteerAudit(db, {
      entityType: 'participation',
      entityId: id,
      referenceCode: `N2-${id}`,
      action: 'updated',
      performedByUsername: actor.username,
      summary: `تعديل رصد ساعات (ن-2): ${input.volunteerName} (${normalizedId}) — ${input.hoursCount} ساعة في "${opp.title}"`,
      mosque: opp.mosque,
    });

    db.exec('COMMIT');
    return listParticipations(db, input.opportunityId).find((p) => p.id === id)!;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function deleteParticipation(db: DatabaseSync, id: number, actor: AuthUser): boolean {
  const existing = db
    .prepare(
      `SELECT p.id, p.volunteer_name, p.id_number, p.hours_count, o.mosque
       FROM opportunity_participations p
       JOIN opportunities o ON o.id = p.opportunity_id
       WHERE p.id = ?`
    )
    .get(id) as
    | { id: number; volunteer_name: string; id_number: string; hours_count: number; mosque: MosqueType }
    | undefined;
  if (!existing) return false;

  const res = db.prepare('DELETE FROM opportunity_participations WHERE id = ?').run(id);
  if (Number(res.changes) > 0) {
    insertVolunteerAudit(db, {
      entityType: 'participation',
      entityId: id,
      referenceCode: `N2-${id}`,
      action: 'deleted',
      performedByUsername: actor.username,
      summary: `حذف قيد رصد ساعات (ن-2): ${existing.volunteer_name} (${existing.id_number}) — ${existing.hours_count} ساعة`,
      mosque: existing.mosque,
    });
    return true;
  }
  return false;
}

interface DbClosingReportRow {
  id: number;
  opportunity_id: number;
  reference_number: string;
  report_date: string;
  attachments_note: string;
  participating_volunteers_count: number;
  total_volunteer_hours: number;
  beneficiaries_count: number | null;
  achievement_1: string;
  achievement_2: string;
  achievement_3: string;
  overall_rating: PerformanceRating;
  distinguished_volunteers: string;
  challenges: string;
  suggestions: string;
  field_photos_json: string;
  endorser_name: string;
  endorser_title: string;
  endorser_signature: string;
  endorser_date: string;
  submitted_by_user_id: number;
  submitted_by_username: string;
  created_at: string;
  updated_at: string;
  agency_name: string;
  opportunity_title: string;
  mosque: MosqueType;
  exact_location: string;
  start_date: string;
  end_date: string;
  liaison_name: string;
}

function mapClosingReportRow(row: DbClosingReportRow): ClosingReport {
  let fieldPhotos: FieldPhotoItem[] = [];
  try {
    const parsed = JSON.parse(row.field_photos_json);
    if (Array.isArray(parsed)) fieldPhotos = parsed;
  } catch {
    fieldPhotos = [];
  }

  return {
    id: row.id,
    opportunityId: row.opportunity_id,
    referenceNumber: row.reference_number,
    reportDate: row.report_date,
    attachmentsNote: row.attachments_note,
    participatingVolunteersCount: row.participating_volunteers_count,
    totalVolunteerHours: row.total_volunteer_hours,
    beneficiariesCount: row.beneficiaries_count,
    achievement1: row.achievement_1,
    achievement2: row.achievement_2,
    achievement3: row.achievement_3,
    overallRating: row.overall_rating,
    distinguishedVolunteers: row.distinguished_volunteers,
    challenges: row.challenges,
    suggestions: row.suggestions,
    fieldPhotos,
    endorserName: row.endorser_name,
    endorserTitle: row.endorser_title,
    endorserSignature: row.endorser_signature,
    endorserDate: row.endorser_date,
    agencyName: row.agency_name,
    opportunityTitle: row.opportunity_title,
    mosque: row.mosque,
    exactLocation: row.exact_location,
    startDate: row.start_date,
    endDate: row.end_date,
    liaisonName: row.liaison_name,
    submittedByUserId: row.submitted_by_user_id,
    submittedByUsername: row.submitted_by_username,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const CLOSING_REPORT_SELECT_SQL = `
  SELECT cr.*, o.agency_name, o.title AS opportunity_title, o.mosque, o.exact_location,
         o.start_date, o.end_date, o.liaison_name
  FROM closing_reports cr
  JOIN opportunities o ON o.id = cr.opportunity_id
`;

export function listClosingReports(
  db: DatabaseSync,
  actor?: Pick<AuthUser, 'role' | 'mosqueScope' | 'agencyName'>
): ClosingReport[] {
  const scope = buildOpportunityScopeClause(actor, 'o');
  const whereSql = scope.clauses.length > 0 ? `WHERE ${scope.clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`${CLOSING_REPORT_SELECT_SQL} ${whereSql} ORDER BY cr.updated_at DESC, cr.id DESC`)
    .all(...scope.params) as unknown as DbClosingReportRow[];
  return rows.map(mapClosingReportRow);
}

export function getClosingReportByOpportunityId(
  db: DatabaseSync,
  opportunityId: number
): ClosingReport | null {
  const row = db
    .prepare(`${CLOSING_REPORT_SELECT_SQL} WHERE cr.opportunity_id = ?`)
    .get(opportunityId) as DbClosingReportRow | undefined;
  return row ? mapClosingReportRow(row) : null;
}

export function upsertClosingReport(
  db: DatabaseSync,
  input: ClosingReportFormInput,
  actor: AuthUser
): ClosingReport | { error: string; status: number } {
  const opp = getOpportunityById(db, input.opportunityId);
  if (!opp) {
    return { error: 'الفرصة التطوعية المحددة غير موجودة.', status: 404 };
  }

  const nowIso = new Date().toISOString();
  const photosJson = JSON.stringify(input.fieldPhotos ?? []);

  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db
      .prepare('SELECT id FROM closing_reports WHERE opportunity_id = ?')
      .get(input.opportunityId) as { id: number } | undefined;

    let reportId: number;
    let action: 'created' | 'closed' | 'updated';

    if (existing) {
      reportId = existing.id;
      action = 'updated';
      db.prepare(
        `UPDATE closing_reports SET
          reference_number = ?, report_date = ?, attachments_note = ?,
          participating_volunteers_count = ?, total_volunteer_hours = ?, beneficiaries_count = ?,
          achievement_1 = ?, achievement_2 = ?, achievement_3 = ?,
          overall_rating = ?, distinguished_volunteers = ?, challenges = ?, suggestions = ?, field_photos_json = ?,
          endorser_name = ?, endorser_title = ?, endorser_signature = ?, endorser_date = ?,
          submitted_by_user_id = ?, submitted_by_username = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        input.referenceNumber,
        input.reportDate,
        input.attachmentsNote,
        input.participatingVolunteersCount,
        input.totalVolunteerHours,
        input.beneficiariesCount,
        input.achievement1,
        input.achievement2,
        input.achievement3,
        input.overallRating,
        input.distinguishedVolunteers,
        input.challenges,
        input.suggestions,
        photosJson,
        input.endorserName,
        input.endorserTitle,
        input.endorserSignature,
        input.endorserDate,
        actor.id,
        actor.username,
        nowIso,
        existing.id
      );
    } else {
      action = 'closed';
      const res = db
        .prepare(
          `INSERT INTO closing_reports (
            opportunity_id, reference_number, report_date, attachments_note,
            participating_volunteers_count, total_volunteer_hours, beneficiaries_count,
            achievement_1, achievement_2, achievement_3,
            overall_rating, distinguished_volunteers, challenges, suggestions, field_photos_json,
            endorser_name, endorser_title, endorser_signature, endorser_date,
            submitted_by_user_id, submitted_by_username, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.opportunityId,
          input.referenceNumber,
          input.reportDate,
          input.attachmentsNote,
          input.participatingVolunteersCount,
          input.totalVolunteerHours,
          input.beneficiariesCount,
          input.achievement1,
          input.achievement2,
          input.achievement3,
          input.overallRating,
          input.distinguishedVolunteers,
          input.challenges,
          input.suggestions,
          photosJson,
          input.endorserName,
          input.endorserTitle,
          input.endorserSignature,
          input.endorserDate,
          actor.id,
          actor.username,
          nowIso,
          nowIso
        );
      reportId = Number(res.lastInsertRowid);
    }

    db.prepare(
      `UPDATE opportunities SET status = 'closed', updated_by_user_id = ?, updated_by_username = ?, updated_at = ? WHERE id = ?`
    ).run(actor.id, actor.username, nowIso, input.opportunityId);

    insertVolunteerAudit(db, {
      entityType: 'closing_report',
      entityId: reportId,
      referenceCode: `N3-${input.opportunityId}`,
      action,
      performedByUsername: actor.username,
      summary: `${existing ? 'تحديث' : 'رفع'} تقرير إغلاق الفرصة (ن-3) لـ "${opp.title}" — ${input.participatingVolunteersCount} متطوعاً، ${input.totalVolunteerHours} ساعة، التقييم: ${input.overallRating}`,
      mosque: opp.mosque,
    });

    db.exec('COMMIT');
    return getClosingReportByOpportunityId(db, input.opportunityId)!;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function listVolunteerAuditLogs(
  db: DatabaseSync,
  actor?: Pick<AuthUser, 'role' | 'mosqueScope'>
): VolunteerAuditEntry[] {
  if (actor && actor.role === 'agency') {
    return [];
  }
  const scopedMosque =
    actor && !(actor.role === 'admin' && actor.mosqueScope === 'all') ? actor.mosqueScope : null;
  const rows = (
    scopedMosque
      ? db
          .prepare(
            `SELECT id, entity_type, entity_id, reference_code, action, performed_by_username, performed_at, summary
             FROM volunteer_audit_logs
             WHERE mosque = ?
             ORDER BY performed_at DESC, id DESC`
          )
          .all(scopedMosque)
      : db
          .prepare(
            `SELECT id, entity_type, entity_id, reference_code, action, performed_by_username, performed_at, summary
             FROM volunteer_audit_logs
             ORDER BY performed_at DESC, id DESC`
          )
          .all()
  ) as Array<{
    id: number;
    entity_type: VolunteerAuditEntry['entityType'];
    entity_id: number;
    reference_code: string;
    action: VolunteerAuditEntry['action'];
    performed_by_username: string;
    performed_at: string;
    summary: string;
  }>;

  return rows.map((row) => ({
    id: row.id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    referenceCode: row.reference_code,
    action: row.action,
    performedByUsername: row.performed_by_username,
    performedAt: row.performed_at,
    summary: row.summary,
  }));
}

// ============================================================================
// Applicant Screening & Tawakkalna Workflow (Stage 2)
// ============================================================================
interface DbApplicantRow {
  id: number;
  opportunity_id: number;
  full_name: string;
  id_number: string;
  phone: string;
  email: string;
  gender: VolunteerGender;
  age_group: string;
  city: string;
  qualification: string;
  skills: string;
  previous_hours: number;
  notes: string;
  screening_status: ApplicantStatus;
  screening_notes: string;
  screened_by_username: string;
  screened_at: string;
  imported_by_username: string;
  imported_at: string;
}

function mapApplicantRow(row: DbApplicantRow): VolunteerApplicant {
  return {
    id: row.id,
    opportunityId: row.opportunity_id,
    fullName: row.full_name,
    idNumber: row.id_number,
    phone: row.phone,
    email: row.email,
    gender: row.gender,
    ageGroup: row.age_group,
    city: row.city,
    qualification: row.qualification,
    skills: row.skills,
    previousHours: row.previous_hours,
    notes: row.notes,
    screeningStatus: row.screening_status,
    screeningNotes: row.screening_notes,
    screenedByUsername: row.screened_by_username,
    screenedAt: row.screened_at,
    importedByUsername: row.imported_by_username,
    importedAt: row.imported_at,
  };
}

export function listApplicantsByOpportunity(
  db: DatabaseSync,
  opportunityId: number
): VolunteerApplicant[] {
  const rows = db
    .prepare(
      `SELECT * FROM opportunity_applicants
       WHERE opportunity_id = ?
       ORDER BY
         CASE screening_status
           WHEN 'accepted' THEN 0
           WHEN 'pending' THEN 1
           ELSE 2
         END,
         id DESC`
    )
    .all(opportunityId) as unknown as DbApplicantRow[];
  return rows.map(mapApplicantRow);
}

export function getApplicantById(
  db: DatabaseSync,
  applicantId: number
): (VolunteerApplicant & { mosque: MosqueType; agencyName: string }) | null {
  const row = db
    .prepare(
      `SELECT a.*, o.mosque, o.agency_name
       FROM opportunity_applicants a
       JOIN opportunities o ON o.id = a.opportunity_id
       WHERE a.id = ?`
    )
    .get(applicantId) as (DbApplicantRow & { mosque: MosqueType; agency_name: string }) | undefined;
  if (!row) return null;
  return { ...mapApplicantRow(row), mosque: row.mosque, agencyName: row.agency_name };
}

export function importApplicantsForOpportunity(
  db: DatabaseSync,
  opportunityId: number,
  rows: readonly ApplicantImportRow[],
  actor: AuthUser
): {
  insertedCount: number;
  updatedCount: number;
  blockedHits: Array<{ fullName: string; idNumber: string; message: string }>;
  applicants: VolunteerApplicant[];
} {
  const opp = getOpportunityById(db, opportunityId)!;
  const nowIso = new Date().toISOString();

  let insertedCount = 0;
  let updatedCount = 0;
  const blockedHits: Array<{ fullName: string; idNumber: string; message: string }> = [];

  db.exec('BEGIN IMMEDIATE');
  try {
    const findExisting = db.prepare(
      'SELECT id FROM opportunity_applicants WHERE opportunity_id = ? AND id_number = ?'
    );
    const insertStmt = db.prepare(`
      INSERT INTO opportunity_applicants (
        opportunity_id, full_name, id_number, phone, email, gender, age_group, city,
        qualification, skills, previous_hours, notes, screening_status, screening_notes,
        screened_by_username, screened_at, imported_by_username, imported_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', '', '', '', ?, ?)
    `);
    const updateStmt = db.prepare(`
      UPDATE opportunity_applicants SET
        full_name = ?, phone = ?, email = ?, gender = ?, age_group = ?, city = ?,
        qualification = ?, skills = ?, previous_hours = ?, notes = ?,
        imported_by_username = ?, imported_at = ?
      WHERE id = ?
    `);

    for (const row of rows) {
      const normId = normalizeStrictTenDigitId(row.idNumber);
      const blocked = getActiveBlacklistByIdNumber(db, normId);
      if (blocked) {
        blockedHits.push({
          fullName: row.fullName || blocked.volunteerName,
          idNumber: normId,
          message: formatBlacklistAlertMessage(blocked),
        });
        continue;
      }

      const existing = findExisting.get(opportunityId, normId) as { id: number } | undefined;
      if (existing) {
        updateStmt.run(
          row.fullName,
          row.phone,
          row.email,
          row.gender,
          row.ageGroup,
          row.city,
          row.qualification,
          row.skills,
          row.previousHours,
          row.notes ?? '',
          actor.username,
          nowIso,
          existing.id
        );
        updatedCount += 1;
      } else {
        insertStmt.run(
          opportunityId,
          row.fullName,
          normId,
          row.phone,
          row.email,
          row.gender,
          row.ageGroup,
          row.city,
          row.qualification,
          row.skills,
          row.previousHours,
          row.notes ?? '',
          actor.username,
          nowIso
        );
        insertedCount += 1;
      }
    }

    if (insertedCount > 0 || updatedCount > 0) {
      insertVolunteerAudit(db, {
        entityType: 'applicant',
        entityId: opportunityId,
        referenceCode: `SCR-${opportunityId}`,
        action: 'imported',
        performedByUsername: actor.username,
        summary: `استيراد ملف متقدمي منصة العمل التطوعي لفرصة "${opp.title}": ${insertedCount} جديد، ${updatedCount} محدث${blockedHits.length > 0 ? ` (استبعاد ${blockedHits.length} محظوراً)` : ''}`,
        mosque: opp.mosque,
      });
    }

    db.exec('COMMIT');
    return {
      insertedCount,
      updatedCount,
      blockedHits,
      applicants: listApplicantsByOpportunity(db, opportunityId),
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function updateApplicantScreeningStatus(
  db: DatabaseSync,
  applicantId: number,
  status: ApplicantStatus,
  screeningNotes: string,
  actor: AuthUser
): VolunteerApplicant | { error: string; status: number } | null {
  const existing = getApplicantById(db, applicantId);
  if (!existing) return null;

  if (status === 'accepted') {
    const blocked = getActiveBlacklistByIdNumber(db, existing.idNumber);
    if (blocked) {
      return { error: formatBlacklistAlertMessage(blocked), status: 409 };
    }
  }

  const nowIso = new Date().toISOString();
  db.prepare(
    `UPDATE opportunity_applicants SET
      screening_status = ?, screening_notes = ?, screened_by_username = ?, screened_at = ?
     WHERE id = ?`
  ).run(status, screeningNotes, actor.username, nowIso, applicantId);

  return listApplicantsByOpportunity(db, existing.opportunityId).find((a) => a.id === applicantId) ?? null;
}

export function bulkUpdateApplicantStatus(
  db: DatabaseSync,
  opportunityId: number,
  applicantIds: readonly number[],
  status: ApplicantStatus,
  screeningNotes: string,
  actor: AuthUser
): { updatedCount: number; applicants: VolunteerApplicant[] } | { error: string; status: number } {
  const opp = getOpportunityById(db, opportunityId)!;

  if (status === 'accepted') {
    for (const appId of applicantIds) {
      const app = getApplicantById(db, appId);
      if (app && app.opportunityId === opportunityId) {
        const blocked = getActiveBlacklistByIdNumber(db, app.idNumber);
        if (blocked) {
          return {
            error: `${app.fullName} (${app.idNumber}): ${formatBlacklistAlertMessage(blocked)}`,
            status: 409,
          };
        }
      }
    }
  }

  const nowIso = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    const stmt = db.prepare(
      `UPDATE opportunity_applicants SET
        screening_status = ?,
        screening_notes = CASE WHEN ? <> '' THEN ? ELSE screening_notes END,
        screened_by_username = ?,
        screened_at = ?
       WHERE id = ? AND opportunity_id = ?`
    );
    let updatedCount = 0;
    for (const appId of applicantIds) {
      const res = stmt.run(
        status,
        screeningNotes,
        screeningNotes,
        actor.username,
        nowIso,
        appId,
        opportunityId
      );
      updatedCount += Number(res.changes);
    }

    insertVolunteerAudit(db, {
      entityType: 'applicant',
      entityId: opportunityId,
      referenceCode: `SCR-${opportunityId}`,
      action: 'reviewed',
      performedByUsername: actor.username,
      summary: `تحديث حالة الفرز لعدد (${updatedCount}) متقدماً في فرصة "${opp.title}" إلى (${status})`,
      mosque: opp.mosque,
    });

    db.exec('COMMIT');
    return {
      updatedCount,
      applicants: listApplicantsByOpportunity(db, opportunityId),
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function finalizeOpportunityScreening(
  db: DatabaseSync,
  opportunityId: number,
  syncAcceptedToN2: boolean,
  actor: AuthUser
): { opportunity: VolunteerOpportunity; acceptedCount: number; syncedToN2Count: number } {
  const opp = getOpportunityById(db, opportunityId)!;
  const nowIso = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `UPDATE opportunities SET screening_finalized_at = ?, screening_finalized_by = ?, updated_by_user_id = ?, updated_by_username = ?, updated_at = ? WHERE id = ?`
    ).run(nowIso, actor.username, actor.id, actor.username, nowIso, opportunityId);

    const acceptedApplicants = listApplicantsByOpportunity(db, opportunityId).filter(
      (a) => a.screeningStatus === 'accepted' && !getActiveBlacklistByIdNumber(db, a.idNumber)
    );

    let syncedToN2Count = 0;
    if (syncAcceptedToN2 && acceptedApplicants.length > 0) {
      const checkPartExists = db.prepare(
        'SELECT id FROM opportunity_participations WHERE opportunity_id = ? AND id_number = ?'
      );
      const insertPart = db.prepare(`
        INSERT INTO opportunity_participations (
          opportunity_id, volunteer_id, volunteer_name, id_number, volunteering_field, age_group, gender,
          tasks, start_date, end_date, hours_count, notes, recorded_by_user_id, recorded_by_username, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const app of acceptedApplicants) {
        const volId = upsertVolunteerProfile(
          db,
          {
            opportunityId,
            volunteerName: app.fullName,
            idNumber: app.idNumber,
            volunteeringField: opp.field,
            ageGroup: app.ageGroup,
            gender: app.gender,
            tasks: opp.volunteerTasks,
            startDate: opp.startDate,
            endDate: opp.endDate,
            hoursCount: 1,
            notes: 'مُرحّل تلقائياً من قائمة الفرز المعتمدة — يُرجى رصد ساعات كل متطوع على حدة',
            nationality: 'سعودي',
            phone: app.phone,
          },
          nowIso
        );
        const alreadyInN2 = checkPartExists.get(opportunityId, app.idNumber) as
          | { id: number }
          | undefined;
        if (!alreadyInN2) {
          insertPart.run(
            opportunityId,
            volId,
            app.fullName,
            app.idNumber,
            opp.field,
            app.ageGroup,
            app.gender,
            opp.volunteerTasks,
            opp.startDate,
            opp.endDate,
            1,
            'مُرحّل تلقائياً من قائمة الفرز المعتمدة — يُرجى رصد ساعات كل متطوع على حدة',
            actor.id,
            actor.username,
            nowIso,
            nowIso
          );
          syncedToN2Count += 1;
        }
      }
    }

    insertVolunteerAudit(db, {
      entityType: 'applicant',
      entityId: opportunityId,
      referenceCode: `SCR-${opportunityId}`,
      action: 'finalized',
      performedByUsername: actor.username,
      summary: `اعتماد القائمة النهائية للمتطوعين (${acceptedApplicants.length} مقبولاً) لفرصة "${opp.title}" وتجهيزها للتصدير لمنصة توكلنا`,
      mosque: opp.mosque,
    });

    db.exec('COMMIT');
    return {
      opportunity: getOpportunityById(db, opportunityId)!,
      acceptedCount: acceptedApplicants.length,
      syncedToN2Count,
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// ============================================================================
// Permit Cancellations & Blacklist Governance (Phase 4)
// ============================================================================
interface DbBlacklistRow {
  id: number;
  volunteer_name: string;
  id_number: string;
  agency_name: string;
  mosque: MosqueType;
  opportunity_or_entity_name: string;
  cancelled_date: string;
  reason: string;
  status: BlacklistStatus;
  source_cancellation_id: number | null;
  created_by_username: string;
  created_at: string;
  updated_at: string;
  admin_decision_by: string;
  admin_decision_at: string;
  admin_notes: string;
}

function mapBlacklistRow(row: DbBlacklistRow): BlacklistEntry {
  return {
    id: row.id,
    volunteerName: row.volunteer_name,
    idNumber: row.id_number,
    agencyName: row.agency_name,
    mosque: row.mosque,
    opportunityOrEntityName: row.opportunity_or_entity_name,
    cancelledDate: row.cancelled_date,
    reason: row.reason,
    status: row.status,
    sourceCancellationId: row.source_cancellation_id,
    createdByUsername: row.created_by_username,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    adminDecisionBy: row.admin_decision_by,
    adminDecisionAt: row.admin_decision_at,
    adminNotes: row.admin_notes,
  };
}

export function getActiveBlacklistByIdNumber(
  db: DatabaseSync,
  rawIdNumber: string
): BlacklistEntry | null {
  const normId = normalizeStrictTenDigitId(rawIdNumber);
  if (!normId || !isValidStrictTenDigitId(normId)) return null;
  const row = db
    .prepare(
      `SELECT * FROM volunteer_blacklist WHERE id_number = ? AND status = 'blocked' LIMIT 1`
    )
    .get(normId) as DbBlacklistRow | undefined;
  return row ? mapBlacklistRow(row) : null;
}

export function getBlacklistEntryById(db: DatabaseSync, id: number): BlacklistEntry | null {
  const row = db
    .prepare('SELECT * FROM volunteer_blacklist WHERE id = ?')
    .get(id) as DbBlacklistRow | undefined;
  return row ? mapBlacklistRow(row) : null;
}

export function listBlacklistEntries(
  db: DatabaseSync,
  filters?: { search?: string; status?: 'all' | BlacklistStatus },
  actor?: Pick<AuthUser, 'role' | 'mosqueScope' | 'agencyName'>
): BlacklistEntry[] {
  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (actor && !(actor.role === 'admin' && actor.mosqueScope === 'all')) {
    if (actor.mosqueScope !== 'all') {
      clauses.push('mosque = ?');
      params.push(actor.mosqueScope);
    }
    if (actor.role === 'agency') {
      clauses.push('TRIM(agency_name) = ?');
      params.push((actor.agencyName ?? '').trim());
    }
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT * FROM volunteer_blacklist ${whereSql}
       ORDER BY CASE status WHEN 'blocked' THEN 0 ELSE 1 END, cancelled_date DESC, id DESC`
    )
    .all(...params) as unknown as DbBlacklistRow[];

  const mapped = rows.map(mapBlacklistRow);
  const search = (filters?.search ?? '').trim().toLowerCase();
  const status = filters?.status ?? 'all';

  return mapped.filter((entry) => {
    if (status !== 'all' && entry.status !== status) return false;
    if (search) {
      const hay = `${entry.volunteerName} ${entry.idNumber} ${entry.agencyName} ${entry.opportunityOrEntityName} ${entry.reason}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });
}

export function adminUpdateBlacklistEntry(
  db: DatabaseSync,
  id: number,
  payload: {
    action: 'unblock' | 'keep' | 'edit';
    reason?: string;
    adminNotes?: string;
    opportunityOrEntityName?: string;
    agencyName?: string;
  },
  actor: AuthUser
): BlacklistEntry | { error: string; status: number } {
  const existing = getBlacklistEntryById(db, id);
  if (!existing) {
    return { error: 'سجل الحظر المطلوب غير موجود.', status: 404 };
  }

  const nowIso = new Date().toISOString();
  const nextReason =
    payload.reason !== undefined && payload.reason.trim().length >= 3
      ? payload.reason.trim()
      : existing.reason;
  const nextAdminNotes =
    payload.adminNotes !== undefined ? payload.adminNotes.trim() : existing.adminNotes;
  const nextOppOrEntity =
    payload.opportunityOrEntityName !== undefined && payload.opportunityOrEntityName.trim()
      ? payload.opportunityOrEntityName.trim()
      : existing.opportunityOrEntityName;
  const nextAgencyName =
    payload.agencyName !== undefined && payload.agencyName.trim()
      ? payload.agencyName.trim()
      : existing.agencyName;

  const nextStatus: BlacklistStatus =
    payload.action === 'unblock'
      ? 'unblocked'
      : payload.action === 'keep'
        ? 'blocked'
        : existing.status;

  db.prepare(
    `UPDATE volunteer_blacklist SET
      agency_name = ?, opportunity_or_entity_name = ?, reason = ?, status = ?,
      admin_decision_by = ?, admin_decision_at = ?, admin_notes = ?,
      updated_at = ?
     WHERE id = ?`
  ).run(
    nextAgencyName,
    nextOppOrEntity,
    nextReason,
    nextStatus,
    actor.username,
    nowIso,
    nextAdminNotes,
    nowIso,
    id
  );

  const actionVerb =
    payload.action === 'unblock'
      ? 'فك الحظر / تحرير القيد'
      : payload.action === 'keep'
        ? 'تثبيت وإبقاء الحظر'
        : 'تعديل بيانات سجل الحظر';

  insertVolunteerAudit(db, {
    entityType: 'blacklist',
    entityId: id,
    referenceCode: `BLK-${id}`,
    action: payload.action === 'unblock' ? 'unblocked' : 'updated',
    performedByUsername: actor.username,
    summary: `${actionVerb} للمتطوع ${existing.volunteerName} (${existing.idNumber}) — ${nextReason}`,
    mosque: existing.mosque,
  });

  return getBlacklistEntryById(db, id)!;
}

interface DbPermitCancellationRow {
  id: number;
  agency_name: string;
  mosque: MosqueType;
  opportunity_id: number | null;
  opportunity_or_entity_name: string;
  volunteers_json: string;
  reason: string;
  status: PermitCancellationStatus;
  blacklist_applied: number;
  return_notes: string;
  returned_by_user_id: number | null;
  returned_by_username: string;
  returned_at: string;
  requested_by_user_id: number;
  requested_by_username: string;
  requested_at: string;
  executed_by_user_id: number | null;
  executed_by_username: string;
  executed_at: string;
  execution_note: string;
}

function mapPermitCancellationRow(row: DbPermitCancellationRow): PermitCancellationRequest {
  let volunteers: PermitCancellationVolunteerItem[] = [];
  try {
    const parsed = JSON.parse(row.volunteers_json);
    if (Array.isArray(parsed)) {
      volunteers = parsed
        .filter((item) => item && typeof item === 'object')
        .map((item) => ({
          volunteerName: String(item.volunteerName ?? item.fullName ?? ''),
          idNumber: String(item.idNumber ?? ''),
        }));
    }
  } catch {
    volunteers = [];
  }

  return {
    id: row.id,
    agencyName: row.agency_name,
    mosque: row.mosque,
    opportunityId: row.opportunity_id,
    opportunityOrEntityName: row.opportunity_or_entity_name,
    volunteers,
    reason: row.reason,
    status: row.status,
    blacklistApplied: Number(row.blacklist_applied) !== 0,
    returnNotes: row.return_notes ?? '',
    returnedByUserId: row.returned_by_user_id ?? null,
    returnedByUsername: row.returned_by_username ?? '',
    returnedAt: row.returned_at ?? '',
    requestedByUserId: row.requested_by_user_id,
    requestedByUsername: row.requested_by_username,
    requestedAt: row.requested_at,
    executedByUserId: row.executed_by_user_id,
    executedByUsername: row.executed_by_username,
    executedAt: row.executed_at,
    executionNote: row.execution_note,
  };
}

export function listPermitCancellations(
  db: DatabaseSync,
  actor?: Pick<AuthUser, 'role' | 'mosqueScope' | 'agencyName'>
): PermitCancellationRequest[] {
  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (actor && !(actor.role === 'admin' && actor.mosqueScope === 'all')) {
    if (actor.mosqueScope !== 'all') {
      clauses.push('mosque = ?');
      params.push(actor.mosqueScope);
    }
    if (actor.role === 'agency') {
      clauses.push('TRIM(agency_name) = ?');
      params.push((actor.agencyName ?? '').trim());
    }
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT * FROM permit_cancellation_requests ${whereSql}
       ORDER BY CASE status WHEN 'pending_execution' THEN 0 WHEN 'returned' THEN 1 ELSE 2 END, requested_at DESC, id DESC`
    )
    .all(...params) as unknown as DbPermitCancellationRow[];

  return rows.map(mapPermitCancellationRow);
}

export function getPermitCancellationById(
  db: DatabaseSync,
  id: number
): PermitCancellationRequest | null {
  const row = db
    .prepare('SELECT * FROM permit_cancellation_requests WHERE id = ?')
    .get(id) as DbPermitCancellationRow | undefined;
  return row ? mapPermitCancellationRow(row) : null;
}

export function createPermitCancellationRequest(
  db: DatabaseSync,
  input: PermitCancellationFormInput,
  actor: AuthUser
): PermitCancellationRequest | { error: string; status: number } {
  const opp = input.opportunityId ? getOpportunityById(db, input.opportunityId) : null;
  if (input.opportunityId && !opp) {
    return { error: 'الفرصة التطوعية المحددة غير موجودة.', status: 404 };
  }

  const resolvedMosque: MosqueType =
    opp?.mosque ??
    input.mosque ??
    (actor.mosqueScope !== 'all' ? (actor.mosqueScope as MosqueType) : 'المسجد الحرام');
  const resolvedOppOrEntity =
    input.opportunityOrEntityName.trim() || opp?.title || input.agencyName;
  const nowIso = new Date().toISOString();

  const res = db
    .prepare(
      `INSERT INTO permit_cancellation_requests (
        agency_name, mosque, opportunity_id, opportunity_or_entity_name,
        volunteers_json, reason, status, blacklist_applied, return_notes,
        returned_by_user_id, returned_by_username, returned_at,
        requested_by_user_id, requested_by_username, requested_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'pending_execution', 0, '', NULL, '', '', ?, ?, ?)`
    )
    .run(
      input.agencyName,
      resolvedMosque,
      input.opportunityId ?? null,
      resolvedOppOrEntity,
      JSON.stringify(input.volunteers),
      input.reason,
      actor.id,
      actor.username,
      nowIso
    );

  const newId = Number(res.lastInsertRowid);
  insertVolunteerAudit(db, {
    entityType: 'permit_cancellation',
    entityId: newId,
    referenceCode: `PRM-${newId}`,
    action: 'created',
    performedByUsername: actor.username,
    summary: `طلب إلغاء تصريح (${input.volunteers.length}) متطوعاً من "${input.agencyName}" — السبب: ${input.reason}`,
    mosque: resolvedMosque,
  });

  return getPermitCancellationById(db, newId)!;
}

export function executePermitCancellationRequest(
  db: DatabaseSync,
  id: number,
  options: string | { executionNotes?: string; addToBlacklist?: boolean },
  actor: AuthUser
):
  | { request: PermitCancellationRequest; addedBlacklistEntries: BlacklistEntry[] }
  | { error: string; status: number } {
  const existing = getPermitCancellationById(db, id);
  if (!existing) {
    return { error: 'طلب إلغاء التصريح غير موجود.', status: 404 };
  }
  if (existing.status === 'executed') {
    return { error: 'تم تنفيذ طلب إلغاء التصريح هذا مسبقاً.', status: 400 };
  }
  if (existing.status === 'returned') {
    return {
      error: 'هذا الطلب مُعاد للوكالة للمراجعة والتعديل ولا يمكن تنفيذه قبل إعادة إرساله.',
      status: 400,
    };
  }

  const parsedOptions =
    typeof options === 'string'
      ? { executionNotes: options, addToBlacklist: true }
      : {
          executionNotes: options?.executionNotes ?? '',
          addToBlacklist: options?.addToBlacklist !== false,
        };

  const nowIso = new Date().toISOString();
  const cleanNotes = parsedOptions.executionNotes.trim();
  const addToBlacklist = parsedOptions.addToBlacklist;
  const addedBlacklistEntries: BlacklistEntry[] = [];

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `UPDATE permit_cancellation_requests SET
        status = 'executed',
        blacklist_applied = ?,
        executed_by_user_id = ?,
        executed_by_username = ?,
        executed_at = ?,
        execution_note = ?
       WHERE id = ?`
    ).run(addToBlacklist ? 1 : 0, actor.id, actor.username, nowIso, cleanNotes, id);

    const findBlacklistByIdNum = db.prepare(
      'SELECT id FROM volunteer_blacklist WHERE id_number = ?'
    );
    const updateBlacklistStmt = db.prepare(`
      UPDATE volunteer_blacklist SET
        volunteer_name = ?, agency_name = ?, opportunity_or_entity_name = ?,
        cancelled_date = ?, reason = ?, mosque = ?, status = 'blocked',
        source_cancellation_id = ?, admin_decision_by = '', admin_decision_at = '',
        admin_notes = CASE WHEN ? <> '' THEN ? ELSE admin_notes END,
        updated_at = ?
      WHERE id = ?
    `);
    const insertBlacklistStmt = db.prepare(`
      INSERT INTO volunteer_blacklist (
        volunteer_name, id_number, agency_name, opportunity_or_entity_name,
        cancelled_date, reason, mosque, status, source_cancellation_id,
        admin_decision_by, admin_decision_at, admin_notes,
        created_by_username, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'blocked', ?, '', '', ?, ?, ?, ?)
    `);

    for (const vol of existing.volunteers) {
      const normId = normalizeStrictTenDigitId(vol.idNumber);
      const cancelledDate = (existing.requestedAt || nowIso).slice(0, 10) || getTodayIsoDate();
      if (existing.opportunityId) {
        const rejectionNote = addToBlacklist
          ? `تم إلغاء التصريح وإدراج المتطوع بقائمة الحظر: ${existing.reason}`
          : `تم إلغاء التصريح فقط (دون إدراج بقائمة الحظر): ${existing.reason}`;
        db.prepare(
          `UPDATE opportunity_applicants SET
            screening_status = 'rejected',
            screening_notes = ?,
            screened_by_username = ?,
            screened_at = ?
           WHERE opportunity_id = ? AND id_number = ?`
        ).run(
          rejectionNote.slice(0, 300),
          actor.username,
          nowIso,
          existing.opportunityId,
          normId
        );
      }

      if (addToBlacklist) {
        const existingBl = findBlacklistByIdNum.get(normId) as { id: number } | undefined;
        let blId: number;
        if (existingBl) {
          updateBlacklistStmt.run(
            vol.volunteerName,
            existing.agencyName,
            existing.opportunityOrEntityName,
            cancelledDate,
            existing.reason,
            existing.mosque,
            existing.id,
            cleanNotes,
            cleanNotes,
            nowIso,
            existingBl.id
          );
          blId = existingBl.id;
        } else {
          const blRes = insertBlacklistStmt.run(
            vol.volunteerName,
            normId,
            existing.agencyName,
            existing.opportunityOrEntityName,
            cancelledDate,
            existing.reason,
            existing.mosque,
            existing.id,
            cleanNotes,
            actor.username,
            nowIso,
            nowIso
          );
          blId = Number(blRes.lastInsertRowid);
        }

        const entry = getBlacklistEntryById(db, blId);
        if (entry) addedBlacklistEntries.push(entry);

        insertVolunteerAudit(db, {
          entityType: 'blacklist',
          entityId: blId,
          referenceCode: `BLK-${blId}`,
          action: 'blocked',
          performedByUsername: actor.username,
          summary: `إدراج المتطوع ${vol.volunteerName} (${normId}) في سجل الملغى تصاريحهم وقائمة الحظر بناءً على طلب ${existing.agencyName}`,
          mosque: existing.mosque,
        });
      }
    }

    insertVolunteerAudit(db, {
      entityType: 'permit_cancellation',
      entityId: id,
      referenceCode: `PRM-${id}`,
      action: 'executed',
      performedByUsername: actor.username,
      summary: addToBlacklist
        ? `تنفيذ إلغاء التصريح الفوري والإدراج بقائمة الحظر لعدد (${existing.volunteers.length}) متطوعاً بناءً على طلب "${existing.agencyName}"`
        : `تنفيذ إلغاء التصريح الفوري فقط (بدون إدراج في قائمة الحظر) لعدد (${existing.volunteers.length}) متطوعاً بناءً على طلب "${existing.agencyName}"`,
      mosque: existing.mosque,
    });

    db.exec('COMMIT');
    return {
      request: getPermitCancellationById(db, id)!,
      addedBlacklistEntries,
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function returnPermitCancellationRequest(
  db: DatabaseSync,
  id: number,
  returnNotes: string,
  actor: AuthUser
): PermitCancellationRequest | { error: string; status: number } {
  const existing = getPermitCancellationById(db, id);
  if (!existing) {
    return { error: 'طلب إلغاء التصريح غير موجود.', status: 404 };
  }
  if (existing.status === 'executed') {
    return { error: 'لا يمكن إعادة طلب إلغاء تصريح تم تنفيذه مسبقاً.', status: 400 };
  }
  if (existing.status === 'returned') {
    return { error: 'الطلب مُعاد للوكالة مسبقاً وبانتظار التعديل وإعادة الإرسال.', status: 400 };
  }

  const cleanNotes = returnNotes.trim();
  const nowIso = new Date().toISOString();

  db.prepare(
    `UPDATE permit_cancellation_requests SET
      status = 'returned',
      return_notes = ?,
      returned_by_user_id = ?,
      returned_by_username = ?,
      returned_at = ?
     WHERE id = ?`
  ).run(cleanNotes, actor.id, actor.username, nowIso, id);

  insertVolunteerAudit(db, {
    entityType: 'permit_cancellation',
    entityId: id,
    referenceCode: `PRM-${id}`,
    action: 'reviewed',
    performedByUsername: actor.username,
    summary: `إعادة طلب إلغاء التصريح (#${id}) إلى "${existing.agencyName}" للمراجعة — الملاحظات: ${cleanNotes}`,
    mosque: existing.mosque,
  });

  return getPermitCancellationById(db, id)!;
}

export function resubmitPermitCancellationRequest(
  db: DatabaseSync,
  id: number,
  input: PermitCancellationFormInput,
  actor: AuthUser
): PermitCancellationRequest | { error: string; status: number } {
  const existing = getPermitCancellationById(db, id);
  if (!existing) {
    return { error: 'طلب إلغاء التصريح غير موجود.', status: 404 };
  }
  if (existing.status !== 'returned') {
    return { error: 'يمكن تعديل وإعادة إرسال الطلبات المعادة للوكالة فقط.', status: 400 };
  }

  const opp = input.opportunityId ? getOpportunityById(db, input.opportunityId) : null;
  if (input.opportunityId && !opp) {
    return { error: 'الفرصة التطوعية المحددة غير موجودة.', status: 404 };
  }

  const resolvedMosque: MosqueType =
    opp?.mosque ??
    input.mosque ??
    existing.mosque;
  const resolvedOppOrEntity =
    input.opportunityOrEntityName.trim() || opp?.title || input.agencyName;
  const nowIso = new Date().toISOString();

  db.prepare(
    `UPDATE permit_cancellation_requests SET
      agency_name = ?,
      mosque = ?,
      opportunity_id = ?,
      opportunity_or_entity_name = ?,
      volunteers_json = ?,
      reason = ?,
      status = 'pending_execution',
      blacklist_applied = 0,
      return_notes = '',
      returned_by_user_id = NULL,
      returned_by_username = '',
      returned_at = '',
      requested_by_user_id = ?,
      requested_by_username = ?,
      requested_at = ?
     WHERE id = ?`
  ).run(
    input.agencyName,
    resolvedMosque,
    input.opportunityId ?? null,
    resolvedOppOrEntity,
    JSON.stringify(input.volunteers),
    input.reason,
    actor.id,
    actor.username,
    nowIso,
    id
  );

  insertVolunteerAudit(db, {
    entityType: 'permit_cancellation',
    entityId: id,
    referenceCode: `PRM-${id}`,
    action: 'updated',
    performedByUsername: actor.username,
    summary: `تعديل وإعادة إرسال طلب إلغاء التصريح (#${id}) من "${input.agencyName}" (${input.volunteers.length} متطوعاً) — السبب: ${input.reason}`,
    mosque: resolvedMosque,
  });

  return getPermitCancellationById(db, id)!;
}

