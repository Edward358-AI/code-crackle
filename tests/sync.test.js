import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySnapshot,
  buildSnapshot,
  loadCrackedCount,
  loadDailyStore,
  loadPrefs,
  loadSettings,
  loadStats,
  loadTheme,
  mergeSnapshots,
  MUTE_STORAGE_KEY,
  resetAllData,
  sanitizeSnapshot,
  saveCrackedCount,
  saveDailyStore,
  savePrefs,
  saveSettings,
  saveStats,
  saveTheme,
  SYNC_META_STORAGE_KEY,
} from '../src/state.js';
import { createSessionCookie, readSession } from '../api/_lib/server.js';
import { GET as sessionGet } from '../api/auth/session.js';
import { POST as logoutPost } from '../api/auth/logout.js';
import { createStateHandlers } from '../api/state.js';
import { createSyncManager } from '../src/sync.js';

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(k, String(v));
    },
    removeItem(k) {
      store.delete(k);
    },
  };
}

test('buildSnapshot, sanitizeSnapshot, and applySnapshot exclude theme and strip unsafe keys', () => {
  const src = createMemoryStorage();
  saveTheme(src, 'dark');
  savePrefs(src, 4, 'redacted', 'hard');
  saveCrackedCount(src, 5);
  saveStats(src, { '4-redacted-hard': { cracked: 5, cleanCracked: 4, bestAttempts: 2, streak: 3 } });
  saveSettings(src, { showTimer: false, hideDailyRating: true, haptics: false, reducedMotion: true, autoAdvance: false });
  src.setItem(MUTE_STORAGE_KEY, 'true');

  const snap = buildSnapshot(src, { updatedAt: 1700000000000 });
  assert.equal('theme' in snap, false);
  assert.equal(snap.updatedAt, 1700000000000);

  const dirtyInput = JSON.parse(
    JSON.stringify({
      ...snap,
      theme: 'light',
      stats: {
        ...snap.stats,
        ['x'.repeat(50)]: { cracked: 99 },
      },
      daily: {
        version: 2,
        entries: {
          'not-a-date': { status: 'solved', score: 999 },
          '2026-12-06': { status: 'solved', score: 900, attempts: 2 },
        },
      },
    })
  );
  Object.defineProperty(dirtyInput.stats, '__proto__', { value: { polluted: true }, enumerable: true });

  const clean = sanitizeSnapshot(dirtyInput);
  assert.equal('theme' in clean, false);
  assert.equal(clean.daily.entries['not-a-date'], undefined);
  assert.equal(clean.daily.entries['2026-12-06'].score, 900);
  assert.equal(Object.keys(clean.stats).length, 1);

  const dest = createMemoryStorage();
  saveTheme(dest, 'dark');
  dest.setItem(SYNC_META_STORAGE_KEY, '{"rev":3}');
  applySnapshot(dest, clean);
  assert.equal(loadTheme(dest), 'dark');
  assert.equal(loadCrackedCount(dest), 5);
  assert.equal(loadSettings(dest).showTimer, false);
  assert.equal(dest.getItem(MUTE_STORAGE_KEY), 'true');

  resetAllData(dest);
  assert.equal(loadTheme(dest), 'dark');
  assert.equal(dest.getItem(SYNC_META_STORAGE_KEY), null);
});

