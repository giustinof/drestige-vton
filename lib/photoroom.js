import { createClient } from '@supabase/supabase-js';

if (process.env.NODE_ENV === 'development') {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
}

function getSupabaseClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function deterministicHashIndex(seedString, length) {
  if (!length || length <= 1) return 0;
  const clean = (seedString || '').trim().toLowerCase();
  if (!clean) return 0;
  let hash = 0;
  for (let i = 0; i < clean.length; i++) {
    hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  }
  return hash % length;
}

/**
 * Seleziona in modo deterministico e coerente il modello custom Drestige (Mia/Zoe/Lin o Leo/Marcus/Julian)
 * e la relativa immagine base "front" da public.ai_models + public.ai_poses.
 * Garantisce che tutte le varianti dello stesso model_code usino lo stesso identico modello!
 */
export async function resolveVtonModelPose({
  categoryId,
  gender = '',
  modelCode = '',
  preferredModelId = '',
  excludeModelId = '',
}) {
  const supabase = getSupabaseClient();

  let targetGender = (gender || '').trim().toLowerCase();
  let categoryName = '';
  if (categoryId) {
    const { data: cat } = await supabase
      .from('categories')
      .select('name, gender, requires_model')
      .eq('id', categoryId)
      .single();
    if (cat?.name) categoryName = cat.name.trim().toLowerCase();
    if (!targetGender && cat?.gender) targetGender = cat.gender.toLowerCase();
  }

  if (!targetGender || targetGender === 'unisex') {
    return null;
  }

  const { data: models, error: modelsErr } = await supabase
    .from('ai_models')
    .select('id, name, gender, notes, default_image_url')
    .ilike('gender', targetGender)
    .eq('is_active', true)
    .order('name', { ascending: true });

  if (modelsErr || !models || models.length === 0) {
    return null;
  }

  const candidateModels =
    excludeModelId && models.length > 1
      ? models.filter((m) => m.id !== excludeModelId)
      : models;

  let chosenModel = null;
  if (preferredModelId) {
    // Se l'utente ha scelto esplicitamente un modello (anche non attivo o fuori filtro), proviamo prima nei candidati poi a DB
    chosenModel = candidateModels.find((m) => m.id === preferredModelId) || null;
    if (!chosenModel) {
      const { data: explicitModel } = await supabase
        .from('ai_models')
        .select('id, name, gender, notes, default_image_url')
        .eq('id', preferredModelId)
        .maybeSingle();
      if (explicitModel) chosenModel = explicitModel;
    }
  }
  if (!chosenModel) {
    const idx = deterministicHashIndex(modelCode || categoryId || 'drestige', candidateModels.length);
    chosenModel = candidateModels[idx];
  }

  // 1. Cerca la posa front specifica per (chosenModel + categoryId)
  if (categoryId) {
    const { data: exactPose } = await supabase
      .from('ai_poses')
      .select('base_image_url, model_id')
      .eq('model_id', chosenModel.id)
      .eq('category_id', categoryId)
      .eq('angle', 'front')
      .limit(1)
      .maybeSingle();

    if (exactPose?.base_image_url) {
      return {
        modelId: chosenModel.id,
        modelName: chosenModel.name,
        modelNotes: chosenModel.notes || '',
        modelImageUrl: exactPose.base_image_url,
        categoryName,
      };
    }
  }

  // 2. Se il modello scelto ha una foto principale predefinita (default_image_url), usala mantenendo il modello scelto
  if (chosenModel.default_image_url) {
    return {
      modelId: chosenModel.id,
      modelName: chosenModel.name,
      modelNotes: chosenModel.notes || '',
      modelImageUrl: chosenModel.default_image_url,
      categoryName,
    };
  }

  // 3. Qualsiasi posa front disponibile di chosenModel
  const { data: fallbackPose } = await supabase
    .from('ai_poses')
    .select('base_image_url')
    .eq('model_id', chosenModel.id)
    .eq('angle', 'front')
    .limit(1)
    .maybeSingle();

  if (fallbackPose?.base_image_url) {
    return {
      modelId: chosenModel.id,
      modelName: chosenModel.name,
      modelNotes: chosenModel.notes || '',
      modelImageUrl: fallbackPose.base_image_url,
      categoryName,
    };
  }

  // 4. Ultimo fallback: qualsiasi altro modello candidato con posa front per questa categoria o default_image_url
  if (categoryId) {
    const { data: anyModelPose } = await supabase
      .from('ai_poses')
      .select('base_image_url, model_id')
      .eq('category_id', categoryId)
      .eq('angle', 'front')
      .in('model_id', candidateModels.map((m) => m.id))
      .limit(1)
      .maybeSingle();

    if (anyModelPose?.base_image_url) {
      const matchedModel = candidateModels.find((m) => m.id === anyModelPose.model_id) || chosenModel;
      return {
        modelId: matchedModel.id,
        modelName: matchedModel.name,
        modelNotes: matchedModel.notes || '',
        modelImageUrl: anyModelPose.base_image_url,
        categoryName,
      };
    }
  }

  const fallbackDefaultModel = candidateModels.find((m) => m.default_image_url);
  if (fallbackDefaultModel?.default_image_url) {
    return {
      modelId: fallbackDefaultModel.id,
      modelName: fallbackDefaultModel.name,
      modelNotes: fallbackDefaultModel.notes || '',
      modelImageUrl: fallbackDefaultModel.default_image_url,
      categoryName,
    };
  }

  return null;
}

