"use client"
import { useState, useEffect, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { PackageOpen, Sparkles, X, Edit, Trash2, CalendarDays, Loader2, Save, CheckSquare, MoreVertical, Check, Download, AlertTriangle, EyeOff, Clock, Share2, RefreshCw, CheckCheck, ChevronLeft, ChevronRight, Crop, RotateCcw, AlertCircle, MessageSquare, Wand2, CheckCircle2, Info, Eraser, Undo2, Images, ArrowLeftRight, Bookmark, TextSelect, ScanText, Copy, Camera, Plus, Tag, Globe, ExternalLink, ImagePlus, ShieldCheck, ShieldAlert, Ruler, SlidersHorizontal, ChevronDown, Users } from 'lucide-react';
import { TransformWrapper, TransformComponent } from 'react-zoom-pan-pinch';
import PullToRefresh from 'react-simple-pull-to-refresh';
import Cropper from 'react-easy-crop';
import JSZip from 'jszip';
import { saveAs } from 'file-saver';
import imageCompression from 'browser-image-compression';
import { appendCompositionToDescription, normalizeComposition, normalizeMadeIn, normalizeFit } from '../lib/composition';

// --- HELPER FUNCTION PER GENERARE L'IMMAGINE RITAGLIATA / CENTRATA ---
const createImage = (url) =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.addEventListener('load', () => resolve(image));
    image.addEventListener('error', (error) => reject(error));
    image.setAttribute('crossOrigin', 'anonymous');
    image.src = url;
  });

async function getCroppedImg(imageSrc, pixelCrop, bgColor = '#ffffff') {
  const image = await createImage(imageSrc);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');

  canvas.width = pixelCrop.width;
  canvas.height = pixelCrop.height;

  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.drawImage(
    image,
    -pixelCrop.x,
    -pixelCrop.y,
    image.width,
    image.height
  );

  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.95);
  });
}

const SkeletonGrid = () => (
  <div className="grid grid-cols-2 md:grid-cols-3 gap-4 p-4 max-w-3xl mx-auto">
    {[1, 2, 3, 4, 5, 6].map(i => (
      <div key={i} className="bg-white rounded-[1.25rem] p-2 shadow-sm border border-zinc-100 animate-pulse">
        <div className="aspect-[3/4] rounded-xl bg-zinc-200/60 mb-3"></div>
        <div className="px-2 pb-1 space-y-2">
          <div className="h-3 bg-zinc-200 rounded w-3/4"></div>
          <div className="h-2 bg-zinc-200 rounded w-1/2"></div>
        </div>
      </div>
    ))}
  </div>
);

// FIX Discrepanza 2: determinazione dinamica accessori dal DB (categories.gender / requires_model)
const isProductAccessory = (product) => {
  if (product?.categories) {
    if (product.categories.gender?.toLowerCase() === 'unisex') return true;
    if (product.categories.requires_model === false) return true;
    return false;
  }
  return false;
};

const ACCESSORY_ANGLES = [
  { angle: 'front', label: 'Fronte' },
  { angle: 'side', label: 'Lato Esterno' },
  { angle: 'back', label: 'Retro' },
  { angle: 'top', label: "Dall'alto" },
  { angle: 'detail', label: 'Dettaglio / Logo' },
  { angle: 'sole', label: 'Suola / Interno' },
];

const CLOTHING_ANGLES = [
  { angle: 'front', label: 'Fronte (Flat Lay)' },
  { angle: 'back', label: 'Retro (Flat Lay)' },
  { angle: 'inner_tag', label: 'Etichetta Interna' },
  { angle: 'detail_1', label: 'Dettaglio 1' },
  { angle: 'detail_2', label: 'Dettaglio 2' },
];

const ACCESSORY_ORDER = ['side', 'front', 'back', 'top', 'sole', 'detail'];
const APPAREL_ORDER = ['vton_front', 'front', 'back', 'inner_tag', 'detail_1', 'detail_2'];

const sortProcessedImages = (images = [], isAccessory = false) => {
  const targetOrder = isAccessory ? ACCESSORY_ORDER : APPAREL_ORDER;
  return [...images].sort((a, b) => {
    let indexA = targetOrder.indexOf(a.angle);
    let indexB = targetOrder.indexOf(b.angle);
    if (indexA === -1) indexA = 999;
    if (indexB === -1) indexB = 999;
    return indexA - indexB;
  });
};

