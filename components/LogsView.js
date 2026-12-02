"use client"
import { useState, useEffect, useCallback } from 'react';
import {
  Terminal,
  RefreshCw,
  Trash2,
  Search,
  ChevronDown,
  Copy,
  Check,
  AlertTriangle,
  ServerCrash,
  Globe,
  Cpu,
  Loader2,
} from 'lucide-react';

function formatLogTimestamp(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('it-IT', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

function getSourceBadge(source = '', statusCode = null, level = 'error') {
  if (source.startsWith('nextjs-client')) {
    return {
      label: 'NEXT CLIENT',
      cls: 'bg-amber-100 text-amber-900 border-amber-200',
      icon: Globe,
    };
  }
  if (source.startsWith('nextjs:')) {
    return {
      label: 'NEXT SERVER',
      cls: 'bg-purple-100 text-purple-900 border-purple-200',
      icon: ServerCrash,
    };
  }
  if (source.startsWith('pipelineRunner') || source.startsWith('qaController')) {
    return {
      label: 'PIPELINE / AI',
      cls: 'bg-indigo-100 text-indigo-900 border-indigo-200',
      icon: Cpu,
    };
  }
  if (statusCode && statusCode >= 500) {
    return {
      label: `API ${statusCode}`,
      cls: 'bg-rose-100 text-rose-900 border-rose-200',
      icon: ServerCrash,
    };
  }
  if (statusCode && statusCode >= 400) {
    return {
      label: `API ${statusCode}`,
      cls: 'bg-orange-100 text-orange-900 border-orange-200',
      icon: AlertTriangle,
    };
  }
  return {
    label: level === 'fatal' ? 'CRITICO' : 'ERRORE',
    cls: 'bg-rose-100 text-rose-900 border-rose-200',
    icon: AlertTriangle,
  };
}

export default function LogsView() {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [category, setCategory] = useState('all'); // 'all' | 'api' | 'pipeline' | 'nextjs'
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState(null);
  const [copiedId, setCopiedId] = useState(null);
  const [isClearing, setIsClearing] = useState(false);

  const fetchLogs = useCallback(async (cat = category, q = search, showSpinner = false) => {
    if (showSpinner) setRefreshing(true);
    try {
      const params = new URLSearchParams({ limit: '300', category: cat });
      if (q.trim()) params.set('q', q.trim());
      const res = await fetch(`/api/logs?${params.toString()}`);
      const data = await res.json();
      if (res.ok && Array.isArray(data.logs)) {
        setLogs(data.logs);
      }
    } catch (err) {
      console.error('Errore lettura log:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [category, search]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchLogs(category, search, false);
    }, 200);
    return () => clearTimeout(timer);
  }, [category, search, fetchLogs]);

  const handleDeleteOne = async (e, id) => {
    e.stopPropagation();
    setLogs((prev) => prev.filter((l) => l.id !== id));
    try {
      await fetch(`/api/logs?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch {}
  };

  const handleClearAll = async () => {
    if (logs.length === 0) return;
    if (!confirm('Vuoi svuotare definitivamente tutti i log di errore salvati?')) return;
    setIsClearing(true);
    try {
      const res = await fetch('/api/logs?all=true', { method: 'DELETE' });
      if (res.ok) {
        setLogs([]);
        setExpandedId(null);
      }
    } finally {
      setIsClearing(false);
    }
  };

  const handleCopyLog = (e, log) => {
    e.stopPropagation();
    const payload = JSON.stringify(log, null, 2);
    navigator.clipboard?.writeText(payload);
    setCopiedId(log.id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const count5xx = logs.filter((l) => (l.status_code && l.status_code >= 500) || l.level === 'fatal').length;
  const countPipeline = logs.filter(
    (l) => l.source?.startsWith('pipelineRunner') || l.source?.startsWith('qaController')
  ).length;
  const countClientNext = logs.filter((l) => l.source?.startsWith('nextjs')).length;

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto pb-32 animate-in fade-in slide-in-from-bottom-4 space-y-5">
      {/* Header & Statistiche */}
      <div className="bg-white rounded-3xl p-5 md:p-6 shadow-sm border border-zinc-100 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-zinc-900 text-white flex items-center justify-center shrink-0">
              <Terminal size={20} />
            </div>
            <div>
              <h2 className="text-xl font-black text-zinc-900 leading-tight">Console Log Errori</h2>
              <p className="text-xs text-zinc-500 font-medium">
                Registro centralizzato di tutti gli errori API, Pipeline AI e runtime Next.js (visibile solo a DEV)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => fetchLogs(category, search, true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-800 text-xs font-bold active:scale-95 transition-all disabled:opacity-50"
            >
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
              Aggiorna
            </button>

            <button
              type="button"
              onClick={handleClearAll}
              disabled={isClearing || logs.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold active:scale-95 transition-all disabled:opacity-40"
            >
              {isClearing ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
              Svuota Tutto
            </button>
          </div>
        </div>

        {/* Riepilogo rapido */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
          <div className="rounded-2xl bg-zinc-50 border border-zinc-100 px-4 py-3">
            <p className="text-[11px] font-bold uppercase text-zinc-400">Totale Eventi</p>
            <p className="text-xl font-black text-zinc-900 mt-0.5">{logs.length}</p>
          </div>
          <div className="rounded-2xl bg-rose-50/60 border border-rose-100 px-4 py-3">
            <p className="text-[11px] font-bold uppercase text-rose-500">Errori 500 / Critici</p>
            <p className="text-xl font-black text-rose-900 mt-0.5">{count5xx}</p>
          </div>
          <div className="rounded-2xl bg-indigo-50/60 border border-indigo-100 px-4 py-3">
            <p className="text-[11px] font-bold uppercase text-indigo-500">Pipeline &amp; AI</p>
            <p className="text-xl font-black text-indigo-900 mt-0.5">{countPipeline}</p>
          </div>
          <div className="rounded-2xl bg-amber-50/60 border border-amber-100 px-4 py-3">
            <p className="text-[11px] font-bold uppercase text-amber-600">Next.js Server/Client</p>
            <p className="text-xl font-black text-amber-900 mt-0.5">{countClientNext}</p>
          </div>
        </div>

        {/* Filtri e Ricerca */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1">
          <div className="inline-flex bg-zinc-100 p-1 rounded-xl overflow-x-auto">
            {[
              { id: 'all', label: 'Tutti' },
              { id: 'api', label: 'Rotte API' },
              { id: 'pipeline', label: 'Pipeline / QA' },
              { id: 'nextjs', label: 'Next.js Runtime' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all ${
                  category === tab.id
                    ? 'bg-white text-zinc-900 shadow-sm'
                    : 'text-zinc-500 hover:text-zinc-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative flex-1 sm:max-w-xs">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtra per rotta, errore, operatore..."
              className="w-full bg-zinc-50 border border-zinc-200 rounded-xl pl-9 pr-3 py-2 text-xs font-semibold text-zinc-900 outline-none focus:ring-2 focus:ring-zinc-900"
            />
          </div>
        </div>
      </div>

      {/* Lista Log */}
      {loading ? (
        <div className="bg-white rounded-3xl p-12 text-center border border-zinc-100 flex flex-col items-center gap-2">
          <Loader2 size={26} className="animate-spin text-zinc-400" />
          <p className="text-xs font-bold text-zinc-500">Caricamento log di sistema...</p>
        </div>
      ) : logs.length === 0 ? (
        <div className="bg-white rounded-3xl p-14 text-center border border-zinc-100">
          <div className="w-14 h-14 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-3">
            <Check size={28} strokeWidth={2.5} />
          </div>
          <p className="font-black text-zinc-900 text-base">Nessun errore registrato</p>
          <p className="text-xs text-zinc-500 mt-1">
            Eventuali errori restituiti dalle API, dalla coda AI o da Next.js compariranno qui in tempo reale.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {logs.map((log) => {
            const isOpen = expandedId === log.id;
            const badge = getSourceBadge(log.source || '', log.status_code, log.level);
            const BadgeIcon = badge.icon;

            return (
              <div
                key={log.id}
                onClick={() => setExpandedId(isOpen ? null : log.id)}
                className="bg-white rounded-2xl border border-zinc-200/80 hover:border-zinc-300 shadow-sm overflow-hidden cursor-pointer transition-all"
              >
                <div className="p-4 flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-black uppercase border ${badge.cls}`}
                      >
                        <BadgeIcon size={11} />
                        {badge.label}
                      </span>

                      {log.method && (
                        <span className="px-2 py-0.5 rounded-md bg-zinc-100 text-zinc-700 font-mono text-[10px] font-bold">
                          {log.method}
                        </span>
                      )}

                      <span className="font-mono text-xs font-bold text-zinc-800 break-all">
                        {log.source}
                      </span>

                      {log.worker_code && (
                        <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-bold">
                          Op: {log.worker_code}
                        </span>
                      )}

                      {log.product_id && (
                        <span className="px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-600 font-mono text-[10px] font-semibold">
                          Prod: {log.product_id.slice(0, 8)}…
                        </span>
                      )}

                      <span className="text-[11px] font-medium text-zinc-400 ml-auto">
                        {formatLogTimestamp(log.created_at)}
                      </span>
                    </div>

                    <p className="text-sm font-semibold text-zinc-900 break-words leading-snug">
                      {log.message}
                    </p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => handleCopyLog(e, log)}
                      title="Copia JSON completo"
                      className="p-2 rounded-xl text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition-colors"
                    >
                      {copiedId === log.id ? (
                        <Check size={15} className="text-emerald-600" />
                      ) : (
                        <Copy size={15} />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => handleDeleteOne(e, log.id)}
                      title="Elimina questo log"
                      className="p-2 rounded-xl text-zinc-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                    >
                      <Trash2 size={15} />
                    </button>
                    <ChevronDown
                      size={16}
                      className={`text-zinc-400 transition-transform ${isOpen ? 'rotate-180' : ''}`}
                    />
                  </div>
                </div>

                {isOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="px-4 pb-4 pt-2 border-t border-zinc-100 bg-zinc-950 text-zinc-100 space-y-3 cursor-text"
                  >
                    {log.product_id && (
                      <div className="text-xs font-mono text-zinc-300">
                        <span className="text-zinc-500">product_id: </span>
                        {log.product_id}
                      </div>
                    )}

                    {log.stack && (
                      <div>
                        <p className="text-[10px] font-black uppercase tracking-wider text-zinc-400 mb-1">
                          Stack Trace
                        </p>
                        <pre className="text-[11px] font-mono text-rose-300 whitespace-pre-wrap break-words bg-zinc-900/90 p-3 rounded-xl border border-white/10 max-h-72 overflow-y-auto">
                          {log.stack}
                        </pre>
                      </div>
                    )}

                    {log.metadata && Object.keys(log.metadata).length > 0 && (
                      <div>
                        <p className="text-[10px] font-black uppercase tracking-wider text-zinc-400 mb-1">
                          Dettagli / Contesto Richiesta
                        </p>
                        <pre className="text-[11px] font-mono text-zinc-200 whitespace-pre-wrap break-words bg-zinc-900/90 p-3 rounded-xl border border-white/10 max-h-60 overflow-y-auto">
                          {JSON.stringify(log.metadata, null, 2)}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
