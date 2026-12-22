import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { EN_TO_AR_NATIONALITY } from '../lib/nationalities.ts';
import {
  buildAuditSummary,
  normalizeIdNumber,
  redactForeignCreatorForViewer,
  sanitizeUpsertResponseForViewer,
} from '../lib/registry.ts';
import { ensureVolunteerSchemaAndSeed, insertVolunteerAudit } from './volunteerDb.ts';
import {
  normalizeScopeForRole,
  parseDelegatedPermissions,
  serializeDelegatedPermissions,
} from '../lib/screening.ts';
import { validateBootstrapAdminEnv, validatePasswordPolicy } from '../lib/password.ts';
import type {
  AdminUserView,
  AuthUser,
  DelegatedPermission,
  IdFormInput,
  IdRecord,
  IdRecordAuditEntry,
  MosqueScope,
  MosqueType,
  UpsertRecordResponse,
  UserRole,
  UserStatus,
} from '../lib/types.ts';

export const SESSION_IDLE_MS = 8 * 60 * 60 * 1000;
export const SESSION_MAX_MS = 24 * 60 * 60 * 1000;

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

export function resolveDataDir(
  env: Record<string, string | undefined> = process.env
): string {
  const configured = env.DATA_DIR?.trim();
  return path.resolve(process.cwd(), configured || 'data');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

const DUMMY_PASSWORD_HASH = hashPassword(crypto.randomBytes(24).toString('hex'));

let dbInstance: DatabaseSync | null = null;

export function setDbForTests(db: DatabaseSync | null): void {
  dbInstance = db;
}

export function initializeDatabaseSchema(
  db: DatabaseSync,
  env: Record<string, string | undefined> = process.env
): { skipped: true } | { created: true; username: string } | { error: string } {
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'supervisor', 'operator', 'agency')),
      mosque_scope TEXT NOT NULL DEFAULT 'all' CHECK(mosque_scope IN ('all', 'المسجد الحرام', 'المسجد النبوي')),
      agency_name TEXT NOT NULL DEFAULT '',
      delegated_permissions TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'disabled')),
      must_change_password INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      last_login_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      max_expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS id_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      id_number TEXT NOT NULL UNIQUE,
      start_date TEXT NOT NULL,
      expiration_date TEXT NOT NULL,
      nationality TEXT NOT NULL,
      date_of_birth TEXT NOT NULL,
      created_by_user_id INTEGER NOT NULL REFERENCES users(id),
      created_by_username TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_by_user_id INTEGER NOT NULL REFERENCES users(id),
      updated_by_username TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      update_count INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS id_record_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      record_id INTEGER NOT NULL REFERENCES id_records(id) ON DELETE CASCADE,
      id_number TEXT NOT NULL,
      action TEXT NOT NULL CHECK(action IN ('created', 'updated')),
      performed_by_user_id INTEGER NOT NULL,
      performed_by_username TEXT NOT NULL,
      performed_at TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      start_date TEXT NOT NULL,
      expiration_date TEXT NOT NULL,
      nationality TEXT NOT NULL,
      date_of_birth TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_id_records_id_number ON id_records(id_number);
    CREATE INDEX IF NOT EXISTS idx_id_records_updated_at ON id_records(updated_at);
    CREATE INDEX IF NOT EXISTS idx_audit_record_id ON id_record_audit_logs(record_id);
  `);

  ensureUsersRoleAndScopeMigration(db);
  ensureSessionsTableMigration(db);
  deleteExpiredSessions(db);
  ensureAuditSummaryMigration(db);
  const bootstrapResult = bootstrapFirstAdminIfEmpty(db, env);
  if ('error' in bootstrapResult) {
    return bootstrapResult;
  }
  ensureVolunteerSchemaAndSeed(db);
  return bootstrapResult;
}

function ensureSessionsTableMigration(db: DatabaseSync): void {
  const sessionCols = db.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>;
  const hasTokenHash = sessionCols.some((c) => c.name === 'token_hash');
  const hasMaxExpires = sessionCols.some((c) => c.name === 'max_expires_at');

  if (!hasTokenHash || !hasMaxExpires) {
    db.exec('DROP TABLE IF EXISTS sessions;');
    db.exec(`
      CREATE TABLE sessions (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        max_expires_at TEXT NOT NULL
      );
    `);
  }

  db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);');
}

export function deleteExpiredSessions(
  dbOverride?: DatabaseSync,
  nowMs: number = Date.now()
): number {
  const db = dbOverride ?? getDb();
  const nowIso = new Date(nowMs).toISOString();
  const res = db
    .prepare('DELETE FROM sessions WHERE expires_at <= ? OR max_expires_at <= ?')
    .run(nowIso, nowIso);
  return Number(res.changes);
}

function scopeToAuditMosque(scope?: MosqueScope | string): MosqueType | '' {
  return scope === 'المسجد الحرام' || scope === 'المسجد النبوي' ? scope : '';
}

export function recordAuthAuditEvent(
  event: 'login_success' | 'login_failed' | 'lockout',
  username: string,
  ip?: string,
  reason?: string
): void {
  const db = getDb();
  const normalized = username.trim().toLowerCase() || 'unknown';
  const userRow = db
    .prepare('SELECT id, username, mosque_scope FROM users WHERE username = ?')
    .get(normalized) as
    | { id: number; username: string; mosque_scope: MosqueScope }
    | undefined;

  const refUsername = userRow?.username ?? normalized;
  const ipSuffix = ip ? ` (IP: ${ip})` : '';
  const reasonSuffix = reason ? ` — ${reason}` : '';

  let summary = '';
  if (event === 'login_success') {
    summary = `تم تسجيل الدخول بنجاح للحساب "${refUsername}"${ipSuffix}.`;
  } else if (event === 'lockout') {
    summary = `تم قفل محاولات تسجيل الدخول مؤقتاً للحساب "${refUsername}" لمدة 15 دقيقة بعد تجاوز الحد المسموح${ipSuffix}.`;
  } else {
    summary = `محاولة تسجيل دخول فاشلة للحساب "${refUsername}"${ipSuffix}${reasonSuffix}.`;
  }

  insertVolunteerAudit(db, {
    entityType: 'user',
    entityId: userRow?.id ?? 0,
    referenceCode: refUsername,
    action: event,
    performedByUsername: refUsername,
    summary,
    mosque: scopeToAuditMosque(userRow?.mosque_scope),
  });
}

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  const dataDir = resolveDataDir();
  const dbPath = path.join(dataDir, 'registry.db');

  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');

  const initResult = initializeDatabaseSchema(db, process.env);
  if ('error' in initResult) {
    console.error(`[bootstrap] ${initResult.error}`);
    db.close();
    process.exit(1);
  }

  dbInstance = db;
  return db;
}

export function closeDb(): void {
  if (!dbInstance) return;
  try {
    dbInstance.close();
  } catch (err) {
    console.error('Error closing SQLite database:', err);
  } finally {
    dbInstance = null;
  }
}

function ensureUsersRoleAndScopeMigration(db: DatabaseSync): void {
  const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  const tableRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'")
    .get() as { sql?: string } | undefined;
  const sqlDef = tableRow?.sql ?? '';

  const hasScopeCol = userCols.some((c) => c.name === 'mosque_scope');
  const hasAgencyCol = userCols.some((c) => c.name === 'agency_name');
  const hasDelegatedCol = userCols.some((c) => c.name === 'delegated_permissions');
  const hasMustChangeCol = userCols.some((c) => c.name === 'must_change_password');
  const hasSupervisorCheck = sqlDef.includes("'supervisor'");
  const hasAgencyRoleCheck = sqlDef.includes("'agency'");

  if (
    !hasScopeCol ||
    !hasAgencyCol ||
    !hasDelegatedCol ||
    !hasSupervisorCheck ||
    !hasAgencyRoleCheck
  ) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE users_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          username TEXT NOT NULL UNIQUE COLLATE NOCASE,
          full_name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK(role IN ('admin', 'supervisor', 'operator', 'agency')),
          mosque_scope TEXT NOT NULL DEFAULT 'all' CHECK(mosque_scope IN ('all', 'المسجد الحرام', 'المسجد النبوي')),
          agency_name TEXT NOT NULL DEFAULT '',
          delegated_permissions TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'disabled')),
          must_change_password INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          last_login_at TEXT
        );
      `);
      const agencyExpr = hasAgencyCol ? "COALESCE(agency_name, '')" : "''";
      const delegatedExpr = hasDelegatedCol ? "COALESCE(delegated_permissions, '')" : "''";
      const mustChangeExpr = hasMustChangeCol ? 'COALESCE(must_change_password, 0)' : '0';
      const scopeExpr = hasScopeCol
        ? "COALESCE(mosque_scope, CASE WHEN role = 'admin' THEN 'all' ELSE 'المسجد الحرام' END)"
        : "CASE WHEN role = 'admin' THEN 'all' ELSE 'المسجد الحرام' END";

      db.exec(`
        INSERT INTO users_new (id, username, full_name, password_hash, role, mosque_scope, agency_name, delegated_permissions, status, must_change_password, created_at, last_login_at)
        SELECT id, username, full_name, password_hash, role, ${scopeExpr}, ${agencyExpr}, ${delegatedExpr}, status, ${mustChangeExpr}, created_at, last_login_at
        FROM users;
      `);
      db.exec('DROP TABLE users;');
      db.exec('ALTER TABLE users_new RENAME TO users;');
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  } else if (!hasMustChangeCol) {
    db.exec('ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;');
  }
}

