import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  LoginSecurityTracker,
  parseAllowedOrigins,
  parseTrustProxyEnv,
} from './loginSecurity.ts';

test('LoginSecurityTracker enforces 10 attempts per 15m per IP and recovers after window', () => {
  const tracker = new LoginSecurityTracker();
  const baseTime = 1_700_000_000_000;

  for (let i = 0; i < 10; i++) {
    const check = tracker.checkAttempt('192.0.2.10', `user${i}`, baseTime + i * 1000);
    assert.equal(check.allowed, true);
  }

  const blocked = tracker.checkAttempt('192.0.2.10', 'another.user', baseTime + 10_000);
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) {
    assert.equal(blocked.reason, 'ip_rate_limit');
    assert.ok(blocked.retryAfterSeconds > 0);
  }

  // Different IP is unaffected
  const otherIp = tracker.checkAttempt('192.0.2.11', 'another.user', baseTime + 10_000);
  assert.equal(otherIp.allowed, true);

  // Original IP succeeds after 15 minutes pass
  const afterWindow = tracker.checkAttempt(
    '192.0.2.10',
    'another.user',
    baseTime + 15 * 60 * 1000 + 1
  );
  assert.equal(afterWindow.allowed, true);
});

test('LoginSecurityTracker locks username for 15m after 5 consecutive failures and resets on success', () => {
  const tracker = new LoginSecurityTracker();
  const baseTime = 1_700_000_000_000;

  // 4 failures across different IPs, then 1 success -> should reset counter
  for (let i = 0; i < 4; i++) {
    assert.equal(tracker.checkAttempt(`10.0.0.${i}`, 'Target.User', baseTime + i * 1000).allowed, true);
    const fail = tracker.recordFailure('Target.User', baseTime + i * 1000);
    assert.equal(fail.lockedOutNow, false);
  }
  tracker.recordSuccess('target.user');

  // Next 4 failures still do not lock because counter was reset
  for (let i = 0; i < 4; i++) {
    assert.equal(tracker.checkAttempt(`10.0.1.${i}`, 'target.user', baseTime + 10_000 + i * 1000).allowed, true);
    const fail = tracker.recordFailure('target.user', baseTime + 10_000 + i * 1000);
    assert.equal(fail.lockedOutNow, false);
  }

  // 5th consecutive failure triggers 15-minute lockout
  assert.equal(tracker.checkAttempt('10.0.1.5', 'target.user', baseTime + 20_000).allowed, true);
  const fifth = tracker.recordFailure('target.user', baseTime + 20_000);
  assert.equal(fifth.lockedOutNow, true);

  // Blocked from any IP for 15 minutes
  const lockedCheck = tracker.checkAttempt('10.0.9.9', 'TARGET.USER', baseTime + 30_000);
  assert.equal(lockedCheck.allowed, false);
  if (!lockedCheck.allowed) {
    assert.equal(lockedCheck.reason, 'username_lockout');
  }

  // Unlocks after 15 minutes
  const unlockedCheck = tracker.checkAttempt(
    '10.0.9.9',
    'target.user',
    baseTime + 20_000 + 15 * 60 * 1000 + 1
  );
  assert.equal(unlockedCheck.allowed, true);
});

test('parseTrustProxyEnv and parseAllowedOrigins parse environment configuration safely', () => {
  assert.equal(parseTrustProxyEnv(undefined), false);
  assert.equal(parseTrustProxyEnv('false'), false);
  assert.equal(parseTrustProxyEnv('0'), false);
  assert.equal(parseTrustProxyEnv('true'), true);
  assert.equal(parseTrustProxyEnv('1'), 1);
  assert.equal(parseTrustProxyEnv('loopback'), 'loopback');

  const origins = parseAllowedOrigins('https://portal.example.org/app, http://localhost:4173/ ');
  assert.equal(origins.has('https://portal.example.org'), true);
  assert.equal(origins.has('http://localhost:4173'), true);
  assert.equal(origins.size, 2);
});

