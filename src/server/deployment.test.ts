import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const VALID_ENV = {
  BOOTSTRAP_ADMIN_USERNAME: 'root.admin',
  BOOTSTRAP_ADMIN_PASSWORD: 'BootstrapTemp#99',
};

function spawnServer(
  port: number,
  dataDir: string,
  extraEnv: Record<string, string>
): { proc: ChildProcessWithoutNullStreams; stdout: string[]; stderr: string[] } {
  const proc = spawn('node', ['server.ts'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      DATA_DIR: dataDir,
      ...extraEnv,
    },
    stdio: 'pipe',
  });
  const stdout: string[] = [];
  const stderr: string[] = [];
  proc.stdout.on('data', (d) => stdout.push(d.toString()));
  proc.stderr.on('data', (d) => stderr.push(d.toString()));
  return { proc, stdout, stderr };
}

function waitForListening(
  proc: ChildProcessWithoutNullStreams,
  stdout: string[],
  stderr: string[]
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Server failed to start: ${stderr.join('')}`));
    }, 8000);
    const onData = () => {
      if (stdout.join('').includes('listening on')) {
        clearTimeout(timer);
        resolve();
      }
    };
    proc.stdout.on('data', onData);
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited early (${code}): ${stderr.join('')}`));
    });
    onData();
  });
}

async function stopServer(proc: ChildProcessWithoutNullStreams): Promise<void> {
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

function postJson(
  port: number,
  urlPath: string,
  headers: Record<string, string>,
  body: unknown
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: urlPath,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          ...headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') })
        );
      }
    );
    req.on('error', reject);
    req.end(payload);
  });
}