export function bootstrapFirstAdminIfEmpty(
  db: DatabaseSync,
  env: Record<string, string | undefined> = process.env
): { skipped: true } | { created: true; username: string } | { error: string } {
  const countRow = db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number };
  if (countRow.count > 0) {
    return { skipped: true };
  }

  const check = validateBootstrapAdminEnv(
    env.BOOTSTRAP_ADMIN_USERNAME,
    env.BOOTSTRAP_ADMIN_PASSWORD
  );
  if (!check.valid) {
    return { error: check.error };
  }

  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (
       username, full_name, password_hash, role, mosque_scope,
       agency_name, delegated_permissions, status, must_change_password, created_at
     ) VALUES (?, ?, ?, 'admin', 'all', ?, 'none', 'active', 1, ?)`
  ).run(
    check.username,
    'مدير النظام',
    hashPassword(check.password),
    'الإدارة العامة للعمل التطوعي',
    nowIso
  );

  console.info(`[bootstrap] Created initial admin account "${check.username}".`);
  return { created: true, username: check.username };
}

function ensureAuditSummaryMigration(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(id_record_audit_logs)').all() as Array<{
    name: string;
  }>;
  if (!columns.some((col) => col.name === 'summary')) {
    db.exec("ALTER TABLE id_record_audit_logs ADD COLUMN summary TEXT NOT NULL DEFAULT ''");
  }

  // Translate legacy English nationalities in id_records and id_record_audit_logs
  const updateRecordNat = db.prepare('UPDATE id_records SET nationality = ? WHERE nationality = ?');
  const updateAuditNat = db.prepare(
    'UPDATE id_record_audit_logs SET nationality = ? WHERE nationality = ?'
  );
  for (const [enNat, arNat] of Object.entries(EN_TO_AR_NATIONALITY)) {
    updateRecordNat.run(arNat, enNat);
    updateAuditNat.run(arNat, enNat);
  }

  const rowsNeedingBackfill = db
    .prepare(
      `SELECT id, record_id, id_number, action, performed_by_username, performed_at,
              start_date, expiration_date, nationality, date_of_birth, summary
       FROM id_record_audit_logs
       ORDER BY record_id ASC, performed_at ASC, id ASC`
    )
    .all() as Array<{
    id: number;
    record_id: number;
    id_number: string;
    action: 'created' | 'updated';
    performed_by_username: string;
    performed_at: string;
    start_date: string;
    expiration_date: string;
    nationality: string;
    date_of_birth: string;
    summary: string;
  }>;

  const prevByRecord = new Map<
    number,
    { nationality: string; dateOfBirth: string; startDate: string; expirationDate: string }
  >();
  const updateStmt = db.prepare('UPDATE id_record_audit_logs SET summary = ? WHERE id = ?');

  for (const row of rowsNeedingBackfill) {
    const current = {
      nationality: row.nationality,
      dateOfBirth: row.date_of_birth,
      startDate: row.start_date,
      expirationDate: row.expiration_date,
    };
    const previous = prevByRecord.get(row.record_id) ?? null;
    if (!row.summary || row.summary.startsWith('Record ID ')) {
      const summary = buildAuditSummary({
        action: row.action,
        idNumber: row.id_number,
        username: row.performed_by_username,
        timestampIso: row.performed_at,
        next: current,
        previous,
      });
      updateStmt.run(summary, row.id);
    }
    prevByRecord.set(row.record_id, current);
  }
}

interface DbRecordRow {
  id: number;
  id_number: string;
  start_date: string;
  expiration_date: string;
  nationality: string;
  date_of_birth: string;
  created_by_user_id: number;
  created_by_username: string;
  created_at: string;
  updated_by_user_id: number;
  updated_by_username: string;
  updated_at: string;
  update_count: number;
}

function mapRecordRow(row: DbRecordRow): IdRecord {
  return {
    id: row.id,
    idNumber: row.id_number,
    startDate: row.start_date,
    expirationDate: row.expiration_date,
    nationality: row.nationality,
    dateOfBirth: row.date_of_birth,
    createdByUserId: row.created_by_user_id,
    createdByUsername: row.created_by_username,
    createdAt: row.created_at,
    updatedByUserId: row.updated_by_user_id,
    updatedByUsername: row.updated_by_username,
    updatedAt: row.updated_at,
    updateCount: row.update_count,
  };
}

export function authenticateUser(
  username: string,
  password: string,
  nowMs: number = Date.now()
):
  | { user: AuthUser; token: string; mustChangePassword: boolean }
  | { error: string; status: number } {
  const db = getDb();
  const row = db
    .prepare(
      'SELECT id, username, full_name, role, mosque_scope, status, agency_name, delegated_permissions, must_change_password, password_hash FROM users WHERE username = ?'
    )
    .get(username.trim()) as
    | {
        id: number;
        username: string;
        full_name: string;
        password_hash: string;
        role: UserRole;
        mosque_scope: MosqueScope;
        status: UserStatus;
        agency_name?: string;
        delegated_permissions?: string;
        must_change_password?: number;
      }
    | undefined;

  const passwordMatches = verifyPassword(password, row ? row.password_hash : DUMMY_PASSWORD_HASH);
  if (!row || !passwordMatches) {
    return { error: 'اسم المستخدم أو كلمة المرور غير صحيحة.', status: 401 };
  }

  if (row.status !== 'active') {
    return {
      error: 'تم تعطيل حساب المستخدم هذا من قبل مدير النظام.',
      status: 403,
    };
  }

  const nowIso = new Date(nowMs).toISOString();
  const expiresIso = new Date(nowMs + SESSION_IDLE_MS).toISOString();
  const maxExpiresIso = new Date(nowMs + SESSION_MAX_MS).toISOString();
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(token);

  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, created_at, expires_at, max_expires_at) VALUES (?, ?, ?, ?, ?)'
  ).run(tokenHash, row.id, nowIso, expiresIso, maxExpiresIso);
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso, row.id);

  const mustChangePassword = Boolean(row.must_change_password);
  return {
    token,
    mustChangePassword,
    user: {
      id: row.id,
      username: row.username,
      fullName: row.full_name,
      role: row.role,
      mosqueScope: row.mosque_scope ?? 'all',
      status: row.status,
      agencyName: row.agency_name ?? '',
      delegatedPermissions:
        row.role === 'operator' ? parseDelegatedPermissions(row.delegated_permissions) : [],
      mustChangePassword,
    },
  };
}

export function getUserBySessionToken(token: string, nowMs: number = Date.now()): AuthUser | null {
  if (!token) return null;
  const db = getDb();
  const tokenHash = hashSessionToken(token);
  const nowIso = new Date(nowMs).toISOString();
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.role, u.mosque_scope, u.status, u.agency_name, u.delegated_permissions, u.must_change_password, s.expires_at, s.max_expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as
    | {
        id: number;
        username: string;
        full_name: string;
        role: UserRole;
        mosque_scope: MosqueScope;
        status: UserStatus;
        agency_name?: string;
        delegated_permissions?: string;
        must_change_password?: number;
        expires_at: string;
        max_expires_at: string;
      }
    | undefined;

  if (!row) return null;
  if (row.expires_at <= nowIso || row.max_expires_at <= nowIso || row.status !== 'active') {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }

  const maxMs = Date.parse(row.max_expires_at);
  const slidingMs = Number.isFinite(maxMs)
    ? Math.min(nowMs + SESSION_IDLE_MS, maxMs)
    : nowMs + SESSION_IDLE_MS;
  const nextExpiresIso = new Date(slidingMs).toISOString();
  if (nextExpiresIso > row.expires_at) {
    db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(
      nextExpiresIso,
      tokenHash
    );
  }

  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    role: row.role,
    mosqueScope: row.mosque_scope ?? 'all',
    status: row.status,
    agencyName: row.agency_name ?? '',
    delegatedPermissions:
      row.role === 'operator' ? parseDelegatedPermissions(row.delegated_permissions) : [],
    mustChangePassword: Boolean(row.must_change_password),
  };
}

export function deleteSession(token: string): void {
  if (!token) return;
  const db = getDb();
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashSessionToken(token));
}

export function changeUserPassword(
  userId: number,
  currentPassword: string,
  newPassword: string,
  currentToken?: string
): { user: AuthUser } | { error: string; status: number } {
  const db = getDb();
  const row = db
    .prepare(
      'SELECT id, username, full_name, role, mosque_scope, status, agency_name, delegated_permissions, password_hash FROM users WHERE id = ?'
    )
    .get(userId) as
    | {
        id: number;
        username: string;
        full_name: string;
        role: UserRole;
        mosque_scope: MosqueScope;
        status: UserStatus;
        agency_name?: string;
        delegated_permissions?: string;
        password_hash: string;
      }
    | undefined;

  if (!row) {
    return { error: 'المستخدم غير موجود.', status: 404 };
  }
  if (row.status !== 'active') {
    return { error: 'تم تعطيل حساب المستخدم هذا من قبل مدير النظام.', status: 403 };
  }
  if (!verifyPassword(currentPassword, row.password_hash)) {
    return { error: 'كلمة المرور الحالية غير صحيحة.', status: 401 };
  }
  const pwCheck = validatePasswordPolicy(newPassword, row.username);
  if (!pwCheck.valid) {
    return { error: pwCheck.error, status: 400 };
  }
  if (newPassword === currentPassword) {
    return {
      error: 'يجب أن تختلف كلمة المرور الجديدة عن كلمة المرور الحالية.',
      status: 400,
    };
  }

  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(
    hashPassword(newPassword),
    userId
  );

  if (currentToken) {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(
      userId,
      hashSessionToken(currentToken)
    );
  } else {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }

  insertVolunteerAudit(db, {
    entityType: 'user',
    entityId: row.id,
    referenceCode: row.username,
    action: 'password_changed',
    performedByUsername: row.username,
    summary: `تم تغيير كلمة المرور للحساب "${row.username}" وإنهاء الجلسات الأخرى.`,
    mosque: scopeToAuditMosque(row.mosque_scope),
  });

  return {
    user: {
      id: row.id,
      username: row.username,
      fullName: row.full_name,
      role: row.role,
      mosqueScope: row.mosque_scope ?? 'all',
      status: row.status,
      agencyName: row.agency_name ?? '',
      delegatedPermissions:
        row.role === 'operator' ? parseDelegatedPermissions(row.delegated_permissions) : [],
      mustChangePassword: false,
    },
  };
}

export function findRecordByIdNumber(rawIdNumber: string): IdRecord | null {
  const db = getDb();
  const normalized = normalizeIdNumber(rawIdNumber);
  if (!normalized) return null;
  const row = db
    .prepare('SELECT * FROM id_records WHERE id_number = ?')
    .get(normalized) as DbRecordRow | undefined;
  return row ? mapRecordRow(row) : null;
}

export function upsertIdRecord(input: IdFormInput, actor: AuthUser): UpsertRecordResponse {
  const db = getDb();
  const normalizedId = normalizeIdNumber(input.idNumber);
  const nowIso = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db
      .prepare('SELECT * FROM id_records WHERE id_number = ?')
      .get(normalizedId) as DbRecordRow | undefined;

    if (existing) {
      db.prepare(
        `UPDATE id_records
         SET start_date = ?, expiration_date = ?, nationality = ?, date_of_birth = ?,
             updated_by_user_id = ?, updated_by_username = ?, updated_at = ?,
             update_count = update_count + 1
         WHERE id = ?`
      ).run(
        input.startDate,
        input.expirationDate,
        input.nationality,
        input.dateOfBirth,
        actor.id,
        actor.username,
        nowIso,
        existing.id
      );

      const updateSummary = buildAuditSummary({
        action: 'updated',
        idNumber: normalizedId,
        username: actor.username,
        timestampIso: nowIso,
        next: input,
        previous: {
          nationality: existing.nationality,
          dateOfBirth: existing.date_of_birth,
          startDate: existing.start_date,
          expirationDate: existing.expiration_date,
        },
      });

      db.prepare(
        `INSERT INTO id_record_audit_logs (
          record_id, id_number, action, performed_by_user_id, performed_by_username, performed_at,
          summary, start_date, expiration_date, nationality, date_of_birth
        ) VALUES (?, ?, 'updated', ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        existing.id,
        normalizedId,
        actor.id,
        actor.username,
        nowIso,
        updateSummary,
        input.startDate,
        input.expirationDate,
        input.nationality,
        input.dateOfBirth
      );

      const updatedRow = db
        .prepare('SELECT * FROM id_records WHERE id = ?')
        .get(existing.id) as unknown as DbRecordRow;
      db.exec('COMMIT');

      return sanitizeUpsertResponseForViewer(
        {
          action: 'updated',
          message: `رقم الهوية ${normalizedId} مسجل مسبقاً — تم تحديث بيانات السجل بنجاح.`,
          record: mapRecordRow(updatedRow),
        },
        actor,
        existing.updated_by_user_id
      );
    } else {
      const insertRes = db
        .prepare(
          `INSERT INTO id_records (
            id_number, start_date, expiration_date, nationality, date_of_birth,
            created_by_user_id, created_by_username, created_at,
            updated_by_user_id, updated_by_username, updated_at, update_count
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
        )
        .run(
          normalizedId,
          input.startDate,
          input.expirationDate,
          input.nationality,
          input.dateOfBirth,
          actor.id,
          actor.username,
          nowIso,
          actor.id,
          actor.username,
          nowIso
        );

      const recordId = Number(insertRes.lastInsertRowid);
      const createSummary = buildAuditSummary({
        action: 'created',
        idNumber: normalizedId,
        username: actor.username,
        timestampIso: nowIso,
        next: input,
      });

      db.prepare(
        `INSERT INTO id_record_audit_logs (
          record_id, id_number, action, performed_by_user_id, performed_by_username, performed_at,
          summary, start_date, expiration_date, nationality, date_of_birth
        ) VALUES (?, ?, 'created', ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        recordId,
        normalizedId,
        actor.id,
        actor.username,
        nowIso,
        createSummary,
        input.startDate,
        input.expirationDate,
        input.nationality,
        input.dateOfBirth
      );

      const createdRow = db
        .prepare('SELECT * FROM id_records WHERE id = ?')
        .get(recordId) as unknown as DbRecordRow;
      db.exec('COMMIT');

      return sanitizeUpsertResponseForViewer(
        {
          action: 'created',
          message: `تمت إضافة سجل جديد لرقم الهوية ${normalizedId} بنجاح.`,
          record: mapRecordRow(createdRow),
        },
        actor,
        null
      );
    }
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function listAllRecords(): IdRecord[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM id_records ORDER BY updated_at DESC, id DESC')
    .all() as unknown as DbRecordRow[];
  return rows.map(mapRecordRow);
}

export function listRecordsByUser(viewer: AuthUser): IdRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM id_records
       WHERE updated_by_user_id = ?
       ORDER BY updated_at DESC, id DESC
       LIMIT 25`
    )
    .all(viewer.id) as unknown as DbRecordRow[];
  return rows.map((row) => redactForeignCreatorForViewer(mapRecordRow(row), viewer));
}

export function listAllAuditLogs(): IdRecordAuditEntry[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, record_id, id_number, action, performed_by_username, performed_at,
              summary, start_date, expiration_date, nationality, date_of_birth
       FROM id_record_audit_logs
       ORDER BY performed_at DESC, id DESC`
    )
    .all() as Array<{
    id: number;
    record_id: number;
    id_number: string;
    action: 'created' | 'updated';
    performed_by_username: string;
    performed_at: string;
    summary: string;
    start_date: string;
    expiration_date: string;
    nationality: string;
    date_of_birth: string;
  }>;

  return rows.map((row) => ({
    id: row.id,
    recordId: row.record_id,
    idNumber: row.id_number,
    action: row.action,
    performedByUsername: row.performed_by_username,
    performedAt: row.performed_at,
    summary: row.summary,
    startDate: row.start_date,
    expirationDate: row.expiration_date,
    nationality: row.nationality,
    dateOfBirth: row.date_of_birth,
  }));
}

