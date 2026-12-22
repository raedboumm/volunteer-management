import test from 'node:test';
import assert from 'node:assert/strict';
import { detectMissingTrustProxy, isSameOriginRequest } from './originCheck.ts';

test('isSameOriginRequest accepts https origin when proxy forwards the public host (TLS terminated upstream)', () => {
  assert.equal(isSameOriginRequest('https://volunteers.example.sa', 'volunteers.example.sa'), true);
  assert.equal(isSameOriginRequest('http://localhost:3000', 'localhost:3000'), true);
  assert.equal(isSameOriginRequest('HTTPS://Volunteers.Example.sa', 'volunteers.example.sa'), true);
});

test('isSameOriginRequest rejects foreign hosts, different ports, and malformed or missing values', () => {
  assert.equal(isSameOriginRequest('https://evil.example', 'volunteers.example.sa'), false);
  assert.equal(isSameOriginRequest('https://volunteers.example.sa.evil.example', 'volunteers.example.sa'), false);
  assert.equal(isSameOriginRequest('http://localhost:4000', 'localhost:3000'), false);
  assert.equal(isSameOriginRequest('null', 'localhost:3000'), false);
  assert.equal(isSameOriginRequest('not a url', 'localhost:3000'), false);
  assert.equal(isSameOriginRequest('https://volunteers.example.sa', undefined), false);
  assert.equal(isSameOriginRequest('https://volunteers.example.sa', ''), false);
});

test('detectMissingTrustProxy warns only when forwarding headers arrive and trust proxy is off', () => {
  assert.equal(detectMissingTrustProxy({}, false), null);
  assert.equal(detectMissingTrustProxy({ 'x-forwarded-for': '10.0.0.1' }, 1), null);
  assert.equal(detectMissingTrustProxy({ 'x-forwarded-for': '10.0.0.1' }, true), null);
  assert.ok(detectMissingTrustProxy({ 'x-forwarded-for': '10.0.0.1' }, false)?.includes('TRUST_PROXY'));
  assert.ok(detectMissingTrustProxy({ 'x-forwarded-proto': 'https' }, false));
});
