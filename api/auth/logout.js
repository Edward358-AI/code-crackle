import { checkSameOrigin, clearSessionCookie, jsonResponse } from '../_lib/server.js';

export async function POST(request) {
  if (!checkSameOrigin(request)) {
    return jsonResponse({ error: 'Forbidden origin.' }, 403);
  }
  return jsonResponse({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie(request) });
}