test('same-origin https requests via a TLS-terminating proxy are accepted without TRUST_PROXY; foreign origins are rejected', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prh-origin-test-'));
  const port = 3217;
  const { proc, stdout, stderr } = spawnServer(port, dataDir, VALID_ENV);
  try {
    await waitForListening(proc, stdout, stderr);

    const publicHost = 'volunteers.example.test';
    const credentials = { username: 'root.admin', password: 'definitely-wrong-password' };

    // Browser on https://volunteers.example.test, proxy forwards plain HTTP and the original Host.
    // 401 (bad credentials) proves the request passed the origin check; a failure would be 403.
    const sameOrigin = await postJson(
      port,
      '/api/auth/login',
      {
        Host: publicHost,
        Origin: `https://${publicHost}`,
        'X-Forwarded-For': '203.0.113.10',
        'X-Forwarded-Proto': 'https',
      },
      credentials
    );
    assert.equal(sameOrigin.status, 401);
    assert.equal(sameOrigin.body.includes('Origin'), false);

    const foreign = await postJson(
      port,
      '/api/auth/login',
      { Host: publicHost, Origin: 'https://evil.example.test' },
      credentials
    );
    assert.equal(foreign.status, 403);

    // The missing-TRUST_PROXY warning is emitted once when forwarding headers arrive
    assert.equal(
      stderr.join('').split('TRUST_PROXY is not set').length - 1 +
        stdout.join('').split('TRUST_PROXY is not set').length - 1,
      1
    );
  } finally {
    await stopServer(proc);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('production start creates an automatic SQLite backup that can be disabled with BACKUP_INTERVAL_HOURS=0', async () => {
  const withBackups = fs.mkdtempSync(path.join(os.tmpdir(), 'prh-backup-on-'));
  const withoutBackups = fs.mkdtempSync(path.join(os.tmpdir(), 'prh-backup-off-'));
  const first = spawnServer(3218, withBackups, VALID_ENV);
  let second: ReturnType<typeof spawnServer> | null = null;
  try {
    await waitForListening(first.proc, first.stdout, first.stderr);
    const backupDir = path.join(withBackups, 'backups');
    const files = fs.readdirSync(backupDir).filter((name) => /^registry-.+\.db$/.test(name));
    assert.equal(files.length, 1);
    assert.ok(fs.statSync(path.join(backupDir, files[0])).size > 0);
    await stopServer(first.proc);

    second = spawnServer(3219, withoutBackups, { ...VALID_ENV, BACKUP_INTERVAL_HOURS: '0' });
    await waitForListening(second.proc, second.stdout, second.stderr);
    assert.equal(fs.existsSync(path.join(withoutBackups, 'backups')), false);
  } finally {
    await stopServer(first.proc);
    if (second) await stopServer(second.proc);
    fs.rmSync(withBackups, { recursive: true, force: true });
    fs.rmSync(withoutBackups, { recursive: true, force: true });
  }
});

test('server refuses to bootstrap an admin from the unedited .env.example placeholders', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prh-placeholder-test-'));
  const { proc, stderr } = spawnServer(3220, dataDir, {
    BOOTSTRAP_ADMIN_USERNAME: 'CHANGE_ME_ADMIN_USERNAME',
    BOOTSTRAP_ADMIN_PASSWORD: 'CHANGE_ME_INITIAL_PASSWORD',
  });
  try {
    const exitCode = await new Promise<number | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 8000);
      proc.on('exit', (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
    assert.equal(exitCode, 1);
    assert.ok(stderr.join('').includes('[bootstrap]'));
    assert.equal(stderr.join('').includes('CHANGE_ME_INITIAL_PASSWORD'), false);
  } finally {
    await stopServer(proc);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('a backup restored into a fresh data directory boots without bootstrap credentials and keeps accounts', async () => {
  const source = fs.mkdtempSync(path.join(os.tmpdir(), 'prh-restore-src-'));
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'prh-restore-dst-'));
  const first = spawnServer(3221, source, VALID_ENV);
  let second: ReturnType<typeof spawnServer> | null = null;
  try {
    await waitForListening(first.proc, first.stdout, first.stderr);
    await stopServer(first.proc);

    const backupDir = path.join(source, 'backups');
    const files = fs.readdirSync(backupDir).filter((name) => /^registry-.+\.db$/.test(name));
    assert.equal(files.length, 1);
    fs.copyFileSync(path.join(backupDir, files[0]), path.join(target, 'registry.db'));

    // No BOOTSTRAP_* variables: the restored database must already contain the admin account
    second = spawnServer(3222, target, { BACKUP_INTERVAL_HOURS: '0' });
    await waitForListening(second.proc, second.stdout, second.stderr);

    const login = await postJson(3222, '/api/auth/login', {}, {
      username: VALID_ENV.BOOTSTRAP_ADMIN_USERNAME,
      password: VALID_ENV.BOOTSTRAP_ADMIN_PASSWORD,
    });
    assert.equal(login.status, 200);
  } finally {
    await stopServer(first.proc);
    if (second) await stopServer(second.proc);
    fs.rmSync(source, { recursive: true, force: true });
    fs.rmSync(target, { recursive: true, force: true });
  }
});

test('oversized and malformed JSON bodies get JSON errors; CSP has no third-party font hosts', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prh-body-limit-test-'));
  const port = 3223;
  const { proc, stdout, stderr } = spawnServer(port, dataDir, {
    ...VALID_ENV,
    BACKUP_INTERVAL_HOURS: '0',
  });
  try {
    await waitForListening(proc, stdout, stderr);

    // Default routes keep the 1 MB limit.
    const tooLarge = await postJson(port, '/api/auth/login', {}, { padding: 'x'.repeat(1_100_000) });
    assert.equal(tooLarge.status, 413);
    assert.ok(JSON.parse(tooLarge.body).error);

    // Closing reports accept more than 1 MB (field photos); 401 means the body was parsed.
    const largeReport = await postJson(port, '/api/closing-reports', {}, {
      fieldPhotos: [{ dataUrl: 'data:image/jpeg;base64,' + 'A'.repeat(1_500_000) }],
    });
    assert.equal(largeReport.status, 401);

    const malformed = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          path: '/api/auth/login',
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () =>
            resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') })
          );
        }
      );
      req.on('error', reject);
      req.end('{not json');
    });
    assert.equal(malformed.status, 400);
    assert.ok(JSON.parse(malformed.body).error);

    const csp = await new Promise<string>((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port, path: '/api/health' }, (res) => {
          res.resume();
          resolve(String(res.headers['content-security-policy'] ?? ''));
        })
        .on('error', reject);
    });
    assert.ok(csp.includes("font-src 'self'"));
    assert.equal(/googleapis|gstatic/.test(csp), false);
  } finally {
    await stopServer(proc);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
