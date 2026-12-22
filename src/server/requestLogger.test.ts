import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { NextFunction, Request, Response } from 'express';
import {
  buildStructuredRequestLogEntry,
  createRequestLoggerMiddleware,
  sanitizeRequestPathForLog,
} from './requestLogger.ts';

test('sanitizeRequestPathForLog prefers matched Express route template over raw ID params', () => {
  const sanitized = sanitizeRequestPathForLog({
    method: 'GET',
    baseUrl: '',
    path: '/api/volunteers/check/1012345678',
    route: { path: '/api/volunteers/check/:idNumber' },
  });

  assert.equal(sanitized, '/api/volunteers/check/:idNumber');
  assert.equal(sanitized.includes('1012345678'), false);
});

test('sanitizeRequestPathForLog redacts 10-digit IDs and strips query strings when no route matched', () => {
  const sanitized = sanitizeRequestPathForLog({
    method: 'GET',
    path: '/api/volunteers/check/1098765432/details?token=secret&password=123',
  });

  assert.equal(sanitized, '/api/volunteers/check/[REDACTED]/details');
  assert.equal(sanitized.includes('1098765432'), false);
  assert.equal(sanitized.includes('secret'), false);
  assert.equal(sanitized.includes('token'), false);
});

test('createRequestLoggerMiddleware logs structured fields without body, tokens, or passwords', () => {
  const lines: string[] = [];
  const middleware = createRequestLoggerMiddleware((line) => lines.push(line));

  const fakeRes = new EventEmitter() as EventEmitter & { statusCode: number };
  fakeRes.statusCode = 200;

  const fakeReq = {
    method: 'POST',
    path: '/api/auth/login',
    route: { path: '/api/auth/login' },
    headers: { authorization: 'Bearer super-secret-token' },
    body: { username: 'admin', password: 'SuperSecretPassword123!' },
    user: { id: 42 },
  };

  let nextCalled = false;
  middleware(
    fakeReq as unknown as Request,
    fakeRes as unknown as Response,
    (() => {
      nextCalled = true;
    }) as NextFunction
  );

  assert.equal(nextCalled, true);
  fakeRes.emit('finish');

  assert.equal(lines.length, 1);
  const parsed = JSON.parse(lines[0]) as Record<string, unknown>;
  assert.equal(parsed.level, 'info');
  assert.equal(parsed.method, 'POST');
  assert.equal(parsed.path, '/api/auth/login');
  assert.equal(parsed.status, 200);
  assert.equal(parsed.userId, 42);
  assert.equal(typeof parsed.durationMs, 'number');
  assert.equal(typeof parsed.timestamp, 'string');
  assert.equal(lines[0].includes('SuperSecretPassword123!'), false);
  assert.equal(lines[0].includes('super-secret-token'), false);
  assert.deepEqual(Object.keys(parsed).sort(), [
    'durationMs',
    'level',
    'method',
    'path',
    'status',
    'timestamp',
    'userId',
  ]);
});

test('buildStructuredRequestLogEntry handles anonymous requests with userId null', () => {
  const entry = buildStructuredRequestLogEntry({
    method: 'GET',
    path: '/api/health',
    status: 200,
    durationMs: 1.2345,
    userId: null,
    timestamp: '2026-01-01T00:00:00.000Z',
  });

  assert.deepEqual(entry, {
    timestamp: '2026-01-01T00:00:00.000Z',
    level: 'info',
    method: 'GET',
    path: '/api/health',
    status: 200,
    durationMs: 1.23,
    userId: null,
  });
});
