import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const BASE_ENV = {
  BOOTSTRAP_ADMIN_USERNAME: 'root.admin',
  BOOTSTRAP_ADMIN_PASSWORD: 'BootstrapTemp#99',
  BACKUP_INTERVAL_HOURS: '0',
};

function start(port: number, dataDir: string, extraEnv: Record<string, string>) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(port),
    DATA_DIR: dataDir,
    ...BASE_ENV,
    ...extraEnv,
  };
  if (!('SEED_DEMO_DATA' in extraEnv)) delete env.SEED_DEMO_DATA;
  const proc = spawn('node', ['server.ts'], { env, stdio: 'pipe' });
  const stdout: string[] = [];
  const stderr: string[] = [];
  proc.stdout.on('data', (d) => stdout.push(d.toString()));
  proc.stderr.on('data', (d) => stderr.push(d.toString()));
  return { proc, stdout, stderr };
}

function waitForListening(s: ReturnType<typeof start>): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Server failed to start: ${s.stderr.join('')}`)),
      8000
    );
    const check = () => {
      if (s.stdout.join('').includes('listening on')) {
        clearTimeout(timer);
        resolve();
      }
    };
    s.proc.stdout.on('data', check);
    s.proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited early (${code}): ${s.stderr.join('')}`));
    });
    check();
  });
}

async function stop(proc: ChildProcessWithoutNullStreams): Promise<void> {
  if (proc.exitCode !== null) return;
  const exited = new Promise<void>((resolve) => proc.on('exit', () => resolve()));
  proc.kill('SIGTERM');
  await Promise.race([
    exited,
    new Promise<void>((resolve) =>
      setTimeout(() => {
        proc.kill('SIGKILL');
        resolve();
      }, 3000)
    ),
  ]);
}

function counts(dataDir: string): { opportunities: number; volunteers: number } {
  const db = new DatabaseSync(path.join(dataDir, 'registry.db'), { readOnly: true });
  try {
    const count = (table: string) =>
      (db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;
    return { opportunities: count('opportunities'), volunteers: count('volunteers') };
  } finally {
    db.close();
  }
}

test('SEED_DEMO_DATA=false starts with an empty database; leaving it unset seeds demo data', async () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'prh-seed-off-'));
  const seeded = fs.mkdtempSync(path.join(os.tmpdir(), 'prh-seed-on-'));
  const a = start(3223, empty, { SEED_DEMO_DATA: 'false' });
  let b: ReturnType<typeof start> | null = null;
  try {
    await waitForListening(a);
    await stop(a.proc);
    assert.deepEqual(counts(empty), { opportunities: 0, volunteers: 0 });

    // Control: without the flag the demo data is inserted, so the check above is meaningful
    b = start(3224, seeded, {});
    await waitForListening(b);
    await stop(b.proc);
    const c = counts(seeded);
    assert.ok(c.opportunities > 0);
  } finally {
    await stop(a.proc);
    if (b) await stop(b.proc);
    fs.rmSync(empty, { recursive: true, force: true });
    fs.rmSync(seeded, { recursive: true, force: true });
  }
});