/**
 * Chiama Photoroom v2 (flatlay o scontorno bianco puro), salva l'immagine su Storage
 * e inserisce il record type='processed' su public.product_images.
 * Include retry automatico su errori transitori (429 / 5xx / rete).
 */
export async function runPhotoroomImage({
  productId,
  garmentImageUrl,
  angle = 'sconosciuto',
  mode = 'product-bg', // 'flatlay' | 'product-bg'
  replaceExisting = false,
  promptOverride = '',
  maxRetries = 2,
}) {
  if (!productId || !garmentImageUrl) {
    throw new Error('Parametri mancanti per Photoroom (productId o garmentImageUrl)');
  }

  const supabase = getSupabaseClient();

  const imageResponse = await fetch(garmentImageUrl);
  if (!imageResponse.ok) {
    throw new Error(`Impossibile scaricare l'immagine originale (HTTP ${imageResponse.status})`);
  }
  const imageArrayBuffer = await imageResponse.arrayBuffer();

  let lastError = null;
  let resultImageBuffer = null;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const formData = new FormData();
      formData.append('imageFile', new Blob([imageArrayBuffer], { type: 'image/jpeg' }), 'product.jpg');

      if (mode === 'flatlay') {
        formData.append('flatLay.mode', 'ai.auto');
        if (promptOverride) {
          formData.append('flatLay.prompt', promptOverride);
        } else if (angle === 'back') {
          formData.append('flatLay.prompt', 'back view of the garment, reverse side, straight collar, no front neckline');
        } else if (angle === 'front') {
          formData.append('flatLay.prompt', 'front view of the garment, clean studio flat lay');
        }
        formData.append('background.color', '#FFFFFF');
        formData.append('padding', '0.10');
      } else {
        formData.append('background.color', 'FFFFFF');
        formData.append('padding', '0.15');
      }
      formData.append('export.format', 'jpeg');

      const photoroomResponse = await fetch('https://image-api.photoroom.com/v2/edit', {
        method: 'POST',
        headers: {
          'x-api-key': process.env.PHOTOROOM_API_KEY,
        },
        body: formData,
      });

      if (!photoroomResponse.ok) {
        const contentType = photoroomResponse.headers.get('content-type') || '';
        let detail = `HTTP ${photoroomResponse.status}`;
        if (contentType.includes('application/json')) {
          const errData = await photoroomResponse.json();
          detail = errData.error || errData.message || JSON.stringify(errData);
        }
        const retryable = photoroomResponse.status === 429 || photoroomResponse.status >= 500;
        const err = new Error(`Photoroom ${mode} (${angle}): ${detail}`);
        if (retryable && attempt < maxRetries) {
          lastError = err;
          await wait(1500 * attempt);
          continue;
        }
        throw err;
      }

      resultImageBuffer = await photoroomResponse.arrayBuffer();
      break;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        await wait(1500 * attempt);
        continue;
      }
      throw lastError;
    }
  }

  const prefix = mode === 'flatlay' ? 'flatlay' : 'photoroom';
  const fileName = `${productId}_${prefix}_${angle}_${Date.now()}.jpg`;
  const filePath = `${productId}/${fileName}`;

  const { error: uploadError } = await supabase.storage
    .from('product-images')
    .upload(filePath, resultImageBuffer, { contentType: 'image/jpeg' });

  if (uploadError) throw uploadError;

  const { data: { publicUrl } } = supabase.storage
    .from('product-images')
    .getPublicUrl(filePath);

  if (replaceExisting && angle) {
    const { data: oldImgs } = await supabase
      .from('product_images')
      .select('id, url')
      .eq('product_id', productId)
      .eq('type', 'processed')
      .eq('angle', angle);

    if (oldImgs && oldImgs.length > 0) {
      const oldPaths = oldImgs
        .map((i) => {
          try {
            return i.url.split('/product-images/')[1];
          } catch {
            return null;
          }
        })
        .filter(Boolean);
      if (oldPaths.length > 0) {
        await supabase.storage.from('product-images').remove(oldPaths);
      }
      await supabase.from('product_images').delete().in('id', oldImgs.map((i) => i.id));
    }
  }

  const { data: insertedRow, error: dbError } = await supabase
    .from('product_images')
    .insert([{
      product_id: productId,
      url: publicUrl,
      type: 'processed',
      angle,
    }])
    .select('id, url, type, enabled, angle')
    .single();

  if (dbError) throw dbError;

  return {
    success: true,
    id: insertedRow?.id,
    url: publicUrl,
    angle,
    mode,
    image: insertedRow,
  };
}

