"use client"
import { useEffect } from 'react';

function getStoredWorkerCode() {
  try {
    const raw = localStorage.getItem('drestige_worker');
    if (!raw) return null;
    return JSON.parse(raw)?.code || null;
  } catch {
    return null;
  }
}

export function reportClientError({
  source = 'nextjs-client',
  message = 'Errore client',
  stack = null,
  statusCode = null,
  method = null,
  metadata = {},
}) {
  try {
    if (typeof window === 'undefined') return;
    const payload = JSON.stringify({
      level: 'error',
      source,
      method,
      statusCode,
      message: String(message || 'Errore client').slice(0, 3000),
      stack: stack ? String(stack).slice(0, 10000) : null,
      workerCode: getStoredWorkerCode(),
      metadata: {
        href: window.location?.href || '',
        userAgent: navigator?.userAgent || '',
        ...metadata,
      },
    });

    fetch('/api/logs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true,
    }).catch(() => {});
  } catch {}
}

export default function ClientErrorMonitor() {
  useEffect(() => {
    const handleWindowError = (event) => {
      const msg = event?.message || event?.error?.message || 'Uncaught window error';
      // Ignora ResizeObserver benigno dei browser
      if (/ResizeObserver loop/i.test(msg)) return;
      reportClientError({
        source: 'nextjs-client:window.onerror',
        message: msg,
        stack: event?.error?.stack || `${event?.filename || ''}:${event?.lineno || 0}:${event?.colno || 0}`,
      });
    };

    const handleUnhandledRejection = (event) => {
      const reason = event?.reason;
      const msg =
        typeof reason === 'string'
          ? reason
          : reason?.message || 'Unhandled Promise Rejection';
      reportClientError({
        source: 'nextjs-client:unhandledrejection',
        message: msg,
        stack: reason?.stack || null,
      });
    };

    window.addEventListener('error', handleWindowError);
    window.addEventListener('unhandledrejection', handleUnhandledRejection);

    return () => {
      window.removeEventListener('error', handleWindowError);
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
    };
  }, []);

  return null;
}
