import { neon } from '@neondatabase/serverless';
import { createRemoteJWKSet, jwtVerify, SignJWT } from 'jose';

const SESSION_COOKIE = 'cc_session';
const SESSION_MAX_AGE = 60 * 60 * 24 * 30;
const GOOGLE_JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

let _sql = null;

export function getSql() {
  if (!_sql) {
    _sql = neon(process.env.DATABASE_URL);
  }
  return _sql;
}

export function isSyncConfigured() {
  return Boolean(
    process.env.DATABASE_URL &&
      process.env.GOOGLE_CLIENT_ID &&
      process.env.SESSION_SECRET
  );
}

function getSessionSecret() {
  return new TextEncoder().encode(process.env.SESSION_SECRET);
}

function isSecureRequest(request) {
  return (
    request.headers.get('x-forwarded-proto') === 'https' ||
    request.url.startsWith('https://')
  );
}

function formatCookie(value, maxAge, request) {
  const secure = isSecureRequest(request) ? '; Secure' : '';
  return `${SESSION_COOKIE}=${value}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export async function verifyGoogleCredential(credential) {
  const { payload } = await jwtVerify(credential, GOOGLE_JWKS, {
    issuer: ['https://accounts.google.com', 'accounts.google.com'],
    audience: process.env.GOOGLE_CLIENT_ID,
  });
  if (typeof payload.sub !== 'string' || !payload.sub || payload.email_verified !== true) {
    throw new Error('Invalid Google account claims');
  }
  return {
    sub: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : '',
    name: typeof payload.name === 'string' ? payload.name : '',
  };
}

export async function createSessionCookie(user, request) {
  const token = await new SignJWT({
    sub: user.sub,
    email: user.email ?? '',
    name: user.name ?? '',
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('30d')
    .sign(getSessionSecret());
  return formatCookie(token, SESSION_MAX_AGE, request);
}

export function clearSessionCookie(request) {
  return formatCookie('', 0, request);
}

function parseCookieValue(cookieHeader, name) {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return part.slice(idx + 1).trim();
    }
  }
  return null;
}

export async function readSession(request) {
  if (!process.env.SESSION_SECRET) return null;
  const token = parseCookieValue(request.headers.get('cookie'), SESSION_COOKIE);
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, getSessionSecret(), { algorithms: ['HS256'] });
    if (typeof payload.sub !== 'string' || !payload.sub) return null;
    return {
      sub: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : '',
      name: typeof payload.name === 'string' ? payload.name : '',
    };
  } catch {
    return null;
  }
}

export function checkSameOrigin(request) {
  const sfs = request.headers.get('sec-fetch-site');
  if (sfs && sfs !== 'same-origin' && sfs !== 'none') return false;
  const origin = request.headers.get('origin');
  if (!origin) return true;
  let requestHost = request.headers.get('x-forwarded-host') || request.headers.get('host');
  if (!requestHost) {
    try {
      requestHost = new URL(request.url).host;
    } catch {
      return false;
    }
  }
  try {
    return new URL(origin).host === requestHost;
  } catch {
    return false;
  }
}

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}