export function listAuditLogsForRecord(recordId: number): IdRecordAuditEntry[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, record_id, id_number, action, performed_by_username, performed_at,
              summary, start_date, expiration_date, nationality, date_of_birth
       FROM id_record_audit_logs
       WHERE record_id = ?
       ORDER BY performed_at DESC, id DESC`
    )
    .all(recordId) as Array<{
    id: number;
    record_id: number;
    id_number: string;
    action: 'created' | 'updated';
    performed_by_username: string;
    performed_at: string;
    summary: string;
    start_date: string;
    expiration_date: string;
    nationality: string;
    date_of_birth: string;
  }>;

  return rows.map((row) => ({
    id: row.id,
    recordId: row.record_id,
    idNumber: row.id_number,
    action: row.action,
    performedByUsername: row.performed_by_username,
    performedAt: row.performed_at,
    summary: row.summary,
    startDate: row.start_date,
    expirationDate: row.expiration_date,
    nationality: row.nationality,
    dateOfBirth: row.date_of_birth,
  }));
}

export function deleteRecordById(recordId: number): boolean {
  const db = getDb();
  const res = db.prepare('DELETE FROM id_records WHERE id = ?').run(recordId);
  return Number(res.changes) > 0;
}

export function listUsersForAdmin(scopeFilter?: MosqueScope): AdminUserView[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.role, u.mosque_scope, u.status, u.agency_name, u.delegated_permissions, u.must_change_password, u.created_at, u.last_login_at,
        (SELECT COUNT(*) FROM opportunities o WHERE o.created_by_user_id = u.id) AS created_records_count,
        (SELECT COUNT(*) FROM opportunity_participations p WHERE p.recorded_by_user_id = u.id) AS updated_records_count
       FROM users u
       ${scopeFilter && scopeFilter !== 'all' ? 'WHERE u.mosque_scope = ?' : ''}
       ORDER BY u.id ASC`
    )
    .all(...(scopeFilter && scopeFilter !== 'all' ? [scopeFilter] : [])) as Array<{
    id: number;
    username: string;
    full_name: string;
    role: UserRole;
    mosque_scope: MosqueScope;
    status: UserStatus;
    agency_name?: string;
    delegated_permissions?: string;
    must_change_password?: number;
    created_at: string;
    last_login_at: string | null;
    created_records_count: number;
    updated_records_count: number;
  }>;

  return rows.map((row) => ({
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    role: row.role,
    mosqueScope: row.mosque_scope ?? 'all',
    status: row.status,
    agencyName: row.agency_name ?? '',
    delegatedPermissions:
      row.role === 'operator' ? parseDelegatedPermissions(row.delegated_permissions) : [],
    mustChangePassword: Boolean(row.must_change_password),
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
    createdRecordsCount: row.created_records_count,
    updatedRecordsCount: row.updated_records_count,
  }));
}

