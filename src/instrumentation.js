import { logAppError } from '../lib/errorLogger';

/**
 * Hook nativo Next.js (App Router) per intercettare qualsiasi errore server-side
 * non gestito (RSC, rendering SSR, route handlers, middleware).
 */
export async function onRequestError(err, request, context) {
  const routePath = context?.routePath || request?.path || 'nextjs-server';
  const method = request?.method || null;

  await logAppError({
    level: 'fatal',
    source: `nextjs:${context?.routeType || 'server'}:${routePath}`,
    method,
    statusCode: 500,
    message: err?.message || 'Errore runtime Next.js Server',
    error: err,
    metadata: {
      routerKind: context?.routerKind,
      routePath: context?.routePath,
      routeType: context?.routeType,
      renderSource: context?.renderSource,
      digest: err?.digest || null,
    },
  });
}
