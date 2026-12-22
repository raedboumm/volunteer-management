import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

export const BACKUP_FILE_PATTERN = /^registry-.+\.db$/;
export const DEFAULT_BACKUP_INTERVAL_HOURS = 24;
export const DEFAULT_BACKUP_RETENTION = 14;
const SCHEDULER_TICK_MS = 60 * 60 * 1000;

export interface BackupConfig {
  enabled: boolean;
  dir: string;
  intervalMs: number;
  retention: number;
}

export interface BackupLogger {
  info: (message: string) => void;
  error: (message: string, err?: unknown) => void;
}

function parseNonNegativeNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/**
 * BACKUP_INTERVAL_HOURS: hours between automatic backups (default 24, 0 disables).
 * BACKUP_RETENTION_COUNT: how many backups to keep (default 14, minimum 1).
 * BACKUP_DIR: where backups are written (default `<DATA_DIR>/backups`).
 */
export function resolveBackupConfig(
  env: Record<string, string | undefined>,
  dataDir: string
): BackupConfig {
  const intervalHours = parseNonNegativeNumber(
    env.BACKUP_INTERVAL_HOURS,
    DEFAULT_BACKUP_INTERVAL_HOURS
  );
  const retention = Math.max(
    1,
    Math.floor(parseNonNegativeNumber(env.BACKUP_RETENTION_COUNT, DEFAULT_BACKUP_RETENTION))
  );
  const configuredDir = env.BACKUP_DIR?.trim();
  return {
    enabled: intervalHours > 0,
    dir: configuredDir ? path.resolve(process.cwd(), configuredDir) : path.join(dataDir, 'backups'),
    intervalMs: intervalHours * 60 * 60 * 1000,
    retention,
  };
}

export function backupFileName(now: Date): string {
  return `registry-${now.toISOString().replace(/[:.]/g, '-')}.db`;
}

function listBackupFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => BACKUP_FILE_PATTERN.test(name))
    .sort();
}

/**
 * Writes a consistent snapshot of the live database (WAL-safe) using
 * `VACUUM INTO`, then atomically renames it into place. Files are 0600
 * because the database holds personal data.
 */
export function createBackup(db: DatabaseSync, dir: string, now: Date = new Date()): string {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const finalPath = path.join(dir, backupFileName(now));
  if (fs.existsSync(finalPath)) {
    throw new Error(`Backup already exists: ${finalPath}`);
  }
  const partialPath = `${finalPath}.partial`;
  fs.rmSync(partialPath, { force: true });

  db.exec(`VACUUM INTO '${partialPath.replace(/'/g, "''")}'`);
  fs.chmodSync(partialPath, 0o600);
  fs.renameSync(partialPath, finalPath);
  return finalPath;
}

/** Keeps the newest `retention` backups and removes the rest plus stale partial files. */
export function pruneBackups(dir: string, retention: number): string[] {
  if (!fs.existsSync(dir)) return [];
  const removed: string[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (name.startsWith('registry-') && name.endsWith('.db.partial')) {
      fs.rmSync(path.join(dir, name), { force: true });
    }
  }
  const files = listBackupFiles(dir);
  const excess = files.slice(0, Math.max(0, files.length - Math.max(1, retention)));
  for (const name of excess) {
    fs.rmSync(path.join(dir, name), { force: true });
    removed.push(name);
  }
  return removed;
}

export function latestBackupTimeMs(dir: string): number | null {
  const files = listBackupFiles(dir);
  if (files.length === 0) return null;
  let latest = 0;
  for (const name of files) {
    latest = Math.max(latest, fs.statSync(path.join(dir, name)).mtimeMs);
  }
  return latest;
}

export function isBackupDue(
  latestMs: number | null,
  nowMs: number,
  intervalMs: number
): boolean {
  return latestMs === null || nowMs - latestMs >= intervalMs;
}

/**
 * Runs a backup now if the newest one is older than the configured interval,
 * then re-checks hourly. Restarting the server does not trigger extra backups,
 * so frequent restarts cannot push older backups out of the retention window.
 */
export function startBackupScheduler(
  db: DatabaseSync,
  config: BackupConfig,
  logger: BackupLogger = {
    info: (message) => console.log(message),
    error: (message, err) => console.error(message, err),
  }
): () => void {
  if (!config.enabled) {
    logger.info('[backup] Automatic backups are disabled (BACKUP_INTERVAL_HOURS=0).');
    return () => {};
  }

  const runIfDue = () => {
    try {
      if (!isBackupDue(latestBackupTimeMs(config.dir), Date.now(), config.intervalMs)) return;
      const file = createBackup(db, config.dir);
      const removed = pruneBackups(config.dir, config.retention);
      logger.info(
        `[backup] Created ${path.basename(file)} in ${config.dir}` +
          (removed.length > 0 ? ` (pruned ${removed.length} old backup(s))` : '')
      );
    } catch (err) {
      logger.error('[backup] Automatic backup failed:', err);
    }
  };

  runIfDue();
  const timer = setInterval(runIfDue, Math.min(config.intervalMs, SCHEDULER_TICK_MS));
  timer.unref();
  return () => clearInterval(timer);
}