export default function InventoryView({ viewMode, workerId, isDev = false, refreshKey, searchQuery, activeFilter, scannedEan, setScannedEan, onRedoProduct, onSelectionModeChange }) {
  const ITEMS_PER_PAGE = 500;
  const [currentPage, setCurrentPage] = useState(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('inventoryCurrentPage');
      return saved ? parseInt(saved, 10) : 1;
    }
    return 1;
  });
  const [totalItems, setTotalItems] = useState(0);

  const [products, setProducts] = useState([]);
  const [seasons, setSeasons] = useState([]);
  const [loading, setLoading] = useState(true);
  
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [fullscreenImage, setFullscreenImage] = useState(null);
  
  // Stato per identificare il segnalibro globale (anche se in altre pagine)
  const [globalBookmarkId, setGlobalBookmarkId] = useState(null);

  const [contextMenu, setContextMenu] = useState({ visible: false, x: 0, y: 0, product: null });
  const [editingProduct, setEditingProduct] = useState(null);
  const [editForm, setEditForm] = useState({ model_code: '', variant_code: '', ean: '', collection_id: '', title: '', description: '', raw_text: '', composition: '', made_in: '', fit: '', brand: '', commercial_name: '' });
  const [isUpdating, setIsUpdating] = useState(false);

  const [editModalPos, setEditModalPos] = useState({ x: 0, y: 0 });
  const [isDraggingEdit, setIsDraggingEdit] = useState(false);
  const dragStartRef = useRef({ x: 0, y: 0 });

  const [isTextSelectMode, setIsTextSelectMode] = useState(false);
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedItemIds, setSelectedItemIds] = useState([]);
  const [lastSelectedId, setLastSelectedId] = useState(null); 
  const [deleteModal, setDeleteModal] = useState(null); 
  const [isDeleting, setIsDeleting] = useState(false);
  
  const [isSharing, setIsSharing] = useState(false); 
  const [isDownloading, setIsDownloading] = useState(false);
  
  const [isReparsing, setIsReparsing] = useState(false);
  const [isParsingComposition, setIsParsingComposition] = useState(false);
  const [isUploadingComposition, setIsUploadingComposition] = useState(false);
  const compositionInputRef = useRef(null);
  const [isIdentifyingOnline, setIsIdentifyingOnline] = useState(false);
  const [isRunningQa, setIsRunningQa] = useState(false);
  const [isBulkQaChecking, setIsBulkQaChecking] = useState(false);
  const [isRetryingJob, setIsRetryingJob] = useState(false);
  const [singlePhotoModalOpen, setSinglePhotoModalOpen] = useState(false);
  const [singlePhotoAngle, setSinglePhotoAngle] = useState('front');
  const [isReplacingSinglePhoto, setIsReplacingSinglePhoto] = useState(false);
  const singlePhotoInputRef = useRef(null);
  const fullscreenReplaceInputRef = useRef(null);
  const [isRegeneratingVton, setIsRegeneratingVton] = useState(false);
  const [isRegeneratingFlatlay, setIsRegeneratingFlatlay] = useState(false);
  const [isFullscreenMenuOpen, setIsFullscreenMenuOpen] = useState(false);
  const [isCustomRegenOpen, setIsCustomRegenOpen] = useState(false);
  const [customRegenPrompt, setCustomRegenPrompt] = useState('');
  const [isModelPickerOpen, setIsModelPickerOpen] = useState(false);
  const [modelPickerFromFullscreen, setModelPickerFromFullscreen] = useState(false);
  const [availableVtonModels, setAvailableVtonModels] = useState([]);
  const [isLoadingVtonModels, setIsLoadingVtonModels] = useState(false);
  const [modelPickerGenderTab, setModelPickerGenderTab] = useState('donna');
  const [isBulkReparsing, setIsBulkReparsing] = useState(false);
  const [isBulkReadingText, setIsBulkReadingText] = useState(false);

  const [isEditingImage, setIsEditingImage] = useState(false);
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [croppedAreaPixels, setCroppedAreaPixels] = useState(null);
  const [isSavingImage, setIsSavingImage] = useState(false);

  const [redoPromptOpen, setRedoPromptOpen] = useState(false);
  const [redoReason, setRedoReason] = useState('');
  const [isSubmittingRedo, setIsSubmittingRedo] = useState(false);
  const [isProcessingRedo, setIsProcessingRedo] = useState(false);

  const [isBulkActionsMenuOpen, setIsBulkActionsMenuOpen] = useState(false);

  const touchTimeout = useRef(null);
  const isLongPress = useRef(false);
  const imgTouchTimeout = useRef(null);
  const isImgLongPress = useRef(false);

  const [swipeOffset, setSwipeOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [modalTouchStartPos, setModalTouchStartPos] = useState(null);

  const [isBulkSeoGenerating, setIsBulkSeoGenerating] = useState(false);
  const [processQueue, setProcessQueue] = useState({ active: false, total: 0, current: 0, success: 0, fail: 0 });

  const [isSwapping, setIsSwapping] = useState(false);

  const [customAlert, setCustomAlert] = useState({ visible: false, title: '', message: '', type: 'info' });
  const showAlert = (title, message, type = 'info') => setCustomAlert({ visible: true, title, message, type });
  const closeAlert = () => setCustomAlert({ ...customAlert, visible: false });

  const displayedProducts = products.filter(p => {
    if (activeFilter === 'downloaded') return p.status === 'downloaded';
    if (p.status === 'downloaded') return false;

    if (isDev && activeFilter === 'qa-alert') {
      return (p.qa_status === 'warning' || p.qa_status === 'failed') && !p.qa_reviewed;
    }

    const processed = p.product_images?.filter(img => img.type === 'processed').length || 0;
    if (activeFilter === 'processing' && (p.status !== 'processing' || processed > 0)) return false;
    if (activeFilter === 'done' && processed === 0) return false;
    // FIX Discrepanza 4: filtro "Senza Foto" pulito (senza raws < 0 sempre falso)
    if (activeFilter === 'no-photo' && processed > 0) return false;
    return true;
  });

  const sortedDisplayedProducts = [...displayedProducts].sort((a, b) => {
    const aNeedsRedo = a.redo?.some(r => !r.done) ? 1 : 0;
    const bNeedsRedo = b.redo?.some(r => !r.done) ? 1 : 0;
    if (bNeedsRedo !== aNeedsRedo) return bNeedsRedo - aNeedsRedo;
    if (!isDev) return 0;
    const aQaCrit = !a.qa_reviewed && a.qa_status === 'failed' ? 2 : (!a.qa_reviewed && a.qa_status === 'warning' ? 1 : 0);
    const bQaCrit = !b.qa_reviewed && b.qa_status === 'failed' ? 2 : (!b.qa_reviewed && b.qa_status === 'warning' ? 1 : 0);
    return bQaCrit - aQaCrit;
  });
  
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, viewMode]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('inventoryCurrentPage', currentPage.toString());
    }
  }, [currentPage]);

  useEffect(() => {
    if (onSelectionModeChange) {
      onSelectionModeChange(isSelectionMode);
    }
  }, [isSelectionMode, onSelectionModeChange]);

  const fetchData = async () => {
    const { data: seasonsData } = await supabase.from('collections').select('*').order('created_at', { ascending: false });
    if (seasonsData) setSeasons(seasonsData);
    
    // Trova se esiste un segnalibro
    const { data: bData } = await supabase.from('products').select('id').eq('is_bookmarked', true).limit(1);
    if (bData && bData.length > 0) setGlobalBookmarkId(bData[0].id);
    else setGlobalBookmarkId(null);

    const from = (currentPage - 1) * ITEMS_PER_PAGE;
    const to = from + ITEMS_PER_PAGE - 1;

    let query = supabase
      .from('products')
      .select(`*, product_images(id, url, type, enabled, angle), collections(*), categories(id, name, gender, requires_model), redo(*), processing_jobs(id, status, attempts, max_attempts, last_error)`, { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, to);

    if (viewMode === 'my-products') query = query.eq('worker_id', workerId);

    if (searchQuery) {
       query = query.or(`model_code.ilike.%${searchQuery}%,ean.ilike.%${searchQuery}%,brand.ilike.%${searchQuery}%,commercial_name.ilike.%${searchQuery}%`);
    }

    if (activeFilter === 'downloaded') {
       query = query.eq('status', 'downloaded');
    } else if (isDev && activeFilter === 'qa-alert') {
       query = query.neq('status', 'downloaded').in('qa_status', ['warning', 'failed']).eq('qa_reviewed', false);
    } else {
       query = query.neq('status', 'downloaded');
    }

    const { data, error, count } = await query;
    if (!error && data) {
      setProducts(data);
      if (count !== null) setTotalItems(count);

      const params = new URLSearchParams(window.location.search);
      const sharedProductId = params.get('product');
      if (sharedProductId) {
        const sharedProduct = data.find(p => p.id === sharedProductId);
        if (sharedProduct) {
          window.history.pushState({ modal: 'product' }, '');
          setSelectedProduct(sharedProduct);
          window.history.replaceState(null, '', window.location.pathname);
        }
      }
    }
  };

  useEffect(() => { setLoading(true); fetchData().then(() => setLoading(false)); }, [viewMode, workerId, refreshKey, currentPage, searchQuery, activeFilter]);

  const handleNavigateProduct = (direction, e) => {
    if (e) e.stopPropagation();
    if (!selectedProduct) return;
    const currentIndex = sortedDisplayedProducts.findIndex(p => p.id === selectedProduct.id);
    
    if (direction === 'next' && currentIndex < sortedDisplayedProducts.length - 1) {
      setSelectedProduct(sortedDisplayedProducts[currentIndex + 1]);
    } else if (direction === 'prev' && currentIndex > 0) {
      setSelectedProduct(sortedDisplayedProducts[currentIndex - 1]);
    }

    setTimeout(() => {
      const container = document.getElementById('product-scroll-container');
      if (container) container.scrollTo(0, 0);
    }, 0);
  };

  const handleToggleBookmark = async (productToToggle) => {
    const isCurrentlyBookmarked = productToToggle.is_bookmarked;
    
    setProducts(prev => prev.map(p => ({
      ...p,
      is_bookmarked: p.id === productToToggle.id ? !isCurrentlyBookmarked : false
    })));

    if (selectedProduct && selectedProduct.id === productToToggle.id) {
      setSelectedProduct(prev => ({ ...prev, is_bookmarked: !isCurrentlyBookmarked }));
    } else if (selectedProduct) {
      setSelectedProduct(prev => ({ ...prev, is_bookmarked: false }));
    }

    // Aggiorna lo stato globale immediatamente
    if (!isCurrentlyBookmarked) {
      setGlobalBookmarkId(productToToggle.id);
    } else {
      setGlobalBookmarkId(null);
    }

    try {
      if (!isCurrentlyBookmarked) {
        await supabase.from('products').update({ is_bookmarked: false }).eq('is_bookmarked', true);
        await supabase.from('products').update({ is_bookmarked: true }).eq('id', productToToggle.id);
      } else {
        await supabase.from('products').update({ is_bookmarked: false }).eq('id', productToToggle.id);
      }
    } catch (err) {
      console.error("Errore aggiornamento segnalibro:", err);
      showAlert("Errore", "Impossibile aggiornare il segnalibro", "error");
    }
  };

  const handleGoToBookmark = () => {
    const el = document.getElementById(`product-${globalBookmarkId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      // Effetto visivo rapido
      el.classList.add('ring-4', 'ring-green-500', 'transition-all');
      setTimeout(() => el.classList.remove('ring-4', 'ring-green-500'), 1500);
    } else {
      showAlert("Segnalibro non visibile", "Il segnalibro si trova in un'altra pagina. Naviga tra le pagine per visualizzarlo.", "info");
    }
  };

  const handleSwapRawProcessed = async () => {
    if (!fullscreenImage || !selectedProduct) return;
    
    const currentType = fullscreenImage.type;
    if (currentType !== 'processed' && currentType !== 'raw_item') return;

    const targetType = currentType === 'processed' ? 'raw_item' : 'processed';
    
    const counterpart = selectedProduct.product_images.find(
      img => img.type === targetType && img.angle === fullscreenImage.angle
    );

    if (!counterpart) {
      showAlert("Attenzione", "Impossibile trovare la foto corrispondente per questo angolo.", "error");
      return;
    }

    setIsSwapping(true);
    try {
      await supabase.from('product_images').update({ type: targetType }).eq('id', fullscreenImage.id);
      await supabase.from('product_images').update({ type: currentType }).eq('id', counterpart.id);

      const updatedImages = selectedProduct.product_images.map(img => {
        if (img.id === fullscreenImage.id) return { ...img, type: targetType };
        if (img.id === counterpart.id) return { ...img, type: currentType };
        return img;
      });

      const updatedProduct = { ...selectedProduct, product_images: updatedImages };
      
      setProducts(prev => prev.map(p => p.id === updatedProduct.id ? updatedProduct : p));
      setSelectedProduct(updatedProduct);
      setFullscreenImage({ ...counterpart, type: currentType });
      
      showAlert("Scambio completato", "Le foto sono state invertite con successo.", "success");
    } catch (e) {
      console.error(e);
      showAlert("Errore", "Si è verificato un errore durante lo scambio.", "error");
    } finally {
      setIsSwapping(false);
    }
  };

  useEffect(() => {
    if (scannedEan && products.length > 0) {
      const foundProduct = products.find(p => p.ean === scannedEan || p.model_code === scannedEan);
      if (foundProduct) { window.history.pushState({ modal: 'product' }, ''); setSelectedProduct(foundProduct); } 
      else alert("Nessun prodotto trovato con EAN: " + scannedEan);
      setScannedEan('');
    }
  }, [scannedEan, products, setScannedEan]);

  useEffect(() => {
    if (isSelectionMode && selectedItemIds.length === 0) {
      setIsSelectionMode(false);
      setLastSelectedId(null);
    }
  }, [selectedItemIds, isSelectionMode]);

  useEffect(() => {
    const handlePopState = (e) => {
      const state = e.state?.modal;
      if (state === 'product') { setFullscreenImage(null); setEditingProduct(null); setDeleteModal(null); setIsEditingImage(false); }
      else if (state === 'edit') { setFullscreenImage(null); setSelectedProduct(null); setDeleteModal(null); setIsEditingImage(false); }
      else if (state === 'delete') { setDeleteModal(null); }
      else { setFullscreenImage(null); setSelectedProduct(null); setEditingProduct(null); setDeleteModal(null); setIsEditingImage(false); }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const handleBulkReprocessPhotos = async () => {
    if (selectedItemIds.length === 0) return;
    setProcessQueue({ active: true, total: selectedItemIds.length, current: 0, success: 0, fail: 0 });
    setIsSelectionMode(false);

    let success = 0;
    let fail = 0;
    const itemsToProcess = [...selectedItemIds];
    setSelectedItemIds([]);
    setLastSelectedId(null);

    for (let i = 0; i < itemsToProcess.length; i++) {
      const productId = itemsToProcess[i];
      const product = products.find(p => p.id === productId);
      
      if (!product) { 
        fail++; 
        setProcessQueue(prev => ({ ...prev, current: i + 1, fail }));
        continue; 
      }

      try {
        const processedImages = product.product_images?.filter(img => img.type === 'processed') || [];
        if (processedImages.length > 0) {
          const paths = processedImages.map(img => {
            try { return img.url.split('/product-images/')[1]; } catch(e) { return null; }
          }).filter(Boolean);
          
          if (paths.length > 0) await supabase.storage.from('product-images').remove(paths);
          await supabase.from('product_images').delete().in('id', processedImages.map(img => img.id));
        }

        await supabase.from('products').update({ status: 'processing' }).eq('id', product.id);

        const rawImages = product.product_images?.filter(img => img.type === 'raw_item') || [];
        const isAccessory = isProductAccessory(product);
        const rawFrontImg = rawImages.find(r => r.angle === 'front');

        for (const raw of rawImages) {
          const needsFlatLay = !isAccessory && (raw.angle === 'front' || raw.angle === 'back');
          const endpoint = needsFlatLay ? '/api/generate-flatlay' : '/api/generate-product-bg';
          
          const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              productId: product.id,
              garmentImageUrl: raw.url,
              angle: raw.angle || 'sconosciuto'
            })
          });

          const resData = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(resData?.error || `Errore API per ${raw.angle}`);
        }

        // Il V-TON parte SEMPRE dalla foto originale Fronte (raw_item)
        if (!isAccessory && rawFrontImg?.url) {
          const vtonResponse = await fetch('/api/generate-vton', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              productId: product.id,
              garmentImageUrl: rawFrontImg.url,
              categoryId: product.category_id,
              categoryName: product.categories?.name || '',
              gender: product.categories?.gender || '',
              modelCode: product.model_code || '',
              preferredModelId: product.vton_model_id || '',
              fit: product.fit || '',
              composition: product.composition || '',
              title: product.title || '',
              description: product.description || '',
              rawText: product.raw_text || '',
              angle: 'vton_front',
              replaceExisting: true,
            }),
          });
          const vtonData = await vtonResponse.json().catch(() => ({}));
          if (!vtonResponse.ok) throw new Error(vtonData?.error || 'Errore API V-TON Photoroom');
        }

        await supabase.from('products').update({ status: 'completed' }).eq('id', product.id);
        success++;
      } catch (err) {
        console.error(err);
        fail++;
        await supabase.from('products').update({ status: 'draft' }).eq('id', product.id);
      }
      setProcessQueue(prev => ({ ...prev, current: i + 1, success, fail }));
    }

    setTimeout(() => {
      setProcessQueue(prev => ({ ...prev, active: false }));
      showAlert("Rielaborazione Foto Terminata", `L'operazione è conclusa.\n✅ Successi: ${success}\n❌ Falliti: ${fail}`, "success");
      fetchData(); 
    }, 2000);
  };

  const toggleSelection = (productId) => { 
    setSelectedItemIds(prev => {
      const isCurrentlySelected = prev.includes(productId);
      const newSelection = isCurrentlySelected ? prev.filter(id => id !== productId) : [...prev, productId];
      if (newSelection.length === 0) {
        setIsSelectionMode(false);
        setLastSelectedId(null);
      }
      return newSelection;
    }); 
    if (window.navigator?.vibrate) window.navigator.vibrate(50); 
  };

  const handleProductClick = (e, product) => { 
    if (isLongPress.current) return; 
    
    const isCtrl = e.ctrlKey || e.metaKey;
    const isShift = e.shiftKey;

    if (isCtrl || isShift || isSelectionMode) {
      e.preventDefault(); 
      setIsSelectionMode(true);

      if (isShift && lastSelectedId) {
        const currentIndex = sortedDisplayedProducts.findIndex(p => p.id === product.id);
        const lastIndex = sortedDisplayedProducts.findIndex(p => p.id === lastSelectedId);

        if (currentIndex !== -1 && lastIndex !== -1) {
          const start = Math.min(currentIndex, lastIndex);
          const end = Math.max(currentIndex, lastIndex);
          const rangeIds = sortedDisplayedProducts.slice(start, end + 1).map(p => p.id);

          setSelectedItemIds(prev => {
            const newSet = new Set(prev); 
            rangeIds.forEach(id => newSet.add(id));
            return Array.from(newSet);
          });
        } else {
          toggleSelection(product.id);
        }
        setLastSelectedId(product.id);
      } else {
        toggleSelection(product.id);
        setLastSelectedId(product.id);
      }
      return;
    }

    window.history.pushState({ modal: 'product' }, ''); 
    setSelectedProduct(product); 
    setRedoPromptOpen(false); 
    setRedoReason(''); 
  };

  const handleTouchStart = (e, product) => { 
    isLongPress.current = false; 
    touchTimeout.current = setTimeout(() => { 
      isLongPress.current = true; 
      handleContextMenuTrigger(e.touches[0].clientX, e.touches[0].clientY, product); 
    }, 500); 
  };

  const handleTouchEnd = () => { 
    if (touchTimeout.current) clearTimeout(touchTimeout.current); 
    setTimeout(() => { isLongPress.current = false; }, 100);
  };

  const handleTouchMove = () => { 
    if (touchTimeout.current) clearTimeout(touchTimeout.current); 
  };

  const handleRightClick = (e, product) => { 
    e.preventDefault(); 
    if (isLongPress.current) return;
    handleContextMenuTrigger(e.clientX, e.clientY, product); 
  };

  const handleContextMenuTrigger = (x, y, product) => {
    if (isSelectionMode) {
      if (!selectedItemIds.includes(product.id)) {
        toggleSelection(product.id);
        setLastSelectedId(product.id);
      }
    } else {
      const safeX = x + 180 > window.innerWidth ? window.innerWidth - 196 : x;
      const safeY = y + 150 > window.innerHeight ? window.innerHeight - 166 : y;
      if (window.navigator?.vibrate) window.navigator.vibrate(100);
      setContextMenu({ visible: true, x: safeX, y: safeY, product });
    }
  };

  const handleImgTouchStart = (e, img) => { 
    isImgLongPress.current = false; 
    imgTouchTimeout.current = setTimeout(() => { 
      isImgLongPress.current = true; 
      toggleImageEnabled(img); 
    }, 500); 
  };
  const handleImgTouchEnd = () => { 
    if (imgTouchTimeout.current) clearTimeout(imgTouchTimeout.current); 
    setTimeout(() => { isImgLongPress.current = false; }, 100);
  };
  const handleImgClick = (img) => { 
    if (isImgLongPress.current) return; 
    openFullscreenImage(img); 
  };

  const toggleImageEnabled = async (img) => {
    const newStatus = !img.enabled;
    if (window.navigator?.vibrate) window.navigator.vibrate(50);
    setSelectedProduct(prev => ({ ...prev, product_images: prev.product_images.map(i => i.id === img.id ? { ...i, enabled: newStatus } : i) }));
    setProducts(prev => prev.map(p => p.id === selectedProduct.id ? { ...p, product_images: p.product_images.map(i => i.id === img.id ? { ...i, enabled: newStatus } : i) } : p));
    await supabase.from('product_images').update({ enabled: newStatus }).eq('id', img.id);
  };
  
  const closeProductModal = () => { if (window.history.state?.modal === 'product') window.history.back(); else setSelectedProduct(null); };
  
  const openFullscreenImage = (img) => { 
    window.history.pushState({ modal: 'photo' }, ''); 
    setFullscreenImage(img); 
    setIsEditingImage(false); 
    setZoom(1); 
    setIsTextSelectMode(false);
    setIsFullscreenMenuOpen(false);
    setIsCustomRegenOpen(false);
    setCustomRegenPrompt('');
  };
  
  const closeFullscreenImage = () => { 
    setIsFullscreenMenuOpen(false);
    setIsCustomRegenOpen(false);
    setCustomRegenPrompt('');
    if (window.history.state?.modal === 'photo') window.history.back(); 
    else { setFullscreenImage(null); setIsEditingImage(false); setIsTextSelectMode(false); } 
  };
  
  const openEditModal = (product) => { 
    if (!window.history.state || window.history.state.modal !== 'edit') {
        window.history.pushState({ modal: 'edit' }, ''); 
    }
    setEditForm({ 
      model_code: product.model_code || '', 
      variant_code: product.variant_code || '', 
      ean: product.ean || '', 
      collection_id: product.collection_id || '', 
      title: product.title || '', 
      description: product.description || '',
      raw_text: product.raw_text || '',
      composition: product.composition || '',
      made_in: product.made_in || '',
      fit: product.fit || '',
      brand: product.brand || '',
      commercial_name: product.commercial_name || ''
    }); 
    setEditingProduct(product); 
    setEditModalPos({ x: 0, y: 0 }); 
  };
  
  const closeEditModal = () => { 
    if (window.history.state?.modal === 'edit') window.history.back(); 
    else setEditingProduct(null); 
    setEditModalPos({ x: 0, y: 0 }); 
  };
  
  const openDeleteModal = (type, product = null) => { window.history.pushState({ modal: 'delete' }, ''); setDeleteModal({ type, product }); };
  const closeDeleteModal = () => { if (window.history.state?.modal === 'delete') window.history.back(); else setDeleteModal(null); };

  useEffect(() => {
    const handleClickOutside = () => setContextMenu({ visible: false, x: 0, y: 0, product: null });
    if (contextMenu.visible) document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, [contextMenu.visible]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (isEditingImage) {
          setIsEditingImage(false);
          return;
        }
        if (fullscreenImage) {
          closeFullscreenImage();
          return;
        }
        if (editingProduct) {
          closeEditModal();
          return;
        }
        if (deleteModal) {
          closeDeleteModal();
          return;
        }
        if (contextMenu.visible) {
          setContextMenu({ visible: false, x: 0, y: 0, product: null });
          return;
        }
        if (selectedProduct) {
          closeProductModal();
          return;
        }
      }

      if (!selectedProduct || fullscreenImage || isEditingImage || editingProduct || deleteModal || contextMenu.visible || redoPromptOpen) return;
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

      if (e.key === 'ArrowLeft') handleNavigateProduct('prev');
      if (e.key === 'ArrowRight') handleNavigateProduct('next');
    };
    
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedProduct, fullscreenImage, isEditingImage, editingProduct, deleteModal, contextMenu.visible, redoPromptOpen, sortedDisplayedProducts]);

  const handleSelectAll = () => {
    const currentPageIds = sortedDisplayedProducts.map(p => p.id);
    const allCurrentSelected = currentPageIds.every(id => selectedItemIds.includes(id));

    if (allCurrentSelected && currentPageIds.length > 0) {
      setSelectedItemIds(prev => prev.filter(id => !currentPageIds.includes(id)));
    } else {
      setSelectedItemIds(prev => {
        const newSet = new Set([...prev, ...currentPageIds]);
        return Array.from(newSet);
      });
    }
  };

  const handleReparseTag = async () => {
    if (!fullscreenImage || !selectedProduct) return;
    setIsReparsing(true);
    try {
      const response = await fetch(fullscreenImage.url);
      const blob = await response.blob();
      const formData = new FormData();
      formData.append('image', blob, 'tag_image.jpg');
      
      const apiResponse = await fetch('/api/parse-tag', { method: 'POST', body: formData });
      if (!apiResponse.ok) throw new Error('Errore durante il parse');
      
      const parsedData = await apiResponse.json();
      
      if (parsedData.model_code) {
        const { error } = await supabase.from('products').update({
          model_code: parsedData.model_code,
          variant_code: parsedData.variant_code || '',
          ean: parsedData.ean || '',
          raw_text: parsedData.raw_text || selectedProduct.raw_text
        }).eq('id', selectedProduct.id);

        if (!error) {
          const updatedProduct = { 
            ...selectedProduct, 
            model_code: parsedData.model_code, 
            variant_code: parsedData.variant_code || '', 
            ean: parsedData.ean || '',
            raw_text: parsedData.raw_text || selectedProduct.raw_text
          };
          setSelectedProduct(updatedProduct);
          setProducts(prev => prev.map(p => p.id === updatedProduct.id ? updatedProduct : p));
          
          if (editingProduct && editingProduct.id === selectedProduct.id) {
              setEditForm(prev => ({
                  ...prev,
                  model_code: parsedData.model_code,
                  variant_code: parsedData.variant_code || '',
                  ean: parsedData.ean || '',
                  raw_text: parsedData.raw_text || prev.raw_text
              }));
          }

          alert(`✅ Dati etichetta estratti con AI!\n\nModello: ${parsedData.model_code}\nVariante: ${parsedData.variant_code}\nEAN: ${parsedData.ean}`);
        } else alert('Errore durante il salvataggio sul database.');
      } else alert('Nessun dato valido rilevato dall\'Intelligenza Artificiale.');
    } catch (err) {
      console.error(err);
      alert('Errore di comunicazione con il server AI.');
    } finally {
      setIsReparsing(false);
    }
  };

  const handleParseComposition = async (overrideImageUrls = null) => {
    if (!selectedProduct) return;

    const compUrls = Array.isArray(overrideImageUrls) && overrideImageUrls.length > 0
      ? overrideImageUrls
      : (selectedProduct.product_images?.filter(img => img.type === 'composition_tag').map(img => img.url) || []);

    if (compUrls.length === 0) {
      showAlert("Nessuna foto composizione", "Aggiungi prima una o più foto del cartellino composizione/Made in.", "info");
      return;
    }

    setIsParsingComposition(true);
    try {
      const apiResponse = await fetch('/api/parse-composition', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageUrls: compUrls }),
      });

      if (!apiResponse.ok) throw new Error('Errore API DeepSeek composizione');
      const parsed = await apiResponse.json();

      const nextComposition = parsed.composition || selectedProduct.composition || '';
      const nextMadeIn = parsed.made_in || selectedProduct.made_in || '';

      if (!nextComposition && !nextMadeIn) {
        showAlert("Nessun dato rilevato", "DeepSeek non è riuscito a leggere composizione o Made in da queste foto.", "info");
        return;
      }

      const nextDescription = appendCompositionToDescription(
        selectedProduct.description || '',
        nextComposition,
        nextMadeIn,
        selectedProduct.fit || ''
      );

      const { error } = await supabase.from('products').update({
        composition: nextComposition || null,
        made_in: nextMadeIn || null,
        description: nextDescription,
      }).eq('id', selectedProduct.id);

      if (error) throw error;

      const updatedProduct = {
        ...selectedProduct,
        composition: nextComposition || null,
        made_in: nextMadeIn || null,
        description: nextDescription,
      };
      setSelectedProduct(updatedProduct);
      setProducts(prev => prev.map(p => p.id === updatedProduct.id ? updatedProduct : p));

      if (editingProduct && editingProduct.id === selectedProduct.id) {
        setEditForm(prev => ({
          ...prev,
          composition: nextComposition,
          made_in: nextMadeIn,
          description: nextDescription,
        }));
      }

      showAlert(
        "Composizione aggiornata",
        `${nextComposition ? `Composizione: ${nextComposition}` : 'Composizione: non rilevata'}\n${nextMadeIn || 'Made in: non rilevato'}`,
        "success"
      );
    } catch (err) {
      console.error("Errore lettura composizione:", err);
      showAlert("Errore", "Impossibile leggere il cartellino composizione con DeepSeek.", "error");
    } finally {
      setIsParsingComposition(false);
    }
  };

  const handleAddCompositionPhotos = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0 || !selectedProduct) return;

    setIsUploadingComposition(true);
    try {
      const options = {
        maxSizeMB: 1,
        maxWidthOrHeight: 1920,
        useWebWorker: true,
        fileType: 'image/jpeg',
      };

      const existingCompImages = selectedProduct.product_images?.filter(img => img.type === 'composition_tag') || [];
      const baseIndex = existingCompImages.length;

      const uploadedRecords = [];
      for (let i = 0; i < files.length; i++) {
        const compressedFile = await imageCompression(files[i], options);
        const angle = `composition_${baseIndex + i + 1}`;
        const fileName = `${selectedProduct.id}_composition_tag_${angle}_${Date.now()}.jpg`;
        const filePath = `${selectedProduct.id}/${fileName}`;

        const { error: uploadError } = await supabase.storage
          .from('product-images')
          .upload(filePath, compressedFile, { contentType: 'image/jpeg' });
        if (uploadError) throw uploadError;

        const { data: { publicUrl } } = supabase.storage
          .from('product-images')
          .getPublicUrl(filePath);

        uploadedRecords.push({
          product_id: selectedProduct.id,
          url: publicUrl,
          type: 'composition_tag',
          angle,
        });
      }

      const { data: insertedImages, error: insertError } = await supabase
        .from('product_images')
        .insert(uploadedRecords)
        .select('id, url, type, enabled, angle');

      if (insertError) throw insertError;

      const updatedImages = [...(selectedProduct.product_images || []), ...(insertedImages || [])];
      const allCompUrls = updatedImages
        .filter(img => img.type === 'composition_tag')
        .map(img => img.url);

      let nextComposition = selectedProduct.composition || '';
      let nextMadeIn = selectedProduct.made_in || '';
      let nextDescription = selectedProduct.description || '';

      try {
        const apiResponse = await fetch('/api/parse-composition', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ imageUrls: allCompUrls }),
        });

        if (apiResponse.ok) {
          const parsed = await apiResponse.json();
          nextComposition = parsed.composition || nextComposition;
          nextMadeIn = parsed.made_in || nextMadeIn;
          if (nextComposition || nextMadeIn) {
            nextDescription = appendCompositionToDescription(
              nextDescription,
              nextComposition,
              nextMadeIn,
              selectedProduct.fit || ''
            );
            await supabase.from('products').update({
              composition: nextComposition || null,
              made_in: nextMadeIn || null,
              description: nextDescription,
            }).eq('id', selectedProduct.id);
          }
        }
      } catch (parseErr) {
        console.error("Errore DeepSeek post-upload composizione:", parseErr);
      }

      const updatedProduct = {
        ...selectedProduct,
        product_images: updatedImages,
        composition: nextComposition || null,
        made_in: nextMadeIn || null,
        description: nextDescription,
      };
      setSelectedProduct(updatedProduct);
      setProducts(prev => prev.map(p => p.id === updatedProduct.id ? updatedProduct : p));

      if (editingProduct && editingProduct.id === selectedProduct.id) {
        setEditForm(prev => ({
          ...prev,
          composition: nextComposition,
          made_in: nextMadeIn,
          description: nextDescription,
        }));
      }

      showAlert(
        "Cartellino composizione salvato",
        (nextComposition || nextMadeIn)
          ? `${nextComposition ? `Composizione: ${nextComposition}` : 'Composizione: non rilevata'}\n${nextMadeIn || 'Made in: non rilevato'}`
          : "Foto caricate. DeepSeek non ha rilevato testi leggibili: puoi riprovare o modificare a mano.",
        "success"
      );
    } catch (err) {
      console.error("Errore caricamento foto composizione:", err);
      showAlert("Errore", "Si è verificato un errore durante il caricamento del cartellino composizione.", "error");
    } finally {
      setIsUploadingComposition(false);
      e.target.value = null;
    }
  };

  const handleRetryProductPipeline = async () => {
    if (!selectedProduct) return;
    setIsRetryingJob(true);
    try {
      const response = await fetch('/api/process-queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: selectedProduct.id, force: true }),
      });

      const result = await response.json();
      if (!response.ok) throw new Error(result?.error || 'Errore rilancio elaborazione');

      const { data: refreshed } = await supabase
        .from('products')
        .select(`*, product_images(id, url, type, enabled, angle), collections(*), categories(id, name, gender, requires_model), redo(*), processing_jobs(id, status, attempts, max_attempts, last_error)`)
        .eq('id', selectedProduct.id)
        .single();

      if (refreshed) {
        setSelectedProduct(refreshed);
        setProducts(prev => prev.map(p => p.id === refreshed.id ? refreshed : p));
      }

      const jobRes = result?.results?.[0];
      if (jobRes?.success) {
        showAlert("Elaborazione completata", "Tutti gli step mancanti del prodotto sono stati completati con successo.", "success");
      } else {
        showAlert("Ritentativo parziale", jobRes?.error || "Alcuni step hanno riscontrato un errore e verranno ritentati.", "info");
      }
    } catch (err) {
      console.error("Errore retry pipeline:", err);
      showAlert("Errore", err.message || "Impossibile rilanciare l'elaborazione.", "error");
    } finally {
      setIsRetryingJob(false);
    }
  };

  const handleIdentifyAndRefreshSeo = async () => {
    if (!selectedProduct) return;
    setIsIdentifyingOnline(true);
    try {
      const categoryName = selectedProduct.categories?.name || '';
      const tagImage = selectedProduct.product_images?.find(img => img.type === 'tag');
      const tagUrl = tagImage ? tagImage.url : '';
      const compositionImageUrls = selectedProduct.product_images?.filter(img => img.type === 'composition_tag').map(img => img.url) || [];
      const otherImages = selectedProduct.product_images
        ?.filter(img => img.type === 'raw_item' || img.type === 'processed')
        .map(img => img.url) || [];

      const apiResponse = await fetch('/api/generate-seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelCode: selectedProduct.model_code || '',
          variantCode: selectedProduct.variant_code || '',
          ean: selectedProduct.ean || '',
          rawText: selectedProduct.raw_text || '',
          categoryName,
          isAccessory: isProductAccessory(selectedProduct),
          tagUrl,
          imageUrls: otherImages,
          composition: selectedProduct.composition || '',
          madeIn: selectedProduct.made_in || '',
          fit: selectedProduct.fit || '',
          compositionImageUrls,
          brand: selectedProduct.brand || '',
          commercialName: '',
          identifyOnline: true,
        }),
      });

      const parsedData = await apiResponse.json();
      if (!apiResponse.ok) throw new Error(parsedData?.error || 'Errore ricerca online');

      const updateFields = {
        title: parsedData.title || selectedProduct.title,
        description: parsedData.description || selectedProduct.description,
      };
      if (parsedData.brand) updateFields.brand = parsedData.brand;
      if (parsedData.commercial_name) updateFields.commercial_name = parsedData.commercial_name;
      if (parsedData.match_confidence) updateFields.match_confidence = parsedData.match_confidence;
      if (parsedData.match_source_url) updateFields.match_source_url = parsedData.match_source_url;
      if (parsedData.composition) updateFields.composition = parsedData.composition;
      if (parsedData.made_in) updateFields.made_in = parsedData.made_in;
      if (parsedData.fit) updateFields.fit = parsedData.fit;

      const { error } = await supabase.from('products').update(updateFields).eq('id', selectedProduct.id);
      if (error) throw error;

      const updatedProduct = { ...selectedProduct, ...updateFields };
      setSelectedProduct(updatedProduct);
      setProducts(prev => prev.map(p => p.id === updatedProduct.id ? updatedProduct : p));

      if (editingProduct && editingProduct.id === selectedProduct.id) {
        setEditForm(prev => ({
          ...prev,
          title: updateFields.title || prev.title,
          description: updateFields.description || prev.description,
          brand: updateFields.brand || prev.brand,
          commercial_name: updateFields.commercial_name || prev.commercial_name,
          composition: updateFields.composition || prev.composition,
          made_in: updateFields.made_in || prev.made_in,
          fit: updateFields.fit || prev.fit,
        }));
      }

      const matchSummary = updateFields.commercial_name
        ? `Match trovato: ${[updateFields.brand, updateFields.commercial_name].filter(Boolean).join(' ')}${updateFields.fit ? `\nVestibilità: ${updateFields.fit}` : ''}\n\nTitolo SEO aggiornato:\n${updateFields.title}`
        : `Nessun nome commerciale univoco trovato online, ma Titolo e Descrizione SEO sono stati rigenerati.${updateFields.fit ? `\nVestibilità: ${updateFields.fit}` : ''}`;

      showAlert("Identificazione & SEO Completata", matchSummary, "success");
    } catch (err) {
      console.error("Errore identificazione online:", err);
      showAlert("Errore", err.message || "Impossibile completare l'identificazione online.", "error");
    } finally {
      setIsIdentifyingOnline(false);
    }
  };

  const handleRunSingleQaCheck = async () => {
    if (!selectedProduct) return;
    setIsRunningQa(true);
    try {
      const response = await fetch('/api/qa-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: selectedProduct.id,
          allowImageAutoRetry: true,
          autoFixText: true,
        }),
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'Errore controllo QA');

      const { data: refreshed } = await supabase
        .from('products')
        .select(`*, product_images(id, url, type, enabled, angle), collections(*), categories(id, name, gender, requires_model), redo(*), processing_jobs(id, status, attempts, max_attempts, last_error)`)
        .eq('id', selectedProduct.id)
        .single();

      if (refreshed) {
        setSelectedProduct(refreshed);
        setProducts(prev => prev.map(p => p.id === refreshed.id ? refreshed : p));
        if (editingProduct && editingProduct.id === refreshed.id) {
          setEditForm(prev => ({
            ...prev,
            title: refreshed.title || prev.title,
            description: refreshed.description || prev.description,
            fit: refreshed.fit || prev.fit,
          }));
        }
      }

      const alertType = data.qa_status === 'failed' ? 'error' : data.qa_status === 'warning' ? 'info' : 'success';
      const fixesText = data.qa_report?.auto_fixes?.length
        ? `\n\n🔧 Auto-correzioni applicate:\n• ${data.qa_report.auto_fixes.join('\n• ')}`
        : '';

      showAlert(
        `Controllo QA: ${data.qa_score}/100`,
        `${data.qa_report?.summary || 'Controllo completato.'}${fixesText}`,
        alertType
      );
    } catch (err) {
      console.error("Errore controllo QA:", err);
      showAlert("Errore QA", err.message || "Impossibile eseguire il controllo anti-allucinazioni.", "error");
    } finally {
      setIsRunningQa(false);
    }
  };

  const handleApproveQa = async () => {
    if (!selectedProduct) return;
    try {
      const { error } = await supabase
        .from('products')
        .update({ qa_reviewed: true })
        .eq('id', selectedProduct.id);
      if (error) throw error;

      const updated = { ...selectedProduct, qa_reviewed: true };
      setSelectedProduct(updated);
      setProducts(prev => prev.map(p => p.id === updated.id ? updated : p));
      showAlert("Prodotto Approvato", "Gli avvisi QA sono stati contrassegnati come verificati.", "success");
    } catch (err) {
      console.error("Errore approvazione QA:", err);
      showAlert("Errore", "Impossibile aggiornare lo stato di revisione QA.", "error");
    }
  };

  const handleBulkQaCheck = async () => {
    setIsBulkActionsMenuOpen(false);
    if (selectedItemIds.length === 0) return;

    setIsBulkQaChecking(true);
    setProcessQueue({ active: true, total: selectedItemIds.length, current: 0, success: 0, fail: 0 });
    setIsSelectionMode(false);

    const itemsToCheck = [...selectedItemIds];
    setSelectedItemIds([]);
    setLastSelectedId(null);

    let passedCount = 0;
    let flaggedCount = 0;
    let errorCount = 0;

    for (let i = 0; i < itemsToCheck.length; i++) {
      const productId = itemsToCheck[i];
      try {
        const res = await fetch('/api/qa-check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            productId,
            allowImageAutoRetry: true,
            autoFixText: true,
          }),
        });
        if (!res.ok) throw new Error('Errore QA API');
        const data = await res.json();
        if (data.qa_status === 'warning' || data.qa_status === 'failed') {
          flaggedCount++;
        } else {
          passedCount++;
        }
      } catch {
        errorCount++;
      }

      setProcessQueue(prev => ({
        ...prev,
        current: i + 1,
        success: passedCount + flaggedCount,
        fail: errorCount,
      }));
    }

    await fetchData();
    setProcessQueue(prev => ({ ...prev, active: false }));
    setIsBulkQaChecking(false);
    showAlert(
      "Controllo QA Massivo Terminato",
      `✅ Verificati / Auto-corretti: ${passedCount}\n⚠️ Con anomalie da controllare: ${flaggedCount}${errorCount > 0 ? `\n❌ Errori: ${errorCount}` : ''}`,
      flaggedCount > 0 ? 'info' : 'success'
    );
  };

  const handleAddOrReplaceSinglePhoto = async (file, targetAngle, fromFullscreen = false) => {
    if (!file || !selectedProduct || !targetAngle) return;
    setIsReplacingSinglePhoto(true);
    try {
      const compressedFile = await imageCompression(file, {
        maxSizeMB: 1,
        maxWidthOrHeight: 1920,
        useWebWorker: true,
        fileType: 'image/jpeg',
      });

      // 1. Rimuovi SOLO le vecchie foto (raw_item e processed) dello stesso angolo
      const oldAngleImages = (selectedProduct.product_images || []).filter(
        img => img.angle === targetAngle && (img.type === 'raw_item' || img.type === 'processed')
      );

      if (oldAngleImages.length > 0) {
        const oldPaths = oldAngleImages
          .map(img => {
            try { return img.url.split('/product-images/')[1]; } catch { return null; }
          })
          .filter(Boolean);

        if (oldPaths.length > 0) {
          await supabase.storage.from('product-images').remove(oldPaths);
        }
        await supabase.from('product_images').delete().in('id', oldAngleImages.map(i => i.id));
      }

      // 2. Carica la nuova foto grezza
      const fileName = `${selectedProduct.id}_raw_item_${targetAngle}_${Date.now()}.jpg`;
      const filePath = `${selectedProduct.id}/${fileName}`;

      const { error: uploadError } = await supabase.storage
        .from('product-images')
        .upload(filePath, compressedFile, { contentType: 'image/jpeg' });
      if (uploadError) throw uploadError;

      const { data: { publicUrl } } = supabase.storage
        .from('product-images')
        .getPublicUrl(filePath);

      const { data: insertedRaw, error: insertRawErr } = await supabase
        .from('product_images')
        .insert([{
          product_id: selectedProduct.id,
          url: publicUrl,
          type: 'raw_item',
          angle: targetAngle,
        }])
        .select('id, url, type, enabled, angle')
        .single();
      if (insertRawErr) throw insertRawErr;

      // 3. Elabora SOLO questo angolo con Photoroom
      const isAccessory = isProductAccessory(selectedProduct);
      const needsFlatLay = !isAccessory && (targetAngle === 'front' || targetAngle === 'back');
      const endpoint = needsFlatLay ? '/api/generate-flatlay' : '/api/generate-product-bg';

      const apiResponse = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: selectedProduct.id,
          garmentImageUrl: publicUrl,
          angle: targetAngle,
        }),
      });

      const apiData = await apiResponse.json();
      if (!apiResponse.ok) throw new Error(apiData?.error || 'Errore elaborazione Photoroom');

      const newProcessedImg = apiData.image || {
        id: apiData.id || `proc_${Date.now()}`,
        url: apiData.url,
        type: 'processed',
        enabled: true,
        angle: targetAngle,
      };

      // Se abbiamo sostituito il Fronte di un capo d'abbigliamento, rigeneriamo anche il V-TON partendo dalla foto originale appena caricata
      let newVtonImg = null;
      let updatedVtonModelId = selectedProduct.vton_model_id || null;
      if (!isAccessory && targetAngle === 'front' && publicUrl) {
        try {
          const vtonRes = await fetch('/api/generate-vton', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              productId: selectedProduct.id,
              garmentImageUrl: publicUrl,
              categoryId: selectedProduct.category_id,
              categoryName: selectedProduct.categories?.name || '',
              gender: selectedProduct.categories?.gender || '',
              modelCode: selectedProduct.model_code || '',
              preferredModelId: selectedProduct.vton_model_id || '',
              fit: selectedProduct.fit || '',
              composition: selectedProduct.composition || '',
              title: selectedProduct.title || '',
              description: selectedProduct.description || '',
              rawText: selectedProduct.raw_text || '',
              angle: 'vton_front',
              replaceExisting: true,
            }),
          });
          const vtonData = await vtonRes.json();
          if (vtonRes.ok && vtonData?.url) {
            newVtonImg = vtonData.image || {
              id: vtonData.id || `vton_${Date.now()}`,
              url: vtonData.url,
              type: 'processed',
              enabled: true,
              angle: 'vton_front',
            };
            if (vtonData.modelId) updatedVtonModelId = vtonData.modelId;
          }
        } catch (vtonErr) {
          console.warn('Rigenerazione V-TON automatica non riuscita:', vtonErr);
        }
      }

      const remainingImages = (selectedProduct.product_images || []).filter(
        img =>
          !(img.angle === targetAngle && (img.type === 'raw_item' || img.type === 'processed')) &&
          !(newVtonImg && img.angle === 'vton_front' && img.type === 'processed')
      );
      const updatedImages = newVtonImg
        ? [...remainingImages, insertedRaw, newProcessedImg, newVtonImg]
        : [...remainingImages, insertedRaw, newProcessedImg];

      await supabase
        .from('products')
        .update({ status: 'completed', processing_error: null })
        .eq('id', selectedProduct.id);

      const updatedProduct = {
        ...selectedProduct,
        status: 'completed',
        processing_error: null,
        vton_model_id: updatedVtonModelId,
        product_images: updatedImages,
      };
      setSelectedProduct(updatedProduct);
      setProducts(prev => prev.map(p => p.id === updatedProduct.id ? updatedProduct : p));
      setSinglePhotoModalOpen(false);

      if (fromFullscreen) {
        setFullscreenImage(newProcessedImg);
      }
      setCustomRegenPrompt('');

      showAlert(
        "Foto aggiornata",
        newVtonImg
          ? `La foto "${targetAngle}" e il relativo Virtual Try-On indossato sono stati aggiornati con successo.`
          : `La foto "${targetAngle}" è stata caricata ed elaborata con successo senza toccare gli altri scatti.`,
        "success"
      );
    } catch (err) {
      console.error("Errore aggiunta/sostituzione singola foto:", err);
      showAlert("Errore", err.message || "Impossibile sostituire questa foto.", "error");
    } finally {
      setIsReplacingSinglePhoto(false);
    }
  };

  const openVtonModelPicker = async (fromFullscreen = false) => {
    if (!selectedProduct) return;
    const frontSource =
      selectedProduct.product_images?.find(img => img.type === 'raw_item' && img.angle === 'front') ||
      selectedProduct.product_images?.find(img => img.type === 'processed' && img.angle === 'front');
    if (!frontSource?.url) {
      showAlert(
        "Foto Fronte mancante",
        "Serve la foto Fronte originale del capo per poter generare il Virtual Try-On.",
        "error"
      );
      return;
    }

    setIsFullscreenMenuOpen(false);
    setIsCustomRegenOpen(false);
    setModelPickerFromFullscreen(fromFullscreen);
    const defaultGender =
      selectedProduct.categories?.gender?.toLowerCase() === 'uomo' ? 'uomo' : 'donna';
    setModelPickerGenderTab(defaultGender);
    setIsModelPickerOpen(true);

    setIsLoadingVtonModels(true);
    try {
      const res = await fetch('/api/models');
      const data = await res.json();
      if (res.ok && Array.isArray(data.models)) {
        setAvailableVtonModels(data.models);
      }
    } catch (err) {
      console.error("Errore caricamento modelli V-TON:", err);
    } finally {
      setIsLoadingVtonModels(false);
    }
  };

  const handleRegenerateVton = async ({
    chosenModelId = '',
    switchModel = false,
    fromFullscreen = false,
    customPrompt = '',
  } = {}) => {
    if (!selectedProduct || isRegeneratingVton) return;
    // Il V-TON parte SEMPRE dalla foto originale Fronte (raw_item)
    const frontSource =
      selectedProduct.product_images?.find(img => img.type === 'raw_item' && img.angle === 'front') ||
      selectedProduct.product_images?.find(img => img.type === 'processed' && img.angle === 'front');
    if (!frontSource?.url) {
      showAlert(
        "Foto Fronte mancante",
        "Serve la foto Fronte originale del capo per poter generare il Virtual Try-On.",
        "error"
      );
      return;
    }

    setIsModelPickerOpen(false);
    setIsFullscreenMenuOpen(false);
    setIsCustomRegenOpen(false);
    setIsRegeneratingVton(true);
    try {
      const preferredModelId = chosenModelId
        ? chosenModelId
        : switchModel
          ? ''
          : (selectedProduct.vton_model_id || '');
      const excludeModelId = chosenModelId
        ? ''
        : switchModel
          ? (selectedProduct.vton_model_id || '')
          : '';

      const response = await fetch('/api/generate-vton', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: selectedProduct.id,
          garmentImageUrl: frontSource.url,
          categoryId: selectedProduct.category_id,
          categoryName: selectedProduct.categories?.name || '',
          gender: selectedProduct.categories?.gender || '',
          modelCode: selectedProduct.model_code || '',
          preferredModelId,
          excludeModelId,
          fit: selectedProduct.fit || '',
          composition: selectedProduct.composition || '',
          title: selectedProduct.title || '',
          description: selectedProduct.description || '',
          rawText: selectedProduct.raw_text || '',
          customPrompt: (customPrompt || '').trim(),
          angle: 'vton_front',
          replaceExisting: true,
        }),
      });

      const vtonData = await response.json();
      if (!response.ok) throw new Error(vtonData?.error || 'Errore generazione Virtual Try-On');

      const newVtonImg = vtonData.image || {
        id: vtonData.id || `vton_${Date.now()}`,
        url: vtonData.url,
        type: 'processed',
        enabled: true,
        angle: 'vton_front',
      };

      const remainingImages = (selectedProduct.product_images || []).filter(
        img => !(img.type === 'processed' && img.angle === 'vton_front')
      );
      const updatedImages = [...remainingImages, newVtonImg];
      const updatedProduct = {
        ...selectedProduct,
        vton_model_id: vtonData.modelId || selectedProduct.vton_model_id,
        product_images: updatedImages,
      };

      setSelectedProduct(updatedProduct);
      setProducts(prev => prev.map(p => p.id === updatedProduct.id ? updatedProduct : p));

      if (fromFullscreen) {
        setFullscreenImage(newVtonImg);
      }
      setCustomRegenPrompt('');

      showAlert(
        "Virtual Try-On completato",
        vtonData.modelName
          ? `Scatto V-TON generato con successo sul modello ${vtonData.modelName}.`
          : "Scatto V-TON generato con successo.",
        "success"
      );
    } catch (err) {
      console.error("Errore rigenerazione V-TON:", err);
      showAlert("Errore V-TON", err.message || "Impossibile generare il Virtual Try-On.", "error");
    } finally {
      setIsRegeneratingVton(false);
    }
  };

  const handleRegenerateSinglePhotoAi = async (
    targetAngle,
    fromFullscreen = false,
    alsoUpdateVton = false,
    customPrompt = ''
  ) => {
    if (!selectedProduct || !targetAngle || isRegeneratingFlatlay) return;

    const sourceImg =
      selectedProduct.product_images?.find(img => img.type === 'raw_item' && img.angle === targetAngle) ||
      selectedProduct.product_images?.find(img => img.angle === targetAngle && img.type !== 'processed') ||
      selectedProduct.product_images?.find(img => img.angle === targetAngle);

    if (!sourceImg?.url) {
      showAlert(
        "Scatto originale mancante",
        `Nessuna foto trovata per l'angolo "${targetAngle}" da poter rielaborare.`,
        "error"
      );
      return;
    }

    setIsFullscreenMenuOpen(false);
    setIsCustomRegenOpen(false);
    setIsRegeneratingFlatlay(true);
    try {
      const isAccessory = isProductAccessory(selectedProduct);
      const needsFlatLay = !isAccessory && (targetAngle === 'front' || targetAngle === 'back');
      const endpoint = needsFlatLay ? '/api/generate-flatlay' : '/api/generate-product-bg';
      const cleanCustomPrompt = (customPrompt || '').trim();

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: selectedProduct.id,
          garmentImageUrl: sourceImg.url,
          angle: targetAngle,
          replaceExisting: true,
          customPrompt: cleanCustomPrompt,
        }),
      });

      const apiData = await response.json();
      if (!response.ok) throw new Error(apiData?.error || 'Errore rielaborazione foto AI');

      const newProcessedImg = apiData.image || {
        id: apiData.id || `proc_${Date.now()}`,
        url: apiData.url,
        type: 'processed',
        enabled: true,
        angle: targetAngle,
      };

      let newVtonImg = null;
      let updatedVtonModelId = selectedProduct.vton_model_id || null;
      if (alsoUpdateVton && !isAccessory && targetAngle === 'front' && sourceImg.url) {
        const vtonRes = await fetch('/api/generate-vton', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            productId: selectedProduct.id,
            garmentImageUrl: sourceImg.url,
            categoryId: selectedProduct.category_id,
            categoryName: selectedProduct.categories?.name || '',
            gender: selectedProduct.categories?.gender || '',
            modelCode: selectedProduct.model_code || '',
            preferredModelId: selectedProduct.vton_model_id || '',
            fit: selectedProduct.fit || '',
            composition: selectedProduct.composition || '',
            title: selectedProduct.title || '',
            description: selectedProduct.description || '',
            rawText: selectedProduct.raw_text || '',
            customPrompt: cleanCustomPrompt,
            angle: 'vton_front',
            replaceExisting: true,
          }),
        });
        const vtonData = await vtonRes.json();
        if (vtonRes.ok && vtonData?.url) {
          newVtonImg = vtonData.image || {
            id: vtonData.id || `vton_${Date.now()}`,
            url: vtonData.url,
            type: 'processed',
            enabled: true,
            angle: 'vton_front',
          };
          if (vtonData.modelId) updatedVtonModelId = vtonData.modelId;
        }
      }

      const remainingImages = (selectedProduct.product_images || []).filter(
        img =>
          !(img.type === 'processed' && img.angle === targetAngle) &&
          !(newVtonImg && img.type === 'processed' && img.angle === 'vton_front')
      );
      const updatedImages = newVtonImg
        ? [...remainingImages, newProcessedImg, newVtonImg]
        : [...remainingImages, newProcessedImg];

      const updatedProduct = {
        ...selectedProduct,
        vton_model_id: updatedVtonModelId,
        product_images: updatedImages,
      };

      setSelectedProduct(updatedProduct);
      setProducts(prev => prev.map(p => p.id === updatedProduct.id ? updatedProduct : p));
      setSinglePhotoModalOpen(false);

      if (fromFullscreen) {
        setFullscreenImage(newProcessedImg);
      }
      setCustomRegenPrompt('');

      showAlert(
        needsFlatLay ? "Flat-Lay rigenerato" : "Foto rielaborata",
        newVtonImg
          ? `Il Flat-Lay "${targetAngle}" e il relativo V-TON indossato sono stati rigenerati con successo.`
          : `La foto "${targetAngle}" è stata rigenerata in ${needsFlatLay ? 'Flat-Lay' : 'Scontorno AI'} partendo dallo scatto originale.`,
        "success"
      );
    } catch (err) {
      console.error("Errore rigenerazione singola foto AI:", err);
      showAlert("Errore", err.message || "Impossibile rigenerare questa foto.", "error");
    } finally {
      setIsRegeneratingFlatlay(false);
    }
  };

  const handleBulkReparse = async () => {
    setIsBulkActionsMenuOpen(false);
    if (selectedItemIds.length === 0) return;
    setIsBulkReparsing(true);

    let successCount = 0;
    let failCount = 0;

    for (const productId of selectedItemIds) {
      const product = products.find(p => p.id === productId);
      if (!product) continue;

      const rawImage = product.product_images?.find(img => img.type === 'tag') || product.product_images?.find(img => img.type !== 'processed');
      if (!rawImage) { failCount++; continue; }

      try {
        const response = await fetch(rawImage.url);
        const blob = await response.blob();
        
        const formData = new FormData();
        formData.append('image', blob, 'tag_image.jpg');
        
        const apiResponse = await fetch('/api/parse-tag', { method: 'POST', body: formData });
        if (!apiResponse.ok) throw new Error('Errore API');
        
        const parsedData = await apiResponse.json();
        
        if (parsedData.model_code) {
          const { error } = await supabase.from('products').update({
            model_code: parsedData.model_code,
            variant_code: parsedData.variant_code || '',
            ean: parsedData.ean || '',
            raw_text: parsedData.raw_text || product.raw_text
          }).eq('id', product.id);

          if (!error) {
            setProducts(prev => prev.map(p => p.id === product.id ? { 
              ...p, 
              model_code: parsedData.model_code, 
              variant_code: parsedData.variant_code || '', 
              ean: parsedData.ean || '',
              raw_text: parsedData.raw_text || product.raw_text
            } : p));
            successCount++;
          } else failCount++;
        } else failCount++;
      } catch (err) { failCount++; }
    }

    setIsBulkReparsing(false);
    alert(`Rielaborazione Completata!\n\n✅ Successi: ${successCount}\n❌ Falliti: ${failCount}`);
    setSelectedItemIds([]);
    setIsSelectionMode(false);
    setLastSelectedId(null);
  };

  const handleBulkReadText = async () => {
    setIsBulkActionsMenuOpen(false);
    if (selectedItemIds.length === 0) return;
    setIsBulkReadingText(true);
    setProcessQueue({ active: true, total: selectedItemIds.length, current: 0, success: 0, fail: 0 });
    setIsSelectionMode(false);

    let successCount = 0;
    let failCount = 0;
    const itemsToProcess = [...selectedItemIds];
    setSelectedItemIds([]);
    setLastSelectedId(null);

    for (let i = 0; i < itemsToProcess.length; i++) {
      const productId = itemsToProcess[i];
      const product = products.find(p => p.id === productId);
      if (!product) { 
        failCount++; 
        setProcessQueue(prev => ({ ...prev, current: i + 1, fail: failCount }));
        continue; 
      }

      const rawImage = product.product_images?.find(img => img.type === 'tag') || product.product_images?.find(img => img.type !== 'processed');
      if (!rawImage) { 
        failCount++; 
        setProcessQueue(prev => ({ ...prev, current: i + 1, fail: failCount }));
        continue; 
      }

      try {
        const response = await fetch(rawImage.url);
        const blob = await response.blob();
        
        const formData = new FormData();
        formData.append('image', blob, 'tag_image.jpg');
        
        const apiResponse = await fetch('/api/parse-tag', { method: 'POST', body: formData });
        if (!apiResponse.ok) throw new Error('Errore API');
        
        const parsedData = await apiResponse.json();
        
        if (parsedData.raw_text) {
          const { error } = await supabase.from('products').update({
            raw_text: parsedData.raw_text
          }).eq('id', product.id);

          if (!error) {
            setProducts(prev => prev.map(p => p.id === product.id ? { 
              ...p, 
              raw_text: parsedData.raw_text
            } : p));
            successCount++;
          } else failCount++;
        } else failCount++;
      } catch (err) { failCount++; }

      setProcessQueue(prev => ({ ...prev, current: i + 1, success: successCount, fail: failCount }));
    }

    setTimeout(() => {
      setProcessQueue(prev => ({ ...prev, active: false }));
      setIsBulkReadingText(false);
      showAlert("Estrazione Testo Completata", `L'operazione è conclusa.\n✅ Successi: ${successCount}\n❌ Falliti: ${failCount}`, "success");
    }, 2000);
  };

  const handleBulkSeoGenerate = async () => {
    setIsBulkActionsMenuOpen(false);
    if (selectedItemIds.length === 0) return;
    setIsBulkSeoGenerating(true);

    let successCount = 0;
    let failCount = 0;

    for (const productId of selectedItemIds) {
      const product = products.find(p => p.id === productId);
      if (!product) continue;

      let categoryName = '';
      if (product.category_id) {
        const { data: catData } = await supabase.from('categories').select('name').eq('id', product.category_id).single();
        if (catData) categoryName = catData.name;
      }

      const tagImage = product.product_images?.find(img => img.type === 'tag');
      const tagUrl = tagImage ? tagImage.url : (product.product_images?.[0]?.url || '');
      const compositionImageUrls = product.product_images?.filter(img => img.type === 'composition_tag').map(img => img.url) || [];
      const otherImages = product.product_images?.filter(img => img.id !== tagImage?.id && img.type !== 'composition_tag').map(img => img.url) || [];

      if (!tagUrl && otherImages.length === 0) {
        failCount++;
        continue;
      }

      try {
        const apiResponse = await fetch('/api/generate-seo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            modelCode: product.model_code || '',
            variantCode: product.variant_code || '',
            ean: product.ean || '',
            rawText: product.raw_text || '',
            categoryName: categoryName,
            isAccessory: isProductAccessory(product),
            tagUrl: tagUrl,
            imageUrls: otherImages,
            composition: product.composition || '',
            madeIn: product.made_in || '',
            fit: product.fit || '',
            compositionImageUrls,
            brand: product.brand || '',
            commercialName: product.commercial_name || '',
            identifyOnline: !product.commercial_name,
          })
        });

        if (!apiResponse.ok) throw new Error('Errore API SEO');
        const parsedData = await apiResponse.json();
        
        if (parsedData.title && parsedData.description) {
          const updateFields = {
            title: parsedData.title,
            description: parsedData.description,
          };
          if (parsedData.composition) updateFields.composition = parsedData.composition;
          if (parsedData.made_in) updateFields.made_in = parsedData.made_in;
          if (parsedData.fit) updateFields.fit = parsedData.fit;
          if (parsedData.brand) updateFields.brand = parsedData.brand;
          if (parsedData.commercial_name) updateFields.commercial_name = parsedData.commercial_name;
          if (parsedData.match_confidence) updateFields.match_confidence = parsedData.match_confidence;
          if (parsedData.match_source_url) updateFields.match_source_url = parsedData.match_source_url;

          const { error } = await supabase.from('products').update(updateFields).eq('id', product.id);

          if (!error) {
            setProducts(prev => prev.map(p => p.id === product.id ? { 
              ...p, 
              ...updateFields,
            } : p));
            
            if (selectedProduct && selectedProduct.id === product.id) {
               setSelectedProduct(prev => ({...prev, ...updateFields}));
            }
            successCount++;
          } else {
            failCount++;
          }
        } else {
          failCount++;
        }
      } catch (err) {
        console.error(err);
        failCount++;
      }
    }

    setIsBulkSeoGenerating(false);
    alert(`Generazione Titoli e Descrizioni Completata!\n\n✅ Successi: ${successCount}\n❌ Falliti: ${failCount}`);
    setSelectedItemIds([]);
    setIsSelectionMode(false);
    setLastSelectedId(null);
  };

  const handleSaveEditedImage = async () => {
    setIsSavingImage(true);
    try {
      const blob = await getCroppedImg(fullscreenImage.url, croppedAreaPixels, '#ffffff');
      const oldUrlParts = fullscreenImage.url.split('/product-images/');
      const oldPath = oldUrlParts.length > 1 ? oldUrlParts[1] : null;
      // FIX Discrepanza 3: salva il file ritagliato dentro la cartella {productId}/
      const newFileName = `${selectedProduct.id}/${selectedProduct.id}_edited_${Date.now()}.jpg`;

      const { data: uploadData, error: uploadError } = await supabase.storage
        .from('product-images')
        .upload(newFileName, blob, { contentType: 'image/jpeg', upsert: false });

      if (uploadError) throw uploadError;

      const { data: { publicUrl } } = supabase.storage
        .from('product-images')
        .getPublicUrl(newFileName);

      const { error: dbError } = await supabase
        .from('product_images')
        .update({ url: publicUrl })
        .eq('id', fullscreenImage.id);

      if (dbError) throw dbError;

      if (oldPath) {
        await supabase.storage.from('product-images').remove([oldPath]);
      }

      const updatedImg = { ...fullscreenImage, url: publicUrl };
      setFullscreenImage(updatedImg);

      setProducts(prev => prev.map(p => {
        if (p.id === selectedProduct.id) {
          return { ...p, product_images: p.product_images.map(i => i.id === updatedImg.id ? updatedImg : i) };
        }
        return p;
      }));

      setSelectedProduct(prev => ({
        ...prev,
        product_images: prev.product_images.map(i => i.id === updatedImg.id ? updatedImg : i)
      }));

      setIsEditingImage(false);
    } catch (e) {
      console.error(e);
      alert("Si è verificato un errore durante il salvataggio dell'immagine modificata.");
    } finally {
      setIsSavingImage(false);
    }
  };

  const handleShareProduct = async () => {
    if (!navigator.share) return alert("Browser non supporta la condivisione rapida.");
    setIsSharing(true);
    const productUrl = `${window.location.origin}${window.location.pathname}?product=${selectedProduct.id}`;
    const sortedProcessedForShare = sortProcessedImages(
      selectedProduct.product_images?.filter(i => i.type === 'processed' && i.enabled !== false) || [],
      isProductAccessory(selectedProduct)
    );
    const coverImageUrl = sortedProcessedForShare[0]?.url || selectedProduct.product_images?.find(i => i.type === 'raw_item')?.url;
    let shareData = { title: `Prodotto ${selectedProduct.model_code}`, text: `Dettagli: ${selectedProduct.model_code} (Var: ${selectedProduct.variant_code})\n\nApri: ${productUrl}` };
    if (coverImageUrl) {
      try {
        const response = await fetch(coverImageUrl);
        const blob = await response.blob();
        const file = new File([blob], `${selectedProduct.model_code}.jpg`, { type: blob.type || 'image/jpeg' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) shareData.files = [file];
      } catch (error) {}
    }
    try { await navigator.share(shareData); } catch (err) {} finally { setIsSharing(false); }
  };

  const handleBulkDownload = async () => {
    if (selectedItemIds.length === 0) return;
    setIsDownloading(true);
    setIsBulkActionsMenuOpen(false);

    try {
      const zip = new JSZip();
      const downloadedProductIds = [];
      const downloadedImageIds = [];

      for (const productId of selectedItemIds) {
        const product = products.find(p => p.id === productId);
        if (!product) continue;

        const isAccessory = isProductAccessory(product);
        const processedImages = sortProcessedImages(
          product.product_images?.filter(
            img => img.enabled !== false && img.type === 'processed'
          ) || [],
          isAccessory
        );
        
        if (processedImages.length === 0) continue;

        const seasonName = product.collections?.collection || 'SenzaStagione';
        const folder = zip.folder(seasonName);

        const safeModel = (product.model_code || 'MOD').replace(/[^a-zA-Z0-9_-]/g, '');
        const safeVariant = (product.variant_code || '').replace(/[^a-zA-Z0-9_-]/g, '');
        const baseFileName = `${safeModel}${safeVariant}`;

        for (let i = 0; i < processedImages.length; i++) {
          const img = processedImages[i];
          const fileName = i === 0 ? `${baseFileName}.jpg` : `${baseFileName}_${i}.jpg`;
          
          const response = await fetch(img.url);
          const blob = await response.blob();
          
          folder.file(fileName, blob);
          downloadedImageIds.push(img.id);
        }
        downloadedProductIds.push(product.id);
      }

      if (downloadedProductIds.length === 0) {
        showAlert("Attenzione", "Nessuna foto elaborata pronta da scaricare nei prodotti selezionati.", "error");
        setIsDownloading(false);
        return;
      }

      const content = await zip.generateAsync({ type: 'blob' });
      saveAs(content, `Export_Drestige_${new Date().toISOString().split('T')[0]}.zip`);

      await supabase.from('products').update({ status: 'downloaded' }).in('id', downloadedProductIds);
      await supabase.from('downloads').insert({ worker_id: workerId, product_images: downloadedImageIds });

      setProducts(prev => prev.map(p => downloadedProductIds.includes(p.id) ? { ...p, status: 'downloaded' } : p));
      setSelectedItemIds([]);
      setIsSelectionMode(false);
      setLastSelectedId(null);

    } catch (err) {
      console.error(err);
      showAlert("Errore", "Si è verificato un errore durante la creazione dello ZIP.", "error");
    } finally {
      setIsDownloading(false);
    }
  };

  const confirmDeleteAction = async () => {
    setIsDeleting(true);
    if (deleteModal.type === 'single') {
      const { product } = deleteModal;
      const pathsToDelete = product.product_images?.map(img => { try { const urlParts = img.url.split('/product-images/'); return urlParts.length > 1 ? urlParts[1] : null; } catch (e) { return null; } }).filter(Boolean) || [];
      if (pathsToDelete.length > 0) await supabase.storage.from('product-images').remove(pathsToDelete);
      const { error: dbError } = await supabase.from('products').delete().eq('id', product.id);
      if (!dbError) setProducts(prev => prev.filter(p => p.id !== product.id)); else alert("Errore");
    } else if (deleteModal.type === 'bulk') {
      const productsToDelete = products.filter(p => selectedItemIds.includes(p.id));
      let pathsToDelete = [];
      productsToDelete.forEach(product => { product.product_images?.forEach(img => { try { const urlParts = img.url.split('/product-images/'); if (urlParts.length > 1) pathsToDelete.push(urlParts[1]); } catch (e) {} }); });
      if (pathsToDelete.length > 0) await supabase.storage.from('product-images').remove(pathsToDelete);
      const { error: dbError } = await supabase.from('products').delete().in('id', selectedItemIds);
      if (!dbError) { setProducts(prev => prev.filter(p => !selectedItemIds.includes(p.id))); setIsSelectionMode(false); setSelectedItemIds([]); setLastSelectedId(null); } else alert("Errore");
    }
    setIsDeleting(false);
    closeDeleteModal();
  };

  const handleSaveEdit = async () => {
    setIsUpdating(true);
    const cleanComposition = normalizeComposition(editForm.composition) || null;
    const cleanMadeIn = normalizeMadeIn(editForm.made_in) || null;
    const cleanFit = normalizeFit(editForm.fit) || null;
    const cleanBrand = (editForm.brand || '').trim() || null;
    const cleanCommercialName = (editForm.commercial_name || '').trim() || null;
    const { error } = await supabase.from('products').update({
      model_code: editForm.model_code,
      variant_code: editForm.variant_code,
      ean: editForm.ean,
      collection_id: editForm.collection_id,
      title: editForm.title,
      description: editForm.description,
      composition: cleanComposition,
      made_in: cleanMadeIn,
      fit: cleanFit,
      brand: cleanBrand,
      commercial_name: cleanCommercialName,
    }).eq('id', editingProduct.id);
    setIsUpdating(false);
    if (!error) {
      const updatedFields = {
        ...editForm,
        composition: cleanComposition,
        made_in: cleanMadeIn,
        fit: cleanFit,
        brand: cleanBrand,
        commercial_name: cleanCommercialName,
      };
      setProducts(prev => prev.map(p => {
        if (p.id === editingProduct.id) {
          const updatedCollection = seasons.find(s => s.id === editForm.collection_id) || p.collections;
          return { ...p, ...updatedFields, collections: updatedCollection };
        }
        return p;
      }));
      if (selectedProduct && selectedProduct.id === editingProduct.id) {
        const updatedCollection = seasons.find(s => s.id === editForm.collection_id) || selectedProduct.collections;
        setSelectedProduct(prev => ({ ...prev, ...updatedFields, collections: updatedCollection }));
      }
      closeEditModal();
    } else alert("Errore");
  };

  const onModalTouchStart = (e) => {
    if (e.target.closest('.overflow-x-auto') || e.target.closest('button')) return;
    setModalTouchStartPos({ x: e.touches[0].clientX, y: e.touches[0].clientY });
    setIsDragging(true);
  };

  const onModalTouchMove = (e) => {
    if (!modalTouchStartPos || !isDragging) return;
    const currentX = e.touches[0].clientX;
    const currentY = e.touches[0].clientY;
    const diffX = currentX - modalTouchStartPos.x;
    const diffY = currentY - modalTouchStartPos.y;

    if (Math.abs(diffY) > Math.abs(diffX) && Math.abs(diffY) > 15) {
      setIsDragging(false);
      setSwipeOffset(0);
      return;
    }
    setSwipeOffset(diffX);
  };

  const onModalTouchEnd = (e) => {
    if (!modalTouchStartPos || !selectedProduct) {
      setIsDragging(false);
      setSwipeOffset(0);
      return;
    }
    
    setIsDragging(false);
    const currentX = e.changedTouches[0].clientX;
    const diffX = currentX - modalTouchStartPos.x;
    const threshold = 80;
    const currentIndex = displayedProducts.findIndex(p => p.id === selectedProduct.id);

    if (diffX < -threshold && currentIndex < displayedProducts.length - 1) {
      setSwipeOffset(-window.innerWidth);
      setTimeout(() => {
        setIsDragging(true); 
        setSwipeOffset(window.innerWidth); 
        setSelectedProduct(displayedProducts[currentIndex + 1]);
        setTimeout(() => { setIsDragging(false); setSwipeOffset(0); }, 50);
      }, 300);
    } else if (diffX > threshold && currentIndex > 0) {
      setSwipeOffset(window.innerWidth);
      setTimeout(() => {
        setIsDragging(true);
        setSwipeOffset(-window.innerWidth);
        setSelectedProduct(displayedProducts[currentIndex - 1]);
        setTimeout(() => { setIsDragging(false); setSwipeOffset(0); }, 50);
      }, 300);
    } else {
      setSwipeOffset(0);
    }
    setModalTouchStartPos(null);
  };

  const navigateImage = (direction, e) => {
    e.stopPropagation();
    if (!selectedProduct || !fullscreenImage) return;
    setIsFullscreenMenuOpen(false);
    
    const processedImages = sortProcessedImages(
      selectedProduct.product_images?.filter(img => img.type === 'processed') || [],
      isProductAccessory(selectedProduct)
    );
    const rawImages = selectedProduct.product_images?.filter(img => img.type !== 'processed') || [];
    const allImages = [...processedImages, ...rawImages];
    
    if (allImages.length <= 1) return;

    const currentIndex = allImages.findIndex(img => img.id === fullscreenImage.id);
    if (currentIndex === -1) return;
    
    if (direction === 'next') {
      const nextIndex = (currentIndex + 1) % allImages.length;
      setFullscreenImage(allImages[nextIndex]);
    } else {
      const prevIndex = (currentIndex - 1 + allImages.length) % allImages.length;
      setFullscreenImage(allImages[prevIndex]);
    }
  };

  const handleSubmitRedo = async () => {
    setIsSubmittingRedo(true);
    const { data, error } = await supabase.from('redo').insert({
      product_id: selectedProduct.id,
      reason: redoReason
    }).select().single();

    if (!error && data) {
      const updatedProduct = { ...selectedProduct, redo: [...(selectedProduct.redo || []), data] };
      setSelectedProduct(updatedProduct);
      setProducts(prev => prev.map(p => p.id === updatedProduct.id ? updatedProduct : p));
      setRedoPromptOpen(false);
      setRedoReason('');
    } else {
      alert("Errore nell'invio della richiesta.");
    }
    setIsSubmittingRedo(false);
  };

  const handleExecuteRedo = async (activeRedoRecord) => {
    setIsProcessingRedo(true);
    try {
      const allImages = selectedProduct.product_images || [];
      if (allImages.length > 0) {
        const paths = allImages.map(img => {
          try { return img.url.split('/product-images/')[1]; } catch(e) { return null; }
        }).filter(Boolean);
        
        if (paths.length > 0) {
          await supabase.storage.from('product-images').remove(paths);
        }
      }

      await supabase.from('products').delete().eq('id', selectedProduct.id);
      const productReference = selectedProduct.ean || selectedProduct.model_code;
      setProducts(prev => prev.filter(p => p.id !== selectedProduct.id));
      
      if (window.history.state?.modal === 'product') {
        window.history.back();
      } else {
        setSelectedProduct(null);
      }

      if (onRedoProduct) {
        setTimeout(() => {
          onRedoProduct(productReference);
        }, 300);
      }

    } catch (e) {
      console.error(e);
      alert("Errore durante l'eliminazione del prodotto.");
    } finally {
      setIsProcessingRedo(false);
    }
  };

  const totalPages = Math.ceil(totalItems / ITEMS_PER_PAGE);

  if (loading) return <SkeletonGrid />;

  return (
    <>
      {processQueue.active && (
        <div className="fixed top-[197px] md:top-[88px] left-4 right-4 md:left-1/2 md:-translate-x-1/2 md:w-96 bg-white text-zinc-900 rounded-xl px-4 py-3 shadow-md z-30 animate-in slide-in-from-top-2 border border-zinc-200">
           <div className="flex justify-between items-center mb-2">
              <h4 className="text-sm font-bold flex items-center gap-2">
                <Loader2 size={14} className="animate-spin text-emerald-500" />
                {isBulkReadingText ? 'Estrazione in corso...' : isBulkQaChecking ? 'Controllo Anti-Allucinazioni QA...' : 'Elaborazione in corso...'}
              </h4>
              <span className="text-xs font-medium text-zinc-500">
                {processQueue.current} / {processQueue.total}
              </span>
           </div>
           <div className="w-full bg-zinc-100 rounded-full h-1.5 overflow-hidden">
              <div 
                className="bg-emerald-500 h-full transition-all duration-500 ease-out" 
                style={{ width: `${(processQueue.current / processQueue.total) * 100}%` }}>
              </div>
           </div>
        </div>
      )}

      {isSelectionMode && (
        <div className="fixed bottom-0 left-0 right-0 z-50 h-[80px] bg-white border-t border-zinc-200 px-4 flex items-center justify-between shadow-[0_-10px_40px_rgba(0,0,0,0.05)] animate-in slide-in-from-bottom-8 duration-200 md:bottom-6 md:left-1/2 md:-translate-x-1/2 md:w-max md:rounded-full md:px-6 md:h-16 md:border md:shadow-xl">
          <div className="flex items-center gap-3">
            <button onClick={() => { setIsSelectionMode(false); setSelectedItemIds([]); setIsBulkActionsMenuOpen(false); setLastSelectedId(null); }} className="p-2 -ml-2 rounded-full hover:bg-zinc-100 active:scale-95 transition-all text-zinc-600"><X size={20} strokeWidth={2.5} /></button>
            <span className="font-bold text-[17px] tracking-tight text-zinc-900">{selectedItemIds.length} <span className="hidden md:inline">selezionati</span></span>
          </div>
          
          <div className="flex items-center gap-2 ml-4">
            <button onClick={handleSelectAll} className="p-2 rounded-full hover:bg-zinc-100 active:scale-95 transition-all text-zinc-700" title="Seleziona Tutti">
              <CheckCheck size={20} strokeWidth={2.5} />
            </button>
            
            <div className="h-6 w-px bg-zinc-200 mx-1"></div>

            <button onClick={handleBulkDownload} disabled={isDownloading || isBulkReparsing || isBulkSeoGenerating || isBulkReadingText || processQueue.active} className="p-2 rounded-full hover:bg-zinc-100 active:scale-95 transition-all text-zinc-700 disabled:opacity-50" title="Scarica foto">
              {isDownloading ? <Loader2 size={20} className="animate-spin" /> : <Download size={20} strokeWidth={2.5} />}
            </button>

            <button onClick={() => openDeleteModal('bulk')} disabled={isDownloading || isBulkReparsing || isBulkSeoGenerating || isBulkReadingText || processQueue.active} className="p-2 rounded-full hover:bg-red-50 text-red-600 active:scale-95 transition-all disabled:opacity-50" title="Elimina">
              <Trash2 size={20} strokeWidth={2.5} />
            </button>

            <div className="relative">
              <button 
                onClick={() => setIsBulkActionsMenuOpen(!isBulkActionsMenuOpen)}
                className={`p-2 rounded-full active:scale-95 transition-all ${isBulkActionsMenuOpen ? 'bg-indigo-50 text-indigo-600' : 'hover:bg-zinc-100 text-zinc-700'}`}
              >
                <MoreVertical size={20} strokeWidth={2.5} />
              </button>

              {isBulkActionsMenuOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setIsBulkActionsMenuOpen(false)}></div>
                  <div className="absolute bottom-full right-0 mb-4 w-56 bg-white rounded-2xl shadow-2xl border border-zinc-100 p-2 z-50 flex flex-col gap-1 animate-in zoom-in-95 origin-bottom-right">
                    <button onClick={handleBulkReparse} disabled={isBulkReparsing || processQueue.active} className="flex items-center gap-3 w-full p-3 rounded-xl hover:bg-zinc-50 text-sm font-semibold text-zinc-700 transition-colors disabled:opacity-50 text-left">
                      {isBulkReparsing ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />} Rielabora Etichette
                    </button>
                    <button onClick={handleBulkReadText} disabled={isBulkReadingText || processQueue.active} className="flex items-center gap-3 w-full p-3 rounded-xl hover:bg-zinc-50 text-sm font-semibold text-zinc-700 transition-colors disabled:opacity-50 text-left">
                      {isBulkReadingText ? <Loader2 size={16} className="animate-spin" /> : <TextSelect size={16} />} Estrai Testo Etichette
                    </button>
                    <button onClick={handleBulkSeoGenerate} disabled={isBulkSeoGenerating || processQueue.active} className="flex items-center gap-3 w-full p-3 rounded-xl hover:bg-zinc-50 text-sm font-semibold text-zinc-700 transition-colors disabled:opacity-50 text-left">
                      {isBulkSeoGenerating ? <Loader2 size={16} className="animate-spin" /> : <Wand2 size={16} />} Genera Testi SEO
                    </button>
                    <button onClick={handleBulkReprocessPhotos} disabled={processQueue.active} className="flex items-center gap-3 w-full p-3 rounded-xl hover:bg-zinc-50 text-sm font-semibold text-zinc-700 transition-colors disabled:opacity-50 text-left">
                      <Images size={16} /> Rielabora Foto AI
                    </button>
                    {isDev && (
                      <button onClick={handleBulkQaCheck} disabled={isBulkQaChecking || processQueue.active} className="flex items-center gap-3 w-full p-3 rounded-xl hover:bg-emerald-50 text-sm font-semibold text-emerald-700 transition-colors disabled:opacity-50 text-left">
                        {isBulkQaChecking ? <Loader2 size={16} className="animate-spin" /> : <ShieldCheck size={16} />} Controllo QA Anti-Allucinazioni
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>

          </div>
        </div>
      )}

      <PullToRefresh onRefresh={async () => await fetchData()} pullingContent={''} refreshingContent={<div className="flex justify-center p-4"><Loader2 className="animate-spin text-zinc-400" /></div>}>
        <div className="p-4 max-w-3xl mx-auto min-h-[70vh] relative">
          
          <div className="mb-4 px-1 flex items-center justify-between animate-in fade-in">
             <p className="text-sm font-semibold text-zinc-500">
               Visualizzati {sortedDisplayedProducts.length} su {totalItems} {totalItems === 1 ? 'prodotto totale' : 'prodotti totali'} {activeFilter === 'downloaded' ? 'in archivio' : 'trovati'}
               {totalPages > 1 && ` • Pagina ${currentPage}/${totalPages}`}
             </p>
             {globalBookmarkId && (
               <button 
                 onClick={handleGoToBookmark} 
                 className="flex items-center gap-2 px-3 py-1.5 bg-green-50 text-green-700 text-sm font-bold rounded-full hover:bg-green-100 transition-colors active:scale-95"
               >
                 <Bookmark size={16} fill="currentColor" />
                 <span className="hidden md:inline">Vai al segnalibro</span>
               </button>
             )}
          </div>

          {sortedDisplayedProducts.length === 0 ? (
            <div className="flex flex-col items-center justify-center text-center py-20 opacity-70">
              <div className="w-20 h-20 bg-zinc-100 rounded-full flex items-center justify-center mb-4"><PackageOpen size={36} className="text-zinc-400" strokeWidth={1.5} /></div>
              <p className="font-semibold text-zinc-900 text-lg">Nessun prodotto trovato</p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                {sortedDisplayedProducts.map((product) => {
                  const processedImages = sortProcessedImages(
                    product.product_images?.filter(img => img.type === 'processed') || [],
                    isProductAccessory(product)
                  );
                  const activeProcessed = processedImages.filter(img => img.enabled !== false);
                  const rawImages = product.product_images?.filter(img => img.type === 'raw_item') || [];
                  const coverImage = activeProcessed.length > 0
                    ? activeProcessed[0].url
                    : (processedImages.length > 0 ? processedImages[0].url : (rawImages.length > 0 ? rawImages[0].url : null));
                  const isSelected = selectedItemIds.includes(product.id);
                  const isBookmarked = product.is_bookmarked;
                  const hasActiveRedo = product.redo?.some(r => !r.done);
                  
                  return (
                    <div key={product.id} id={`product-${product.id}`} className={`bg-white rounded-[1.25rem] p-2 shadow-sm border cursor-pointer active:scale-[0.98] transition-all select-none relative 
                      ${isSelected ? 'border-indigo-500 ring-2 ring-indigo-500 ring-offset-2' : isBookmarked ? 'border-green-500 ring-2 ring-green-500/50' : hasActiveRedo ? 'border-orange-500 ring-2 ring-orange-500/50' : 'border-zinc-100 hover:border-zinc-200'}`}
                      onClick={(e) => handleProductClick(e, product)} onContextMenu={(e) => handleRightClick(e, product)} onTouchStart={(e) => handleTouchStart(e, product)} onTouchEnd={handleTouchEnd} onTouchMove={handleTouchMove} onTouchCancel={handleTouchEnd}>
                      
                      {isSelected && (<div className="absolute top-4 right-4 bg-indigo-600 text-white rounded-full p-1 z-1 shadow-md animate-in zoom-in-75"><Check size={16} strokeWidth={3} /></div>)}
                      
                      {isBookmarked && !isSelected && (
                        <div className="absolute top-3 right-3 bg-green-500 text-white p-1.5 rounded-full z-1 shadow-sm animate-in zoom-in">
                          <Bookmark size={14} strokeWidth={3} fill="currentColor" />
                        </div>
                      )}

                      {hasActiveRedo && !isSelected && (
                        <div className="absolute top-3 left-3 bg-orange-500 text-white text-[10px] tracking-wider font-black px-2 py-1 rounded-md z-1 shadow-sm flex items-center gap-1">
                          <RotateCcw size={10} strokeWidth={3} /> DA RIFARE
                        </div>
                      )}

                      {product.processing_error && !hasActiveRedo && !isSelected && (
                        <div className="absolute top-3 left-3 bg-red-600 text-white text-[10px] tracking-wider font-black px-2 py-1 rounded-md z-1 shadow-sm flex items-center gap-1">
                          <AlertTriangle size={10} strokeWidth={3} /> ERRORE AI
                        </div>
                      )}

                      {isDev && !product.processing_error && !hasActiveRedo && !isSelected && !product.qa_reviewed && product.qa_status === 'failed' && (
                        <div className="absolute top-3 left-3 bg-rose-600 text-white text-[10px] tracking-wider font-black px-2 py-1 rounded-md z-1 shadow-sm flex items-center gap-1">
                          <ShieldAlert size={10} strokeWidth={3} /> QA CRITICO
                        </div>
                      )}

                      {isDev && !product.processing_error && !hasActiveRedo && !isSelected && !product.qa_reviewed && product.qa_status === 'warning' && (
                        <div className="absolute top-3 left-3 bg-amber-500 text-white text-[10px] tracking-wider font-black px-2 py-1 rounded-md z-1 shadow-sm flex items-center gap-1">
                          <ShieldAlert size={10} strokeWidth={3} /> VERIFICA QA
                        </div>
                      )}

                      {isDev && !product.processing_error && !hasActiveRedo && !isSelected && (product.qa_reviewed || product.qa_status === 'passed' || product.qa_status === 'auto_fixed') && (
                        <div className="absolute bottom-[58px] right-3 bg-emerald-600/90 text-white p-1 rounded-full z-1 shadow-sm" title="Verificato dal Controllore QA">
                          <ShieldCheck size={12} strokeWidth={2.5} />
                        </div>
                      )}

                      <div className="aspect-[3/4] rounded-xl bg-zinc-100 mb-3 overflow-hidden relative border border-zinc-50">
                        {coverImage ? (<img src={coverImage} alt={product.model_code} className={`w-full h-full object-cover pointer-events-none transition-opacity ${isSelected ? 'opacity-80' : ''}`} />) : (<div className="w-full h-full flex flex-col items-center justify-center text-zinc-300"><PackageOpen size={24} /></div>)}
                        {product.status === 'processing' && processedImages.length === 0 && !hasActiveRedo && (
                            <div className="absolute inset-0 bg-zinc-900/20 backdrop-blur-[2px] flex items-center justify-center"><span className="flex items-center gap-1.5 text-indigo-50 text-xs font-bold px-3 py-1.5 bg-indigo-600/90 rounded-full shadow-lg shadow-indigo-900/20"><Sparkles size={12} className="animate-pulse" /> AI</span></div>
                        )}
                      </div>
                      <div className="px-2 pb-1">
                        <p className="text-sm font-bold text-zinc-900 leading-tight truncate">{product.model_code || 'Senza Codice'}</p>
                        <p className="text-xs text-zinc-500 mt-0.5 truncate">{product.variant_code}</p>
                      </div>
                    </div>
                  );
                })}
              </div>

              {totalPages > 1 && (
                <div className="flex justify-between items-center bg-white p-4 rounded-2xl shadow-sm border border-zinc-100 mt-6 mb-8">
                  <button 
                    onClick={() => setCurrentPage(p => Math.max(p - 1, 1))} 
                    disabled={currentPage === 1}
                    className="flex items-center gap-1 md:gap-2 px-3 md:px-4 py-2 bg-zinc-50 rounded-xl text-sm font-semibold text-zinc-700 hover:bg-zinc-100 active:scale-95 disabled:opacity-50 disabled:pointer-events-none transition-all"
                  >
                    <ChevronLeft size={18} /> Precedente
                  </button>
                  
                  <span className="text-sm font-bold text-zinc-500">
                    Pagina <span className="text-zinc-900 text-lg">{currentPage}</span> di {totalPages}
                  </span>
                  
                  <button 
                    onClick={() => setCurrentPage(p => Math.min(p + 1, totalPages))} 
                    disabled={currentPage === totalPages}
                    className="flex items-center gap-1 md:gap-2 px-3 md:px-4 py-2 bg-zinc-50 rounded-xl text-sm font-semibold text-zinc-700 hover:bg-zinc-100 active:scale-95 disabled:opacity-50 disabled:pointer-events-none transition-all"
                  >
                    Successiva <ChevronRight size={18} />
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </PullToRefresh>

      {/* MENU CONTESTUALE */}
      {contextMenu.visible && (
        <div className="fixed z-50 bg-white/90 backdrop-blur-md rounded-2xl shadow-2xl border border-zinc-100 p-1.5 flex flex-col min-w-[160px] animate-in fade-in zoom-in-95 duration-150" style={{ top: contextMenu.y, left: contextMenu.x }} onClick={(e) => e.stopPropagation()}>
          <button className="flex items-center gap-3 px-3 py-2.5 text-sm font-semibold text-indigo-600 hover:bg-indigo-50 rounded-xl transition-colors text-left" onClick={() => { setIsSelectionMode(true); setSelectedItemIds(prev => [...prev, contextMenu.product.id]); setLastSelectedId(contextMenu.product.id); setContextMenu({ visible: false, x: 0, y: 0, product: null }); }}><CheckSquare size={16} /> Seleziona</button>
          
          <div className="h-px bg-zinc-200/50 my-1 mx-2"></div>
          <button className="flex items-center gap-3 px-3 py-2.5 text-sm font-semibold text-green-600 hover:bg-green-50 rounded-xl transition-colors text-left" onClick={() => { handleToggleBookmark(contextMenu.product); setContextMenu({ visible: false, x: 0, y: 0, product: null }); }}>
            <Bookmark size={16} fill={contextMenu.product.is_bookmarked ? "currentColor" : "none"} /> 
            {contextMenu.product.is_bookmarked ? 'Rimuovi Segnalibro' : 'Aggiungi Segnalibro'}
          </button>

          <div className="h-px bg-zinc-200/50 my-1 mx-2"></div>
          <button className="flex items-center gap-3 px-3 py-2.5 text-sm font-semibold text-zinc-800 hover:bg-zinc-100 rounded-xl transition-colors text-left" onClick={() => { openEditModal(contextMenu.product); setContextMenu({ visible: false, x: 0, y: 0, product: null }); }}><Edit size={16} /> Modifica</button>
          
          <div className="h-px bg-zinc-200/50 my-1 mx-2"></div>
          <button className="flex items-center gap-3 px-3 py-2.5 text-sm font-semibold text-red-600 hover:bg-red-50 rounded-xl transition-colors text-left" onClick={() => { openDeleteModal('single', contextMenu.product); setContextMenu({ visible: false, x: 0, y: 0, product: null }); }}><Trash2 size={16} /> Elimina</button>
        </div>
      )}

      {/* MODALE DI CONFERMA ELIMINAZIONE */}
      {deleteModal && (
        <div className="fixed inset-0 z-[120] bg-zinc-950/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-sm rounded-3xl p-6 shadow-2xl relative animate-in zoom-in-95 duration-200 text-center">
            <div className="w-16 h-16 bg-red-50 text-red-600 rounded-full flex items-center justify-center mx-auto mb-5 border-4 border-red-100"><AlertTriangle size={32} strokeWidth={2.5} /></div>
            <h3 className="text-xl font-black text-zinc-900 mb-2">Sei sicuro?</h3>
            <p className="text-sm text-zinc-600 font-medium mb-8 leading-relaxed">
              {deleteModal.type === 'single' ? `Stai per eliminare DEFINITIVAMENTE il prodotto "${deleteModal.product.model_code}". Verranno cancellate per sempre anche tutte le foto collegate.` : `Stai per eliminare DEFINITIVAMENTE i ${selectedItemIds.length} prodotti selezionati. Verranno rimosse anche tutte le foto. L'azione è irreversibile.`}
            </p>
            <div className="flex gap-3">
              <button onClick={closeDeleteModal} disabled={isDeleting} className="flex-1 bg-zinc-100 text-zinc-800 font-bold py-3.5 rounded-xl hover:bg-zinc-200 active:scale-95 transition-all disabled:opacity-50">Annulla</button>
              <button onClick={confirmDeleteAction} disabled={isDeleting} className="flex-1 bg-red-600 text-white font-bold py-3.5 rounded-xl flex items-center justify-center gap-2 hover:bg-red-700 active:scale-95 transition-all shadow-lg shadow-red-600/30 disabled:opacity-50">
                {isDeleting ? <Loader2 size={18} className="animate-spin" /> : <Trash2 size={18} />} {isDeleting ? 'Eliminazione...' : 'Elimina'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODALE MODIFICA PRODOTTO (DRAGGABLE & NON-BLOCKING SE FOTO E' APERTA) */}
      {editingProduct && (
        <div className={`fixed inset-0 z-[110] flex items-center justify-center p-4 ${fullscreenImage ? 'pointer-events-none bg-transparent' : 'bg-zinc-950/60 backdrop-blur-sm'} animate-in fade-in duration-200`}>
          <div 
            className="bg-white w-full max-w-sm rounded-3xl shadow-2xl relative pointer-events-auto flex flex-col border border-zinc-100"
            style={{ transform: `translate(${editModalPos.x}px, ${editModalPos.y}px)`, transition: isDraggingEdit ? 'none' : 'transform 0.1s ease-out' }}
            onPointerDown={(e) => {
              if (e.target.closest('.drag-handle')) {
                setIsDraggingEdit(true);
                dragStartRef.current = { x: e.clientX - editModalPos.x, y: e.clientY - editModalPos.y };
                e.target.setPointerCapture(e.pointerId);
              }
            }}
            onPointerMove={(e) => {
              if (!isDraggingEdit) return;
              setEditModalPos({ x: e.clientX - dragStartRef.current.x, y: e.clientY - dragStartRef.current.y });
            }}
            onPointerUp={(e) => {
              if (isDraggingEdit) {
                setIsDraggingEdit(false);
                e.target.releasePointerCapture(e.pointerId);
              }
            }}
          >
            {/* MANIGLIA PER IL DRAG & DROP (DESKTOP) */}
            <div className="drag-handle w-full h-8 flex items-center justify-center cursor-grab active:cursor-grabbing rounded-t-3xl pt-3 pb-2 touch-none">
               <div className="w-12 h-1.5 bg-zinc-200 rounded-full"></div>
            </div>

            <div className="px-6 pb-6 pt-2 h-full max-h-[85vh] overflow-y-auto hide-scrollbar">
              <button onClick={closeEditModal} className="absolute top-5 right-5 p-2 bg-zinc-100 text-zinc-500 rounded-full hover:bg-zinc-200 transition-colors"><X size={18} strokeWidth={2.5} /></button>
              <h3 className="text-xl font-black text-zinc-900 mb-6">Modifica Prodotto</h3>
              <div className="space-y-4">
                <div><label className="text-xs font-bold text-zinc-500 uppercase ml-1 mb-1 block">Modello</label><input type="text" value={editForm.model_code} onChange={e => setEditForm({...editForm, model_code: e.target.value})} className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-zinc-900 font-medium focus:ring-2 focus:ring-zinc-900 outline-none" /></div>
                <div><label className="text-xs font-bold text-zinc-500 uppercase ml-1 mb-1 block">Variante</label><input type="text" value={editForm.variant_code} onChange={e => setEditForm({...editForm, variant_code: e.target.value})} className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-zinc-900 font-medium focus:ring-2 focus:ring-zinc-900 outline-none" /></div>
                <div><label className="text-xs font-bold text-zinc-500 uppercase ml-1 mb-1 block">Codice a Barre (EAN)</label><input type="text" value={editForm.ean} onChange={e => setEditForm({...editForm, ean: e.target.value})} className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-zinc-900 font-medium focus:ring-2 focus:ring-zinc-900 outline-none" /></div>
                <div><label className="text-xs font-bold text-zinc-500 uppercase ml-1 mb-1 block">Stagione</label>
                  <select value={editForm.collection_id} onChange={e => setEditForm({...editForm, collection_id: e.target.value})} className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-zinc-900 font-medium focus:ring-2 focus:ring-zinc-900 outline-none appearance-none"><option value="" disabled>Nessuna stagione</option>{seasons.map(s => <option key={s.id} value={s.id}>{s.collection}</option>)}</select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-zinc-500 uppercase ml-1 mb-1 block">Brand</label>
                    <input type="text" placeholder="Es. Nike" value={editForm.brand} onChange={e => setEditForm({...editForm, brand: e.target.value})} className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-zinc-900 font-medium focus:ring-2 focus:ring-zinc-900 outline-none" />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-zinc-500 uppercase ml-1 mb-1 block">Nome Modello</label>
                    <input type="text" placeholder="Es. Air Force 1" value={editForm.commercial_name} onChange={e => setEditForm({...editForm, commercial_name: e.target.value})} className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-zinc-900 font-medium focus:ring-2 focus:ring-zinc-900 outline-none" />
                  </div>
                </div>
                <div><label className="text-xs font-bold text-zinc-500 uppercase ml-1 mb-1 block">Titolo SEO</label><input type="text" value={editForm.title} onChange={e => setEditForm({...editForm, title: e.target.value})} className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-zinc-900 font-medium focus:ring-2 focus:ring-zinc-900 outline-none" /></div>
                <div>
                  <label className="text-xs font-bold text-zinc-500 uppercase ml-1 mb-1 block">Vestibilità</label>
                  <input
                    type="text"
                    placeholder="Es. Regular fit / Slim fit / Oversize"
                    value={editForm.fit}
                    onChange={e => {
                      const nextFit = e.target.value;
                      setEditForm(prev => ({
                        ...prev,
                        fit: nextFit,
                        description: appendCompositionToDescription(prev.description, prev.composition, prev.made_in, nextFit),
                      }));
                    }}
                    className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-zinc-900 font-medium focus:ring-2 focus:ring-zinc-900 outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-zinc-500 uppercase ml-1 mb-1 block">Composizione</label>
                  <input
                    type="text"
                    placeholder="Es. 100% lana"
                    value={editForm.composition}
                    onChange={e => {
                      const nextComp = e.target.value;
                      setEditForm(prev => ({
                        ...prev,
                        composition: nextComp,
                        description: appendCompositionToDescription(prev.description, nextComp, prev.made_in, prev.fit),
                      }));
                    }}
                    className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-zinc-900 font-medium focus:ring-2 focus:ring-zinc-900 outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-zinc-500 uppercase ml-1 mb-1 block">Made in</label>
                  <input
                    type="text"
                    placeholder="Es. Made in Bangladesh"
                    value={editForm.made_in}
                    onChange={e => {
                      const nextMadeIn = e.target.value;
                      setEditForm(prev => ({
                        ...prev,
                        made_in: nextMadeIn,
                        description: appendCompositionToDescription(prev.description, prev.composition, nextMadeIn, prev.fit),
                      }));
                    }}
                    className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-zinc-900 font-medium focus:ring-2 focus:ring-zinc-900 outline-none"
                  />
                </div>
                <div><label className="text-xs font-bold text-zinc-500 uppercase ml-1 mb-1 block">Descrizione Prodotto</label><textarea rows={5} value={editForm.description} onChange={e => setEditForm({...editForm, description: e.target.value})} className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-zinc-900 font-medium focus:ring-2 focus:ring-zinc-900 outline-none resize-none" /></div>
                
                {/* --- SEZIONE RAW TEXT (RETE DI SALVATAGGIO OCR) --- */}
                {editForm.raw_text && (
                  <div className="pt-2">
                    <label className="text-xs font-bold text-indigo-500 uppercase ml-1 mb-1 flex items-center gap-1">
                      <ScanText size={12} /> Testo originale etichetta (Copia & Incolla)
                    </label>
                    <textarea 
                      readOnly 
                      value={editForm.raw_text} 
                      className="w-full bg-indigo-50/50 border border-indigo-100 rounded-xl px-4 py-3 text-indigo-900 text-xs font-mono focus:outline-none resize-none selection:bg-indigo-200" 
                      rows={4} 
                    />
                  </div>
                )}
              </div>
              <button onClick={handleSaveEdit} disabled={isUpdating} className="w-full mt-6 bg-zinc-900 text-white font-bold py-3.5 rounded-xl flex items-center justify-center gap-2 hover:bg-zinc-800 active:scale-95 transition-all disabled:opacity-50 shadow-lg shadow-zinc-900/20">{isUpdating ? <Loader2 size={18} className="animate-spin" /> : <Save size={18} />}{isUpdating ? 'Salvataggio...' : 'Salva Modifiche'}</button>
            </div>
          </div>
        </div>
      )}

      {/* VISTA PRODOTTO */}
      {selectedProduct && !editingProduct && (() => {
        const activeRedoRecord = selectedProduct.redo?.find(r => !r.done);
        
        const currentIndex = sortedDisplayedProducts.findIndex(p => p.id === selectedProduct.id);
        const hasPrev = currentIndex > 0;
        const hasNext = currentIndex < sortedDisplayedProducts.length - 1;

        return (
          <div className="fixed inset-0 z-40 bg-zinc-900/30 backdrop-blur-sm animate-in fade-in duration-200 overflow-hidden">
            
            {hasPrev && (
              <button 
                onClick={(e) => handleNavigateProduct('prev', e)}
                className="hidden md:flex absolute left-4 lg:left-8 top-1/2 -translate-y-1/2 w-14 h-14 bg-white/90 hover:bg-white backdrop-blur-md rounded-full items-center justify-center shadow-2xl text-zinc-800 z-50 transition-all active:scale-95 border border-zinc-200"
              >
                <ChevronLeft size={32} strokeWidth={2.5} />
              </button>
            )}
            {hasNext && (
              <button 
                onClick={(e) => handleNavigateProduct('next', e)}
                className="hidden md:flex absolute right-4 lg:right-8 top-1/2 -translate-y-1/2 w-14 h-14 bg-white/90 hover:bg-white backdrop-blur-md rounded-full items-center justify-center shadow-2xl text-zinc-800 z-50 transition-all active:scale-95 border border-zinc-200"
              >
                <ChevronRight size={32} strokeWidth={2.5} />
              </button>
            )}

            <div 
              className={`w-full h-full bg-zinc-50 flex flex-col shadow-2xl ${isDragging ? '' : 'transition-transform duration-300 ease-out'}`}
              style={{ transform: `translateX(${swipeOffset}px)` }}
              onTouchStart={onModalTouchStart}
              onTouchMove={onModalTouchMove}
              onTouchEnd={onModalTouchEnd}
            >
                <header className="px-6 py-4 border-b border-zinc-200/50 flex justify-between items-start bg-white/80 backdrop-blur-md sticky top-0 z-10 shadow-sm">
                    <div className="pr-2">
                        <h2 className="text-2xl font-black text-zinc-900 leading-tight">{selectedProduct.model_code}</h2>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mt-2">
                          <p className="text-sm text-zinc-600 font-semibold bg-zinc-100 px-2 py-0.5 rounded-md border border-zinc-200">Var: {selectedProduct.variant_code}</p>
                          {selectedProduct.collections && (
                            <span className="flex items-center gap-1 text-xs font-bold px-2 py-0.5 bg-indigo-50 text-indigo-700 rounded-md border border-indigo-100"><CalendarDays size={12} /> {selectedProduct.collections.collection}</span>
                          )}
                        </div>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <button 
                        onClick={() => handleToggleBookmark(selectedProduct)}
                        className={`w-10 h-10 rounded-full flex items-center justify-center transition-transform mt-1 ${selectedProduct.is_bookmarked ? 'bg-green-500 text-white hover:bg-green-600' : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'} active:scale-90`}
                        title="Segnalibro"
                      >
                        <Bookmark size={18} strokeWidth={2.5} fill={selectedProduct.is_bookmarked ? "currentColor" : "none"} />
                      </button>

                      <button 
                        onClick={() => openEditModal(selectedProduct)}
                        className="w-10 h-10 bg-zinc-100 rounded-full flex items-center justify-center text-zinc-700 hover:bg-zinc-200 active:scale-90 transition-transform mt-1"
                        title="Modifica prodotto"
                      >
                        <Edit size={18} strokeWidth={2.5} />
                      </button>

                      <button onClick={handleShareProduct} disabled={isSharing} className="w-10 h-10 bg-indigo-50 rounded-full flex items-center justify-center text-indigo-600 active:scale-90 transition-transform mt-1 disabled:opacity-50">
                        {isSharing ? <Loader2 size={18} className="animate-spin" /> : <Share2 size={18} strokeWidth={2.5} />}
                      </button>
                      
                      <button onClick={closeProductModal} className="w-10 h-10 bg-zinc-200/70 rounded-full flex items-center justify-center text-zinc-700 hover:bg-zinc-200 active:scale-90 transition-transform mt-1"><X size={20} strokeWidth={2.5} /></button>
                    </div>
                </header>
                
                <div id="product-scroll-container" className="flex-1 overflow-y-auto p-4 md:p-6 w-full pb-32 max-w-6xl mx-auto">
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-8 md:gap-10">
                        
                        {/* SINISTRA: FOTO ORIGINALI (SOLO DESKTOP) */}
                        <div className="hidden md:flex md:col-span-4 lg:col-span-3 flex-col gap-4">
                            <h3 className="font-bold text-lg text-zinc-900">Scatti Originali</h3>
                            {selectedProduct.product_images?.filter(img => img.type !== 'processed').map((img, i) => (
                                <div 
                                    key={`desktop-raw-${i}`} 
                                    className={`w-full aspect-[3/4] bg-white rounded-2xl overflow-hidden relative cursor-zoom-in border border-zinc-200 active:opacity-75 transition-all select-none ${img.enabled === false ? 'grayscale opacity-50' : ''}`}
                                    onClick={() => handleImgClick(img)}
                                    onTouchStart={(e) => handleImgTouchStart(e, img)}
                                    onTouchEnd={handleImgTouchEnd}
                                    onTouchMove={handleImgTouchEnd}
                                    onContextMenu={(e) => { e.preventDefault(); toggleImageEnabled(img); }}
                                >
                                    <img src={img.url} className="w-full h-full object-cover pointer-events-none" />
                                    <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-zinc-900/80 via-zinc-900/30 to-transparent p-4 pt-12 pointer-events-none">
                                        <p className="text-white text-xs tracking-wider font-bold uppercase">{img.type === 'composition_tag' ? 'COMPOSIZIONE' : img.type.replace('_', ' ')}</p>
                                    </div>
                                </div>
                            ))}
                        </div>

                        {/* DESTRA (SU DESKTOP) / MAIN (SU MOBILE) */}
                        <div className="md:col-span-8 lg:col-span-9 flex flex-col space-y-8">
                            
                            {activeRedoRecord && (
                              <div className="bg-orange-50 border border-orange-200 rounded-2xl p-5 shadow-sm">
                                <div className="flex items-start gap-3 mb-4">
                                  <AlertCircle className="text-orange-500 mt-0.5 flex-shrink-0" />
                                  <div>
                                    <h4 className="text-orange-900 font-bold text-lg leading-tight">Prodotto da rifare</h4>
                                    <p className="text-orange-700 text-sm mt-1">{activeRedoRecord.reason || "Nessuna motivazione specificata."}</p>
                                  </div>
                                </div>
                                <button 
                                  onClick={() => handleExecuteRedo(activeRedoRecord)} 
                                  disabled={isProcessingRedo} 
                                  className="w-full bg-orange-600 text-white font-bold py-3.5 rounded-xl flex items-center justify-center gap-2 hover:bg-orange-700 active:scale-95 transition-all shadow-lg shadow-orange-600/20 disabled:opacity-50"
                                >
                                  {isProcessingRedo ? <Loader2 size={18} className="animate-spin" /> : <RotateCcw size={18} />}
                                  {isProcessingRedo ? 'Reset in corso...' : 'Elimina tutte le foto e Rifai'}
                                </button>
                              </div>
                            )}

                            {(selectedProduct.processing_error || selectedProduct.processing_jobs?.some(j => j.status === 'failed')) && (
                              <div className="bg-red-50 border border-red-200 rounded-2xl p-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                <div className="flex items-start gap-2.5">
                                  <AlertTriangle className="text-red-500 mt-0.5 flex-shrink-0" size={18} />
                                  <div>
                                    <h4 className="text-red-900 font-bold text-sm">Errore elaborazione in coda</h4>
                                    <p className="text-red-700 text-xs mt-0.5 break-words">
                                      {selectedProduct.processing_error || selectedProduct.processing_jobs?.find(j => j.status === 'failed')?.last_error || "Alcuni step AI non sono andati a buon fine."}
                                    </p>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={handleRetryProductPipeline}
                                  disabled={isRetryingJob}
                                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700 active:scale-95 transition-all disabled:opacity-50 shrink-0"
                                >
                                  {isRetryingJob ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                                  {isRetryingJob ? 'Elaborazione...' : 'Riprova Elaborazione'}
                                </button>
                              </div>
                            )}

                            <section className="bg-white p-5 rounded-2xl border border-zinc-100 shadow-sm space-y-3">
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <h3 className="font-black text-lg text-zinc-900 leading-tight">{selectedProduct.title || "Generazione titolo in corso..."}</h3>
                                {(selectedProduct.brand || selectedProduct.commercial_name) && (
                                  <div className="inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                                    <Globe size={12} className="text-emerald-600" />
                                    <span>{[selectedProduct.brand, selectedProduct.commercial_name].filter(Boolean).join(' ')}</span>
                                    {selectedProduct.match_source_url && (
                                      <a
                                        href={selectedProduct.match_source_url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        onClick={e => e.stopPropagation()}
                                        className="text-emerald-700 hover:text-emerald-950 ml-0.5"
                                        title="Apri fonte match online"
                                      >
                                        <ExternalLink size={12} />
                                      </a>
                                    )}
                                  </div>
                                )}
                              </div>
                              <p className="text-sm text-zinc-600 leading-relaxed whitespace-pre-line">{selectedProduct.description || "L'Intelligenza Artificiale sta scrivendo la descrizione di questo prodotto. Potrebbe volerci qualche istante."}</p>

                              {(selectedProduct.fit || selectedProduct.composition || selectedProduct.made_in) && (
                                <div className="flex flex-wrap gap-2 pt-1">
                                  {selectedProduct.fit && (
                                    <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-800 border border-indigo-200">
                                      <Ruler size={12} /> Vestibilità: {selectedProduct.fit}
                                    </span>
                                  )}
                                  {selectedProduct.composition && (
                                    <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-700 border border-zinc-200">
                                      <Tag size={12} /> Composizione: {selectedProduct.composition}
                                    </span>
                                  )}
                                  {selectedProduct.made_in && (
                                    <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-700 border border-zinc-200">
                                      {selectedProduct.made_in}
                                    </span>
                                  )}
                                </div>
                              )}

                              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-100">
                                <input
                                  ref={compositionInputRef}
                                  type="file"
                                  accept="image/*"
                                  capture="environment"
                                  multiple
                                  className="hidden"
                                  onChange={handleAddCompositionPhotos}
                                />
                                <button
                                  type="button"
                                  onClick={() => compositionInputRef.current?.click()}
                                  disabled={isUploadingComposition || isParsingComposition}
                                  className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 active:scale-95 transition-all disabled:opacity-50"
                                >
                                  {isUploadingComposition ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />}
                                  {isUploadingComposition ? 'Analisi DeepSeek...' : '+ Cartellino Composizione'}
                                </button>

                                {selectedProduct.product_images?.some(img => img.type === 'composition_tag') && (
                                  <button
                                    type="button"
                                    onClick={() => handleParseComposition()}
                                    disabled={isParsingComposition || isUploadingComposition}
                                    className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl bg-indigo-50 text-indigo-700 hover:bg-indigo-100 active:scale-95 transition-all disabled:opacity-50"
                                  >
                                    {isParsingComposition ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                                    Rileggi Composizione (AI)
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={handleIdentifyAndRefreshSeo}
                                  disabled={isIdentifyingOnline}
                                  className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl bg-emerald-50 text-emerald-700 hover:bg-emerald-100 active:scale-95 transition-all disabled:opacity-50"
                                >
                                  {isIdentifyingOnline ? <Loader2 size={14} className="animate-spin" /> : <Globe size={14} />}
                                  {isIdentifyingOnline ? 'Ricerca online...' : 'Identifica Online + SEO'}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => {
                                    const defaultAngle = isProductAccessory(selectedProduct) ? 'front' : 'back';
                                    setSinglePhotoAngle(defaultAngle);
                                    setSinglePhotoModalOpen(!singlePhotoModalOpen);
                                  }}
                                  disabled={isReplacingSinglePhoto}
                                  className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl bg-zinc-100 text-zinc-800 hover:bg-zinc-200 active:scale-95 transition-all disabled:opacity-50"
                                >
                                  {isReplacingSinglePhoto ? <Loader2 size={14} className="animate-spin" /> : <ImagePlus size={14} />}
                                  {isReplacingSinglePhoto ? 'Elaborazione foto...' : '+ Aggiungi / Sostituisci Foto'}
                                </button>
                              </div>

                              {singlePhotoModalOpen && (
                                <div className="mt-2 p-3.5 rounded-2xl bg-zinc-50 border border-zinc-200 flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5 animate-in fade-in">
                                  <select
                                    value={singlePhotoAngle}
                                    onChange={e => setSinglePhotoAngle(e.target.value)}
                                    className="flex-1 min-w-[160px] bg-white border border-zinc-200 rounded-xl px-3 py-2 text-xs font-bold text-zinc-800 outline-none focus:ring-2 focus:ring-zinc-900"
                                  >
                                    {(isProductAccessory(selectedProduct) ? ACCESSORY_ANGLES : CLOTHING_ANGLES).map(a => (
                                      <option key={a.angle} value={a.angle}>{a.label}</option>
                                    ))}
                                  </select>
                                  <input
                                    ref={singlePhotoInputRef}
                                    type="file"
                                    accept="image/*"
                                    capture="environment"
                                    className="hidden"
                                    onChange={(e) => {
                                      const f = e.target.files?.[0];
                                      e.target.value = null;
                                      if (f) handleAddOrReplaceSinglePhoto(f, singlePhotoAngle, false);
                                    }}
                                  />
                                  {selectedProduct.product_images?.some(img => img.angle === singlePhotoAngle) && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleRegenerateSinglePhotoAi(
                                          singlePhotoAngle,
                                          false,
                                          !isProductAccessory(selectedProduct) && singlePhotoAngle === 'front'
                                        )
                                      }
                                      disabled={isRegeneratingFlatlay || isReplacingSinglePhoto}
                                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 active:scale-95 transition-all disabled:opacity-50"
                                    >
                                      {isRegeneratingFlatlay ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                                      {!isProductAccessory(selectedProduct) && (singlePhotoAngle === 'front' || singlePhotoAngle === 'back')
                                        ? 'Rigenera Flat-Lay'
                                        : 'Rigenera Scontorno'}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => singlePhotoInputRef.current?.click()}
                                    disabled={isReplacingSinglePhoto || isRegeneratingFlatlay}
                                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-900 text-white text-xs font-bold hover:bg-zinc-800 active:scale-95 transition-all disabled:opacity-50"
                                  >
                                    {isReplacingSinglePhoto ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />}
                                    Scatta / Sostituisci
                                  </button>
                                </div>
                              )}
                            </section>

                            {/* PANNELLO MEGA CONTROLLORE ANTI-ALLUCINAZIONI (QA) — VISIBILE SOLO A DEV-* */}
                            {isDev && (
                            <section className={`p-5 rounded-2xl border shadow-sm space-y-3 ${
                              !selectedProduct.qa_reviewed && selectedProduct.qa_status === 'failed'
                                ? 'bg-rose-50/70 border-rose-200'
                                : !selectedProduct.qa_reviewed && selectedProduct.qa_status === 'warning'
                                  ? 'bg-amber-50/70 border-amber-200'
                                  : selectedProduct.qa_status === 'passed' || selectedProduct.qa_status === 'auto_fixed' || selectedProduct.qa_reviewed
                                    ? 'bg-emerald-50/40 border-emerald-200'
                                    : 'bg-white border-zinc-100'
                            }`}>
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  {(!selectedProduct.qa_reviewed && (selectedProduct.qa_status === 'failed' || selectedProduct.qa_status === 'warning')) ? (
                                    <ShieldAlert size={18} className={selectedProduct.qa_status === 'failed' ? 'text-rose-600' : 'text-amber-600'} />
                                  ) : (
                                    <ShieldCheck size={18} className={selectedProduct.qa_status ? 'text-emerald-600' : 'text-zinc-400'} />
                                  )}
                                  <h4 className="font-bold text-sm text-zinc-900">
                                    Controllo Anti-Allucinazioni (QA)
                                  </h4>
                                  {typeof selectedProduct.qa_score === 'number' && (
                                    <span className={`text-[11px] font-black px-2 py-0.5 rounded-full ${
                                      selectedProduct.qa_score >= 85
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : selectedProduct.qa_score >= 70
                                          ? 'bg-amber-100 text-amber-800'
                                          : 'bg-rose-100 text-rose-800'
                                    }`}>
                                      {selectedProduct.qa_score}/100
                                    </span>
                                  )}
                                  {selectedProduct.qa_reviewed && (
                                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-600 text-white">
                                      Approvato da operatore
                                    </span>
                                  )}
                                  {!selectedProduct.qa_reviewed && selectedProduct.qa_status === 'auto_fixed' && (
                                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800">
                                      Auto-Corretto
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-2">
                                  {!selectedProduct.qa_reviewed && (selectedProduct.qa_status === 'warning' || selectedProduct.qa_status === 'failed') && (
                                    <button
                                      type="button"
                                      onClick={handleApproveQa}
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 active:scale-95 transition-all"
                                    >
                                      <Check size={14} strokeWidth={2.5} /> Approva QA
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={handleRunSingleQaCheck}
                                    disabled={isRunningQa}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-900 text-white text-xs font-bold hover:bg-zinc-800 active:scale-95 transition-all disabled:opacity-50"
                                  >
                                    {isRunningQa ? <Loader2 size={13} className="animate-spin" /> : <ShieldCheck size={13} />}
                                    {isRunningQa ? 'Analisi QA...' : selectedProduct.qa_report ? 'Riesegui QA' : 'Esegui Controllo QA'}
                                  </button>
                                </div>
                              </div>

                              <p className="text-xs text-zinc-700 leading-relaxed">
                                {selectedProduct.qa_report?.summary || "Verifica forense automatica di coerenza tra scatti reali, foto AI, composizione, Made in, vestibilità e testi SEO."}
                              </p>

                              {selectedProduct.qa_report?.auto_fixes?.length > 0 && (
                                <div className="space-y-1 pt-1">
                                  {selectedProduct.qa_report.auto_fixes.map((fix, idx) => (
                                    <p key={idx} className="text-xs font-medium text-emerald-800 flex items-start gap-1.5">
                                      <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-emerald-600" />
                                      <span>{fix}</span>
                                    </p>
                                  ))}
                                </div>
                              )}

                              {!selectedProduct.qa_reviewed && (
                                <>
                                  {selectedProduct.qa_report?.text_issues?.length > 0 && (
                                    <div className="space-y-1 pt-1">
                                      {selectedProduct.qa_report.text_issues.map((iss, idx) => (
                                        <p key={idx} className="text-xs font-medium text-amber-900 flex items-start gap-1.5">
                                          <AlertTriangle size={13} className="mt-0.5 shrink-0 text-amber-600" />
                                          <span>{iss}</span>
                                        </p>
                                      ))}
                                    </div>
                                  )}
                                  {selectedProduct.qa_report?.image_checks?.filter(c => c.status !== 'passed' && c.issues?.length > 0).map((chk, idx) => (
                                    <p key={idx} className="text-xs font-medium text-rose-900 flex items-start gap-1.5">
                                      <AlertTriangle size={13} className="mt-0.5 shrink-0 text-rose-600" />
                                      <span><strong>Foto {chk.angle}:</strong> {chk.issues.join(' • ')}</span>
                                    </p>
                                  ))}
                                </>
                              )}
                            </section>
                            )}

                            <section>
                                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                                  <div className="flex items-center gap-2">
                                    <Sparkles size={18} className="text-indigo-500" />
                                    <h3 className="font-bold text-lg text-zinc-900">Virtual Try-On (AI)</h3>
                                  </div>
                                  {!isProductAccessory(selectedProduct) &&
                                    selectedProduct.product_images?.some(img => img.type === 'processed' && img.angle === 'front') && (
                                      <button
                                        type="button"
                                        onClick={() => openVtonModelPicker(false)}
                                        disabled={isRegeneratingVton}
                                        className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 active:scale-95 transition-all disabled:opacity-50"
                                      >
                                        {isRegeneratingVton ? <Loader2 size={13} className="animate-spin" /> : <Users size={13} />}
                                        {isRegeneratingVton
                                          ? 'Generazione V-TON...'
                                          : selectedProduct.product_images?.some(img => img.type === 'processed' && img.angle === 'vton_front')
                                            ? 'Scegli / Cambia Modello V-TON'
                                            : 'Scegli Modello & Genera V-TON'}
                                      </button>
                                    )}
                                </div>
                                {selectedProduct.product_images?.filter(img => img.type === 'processed').length > 0 ? (
                                    <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                                        {sortProcessedImages(
                                          selectedProduct.product_images.filter(img => img.type === 'processed'),
                                          isProductAccessory(selectedProduct)
                                        ).map((img, i) => {
                                          const angleQa = isDev && !selectedProduct.qa_reviewed
                                            ? selectedProduct.qa_report?.image_checks?.find(c => c.angle === img.angle && c.status !== 'passed')
                                            : null;

                                          return (
                                            <div 
                                              key={img.id || i} 
                                              className={`relative aspect-[3/4] bg-white rounded-2xl overflow-hidden shadow-sm border cursor-zoom-in active:opacity-75 transition-all select-none ${
                                                angleQa
                                                  ? angleQa.status === 'failed'
                                                    ? 'border-rose-500 ring-2 ring-rose-500/40'
                                                    : 'border-amber-400 ring-2 ring-amber-400/40'
                                                  : 'border-zinc-100'
                                              } ${img.enabled === false ? 'grayscale opacity-50' : ''}`}
                                              onClick={() => handleImgClick(img)}
                                              onTouchStart={(e) => handleImgTouchStart(e, img)}
                                              onTouchEnd={handleImgTouchEnd}
                                              onTouchMove={handleImgTouchEnd}
                                              onContextMenu={(e) => { e.preventDefault(); toggleImageEnabled(img); }}
                                            >
                                                <img src={img.url} className="w-full h-full object-cover pointer-events-none" />
                                                {img.angle === 'vton_front' && (
                                                  <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-zinc-900/80 backdrop-blur-sm text-white text-[10px] font-bold tracking-wider uppercase pointer-events-none flex items-center gap-1">
                                                    <Sparkles size={10} className="text-indigo-400" /> V-TON
                                                  </div>
                                                )}
                                                {angleQa && (
                                                  <div className={`absolute top-2 left-2 right-2 px-2 py-1 rounded-lg text-[10px] font-bold text-white shadow-md flex items-center gap-1 pointer-events-none ${
                                                    angleQa.status === 'failed' ? 'bg-rose-600/95' : 'bg-amber-600/95'
                                                  }`}>
                                                    <ShieldAlert size={11} className="shrink-0" />
                                                    <span className="truncate">{angleQa.issues?.[0] || 'Verifica foto'}</span>
                                                  </div>
                                                )}
                                            </div>
                                          );
                                        })}
                                    </div>
                                ) : (
                                    <div className="p-6 bg-white border border-zinc-100 rounded-2xl text-center flex flex-col items-center justify-center gap-2">
                                        <div className="w-12 h-12 bg-indigo-50 text-indigo-500 rounded-full flex items-center justify-center mb-2"><Sparkles size={24} /></div>
                                        <p className="text-sm font-medium text-zinc-600">Nessuna foto generata</p>
                                    </div>
                                )}
                            </section>

                            {/* FOTO ORIGINALI (SOLO MOBILE) */}
                            <section className="block md:hidden">
                                <h3 className="font-bold text-lg mb-4 text-zinc-900">Scatti Originali</h3>
                                <div className="flex overflow-x-auto gap-3 pb-4 snap-x hide-scrollbar">
                                    {selectedProduct.product_images?.filter(img => img.type !== 'processed').map((img, i) => (
                                        <div 
                                            key={`mobile-raw-${i}`} 
                                            className={`flex-shrink-0 w-36 aspect-[3/4] bg-white rounded-2xl overflow-hidden snap-start relative cursor-zoom-in border border-zinc-200 active:opacity-75 transition-all select-none ${img.enabled === false ? 'grayscale opacity-50' : ''}`}
                                            onClick={() => handleImgClick(img)}
                                            onTouchStart={(e) => handleImgTouchStart(e, img)}
                                            onTouchEnd={handleImgTouchEnd}
                                            onTouchMove={handleImgTouchEnd}
                                            onContextMenu={(e) => { e.preventDefault(); toggleImageEnabled(img); }}
                                        >
                                            <img src={img.url} className="w-full h-full object-cover pointer-events-none" />
                                            <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-zinc-900/80 via-zinc-900/30 to-transparent p-3 pt-8 pointer-events-none">
                                                <p className="text-white text-[10px] tracking-wider font-bold uppercase">{img.type === 'composition_tag' ? 'COMPOSIZIONE' : img.type.replace('_', ' ')}</p>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </section>

                            {!activeRedoRecord && selectedProduct.product_images?.filter(img => img.type === 'processed').length > 0 && (
                              <section>
                                {redoPromptOpen ? (
                                  <div className="bg-zinc-100 border border-zinc-200 rounded-2xl p-4 animate-in fade-in zoom-in-95 duration-200">
                                    <label className="text-xs font-bold text-zinc-600 uppercase ml-1 mb-2 block">Motivazione (Opzionale)</label>
                                    <textarea 
                                      placeholder="Es. colori diversi, texture rovinata..." 
                                      value={redoReason} 
                                      onChange={e => setRedoReason(e.target.value)} 
                                      rows={2}
                                      className="w-full bg-white border border-zinc-200 rounded-xl px-4 py-3 text-sm text-zinc-900 font-medium focus:ring-2 focus:ring-zinc-900 outline-none resize-none mb-3"
                                    />
                                    <div className="flex gap-2">
                                      <button onClick={() => setRedoPromptOpen(false)} className="flex-1 py-3 bg-zinc-200 text-zinc-700 font-bold rounded-xl active:scale-95 transition-all">Annulla</button>
                                      <button onClick={handleSubmitRedo} disabled={isSubmittingRedo} className="flex-1 py-3 bg-zinc-900 text-white font-bold rounded-xl active:scale-95 transition-all flex justify-center items-center gap-2">
                                        {isSubmittingRedo ? <Loader2 size={16} className="animate-spin" /> : <MessageSquare size={16} />} 
                                        Invia Richiesta
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <button 
                                    onClick={() => setRedoPromptOpen(true)}
                                    className="w-full flex items-center justify-center gap-2 py-3.5 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-bold rounded-xl active:scale-95 transition-all border border-zinc-200"
                                  >
                                    <RotateCcw size={18} /> Chiedi di rifare
                                  </button>
                                )}
                              </section>
                            )}
                            
                        </div>
                    </div>
                </div>
            </div>
          </div>
        );
      })()}

      {/* FOTO A TUTTO SCHERMO */}
      {fullscreenImage && (
        <div className="fixed inset-0 z-[80] bg-zinc-950/95 flex items-center justify-center backdrop-blur-md animate-in fade-in duration-200">
          
          {isEditingImage ? (
            <div className="absolute inset-0 z-[100] bg-zinc-950 flex flex-col">
              <div className="flex-1 relative bg-zinc-900/50">
                <Cropper
                  image={fullscreenImage.url}
                  crop={crop}
                  zoom={zoom}
                  aspect={(fullscreenImage.type === 'tag' || fullscreenImage.type === 'composition_tag') ? undefined : 3/4}
                  minZoom={(fullscreenImage.type === 'tag' || fullscreenImage.type === 'composition_tag') ? 1 : 0.2}
                  maxZoom={4}
                  restrictPosition={fullscreenImage.type === 'tag' || fullscreenImage.type === 'composition_tag'}
                  onCropChange={setCrop}
                  onZoomChange={setZoom}
                  onCropComplete={(croppedArea, pixels) => setCroppedAreaPixels(pixels)}
                  style={{ containerStyle: { backgroundColor: (fullscreenImage.type === 'tag' || fullscreenImage.type === 'composition_tag') ? '#000000' : '#ffffff' } }}
                />
              </div>
              <div className="h-32 bg-zinc-900 pb-safe flex flex-col justify-center px-6 gap-4 border-t border-zinc-800">
                <div className="flex items-center gap-4 text-white">
                  <span className="text-xs font-bold uppercase tracking-widest text-zinc-400">Zoom</span>
                  <input 
                    type="range" 
                    min={(fullscreenImage.type === 'tag' || fullscreenImage.type === 'composition_tag') ? 1 : 0.2} 
                    max={3} step={0.05} 
                    value={zoom} 
                    onChange={e => setZoom(e.target.value)} 
                    className="flex-1 accent-indigo-500" 
                  />
                </div>
                <div className="flex justify-between items-center">
                  <button onClick={() => setIsEditingImage(false)} className="text-white font-medium px-4 py-2 hover:bg-white/10 rounded-xl transition-colors">Annulla</button>
                  <button onClick={handleSaveEditedImage} disabled={isSavingImage} className="bg-indigo-600 text-white font-bold px-6 py-2.5 rounded-xl flex items-center gap-2 hover:bg-indigo-700 active:scale-95 transition-all">
                    {isSavingImage ? <Loader2 size={18} className="animate-spin" /> : <Save size={18} />}
                    {isSavingImage ? 'Salvataggio...' : 'Conferma'}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* CHIUDI FOTO */}
              <button onClick={closeFullscreenImage} className="absolute top-5 right-5 w-11 h-11 bg-zinc-900/75 border border-white/15 rounded-full flex items-center justify-center text-white hover:bg-zinc-800 active:scale-90 transition-all z-[96] backdrop-blur-xl shadow-lg"><X size={22} strokeWidth={2.5} /></button>

              {/* INPUT NASCOSTO PER SOSTITUZIONE SINGOLA FOTO */}
              <input
                ref={fullscreenReplaceInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = null;
                  if (f && fullscreenImage?.angle) {
                    setIsFullscreenMenuOpen(false);
                    handleAddOrReplaceSinglePhoto(f, fullscreenImage.angle, true);
                  }
                }}
              />

              {/* BACKDROP INVISIBILE PER CHIUDERE IL MENU AZIONI O BOX INDICAZIONE TOCCANDO FUORI */}
              {(isFullscreenMenuOpen || isCustomRegenOpen) && (
                <div
                  className="fixed inset-0 z-[94]"
                  onClick={() => {
                    setIsFullscreenMenuOpen(false);
                    setIsCustomRegenOpen(false);
                  }}
                />
              )}

              {/* MENU AZIONI COLLASSABILE E PULSANTE RAPIDO "RIFAI CON INDICAZIONE" */}
              <div className="absolute top-5 left-5 z-[96] flex flex-col items-start gap-2.5 max-w-[calc(100vw-5.5rem)]">
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      setIsCustomRegenOpen(false);
                      setIsFullscreenMenuOpen((prev) => !prev);
                    }}
                    className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-full text-xs sm:text-sm font-bold text-white border shadow-xl backdrop-blur-xl active:scale-95 transition-all ${
                      isFullscreenMenuOpen
                        ? 'bg-indigo-600 border-indigo-400/50'
                        : 'bg-zinc-900/80 border-white/15 hover:bg-zinc-800/90'
                    }`}
                  >
                    {(isRegeneratingVton || isRegeneratingFlatlay || isReplacingSinglePhoto || isReparsing || isParsingComposition || isSwapping) ? (
                      <Loader2 size={16} className="animate-spin text-indigo-300" />
                    ) : (
                      <SlidersHorizontal size={16} />
                    )}
                    <span>
                      {isRegeneratingVton
                        ? 'Generazione V-TON...'
                        : isRegeneratingFlatlay
                          ? 'Rigenerazione AI...'
                          : isReplacingSinglePhoto
                            ? 'Sostituzione...'
                            : 'Azioni Foto'}
                    </span>
                    <ChevronDown
                      size={15}
                      className={`transition-transform duration-200 ${isFullscreenMenuOpen ? 'rotate-180' : ''}`}
                    />
                  </button>

                  {/* PULSANTE RAPIDO: RIFAI CON MIA INDICAZIONE */}
                  {fullscreenImage.angle &&
                    (fullscreenImage.angle === 'vton_front' ||
                      fullscreenImage.type === 'processed' ||
                      fullscreenImage.type === 'raw_item') && (
                      <button
                        type="button"
                        disabled={isRegeneratingVton || isRegeneratingFlatlay}
                        onClick={() => {
                          setIsFullscreenMenuOpen(false);
                          setIsCustomRegenOpen((prev) => !prev);
                        }}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-full text-xs sm:text-sm font-bold text-white border shadow-xl backdrop-blur-xl active:scale-95 transition-all disabled:opacity-50 ${
                          isCustomRegenOpen
                            ? 'bg-purple-600 border-purple-400/50'
                            : 'bg-zinc-900/80 border-white/15 hover:bg-purple-600/80 hover:border-purple-400/40'
                        }`}
                      >
                        <Wand2 size={15} className="text-purple-300" />
                        <span>Rifai con Indicazione</span>
                      </button>
                    )}

                  {/* Pill discreto angolo corrente */}
                  <span className="px-3 py-1.5 rounded-full bg-zinc-900/65 border border-white/10 backdrop-blur-md text-[11px] font-bold uppercase tracking-wider text-zinc-200 pointer-events-none">
                    {fullscreenImage.angle === 'vton_front'
                      ? 'V-TON Indossato'
                      : fullscreenImage.type === 'tag'
                        ? 'Cartellino Prezzo'
                        : fullscreenImage.type === 'composition_tag'
                          ? 'Cartellino Composizione'
                          : `${fullscreenImage.type === 'processed' ? 'AI' : 'Originale'} • ${fullscreenImage.angle || 'Foto'}`}
                  </span>

                  {isTextSelectMode && (
                    <button
                      type="button"
                      onClick={() => setIsTextSelectMode(false)}
                      className="px-3 py-1.5 rounded-full bg-indigo-600 text-white text-[11px] font-bold shadow-md"
                    >
                      Live Text ON ✕
                    </button>
                  )}
                </div>

                {/* PANNELLO RIGENERAZIONE CON INDICAZIONE PERSONALIZZATA DELL'OPERATORE */}
                {isCustomRegenOpen && fullscreenImage.angle && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="w-80 sm:w-96 rounded-3xl bg-zinc-900/95 backdrop-blur-2xl border border-purple-400/30 shadow-2xl p-4 text-white space-y-3 animate-in fade-in zoom-in-95 duration-150"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-black uppercase tracking-wider text-purple-300 flex items-center gap-1.5">
                          <Wand2 size={13} /> Rigenera con Tua Indicazione
                        </p>
                        <p className="text-[11px] text-zinc-400 mt-0.5 leading-snug">
                          Scrivi cosa correggere su{' '}
                          <span className="text-zinc-200 font-bold">
                            {fullscreenImage.angle === 'vton_front'
                              ? 'V-TON Indossato'
                              : `scatto ${fullscreenImage.angle}`}
                          </span>{' '}
                          (o lascia vuoto per una rigenerazione pulita).
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsCustomRegenOpen(false)}
                        className="p-1 rounded-full text-zinc-400 hover:text-white hover:bg-white/10"
                      >
                        <X size={15} />
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {[
                        'Il logo si legge male, rendilo nitido e fedele',
                        'Appiattisci e stira meglio tutte le pieghe',
                        'Rimuovi ogni ombra residua, sfondo bianco puro',
                        'Rispetta esattamente il colore e la stampa originale',
                      ].map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          onClick={() =>
                            setCustomRegenPrompt((prev) =>
                              prev.trim() ? `${prev.trim()}. ${chip}` : chip
                            )
                          }
                          className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-purple-500/30 border border-white/10 text-[10px] font-semibold text-zinc-200 transition-colors text-left"
                        >
                          + {chip}
                        </button>
                      ))}
                    </div>

                    <textarea
                      rows={2}
                      value={customRegenPrompt}
                      onChange={(e) => setCustomRegenPrompt(e.target.value)}
                      placeholder="Es: Il logo sul taschino si legge male, raddrizza l'orlo in basso..."
                      className="w-full rounded-2xl bg-zinc-950/80 border border-white/15 px-3.5 py-2.5 text-xs text-white placeholder:text-zinc-500 focus:ring-2 focus:ring-purple-500 outline-none resize-none"
                    />

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setIsCustomRegenOpen(false)}
                        className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-zinc-300 transition-colors"
                      >
                        Annulla
                      </button>
                      <button
                        type="button"
                        disabled={isRegeneratingVton || isRegeneratingFlatlay}
                        onClick={() => {
                          if (fullscreenImage.angle === 'vton_front') {
                            handleRegenerateVton({
                              fromFullscreen: true,
                              customPrompt: customRegenPrompt,
                            });
                          } else {
                            handleRegenerateSinglePhotoAi(
                              fullscreenImage.angle,
                              true,
                              false,
                              customRegenPrompt
                            );
                          }
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold shadow-lg active:scale-95 transition-all disabled:opacity-50"
                      >
                        {(isRegeneratingVton || isRegeneratingFlatlay) ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <Sparkles size={14} />
                        )}
                        Rigenera Ora
                      </button>
                    </div>
                  </div>
                )}

                {isFullscreenMenuOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="w-72 sm:w-80 max-h-[75vh] overflow-y-auto rounded-3xl bg-zinc-900/95 backdrop-blur-2xl border border-white/15 shadow-2xl p-2 text-white divide-y divide-white/10 animate-in fade-in zoom-in-95 duration-150"
                  >
                    {/* SEZIONE 1: RIGENERAZIONE & INTELLIGENZA ARTIFICIALE */}
                    {(fullscreenImage.angle === 'vton_front' ||
                      ((fullscreenImage.type === 'processed' || fullscreenImage.type === 'raw_item') &&
                        fullscreenImage.angle &&
                        fullscreenImage.angle !== 'vton_front') ||
                      fullscreenImage.type === 'tag' ||
                      fullscreenImage.type === 'composition_tag' ||
                      fullscreenImage.angle === 'inner_tag' ||
                      fullscreenImage.angle === 'detail_1') && (
                      <div className="py-1.5 space-y-1">
                        <p className="px-3 py-1 text-[10px] font-black uppercase tracking-widest text-zinc-400">
                          Intelligenza Artificiale
                        </p>

                        {fullscreenImage.angle &&
                          (fullscreenImage.angle === 'vton_front' ||
                            fullscreenImage.type === 'processed' ||
                            fullscreenImage.type === 'raw_item') && (
                            <button
                              type="button"
                              onClick={() => {
                                setIsFullscreenMenuOpen(false);
                                setIsCustomRegenOpen(true);
                              }}
                              disabled={isRegeneratingVton || isRegeneratingFlatlay}
                              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl hover:bg-purple-600/30 text-left text-xs sm:text-sm font-semibold transition-colors disabled:opacity-50"
                            >
                              <div className="w-8 h-8 rounded-xl bg-purple-500/20 text-purple-300 flex items-center justify-center shrink-0">
                                <Wand2 size={16} />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="font-bold text-white leading-tight">Rigenera con Mia Indicazione...</p>
                                <p className="text-[11px] text-zinc-400 leading-tight mt-0.5">
                                  Dai una nota all&apos;AI (es. logo poco nitido, pieghe, ombre)
                                </p>
                              </div>
                            </button>
                          )}

                        {fullscreenImage.type === 'processed' && fullscreenImage.angle === 'vton_front' && (
                          <button
                            type="button"
                            onClick={() => openVtonModelPicker(true)}
                            disabled={isRegeneratingVton}
                            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl hover:bg-indigo-600/30 text-left text-xs sm:text-sm font-semibold transition-colors disabled:opacity-50"
                          >
                            <div className="w-8 h-8 rounded-xl bg-indigo-500/20 text-indigo-300 flex items-center justify-center shrink-0">
                              <Users size={16} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="font-bold text-white leading-tight">Scegli Modello / Rigenera V-TON</p>
                              <p className="text-[11px] text-zinc-400 leading-tight mt-0.5">Seleziona il modello studio o rielabora</p>
                            </div>
                          </button>
                        )}

                        {(fullscreenImage.type === 'processed' || fullscreenImage.type === 'raw_item') &&
                          fullscreenImage.angle &&
                          fullscreenImage.angle !== 'vton_front' && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleRegenerateSinglePhotoAi(fullscreenImage.angle, true, false)}
                                disabled={isRegeneratingFlatlay}
                                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl hover:bg-indigo-600/30 text-left text-xs sm:text-sm font-semibold transition-colors disabled:opacity-50"
                              >
                                <div className="w-8 h-8 rounded-xl bg-indigo-500/20 text-indigo-300 flex items-center justify-center shrink-0">
                                  <RefreshCw size={16} className={isRegeneratingFlatlay ? 'animate-spin' : ''} />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <p className="font-bold text-white leading-tight">
                                    {!isProductAccessory(selectedProduct) &&
                                    (fullscreenImage.angle === 'front' || fullscreenImage.angle === 'back')
                                      ? 'Rigenera Flat-Lay'
                                      : 'Rigenera Scontorno AI'}
                                  </p>
                                  <p className="text-[11px] text-zinc-400 leading-tight mt-0.5">
                                    Rielabora dallo scatto originale senza riscattare
                                  </p>
                                </div>
                              </button>

                              {!isProductAccessory(selectedProduct) && fullscreenImage.angle === 'front' && (
                                <button
                                  type="button"
                                  onClick={() => handleRegenerateSinglePhotoAi('front', true, true)}
                                  disabled={isRegeneratingFlatlay || isRegeneratingVton}
                                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl hover:bg-indigo-600/30 text-left text-xs sm:text-sm font-semibold transition-colors disabled:opacity-50"
                                >
                                  <div className="w-8 h-8 rounded-xl bg-purple-500/20 text-purple-300 flex items-center justify-center shrink-0">
                                    <Sparkles size={16} />
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <p className="font-bold text-white leading-tight">Rigenera Flat-Lay + V-TON</p>
                                    <p className="text-[11px] text-zinc-400 leading-tight mt-0.5">
                                      Aggiorna sia il Fronte steso sia il modello indossato
                                    </p>
                                  </div>
                                </button>
                              )}
                            </>
                          )}

                        {(fullscreenImage.type === 'tag' || fullscreenImage.angle === 'inner_tag' || fullscreenImage.angle === 'detail_1') && (
                          <button
                            type="button"
                            onClick={() => {
                              setIsFullscreenMenuOpen(false);
                              handleReparseTag();
                            }}
                            disabled={isReparsing}
                            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl hover:bg-white/10 text-left text-xs sm:text-sm font-semibold transition-colors disabled:opacity-50"
                          >
                            <div className="w-8 h-8 rounded-xl bg-blue-500/20 text-blue-300 flex items-center justify-center shrink-0">
                              <ScanText size={16} />
                            </div>
                            <span className="font-bold text-white">Auto-Compila Dati da Foto (AI)</span>
                          </button>
                        )}

                        {(fullscreenImage.type === 'composition_tag' || fullscreenImage.angle === 'inner_tag') && (
                          <button
                            type="button"
                            onClick={() => {
                              setIsFullscreenMenuOpen(false);
                              handleParseComposition(
                                fullscreenImage.type === 'composition_tag' ? null : [fullscreenImage.url]
                              );
                            }}
                            disabled={isParsingComposition}
                            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl hover:bg-white/10 text-left text-xs sm:text-sm font-semibold transition-colors disabled:opacity-50"
                          >
                            <div className="w-8 h-8 rounded-xl bg-emerald-500/20 text-emerald-300 flex items-center justify-center shrink-0">
                              <Tag size={16} />
                            </div>
                            <span className="font-bold text-white">Leggi Composizione &amp; Made in</span>
                          </button>
                        )}
                      </div>
                    )}

                    {/* SEZIONE 2: GESTIONE SCATTO & RITAGLIO */}
                    <div className="py-1.5 space-y-1">
                      <p className="px-3 py-1 text-[10px] font-black uppercase tracking-widest text-zinc-400">
                        Modifica Scatto
                      </p>

                      <button
                        type="button"
                        onClick={() => {
                          setIsFullscreenMenuOpen(false);
                          setIsEditingImage(true);
                        }}
                        className="w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl hover:bg-white/10 text-left text-xs sm:text-sm font-semibold transition-colors"
                      >
                        <div className="w-8 h-8 rounded-xl bg-white/10 text-zinc-200 flex items-center justify-center shrink-0">
                          <Crop size={16} />
                        </div>
                        <span className="font-bold text-white">
                          {(fullscreenImage.type === 'tag' || fullscreenImage.type === 'composition_tag')
                            ? 'Ritaglia Etichetta'
                            : 'Centra / Ritaglia Foto'}
                        </span>
                      </button>

                      {(fullscreenImage.type === 'processed' || fullscreenImage.type === 'raw_item') &&
                        fullscreenImage.angle &&
                        fullscreenImage.angle !== 'vton_front' && (
                          <button
                            type="button"
                            onClick={() => fullscreenReplaceInputRef.current?.click()}
                            disabled={isReplacingSinglePhoto}
                            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl hover:bg-white/10 text-left text-xs sm:text-sm font-semibold transition-colors disabled:opacity-50"
                          >
                            <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center shrink-0">
                              <Camera size={16} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="font-bold text-white leading-tight">Sostituisci questa foto</p>
                              <p className="text-[11px] text-zinc-400 leading-tight mt-0.5">Scatta o carica un nuovo file</p>
                            </div>
                          </button>
                        )}

                      {(fullscreenImage.type === 'processed' || fullscreenImage.type === 'raw_item') &&
                        selectedProduct.product_images?.some(
                          img =>
                            img.angle === fullscreenImage.angle &&
                            img.type === (fullscreenImage.type === 'processed' ? 'raw_item' : 'processed')
                        ) && (
                          <button
                            type="button"
                            onClick={() => {
                              setIsFullscreenMenuOpen(false);
                              handleSwapRawProcessed();
                            }}
                            disabled={isSwapping}
                            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl hover:bg-white/10 text-left text-xs sm:text-sm font-semibold transition-colors disabled:opacity-50"
                          >
                            <div className="w-8 h-8 rounded-xl bg-white/10 text-zinc-200 flex items-center justify-center shrink-0">
                              <ArrowLeftRight size={16} />
                            </div>
                            <span className="font-bold text-white">
                              {fullscreenImage.type === 'processed'
                                ? 'Usa Originale come Definitiva'
                                : 'Usa questa come Definitiva'}
                            </span>
                          </button>
                        )}
                    </div>

                    {/* SEZIONE 3: SCHEDA PRODOTTO & TESTO */}
                    <div className="py-1.5 space-y-1">
                      <p className="px-3 py-1 text-[10px] font-black uppercase tracking-widest text-zinc-400">
                        Prodotto &amp; Strumenti
                      </p>

                      <button
                        type="button"
                        onClick={() => {
                          setIsFullscreenMenuOpen(false);
                          openEditModal(selectedProduct);
                        }}
                        className="w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl hover:bg-white/10 text-left text-xs sm:text-sm font-semibold transition-colors"
                      >
                        <div className="w-8 h-8 rounded-xl bg-white/10 text-zinc-200 flex items-center justify-center shrink-0">
                          <Edit size={16} />
                        </div>
                        <span className="font-bold text-white">Modifica Info Prodotto</span>
                      </button>

                      {(fullscreenImage.type === 'tag' ||
                        fullscreenImage.type === 'composition_tag' ||
                        fullscreenImage.angle === 'inner_tag' ||
                        fullscreenImage.angle === 'detail_1') && (
                        <button
                          type="button"
                          onClick={() => {
                            setIsTextSelectMode(!isTextSelectMode);
                            setIsFullscreenMenuOpen(false);
                          }}
                          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl hover:bg-white/10 text-left text-xs sm:text-sm font-semibold transition-colors"
                        >
                          <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${isTextSelectMode ? 'bg-indigo-500 text-white' : 'bg-white/10 text-zinc-200'}`}>
                            <TextSelect size={16} />
                          </div>
                          <span className="font-bold text-white">
                            {isTextSelectMode ? 'Disattiva Selezione Testo' : 'Seleziona Testo (Live Text)'}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* NAVIGAZIONE */}
              {selectedProduct && selectedProduct.product_images?.length > 1 && (
                <>
                  <button onClick={(e) => navigateImage('prev', e)} className="absolute left-2 md:left-6 top-1/2 -translate-y-1/2 p-2 flex items-center justify-center active:scale-90 transition-all z-[95] text-white mix-blend-difference opacity-80 hover:opacity-100">
                    <ChevronLeft size={48} strokeWidth={2} />
                  </button>
                  <button onClick={(e) => navigateImage('next', e)} className="absolute right-2 md:right-6 top-1/2 -translate-y-1/2 p-2 flex items-center justify-center active:scale-90 transition-all z-[95] text-white mix-blend-difference opacity-80 hover:opacity-100">
                    <ChevronRight size={48} strokeWidth={2} />
                  </button>
                </>
              )}

              <TransformWrapper initialScale={1} minScale={1} maxScale={4} centerOnInit disabled={isTextSelectMode}>
                <TransformComponent wrapperClass="!w-full !h-full" contentClass="!w-full !h-full flex items-center justify-center">
                  <img 
                    src={fullscreenImage.url} 
                    alt="Fullscreen" 
                    className={`max-w-full max-h-[90vh] object-contain shadow-2xl ${isTextSelectMode ? 'pointer-events-auto cursor-text' : 'pointer-events-auto'}`}
                    style={{ userSelect: isTextSelectMode ? 'auto' : 'none', WebkitUserSelect: isTextSelectMode ? 'auto' : 'none' }}
                  />
                </TransformComponent>
              </TransformWrapper>
            </>
          )}

        </div>
      )}

      {/* --- MODALE SCELTA MODELLO V-TON --- */}
      {isModelPickerOpen && selectedProduct && (
        <div
          onClick={() => setIsModelPickerOpen(false)}
          className="fixed inset-0 z-[115] bg-zinc-950/75 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-2xl rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh] animate-in zoom-in-95 duration-150"
          >
            <header className="px-5 py-4 border-b border-zinc-100 bg-zinc-50 flex items-center justify-between gap-3">
              <div>
                <h3 className="font-black text-lg text-zinc-900 flex items-center gap-2">
                  <Users size={18} className="text-indigo-600" />
                  Scegli Modello per Virtual Try-On
                </h3>
                <p className="text-xs text-zinc-500 font-medium mt-0.5">
                  {selectedProduct.fit
                    ? `Vestibilità applicata al V-TON: "${selectedProduct.fit}"`
                    : 'Tocca un modello per generare subito l’indossato su sfondo bianco puro'}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setIsModelPickerOpen(false)}
                className="p-2 rounded-full bg-white border border-zinc-200 text-zinc-500 hover:text-zinc-900"
              >
                <X size={18} />
              </button>
            </header>

            <div className="px-5 pt-3 pb-2 flex items-center justify-between gap-2 border-b border-zinc-100">
              <div className="inline-flex bg-zinc-100 p-1 rounded-xl">
                {[
                  { id: 'donna', label: 'Donna' },
                  { id: 'uomo', label: 'Uomo' },
                  { id: 'all', label: 'Tutti' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setModelPickerGenderTab(tab.id)}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                      modelPickerGenderTab === tab.id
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
                onClick={() =>
                  handleRegenerateVton({
                    switchModel: Boolean(selectedProduct.vton_model_id),
                    fromFullscreen: modelPickerFromFullscreen,
                  })
                }
                disabled={isRegeneratingVton}
                className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
              >
                <Wand2 size={13} /> Scelta Automatica
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1">
              {isLoadingVtonModels ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-zinc-500">
                  <Loader2 size={24} className="animate-spin text-indigo-600" />
                  <p className="text-xs font-bold">Caricamento modelli studio...</p>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5">
                  {availableVtonModels
                    .filter(
                      (m) =>
                        m.is_active !== false &&
                        (modelPickerGenderTab === 'all' ||
                          m.gender?.toLowerCase() === modelPickerGenderTab)
                    )
                    .map((model) => {
                      const poses = model.ai_poses || [];
                      const catPose = poses.find(
                        (p) => p.category_id === selectedProduct.category_id && p.angle === 'front'
                      );
                      const fallbackPose = poses.find((p) => p.angle === 'front') || poses[0];
                      const previewUrl =
                        catPose?.base_image_url ||
                        model.default_image_url ||
                        fallbackPose?.base_image_url ||
                        null;
                      const isCurrent = selectedProduct.vton_model_id === model.id;

                      return (
                        <button
                          key={model.id}
                          type="button"
                          onClick={() =>
                            handleRegenerateVton({
                              chosenModelId: model.id,
                              fromFullscreen: modelPickerFromFullscreen,
                            })
                          }
                          className={`group text-left rounded-2xl p-2 border transition-all active:scale-[0.98] flex flex-col ${
                            isCurrent
                              ? 'border-indigo-600 ring-2 ring-indigo-600/30 bg-indigo-50/30'
                              : 'border-zinc-200 hover:border-zinc-400 bg-white'
                          }`}
                        >
                          <div className="w-full aspect-[3/4] rounded-xl bg-zinc-50 overflow-hidden relative border border-zinc-100 mb-2">
                            {previewUrl ? (
                              <img
                                src={previewUrl}
                                alt={model.name}
                                className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-zinc-300">
                                <Users size={24} />
                              </div>
                            )}
                            {isCurrent && (
                              <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-black uppercase shadow-sm">
                                Attuale
                              </span>
                            )}
                          </div>
                          <div className="px-1">
                            <p className="font-black text-sm text-zinc-900 truncate">{model.name}</p>
                            <p className="text-[11px] text-zinc-500 truncate">
                              {model.notes || (isCurrent ? 'Tocca per rigenerare' : `Modello ${model.gender}`)}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* --- CUSTOM ALERT OVERLAY --- */}
      {customAlert.visible && (
        <div className="fixed inset-0 z-[120] bg-zinc-950/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-sm rounded-3xl p-6 shadow-2xl relative animate-in zoom-in-95 duration-200 text-center flex flex-col items-center">
            {customAlert.type === 'success' && <div className="w-16 h-16 bg-emerald-50 text-emerald-500 rounded-full flex items-center justify-center mb-4 border-4 border-emerald-100"><CheckCircle2 size={32} strokeWidth={2.5} /></div>}
            {customAlert.type === 'error' && <div className="w-16 h-16 bg-red-50 text-red-500 rounded-full flex items-center justify-center mb-4 border-4 border-red-100"><AlertTriangle size={32} strokeWidth={2.5} /></div>}
            {customAlert.type === 'info' && <div className="w-16 h-16 bg-blue-50 text-blue-500 rounded-full flex items-center justify-center mb-4 border-4 border-blue-100"><Info size={32} strokeWidth={2.5} /></div>}
            
            <h3 className="text-xl font-black text-zinc-900 mb-2">{customAlert.title}</h3>
            <p className="text-sm text-zinc-600 font-medium mb-6 whitespace-pre-line leading-relaxed">{customAlert.message}</p>
            <button onClick={closeAlert} className="w-full bg-zinc-900 text-white font-bold py-3.5 rounded-xl hover:bg-zinc-800 active:scale-95 transition-all shadow-lg">Ok, chiudi</button>
          </div>
        </div>
      )}
    </>
  );
}