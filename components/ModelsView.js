"use client"
import { useState, useEffect, useRef } from 'react';
import imageCompression from 'browser-image-compression';
import {
  Users,
  Plus,
  Sparkles,
  Check,
  X,
  Trash2,
  Upload,
  Loader2,
  Eye,
  Power,
  Ruler,
  Layers,
  ImagePlus,
  SlidersHorizontal,
} from 'lucide-react';

function getModelCoverUrl(model) {
  if (model.default_image_url) return model.default_image_url;
  const poses = model.ai_poses || [];
  const frontPose = poses.find((p) => p.angle === 'front') || poses[0];
  return frontPose?.base_image_url || null;
}

export default function ModelsView() {
  const [models, setModels] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [genderFilter, setGenderFilter] = useState('all'); // 'all' | 'donna' | 'uomo'

  // Modale creazione rapida nuovo modello
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    name: '',
    gender: 'donna',
    notes: '',
    cleanWhiteBg: true,
    applyAllCategories: true,
  });
  const [createFile, setCreateFile] = useState(null);
  const [createPreview, setCreatePreview] = useState('');
  const [isCreating, setIsCreating] = useState(false);

  // Modale gestione approfondita singolo modello + matrice pose
  const [activeModel, setActiveModel] = useState(null);
  const [editForm, setEditForm] = useState({
    name: '',
    gender: 'donna',
    notes: '',
    is_active: true,
  });
  const [defaultPhotoCleanBg, setDefaultPhotoCleanBg] = useState(true);
  const [poseAngleTab, setPoseAngleTab] = useState('front'); // 'front' | 'back' | 'side'
  const [poseAutoWhiteBg, setPoseAutoWhiteBg] = useState(false);
  const [isSavingModel, setIsSavingModel] = useState(false);
  const [uploadingSlotKey, setUploadingSlotKey] = useState('');
  const [previewLightboxUrl, setPreviewLightboxUrl] = useState('');

  const createFileInputRef = useRef(null);
  const defaultPhotoInputRef = useRef(null);

  const loadModelsData = async () => {
    try {
      const res = await fetch('/api/models');
      const data = await res.json();
      if (res.ok) {
        setModels(data.models || []);
        setCategories(data.categories || []);
        return data.models || [];
      }
    } catch (err) {
      console.error('Errore caricamento modelli:', err);
    } finally {
      setLoading(false);
    }
    return [];
  };

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const res = await fetch('/api/models');
        const data = await res.json();
        if (mounted && res.ok) {
          setModels(data.models || []);
          setCategories(data.categories || []);
        }
      } catch (err) {
        console.error('Errore caricamento modelli:', err);
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const compressImage = async (file) => {
    return await imageCompression(file, {
      maxSizeMB: 1.5,
      maxWidthOrHeight: 2000,
      useWebWorker: true,
      fileType: 'image/jpeg',
    });
  };

  const handleOpenModelEditor = (model) => {
    setActiveModel(model);
    setEditForm({
      name: model.name || '',
      gender: (model.gender || 'donna').toLowerCase(),
      notes: model.notes || '',
      is_active: model.is_active !== false,
    });
    setPoseAngleTab('front');
  };

  const handleCreateFilePick = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = null;
    if (!f) return;
    try {
      const compressed = await compressImage(f);
      if (createPreview) URL.revokeObjectURL(createPreview);
      setCreateFile(compressed);
      setCreatePreview(URL.createObjectURL(compressed));
    } catch (err) {
      alert('Impossibile elaborare la foto selezionata.');
    }
  };

  const handleCreateModel = async (e) => {
    e.preventDefault();
    if (!createForm.name.trim()) return alert('Inserisci il nome del modello.');
    setIsCreating(true);
    try {
      const fd = new FormData();
      fd.append('action', 'create_model');
      fd.append('name', createForm.name.trim());
      fd.append('gender', createForm.gender);
      fd.append('notes', createForm.notes.trim());
      fd.append('is_active', 'true');
      fd.append('clean_white_bg', createForm.cleanWhiteBg ? 'true' : 'false');
      fd.append('apply_all_categories', createForm.applyAllCategories ? 'true' : 'false');
      if (createFile) {
        fd.append('file', createFile, 'model.jpg');
      }

      const res = await fetch('/api/models', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Errore creazione modello');

      setModels((prev) => [...prev, data.model]);
      setIsCreateOpen(false);
      setCreateForm({
        name: '',
        gender: 'donna',
        notes: '',
        cleanWhiteBg: true,
        applyAllCategories: true,
      });
      if (createPreview) URL.revokeObjectURL(createPreview);
      setCreateFile(null);
      setCreatePreview('');
      handleOpenModelEditor(data.model);
    } catch (err) {
      alert(err.message || 'Errore nella creazione del modello');
    } finally {
      setIsCreating(false);
    }
  };

  const handleToggleActiveQuick = async (e, model) => {
    e.stopPropagation();
    const nextState = model.is_active === false;
    setModels((prev) =>
      prev.map((m) => (m.id === model.id ? { ...m, is_active: nextState } : m))
    );
    try {
      const res = await fetch('/api/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_model',
          modelId: model.id,
          is_active: nextState,
        }),
      });
      if (!res.ok) throw new Error();
    } catch {
      setModels((prev) =>
        prev.map((m) => (m.id === model.id ? { ...m, is_active: !nextState } : m))
      );
      alert('Errore aggiornamento stato modello.');
    }
  };

  const handleSaveModelInfo = async (newDefaultFile = null) => {
    if (!activeModel) return;
    if (!editForm.name.trim()) return alert('Il nome del modello non può essere vuoto.');
    setIsSavingModel(true);
    try {
      const fd = new FormData();
      fd.append('action', 'update_model');
      fd.append('modelId', activeModel.id);
      fd.append('modelName', editForm.name.trim());
      fd.append('name', editForm.name.trim());
      fd.append('gender', editForm.gender);
      fd.append('notes', editForm.notes.trim());
      fd.append('is_active', editForm.is_active ? 'true' : 'false');
      fd.append('clean_white_bg', defaultPhotoCleanBg ? 'true' : 'false');
      if (newDefaultFile) {
        const compressed = await compressImage(newDefaultFile);
        fd.append('file', compressed, 'default_front.jpg');
      }

      const res = await fetch('/api/models', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Errore salvataggio modello');

      const merged = {
        ...data.model,
        products_count: activeModel.products_count || 0,
      };
      setActiveModel(merged);
      setModels((prev) => prev.map((m) => (m.id === merged.id ? merged : m)));
    } catch (err) {
      alert(err.message || 'Impossibile salvare le modifiche.');
    } finally {
      setIsSavingModel(false);
    }
  };

  const handleDeleteModel = async () => {
    if (!activeModel) return;
    const ok = confirm(
      `Eliminare definitivamente il modello "${activeModel.name}" e tutte le sue pose? I prodotti già generati manterranno le loro immagini.`
    );
    if (!ok) return;

    setIsSavingModel(true);
    try {
      const res = await fetch('/api/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_model', modelId: activeModel.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Errore eliminazione modello');

      setModels((prev) => prev.filter((m) => m.id !== activeModel.id));
      setActiveModel(null);
    } catch (err) {
      alert(err.message || 'Errore eliminazione modello.');
    } finally {
      setIsSavingModel(false);
    }
  };

  const handleUploadPose = async (category, angle, file) => {
    if (!activeModel || !file) return;
    const slotKey = `${category.id}_${angle}`;
    setUploadingSlotKey(slotKey);
    try {
      const compressed = await compressImage(file);
      const fd = new FormData();
      fd.append('action', 'upsert_pose');
      fd.append('modelId', activeModel.id);
      fd.append('modelName', activeModel.name);
      fd.append('categoryId', category.id);
      fd.append('categoryName', category.name);
      fd.append('angle', angle);
      fd.append('clean_white_bg', poseAutoWhiteBg ? 'true' : 'false');
      fd.append('file', compressed, 'pose.jpg');

      const res = await fetch('/api/models', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Errore caricamento posa');

      const nextPoses = [
        ...(activeModel.ai_poses || []).filter(
          (p) => !(p.category_id === category.id && p.angle === angle)
        ),
        data.pose,
      ];
      const updated = { ...activeModel, ai_poses: nextPoses };
      setActiveModel(updated);
      setModels((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    } catch (err) {
      alert(err.message || 'Impossibile caricare la posa.');
    } finally {
      setUploadingSlotKey('');
    }
  };

  const handleDeletePose = async (pose) => {
    if (!activeModel || !pose?.id) return;
    const slotKey = `${pose.category_id}_${pose.angle}`;
    setUploadingSlotKey(slotKey);
    try {
      const res = await fetch('/api/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_pose', poseId: pose.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Errore rimozione posa');

      const nextPoses = (activeModel.ai_poses || []).filter((p) => p.id !== pose.id);
      const updated = { ...activeModel, ai_poses: nextPoses };
      setActiveModel(updated);
      setModels((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    } catch (err) {
      alert(err.message || 'Errore rimozione posa.');
    } finally {
      setUploadingSlotKey('');
    }
  };

  const filteredModels = models.filter((m) =>
    genderFilter === 'all' ? true : m.gender?.toLowerCase() === genderFilter
  );

  const modelGenderCategories = activeModel
    ? categories.filter((c) => c.gender?.toLowerCase() === editForm.gender?.toLowerCase())
    : [];

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto pb-32 animate-in fade-in slide-in-from-bottom-4">
      {/* Barra azioni e filtri */}
      <div className="bg-white rounded-3xl p-5 md:p-6 shadow-sm border border-zinc-100 mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-zinc-900 text-white flex items-center justify-center">
              <Users size={20} />
            </div>
            <div>
              <h2 className="text-xl font-black text-zinc-900 leading-tight">Studio Modelli V-TON</h2>
              <p className="text-xs text-zinc-500 font-medium">
                {models.filter((m) => m.is_active !== false).length} attivi su {models.length} totali • Sfondo bianco puro catalogo
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex bg-zinc-100 p-1 rounded-xl">
            {[
              { id: 'all', label: 'Tutti' },
              { id: 'donna', label: 'Donna' },
              { id: 'uomo', label: 'Uomo' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setGenderFilter(tab.id)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  genderFilter === tab.id
                    ? 'bg-white text-zinc-900 shadow-sm'
                    : 'text-zinc-500 hover:text-zinc-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setIsCreateOpen(true)}
            className="inline-flex items-center gap-2 bg-zinc-900 text-white text-xs font-bold px-4 py-2.5 rounded-xl hover:bg-zinc-800 active:scale-95 transition-all shadow-sm"
          >
            <Plus size={16} strokeWidth={2.5} /> Nuovo Modello
          </button>
        </div>
      </div>

      {/* Griglia Modelli */}
      {loading ? (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="bg-white rounded-3xl p-3 border border-zinc-100 animate-pulse">
              <div className="aspect-[3/4] rounded-2xl bg-zinc-200/60 mb-3" />
              <div className="h-4 bg-zinc-200 rounded w-1/2 mb-2" />
              <div className="h-3 bg-zinc-100 rounded w-3/4" />
            </div>
          ))}
        </div>
      ) : filteredModels.length === 0 ? (
        <div className="bg-white rounded-3xl p-12 text-center border border-zinc-100">
          <Users size={36} className="mx-auto text-zinc-300 mb-3" />
          <p className="font-bold text-zinc-900">Nessun modello presente in questo filtro</p>
          <p className="text-xs text-zinc-500 mt-1">Clicca su &quot;Nuovo Modello&quot; per aggiungerne uno rapidamente.</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
          {filteredModels.map((model) => {
            const cover = getModelCoverUrl(model);
            const genderCats = categories.filter(
              (c) => c.gender?.toLowerCase() === model.gender?.toLowerCase()
            );
            const coveredFrontCount = genderCats.filter((c) =>
              (model.ai_poses || []).some((p) => p.category_id === c.id && p.angle === 'front')
            ).length;
            const isActive = model.is_active !== false;

            return (
              <div
                key={model.id}
                onClick={() => handleOpenModelEditor(model)}
                className={`group bg-white rounded-3xl p-2.5 shadow-sm border transition-all cursor-pointer active:scale-[0.99] flex flex-col ${
                  isActive
                    ? 'border-zinc-100 hover:border-zinc-300'
                    : 'border-zinc-200 opacity-65 grayscale-[40%]'
                }`}
              >
                <div className="aspect-[3/4] rounded-2xl bg-zinc-50 overflow-hidden relative border border-zinc-100 mb-3">
                  {cover ? (
                    <img
                      src={cover}
                      alt={model.name}
                      className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center text-zinc-300 gap-1">
                      <Users size={28} />
                      <span className="text-[11px] font-medium">Nessuna foto</span>
                    </div>
                  )}

                  <span className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-white/90 backdrop-blur-md text-zinc-900 shadow-sm">
                    {model.gender}
                  </span>

                  <button
                    type="button"
                    onClick={(e) => handleToggleActiveQuick(e, model)}
                    title={isActive ? 'Attivo (clicca per disattivare)' : 'Disattivato (clicca per attivare)'}
                    className={`absolute top-2.5 right-2.5 px-2.5 py-1 rounded-full text-[10px] font-black flex items-center gap-1 shadow-sm transition-colors ${
                      isActive
                        ? 'bg-emerald-500 text-white hover:bg-emerald-600'
                        : 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
                    }`}
                  >
                    <Power size={10} strokeWidth={3} />
                    {isActive ? 'ATTIVO' : 'OFF'}
                  </button>
                </div>

                <div className="px-1.5 pb-1 flex-1 flex flex-col justify-between gap-2">
                  <div>
                    <div className="flex items-center justify-between gap-1">
                      <h3 className="font-black text-base text-zinc-900 truncate">{model.name}</h3>
                      {model.products_count > 0 && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 shrink-0">
                          {model.products_count} capi
                        </span>
                      )}
                    </div>
                    {model.notes && (
                      <p className="text-[11px] text-zinc-500 truncate mt-0.5">{model.notes}</p>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-zinc-100 text-[11px] font-bold text-zinc-600">
                    <span className="flex items-center gap-1">
                      <Layers size={12} className="text-zinc-400" />
                      {coveredFrontCount}/{genderCats.length} pose
                      {model.default_image_url && coveredFrontCount < genderCats.length ? ' + base' : ''}
                    </span>
                    <span className="text-indigo-600 group-hover:underline">Gestisci →</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* MODALE CREAZIONE RAPIDA NUOVO MODELLO */}
      {isCreateOpen && (
        <div className="fixed inset-0 z-[95] bg-zinc-950/70 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white w-full max-w-lg rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <header className="px-6 py-4 border-b border-zinc-100 flex items-center justify-between bg-zinc-50">
              <div>
                <h3 className="font-black text-lg text-zinc-900">Aggiungi Nuovo Modello</h3>
                <p className="text-xs text-zinc-500">Basta 1 foto frontale per renderlo subito operativo nel V-TON</p>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateOpen(false)}
                className="p-2 rounded-full bg-white border border-zinc-200 text-zinc-500 hover:text-zinc-900"
              >
                <X size={18} />
              </button>
            </header>

            <form onSubmit={handleCreateModel} className="p-6 overflow-y-auto space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-zinc-600 uppercase mb-1">Nome Modello *</label>
                  <input
                    type="text"
                    required
                    value={createForm.name}
                    onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })}
                    placeholder="Es. Sofia o Matteo"
                    className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-zinc-900 outline-none focus:ring-2 focus:ring-zinc-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-zinc-600 uppercase mb-1">Genere *</label>
                  <select
                    value={createForm.gender}
                    onChange={(e) => setCreateForm({ ...createForm, gender: e.target.value })}
                    className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-zinc-900 outline-none focus:ring-2 focus:ring-zinc-900"
                  >
                    <option value="donna">Donna</option>
                    <option value="uomo">Uomo</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-zinc-600 uppercase mb-1">
                  Note Fisiche / Corporatura (Opzionale, usate dal V-TON)
                </label>
                <input
                  type="text"
                  value={createForm.notes}
                  onChange={(e) => setCreateForm({ ...createForm, notes: e.target.value })}
                  placeholder="Es. 176cm, corporatura snella, taglia S"
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3.5 py-2.5 text-sm font-medium text-zinc-900 outline-none focus:ring-2 focus:ring-zinc-900"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-zinc-600 uppercase mb-1.5">
                  Foto Principale Frontale (Consigliata a figura 3/4 o intera)
                </label>
                <input
                  ref={createFileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleCreateFilePick}
                />
                <div
                  onClick={() => createFileInputRef.current?.click()}
                  className="border-2 border-dashed border-zinc-200 hover:border-zinc-400 rounded-2xl p-4 bg-zinc-50 cursor-pointer transition-colors flex items-center gap-4"
                >
                  {createPreview ? (
                    <img
                      src={createPreview}
                      alt="Anteprima nuovo modello"
                      className="w-20 h-28 object-cover rounded-xl border border-zinc-200 bg-white shrink-0"
                    />
                  ) : (
                    <div className="w-20 h-28 rounded-xl bg-white border border-zinc-200 flex items-center justify-center text-zinc-400 shrink-0">
                      <ImagePlus size={24} />
                    </div>
                  )}
                  <div className="text-left">
                    <p className="text-sm font-bold text-zinc-900">
                      {createPreview ? 'Cambia foto principale' : 'Seleziona o scatta foto modello'}
                    </p>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      Puoi aggiungere o personalizzare le pose per singola categoria anche subito dopo.
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-2.5 bg-zinc-50 p-3.5 rounded-2xl border border-zinc-100">
                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={createForm.cleanWhiteBg}
                    onChange={(e) => setCreateForm({ ...createForm, cleanWhiteBg: e.target.checked })}
                    className="mt-0.5 w-4 h-4 accent-zinc-900 rounded"
                  />
                  <span className="text-xs font-semibold text-zinc-800">
                    Pulisci automaticamente lo sfondo in <strong>bianco puro (#FFFFFF)</strong> con Photoroom
                  </span>
                </label>

                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={createForm.applyAllCategories}
                    onChange={(e) =>
                      setCreateForm({ ...createForm, applyAllCategories: e.target.checked })
                    }
                    className="mt-0.5 w-4 h-4 accent-zinc-900 rounded"
                  />
                  <span className="text-xs font-semibold text-zinc-800">
                    Imposta subito questa foto come posa <strong>Front</strong> iniziale per tutte le categorie
                  </span>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsCreateOpen(false)}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold text-zinc-600 hover:bg-zinc-100"
                >
                  Annulla
                </button>
                <button
                  type="submit"
                  disabled={isCreating}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-900 text-white text-xs font-bold hover:bg-zinc-800 active:scale-95 transition-all disabled:opacity-50"
                >
                  {isCreating ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
                  {isCreating ? 'Creazione in corso...' : 'Crea Modello'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PANNELLO COMPLETO MODIFICA MODELLO & MATRICE POSE PER CATEGORIA */}
      {activeModel && (
        <div className="fixed inset-0 z-[95] bg-zinc-950/75 backdrop-blur-sm flex items-center justify-center p-0 md:p-6 animate-in fade-in duration-150">
          <div className="bg-zinc-50 w-full h-full md:h-auto md:max-h-[92vh] md:max-w-5xl md:rounded-3xl shadow-2xl overflow-hidden flex flex-col">
            <header className="px-5 py-4 bg-white border-b border-zinc-200 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-zinc-100 overflow-hidden border border-zinc-200 shrink-0">
                  {getModelCoverUrl(activeModel) ? (
                    <img
                      src={getModelCoverUrl(activeModel)}
                      alt={activeModel.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-zinc-400">
                      <Users size={18} />
                    </div>
                  )}
                </div>
                <div className="min-w-0">
                  <h3 className="font-black text-lg text-zinc-900 truncate">
                    Modello: {activeModel.name}
                  </h3>
                  <p className="text-xs text-zinc-500 font-medium">
                    Configurazione anagrafica, corporatura e pose per ogni categoria
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setActiveModel(null)}
                className="p-2.5 rounded-full bg-zinc-100 text-zinc-700 hover:bg-zinc-200 transition-colors"
              >
                <X size={20} />
              </button>
            </header>

            <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-6">
              {/* SEZIONE 1: DATI MODELLO & FOTO UNIVERSALE */}
              <div className="bg-white rounded-3xl p-5 border border-zinc-200/80 shadow-sm grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
                {/* Foto Universale di Fallback */}
                <div className="md:col-span-3 flex flex-col items-center gap-2">
                  <div className="w-36 md:w-full aspect-[3/4] rounded-2xl bg-zinc-50 border border-zinc-200 overflow-hidden relative">
                    {getModelCoverUrl(activeModel) ? (
                      <img
                        src={getModelCoverUrl(activeModel)}
                        alt={activeModel.name}
                        onClick={() => setPreviewLightboxUrl(getModelCoverUrl(activeModel))}
                        className="w-full h-full object-cover cursor-zoom-in"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center text-zinc-300 text-xs font-medium p-3 text-center">
                        <ImagePlus size={24} className="mb-1" />
                        Nessuna foto universale
                      </div>
                    )}
                  </div>

                  <input
                    ref={defaultPhotoInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = null;
                      if (f) handleSaveModelInfo(f);
                    }}
                  />
                  <button
                    type="button"
                    disabled={isSavingModel}
                    onClick={() => defaultPhotoInputRef.current?.click()}
                    className="w-full inline-flex items-center justify-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-800 transition-colors disabled:opacity-50"
                  >
                    {isSavingModel ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
                    Foto Base Universale
                  </button>
                  <label className="flex items-center gap-1.5 text-[11px] text-zinc-500 font-medium cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={defaultPhotoCleanBg}
                      onChange={(e) => setDefaultPhotoCleanBg(e.target.checked)}
                      className="accent-zinc-900 rounded"
                    />
                    Sfondo #FFFFFF AI
                  </label>
                </div>

                {/* Form Campi Anagrafici */}
                <div className="md:col-span-9 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-zinc-500 uppercase mb-1">Nome</label>
                      <input
                        type="text"
                        value={editForm.name}
                        onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                        className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3.5 py-2.5 text-sm font-bold text-zinc-900 outline-none focus:ring-2 focus:ring-zinc-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-zinc-500 uppercase mb-1">Genere</label>
                      <select
                        value={editForm.gender}
                        onChange={(e) => setEditForm({ ...editForm, gender: e.target.value })}
                        className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3.5 py-2.5 text-sm font-bold text-zinc-900 outline-none focus:ring-2 focus:ring-zinc-900"
                      >
                        <option value="donna">Donna</option>
                        <option value="uomo">Uomo</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-zinc-500 uppercase mb-1">Stato V-TON</label>
                      <button
                        type="button"
                        onClick={() => setEditForm({ ...editForm, is_active: !editForm.is_active })}
                        className={`w-full px-3.5 py-2.5 rounded-xl text-sm font-bold border flex items-center justify-center gap-2 transition-colors ${
                          editForm.is_active
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            : 'bg-zinc-100 border-zinc-200 text-zinc-600'
                        }`}
                      >
                        <Power size={15} />
                        {editForm.is_active ? 'Attivo in Catalogo' : 'Disattivato'}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="flex items-center gap-1.5 text-xs font-bold text-zinc-500 uppercase mb-1">
                      <Ruler size={13} /> Note Fisiche / Altezza / Vestibilità Modello (inviate al V-TON)
                    </label>
                    <input
                      type="text"
                      value={editForm.notes}
                      onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                      placeholder="Es. Altezza 178cm, corporatura snella, indossa taglia S/40"
                      className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3.5 py-2.5 text-sm font-medium text-zinc-900 outline-none focus:ring-2 focus:ring-zinc-900"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-zinc-100">
                    <button
                      type="button"
                      onClick={handleDeleteModel}
                      disabled={isSavingModel}
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-red-600 hover:bg-red-50 px-3.5 py-2 rounded-xl transition-colors disabled:opacity-50"
                    >
                      <Trash2 size={14} /> Elimina Modello
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSaveModelInfo(null)}
                      disabled={isSavingModel}
                      className="inline-flex items-center gap-2 bg-zinc-900 text-white text-xs font-bold px-5 py-2.5 rounded-xl hover:bg-zinc-800 active:scale-95 transition-all disabled:opacity-50"
                    >
                      {isSavingModel ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                      Salva Modifiche Modello
                    </button>
                  </div>
                </div>
              </div>

              {/* SEZIONE 2: MATRICE POSE PER CATEGORIA */}
              <div className="bg-white rounded-3xl p-5 border border-zinc-200/80 shadow-sm space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h4 className="font-black text-base text-zinc-900 flex items-center gap-2">
                      <SlidersHorizontal size={16} className="text-indigo-600" />
                      Pose Specifiche per Categoria ({editForm.gender.toUpperCase()})
                    </h4>
                    <p className="text-xs text-zinc-500">
                      Il V-TON usa la posa <strong>Fronte</strong> della categoria del capo (se assente, usa automaticamente la Foto Base Universale).
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-700 bg-zinc-50 border border-zinc-200 px-3 py-1.5 rounded-xl cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={poseAutoWhiteBg}
                        onChange={(e) => setPoseAutoWhiteBg(e.target.checked)}
                        className="accent-indigo-600 rounded"
                      />
                      <Sparkles size={12} className="text-indigo-600" />
                      Scontorno #FFFFFF al caricamento
                    </label>

                    <div className="inline-flex bg-zinc-100 p-1 rounded-xl">
                      {[
                        { id: 'front', label: 'Fronte (V-TON)' },
                        { id: 'back', label: 'Retro' },
                        { id: 'side', label: 'Lato' },
                      ].map((ang) => (
                        <button
                          key={ang.id}
                          type="button"
                          onClick={() => setPoseAngleTab(ang.id)}
                          className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                            poseAngleTab === ang.id
                              ? 'bg-white text-zinc-900 shadow-sm'
                              : 'text-zinc-500 hover:text-zinc-800'
                          }`}
                        >
                          {ang.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
                  {modelGenderCategories.map((cat) => {
                    const pose = (activeModel.ai_poses || []).find(
                      (p) => p.category_id === cat.id && p.angle === poseAngleTab
                    );
                    const slotKey = `${cat.id}_${poseAngleTab}`;
                    const isSlotUploading = uploadingSlotKey === slotKey;

                    return (
                      <div
                        key={slotKey}
                        className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-2.5 flex flex-col justify-between gap-2"
                      >
                        <div className="flex items-center justify-between px-1">
                          <span className="text-xs font-black uppercase tracking-wide text-zinc-800 truncate">
                            {cat.name}
                          </span>
                          <span className="text-[10px] font-bold text-zinc-400 uppercase">{poseAngleTab}</span>
                        </div>

                        <div className="aspect-[3/4] rounded-xl bg-white border border-zinc-200/80 overflow-hidden relative flex items-center justify-center">
                          {isSlotUploading ? (
                            <div className="flex flex-col items-center gap-1.5 text-indigo-600">
                              <Loader2 size={22} className="animate-spin" />
                              <span className="text-[11px] font-bold">Caricamento...</span>
                            </div>
                          ) : pose?.base_image_url ? (
                            <>
                              <img
                                src={pose.base_image_url}
                                alt={`${activeModel.name} ${cat.name} ${poseAngleTab}`}
                                onClick={() => setPreviewLightboxUrl(pose.base_image_url)}
                                className="w-full h-full object-cover cursor-zoom-in"
                              />
                              <button
                                type="button"
                                onClick={() => setPreviewLightboxUrl(pose.base_image_url)}
                                className="absolute top-2 right-2 p-1.5 rounded-full bg-zinc-900/70 text-white hover:bg-zinc-900"
                                title="Ingrandisci"
                              >
                                <Eye size={12} />
                              </button>
                            </>
                          ) : (
                            <div className="text-center p-3 text-zinc-400">
                              <ImagePlus size={20} className="mx-auto mb-1 opacity-60" />
                              <p className="text-[10px] font-semibold leading-tight">
                                {activeModel.default_image_url && poseAngleTab === 'front'
                                  ? 'Usa Foto Base Universale'
                                  : 'Nessuna posa specifica'}
                              </p>
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <label className="flex-1 inline-flex items-center justify-center gap-1 text-[11px] font-bold py-2 px-2 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 cursor-pointer active:scale-95 transition-all text-center">
                            <Upload size={12} />
                            {pose ? 'Sostituisci' : 'Carica'}
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              disabled={isSlotUploading}
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = null;
                                if (f) handleUploadPose(cat, poseAngleTab, f);
                              }}
                            />
                          </label>

                          {pose && (
                            <button
                              type="button"
                              disabled={isSlotUploading}
                              onClick={() => handleDeletePose(pose)}
                              title="Rimuovi questa posa specifica"
                              className="p-2 rounded-xl bg-white border border-zinc-200 text-zinc-500 hover:text-red-600 hover:border-red-200 transition-colors"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* LIGHTBOX ANTEPRIMA POSA */}
      {previewLightboxUrl && (
        <div
          onClick={() => setPreviewLightboxUrl('')}
          className="fixed inset-0 z-[120] bg-zinc-950/90 backdrop-blur-md flex items-center justify-center p-4 cursor-zoom-out"
        >
          <button
            type="button"
            onClick={() => setPreviewLightboxUrl('')}
            className="absolute top-6 right-6 p-3 rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <X size={22} />
          </button>
          <img
            src={previewLightboxUrl}
            alt="Anteprima posa"
            className="max-h-[90vh] max-w-[92vw] object-contain rounded-2xl bg-white shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
