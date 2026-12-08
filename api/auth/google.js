import {
  checkSameOrigin,
  createSessionCookie,
  isSyncConfigured,
  jsonResponse,
  verifyGoogleCredential,
} from '../_lib/server.js';

export async function POST(request) {
  if (!isSyncConfigured()) {
    return jsonResponse({ error: 'Cloud sync is not configured.' }, 503);
  }
  if (!checkSameOrigin(request)) {
    return jsonResponse({ error: 'Forbidden origin.' }, 403);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON body.' }, 400);
  }

  const credential = typeof body?.credential === 'string' ? body.credential.trim() : '';
  if (!credential) {
    return jsonResponse({ error: 'Missing Google credential.' }, 400);
  }

  try {
    const user = await verifyGoogleCredential(credential);
    const cookie = await createSessionCookie(user, request);
    return jsonResponse({ user }, 200, { 'Set-Cookie': cookie });
  } catch {
    return jsonResponse({ error: 'Invalid or expired Google credential.' }, 401);
  }
}