test('mergeSnapshots resolves daily conflicts, recomputes live/archive streaks, and merges stats', () => {
  const local = sanitizeSnapshot({
    v: 1,
    updatedAt: 2000,
    prefs: { size: 4, mode: 'ultimate', difficulty: 'nightmare' },
    settings: { showTimer: false, hideDailyRating: true, haptics: true, reducedMotion: false, autoAdvance: true },
    muted: true,
    cracked: 4,
    stats: {
      '4-classic-hard': { cracked: 4, cleanCracked: 3, bestAttempts: 3, streak: 2 },
    },
    daily: {
      version: 2,
      entries: {
        '2026-12-05': { status: 'solved', score: 800, attempts: 3, isArchive: true },
        '2026-12-06': { status: 'solved', score: 900, attempts: 2, isArchive: false },
        '2026-12-07': { status: 'in_progress', attempts: 1, digits: [1, 2, 3, 4], isArchive: false },
      },
      streak: 1,
      maxStreak: 1,
      lastSolvedDateKey: '2026-12-06',
      totalSolved: 2,
      bestScore: 900,
    },
  });

  const remote = sanitizeSnapshot({
    v: 1,
    updatedAt: 1000,
    prefs: { size: 3, mode: 'classic', difficulty: 'medium' },
    settings: { showTimer: true, hideDailyRating: false, haptics: true, reducedMotion: false, autoAdvance: true },
    muted: false,
    cracked: 6,
    stats: {
      '4-classic-hard': { cracked: 3, cleanCracked: 3, bestAttempts: 2, streak: 0 },
      '3-classic-medium': { cracked: 2, cleanCracked: 2, bestAttempts: 1, streak: 2 },
    },
    daily: {
      version: 2,
      entries: {
        '2026-12-06': { status: 'solved', score: 1000, attempts: 1, isArchive: false },
        '2026-12-07': { status: 'solved', score: 900, attempts: 2, isArchive: false },
        '2026-12-08': { status: 'solved', score: 750, attempts: 4, isArchive: true },
      },
      streak: 2,
      maxStreak: 4,
      lastSolvedDateKey: '2026-12-07',
      totalSolved: 3,
      bestScore: 1000,
    },
  });

  const merged = mergeSnapshots(local, remote, '2026-12-07');
  // Completed beats in_progress; higher score wins on same day; archive excluded from streak
  assert.equal(merged.daily.entries['2026-12-06'].score, 1000);
  assert.equal(merged.daily.entries['2026-12-07'].status, 'solved');
  assert.equal(merged.daily.streak, 2);
  assert.equal(merged.daily.maxStreak, 4);
  assert.equal(merged.daily.lastSolvedDateKey, '2026-12-07');
  assert.equal(merged.daily.totalSolved, 4);
  assert.equal(merged.daily.bestScore, 1000);

  // Freeplay stats merge
  assert.deepEqual(merged.stats['4-classic-hard'], {
    cracked: 4,
    cleanCracked: 3,
    bestAttempts: 2,
    streak: 2,
  });
  assert.equal(merged.cracked, 6);

  // Newer updatedAt wins prefs/settings/muted
  assert.deepEqual(merged.prefs, { size: 4, mode: 'ultimate', difficulty: 'nightmare' });
  assert.equal(merged.settings.showTimer, false);
  assert.equal(merged.muted, true);

  // Locked out today resets live streak to 0 while keeping maxStreak
  const lockedLocal = sanitizeSnapshot({
    ...local,
    daily: {
      ...local.daily,
      entries: {
        '2026-12-06': { status: 'solved', score: 1000, attempts: 1, isArchive: false },
        '2026-12-07': { status: 'locked_out', score: 0, attempts: 5, isArchive: false },
      },
      maxStreak: 5,
    },
  });
  const afterLockout = mergeSnapshots(lockedLocal, { v: 1, daily: { version: 2, entries: {} } }, '2026-12-07');
  assert.equal(afterLockout.daily.streak, 0);
  assert.equal(afterLockout.daily.maxStreak, 5);
});

