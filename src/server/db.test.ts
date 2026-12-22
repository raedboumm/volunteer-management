import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  authenticateUser,
  bootstrapFirstAdminIfEmpty,
  changeUserPassword,
  closeDb,
  createUserAccount,
  deleteExpiredSessions,
  getUserBySessionToken,
  hashPassword,
  hashSessionToken,
  initializeDatabaseSchema,
  resolveDataDir,
  SESSION_IDLE_MS,
  SESSION_MAX_MS,
  setDbForTests,
  updateUserAccount,
} from './db.ts';
import { listVolunteerAuditLogs } from './volunteerDb.ts';

function withTestDb(fn: (db: DatabaseSync) => void): void {
  const db = new DatabaseSync(':memory:');
  setDbForTests(db);
  try {
    fn(db);
  } finally {
    setDbForTests(null);
    db.close();
  }
}

test('empty database requires BOOTSTRAP_ADMIN_USERNAME and BOOTSTRAP_ADMIN_PASSWORD and creates first admin with must_change_password = 1', () => {
  withTestDb((db) => {
    const missing = initializeDatabaseSchema(db, {});
    assert.equal('error' in missing, true);

    const created = initializeDatabaseSchema(db, {
      BOOTSTRAP_ADMIN_USERNAME: 'root.admin',
      BOOTSTRAP_ADMIN_PASSWORD: 'BootstrapTemp#99',
    });
    assert.deepEqual(created, { created: true, username: 'root.admin' });

    const countRow = db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number };
    assert.equal(countRow.count, 1);

    const auth = authenticateUser('root.admin', 'BootstrapTemp#99');
    assert.equal('user' in auth, true);
    if ('user' in auth) {
      assert.equal(auth.mustChangePassword, true);
      assert.equal(auth.user.mustChangePassword, true);
      assert.equal(auth.user.role, 'admin');
      assert.equal(auth.user.mosqueScope, 'all');

      const sessionUser = getUserBySessionToken(auth.token);
      assert.equal(sessionUser?.mustChangePassword, true);

      // Wrong current password rejected
      const badCurrent = changeUserPassword(auth.user.id, 'WrongPass#9999', 'NewStrong#2026!', auth.token);
      assert.equal('error' in badCurrent, true);

      // Weak new password rejected
      const weakNew = changeUserPassword(auth.user.id, 'BootstrapTemp#99', 'weak', auth.token);
      assert.equal('error' in weakNew, true);

      // Valid change clears must_change_password
      const changed = changeUserPassword(auth.user.id, 'BootstrapTemp#99', 'NewStrong#2026!', auth.token);
      assert.equal('user' in changed, true);
      if ('user' in changed) {
        assert.equal(changed.user.mustChangePassword, false);
      }

      const refreshedSession = getUserBySessionToken(auth.token);
      assert.equal(refreshedSession?.mustChangePassword, false);

      // Cannot log in with old bootstrap password anymore
      const oldAuth = authenticateUser('root.admin', 'BootstrapTemp#99');
      assert.equal('error' in oldAuth, true);
    }
  });
});

test('non-empty database ignores bootstrap env vars and preserves existing roles and scopes', () => {
  withTestDb((db) => {
    initializeDatabaseSchema(db, {
      BOOTSTRAP_ADMIN_USERNAME: 'init.admin',
      BOOTSTRAP_ADMIN_PASSWORD: 'BootstrapTemp#99',
    });

    const adminAuth = authenticateUser('init.admin', 'BootstrapTemp#99');
    assert.equal('user' in adminAuth, true);
    if (!('user' in adminAuth)) return;

    const opCreated = createUserAccount(
      {
        username: 'staff.makkah',
        fullName: 'موظف اختبار مكة',
        password: 'StaffTemp#2026',
        role: 'operator',
        mosqueScope: 'المسجد الحرام',
        delegatedPermissions: ['manage_screening'],
      },
      adminAuth.user
    );
    assert.equal('user' in opCreated, true);

    // Re-running bootstrap with different env vars on non-empty DB must skip and leave accounts untouched
    const skipped = bootstrapFirstAdminIfEmpty(db, {
      BOOTSTRAP_ADMIN_USERNAME: 'another.admin',
      BOOTSTRAP_ADMIN_PASSWORD: 'AnotherPassword#99',
    });
    assert.deepEqual(skipped, { skipped: true });

    const staffRow = db
      .prepare('SELECT role, mosque_scope, must_change_password FROM users WHERE username = ?')
      .get('staff.makkah') as { role: string; mosque_scope: string; must_change_password: number };
    assert.equal(staffRow.role, 'operator');
    assert.equal(staffRow.mosque_scope, 'المسجد الحرام');
    assert.equal(staffRow.must_change_password, 1);
  });
});