/**
 * Traduce tutte le informazioni di vestibilità, taglio e tessuto del prodotto (fit, titolo,
 * descrizione, composizione e note fisiche modello) in istruzioni chiare per il V-TON di Photoroom.
 */
function buildVtonFitDirective({
  fit = '',
  composition = '',
  title = '',
  description = '',
  rawText = '',
  categoryName = '',
  modelNotes = '',
}) {
  const cleanFit = (fit || '').trim();
  const cleanComp = (composition || '').trim();
  const combinedText = `${cleanFit} ${title || ''} ${description || ''} ${rawText || ''}`.toLowerCase();

  const fitHints = [];
  if (cleanFit) {
    fitHints.push(`Exact garment fit/silhouette: "${cleanFit}".`);
  }

  if (/\b(oversize|over-size|ampia|ampio|boxy|relaxed|loose|morbid[oa])\b/.test(combinedText)) {
    fitHints.push('Render with a relaxed, roomy, slightly loose silhouette and natural dropped volume (do NOT make it tight or slim-fitting).');
  } else if (/\b(slim|sfiancat[oa]|aderent[ei]|skinny|fitted|attillat[oa]|tailored)\b/.test(combinedText)) {
    fitHints.push('Render with a tailored, contoured, close-to-body slim silhouette (do NOT make it baggy or oversized).');
  } else if (/\b(regular|classica|classico|dritt[oa]|straight)\b/.test(combinedText)) {
    fitHints.push('Render with a classic balanced true-to-size regular fit and clean straight drape.');
  }

  if (/\b(crop|cropped|cort[oa]| bolero|vita)\b/.test(combinedText) && !/\bmanica corta\b/.test(combinedText)) {
    fitHints.push('Respect the cropped/short waist-level garment length accurately (do NOT extend length down to the hips).');
  } else if (/\b(lung[oa]|longline|maxi|cappotto|trench)\b/.test(combinedText)) {
    fitHints.push('Respect the elongated/long garment length accurately.');
  } else if (/\b(midi|al ginocchio)\b/.test(combinedText)) {
    fitHints.push('Respect the midi/knee-level garment length accurately.');
  }

  if (/\b(vita alta|high[- ]?waist|high[- ]?rise)\b/.test(combinedText)) {
    fitHints.push('High-waisted rise sitting cleanly at the natural waist.');
  } else if (/\b(vita bassa|low[- ]?waist|low[- ]?rise)\b/.test(combinedText)) {
    fitHints.push('Low-rise waist positioning.');
  }

  if (/\b(palazzo|wide[- ]?leg|gamba larga|flare|zampa)\b/.test(combinedText)) {
    fitHints.push('Wide, flowing leg cut from hip to hem.');
  }

  if (/\b(smanicat[oa]|senza maniche|sleeveless|gilet|canotta|top)\b/.test(combinedText)) {
    fitHints.push('Sleeveless cut showing bare natural arms cleanly.');
  } else if (/\b(manica corta|mezza manica|short[- ]?sleeve|t-shirt|polo)\b/.test(combinedText)) {
    fitHints.push('Short-sleeve cut ending cleanly on the upper arm.');
  } else if (/\b(tre quarti|3\/4)\b/.test(combinedText)) {
    fitHints.push('Three-quarter length sleeves.');
  }

  if (cleanComp) {
    fitHints.push(`Fabric composition for realistic drape and texture: ${cleanComp}.`);
  }
  if (categoryName) {
    fitHints.push(`Garment category: ${categoryName}.`);
  }
  if (modelNotes && modelNotes.trim()) {
    fitHints.push(`Model physique reference: ${modelNotes.trim()}.`);
  }

  return fitHints.join(' ');
}

