"use client"
import { useEffect } from 'react';
import { reportClientError } from '../../components/ClientErrorMonitor';

export default function ErrorBoundary({ error, reset }) {
  useEffect(() => {
    reportClientError({
      source: 'nextjs-client:error-boundary',
      message: error?.message || 'Errore rendering componente Next.js',
      stack: error?.stack || null,
      metadata: { digest: error?.digest || null },
    });
  }, [error]);

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 flex flex-col items-center justify-center p-6 text-center">
      <div className="bg-white border border-zinc-200 rounded-3xl p-8 max-w-md w-full shadow-lg space-y-4">
        <h2 className="text-xl font-black text-zinc-900">Si è verificato un imprevisto</h2>
        <p className="text-sm text-zinc-600 break-words">
          {error?.message || "L'errore è stato registrato automaticamente nei log di sistema."}
        </p>
        <button
          type="button"
          onClick={() => reset()}
          className="w-full py-3 rounded-xl bg-zinc-900 text-white text-sm font-bold hover:bg-zinc-800 active:scale-95 transition-all"
        >
          Riprova
        </button>
      </div>
    </div>
  );
}
