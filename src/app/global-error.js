"use client"
import { useEffect } from 'react';
import { reportClientError } from '../../components/ClientErrorMonitor';

export default function GlobalError({ error, reset }) {
  useEffect(() => {
    reportClientError({
      source: 'nextjs-client:global-error',
      message: error?.message || 'Errore critico root layout Next.js',
      stack: error?.stack || null,
      metadata: { digest: error?.digest || null },
    });
  }, [error]);

  return (
    <html lang="it">
      <body className="min-h-screen bg-zinc-950 text-white flex items-center justify-center p-6 text-center font-sans">
        <div className="bg-zinc-900 border border-zinc-800 rounded-3xl p-8 max-w-md w-full space-y-4">
          <h2 className="text-xl font-bold">Errore Critico Applicazione</h2>
          <p className="text-sm text-zinc-400 break-words">
            {error?.message || "L'anomalia è stata registrata nei log di sistema."}
          </p>
          <button
            type="button"
            onClick={() => reset()}
            className="w-full py-3 rounded-xl bg-white text-black text-sm font-bold"
          >
            Ricarica App
          </button>
        </div>
      </body>
    </html>
  );
}
