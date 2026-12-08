import { sanitizeSnapshot } from '../src/state.js';
import {
  checkSameOrigin,
  clearSessionCookie,
  getSql,
  isSyncConfigured,
  jsonResponse,
  readSession,
} from './_lib/server.js';

const MAX_STATE_BYTES = 131072; // 128 KB

export function createStateHandlers(deps = {}) {
  const {
    getSql: resolveSql = getSql,
    isSyncConfigured: checkConfigured = isSyncConfigured,
    readSession: getSession = readSession,
    checkSameOrigin: verifyOrigin = checkSameOrigin,
    clearSessionCookie: makeClearCookie = clearSessionCookie,
  } = deps;

  async function GET(request) {
    if (!checkConfigured()) {
      return jsonResponse({ error: 'Cloud sync is not configured.' }, 503);
    }
    const user = await getSession(request);
    if (!user) {
      return jsonResponse({ error: 'Unauthorized.' }, 401);
    }

    const sql = resolveSql();
    const rows = await sql`
      SELECT state, rev, updated_at
      FROM user_saves
      WHERE google_sub = ${user.sub}
    `;
    const row = rows[0];
    if (!row) {
      return jsonResponse({ exists: false, rev: 0, state: null });
    }
    return jsonResponse({
      exists: true,
      rev: row.rev,
      updatedAt: row.updated_at,
      state: row.state,
    });
  }

  async function PUT(request) {
    if (!checkConfigured()) {
      return jsonResponse({ error: 'Cloud sync is not configured.' }, 503);
    }
    if (!verifyOrigin(request)) {
      return jsonResponse({ error: 'Forbidden origin.' }, 403);
    }
    const user = await getSession(request);
    if (!user) {
      return jsonResponse({ error: 'Unauthorized.' }, 401);
    }

    const rawText = await request.text();
    if (new TextEncoder().encode(rawText).byteLength > MAX_STATE_BYTES) {
      return jsonResponse({ error: 'Save payload exceeds 128 KB limit.' }, 413);
    }

    let body;
    try {
      body = JSON.parse(rawText);
    } catch {
      return jsonResponse({ error: 'Invalid JSON body.' }, 400);
    }

    const force = Boolean(body?.force);
    const baseRev = body?.baseRev;
    if (!force && (!Number.isInteger(baseRev) || baseRev < 0)) {
      return jsonResponse({ error: 'Invalid baseRev.' }, 400);
    }

    const cleanState = sanitizeSnapshot(body?.state);
    if (!cleanState) {
      return jsonResponse({ error: 'Invalid save snapshot.' }, 400);
    }

    const sql = resolveSql();
    const stateJson = JSON.stringify(cleanState);

    let savedRows;
    if (force) {
      savedRows = await sql`
        INSERT INTO user_saves (google_sub, email, display_name, state, rev)
        VALUES (${user.sub}, ${user.email}, ${user.name}, ${stateJson}::jsonb, 1)
        ON CONFLICT (google_sub) DO UPDATE SET
          email = EXCLUDED.email,
          display_name = EXCLUDED.display_name,
          state = EXCLUDED.state,
          rev = user_saves.rev + 1,
          updated_at = now()
        RETURNING rev, updated_at
      `;
    } else if (baseRev === 0) {
      savedRows = await sql`
        INSERT INTO user_saves (google_sub, email, display_name, state, rev)
        VALUES (${user.sub}, ${user.email}, ${user.name}, ${stateJson}::jsonb, 1)
        ON CONFLICT (google_sub) DO NOTHING
        RETURNING rev, updated_at
      `;
    } else {
      savedRows = await sql`
        UPDATE user_saves
        SET email = ${user.email},
            display_name = ${user.name},
            state = ${stateJson}::jsonb,
            rev = rev + 1,
            updated_at = now()
        WHERE google_sub = ${user.sub} AND rev = ${baseRev}
        RETURNING rev, updated_at
      `;
    }

    if (savedRows.length > 0) {
      return jsonResponse({
        rev: savedRows[0].rev,
        updatedAt: savedRows[0].updated_at,
      });
    }

    const existingRows = await sql`
      SELECT state, rev, updated_at
      FROM user_saves
      WHERE google_sub = ${user.sub}
    `;
    const existing = existingRows[0];
    return jsonResponse(
      {
        error: 'conflict',
        rev: existing?.rev ?? 0,
        updatedAt: existing?.updated_at ?? null,
        state: existing?.state ?? null,
      },
      409
    );
  }

  async function DELETE(request) {
    if (!checkConfigured()) {
      return jsonResponse({ error: 'Cloud sync is not configured.' }, 503);
    }
    if (!verifyOrigin(request)) {
      return jsonResponse({ error: 'Forbidden origin.' }, 403);
    }
    const user = await getSession(request);
    if (!user) {
      return jsonResponse({ error: 'Unauthorized.' }, 401);
    }

    const sql = resolveSql();
    await sql`
      DELETE FROM user_saves
      WHERE google_sub = ${user.sub}
    `;
    return jsonResponse({ ok: true }, 200, { 'Set-Cookie': makeClearCookie(request) });
  }

  return { GET, PUT, DELETE };
}

export const { GET, PUT, DELETE } = createStateHandlers();