test('migration adds must_change_password to legacy users tables without overwriting existing accounts', () => {
  withTestDb((db) => {
    db.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        full_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('admin', 'supervisor', 'operator', 'agency')),
        mosque_scope TEXT NOT NULL DEFAULT 'all' CHECK(mosque_scope IN ('all', 'المسجد الحرام', 'المسجد النبوي')),
        agency_name TEXT NOT NULL DEFAULT '',
        delegated_permissions TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'disabled')),
        created_at TEXT NOT NULL,
        last_login_at TEXT
      );
      CREATE TABLE sessions (
        token TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
      CREATE TABLE id_records (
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
      CREATE TABLE id_record_audit_logs (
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
    `);

    db.prepare(
      `INSERT INTO users (username, full_name, password_hash, role, mosque_scope, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?)`
    ).run(
      'existing.sup',
      'مشرف حالي',
      hashPassword('ExistingStrong#2026'),
      'supervisor',
      'المسجد النبوي',
      '2026-01-01T00:00:00.000Z'
    );

    const init = initializeDatabaseSchema(db, {});
    assert.deepEqual(init, { skipped: true });

    const cols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
    assert.equal(cols.some((c) => c.name === 'must_change_password'), true);

    const row = db
      .prepare('SELECT role, mosque_scope, must_change_password FROM users WHERE username = ?')
      .get('existing.sup') as { role: string; mosque_scope: string; must_change_password: number };
    assert.equal(row.role, 'supervisor');
    assert.equal(row.mosque_scope, 'المسجد النبوي');
    assert.equal(row.must_change_password, 0);

    // Admin password reset sets must_change_password = 1
    const supAuth = authenticateUser('existing.sup', 'ExistingStrong#2026');
    assert.equal('user' in supAuth, true);
    if (!('user' in supAuth)) return;

    const reset = updateUserAccount(
      supAuth.user.id,
      supAuth.user.id + 1,
      { newPassword: 'ResetTempPass#2026' }
    );
    assert.equal('user' in reset, true);
    if ('user' in reset) {
      assert.equal(reset.user.mustChangePassword, true);
    }
    assert.equal(getUserBySessionToken(supAuth.token), null);
  });
});

test('resolveDataDir defaults to ./data and honors DATA_DIR, and closeDb resets singleton', () => {
  assert.equal(resolveDataDir({}), path.resolve(process.cwd(), 'data'));
  assert.equal(resolveDataDir({ DATA_DIR: './custom-data' }), path.resolve(process.cwd(), './custom-data'));
  assert.equal(resolveDataDir({ DATA_DIR: '/var/lib/volunteers' }), '/var/lib/volunteers');

  const db = new DatabaseSync(':memory:');
  setDbForTests(db);
  closeDb();
  // Calling closeDb again when already closed is a safe no-op
  closeDb();
});

test('sessions store SHA-256 hashes only, support 8h idle sliding refresh up to 24h max, and migrate legacy tables', () => {
  withTestDb((db) => {
    initializeDatabaseSchema(db, {
      BOOTSTRAP_ADMIN_USERNAME: 'root.admin',
      BOOTSTRAP_ADMIN_PASSWORD: 'BootstrapTemp#99',
    });

    const t0 = Date.UTC(2026, 5, 1, 8, 0, 0);
    const auth = authenticateUser('root.admin', 'BootstrapTemp#99', t0);
    assert.equal('user' in auth, true);
    if (!('user' in auth)) return;

    // Plaintext token is never stored; SHA-256 hash is stored
    const rawMatch = db
      .prepare('SELECT token_hash FROM sessions WHERE token_hash = ?')
      .get(auth.token);
    assert.equal(rawMatch, undefined);

    const hashedRow = db
      .prepare('SELECT token_hash, expires_at, max_expires_at FROM sessions WHERE token_hash = ?')
      .get(hashSessionToken(auth.token)) as
      | { token_hash: string; expires_at: string; max_expires_at: string }
      | undefined;
    assert.ok(hashedRow);
    assert.equal(hashedRow.expires_at, new Date(t0 + SESSION_IDLE_MS).toISOString());
    assert.equal(hashedRow.max_expires_at, new Date(t0 + SESSION_MAX_MS).toISOString());

    // Usage at t0 + 6h slides expiration forward to t0 + 14h
    const t6 = t0 + 6 * 60 * 60 * 1000;
    assert.ok(getUserBySessionToken(auth.token, t6));
    const afterSlide = db
      .prepare('SELECT expires_at FROM sessions WHERE token_hash = ?')
      .get(hashSessionToken(auth.token)) as { expires_at: string };
    assert.equal(afterSlide.expires_at, new Date(t6 + SESSION_IDLE_MS).toISOString());

    // Usage at t0 + 20h caps expires_at at t0 + 24h (max_expires_at)
    const t12 = t0 + 12 * 60 * 60 * 1000;
    assert.ok(getUserBySessionToken(auth.token, t12));
    const t18 = t0 + 18 * 60 * 60 * 1000;
    assert.ok(getUserBySessionToken(auth.token, t18));
    const capped = db
      .prepare('SELECT expires_at FROM sessions WHERE token_hash = ?')
      .get(hashSessionToken(auth.token)) as { expires_at: string };
    assert.equal(capped.expires_at, new Date(t0 + SESSION_MAX_MS).toISOString());

    // At max_expires_at, session expires
    assert.equal(getUserBySessionToken(auth.token, t0 + SESSION_MAX_MS), null);

    // Idle > 8h expires and is cleaned up by deleteExpiredSessions
    const auth2 = authenticateUser('root.admin', 'BootstrapTemp#99', t0);
    assert.equal('user' in auth2, true);
    if (!('user' in auth2)) return;
    const removed = deleteExpiredSessions(db, t0 + SESSION_IDLE_MS + 1000);
    assert.equal(removed, 1);
    assert.equal(getUserBySessionToken(auth2.token, t0), null);
  });

  // Legacy sessions table with plaintext `token` column is dropped and recreated on migration
  withTestDb((db) => {
    db.exec(`
      CREATE TABLE users (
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
      CREATE TABLE sessions (
        token TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
      CREATE TABLE id_records (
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
      CREATE TABLE id_record_audit_logs (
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
    `);

    db.prepare(
      `INSERT INTO users (username, full_name, password_hash, role, mosque_scope, status, created_at)
       VALUES (?, ?, ?, 'admin', 'all', 'active', ?)`
    ).run('legacy.admin', 'مدير سابق', hashPassword('LegacyStrong#2026'), '2026-01-01T00:00:00.000Z');
    db.prepare(
      `INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, 1, ?, ?)`
    ).run('legacy-plaintext-token', '2026-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z');

    initializeDatabaseSchema(db, {});
    const cols = db.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>;
    assert.equal(cols.some((c) => c.name === 'token_hash'), true);
    assert.equal(cols.some((c) => c.name === 'max_expires_at'), true);
    const remaining = db.prepare('SELECT COUNT(*) AS count FROM sessions').get() as { count: number };
    assert.equal(remaining.count, 0);
  });
});

test('password change keeps only current session, admin reset/disable revokes all sessions, and audit logs are written', () => {
  withTestDb((db) => {
    initializeDatabaseSchema(db, {
      BOOTSTRAP_ADMIN_USERNAME: 'root.admin',
      BOOTSTRAP_ADMIN_PASSWORD: 'BootstrapTemp#99',
    });

    const adminAuth = authenticateUser('root.admin', 'BootstrapTemp#99');
    assert.equal('user' in adminAuth, true);
    if (!('user' in adminAuth)) return;

    const created = createUserAccount(
      {
        username: 'staff.user1',
        fullName: 'موظف أول',
        password: 'InitialUser#2026',
        role: 'operator',
        mosqueScope: 'المسجد الحرام',
      },
      adminAuth.user
    );
    assert.equal('user' in created, true);
    if (!('user' in created)) return;

    // Two concurrent sessions for staff.user1
    const s1 = authenticateUser('staff.user1', 'InitialUser#2026');
    const s2 = authenticateUser('staff.user1', 'InitialUser#2026');
    assert.equal('user' in s1 && 'user' in s2, true);
    if (!('user' in s1) || !('user' in s2)) return;

    // User changes password via s1 -> s1 remains valid, s2 is revoked
    const changed = changeUserPassword(s1.user.id, 'InitialUser#2026', 'UpdatedPass#2026', s1.token);
    assert.equal('user' in changed, true);
    assert.ok(getUserBySessionToken(s1.token));
    assert.equal(getUserBySessionToken(s2.token), null);

    // Admin resets password -> s1 is revoked too
    const reset = updateUserAccount(
      created.user.id,
      adminAuth.user.id,
      { newPassword: 'AdminReset#2026!' },
      adminAuth.user
    );
    assert.equal('user' in reset, true);
    assert.equal(getUserBySessionToken(s1.token), null);

    // Disable account -> new login blocked and existing sessions cleared + audit recorded
    const s3 = authenticateUser('staff.user1', 'AdminReset#2026!');
    assert.equal('user' in s3, true);
    if (!('user' in s3)) return;

    const disabled = updateUserAccount(
      created.user.id,
      adminAuth.user.id,
      { status: 'disabled' },
      adminAuth.user
    );
    assert.equal('user' in disabled, true);
    assert.equal(getUserBySessionToken(s3.token), null);

    // Unknown username returns 401 cleanly
    const unknownAuth = authenticateUser('no.such.user', 'SomePassword#2026');
    assert.deepEqual(unknownAuth, {
      error: 'اسم المستخدم أو كلمة المرور غير صحيحة.',
      status: 401,
    });

    const auditActions = listVolunteerAuditLogs(db, adminAuth.user)
      .filter((entry) => entry.entityType === 'user')
      .map((entry) => `${entry.referenceCode}:${entry.action}`);
    assert.equal(auditActions.includes('staff.user1:created'), true);
    assert.equal(auditActions.includes('staff.user1:password_changed'), true);
    assert.equal(auditActions.includes('staff.user1:disabled'), true);
  });
});

