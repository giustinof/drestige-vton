import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { isDevWorker } from './roles.js';

export { isDevWorker };

export const SESSION_COOKIE_NAME = 'drestige_session';
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 giorni

function getSigningSecret() {
  return (
    process.env.AUTH_SECRET ||
    process.env.CRON_SECRET ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    'drestige-vton-dev-secret'
  );
}

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(input) {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf8');
}

function signPayload(encodedPayload) {
  return crypto
    .createHmac('sha256', getSigningSecret())
    .update(encodedPayload)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export function createSessionToken(worker) {
  const payload = {
    workerId: worker.id,
    code: worker.code,
    name: worker.name,
    exp: Date.now() + SESSION_MAX_AGE_SECONDS * 1000,
  };
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const signature = signPayload(encoded);
  return `${encoded}.${signature}`;
}

export function verifySessionToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;

  const [encoded, providedSig] = token.split('.');
  if (!encoded || !providedSig) return null;

  const expectedSig = signPayload(encoded);
  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const payload = JSON.parse(base64UrlDecode(encoded));
    if (!payload?.workerId || !payload?.exp || payload.exp < Date.now()) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function setSessionCookie(response, worker) {
  const token = createSessionToken(worker);
  response.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  return response;
}

export function clearSessionCookie(response) {
  response.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
  return response;
}

export function requireWorkerAuth(req) {
  const cronSecret = process.env.CRON_SECRET;
  const apiKey = req.headers.get('x-api-key');
  if (cronSecret && apiKey && apiKey === cronSecret) {
    return { authorized: true, isSystem: true, worker: null };
  }

  const cookieToken = req.cookies?.get?.(SESSION_COOKIE_NAME)?.value;
  const worker = verifySessionToken(cookieToken);
  if (worker) {
    return {
      authorized: true,
      isSystem: false,
      isDev: isDevWorker(worker),
      worker,
    };
  }

  return {
    authorized: false,
    isDev: false,
    worker: null,
    response: NextResponse.json(
      { error: 'Non autorizzato. Effettua il login operatore.' },
      { status: 401 }
    ),
  };
}

export function requireDevAuth(req) {
  const auth = requireWorkerAuth(req);
  if (!auth.authorized) return auth;
  if (auth.isSystem || isDevWorker(auth.worker)) {
    return { ...auth, isDev: true };
  }
  return {
    authorized: false,
    isDev: false,
    worker: auth.worker,
    response: NextResponse.json(
      { error: 'Accesso riservato agli utenti DEV.' },
      { status: 403 }
    ),
  };
}
