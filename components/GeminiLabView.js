"use client"
import { useState, useEffect, useCallback } from 'react';
import {
  FlaskConical,
  Sparkles,
  Search,
  KeyRound,
  ExternalLink,
  Loader2,
  Play,
  Zap,
  Check,
  Eye,
  X,
  Ruler,
  Tag,
  Users,
  Save,
  AlertCircle,
  BrainCircuit,
  ChevronDown,
} from 'lucide-react';

const LOCAL_KEY_STORAGE = 'drestige_dev_gemini_api_key';

export default function GeminiLabView() {
  const [loading, setLoading] = useState(true);
  const [hasServerKey, setHasServerKey] = useState(false);
  const [customApiKey, setCustomApiKey] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem(LOCAL_KEY_STORAGE) || '';
    }
    return '';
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
      label: 'Gemini 3.1 Flash Image Preview',
      estCostEur: 0.04,
      badge: 'Flash 3.1 • ~0,04 €/foto',
    },
    {
      id: 'gemini-2.5-flash-image',
      label: 'Gemini 2.5 Flash Image (Nano Banana)',
      estCostEur: 0.036,
      badge: 'Economico • ~0,036 €/foto',
    },
  ]);
  const [selectedGeminiModel, setSelectedGeminiModel] = useState('gemini-3-pro-image-preview');
  const [forcePureWhite, setForcePureWhite] = useState(true);
  const [customPrompt, setCustomPrompt] = useState('');

  const [products, setProducts] = useState([]);
  const [studioModels, setStudioModels] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedProduct, setSelectedProduct] = useState(null);

  // Controlli V-TON nel Lab (default: foto grezza originale front, come nella pipeline reale)
  const [selectedStudioModelId, setSelectedStudioModelId] = useState('');
  const [vtonSourceMode, setVtonSourceMode] = useState('raw_front'); // 'raw_front' | 'gemini_flatlay' | 'photoroom_flatlay'

  // Risultati test corrente
  const [results, setResults] = useState({
    front: null, // { url, durationMs, modelUsed }
    back: null,
    vton_front: null,
  });

  const [busyStep, setBusyStep] = useState(''); // '' | 'front' | 'back' | 'vton' | 'full' | 'apply_...'
  const [errorMsg, setErrorMsg] = useState('');
  const [appliedAngles, setAppliedAngles] = useState({});
  const [lightbox, setLightbox] = useState(null); // { url, title }

  const loadLabCatalog = useCallback(async (q = '') => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      const res = await fetch(`/api/gemini-test?${params.toString()}`);
      const data = await res.json();
      if (res.ok) {
        setHasServerKey(Boolean(data.hasServerApiKey));
        if (Array.isArray(data.geminiModels) && data.geminiModels.length > 0) {
          setGeminiModels(data.geminiModels);
        }
        const prods = data.products || [];
        setProducts(prods);
        setStudioModels(data.studioModels || []);

        setSelectedProduct((prev) => {
          if (prev && prods.some((p) => p.id === prev.id)) {
            return prods.find((p) => p.id === prev.id);
          }
          // Preferisci come default un capo d'abbigliamento che abbia già foto elaborate per un confronto immediato
          const ideal =
            prods.find(
              (p) =>
                p.categories?.requires_model !== false &&
                p.categories?.gender?.toLowerCase() !== 'unisex' &&
                p.product_images?.some((i) => i.type === 'processed')
            ) || prods[0] || null;
          return ideal;
        });
      }
    } catch (err) {
      console.error('Errore caricamento Lab Gemini:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      loadLabCatalog(searchQuery);
    }, 250);
    return () => clearTimeout(t);
  }, [searchQuery, loadLabCatalog]);

  const handleSelectProduct = (prod) => {
    setSelectedProduct(prod);
    setResults({ front: null, back: null, vton_front: null });
    setAppliedAngles({});
    setErrorMsg('');
    setSelectedStudioModelId(prod?.vton_model_id || '');
    const hasRawFront = prod?.product_images?.some(
      (i) => i.type === 'raw_item' && i.angle === 'front'
    );
    setVtonSourceMode(hasRawFront ? 'raw_front' : 'photoroom_flatlay');
  };

  const handleApiKeyChange = (val) => {
    setCustomApiKey(val);
    if (typeof window !== 'undefined') {
      if (val.trim()) localStorage.setItem(LOCAL_KEY_STORAGE, val.trim());
      else localStorage.removeItem(LOCAL_KEY_STORAGE);
    }
  };

  const isAccessory =
    selectedProduct?.categories?.gender?.toLowerCase() === 'unisex' ||
    selectedProduct?.categories?.requires_model === false;

  const imgs = selectedProduct?.product_images || [];
  const rawFront = imgs.find((i) => i.type === 'raw_item' && i.angle === 'front');
  const rawBack = imgs.find((i) => i.type === 'raw_item' && i.angle === 'back');
  const photoroomFront = imgs.find((i) => i.type === 'processed' && i.angle === 'front');
  const photoroomBack = imgs.find((i) => i.type === 'processed' && i.angle === 'back');
  const photoroomVton = imgs.find((i) => i.type === 'processed' && i.angle === 'vton_front');

  const activeModelMeta =
    geminiModels.find((m) => m.id === selectedGeminiModel) || geminiModels[0];

  const runSingleFlatLay = async (angle) => {
    if (!selectedProduct) return null;
    setErrorMsg('');
    setBusyStep(angle);
    try {
      const res = await fetch('/api/gemini-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'flatlay',
          productId: selectedProduct.id,
          angle,
          geminiModel: selectedGeminiModel,
          forcePureWhite,
          customPrompt,
          apiKey: customApiKey.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Errore test Flat-Lay (${angle})`);

      setResults((prev) => ({ ...prev, [angle]: data }));
      return data;
    } catch (err) {
      setErrorMsg(err.message || 'Errore chiamata Gemini');
      return null;
    } finally {
      setBusyStep('');
    }
  };

  const runVtonTest = async (overrideSourceUrl = '') => {
    if (!selectedProduct) return null;
    setErrorMsg('');
    setBusyStep('vton');
    try {
      let sourceUrl = overrideSourceUrl;
      if (!sourceUrl) {
        if (vtonSourceMode === 'gemini_flatlay' && results.front?.url) {
          sourceUrl = results.front.url;
        } else if (vtonSourceMode === 'photoroom_flatlay' && photoroomFront?.url) {
          sourceUrl = photoroomFront.url;
        } else if (rawFront?.url) {
          sourceUrl = rawFront.url;
        }
      }

      const res = await fetch('/api/gemini-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'vton',
          productId: selectedProduct.id,
          sourceImageUrl: sourceUrl,
          studioModelId: selectedStudioModelId || selectedProduct.vton_model_id || '',
          geminiModel: selectedGeminiModel,
          forcePureWhite,
          customPrompt,
          apiKey: customApiKey.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Errore test V-TON Gemini');

      setResults((prev) => ({ ...prev, vton_front: data }));
      return data;
    } catch (err) {
      setErrorMsg(err.message || 'Errore chiamata V-TON Gemini');
      return null;
    } finally {
      setBusyStep('');
    }
  };

  const runFullGeminiPipeline = async () => {
    if (!selectedProduct) return;
    setErrorMsg('');
    setBusyStep('full');
    try {
      // 1. Genera Flat-Lay Fronte con Gemini
      const flRes = await fetch('/api/gemini-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'flatlay',
          productId: selectedProduct.id,
          angle: 'front',
          geminiModel: selectedGeminiModel,
          forcePureWhite,
          customPrompt,
          apiKey: customApiKey.trim(),
        }),
      });
      const flData = await flRes.json();
      if (!flRes.ok) throw new Error(flData.error || 'Errore Flat-Lay Fronte Gemini');

      setResults((prev) => ({ ...prev, front: flData }));
      setVtonSourceMode('raw_front');

      // 2. Se abbigliamento, genera il V-TON partendo SEMPRE dalla foto originale Fronte (raw_item)
      if (!isAccessory) {
        const vtonGarmentSource = rawFront?.url || flData.url;
        const vtRes = await fetch('/api/gemini-test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'vton',
            productId: selectedProduct.id,
            sourceImageUrl: vtonGarmentSource,
            studioModelId: selectedStudioModelId || selectedProduct.vton_model_id || '',
            geminiModel: selectedGeminiModel,
            forcePureWhite,
            customPrompt,
            apiKey: customApiKey.trim(),
          }),
        });
        const vtData = await vtRes.json();
        if (!vtRes.ok) throw new Error(vtData.error || 'Errore V-TON Gemini');

        setResults((prev) => ({ ...prev, vton_front: vtData }));
      }
    } catch (err) {
      setErrorMsg(err.message || 'Errore durante la pipeline completa Gemini');
    } finally {
      setBusyStep('');
    }
  };

  const handleApplyToProduct = async (angle, generatedUrl) => {
    if (!selectedProduct || !generatedUrl) return;
    if (
      !confirm(
        `Vuoi sostituire la foto "${angle}" attuale del prodotto ${selectedProduct.model_code} con questa generata da Gemini?`
      )
    ) {
      return;
    }

    setBusyStep(`apply_${angle}`);
    try {
      const res = await fetch('/api/gemini-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'apply_to_product',
          productId: selectedProduct.id,
          angle,
          generatedUrl,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Errore salvataggio sul prodotto');

      setAppliedAngles((prev) => ({ ...prev, [angle]: true }));
      const nextImages = [
        ...(selectedProduct.product_images || []).filter(
          (i) => !(i.type === 'processed' && i.angle === angle)
        ),
        data.image,
      ];
      const updatedProd = { ...selectedProduct, product_images: nextImages };
      setSelectedProduct(updatedProd);
      setProducts((prev) => prev.map((p) => (p.id === updatedProd.id ? updatedProd : p)));
    } catch (err) {
      alert(err.message || 'Impossibile salvare sul prodotto');
    } finally {
      setBusyStep('');
    }
  };

  const genderStudioModels = studioModels.filter((m) => {
    const prodGender = selectedProduct?.categories?.gender?.toLowerCase();
    if (!prodGender || prodGender === 'unisex') return true;
    return m.gender?.toLowerCase() === prodGender;
  });

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto pb-32 animate-in fade-in slide-in-from-bottom-4 space-y-6">
      {/* 1. CONFIGURAZIONE CHIAVE & MODELLO GEMINI */}
      <div className="bg-white rounded-3xl p-5 md:p-6 shadow-sm border border-zinc-100 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-md shadow-indigo-600/20">
              <FlaskConical size={21} />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xl font-black text-zinc-900 leading-tight">
                  Benchmark Lab: Gemini vs Photoroom
                </h2>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-emerald-50 text-emerald-700 border border-emerald-200">
                  Sandbox Non Distruttiva
                </span>
              </div>
              <p className="text-xs text-zinc-500 font-medium mt-0.5">
                Testa Flat-Lay e V-TON su capi reali già caricati senza modificare il catalogo finché non clicchi &quot;Usa sul prodotto&quot;.
              </p>
            </div>
          </div>

          <a
            href="https://aistudio.google.com/apikey"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-800 bg-indigo-50 px-3.5 py-2 rounded-xl w-max"
          >
            <KeyRound size={13} /> Ottieni API Key su Google AI Studio <ExternalLink size={12} />
          </a>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-1">
          <div className="md:col-span-5">
            <label className="flex items-center justify-between text-[11px] font-bold uppercase text-zinc-500 mb-1">
              <span>Gemini API Key</span>
              {hasServerKey ? (
                <span className="text-emerald-600">✓ Presente in .env</span>
              ) : (
                <span className="text-amber-600">Non in .env (incollala qui)</span>
              )}
            </label>
            <input
              type="password"
              value={customApiKey}
              onChange={(e) => handleApiKeyChange(e.target.value)}
              placeholder={
                hasServerKey
                  ? 'Usa automaticamente GEMINI_API_KEY del server (o sovrascrivi)...'
                  : 'Incolla qui la tua chiave AIzaSy... per testare subito'
              }
              className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3.5 py-2.5 text-xs font-mono text-zinc-900 outline-none focus:ring-2 focus:ring-indigo-600"
            />
          </div>

          <div className="md:col-span-4">
            <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
              Modello Gemini Image
            </label>
            <select
              value={selectedGeminiModel}
              onChange={(e) => setSelectedGeminiModel(e.target.value)}
              className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3.5 py-2.5 text-xs font-bold text-zinc-900 outline-none focus:ring-2 focus:ring-indigo-600"
            >
              {geminiModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} ({m.badge})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
              Note Extra Prompt (Opz.)
            </label>
            <input
              type="text"
              value={customPrompt}
              onChange={(e) => setCustomPrompt(e.target.value)}
              placeholder="Es. abbottonata / aperta..."
              className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3.5 py-2.5 text-xs font-medium text-zinc-900 outline-none focus:ring-2 focus:ring-indigo-600"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-zinc-100 text-xs">
          <div className="flex items-center gap-2 text-indigo-700 font-semibold">
            <BrainCircuit size={15} className="shrink-0" />
            <span>
              Stadio 1 attivo: <strong>Gemini 2.5 Flash</strong> (~0,0002 €) analizza foto e metadati prima di creare il prompt su misura.
            </span>
          </div>

          <label className="inline-flex items-center gap-2 font-bold text-zinc-700 cursor-pointer select-none bg-zinc-50 px-3 py-1.5 rounded-xl border border-zinc-200">
            <input
              type="checkbox"
              checked={forcePureWhite}
              onChange={(e) => setForcePureWhite(e.target.checked)}
              className="accent-indigo-600 rounded"
            />
            Purifica Sfondo in Bianco Puro #FFFFFF
          </label>
        </div>
      </div>

      {/* 2. SELETTORE PRODOTTO ESISTENTE */}
      <div className="bg-white rounded-3xl p-5 shadow-sm border border-zinc-100 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="font-black text-sm uppercase tracking-wider text-zinc-700">
            1. Scegli un Prodotto già Caricato ({products.length})
          </h3>
          <div className="relative sm:w-72">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cerca codice modello, brand, EAN..."
              className="w-full bg-zinc-50 border border-zinc-200 rounded-xl pl-9 pr-3 py-2 text-xs font-semibold text-zinc-900 outline-none focus:ring-2 focus:ring-zinc-900"
            />
          </div>
        </div>

        {loading ? (
          <div className="py-6 flex items-center justify-center gap-2 text-zinc-400 text-xs font-bold">
            <Loader2 size={18} className="animate-spin" /> Caricamento prodotti...
          </div>
        ) : (
          <div className="flex gap-2.5 overflow-x-auto pb-2 hide-scrollbar">
            {products.map((prod) => {
              const thumb =
                prod.product_images?.find((i) => i.type === 'processed' && i.angle === 'vton_front')?.url ||
                prod.product_images?.find((i) => i.type === 'processed' && i.angle === 'front')?.url ||
                prod.product_images?.find((i) => i.type === 'raw_item')?.url;
              const isSelected = selectedProduct?.id === prod.id;

              return (
                <button
                  key={prod.id}
                  type="button"
                  onClick={() => handleSelectProduct(prod)}
                  className={`flex items-center gap-2.5 p-2 pr-3.5 rounded-2xl border shrink-0 text-left transition-all ${
                    isSelected
                      ? 'border-indigo-600 bg-indigo-50/50 ring-2 ring-indigo-600/20'
                      : 'border-zinc-200 bg-white hover:border-zinc-300'
                  }`}
                >
                  <div className="w-11 h-14 rounded-xl bg-zinc-100 overflow-hidden shrink-0 border border-zinc-200/60">
                    {thumb && <img src={thumb} alt={prod.model_code} className="w-full h-full object-cover" />}
                  </div>
                  <div className="max-w-[140px]">
                    <p className="text-xs font-black text-zinc-900 truncate">
                      {prod.model_code || 'Senza codice'}
                    </p>
                    <p className="text-[11px] font-semibold text-zinc-500 truncate">
                      Var: {prod.variant_code || '-'} • {prod.categories?.name || ''}
                    </p>
                    {prod.fit && (
                      <span className="inline-block mt-0.5 text-[10px] font-bold px-1.5 py-0.2 rounded bg-zinc-100 text-zinc-700 truncate max-w-full">
                        {prod.fit}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* ERRORE EVENTUALE */}
      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 text-rose-900 rounded-2xl p-4 flex items-start gap-3 text-xs font-semibold">
          <AlertCircle size={18} className="text-rose-600 shrink-0 mt-0.5" />
          <div className="flex-1 break-words">{errorMsg}</div>
          <button type="button" onClick={() => setErrorMsg('')} className="text-rose-500 hover:text-rose-800">
            <X size={16} />
          </button>
        </div>
      )}

      {/* 3. WORKBENCH DI CONFRONTO FIANCO A FIANCO */}
      {selectedProduct && (
        <div className="space-y-6">
          {/* Riepilogo Prodotto Selezionato + Bottone Pipeline 100% Gemini */}
          <div className="bg-zinc-900 text-white rounded-3xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-lg">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-black">
                  {selectedProduct.title || `${selectedProduct.model_code} (${selectedProduct.variant_code})`}
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-white/10 text-[11px] font-bold uppercase">
                  {selectedProduct.categories?.name} • {selectedProduct.categories?.gender}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
                {selectedProduct.fit && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-500/25 text-indigo-200 font-semibold">
                    <Ruler size={12} /> Vestibilità: {selectedProduct.fit}
                  </span>
                )}
                {selectedProduct.composition && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/10 text-zinc-200 font-semibold">
                    <Tag size={12} /> {selectedProduct.composition}
                  </span>
                )}
                <span className="text-zinc-400">
                  Costo stimato {activeModelMeta?.id}: ~{activeModelMeta?.estCostEur?.toFixed(3)} € / generazione
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={Boolean(busyStep) || !rawFront}
              onClick={runFullGeminiPipeline}
              className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-indigo-500 hover:bg-indigo-400 text-white text-xs sm:text-sm font-black active:scale-95 transition-all shadow-lg shadow-indigo-500/30 disabled:opacity-50 shrink-0"
            >
              {busyStep === 'full' ? (
                <Loader2 size={17} className="animate-spin" />
              ) : (
                <Zap size={17} fill="currentColor" />
              )}
              {busyStep === 'full'
                ? 'Pipeline Gemini in corso...'
                : isAccessory
                  ? 'Testa Scontorno Gemini'
                  : 'Test Completo 100% Gemini (Flat-Lay ➔ V-TON)'}
            </button>
          </div>

          {/* SEZIONE A: CONFRONTO FLAT-LAY FRONTE */}
          <div className="bg-white rounded-3xl p-5 md:p-6 shadow-sm border border-zinc-100 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="font-black text-base text-zinc-900">
                  A. {isAccessory ? 'Scontorno Catalogo — Fronte' : 'Flat-Lay — Fronte'}
                </h4>
                <p className="text-xs text-zinc-500">
                  Confronto a partire dallo stesso scatto grezzo originale del magazzino
                </p>
              </div>

              <button
                type="button"
                disabled={Boolean(busyStep) || !rawFront}
                onClick={() => runSingleFlatLay('front')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold active:scale-95 transition-all disabled:opacity-50"
              >
                {busyStep === 'front' ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                Genera solo Flat-Lay Fronte
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <CompareImageCard
                title="1. Originale Grezza"
                subtitle="Input fotocamera (raw_item)"
                url={rawFront?.url}
                onZoom={(u) => setLightbox({ url: u, title: 'Originale Grezza (Fronte)' })}
              />
              <CompareImageCard
                title="2. Photoroom Attuale"
                subtitle="Salvata a catalogo (~0,10 €+)"
                url={photoroomFront?.url}
                badge="PHOTOROOM"
                onZoom={(u) => setLightbox({ url: u, title: 'Photoroom Flat-Lay (Fronte)' })}
              />
              <CompareImageCard
                title="3. Gemini Flat-Lay"
                subtitle={
                  results.front
                    ? `Totale ${(results.front.durationMs / 1000).toFixed(1)}s • ~${activeModelMeta?.estCostEur?.toFixed(3)} €`
                    : 'Clicca Genera per testare'
                }
                url={results.front?.url}
                badge="GEMINI"
                badgeHighlight
                loading={busyStep === 'front' || (busyStep === 'full' && !results.front)}
                analysisSummary={results.front?.analysisSummary}
                promptUsed={results.front?.promptUsed}
                retriedCutout={results.front?.retriedCutout}
                onZoom={(u) => setLightbox({ url: u, title: 'Gemini Flat-Lay (Fronte)' })}
                onApply={
                  results.front?.url
                    ? () => handleApplyToProduct('front', results.front.url)
                    : null
                }
                isApplying={busyStep === 'apply_front'}
                isApplied={Boolean(appliedAngles.front)}
              />
            </div>
          </div>

          {/* SEZIONE B: CONFRONTO FLAT-LAY RETRO (SE PRESENTE) */}
          {(rawBack || photoroomBack) && (
            <div className="bg-white rounded-3xl p-5 md:p-6 shadow-sm border border-zinc-100 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h4 className="font-black text-base text-zinc-900">
                    B. {isAccessory ? 'Scontorno Catalogo — Retro' : 'Flat-Lay — Retro (Test Anti-Colletto)'}
                  </h4>
                  <p className="text-xs text-zinc-500">
                    Verifica che Gemini non inventi scolli o bottoni frontali sul lato posteriore
                  </p>
                </div>

                <button
                  type="button"
                  disabled={Boolean(busyStep) || !rawBack}
                  onClick={() => runSingleFlatLay('back')}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold active:scale-95 transition-all disabled:opacity-50"
                >
                  {busyStep === 'back' ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                  Genera solo Flat-Lay Retro
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <CompareImageCard
                  title="1. Originale Retro"
                  subtitle="Input fotocamera (raw_item)"
                  url={rawBack?.url}
                  onZoom={(u) => setLightbox({ url: u, title: 'Originale Grezza (Retro)' })}
                />
                <CompareImageCard
                  title="2. Photoroom Attuale"
                  subtitle="Salvata a catalogo"
                  url={photoroomBack?.url}
                  badge="PHOTOROOM"
                  onZoom={(u) => setLightbox({ url: u, title: 'Photoroom Flat-Lay (Retro)' })}
                />
                <CompareImageCard
                  title="3. Gemini Flat-Lay Retro"
                  subtitle={
                    results.back
                      ? `Totale ${(results.back.durationMs / 1000).toFixed(1)}s • ~${activeModelMeta?.estCostEur?.toFixed(3)} €`
                      : 'Clicca Genera per testare'
                  }
                  url={results.back?.url}
                  badge="GEMINI"
                  badgeHighlight
                  loading={busyStep === 'back'}
                  analysisSummary={results.back?.analysisSummary}
                  promptUsed={results.back?.promptUsed}
                  retriedCutout={results.back?.retriedCutout}
                  onZoom={(u) => setLightbox({ url: u, title: 'Gemini Flat-Lay (Retro)' })}
                  onApply={
                    results.back?.url
                      ? () => handleApplyToProduct('back', results.back.url)
                      : null
                  }
                  isApplying={busyStep === 'apply_back'}
                  isApplied={Boolean(appliedAngles.back)}
                />
              </div>
            </div>
          )}

          {/* SEZIONE C: CONFRONTO VIRTUAL TRY-ON INDOSSATO */}
          {!isAccessory && (
            <div className="bg-white rounded-3xl p-5 md:p-6 shadow-sm border border-zinc-100 space-y-5">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div>
                  <h4 className="font-black text-base text-zinc-900 flex items-center gap-2">
                    <Sparkles size={17} className="text-indigo-600" />
                    C. Virtual Try-On su Modello Drestige (Sfondo #FFFFFF + Vestibilità)
                  </h4>
                  <p className="text-xs text-zinc-500">
                    Il V-TON parte sempre di default dalla foto originale Fronte (puoi anche confrontarlo con i Flat-Lay).
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {/* Scelta sorgente capo */}
                  <select
                    value={vtonSourceMode}
                    onChange={(e) => setVtonSourceMode(e.target.value)}
                    className="bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-2 text-xs font-bold text-zinc-800 outline-none focus:ring-2 focus:ring-indigo-600"
                  >
                    <option value="raw_front" disabled={!rawFront?.url}>
                      Input: Foto Originale Fronte (Default Pipeline ✓)
                    </option>
                    <option value="gemini_flatlay" disabled={!results.front?.url}>
                      Input: Flat-Lay Gemini {results.front?.url ? '✓' : '(generalo prima)'}
                    </option>
                    <option value="photoroom_flatlay" disabled={!photoroomFront?.url}>
                      Input: Flat-Lay Attuale {photoroomFront?.url ? '✓' : '(assente)'}
                    </option>
                  </select>

                  {/* Scelta modello studio */}
                  <div className="inline-flex items-center gap-1.5 bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-1.5">
                    <Users size={13} className="text-zinc-500" />
                    <select
                      value={selectedStudioModelId}
                      onChange={(e) => setSelectedStudioModelId(e.target.value)}
                      className="bg-transparent text-xs font-bold text-zinc-800 outline-none"
                    >
                      <option value="">Modello Automatico</option>
                      {genderStudioModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.gender})
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    disabled={Boolean(busyStep)}
                    onClick={() => runVtonTest()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold active:scale-95 transition-all disabled:opacity-50 shadow-sm"
                  >
                    {busyStep === 'vton' ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                    Genera V-TON con Gemini
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <CompareImageCard
                  title="Photoroom V-TON Attuale"
                  subtitle="Copertina attuale salvata nel catalogo"
                  url={photoroomVton?.url}
                  badge="PHOTOROOM V-TON"
                  large
                  onZoom={(u) => setLightbox({ url: u, title: 'Photoroom V-TON Attuale' })}
                />
                <CompareImageCard
                  title={`Gemini V-TON${results.vton_front?.studioModelName ? ` (${results.vton_front.studioModelName})` : ''}`}
                  subtitle={
                    results.vton_front
                      ? `Totale ${(results.vton_front.durationMs / 1000).toFixed(1)}s • ~${activeModelMeta?.estCostEur?.toFixed(3)} €`
                      : 'Clicca "Genera V-TON con Gemini" per il confronto'
                  }
                  url={results.vton_front?.url}
                  badge="GEMINI V-TON"
                  badgeHighlight
                  large
                  loading={busyStep === 'vton' || (busyStep === 'full' && Boolean(results.front) && !results.vton_front)}
                  analysisSummary={results.vton_front?.analysisSummary}
                  promptUsed={results.vton_front?.promptUsed}
                  onZoom={(u) => setLightbox({ url: u, title: 'Gemini V-TON' })}
                  onApply={
                    results.vton_front?.url
                      ? () => handleApplyToProduct('vton_front', results.vton_front.url)
                      : null
                  }
                  isApplying={busyStep === 'apply_vton_front'}
                  isApplied={Boolean(appliedAngles.vton_front)}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* LIGHTBOX ZOOM 1:1 PER ISPEZIONE DETTAGLI/LOGHI/BOTTONI */}
      {lightbox && (
        <div
          onClick={() => setLightbox(null)}
          className="fixed inset-0 z-[120] bg-zinc-950/92 backdrop-blur-md flex flex-col items-center justify-center p-4 cursor-zoom-out"
        >
          <div className="absolute top-5 left-5 right-5 flex items-center justify-between pointer-events-none">
            <span className="px-4 py-2 rounded-full bg-white/10 backdrop-blur-md text-white text-xs font-bold">
              {lightbox.title}
            </span>
            <button
              type="button"
              onClick={() => setLightbox(null)}
              className="pointer-events-auto p-2.5 rounded-full bg-white/10 text-white hover:bg-white/20"
            >
              <X size={20} />
            </button>
          </div>
          <img
            src={lightbox.url}
            alt={lightbox.title}
            className="max-h-[88vh] max-w-[94vw] object-contain rounded-2xl bg-white shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}

function CompareImageCard({
  title,
  subtitle,
  url,
  badge,
  badgeHighlight = false,
  loading = false,
  large = false,
  analysisSummary = '',
  promptUsed = '',
  retriedCutout = false,
  onZoom,
  onApply,
  isApplying = false,
  isApplied = false,
}) {
  const [showPrompt, setShowPrompt] = useState(false);

  return (
    <div
      className={`rounded-2xl border p-3 flex flex-col justify-between gap-2.5 ${
        badgeHighlight ? 'border-indigo-200 bg-indigo-50/20' : 'border-zinc-200/80 bg-zinc-50/50'
      }`}
    >
      <div className="flex items-start justify-between gap-2 px-0.5">
        <div className="min-w-0">
          <p className="text-xs font-black text-zinc-900 truncate">{title}</p>
          <p className="text-[11px] text-zinc-500 font-medium truncate">{subtitle}</p>
        </div>
        {badge && (
          <span
            className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase shrink-0 ${
              badgeHighlight ? 'bg-indigo-600 text-white' : 'bg-zinc-200 text-zinc-700'
            }`}
          >
            {badge}
          </span>
        )}
      </div>

      <div
        className={`w-full aspect-[3/4] ${
          large ? 'max-h-[540px]' : ''
        } rounded-xl bg-white border border-zinc-200/80 overflow-hidden relative flex items-center justify-center`}
      >
        {loading ? (
          <div className="flex flex-col items-center gap-2 text-indigo-600 p-4 text-center">
            <Loader2 size={28} className="animate-spin" />
            <span className="text-xs font-bold">1. Analisi Flash + 2. Generazione...</span>
          </div>
        ) : url ? (
          <>
            <img
              src={url}
              alt={title}
              onClick={() => onZoom && onZoom(url)}
              className="w-full h-full object-contain cursor-zoom-in"
            />
            {onZoom && (
              <button
                type="button"
                onClick={() => onZoom(url)}
                title="Ingrandisci a tutto schermo"
                className="absolute bottom-2.5 right-2.5 p-2 rounded-full bg-zinc-900/75 text-white hover:bg-zinc-900 shadow-md"
              >
                <Eye size={14} />
              </button>
            )}
          </>
        ) : (
          <p className="text-xs font-medium text-zinc-400 px-4 text-center">
            Nessuna immagine presente
          </p>
        )}
      </div>

      {analysisSummary && (
        <div className="rounded-xl bg-white border border-indigo-100 p-2.5 text-[11px] text-zinc-700 space-y-1.5">
          <p className="font-semibold leading-snug flex items-start gap-1.5">
            <BrainCircuit size={13} className="text-indigo-600 shrink-0 mt-0.5" />
            <span>
              <strong>Pre-Analisi Flash:</strong> {analysisSummary}
              {retriedCutout ? ' (Auto-retry scontorno applicato)' : ''}
            </span>
          </p>
          {promptUsed && (
            <div>
              <button
                type="button"
                onClick={() => setShowPrompt((prev) => !prev)}
                className="inline-flex items-center gap-1 text-[10px] font-black uppercase text-indigo-600 hover:text-indigo-800"
              >
                <ChevronDown size={12} className={`transition-transform ${showPrompt ? 'rotate-180' : ''}`} />
                {showPrompt ? 'Nascondi prompt dinamico' : 'Vedi prompt dinamico generato'}
              </button>
              {showPrompt && (
                <pre className="mt-1.5 p-2 rounded-lg bg-zinc-950 text-zinc-100 font-mono text-[10px] whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
                  {promptUsed}
                </pre>
              )}
            </div>
          )}
        </div>
      )}

      {onApply && url && (
        <button
          type="button"
          disabled={isApplying || isApplied}
          onClick={onApply}
          className={`w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold transition-all ${
            isApplied
              ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
              : 'bg-white hover:bg-zinc-900 hover:text-white text-zinc-800 border border-zinc-200'
          }`}
        >
          {isApplying ? (
            <Loader2 size={13} className="animate-spin" />
          ) : isApplied ? (
            <Check size={13} />
          ) : (
            <Save size={13} />
          )}
          {isApplied ? 'Applicata al prodotto' : 'Usa questa sul prodotto'}
        </button>
      )}
    </div>
  );
}