export function createUserAccount(
  params: {
    username: string;
    fullName: string;
    password: string;
    role: UserRole;
    mosqueScope?: MosqueScope;
    agencyName?: string;
    delegatedPermissions?: DelegatedPermission[];
  },
  actor?: Pick<AuthUser, 'role' | 'mosqueScope'> & { username?: string }
): { user: AdminUserView } | { error: string; status: number } {
  const db = getDb();
  const username = params.username.trim().toLowerCase();
  const fullName = params.fullName.trim();
  const agencyName = (params.agencyName ?? '').trim();

  if (actor && actor.role === 'supervisor') {
    if (params.role !== 'operator') {
      return {
        error: 'يمكن لمشرف الحرم إضافة حسابات موظفي فريقه التابعين له فقط.',
        status: 403,
      };
    }
    if (params.mosqueScope && params.mosqueScope !== actor.mosqueScope) {
      return {
        error: `غير مصرح لك بإنشاء حسابات خارج نطاق (${actor.mosqueScope}).`,
        status: 403,
      };
    }
  }

  if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
    return {
      error:
        'يجب أن يتكون اسم المستخدم من 3 إلى 32 حرفاً باستخدام أحرف إنجليزية صغيرة أو أرقام أو نقطة أو شرطة.',
      status: 400,
    };
  }
  if (fullName.length < 2 || fullName.length > 80) {
    return { error: 'يجب أن يكون الاسم الكامل بين 2 و 80 حرفاً.', status: 400 };
  }
  const passwordCheck = validatePasswordPolicy(params.password, username);
  if (!passwordCheck.valid) {
    return { error: passwordCheck.error, status: 400 };
  }
  if (
    params.role !== 'admin' &&
    params.role !== 'supervisor' &&
    params.role !== 'operator' &&
    params.role !== 'agency'
  ) {
    return { error: 'الدور المحدد غير صالح.', status: 400 };
  }

  const effectiveScopeInput =
    actor?.role === 'supervisor' ? actor.mosqueScope : params.mosqueScope;
  const scopeNorm = normalizeScopeForRole(params.role, effectiveScopeInput);
  if (!scopeNorm.valid) {
    return { error: scopeNorm.error, status: 400 };
  }

  if (params.role === 'agency' && !agencyName) {
    return {
      error: 'يجب تحديد اسم الوكالة المرتبطة عند إنشاء حساب وكالة مستقل.',
      status: 400,
    };
  }

  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (existing) {
    return { error: `اسم المستخدم "${username}" مسجل مسبقاً.`, status: 409 };
  }

  const serializedDelegations =
    params.role === 'operator'
      ? serializeDelegatedPermissions(params.delegatedPermissions ?? [])
      : 'none';

  const nowIso = new Date().toISOString();
  const res = db
    .prepare(
      `INSERT INTO users (username, full_name, password_hash, role, mosque_scope, agency_name, delegated_permissions, status, must_change_password, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'active', 1, ?)`
    )
    .run(
      username,
      fullName,
      hashPassword(params.password),
      params.role,
      scopeNorm.scope,
      agencyName,
      serializedDelegations,
      nowIso
    );

  const newId = Number(res.lastInsertRowid);
  const created = listUsersForAdmin().find((u) => u.id === newId);
  if (!created) {
    return { error: 'تعذر استرجاع بيانات المستخدم المنشأ حديثاً.', status: 500 };
  }

  insertVolunteerAudit(db, {
    entityType: 'user',
    entityId: created.id,
    referenceCode: created.username,
    action: 'created',
    performedByUsername: actor?.username ?? created.username,
    summary: `تم إنشاء حساب المستخدم "${created.username}" بدور (${created.role}) ونطاق (${created.mosqueScope}).`,
    mosque: scopeToAuditMosque(created.mosqueScope),
  });

  return { user: created };
}

