"use client"
import { useState, useEffect, useRef } from 'react';
import { Camera, X, Loader2, Check, Info, Plus, RefreshCw, Tag, Sparkles, WifiOff, Globe, AlertTriangle, RotateCcw, Ruler } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { lookupModelDefaults, findDuplicateProduct } from '../lib/modelCompositionLookup';
import { enqueueOfflineProduct } from '../lib/offlineQueue';
import { submitProductToSupabase } from '../lib/syncOfflineQueue';
import imageCompression from 'browser-image-compression';

export default function NewProductPanel({ onClose, workerId, categories, initialTagFile, onOfflineQueued }) {
  const [productImages, setProductImages] = useState([]);
  const [compositionImages, setCompositionImages] = useState([]);

  const [formData, setFormData] = useState({
    model_code: '',
    variant_code: '',
    ean: '',
    category_id: '',
    raw_text: '',
    composition: '',
    made_in: '',
    fit: '',
    brand: '',
    commercial_name: '',
  });

  const [seasons, setSeasons] = useState([]);
  const [selectedSeason, setSelectedSeason] = useState('');

  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [isOcrProcessing, setIsOcrProcessing] = useState(true);
  const [isCompositionProcessing, setIsCompositionProcessing] = useState(false);
  const [compositionError, setCompositionError] = useState('');
  const [autofilledInfo, setAutofilledInfo] = useState(null);
  const [duplicateAlert, setDuplicateAlert] = useState(null);
  const [replaceProductId, setReplaceProductId] = useState(null);
  const [replaceProductLabel, setReplaceProductLabel] = useState('');
  const dismissedDuplicateKeyRef = useRef('');
  const [isSaving, setIsSaving] = useState(false);

  const userTouchedRef = useRef({
    composition: false,
    made_in: false,
    fit: false,
    category_id: false,
    collection_id: false,
    brand: false,
    commercial_name: false,
  });

  const isAccessory = categories.find(c => c.id === formData.category_id)?.gender?.toLowerCase() === 'unisex';

  const accessoryPoses = [
    { angle: 'front', label: 'Fronte' },
    { angle: 'side', label: 'Lato Esterno' },
    { angle: 'back', label: 'Retro' },
    { angle: 'top', label: 'Dall\'alto' },
    { angle: 'detail', label: 'Dettaglio / Logo' },
    { angle: 'sole', label: 'Suola / Interno' }
  ];

  const clothingPoses = [
    { angle: 'front', label: 'Fronte (Flat Lay)', required: true },
    { angle: 'back', label: 'Retro (Flat Lay)', required: false },
    { angle: 'inner_tag', label: 'Etichetta Interna', required: false },
    { angle: 'detail_1', label: 'Dettaglio 1', required: false },
    { angle: 'detail_2', label: 'Dettaglio 2', required: false }
  ];

  // Monitor stato rete
  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // 0. Fetch Stagioni (con cache offline in localStorage)
  useEffect(() => {
    const fetchSeasons = async () => {
      try {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          throw new Error('offline');
        }
        const { data, error } = await supabase
          .from('collections')
          .select('*')
          .order('created_at', { ascending: false });

        if (!error && data && data.length > 0) {
          setSeasons(data);
          setSelectedSeason(prev => prev || data[0].id);
          try {
            localStorage.setItem('drestige_cached_seasons', JSON.stringify(data));
          } catch {}
          return;
        }
      } catch {
        // Fallback cache locale se offline
      }

      try {
        const cached = localStorage.getItem('drestige_cached_seasons');
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setSeasons(parsed);
            setSelectedSeason(prev => prev || parsed[0].id);
          }
        }
      } catch {}
    };
    fetchSeasons();
  }, []);

  // 1. OCR Iniziale (saltato gentilmente se offline)
  useEffect(() => {
    const processTag = async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOcrProcessing(false);
        return;
      }

      try {
        const payload = new FormData();
        payload.append('image', initialTagFile);
        const response = await fetch('/api/parse-tag', { method: 'POST', body: payload });
        if (!response.ok) throw new Error('Errore OCR');
        const data = await response.json();

        setFormData(prev => ({
          ...prev,
          model_code: data.model_code || '',
          variant_code: data.variant_code || '',
          ean: data.ean || '',
          raw_text: data.raw_text || ''
        }));
      } catch (error) {
        console.error("Errore OCR:", error);
      } finally {
        setIsOcrProcessing(false);
      }
    };
    processTag();
  }, [initialTagFile]);

  // 1b. Precompilazione estesa sullo stesso model_code (Composizione, Made in, Categoria, Stagione, Brand, Nome Commerciale)
  useEffect(() => {
    const cleanModel = formData.model_code.trim();

    if (!cleanModel || isOffline) {
      if (!cleanModel) {
        setAutofilledInfo(null);
        setFormData(prev => ({
          ...prev,
          composition: userTouchedRef.current.composition ? prev.composition : '',
          made_in: userTouchedRef.current.made_in ? prev.made_in : '',
          fit: userTouchedRef.current.fit ? prev.fit : '',
          brand: userTouchedRef.current.brand ? prev.brand : '',
          commercial_name: userTouchedRef.current.commercial_name ? prev.commercial_name : '',
        }));
      }
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      const defaults = await lookupModelDefaults(supabase, cleanModel);
      if (cancelled) return;

      if (!defaults) {
        setAutofilledInfo(null);
        setFormData(prev => ({
          ...prev,
          composition: userTouchedRef.current.composition ? prev.composition : '',
          made_in: userTouchedRef.current.made_in ? prev.made_in : '',
          fit: userTouchedRef.current.fit ? prev.fit : '',
          brand: userTouchedRef.current.brand ? prev.brand : '',
          commercial_name: userTouchedRef.current.commercial_name ? prev.commercial_name : '',
        }));
        return;
      }

      const appliedLabels = [];
      const hasValidCategory =
        defaults.category_id && categories.some(c => c.id === defaults.category_id);
      const hasValidSeason =
        defaults.collection_id && seasons.some(s => s.id === defaults.collection_id);

      setFormData(prev => {
        const next = { ...prev };

        if (!userTouchedRef.current.composition && defaults.composition) {
          next.composition = defaults.composition;
          appliedLabels.push('Composizione');
        } else if (!userTouchedRef.current.composition) {
          next.composition = '';
        }

        if (!userTouchedRef.current.made_in && defaults.made_in) {
          next.made_in = defaults.made_in;
          appliedLabels.push('Made in');
        } else if (!userTouchedRef.current.made_in) {
          next.made_in = '';
        }

        if (!userTouchedRef.current.fit && defaults.fit) {
          next.fit = defaults.fit;
          appliedLabels.push('Vestibilità');
        } else if (!userTouchedRef.current.fit) {
          next.fit = '';
        }

        if (!userTouchedRef.current.category_id && hasValidCategory) {
          next.category_id = defaults.category_id;
          appliedLabels.push('Categoria');
        }

        if (!userTouchedRef.current.brand && defaults.brand) {
          next.brand = defaults.brand;
          appliedLabels.push('Brand');
        } else if (!userTouchedRef.current.brand) {
          next.brand = '';
        }

        if (!userTouchedRef.current.commercial_name && defaults.commercial_name) {
          next.commercial_name = defaults.commercial_name;
          appliedLabels.push('Nome Modello');
        } else if (!userTouchedRef.current.commercial_name) {
          next.commercial_name = '';
        }

        return next;
      });

      if (!userTouchedRef.current.collection_id && hasValidSeason) {
        setSelectedSeason(defaults.collection_id);
        appliedLabels.push('Stagione');
      }

      if (appliedLabels.length > 0) {
        setAutofilledInfo({
          modelCode: cleanModel,
          sourceVariant: defaults.source_variant_code,
          fields: appliedLabels,
        });
      } else {
        setAutofilledInfo(null);
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [formData.model_code, isOffline, categories, seasons]);

  // 1c. Controllo duplicato in tempo reale su coppia (model_code + variant_code)
  useEffect(() => {
    const cleanModel = formData.model_code.trim();
    const cleanVariant = formData.variant_code.trim();
    const pairKey = `${cleanModel.toLowerCase()}::${cleanVariant.toLowerCase()}`;

    if (!cleanModel || !cleanVariant || isOffline) {
      setDuplicateAlert(null);
      return;
    }

    if (dismissedDuplicateKeyRef.current === pairKey) {
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      const existing = await findDuplicateProduct(supabase, cleanModel, cleanVariant);
      if (cancelled) return;

      if (existing) {
        setDuplicateAlert(existing);
      } else {
        setDuplicateAlert(null);
        if (replaceProductId) {
          setReplaceProductId(null);
          setReplaceProductLabel('');
        }
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [formData.model_code, formData.variant_code, isOffline, replaceProductId]);

  const handleConfirmRedoDuplicate = () => {
    if (!duplicateAlert) return;
    const pairKey = `${formData.model_code.trim().toLowerCase()}::${formData.variant_code.trim().toLowerCase()}`;
    dismissedDuplicateKeyRef.current = pairKey;
    setReplaceProductId(duplicateAlert.id);
    setReplaceProductLabel(`${duplicateAlert.model_code} / ${duplicateAlert.variant_code}`);
    setDuplicateAlert(null);
  };

  // 2. Acquisizione guidata (con compressione salva-iOS)
  const handleProductCapture = async (e, angle) => {
    const file = e.target.files[0];
    if (!file) return;

    try {
      const options = {
        maxSizeMB: 1,
        maxWidthOrHeight: 1920,
        useWebWorker: true,
        fileType: 'image/jpeg'
      };

      const compressedFile = await imageCompression(file, options);

      setProductImages(prev => {
        const existing = prev.filter(p => p.angle !== angle);
        return [...existing, { file: compressedFile, preview: URL.createObjectURL(compressedFile), angle }];
      });

    } catch (error) {
      console.error("Errore durante la compressione:", error);
      alert("Errore nell'elaborazione della foto. Riprova.");
    } finally {
      e.target.value = null;
    }
  };

  // 2b. Acquisizione foto cartellino composizione / made-in (una o più foto) + lettura DeepSeek
  const analyzeCompositionPhotos = async (imagesList) => {
    if (!imagesList || imagesList.length === 0) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setCompositionError("Offline: DeepSeek leggerà il cartellino automaticamente al ritorno della rete.");
      return;
    }

    setIsCompositionProcessing(true);
    setCompositionError('');
    try {
      const payload = new FormData();
      imagesList.forEach((img, idx) => {
        payload.append('images', img.file, `composition_${idx + 1}.jpg`);
      });

      const response = await fetch('/api/parse-composition', {
        method: 'POST',
        body: payload,
      });

      if (!response.ok) throw new Error('Errore lettura composizione');
      const data = await response.json();

      if (data.composition) userTouchedRef.current.composition = true;
      if (data.made_in) userTouchedRef.current.made_in = true;

      setFormData(prev => ({
        ...prev,
        composition: data.composition || prev.composition,
        made_in: data.made_in || prev.made_in,
      }));
    } catch (error) {
      console.error("Errore DeepSeek Composizione:", error);
      setCompositionError("Impossibile leggere il cartellino automaticamente. Puoi riprovare o compilare a mano.");
    } finally {
      setIsCompositionProcessing(false);
    }
  };

  const handleCompositionCapture = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    try {
      const options = {
        maxSizeMB: 1,
        maxWidthOrHeight: 1920,
        useWebWorker: true,
        fileType: 'image/jpeg'
      };

      const compressedEntries = await Promise.all(
        files.map(async (file, idx) => {
          const compressedFile = await imageCompression(file, options);
          return {
            id: `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
            file: compressedFile,
            preview: URL.createObjectURL(compressedFile),
          };
        })
      );

      const updatedList = [...compositionImages, ...compressedEntries];
      setCompositionImages(updatedList);
      analyzeCompositionPhotos(updatedList);
    } catch (error) {
      console.error("Errore durante la compressione cartellino composizione:", error);
      alert("Errore nell'elaborazione della foto del cartellino. Riprova.");
    } finally {
      e.target.value = null;
    }
  };

  const handleRemoveCompositionImage = (id) => {
    const target = compositionImages.find(img => img.id === id);
    if (target?.preview) URL.revokeObjectURL(target.preview);
    setCompositionImages(prev => prev.filter(img => img.id !== id));
  };

  // 3. Salvataggio (Online + Fallback Coda Offline IndexedDB)
  const handleSave = async () => {
    if (!formData.category_id) return alert("Devi selezionare una categoria.");
    if (!selectedSeason) return alert("Devi selezionare una stagione.");

    // FIX Discrepanza 1: per l'abbigliamento solo Fronte è obbligatorio (Retro opzionale)
    if (!isAccessory) {
      const hasFront = productImages.some(img => img.angle === 'front');
      if (!hasFront) return alert("Per l'abbigliamento devi scattare almeno la foto del Fronte.");
    } else {
      if (productImages.length === 0) return alert("Aggiungi almeno una foto del prodotto.");
    }

    const categoryName = categories.find(c => c.id === formData.category_id)?.name || '';

    // Verifica di sicurezza duplicato prima del salvataggio (se non già confermato come rifacimento)
    const cleanModel = formData.model_code.trim();
    const cleanVariant = formData.variant_code.trim();
    const pairKey = `${cleanModel.toLowerCase()}::${cleanVariant.toLowerCase()}`;
    if (
      cleanModel &&
      cleanVariant &&
      !replaceProductId &&
      dismissedDuplicateKeyRef.current !== pairKey &&
      (typeof navigator === 'undefined' || navigator.onLine)
    ) {
      const existing = await findDuplicateProduct(supabase, cleanModel, cleanVariant);
      if (existing) {
        setDuplicateAlert(existing);
        return;
      }
    }

    const offlinePayload = {
      workerId,
      selectedSeason,
      formData,
      categoryName,
      isAccessory,
      initialTagFile,
      productImages: productImages.map(img => ({ file: img.file, angle: img.angle })),
      compositionImages: compositionImages.map(img => ({ file: img.file })),
      replaceProductId,
    };

    setIsSaving(true);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      try {
        await enqueueOfflineProduct(offlinePayload);
        if (onOfflineQueued) onOfflineQueued();
        alert("Connessione assente: il prodotto è stato salvato in coda offline sul dispositivo e verrà caricato automaticamente al ritorno della rete.");
        onClose();
        return;
      } catch (offlineErr) {
        console.error("Errore salvataggio offline:", offlineErr);
        alert("Impossibile salvare il prodotto in coda offline.");
        setIsSaving(false);
        return;
      }
    }

    try {
      await submitProductToSupabase(offlinePayload);
      onClose();
    } catch (error) {
      console.error("Errore salvataggio:", error);
      // Fallback automatico su IndexedDB se errore di rete durante l'upload
      const isNetworkIssue =
        (typeof navigator !== 'undefined' && !navigator.onLine) ||
        error?.name === 'TypeError' ||
        /fetch|network|offline|timeout/i.test(error?.message || '');

      if (isNetworkIssue) {
        try {
          await enqueueOfflineProduct(offlinePayload);
          if (onOfflineQueued) onOfflineQueued();
          alert("Rete instabile durante l'upload: il prodotto è stato salvato al sicuro nella coda offline e verrà sincronizzato automaticamente.");
          onClose();
          return;
        } catch (offlineErr) {
          console.error("Errore fallback offline:", offlineErr);
        }
      }

      alert("Errore durante l'upload. Controlla la connessione e riprova.");
      setIsSaving(false);
    }
  };

  const menCategories = categories.filter(c => c.gender.toLowerCase() === 'uomo');
  const womenCategories = categories.filter(c => c.gender.toLowerCase() === 'donna');
  const unisexCategories = categories.filter(c => c.gender.toLowerCase() === 'unisex');

  const posesToRender = isAccessory ? accessoryPoses : clothingPoses;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 backdrop-blur-sm">
      <div className="bg-white w-full rounded-t-[2rem] min-h-[90vh] max-h-[94vh] flex flex-col shadow-2xl">

        <div className="px-6 py-4 flex justify-between items-center border-b border-gray-50">
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-black text-black">Completa Prodotto</h2>
            {isOffline && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 text-[11px] font-bold">
                <WifiOff size={12} /> Offline
              </span>
            )}
          </div>
          <button onClick={onClose} className="p-2 bg-gray-100 rounded-full text-gray-500 active:scale-90 transition-transform">
            <X size={20} strokeWidth={2.5} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-8 pb-32">

          {isOffline && (
            <div className="bg-amber-50 border border-amber-200 text-amber-900 p-3.5 rounded-2xl flex items-start gap-2.5 text-xs font-medium">
              <WifiOff size={16} className="mt-0.5 shrink-0 text-amber-600" />
              <p>Sei in modalità offline: puoi scattare normalmente tutte le foto e salvare. Il prodotto verrà conservato in coda locale e sincronizzato automaticamente al ritorno della rete.</p>
            </div>
          )}

          {replaceProductId && (
            <div className="flex items-start gap-2.5 bg-orange-50 border border-orange-200 text-orange-900 px-3.5 py-2.5 rounded-2xl text-xs font-semibold">
              <RotateCcw size={15} className="shrink-0 mt-0.5 text-orange-600" />
              <span>
                Modalità rifacimento attiva per <span className="font-mono font-bold">{replaceProductLabel}</span>: al salvataggio il vecchio prodotto verrà sostituito automaticamente.
              </span>
            </div>
          )}

          {autofilledInfo && (
            <div className="flex items-start gap-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 px-3.5 py-2.5 rounded-2xl text-xs font-semibold">
              <Sparkles size={15} className="shrink-0 mt-0.5 text-emerald-600" />
              <span>
                Precompilato dal modello <span className="font-mono font-bold">{autofilledInfo.modelCode}</span>
                {autofilledInfo.sourceVariant ? ` (var. ${autofilledInfo.sourceVariant})` : ''}:{' '}
                <strong>{autofilledInfo.fields.join(', ')}</strong>. Puoi modificare qualsiasi campo.
              </span>
            </div>
          )}

          {seasons.length > 0 && (
            <div className="space-y-3">
              <h3 className="font-bold text-gray-900">Stagione <span className="text-red-500">*</span></h3>
              <div className="flex overflow-x-auto gap-2 pb-2 hide-scrollbar snap-x">
                {seasons.map((season) => (
                  <button
                    key={season.id}
                    type="button"
                    onClick={() => {
                      userTouchedRef.current.collection_id = true;
                      setSelectedSeason(season.id);
                    }}
                    className={`flex-shrink-0 snap-start px-5 py-2.5 rounded-xl text-sm font-bold transition-all border ${
                      selectedSeason === season.id
                        ? 'bg-black text-white border-black shadow-md'
                        : 'bg-gray-50 text-gray-600 border-gray-200 hover:bg-gray-100'
                    }`}
                  >
                    {season.collection}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-4">
            <div className="flex justify-between items-end mb-2">
              <h3 className="font-bold text-gray-900">Dati Cartellino</h3>
              {isOcrProcessing ? <Loader2 size={16} className="animate-spin text-gray-400" /> : <Check size={16} className="text-black" />}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-1">
                <input
                  type="text" value={formData.model_code}
                  onChange={e => setFormData({ ...formData, model_code: e.target.value })}
                  className="w-full bg-gray-100 rounded-xl px-4 py-3 text-black font-mono font-medium placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-black"
                  placeholder={isOcrProcessing ? "Lettura..." : "Modello"}
                />
              </div>
              <div className="col-span-1">
                <input
                  type="text" value={formData.variant_code}
                  onChange={e => setFormData({ ...formData, variant_code: e.target.value })}
                  className="w-full bg-gray-100 rounded-xl px-4 py-3 text-black font-mono font-medium placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-black"
                  placeholder={isOcrProcessing ? "Lettura..." : "Variante"}
                />
              </div>
              <div className="col-span-2">
                <input
                  type="text" value={formData.ean}
                  onChange={e => setFormData({ ...formData, ean: e.target.value })}
                  className="w-full bg-gray-100 rounded-xl px-4 py-3 text-black font-mono font-medium placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-black"
                  placeholder={isOcrProcessing ? "Lettura EAN..." : "Codice a barre"}
                />
              </div>
              <div className="col-span-1">
                <input
                  type="text" value={formData.brand}
                  onChange={e => {
                    userTouchedRef.current.brand = true;
                    setFormData({ ...formData, brand: e.target.value });
                  }}
                  className="w-full bg-gray-100 rounded-xl px-4 py-3 text-black text-sm font-medium placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-black"
                  placeholder="Brand (auto-rilevato)"
                />
              </div>
              <div className="col-span-1">
                <input
                  type="text" value={formData.commercial_name}
                  onChange={e => {
                    userTouchedRef.current.commercial_name = true;
                    setFormData({ ...formData, commercial_name: e.target.value });
                  }}
                  className="w-full bg-gray-100 rounded-xl px-4 py-3 text-black text-sm font-medium placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-black"
                  placeholder="Nome Modello (es. Air Force 1)"
                />
              </div>
              <div className="col-span-2">
                <div className="relative">
                  <Ruler size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                  <input
                    type="text"
                    list="fit-suggestions"
                    value={formData.fit}
                    onChange={e => {
                      userTouchedRef.current.fit = true;
                      setFormData({ ...formData, fit: e.target.value });
                    }}
                    className="w-full bg-gray-100 rounded-xl pl-9 pr-4 py-3 text-black text-sm font-medium placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-black"
                    placeholder="Vestibilità (auto da foto/web: es. Regular fit, Slim fit, Oversize)"
                  />
                  <datalist id="fit-suggestions">
                    <option value="Regular fit" />
                    <option value="Slim fit" />
                    <option value="Oversize" />
                    <option value="Relaxed fit" />
                    <option value="Boxy fit" />
                    <option value="Cropped" />
                    <option value="Sfiancata" />
                    <option value="Taglio dritto" />
                    <option value="Calzata regolare" />
                  </datalist>
                </div>
              </div>
            </div>
            <p className="text-[11px] text-gray-400 flex items-center gap-1.5">
              <Globe size={12} className="shrink-0" />
              Se lasciati vuoti, Brand, Nome Commerciale e Vestibilità vengono estratti automaticamente da ricerca online e foto del capo.
            </p>
          </div>

          <div className="space-y-4">
            <div className="flex justify-between items-center">
              <div className="flex items-center gap-2">
                <Tag size={16} className="text-gray-700" />
                <h3 className="font-bold text-gray-900">Cartellino Composizione &amp; Made in</h3>
              </div>
              <div className="flex items-center gap-2">
                {compositionImages.length > 0 && !isCompositionProcessing && !isOffline && (
                  <button
                    type="button"
                    onClick={() => analyzeCompositionPhotos(compositionImages)}
                    className="flex items-center gap-1 text-xs font-bold text-indigo-600 bg-indigo-50 px-2.5 py-1 rounded-lg hover:bg-indigo-100 active:scale-95 transition-all"
                  >
                    <RefreshCw size={12} /> Rileggi AI
                  </button>
                )}
                {isCompositionProcessing ? (
                  <Loader2 size={16} className="animate-spin text-indigo-500" />
                ) : (formData.composition || formData.made_in) ? (
                  <Check size={16} className="text-emerald-600" />
                ) : (
                  <span className="text-[11px] font-semibold text-gray-400">Opzionale</span>
                )}
              </div>
            </div>

            <p className="text-xs text-gray-500 leading-relaxed">
              Scatta una o più foto del cartellino interno (composizione e provenienza). DeepSeek leggerà i dati e li aggiungerà sotto il modello nella descrizione.
            </p>

            <div className="flex overflow-x-auto gap-3 pb-1 hide-scrollbar">
              {compositionImages.map((img, idx) => (
                <div key={img.id} className="relative flex-shrink-0 w-24 h-24 rounded-2xl overflow-hidden border border-gray-200 bg-gray-50">
                  <img src={img.preview} alt={`Composizione ${idx + 1}`} className="w-full h-full object-cover" />
                  <button
                    type="button"
                    onClick={() => handleRemoveCompositionImage(img.id)}
                    className="absolute top-1.5 right-1.5 w-6 h-6 bg-black/75 text-white rounded-full flex items-center justify-center active:scale-90 transition-transform"
                    title="Rimuovi foto"
                  >
                    <X size={13} strokeWidth={2.5} />
                  </button>
                  <span className="absolute bottom-1 left-1.5 bg-black/60 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-md">
                    #{idx + 1}
                  </span>
                </div>
              ))}

              <input
                id="capture-composition-tag"
                type="file"
                accept="image/*"
                capture="environment"
                multiple
                className="hidden"
                onChange={handleCompositionCapture}
              />
              <label
                htmlFor="capture-composition-tag"
                className="flex-shrink-0 w-24 h-24 rounded-2xl border-2 border-dashed border-gray-300 bg-gray-50 hover:bg-gray-100 flex flex-col items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-all text-gray-600"
              >
                {compositionImages.length === 0 ? <Camera size={20} /> : <Plus size={20} />}
                <span className="text-[11px] font-bold text-center leading-tight px-1">
                  {compositionImages.length === 0 ? 'Scatta' : 'Altra foto'}
                </span>
              </label>
            </div>

            {compositionError && (
              <p className="text-xs font-medium text-amber-600">{compositionError}</p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={formData.composition}
                onChange={e => {
                  userTouchedRef.current.composition = true;
                  setFormData({ ...formData, composition: e.target.value });
                }}
                className="w-full bg-gray-100 rounded-xl px-4 py-3 text-black text-sm font-medium placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-black"
                placeholder={isCompositionProcessing ? "Lettura composizione..." : "Composizione (es. 100% lana)"}
              />
              <input
                type="text"
                value={formData.made_in}
                onChange={e => {
                  userTouchedRef.current.made_in = true;
                  setFormData({ ...formData, made_in: e.target.value });
                }}
                className="w-full bg-gray-100 rounded-xl px-4 py-3 text-black text-sm font-medium placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-black"
                placeholder={isCompositionProcessing ? "Lettura Made in..." : "Made in (es. Made in Bangladesh)"}
              />
            </div>
          </div>

          <div className="space-y-2">
            <h3 className="font-bold text-gray-900">Categoria <span className="text-red-500">*</span></h3>
            <select
              value={formData.category_id}
              onChange={e => {
                userTouchedRef.current.category_id = true;
                setFormData({ ...formData, category_id: e.target.value });
              }}
              className="w-full bg-gray-100 rounded-xl px-4 py-4 text-black font-medium appearance-none focus:outline-none focus:ring-2 focus:ring-black"
            >
              <option value="" disabled>Seleziona tipologia...</option>
              {womenCategories.length > 0 && (
                <optgroup label="Donna">
                  {womenCategories.map(cat => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
                </optgroup>
              )}
              {menCategories.length > 0 && (
                <optgroup label="Uomo">
                  {menCategories.map(cat => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
                </optgroup>
              )}
              {unisexCategories.length > 0 && (
                <optgroup label="Accessori / Unisex">
                  {unisexCategories.map(cat => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
                </optgroup>
              )}
            </select>
          </div>

          {formData.category_id && (
            <div className="space-y-4">
              <h3 className="font-bold text-gray-900">Scatta le foto richieste</h3>

              <div className="bg-blue-50 text-blue-800 p-3 rounded-xl flex items-start gap-3 text-sm font-medium mb-4">
                <Info size={20} className="mt-0.5 shrink-0" />
                <p>
                  {isAccessory
                    ? "Poggia l'oggetto su una superficie pulita. L'AI rimuoverà lo sfondo e aggiungerà ombre realistiche."
                    : "Stendi il capo per Fronte e Retro: verranno generati i Flat-Lay e direttamente dalla foto Fronte originale verrà creato anche il Virtual Try-On su modello. Etichette e dettagli verranno scontornati."}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-4">
                {posesToRender.map((pose) => {
                  const capturedImage = productImages.find(img => img.angle === pose.angle);

                  return (
                    <div key={pose.angle} className={`relative aspect-square bg-gray-50 rounded-2xl overflow-hidden flex flex-col group border-2 border-dashed ${pose.required && !capturedImage ? 'border-red-300 bg-red-50/50' : 'border-gray-300'}`}>

                      {!capturedImage && (
                        <div className="absolute inset-0 flex flex-col items-center justify-center p-2 text-center pointer-events-none">
                          <span className={`text-sm font-bold ${pose.required ? 'text-red-500' : 'text-gray-500'}`}>
                            {pose.label}
                            {pose.required && '*'}
                          </span>
                        </div>
                      )}

                      {capturedImage && (
                        <img src={capturedImage.preview} alt={pose.label} className="absolute inset-0 w-full h-full object-cover z-10" />
                      )}

                      <input
                        id={`capture-${pose.angle}`} type="file" accept="image/*" capture="environment"
                        className="hidden" onChange={(e) => handleProductCapture(e, pose.angle)}
                      />
                      <label
                        htmlFor={`capture-${pose.angle}`}
                        className={`absolute inset-0 z-20 flex flex-col justify-end p-3 cursor-pointer ${capturedImage ? 'opacity-0 group-hover:opacity-100 bg-black/40' : 'bg-transparent'} transition-all`}
                      >
                        <div className="bg-black text-white w-full py-2.5 rounded-xl flex justify-center items-center gap-2 backdrop-blur-md shadow-md active:scale-95 transition-transform">
                          <Camera size={18} />
                          <span className="text-sm font-bold">{capturedImage ? 'Rifai' : 'Scatta'}</span>
                        </div>
                      </label>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="absolute bottom-0 left-0 right-0 p-6 bg-white border-t border-gray-50 shadow-[0_-10px_20px_rgb(0,0,0,0.02)]">
          <button
            onClick={handleSave}
            disabled={
              isSaving ||
              isOcrProcessing ||
              !formData.category_id ||
              !selectedSeason ||
              (!isAccessory && !productImages.some(img => img.angle === 'front')) ||
              (isAccessory && productImages.length === 0)
            }
            className="w-full py-4 rounded-2xl font-black text-white text-lg transition-all disabled:bg-gray-200 disabled:text-gray-400 bg-black active:scale-95 shadow-lg"
          >
            {isSaving ? (
              <span className="flex items-center justify-center gap-2">
                <Loader2 size={24} className="animate-spin" /> Elaborazione...
              </span>
            ) : isOffline ? 'Salva in Coda Offline' : 'Salva Prodotto'}
          </button>
        </div>

      </div>

      {/* AVVISO CUSTOM DUPLICATO MODELLO + VARIANTE */}
      {duplicateAlert && (
        <div className="fixed inset-0 z-[70] bg-zinc-950/65 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-sm rounded-3xl p-6 shadow-2xl border border-zinc-100 animate-in zoom-in-95 duration-200">
            <div className="w-14 h-14 bg-amber-50 text-amber-600 rounded-full flex items-center justify-center mx-auto mb-4 border-4 border-amber-100">
              <AlertTriangle size={28} strokeWidth={2.5} />
            </div>

            <h3 className="text-xl font-black text-zinc-900 text-center mb-1.5">
              Prodotto già esistente
            </h3>
            <p className="text-sm text-zinc-600 text-center leading-relaxed mb-4">
              La coppia <span className="font-mono font-bold text-zinc-900">{duplicateAlert.model_code}</span>{' '}
              + variante <span className="font-mono font-bold text-zinc-900">{duplicateAlert.variant_code}</span> è già presente in inventario.
            </p>

            <div className="flex items-center gap-3 p-3 rounded-2xl bg-zinc-50 border border-zinc-200/80 mb-6">
              {duplicateAlert.cover_image_url ? (
                <img
                  src={duplicateAlert.cover_image_url}
                  alt={duplicateAlert.model_code}
                  className="w-14 h-18 object-cover rounded-xl bg-white border border-zinc-200 shrink-0"
                />
              ) : (
                <div className="w-14 h-16 rounded-xl bg-zinc-200/70 flex items-center justify-center text-zinc-400 shrink-0">
                  <Camera size={20} />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-zinc-900 truncate">
                  {duplicateAlert.title || `${duplicateAlert.model_code} (${duplicateAlert.variant_code})`}
                </p>
                <div className="flex flex-wrap items-center gap-1.5 mt-1">
                  {duplicateAlert.collection_name && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700">
                      {duplicateAlert.collection_name}
                    </span>
                  )}
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-zinc-200/80 text-zinc-700 uppercase">
                    {duplicateAlert.status === 'downloaded'
                      ? 'Archiviato'
                      : duplicateAlert.status === 'completed'
                        ? 'Pronto'
                        : duplicateAlert.status === 'processing'
                          ? 'In elaborazione'
                          : 'Bozza'}
                  </span>
                </div>
                {duplicateAlert.created_at && (
                  <p className="text-[11px] text-zinc-400 mt-1">
                    Caricato il {new Date(duplicateAlert.created_at).toLocaleDateString('it-IT')}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="w-full py-3.5 rounded-xl bg-zinc-900 text-white font-bold text-sm hover:bg-zinc-800 active:scale-95 transition-all shadow-lg shadow-zinc-900/15"
              >
                Chiudi e fai altri prodotti
              </button>
              <button
                type="button"
                onClick={handleConfirmRedoDuplicate}
                className="w-full py-3.5 rounded-xl bg-orange-50 text-orange-700 border border-orange-200 font-bold text-sm flex items-center justify-center gap-2 hover:bg-orange-100 active:scale-95 transition-all"
              >
                <RotateCcw size={16} strokeWidth={2.5} />
                Rifai questo prodotto
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
