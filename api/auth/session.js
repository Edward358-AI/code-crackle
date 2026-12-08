import { isSyncConfigured, jsonResponse, readSession } from '../_lib/server.js';

export async function GET(request) {
  if (!isSyncConfigured()) {
    return jsonResponse({ configured: false, user: null });
  }
  const user = await readSession(request);
  return jsonResponse({
    configured: true,
    googleClientId: process.env.GOOGLE_CLIENT_ID,
    user,
  });
}
