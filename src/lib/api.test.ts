import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SERVER_UNREACHABLE_MESSAGE,
  fetchDashboard,
  fetchMe,
  getStoredToken,
  login,
  setStoredToken,
} from './api';

function installWindowStorageStub() {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  (globalThis as unknown as { window?: { sessionStorage: typeof storage } }).window = {
    sessionStorage: storage,
  };
  return store;
}

test('api client throws clear Arabic error when server is unreachable', async () => {
  installWindowStorageStub();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };

  try {
    await assert.rejects(() => login('admin', 'secret'), (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.equal(err.message, SERVER_UNREACHABLE_MESSAGE);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('api client throws clear Arabic error on HTML 404/405 or unexpected 200 HTML fallback', async () => {
  installWindowStorageStub();
  const originalFetch = globalThis.fetch;

  try {
    globalThis.fetch = async () =>
      new Response('<html>405 Not Allowed</html>', {
        status: 405,
        headers: { 'Content-Type': 'text/html' },
      });

    await assert.rejects(() => login('admin', 'secret'), (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.equal(err.message, SERVER_UNREACHABLE_MESSAGE);
      return true;
    });

    globalThis.fetch = async () =>
      new Response('<!doctype html><html></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });

    await assert.rejects(() => fetchDashboard(), (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.equal(err.message, SERVER_UNREACHABLE_MESSAGE);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('api client preserves JSON error messages and error codes from server', async () => {
  installWindowStorageStub();
  setStoredToken('tok-123');
  const originalFetch = globalThis.fetch;

  try {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          error: 'يجب تغيير كلمة المرور أولاً.',
          code: 'PASSWORD_CHANGE_REQUIRED',
        }),
        {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        }
      );

    await assert.rejects(() => fetchDashboard(), (err: unknown) => {
      const typed = err as Error & { status?: number; code?: string };
      assert.equal(typed.message, 'يجب تغيير كلمة المرور أولاً.');
      assert.equal(typed.status, 403);
      assert.equal(typed.code, 'PASSWORD_CHANGE_REQUIRED');
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fetchMe keeps token on transient network outage and clears it on 401', async () => {
  installWindowStorageStub();
  setStoredToken('tok-keep');
  const originalFetch = globalThis.fetch;

  try {
    globalThis.fetch = async () => {
      throw new TypeError('network down');
    };
    const unreachableResult = await fetchMe();
    assert.equal(unreachableResult, null);
    assert.equal(getStoredToken(), 'tok-keep');

    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: 'جلسة غير صالحة' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    const unauthorizedResult = await fetchMe();
    assert.equal(unauthorizedResult, null);
    assert.equal(getStoredToken(), '');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