/**
 * Pulisce lo sfondo di una foto modello portandolo a bianco puro #FFFFFF da catalogo (per Gestione Modelli).
 */
export async function cleanModelPhotoToWhiteBg(imageArrayBuffer) {
  const formData = new FormData();
  formData.append('imageFile', new Blob([imageArrayBuffer], { type: 'image/jpeg' }), 'model_raw.jpg');
  formData.append('background.color', 'FFFFFF');
  formData.append('paddingTop', '0.04');
  formData.append('paddingBottom', '0.0');
  formData.append('paddingLeft', '0.06');
  formData.append('paddingRight', '0.06');
  formData.append('export.format', 'jpeg');

  const response = await fetch('https://image-api.photoroom.com/v2/edit', {
    method: 'POST',
    headers: {
      'x-api-key': process.env.PHOTOROOM_API_KEY,
    },
    body: formData,
  });

  if (!response.ok) {
    const txt = await response.text().catch(() => '');
    throw new Error(`Errore pulizia sfondo modello Photoroom (HTTP ${response.status}): ${txt}`);
  }

  return await response.arrayBuffer();
}

/**
 * Chiama Photoroom Virtual Model / V-TON restrittivo prendendo in input la foto Fronte del Flat-Lay
 * e vestendo il modello custom Drestige (bloccando modello, scena, posa e proporzioni originali).
 * Salva il risultato come type='processed', angle='vton_front'.
 */