test('session cookies and API handlers enforce auth, CSRF, size limit, optimistic concurrency, and delete', async () => {
  const prevEnv = {
    DATABASE_URL: process.env.DATABASE_URL,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    SESSION_SECRET: process.env.SESSION_SECRET,
  };
  process.env.DATABASE_URL = 'postgres://user:pass@localhost/db';
  process.env.GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
  process.env.SESSION_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef';

  try {
    const user = { sub: 'google-sub-123', email: 'player@example.com', name: 'Player' };
    const setCookie = await createSessionCookie(user, new Request('http://localhost/api/auth/google'));
    const cookiePair = setCookie.split(';')[0];
    assert.ok(cookiePair.startsWith('cc_session='));

    const parsedUser = await readSession(
      new Request('http://localhost/api/state', { headers: { cookie: cookiePair } })
    );
    assert.deepEqual(parsedUser, user);

    // session GET
    const sessRes = await sessionGet(
      new Request('http://localhost/api/auth/session', { headers: { cookie: cookiePair } })
    );
    const sessBody = await sessRes.json();
    assert.equal(sessBody.configured, true);
    assert.equal(sessBody.user.sub, user.sub);

    // logout POST
    const logoutBad = await logoutPost(
      new Request('http://localhost/api/auth/logout', {
        method: 'POST',
        headers: { origin: 'https://evil.example', host: 'localhost' },
      })
    );
    assert.equal(logoutBad.status, 403);

    const logoutOk = await logoutPost(
      new Request('http://localhost/api/auth/logout', {
        method: 'POST',
        headers: { origin: 'http://localhost', host: 'localhost' },
      })
    );
    assert.equal(logoutOk.status, 200);
    assert.ok(logoutOk.headers.get('set-cookie').includes('Max-Age=0'));

    // Mock Neon Postgres store for api/state.js
    const rows = new Map();
    const mockSql = async (strings, ...values) => {
      const q = strings.join(' ').replace(/\s+/g, ' ').trim();
      if (q.startsWith('SELECT state, rev, updated_at FROM user_saves')) {
        const row = rows.get(values[0]);
        return row ? [row] : [];
      }
      if (q.includes('ON CONFLICT (google_sub) DO UPDATE')) {
        const [sub, email, name, stateJson] = values;
        const prev = rows.get(sub);
        const next = {
          email,
          display_name: name,
          state: JSON.parse(stateJson),
          rev: prev ? prev.rev + 1 : 1,
          updated_at: '2026-12-08T00:00:00Z',
        };
        rows.set(sub, next);
        return [{ rev: next.rev, updated_at: next.updated_at }];
      }
      if (q.includes('ON CONFLICT (google_sub) DO NOTHING')) {
        const [sub, email, name, stateJson] = values;
        if (rows.has(sub)) return [];
        const next = {
          email,
          display_name: name,
          state: JSON.parse(stateJson),
          rev: 1,
          updated_at: '2026-12-08T00:00:00Z',
        };
        rows.set(sub, next);
        return [{ rev: 1, updated_at: next.updated_at }];
      }
      if (q.startsWith('UPDATE user_saves')) {
        const [email, name, stateJson, sub, baseRev] = values;
        const prev = rows.get(sub);
        if (!prev || prev.rev !== baseRev) return [];
        const next = {
          email,
          display_name: name,
          state: JSON.parse(stateJson),
          rev: prev.rev + 1,
          updated_at: '2026-12-08T00:01:00Z',
        };
        rows.set(sub, next);
        return [{ rev: next.rev, updated_at: next.updated_at }];
      }
      if (q.startsWith('DELETE FROM user_saves')) {
        rows.delete(values[0]);
        return [];
      }
      throw new Error(`Unexpected SQL in mock: ${q}`);
    };

    const { GET, PUT, DELETE } = createStateHandlers({ getSql: () => mockSql });

    // 401 unauthenticated
    assert.equal((await GET(new Request('http://localhost/api/state'))).status, 401);

    // 403 cross-site
    assert.equal(
      (
        await PUT(
          new Request('http://localhost/api/state', {
            method: 'PUT',
            headers: { cookie: cookiePair, 'sec-fetch-site': 'cross-site' },
            body: '{}',
          })
        )
      ).status,
      403
    );

    // 413 oversized payload
    assert.equal(
      (
        await PUT(
          new Request('http://localhost/api/state', {
            method: 'PUT',
            headers: { cookie: cookiePair, host: 'localhost', origin: 'http://localhost' },
            body: 'x'.repeat(131073),
          })
        )
      ).status,
      413
    );

    // 400 invalid snapshot
    assert.equal(
      (
        await PUT(
          new Request('http://localhost/api/state', {
            method: 'PUT',
            headers: { cookie: cookiePair, host: 'localhost', origin: 'http://localhost' },
            body: JSON.stringify({ baseRev: 0, state: { v: 99 } }),
          })
        )
      ).status,
      400
    );

    const sampleState = { v: 1, cracked: 3, daily: { version: 2, entries: {} } };

    // Initial GET -> exists: false
    const g0 = await (await GET(new Request('http://localhost/api/state', { headers: { cookie: cookiePair } }))).json();
    assert.equal(g0.exists, false);

    // PUT create (baseRev: 0) -> rev: 1
    const p1 = await PUT(
      new Request('http://localhost/api/state', {
        method: 'PUT',
        headers: { cookie: cookiePair, host: 'localhost', origin: 'http://localhost' },
        body: JSON.stringify({ baseRev: 0, state: sampleState }),
      })
    );
    assert.equal(p1.status, 200);
    assert.equal((await p1.json()).rev, 1);

    // PUT update (baseRev: 1) -> rev: 2
    const p2 = await PUT(
      new Request('http://localhost/api/state', {
        method: 'PUT',
        headers: { cookie: cookiePair, host: 'localhost', origin: 'http://localhost' },
        body: JSON.stringify({ baseRev: 1, state: { ...sampleState, cracked: 4 } }),
      })
    );
    assert.equal(p2.status, 200);
    assert.equal((await p2.json()).rev, 2);

    // Stale baseRev: 1 -> 409 conflict with rev: 2
    const conflict = await PUT(
      new Request('http://localhost/api/state', {
        method: 'PUT',
        headers: { cookie: cookiePair, host: 'localhost', origin: 'http://localhost' },
        body: JSON.stringify({ baseRev: 1, state: { ...sampleState, cracked: 9 } }),
      })
    );
    assert.equal(conflict.status, 409);
    const conflictBody = await conflict.json();
    assert.equal(conflictBody.rev, 2);
    assert.equal(conflictBody.state.cracked, 4);

    // force: true -> overwrites and increments rev to 3
    const forced = await PUT(
      new Request('http://localhost/api/state', {
        method: 'PUT',
        headers: { cookie: cookiePair, host: 'localhost', origin: 'http://localhost' },
        body: JSON.stringify({ baseRev: 0, force: true, state: { ...sampleState, cracked: 10 } }),
      })
    );
    assert.equal(forced.status, 200);
    assert.equal((await forced.json()).rev, 3);

    // DELETE removes row and clears session cookie
    const del = await DELETE(
      new Request('http://localhost/api/state', {
        method: 'DELETE',
        headers: { cookie: cookiePair, host: 'localhost', origin: 'http://localhost' },
      })
    );
    assert.equal(del.status, 200);
    assert.ok(del.headers.get('set-cookie').includes('Max-Age=0'));
    assert.equal(rows.size, 0);
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('createSyncManager awaits in-flight PUT before DELETE on resetCloud and preserves local data', async () => {
  const storage = createMemoryStorage();
  saveCrackedCount(storage, 7);
  const origFetch = globalThis.fetch;
  const calls = [];
  let releasePut;
  const putGate = new Promise((resolve) => {
    releasePut = resolve;
  });

  globalThis.fetch = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    calls.push(`${method} ${url}`);
    if (url === '/api/auth/session') {
      return new Response(
        JSON.stringify({
          configured: true,
          googleClientId: 'cid',
          user: { sub: 'u1', email: 'a@b.com', name: 'A' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (url === '/api/state' && method === 'GET') {
      return new Response(JSON.stringify({ exists: false, rev: 0, state: null }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url === '/api/state' && method === 'PUT') {
      await putGate;
      return new Response(JSON.stringify({ rev: 1, updatedAt: '2026-12-08T00:00:00Z' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url === '/api/state' && method === 'DELETE') {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    throw new Error(`Unexpected fetch ${method} ${url}`);
  };

  try {
    const sync = createSyncManager({
      storage,
      getTodayKey: () => '2026-12-07',
      onRemoteApplied: () => {},
      onStatusChange: () => {},
    });

    const initPromise = sync.init();
    await new Promise((r) => setTimeout(r, 10));
    const resetPromise = sync.resetCloud();
    // DELETE must not fire before the in-flight PUT resolves
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(calls, ['GET /api/auth/session', 'GET /api/state', 'PUT /api/state']);

    releasePut();
    await initPromise;
    const res = await resetPromise;
    assert.deepEqual(res, { ok: true });
    assert.deepEqual(calls, [
      'GET /api/auth/session',
      'GET /api/state',
      'PUT /api/state',
      'DELETE /api/state',
    ]);
    assert.equal(sync.getState().user, null);
    assert.equal(storage.getItem(SYNC_META_STORAGE_KEY), null);
    assert.equal(loadCrackedCount(storage), 7);
  } finally {
    globalThis.fetch = origFetch;
  }
});
