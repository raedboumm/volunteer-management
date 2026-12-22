import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  backupFileName,
  createBackup,
  isBackupDue,
  latestBackupTimeMs,
  pruneBackups,
  resolveBackupConfig,
  startBackupScheduler,
} from './backup.ts';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'prh-backup-test-'));
}

function makeDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT NOT NULL);');
  db.prepare('INSERT INTO t (v) VALUES (?)').run('مرحبا');
  return db;
}

test('resolveBackupConfig applies defaults, honors overrides, and disables on 0', () => {
  const defaults = resolveBackupConfig({}, '/var/data');
  assert.equal(defaults.enabled, true);
  assert.equal(defaults.dir, path.join('/var/data', 'backups'));
  assert.equal(defaults.intervalMs, 24 * 60 * 60 * 1000);
  assert.equal(defaults.retention, 14);

  const custom = resolveBackupConfig(
    { BACKUP_INTERVAL_HOURS: '6', BACKUP_RETENTION_COUNT: '30', BACKUP_DIR: '/mnt/backups' },
    '/var/data'
  );
  assert.equal(custom.intervalMs, 6 * 60 * 60 * 1000);
  assert.equal(custom.retention, 30);
  assert.equal(custom.dir, '/mnt/backups');

  assert.equal(resolveBackupConfig({ BACKUP_INTERVAL_HOURS: '0' }, '/d').enabled, false);
  assert.equal(resolveBackupConfig({ BACKUP_INTERVAL_HOURS: 'abc' }, '/d').intervalMs, 24 * 3600 * 1000);
  assert.equal(resolveBackupConfig({ BACKUP_RETENTION_COUNT: '0' }, '/d').retention, 1);
  assert.equal(resolveBackupConfig({ BACKUP_RETENTION_COUNT: '-5' }, '/d').retention, 14);
});

test('createBackup writes a restorable, private snapshot without leaving partial files', () => {
  const dir = makeTempDir();
  const db = makeDb();
  try {
    const file = createBackup(db, path.join(dir, 'nested'), new Date('2026-12-08T10:00:00.000Z'));
    assert.equal(path.basename(file), backupFileName(new Date('2026-12-08T10:00:00.000Z')));
    assert.equal(fs.readdirSync(path.join(dir, 'nested')).length, 1);
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    }

    const restored = new DatabaseSync(file);
    const row = restored.prepare('SELECT v FROM t').get() as { v: string };
    assert.equal(row.v, 'مرحبا');
    restored.close();

    // A second backup with the same timestamp is refused rather than overwritten
    assert.throws(() => createBackup(db, path.join(dir, 'nested'), new Date('2026-12-08T10:00:00.000Z')));
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('createBackup handles directories containing single quotes', () => {
  const dir = makeTempDir();
  const db = makeDb();
  try {
    const file = createBackup(db, path.join(dir, "it's backups"));
    assert.equal(fs.existsSync(file), true);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('pruneBackups keeps the newest N, ignores unrelated files, and removes stale partials', () => {
  const dir = makeTempDir();
  try {
    for (let day = 1; day <= 5; day++) {
      fs.writeFileSync(path.join(dir, backupFileName(new Date(Date.UTC(2026, 11, day)))), 'x');
    }
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'keep me');
    fs.writeFileSync(path.join(dir, 'registry-2026-12-09T00-00-00-000Z.db.partial'), 'half');

    const removed = pruneBackups(dir, 2);
    assert.equal(removed.length, 3);

    const remaining = fs.readdirSync(dir).sort();
    assert.deepEqual(remaining, [
      'notes.txt',
      backupFileName(new Date(Date.UTC(2026, 11, 4))),
      backupFileName(new Date(Date.UTC(2026, 11, 5))),
    ]);
    assert.deepEqual(pruneBackups(path.join(dir, 'missing'), 2), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('isBackupDue and latestBackupTimeMs decide whether a new backup is needed', () => {
  assert.equal(isBackupDue(null, 1000, 500), true);
  assert.equal(isBackupDue(900, 1000, 500), false);
  assert.equal(isBackupDue(500, 1000, 500), true);

  const dir = makeTempDir();
  try {
    assert.equal(latestBackupTimeMs(dir), null);
    fs.writeFileSync(path.join(dir, backupFileName(new Date(Date.UTC(2026, 11, 1)))), 'x');
    assert.ok((latestBackupTimeMs(dir) ?? 0) > 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('startBackupScheduler backs up once at startup, skips when a fresh backup exists, and honors disabled', () => {
  const dir = makeTempDir();
  const db = makeDb();
  const messages: string[] = [];
  const logger = { info: (m: string) => messages.push(m), error: (m: string) => messages.push(`ERR ${m}`) };
  try {
    const config = { enabled: true, dir, intervalMs: 24 * 3600 * 1000, retention: 3 };

    const stop1 = startBackupScheduler(db, config, logger);
    stop1();
    assert.equal(fs.readdirSync(dir).filter((n) => n.endsWith('.db')).length, 1);

    // Immediate restart does not create another backup
    const stop2 = startBackupScheduler(db, config, logger);
    stop2();
    assert.equal(fs.readdirSync(dir).filter((n) => n.endsWith('.db')).length, 1);

    const disabledDir = path.join(dir, 'disabled');
    const stop3 = startBackupScheduler(db, { ...config, enabled: false, dir: disabledDir }, logger);
    stop3();
    assert.equal(fs.existsSync(disabledDir), false);
    assert.equal(messages.some((m) => m.startsWith('ERR')), false);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