export function updateUserAccount(
  targetUserId: number,
  currentAdminId: number,
  updates: {
    fullName?: string;
    role?: UserRole;
    mosqueScope?: MosqueScope;
    agencyName?: string;
    delegatedPermissions?: DelegatedPermission[];
    status?: UserStatus;
    newPassword?: string;
  },
  actor?: Pick<AuthUser, 'id' | 'role' | 'mosqueScope'> & { username?: string }
): { user: AdminUserView } | { error: string; status: number } {
  const db = getDb();
  const target = db
    .prepare(
      'SELECT id, username, full_name, role, mosque_scope, agency_name, delegated_permissions, status FROM users WHERE id = ?'
    )
    .get(targetUserId) as
    | {
        id: number;
        username: string;
        full_name: string;
        role: UserRole;
        mosque_scope: MosqueScope;
        agency_name: string;
        delegated_permissions: string;
        status: UserStatus;
      }
    | undefined;

  if (!target) {
    return { error: 'المستخدم غير موجود.', status: 404 };
  }

  if (actor && actor.role === 'supervisor') {
    if (target.role !== 'operator' || target.mosque_scope !== actor.mosqueScope) {
      return {
        error: 'يمكن لمشرف الحرم إدارة وتفويض موظفي فريقه التابعين لنفس النطاق فقط.',
        status: 403,
      };
    }
    if (updates.role && updates.role !== 'operator') {
      return {
        error: 'غير مصرح لمشرف الحرم بترقية أو تغيير نوع دور الموظف.',
        status: 403,
      };
    }
    if (updates.mosqueScope && updates.mosqueScope !== actor.mosqueScope) {
      return {
        error: 'غير مصرح لمشرف الحرم بنقل الموظف خارج نطاق المسجد المخصص.',
        status: 403,
      };
    }
  }

  if (targetUserId === currentAdminId) {
    if (updates.status === 'disabled') {
      return { error: 'لا يمكنك تعطيل حساب مدير النظام النشط الخاص بك.', status: 400 };
    }
    if (updates.role && updates.role !== 'admin') {
      return { error: 'لا يمكنك تخفيض صلاحيات حساب مدير النظام النشط الخاص بك.', status: 400 };
    }
  }

  const nextFullName =
    updates.fullName !== undefined ? updates.fullName.trim() : target.full_name;
  const nextRole = updates.role ?? target.role;
  const nextStatus = updates.status ?? target.status;
  const nextAgencyName =
    updates.agencyName !== undefined ? updates.agencyName.trim() : target.agency_name;

  if (nextFullName.length < 2 || nextFullName.length > 80) {
    return { error: 'يجب أن يكون الاسم الكامل بين 2 و 80 حرفاً.', status: 400 };
  }
  if (
    nextRole !== 'admin' &&
    nextRole !== 'supervisor' &&
    nextRole !== 'operator' &&
    nextRole !== 'agency'
  ) {
    return { error: 'الدور المحدد غير صالح.', status: 400 };
  }
  if (nextStatus !== 'active' && nextStatus !== 'disabled') {
    return { error: 'الحالة المحددة غير صالحة.', status: 400 };
  }

  const candidateScope =
    updates.mosqueScope ??
    (nextRole !== 'admin' && target.mosque_scope === 'all' ? 'المسجد الحرام' : target.mosque_scope);
  const scopeNorm = normalizeScopeForRole(nextRole, candidateScope);
  if (!scopeNorm.valid) {
    return { error: scopeNorm.error, status: 400 };
  }

  if (nextRole === 'agency' && !nextAgencyName) {
    return {
      error: 'يجب تحديد اسم الوكالة المرتبطة بحساب الوكالة المستقل.',
      status: 400,
    };
  }

  const nextDelegatedPermissions =
    nextRole === 'operator'
      ? updates.delegatedPermissions !== undefined
        ? serializeDelegatedPermissions(updates.delegatedPermissions)
        : target.delegated_permissions || 'none'
      : 'none';

  const hasPasswordReset = updates.newPassword !== undefined && updates.newPassword.length > 0;
  if (hasPasswordReset) {
    const passwordCheck = validatePasswordPolicy(updates.newPassword, target.username);
    if (!passwordCheck.valid) {
      return { error: passwordCheck.error, status: 400 };
    }
    db.prepare(
      'UPDATE users SET full_name = ?, role = ?, mosque_scope = ?, agency_name = ?, delegated_permissions = ?, status = ?, password_hash = ?, must_change_password = 1 WHERE id = ?'
    ).run(
      nextFullName,
      nextRole,
      scopeNorm.scope,
      nextAgencyName,
      nextDelegatedPermissions,
      nextStatus,
      hashPassword(updates.newPassword!),
      targetUserId
    );
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetUserId);
    insertVolunteerAudit(db, {
      entityType: 'user',
      entityId: targetUserId,
      referenceCode: target.username,
      action: 'password_changed',
      performedByUsername: actor?.username ?? target.username,
      summary: `تمت إعادة تعيين كلمة المرور للحساب "${target.username}" وإنهاء جميع جلساته.`,
      mosque: scopeToAuditMosque(scopeNorm.scope),
    });
  } else {
    db.prepare(
      'UPDATE users SET full_name = ?, role = ?, mosque_scope = ?, agency_name = ?, delegated_permissions = ?, status = ? WHERE id = ?'
    ).run(
      nextFullName,
      nextRole,
      scopeNorm.scope,
      nextAgencyName,
      nextDelegatedPermissions,
      nextStatus,
      targetUserId
    );
  }

  if (nextStatus === 'disabled') {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetUserId);
    if (target.status !== 'disabled') {
      insertVolunteerAudit(db, {
        entityType: 'user',
        entityId: targetUserId,
        referenceCode: target.username,
        action: 'disabled',
        performedByUsername: actor?.username ?? target.username,
        summary: `تم تعطيل حساب المستخدم "${target.username}" وإلغاء جلساته النشطة.`,
        mosque: scopeToAuditMosque(scopeNorm.scope),
      });
    }
  }

  const updated = listUsersForAdmin().find((u) => u.id === targetUserId);
  if (!updated) {
    return { error: 'تعذر استرجاع بيانات المستخدم المحدثة.', status: 500 };
  }
  return { user: updated };
}