test('HTTP server enforces helmet CSP/HSTS, strict CORS, login lockout/rate limit, session invalidation, and auth audit logs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prh-login-sec-test-'));
  const port = 3197;
  const baseUrl = `http://127.0.0.1:${port}`;
  const proc = spawn('node', ['server.ts'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      DATA_DIR: tmpDir,
      TRUST_PROXY: '1',
      ALLOWED_ORIGIN: 'https://allowed.example.gov.sa',
      BOOTSTRAP_ADMIN_USERNAME: 'sec.admin',
      BOOTSTRAP_ADMIN_PASSWORD: 'BootstrapSec#99',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const stderrChunks: string[] = [];
  proc.stderr.on('data', (d) => stderrChunks.push(d.toString()));

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Server failed to start: ${stderrChunks.join('')}`));
      }, 8000);
      proc.stdout.on('data', (d) => {
        if (d.toString().includes('listening on')) {
          clearTimeout(timer);
          resolve();
        }
      });
      proc.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Server exited early (${code}): ${stderrChunks.join('')}`));
      });
    });

    // 1. Security headers (CSP, HSTS, X-Frame-Options, no X-Powered-By)
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-powered-by'), null);
    const csp = healthRes.headers.get('content-security-policy') ?? '';
    assert.ok(csp.includes("script-src 'self'"));
    assert.ok(!csp.includes("script-src 'self' 'unsafe-inline'"));
    assert.ok(csp.includes("object-src 'none'"));
    assert.ok(healthRes.headers.get('strict-transport-security')?.includes('max-age='));
    assert.equal(healthRes.headers.get('x-frame-options'), 'SAMEORIGIN');

    // 2. CORS: same-origin & configured ALLOWED_ORIGIN succeed; foreign origin gets 403
    const sameOriginRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: baseUrl },
    });
    assert.equal(sameOriginRes.status, 200);
    assert.equal(sameOriginRes.headers.get('access-control-allow-origin'), baseUrl);

    const allowedOriginRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://allowed.example.gov.sa' },
    });
    assert.equal(allowedOriginRes.status, 200);
    assert.equal(
      allowedOriginRes.headers.get('access-control-allow-origin'),
      'https://allowed.example.gov.sa'
    );

    const evilOriginRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(evilOriginRes.status, 403);
    assert.equal(evilOriginRes.headers.get('access-control-allow-origin'), null);

    // 3. Log in as admin, create a staff user, verify password-change keeps only current session & reset kills all
    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '198.51.100.1',
      },
      body: JSON.stringify({ username: 'sec.admin', password: 'BootstrapSec#99' }),
    });
    assert.equal(adminLoginRes.status, 200);
    const adminLoginBody = (await adminLoginRes.json()) as { token: string; mustChangePassword: boolean };
    assert.equal(adminLoginBody.mustChangePassword, true);

    const chAdmin = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminLoginBody.token}`,
      },
      body: JSON.stringify({
        currentPassword: 'BootstrapSec#99',
        newPassword: 'AdminStrong#2026!',
      }),
    });
    assert.equal(chAdmin.status, 200);
    const adminToken = adminLoginBody.token;

    const createRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        username: 'lock.target',
        fullName: 'مستخدم اختبار',
        password: 'InitialStaff#2026',
        role: 'operator',
        mosqueScope: 'المسجد الحرام',
      }),
    });
    assert.equal(createRes.status, 201);
    const createdUser = ((await createRes.json()) as { user: { id: number } }).user;

    // Two concurrent sessions for lock.target
    const s1Res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.2' },
      body: JSON.stringify({ username: 'lock.target', password: 'InitialStaff#2026' }),
    });
    const s2Res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.3' },
      body: JSON.stringify({ username: 'lock.target', password: 'InitialStaff#2026' }),
    });
    assert.equal(s1Res.status, 200);
    assert.equal(s2Res.status, 200);
    const s1Token = ((await s1Res.json()) as { token: string }).token;
    const s2Token = ((await s2Res.json()) as { token: string }).token;

    // Change password using s1 -> s1 still works, s2 returns 401
    const chUser = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s1Token}` },
      body: JSON.stringify({
        currentPassword: 'InitialStaff#2026',
        newPassword: 'UpdatedStaff#2026!',
      }),
    });
    assert.equal(chUser.status, 200);

    const s1Me = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${s1Token}` },
    });
    const s2Me = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${s2Token}` },
    });
    assert.equal(s1Me.status, 200);
    assert.equal(s2Me.status, 401);

    // 4. Username lockout after 5 consecutive failures across distinct IPs
    for (let i = 0; i < 5; i++) {
      const bad = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': `198.51.100.${i + 10}`,
        },
        body: JSON.stringify({ username: 'lock.target', password: 'WrongPassword#123' }),
      });
      assert.equal(bad.status, 401);
    }

    // 6th attempt even with valid password returns 429 due to username lockout
    const lockedLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '198.51.100.99',
      },
      body: JSON.stringify({ username: 'lock.target', password: 'UpdatedStaff#2026!' }),
    });
    assert.equal(lockedLogin.status, 429);
    assert.ok(Number(lockedLogin.headers.get('retry-after')) > 0);
    const lockedBody = (await lockedLogin.json()) as { error: string };
    assert.ok(lockedBody.error.includes('15 دقيقة'));

    // Disable user -> audit entry written and s1Token invalidated
    const disableRes = await fetch(`${baseUrl}/api/admin/users/${createdUser.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: 'disabled' }),
    });
    assert.equal(disableRes.status, 200);
    const s1AfterDisable = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${s1Token}` },
    });
    assert.equal(s1AfterDisable.status, 401);

    // 5. IP rate limiter triggers 429 on 11th attempt from same IP
    for (let i = 0; i < 10; i++) {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '203.0.113.50',
        },
        body: JSON.stringify({ username: `spray.user.${i}`, password: 'WrongPassword#123' }),
      });
      assert.equal(res.status, 401);
    }
    const ipLimited = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.50',
      },
      body: JSON.stringify({ username: 'spray.user.extra', password: 'WrongPassword#123' }),
    });
    assert.equal(ipLimited.status, 429);

    // 6. Audit logs record login_success, login_failed, lockout, password_changed, created, disabled
    const auditRes = await fetch(`${baseUrl}/api/admin/audit-logs?entityType=user`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(auditRes.status, 200);
    const auditBody = (await auditRes.json()) as {
      entries: Array<{ action: string; referenceCode: string }>;
    };
    const actions = new Set(auditBody.entries.map((e) => e.action));
    for (const expected of [
      'login_success',
      'login_failed',
      'lockout',
      'password_changed',
      'created',
      'disabled',
    ]) {
      assert.equal(actions.has(expected), true, `Missing audit action: ${expected}`);
    }
  } finally {
    proc.kill('SIGTERM');
    await new Promise((resolve) => proc.once('exit', resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
