"use client"
import { useState, useEffect, useCallback } from 'react';
import {
  Settings,
  Sparkles,
  Layers,
  Check,
  Loader2,
  BrainCircuit,
  KeyRound,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Image as ImageIcon,
} from 'lucide-react';

export default function SettingsView() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [settings, setSettings] = useState({
    image_provider: 'photoroom',
    gemini_model: 'gemini-3-pro-image-preview',
    gemini_pre_analyzer: true,
    updated_at: null,
  });

  const [geminiModels, setGeminiModels] = useState([
    {
      id: 'gemini-3-pro-image-preview',
      label: 'Gemini 3 Pro Image Preview (Massima qualità)',
      estCostEur: 0.12,
      badge: 'Max Qualità • ~0,12 €/foto',
    },
    {
      id: 'gemini-3.1-flash-image-preview',
      label: 'Gemini 3.1 Flash Image Preview (Bilanciato)',
      estCostEur: 0.04,
      badge: 'Flash 3.1 • ~0,04 €/foto',
    },
    {
      id: 'gemini-2.5-flash-image',
      label: 'Gemini 2.5 Flash Image (Economico)',
      estCostEur: 0.036,
      badge: 'Economico • ~0,036 €/foto',
    },
  ]);

  const [envStatus, setEnvStatus] = useState({
    GEMINI_API_KEY: false,
    PHOTOROOM_API_KEY: false,
    OPENAI_API_KEY: false,
    DEEPSEEK_API_KEY: false,
  });

  const fetchSettings = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/settings');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Errore lettura impostazioni');

      if (data.settings) setSettings(data.settings);
      if (Array.isArray(data.geminiModels) && data.geminiModels.length > 0) {
        setGeminiModels(data.geminiModels);
      }
      if (data.envStatus) setEnvStatus(data.envStatus);
    } catch (err) {
      setErrorMsg(err.message || 'Errore caricamento impostazioni');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSettings();
  }, [fetchSettings]);

  const persistUpdate = async (patch) => {
    const optimistic = { ...settings, ...patch };
    setSettings(optimistic);
    setSaving(true);
    setErrorMsg('');
    setSavedToast('');
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(optimistic),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Errore salvataggio impostazioni');

      if (data.settings) setSettings(data.settings);
      setSavedToast('Impostazioni pipeline aggiornate in tempo reale');
      setTimeout(() => setSavedToast(''), 3000);
    } catch (err) {
      setErrorMsg(err.message || 'Errore salvataggio impostazioni');
      fetchSettings();
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto p-6 flex items-center justify-center py-24 text-zinc-500 font-semibold gap-2.5">
        <Loader2 size={20} className="animate-spin text-indigo-600" />
        Caricamento impostazioni pipeline AI...
      </div>
    );
  }

  const isGeminiActive = settings.image_provider === 'gemini';
  const activeGeminiMeta =
    geminiModels.find((m) => m.id === settings.gemini_model) || geminiModels[0];

  return (
    <div className="max-w-4xl mx-auto p-4 md:p-6 pb-24 space-y-6">
      {/* BANNER RIEPILOGO STATO ATTIVO */}
      <div className="rounded-3xl bg-zinc-900 text-white p-6 shadow-xl border border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 text-xs font-bold text-indigo-300">
            <Settings size={13} />
            Motore Predefinito Pipeline Produzione
          </div>
          <h2 className="text-xl sm:text-2xl font-black tracking-tight">
            {isGeminiActive
              ? `Google Gemini AI (${activeGeminiMeta?.id})`
              : 'Photoroom API v2'}
          </h2>
          <p className="text-xs sm:text-sm text-zinc-400">
            Ogni nuovo prodotto caricato, rielaborazione foto, rigenerazione singola e QA userà questo motore. Il{' '}
            <strong className="text-zinc-200">Virtual Try-On</strong> viene sempre generato direttamente dalla{' '}
            <strong className="text-zinc-200">foto Fronte originale</strong>.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {saving && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-indigo-500/20 text-indigo-300 text-xs font-bold">
              <Loader2 size={13} className="animate-spin" />
              Salvataggio...
            </span>
          )}
          {savedToast && !saving && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-bold">
              <Check size={13} />
              Salvato
            </span>
          )}
          <button
            type="button"
            onClick={fetchSettings}
            title="Ricarica stato server e .env"
            className="p-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-zinc-200 transition-colors"
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-2xl bg-red-50 border border-red-200 p-4 flex items-start gap-3 text-red-700 text-sm font-semibold">
          <AlertCircle size={18} className="shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {isGeminiActive && !envStatus.GEMINI_API_KEY && (
        <div className="rounded-2xl bg-amber-50 border border-amber-300 p-4 flex items-start gap-3 text-amber-900 text-sm">
          <AlertCircle size={20} className="shrink-0 mt-0.5 text-amber-600" />
          <div className="space-y-1">
            <p className="font-black">GEMINI_API_KEY non ancora rilevata nel file .env</p>
            <p className="text-xs text-amber-800 leading-relaxed">
              Incolla la tua chiave dopo <code className="font-mono bg-amber-100 px-1.5 py-0.5 rounded">GEMINI_API_KEY=</code> nel file{' '}
              <code className="font-mono bg-amber-100 px-1.5 py-0.5 rounded">.env</code> del server e riavvia{' '}
              <code className="font-mono bg-amber-100 px-1.5 py-0.5 rounded">npm run dev</code> prima di elaborare nuovi prodotti con Gemini.
            </p>
          </div>
        </div>
      )}

      {/* 1. SCELTA MOTORE DI DEFAULT (PHOTOROOM vs GEMINI) */}
      <section className="bg-white rounded-3xl p-5 md:p-6 shadow-sm border border-zinc-100 space-y-4">
        <div>
          <h3 className="text-base font-black text-zinc-900 flex items-center gap-2">
            <ImageIcon size={18} className="text-indigo-600" />
            1. Motore Generazione Immagini (Flat-Lay, Scontorno &amp; V-TON)
          </h3>
          <p className="text-xs text-zinc-500 mt-0.5">
            Cambia istantaneamente il provider predefinito per tutti i magazzinieri senza riavviare l&apos;app.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Card Photoroom */}
          <button
            type="button"
            disabled={saving}
            onClick={() => persistUpdate({ image_provider: 'photoroom' })}
            className={`text-left rounded-2xl p-5 border-2 transition-all relative ${
              !isGeminiActive
                ? 'border-zinc-900 bg-zinc-50 shadow-md'
                : 'border-zinc-200 bg-white hover:border-zinc-300'
            }`}
          >
            <div className="flex items-start justify-between gap-3 mb-2">
              <div className="w-10 h-10 rounded-2xl bg-zinc-900 text-white flex items-center justify-center">
                <Layers size={19} />
              </div>
              <span
                className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                  !isGeminiActive
                    ? 'bg-zinc-900 text-white'
                    : 'bg-zinc-100 text-zinc-500'
                }`}
              >
                {!isGeminiActive ? 'Attivo' : 'Seleziona'}
              </span>
            </div>
            <p className="font-black text-zinc-900 text-base">Photoroom API v2</p>
            <p className="text-xs text-zinc-500 mt-1 leading-relaxed">
              Pipeline classica a crediti Photoroom per Flat-Lay, scontorno accessori e Virtual Try-On su sfondo bianco.
            </p>
          </button>

          {/* Card Google Gemini */}
          <button
            type="button"
            disabled={saving}
            onClick={() => persistUpdate({ image_provider: 'gemini' })}
            className={`text-left rounded-2xl p-5 border-2 transition-all relative ${
              isGeminiActive
                ? 'border-indigo-600 bg-indigo-50/40 shadow-md'
                : 'border-zinc-200 bg-white hover:border-indigo-200'
            }`}
          >
            <div className="flex items-start justify-between gap-3 mb-2">
              <div className="w-10 h-10 rounded-2xl bg-indigo-600 text-white flex items-center justify-center">
                <Sparkles size={19} />
              </div>
              <span
                className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                  isGeminiActive
                    ? 'bg-indigo-600 text-white'
                    : 'bg-indigo-50 text-indigo-700'
                }`}
              >
                {isGeminiActive ? 'Attivo' : 'Seleziona'}
              </span>
            </div>
            <p className="font-black text-zinc-900 text-base">Google Gemini AI</p>
            <p className="text-xs text-zinc-500 mt-1 leading-relaxed">
              Pay-per-use su Google AI con stiratura geometrica Fronte/Retro, blocco proporzioni 3:4 del modello e pulizia anti-ombre #FFFFFF.
            </p>
          </button>
        </div>
      </section>

      {/* 2. SELEZIONE VERSIONE MODELLO GEMINI + PRE-ANALISI FLASH */}
      <section className="bg-white rounded-3xl p-5 md:p-6 shadow-sm border border-zinc-100 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-black text-zinc-900 flex items-center gap-2">
              <Sparkles size={18} className="text-indigo-600" />
              2. Versione Modello Gemini &amp; Pre-Analisi Intelligente
            </h3>
            <p className="text-xs text-zinc-500 mt-0.5">
              Scegli quale versione di Gemini usare quando il motore Gemini è attivo.
            </p>
          </div>
        </div>

        <div className="space-y-2.5">
          {geminiModels.map((m) => {
            const selected = settings.gemini_model === m.id;
            return (
              <button
                key={m.id}
                type="button"
                disabled={saving}
                onClick={() => persistUpdate({ gemini_model: m.id })}
                className={`w-full flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-4 rounded-2xl border-2 text-left transition-all ${
                  selected
                    ? 'border-indigo-600 bg-indigo-50/40'
                    : 'border-zinc-200/80 hover:border-zinc-300 bg-white'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`mt-0.5 w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                      selected ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-zinc-300'
                    }`}
                  >
                    {selected && <Check size={12} strokeWidth={3} />}
                  </div>
                  <div>
                    <p className="font-black text-sm text-zinc-900">{m.label}</p>
                    <p className="text-xs font-mono text-zinc-500 mt-0.5">{m.id}</p>
                  </div>
                </div>
                <span
                  className={`self-start sm:self-center px-3 py-1 rounded-full text-[11px] font-black shrink-0 ${
                    selected ? 'bg-indigo-600 text-white' : 'bg-zinc-100 text-zinc-700'
                  }`}
                >
                  {m.badge || `~${m.estCostEur?.toFixed(3)} €/foto`}
                </span>
              </button>
            );
          })}
        </div>

        {/* Toggle Pre-Analisi Flash */}
        <div className="pt-2 border-t border-zinc-100">
          <div className="flex items-center justify-between gap-4 p-4 rounded-2xl bg-zinc-50 border border-zinc-200/70">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
                <BrainCircuit size={19} />
              </div>
              <div>
                <p className="font-black text-sm text-zinc-900">
                  Pre-Analisi Visiva con Gemini 2.5 Flash (~0,0002 €/foto)
                </p>
                <p className="text-xs text-zinc-500 mt-0.5 leading-relaxed">
                  Analizza foto grezza, pieghe da gruccia, loghi, vestibilità e composizione prima di generare l&apos;immagine, costruendo un prompt su misura anti-scontorno per Fronte, Retro e V-TON.
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={saving}
              onClick={() =>
                persistUpdate({ gemini_pre_analyzer: !settings.gemini_pre_analyzer })
              }
              className={`relative w-12 h-7 rounded-full transition-colors shrink-0 ${
                settings.gemini_pre_analyzer ? 'bg-indigo-600' : 'bg-zinc-300'
              }`}
            >
              <span
                className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                  settings.gemini_pre_analyzer ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      </section>

      {/* 3. STATO CHIAVI API NEL FILE .ENV */}
      <section className="bg-white rounded-3xl p-5 md:p-6 shadow-sm border border-zinc-100 space-y-4">
        <div>
          <h3 className="text-base font-black text-zinc-900 flex items-center gap-2">
            <KeyRound size={18} className="text-zinc-700" />
            3. Stato Variabili d&apos;Ambiente (.env Server)
          </h3>
          <p className="text-xs text-zinc-500 mt-0.5">
            Le chiavi vengono lette esclusivamente lato server dal file <code className="font-mono">.env</code> per massima sicurezza.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {[
            { key: 'GEMINI_API_KEY', desc: 'Google Gemini Image & Flash Pre-Analyzer' },
            { key: 'PHOTOROOM_API_KEY', desc: 'Photoroom v2 Flat-Lay & Virtual Model' },
            { key: 'OPENAI_API_KEY', desc: 'SEO Copywriting, Web Search & QA Vision' },
            { key: 'DEEPSEEK_API_KEY', desc: 'OCR Composizione & Made in' },
          ].map((item) => {
            const ok = Boolean(envStatus[item.key]);
            return (
              <div
                key={item.key}
                className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                  ok
                    ? 'border-emerald-200 bg-emerald-50/40'
                    : 'border-amber-200 bg-amber-50/50'
                }`}
              >
                <div className="min-w-0">
                  <p className="font-mono text-xs font-black text-zinc-900 truncate">{item.key}</p>
                  <p className="text-[11px] text-zinc-500 truncate">{item.desc}</p>
                </div>
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase shrink-0 ${
                    ok
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-200/80 text-amber-900'
                  }`}
                >
                  {ok ? <CheckCircle2 size={12} /> : <AlertCircle size={12} />}
                  {ok ? 'Configurata' : 'Assente in .env'}
                </span>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