export function deleteUserAccount(
  targetUserId: number,
  currentAdminId: number
): { ok: true } | { error: string; status: number } {
  if (targetUserId === currentAdminId) {
    return { error: 'لا يمكنك حذف حساب مدير النظام النشط الخاص بك.', status: 400 };
  }
  const db = getDb();
  const oppRef = db
    .prepare(
      'SELECT COUNT(*) AS count FROM opportunities WHERE created_by_user_id = ? OR updated_by_user_id = ?'
    )
    .get(targetUserId, targetUserId) as { count: number };
  const partRef = db
    .prepare('SELECT COUNT(*) AS count FROM opportunity_participations WHERE recorded_by_user_id = ?')
    .get(targetUserId) as { count: number };
  const repRef = db
    .prepare('SELECT COUNT(*) AS count FROM closing_reports WHERE submitted_by_user_id = ?')
    .get(targetUserId) as { count: number };
  const idRef = db
    .prepare(
      'SELECT COUNT(*) AS count FROM id_records WHERE created_by_user_id = ? OR updated_by_user_id = ?'
    )
    .get(targetUserId, targetUserId) as { count: number };

  if (oppRef.count + partRef.count + repRef.count + idRef.count > 0) {
    return {
      error:
        'يمتلك هذا المستخدم سجلات مرتبطة في سجل التدقيق. يرجى تعطيل الحساب بدلاً من حذفه للحفاظ على سلامة السجل.',
      status: 409,
    };
  }

  const res = db.prepare('DELETE FROM users WHERE id = ?').run(targetUserId);
  if (Number(res.changes) === 0) {
    return { error: 'المستخدم غير موجود.', status: 404 };
  }
  return { ok: true };
}