export async function runPhotoroomVton({
  productId,
  garmentImageUrl,
  modelImageUrl = '',
  categoryId = '',
  categoryName = '',
  gender = '',
  modelCode = '',
  preferredModelId = '',
  excludeModelId = '',
  fit = '',
  composition = '',
  title = '',
  description = '',
  rawText = '',
  angle = 'vton_front',
  replaceExisting = false,
  maxRetries = 2,
}) {
  if (!productId || !garmentImageUrl) {
    throw new Error('Parametri mancanti per Photoroom V-TON (productId o garmentImageUrl)');
  }

  const supabase = getSupabaseClient();

  // Recupera dal prodotto eventuali metadati di vestibilità/composizione/testo/categoria non passati esplicitamente
  let resolvedFit = (fit || '').trim();
  let resolvedComposition = (composition || '').trim();
  let resolvedTitle = (title || '').trim();
  let resolvedDescription = (description || '').trim();
  let resolvedRawText = (rawText || '').trim();
  let resolvedCategoryId = categoryId || '';
  let resolvedCategoryName = (categoryName || '').trim().toLowerCase();
  let resolvedGender = (gender || '').trim().toLowerCase();
  let resolvedModelCode = (modelCode || '').trim();

  if (!resolvedFit || !resolvedComposition || !resolvedTitle || !resolvedCategoryId || !resolvedCategoryName) {
    const { data: prodRow } = await supabase
      .from('products')
      .select('fit, composition, title, description, raw_text, model_code, category_id, categories(name, gender)')
      .eq('id', productId)
      .maybeSingle();

    if (prodRow) {
      resolvedFit = resolvedFit || (prodRow.fit || '').trim();
      resolvedComposition = resolvedComposition || (prodRow.composition || '').trim();
      resolvedTitle = resolvedTitle || (prodRow.title || '').trim();
      resolvedDescription = resolvedDescription || (prodRow.description || '').trim();
      resolvedRawText = resolvedRawText || (prodRow.raw_text || '').trim();
      resolvedCategoryId = resolvedCategoryId || prodRow.category_id || '';
      resolvedModelCode = resolvedModelCode || (prodRow.model_code || '').trim();
      if (!resolvedCategoryName && prodRow.categories?.name) {
        resolvedCategoryName = prodRow.categories.name.trim().toLowerCase();
      }
      if (!resolvedGender && prodRow.categories?.gender) {
        resolvedGender = prodRow.categories.gender.trim().toLowerCase();
      }
    }
  }

  let resolvedModelImageUrl = modelImageUrl;
  let resolvedModelId = preferredModelId || null;
  let resolvedModelName = '';
  let resolvedModelNotes = '';

  if (!resolvedModelImageUrl) {
    const poseInfo = await resolveVtonModelPose({
      categoryId: resolvedCategoryId,
      gender: resolvedGender,
      modelCode: resolvedModelCode,
      preferredModelId,
      excludeModelId,
    });
    if (!poseInfo?.modelImageUrl) {
      throw new Error('Nessun modello virtuale disponibile per questa categoria/genere');
    }
    resolvedModelImageUrl = poseInfo.modelImageUrl;
    resolvedModelId = poseInfo.modelId;
    resolvedModelName = poseInfo.modelName;
    resolvedModelNotes = poseInfo.modelNotes || '';
    resolvedCategoryName = resolvedCategoryName || poseInfo.categoryName || '';
  }

  // 1. Scarica il Flat-Lay front e la foto modello base su sfondo bianco
  const [imageResponse, modelResponse] = await Promise.all([
    fetch(garmentImageUrl),
    fetch(resolvedModelImageUrl),
  ]);
  if (!imageResponse.ok) {
    throw new Error(`Impossibile scaricare il flat-lay front per V-TON (HTTP ${imageResponse.status})`);
  }
  if (!modelResponse.ok) {
    throw new Error(`Impossibile scaricare la foto modello per V-TON (HTTP ${modelResponse.status})`);
  }
  const [imageArrayBuffer, modelArrayBuffer] = await Promise.all([
    imageResponse.arrayBuffer(),
    modelResponse.arrayBuffer(),
  ]);

  // Adatta i margini 3:4 al taglio della posa (busto tagliato in basso, gambe tagliate in alto o figura intera)
  const catHint = `${resolvedCategoryName} ${resolvedModelImageUrl.toLowerCase()}`;
  const isLowerBodyOnly = /\b(pants|pantalon[ei]?|skirt|gonn[ae]|shorts)\b|_pants_|_skirt_/.test(catHint);
  const isFullBody = /\b(completo|vestito|abit[oi]|tuta)\b|_completo_|_vestito_/.test(catHint);

  const paddingTop = isLowerBodyOnly ? '0.0' : '0.05';
  const paddingBottom = isLowerBodyOnly || isFullBody ? '0.04' : '0.0';

  const framingInstruction = isLowerBodyOnly
    ? 'Keep the exact lower-body framing from waist to shoes of the reference model photo.'
    : isFullBody
      ? 'Keep the exact full-body framing of the reference model photo.'
      : 'Keep the exact 3/4 upper-body framing (head to upper thighs, cropped at thighs, do not generate lower legs or shoes) of the reference model photo. If the garment is a jacket, blazer, cardigan, or open outerwear, pair it over a plain clean white crew-neck t-shirt with undershirt sleeves hidden inside the outer sleeves.';

  const fitDirective = buildVtonFitDirective({
    fit: resolvedFit,
    composition: resolvedComposition,
    title: resolvedTitle,
    description: resolvedDescription,
    rawText: resolvedRawText,
    categoryName: resolvedCategoryName,
    modelNotes: resolvedModelNotes,
  });

  const ecommerceVtonPrompt =
    'Authentic minimalist e-commerce catalog photograph on a plain pure white #FFFFFF background. ' +
    framingInstruction + ' ' +
    (fitDirective ? `${fitDirective} ` : '') +
    'Never show the garment interior back-neck brand label or tag when worn on the body (the inside neck tag is hidden behind the wearer). ' +
    'Soft diffused neutral natural daylight, flat even studio lighting without harsh shadows or warm color cast, ' +
    'realistic natural human skin and fabric texture, exact garment color, buttons, pockets and stitching, ' +
    'no studio backdrop or room, no props, no jewelry.';

  // 2. Chiamata Photoroom Virtual Try-On pura (senza scene/pose generative che inventano ambienti) + sfondo #FFFFFF
  let lastError = null;
  let resultImageBuffer = null;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const formData = new FormData();
      formData.append(
        'imageFile',
        new Blob([imageArrayBuffer], { type: 'image/jpeg' }),
        'garment_flatlay_front.jpg'
      );
      formData.append('virtualModel.mode', 'ai.auto');
      formData.append(
        'virtualModel.model.custom.imageFile',
        new Blob([modelArrayBuffer], { type: 'image/jpeg' }),
        'drestige_model_front.jpg'
      );
      formData.append('virtualModel.prompt', ecommerceVtonPrompt);
      formData.append('background.color', 'FFFFFF');
      formData.append('outputSize', '1200x1600');
      formData.append('paddingTop', paddingTop);
      formData.append('paddingBottom', paddingBottom);
      formData.append('paddingLeft', '0.08');
      formData.append('paddingRight', '0.08');
      formData.append('export.format', 'jpeg');

      const photoroomResponse = await fetch('https://image-api.photoroom.com/v2/edit', {
        method: 'POST',
        headers: {
          'x-api-key': process.env.PHOTOROOM_API_KEY,
        },
        body: formData,
      });

      if (!photoroomResponse.ok) {
        const contentType = photoroomResponse.headers.get('content-type') || '';
        let detail = `HTTP ${photoroomResponse.status}`;
        if (contentType.includes('application/json')) {
          const errData = await photoroomResponse.json();
          detail = errData.error || errData.message || JSON.stringify(errData);
        }
        const retryable = photoroomResponse.status === 429 || photoroomResponse.status >= 500;
        const err = new Error(`Photoroom V-TON (${angle}): ${detail}`);
        if (retryable && attempt < maxRetries) {
          lastError = err;
          await wait(2000 * attempt);
          continue;
        }
        throw err;
      }

      resultImageBuffer = await photoroomResponse.arrayBuffer();
      break;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        await wait(2000 * attempt);
        continue;
      }
      throw lastError;
    }
  }

  // 3. Upload su Supabase Storage
  const fileName = `${productId}_vton_${angle}_${Date.now()}.jpg`;
  const filePath = `${productId}/${fileName}`;

  const { error: uploadError } = await supabase.storage
    .from('product-images')
    .upload(filePath, resultImageBuffer, { contentType: 'image/jpeg' });

  if (uploadError) throw uploadError;

  const { data: { publicUrl } } = supabase.storage
    .from('product-images')
    .getPublicUrl(filePath);

  // Se richiesto replaceExisting, rimuove eventuali vecchi scatti vton_front solo dopo l'upload riuscito
  if (replaceExisting) {
    const { data: oldVtonImgs } = await supabase
      .from('product_images')
      .select('id, url')
      .eq('product_id', productId)
      .eq('type', 'processed')
      .eq('angle', angle);

    if (oldVtonImgs && oldVtonImgs.length > 0) {
      const oldPaths = oldVtonImgs
        .map((i) => {
          try {
            return i.url.split('/product-images/')[1];
          } catch {
            return null;
          }
        })
        .filter(Boolean);
      if (oldPaths.length > 0) {
        await supabase.storage.from('product-images').remove(oldPaths);
      }
      await supabase.from('product_images').delete().in('id', oldVtonImgs.map((i) => i.id));
    }
  }

  // 4. Salvataggio riga in public.product_images + aggiornamento vton_model_id sul prodotto
  const { data: insertedRow, error: dbError } = await supabase
    .from('product_images')
    .insert([{
      product_id: productId,
      url: publicUrl,
      type: 'processed',
      angle,
    }])
    .select('id, url, type, enabled, angle')
    .single();

  if (dbError) throw dbError;

  if (resolvedModelId) {
    await supabase
      .from('products')
      .update({ vton_model_id: resolvedModelId })
      .eq('id', productId);
  }

  return {
    success: true,
    id: insertedRow?.id,
    url: publicUrl,
    angle,
    modelId: resolvedModelId,
    modelName: resolvedModelName,
    image: insertedRow,
  };
}
