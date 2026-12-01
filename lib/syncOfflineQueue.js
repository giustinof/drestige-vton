import { supabase } from './supabase';
import { normalizeComposition, normalizeMadeIn, normalizeFit } from './composition';
import {
  getOfflineProducts,
  removeOfflineProduct,
  markOfflineProductError,
} from './offlineQueue';

/**
 * Carica un prodotto completo (DB + Storage + trigger pipeline) su Supabase.
 * Riutilizzato sia dal salvataggio online di NewProductPanel sia dalla sincronizzazione della coda offline.
 */
export async function submitProductToSupabase({
  workerId,
  selectedSeason,
  formData,
  categoryName,
  isAccessory,
  initialTagFile,
  productImages = [],
  compositionImages = [],
  replaceProductId = null,
}) {
  const cleanComposition = normalizeComposition(formData.composition || '');
  const cleanMadeIn = normalizeMadeIn(formData.made_in || '');
  const cleanFit = normalizeFit(formData.fit || '');
  const cleanBrand = (formData.brand || '').trim();
  const cleanCommercialName = (formData.commercial_name || '').trim();

  // Se il prodotto era stato scattato completamente offline senza OCR, prova a leggere il cartellino prima del salvataggio
  let finalModelCode = (formData.model_code || '').trim();
  let finalVariantCode = (formData.variant_code || '').trim();
  let finalEan = (formData.ean || '').trim();
  let finalRawText = (formData.raw_text || '').trim();

  if (!finalModelCode && !finalEan && initialTagFile) {
    try {
      const ocrForm = new FormData();
      ocrForm.append('image', initialTagFile, 'tag.jpg');
      const ocrRes = await fetch('/api/parse-tag', { method: 'POST', body: ocrForm });
      if (ocrRes.ok) {
        const ocrData = await ocrRes.json();
        finalModelCode = ocrData.model_code || finalModelCode;
        finalVariantCode = ocrData.variant_code || finalVariantCode;
        finalEan = ocrData.ean || finalEan;
        finalRawText = ocrData.raw_text || finalRawText;
      }
    } catch {
      // Continua comunque col salvataggio
    }
  }

  const { data: newProduct, error: productError } = await supabase
    .from('products')
    .insert([
      {
        worker_id: workerId,
        category_id: formData.category_id,
        collection_id: selectedSeason,
        model_code: finalModelCode,
        variant_code: finalVariantCode,
        ean: finalEan,
        raw_text: finalRawText,
        composition: cleanComposition || null,
        made_in: cleanMadeIn || null,
        fit: cleanFit || null,
        brand: cleanBrand || null,
        commercial_name: cleanCommercialName || null,
        qa_status: 'pending',
        status: 'processing',
      },
    ])
    .select()
    .single();

  if (productError) throw productError;
  const productId = newProduct.id;

  const uploadFile = async (file, type, angle = 'none') => {
    const fileNamePart = file?.name || `${type}.jpg`;
    const fileExt = fileNamePart.includes('.') ? fileNamePart.split('.').pop() : 'jpg';
    const fileName = `${productId}_${type}_${angle}_${Date.now()}.${fileExt}`;
    const filePath = `${productId}/${fileName}`;

    const { error } = await supabase.storage
      .from('product-images')
      .upload(filePath, file, { contentType: file?.type || 'image/jpeg' });
    if (error) throw error;

    const {
      data: { publicUrl },
    } = supabase.storage.from('product-images').getPublicUrl(filePath);
    return { url: publicUrl, type, angle };
  };

  const uploadPromises = [
    ...(initialTagFile ? [uploadFile(initialTagFile, 'tag', 'none')] : []),
    ...productImages.map((img) => uploadFile(img.file, 'raw_item', img.angle)),
    ...compositionImages.map((img, idx) =>
      uploadFile(img.file, 'composition_tag', `composition_${idx + 1}`)
    ),
  ];

  const uploadedImages = await Promise.all(uploadPromises);

  // Se l'operatore ha scelto "Rifai prodotto" su un duplicato, rimuove il vecchio prodotto
  // SOLO dopo che il nuovo prodotto e le sue foto sono stati salvati con successo.
  if (replaceProductId && replaceProductId !== productId) {
    try {
      const { data: oldImgs } = await supabase
        .from('product_images')
        .select('url')
        .eq('product_id', replaceProductId);

      const oldPaths = (oldImgs || [])
        .map((img) => {
          try {
            const parts = img.url.split('/product-images/');
            return parts.length > 1 ? parts[1] : null;
          } catch {
            return null;
          }
        })
        .filter(Boolean);

      if (oldPaths.length > 0) {
        await supabase.storage.from('product-images').remove(oldPaths);
      }
      await supabase.from('products').delete().eq('id', replaceProductId);
    } catch (replaceErr) {
      console.error('Errore rimozione vecchio prodotto sostituito:', replaceErr);
    }
  }

  fetch('/api/process-product-pipeline', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      productId,
      workerId,
      isAccessory,
      categoryName,
      modelCode: finalModelCode,
      variantCode: finalVariantCode,
      ean: finalEan,
      rawText: finalRawText,
      composition: cleanComposition,
      madeIn: cleanMadeIn,
      fit: cleanFit,
      brand: cleanBrand,
      commercialName: cleanCommercialName,
      uploadedImages,
    }),
    keepalive: true,
  }).catch((err) => console.error('Errore avvio pipeline in background:', err));

  return { productId };
}

/**
 * Sincronizza sequenzialmente tutti i prodotti salvati nella coda offline IndexedDB.
 */
export async function syncAllOfflineProducts(onProgress) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { synced: 0, failed: 0, remaining: 0 };
  }

  const items = await getOfflineProducts();
  if (items.length === 0) return { synced: 0, failed: 0, remaining: 0 };

  let synced = 0;
  let failed = 0;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (onProgress) onProgress({ current: i + 1, total: items.length });

    try {
      await submitProductToSupabase({
        workerId: item.workerId,
        selectedSeason: item.selectedSeason,
        formData: item.formData,
        categoryName: item.categoryName,
        isAccessory: item.isAccessory,
        initialTagFile: item.initialTagFile,
        productImages: item.productImages || [],
        compositionImages: item.compositionImages || [],
        replaceProductId: item.replaceProductId || null,
      });
      await removeOfflineProduct(item.id);
      synced++;
    } catch (err) {
      console.error('Errore sync prodotto offline:', item.id, err);
      await markOfflineProductError(item.id, err?.message || 'Errore di rete');
      failed++;
    }
  }

  return { synced, failed, remaining: failed };
}
