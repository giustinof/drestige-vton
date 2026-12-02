import { createClient } from '@supabase/supabase-js';

const SESSION_COOKIE_NAME = 'drestige_session';

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return createClient(url, key);
}

function truncateText(val, maxLen = 4000) {
  if (!val) return null;
  const str = typeof val === 'string' ? val : String(val);
  return str.length > maxLen ? `${str.slice(0, maxLen)}… [troncato]` : str;
}

function sanitizeMetadata(meta) {
  if (!meta || typeof meta !== 'object') return {};
  try {
    const json = JSON.stringify(meta, (key, value) => {
      if (typeof value === 'string') {
        if (value.startsWith('data:image/') || value.length > 1500) {
          return `${value.slice(0, 200)}… [${value.length} chars]`;
        }
      }
      return value;
    });
    return JSON.parse(json);
  } catch {
    return {};
  }
}

function extractWorkerCodeFromRequest(req) {
  try {
    const rawCookie =
      req?.cookies?.get?.(SESSION_COOKIE_NAME)?.value ||
      (req?.headers?.get?.('cookie') || '')
        .split(';')
        .map((c) => c.trim())
        .find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`))
        ?.split('=')[1];

    if (!rawCookie || !rawCookie.includes('.')) return null;
    const [encoded] = rawCookie.split('.');
    const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const decoded = JSON.parse(
      Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf8')
    );
    return decoded?.code || null;
  } catch {
    return null;
  }
}

function isValidUuid(val) {
  return (
    typeof val === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim())
  );
}

const capturedRequestErrors = new WeakMap();

/**
 * Permette a una route API di allegare l'eccezione originale (con stack trace completo e productId)
 * prima di restituire la risposta HTTP di errore, evitando doppi inserimenti.
 */
export function attachRequestError(req, error, extra = {}) {
  if (req && typeof req === 'object') {
    capturedRequestErrors.set(req, { error, extra });
  }
}

/**
 * Salva un errore (API, pipeline, Next.js server o client) in public.app_error_logs senza mai sollevare eccezioni.
 */
export async function logAppError({
  level = 'error',
  source = 'unknown',
  method = null,
  statusCode = null,
  message = 'Errore sconosciuto',
  error = null,
  stack = null,
  workerCode = null,
  productId = null,
  metadata = {},
}) {
  try {
    const supabase = getSupabase();
    if (!supabase) return;

    const finalMessage =
      truncateText(message || error?.message || 'Errore sconosciuto', 4000) ||
      'Errore sconosciuto';
    const finalStack = truncateText(stack || error?.stack || null, 12000);
    const cleanSource = truncateText(source || 'unknown', 255) || 'unknown';

    await supabase.from('app_error_logs').insert([
      {
        level: ['warn', 'error', 'fatal'].includes(level) ? level : 'error',
        source: cleanSource,
        method: method ? String(method).toUpperCase().slice(0, 16) : null,
        status_code: typeof statusCode === 'number' ? statusCode : null,
        message: finalMessage,
        stack: finalStack,
        worker_code: workerCode ? String(workerCode).slice(0, 64) : null,
        product_id: isValidUuid(productId) ? productId.trim() : null,
        metadata: sanitizeMetadata(metadata),
      },
    ]);
  } catch (logErr) {
    console.error('[ErrorLogger] Impossibile salvare log su DB:', logErr?.message || logErr);
  }
}

/**
 * Wrapper per route handler Next.js: intercetta e salva automaticamente su Supabase:
 * 1) Qualsiasi risposta HTTP >= 400 restituita dall'API (400, 401, 403, 404, 500...)
 * 2) Qualsiasi eccezione non gestita sollevata dall'API (con stack trace completo)
 */
export function withApiErrorLogging(routePath, handler) {
  return async function wrappedRouteHandler(req, context) {
    const method = req?.method || 'POST';
    const workerCode = extractWorkerCodeFromRequest(req);

    try {
      const response = await handler(req, context);

      if (response && typeof response.status === 'number' && response.status >= 400) {
        const attached = req ? capturedRequestErrors.get(req) : null;
        let errMessage = `HTTP ${response.status} su ${routePath}`;
        let respPayload = null;

        try {
          const cloned = response.clone();
          const ct = cloned.headers.get('content-type') || '';
          if (ct.includes('application/json')) {
            respPayload = await cloned.json();
            errMessage =
              respPayload?.error ||
              respPayload?.message ||
              attached?.error?.message ||
              errMessage;
          } else {
            const txt = await cloned.text();
            if (txt) errMessage = txt;
          }
        } catch {}

        await logAppError({
          level: response.status >= 500 ? 'error' : 'warn',
          source: routePath,
          method,
          statusCode: response.status,
          message: errMessage,
          error: attached?.error || null,
          workerCode: attached?.extra?.workerCode || workerCode,
          productId: attached?.extra?.productId || null,
          metadata: {
            url: req?.url || routePath,
            ...(attached?.extra?.metadata || {}),
            ...(respPayload ? { response: respPayload } : {}),
          },
        });
      }

      return response;
    } catch (uncaughtErr) {
      console.error(`[API Uncaught ${routePath}]`, uncaughtErr);
      const attached = req ? capturedRequestErrors.get(req) : null;

      await logAppError({
        level: 'fatal',
        source: routePath,
        method,
        statusCode: 500,
        message: uncaughtErr?.message || 'Eccezione API non gestita',
        error: uncaughtErr,
        workerCode: attached?.extra?.workerCode || workerCode,
        productId: attached?.extra?.productId || null,
        metadata: {
          url: req?.url || routePath,
          ...(attached?.extra?.metadata || {}),
        },
      });

      return Response.json(
        { error: uncaughtErr?.message || 'Errore interno del server' },
        { status: 500 }
      );
    }
  };
}
