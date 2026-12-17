import { createClient } from '@supabase/supabase-js';
import { normalizeComposition, normalizeMadeIn, normalizeFit } from './composition';
import { extractCompositionFromImageUrls } from './deepseekComposition';
import { lookupModelDefaults } from './modelCompositionLookup';
import { identifyProductOnline } from './productIdentification';
import { generateProductSeo } from './seoGeneration';
import { runPhotoroomImage, runPhotoroomVton } from './photoroom';
import { runProductAntiHallucinationCheck } from './qaController';
import { logAppError } from './errorLogger';

if (process.env.NODE_ENV === 'development') {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
}

function getSupabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

/**
 * Inserisce in modo idempotente le immagini grezze e accoda un job in public.processing_jobs.
 */
export async function enqueueProductJob(payload) {
  const supabase = getSupabase();
  const { productId, uploadedImages = [] } = payload;

  if (!productId) {
    throw new Error('productId obbligatorio per accodare il job');
  }

  // 1. Inserimento idempotente delle immagini grezze/cartellini
  if (Array.isArray(uploadedImages) && uploadedImages.length > 0) {
    const { data: existingImgs } = await supabase
      .from('product_images')
      .select('url')
      .eq('product_id', productId);

    const existingUrls = new Set((existingImgs || []).map((i) => i.url));
    const toInsert = uploadedImages
      .filter((img) => img?.url && !existingUrls.has(img.url))
      .map((img) => ({
        product_id: productId,
        url: img.url,
        type: img.type,
        angle: img.angle || 'none',
      }));

    if (toInsert.length > 0) {
      await supabase.from('product_images').insert(toInsert);
    }
  }

  // 2. Crea il job persistente nella coda
  const { data: job, error } = await supabase
    .from('processing_jobs')
    .insert([
      {
        product_id: productId,
        status: 'pending',
        attempts: 0,
        max_attempts: 3,
        payload,
        step_results: {},
        next_retry_at: new Date().toISOString(),
      },
    ])
    .select()
    .single();

  if (error) throw error;
  return job;
}

/**
 * Esegue un singolo job di elaborazione prodotto (idempotente: riprende solo gli step/foto mancanti).
 */
export async function executeProductJob(job) {
  const supabase = getSupabase();
  const nextAttempt = (job.attempts || 0) + 1;
  const nowIso = new Date().toISOString();

  await supabase
    .from('processing_jobs')
    .update({
      status: 'running',
      attempts: nextAttempt,
      started_at: nowIso,
      updated_at: nowIso,
    })
    .eq('id', job.id);

  await supabase
    .from('products')
    .update({ status: 'processing', processing_error: null })
    .eq('id', job.product_id);

  const stepResults = { ...(job.step_results || {}) };
  const errors = [];

  try {
    const { data: product, error: prodError } = await supabase
      .from('products')
      .select('*, categories(id, name, gender, requires_model), product_images(id, url, type, enabled, angle)')
      .eq('id', job.product_id)
      .single();

    if (prodError || !product) {
      throw new Error(`Prodotto ${job.product_id} non trovato`);
    }

    const payload = job.payload || {};
    const categoryName = payload.categoryName || product.categories?.name || '';
    const isAccessory =
      typeof payload.isAccessory === 'boolean'
        ? payload.isAccessory
        : product.categories?.gender?.toLowerCase() === 'unisex' ||
          product.categories?.requires_model === false;
    const modelCode = (payload.modelCode || product.model_code || '').trim();
    const variantCode = (payload.variantCode || product.variant_code || '').trim();
    const ean = (payload.ean || product.ean || '').trim();
    const rawText = (payload.rawText || product.raw_text || '').trim();

    const allImages = product.product_images || [];
    const tagUrl = allImages.find((i) => i.type === 'tag')?.url || '';
    const rawImages = allImages.filter((i) => i.type === 'raw_item');
    const compositionImages = allImages.filter((i) => i.type === 'composition_tag');
    const processedAngles = new Set(
      allImages.filter((i) => i.type === 'processed').map((i) => i.angle)
    );

    // --- BRANCH A: COMPOSIZIONE + DEFAULT MODELLO + MATCH ONLINE + SEO ---
    const seoBranch = async () => {
      if (stepResults.seo === 'ok' && product.title && product.description) {
        return;
      }

      try {
        let finalComposition = normalizeComposition(payload.composition || product.composition || '');
        let finalMadeIn = normalizeMadeIn(payload.madeIn || product.made_in || '');
        let finalFit = normalizeFit(payload.fit || product.fit || '');
        let finalBrand = (payload.brand || product.brand || '').trim();
        let finalCommercialName = (payload.commercialName || product.commercial_name || '').trim();
        let matchConfidence = (product.match_confidence || '').trim();
        let matchSourceUrl = (product.match_source_url || '').trim();
        let keyFeatures = [];
        let referenceTitle = '';
        let referenceDescription = '';

        // A1. DeepSeek sui cartellini composizione (se presenti e dati mancanti)
        if (compositionImages.length > 0 && (!finalComposition || !finalMadeIn)) {
          try {
            const extracted = await extractCompositionFromImageUrls(
              compositionImages.map((i) => i.url)
            );
            finalComposition = finalComposition || extracted.composition || '';
            finalMadeIn = finalMadeIn || extracted.made_in || '';
            stepResults.composition = 'ok';
          } catch (compErr) {
            console.error('[Queue Composizione] Errore DeepSeek:', compErr);
            stepResults.composition = `error: ${compErr.message}`;
          }
        }

        // A2. Lookup esteso dallo stesso model_code (eredita composizione, made_in, fit, brand, nome commerciale, testi base)
        if (modelCode) {
          try {
            const defaults = await lookupModelDefaults(supabase, modelCode, product.id);
            if (defaults) {
              finalComposition = finalComposition || defaults.composition || '';
              finalMadeIn = finalMadeIn || defaults.made_in || '';
              finalFit = finalFit || defaults.fit || '';
              finalBrand = finalBrand || defaults.brand || '';
              finalCommercialName = finalCommercialName || defaults.commercial_name || '';
              matchConfidence = matchConfidence || defaults.match_confidence || '';
              matchSourceUrl = matchSourceUrl || defaults.match_source_url || '';
              referenceTitle = defaults.reference_title || '';
              referenceDescription = defaults.reference_description || '';
            }
          } catch (lookupErr) {
            console.error('[Queue Lookup] Errore default modello:', lookupErr);
          }
        }

        // A3. Identificazione ONLINE del nome modello reale e vestibilità via Web Search (se mancanti)
        if ((!finalCommercialName || (!finalFit && !isAccessory)) && (modelCode || ean || rawText || rawImages.length > 0)) {
          try {
            const identified = await identifyProductOnline({
              ean,
              modelCode,
              variantCode,
              rawText,
              categoryName,
              tagUrl,
              productImageUrls: rawImages.map((i) => i.url),
            });

            if (identified.brand) finalBrand = finalBrand || identified.brand;
            if (identified.commercial_name && !finalCommercialName) {
              finalCommercialName = identified.commercial_name;
              matchConfidence = identified.confidence;
              matchSourceUrl = identified.source_url || matchSourceUrl;
            } else if (!matchConfidence) {
              matchConfidence = identified.confidence || 'low';
            }
            if (identified.fit && !finalFit) {
              finalFit = identified.fit;
            }
            keyFeatures = identified.key_features || [];
            stepResults.identify = finalCommercialName ? `ok (${finalCommercialName})` : 'no_match';
          } catch (idErr) {
            console.error('[Queue Identify] Errore match online:', idErr);
            stepResults.identify = `error: ${idErr.message}`;
          }
        }

        // Salva subito i metadati estratti prima di generare SEO
        const metaUpdate = {};
        if (finalComposition) metaUpdate.composition = finalComposition;
        if (finalMadeIn) metaUpdate.made_in = finalMadeIn;
        if (finalFit) metaUpdate.fit = finalFit;
        if (finalBrand) metaUpdate.brand = finalBrand;
        if (finalCommercialName) metaUpdate.commercial_name = finalCommercialName;
        if (matchConfidence) metaUpdate.match_confidence = matchConfidence;
        if (matchSourceUrl) metaUpdate.match_source_url = matchSourceUrl;

        if (Object.keys(metaUpdate).length > 0) {
          await supabase.from('products').update(metaUpdate).eq('id', product.id);
        }

        // A4. Generazione Titolo & Descrizione SEO (con deduzione visiva fallback della vestibilità)
        const seo = await generateProductSeo({
          modelCode,
          variantCode,
          categoryName,
          isAccessory,
          tagUrl,
          imageUrls: rawImages.map((r) => r.url),
          composition: finalComposition,
          madeIn: finalMadeIn,
          fit: finalFit,
          brand: finalBrand,
          commercialName: finalCommercialName,
          keyFeatures,
          referenceTitle,
          referenceDescription,
          model: 'gpt-4o-mini',
        });

        const seoUpdate = {
          title: seo.title,
          description: seo.description,
        };
        if (seo.fit && !finalFit) {
          finalFit = seo.fit;
          seoUpdate.fit = seo.fit;
        }

        resolvedFitForVton = finalFit || resolvedFitForVton;
        resolvedCompForVton = finalComposition || resolvedCompForVton;
        resolvedTitleForVton = seo.title || resolvedTitleForVton;
        resolvedDescForVton = seo.description || resolvedDescForVton;

        await supabase
          .from('products')
          .update(seoUpdate)
          .eq('id', product.id);

        stepResults.seo = 'ok';
      } catch (seoErr) {
        console.error('[Queue SEO] Errore:', seoErr);
        stepResults.seo = `error: ${seoErr.message}`;
        errors.push(`SEO: ${seoErr.message}`);
        await logAppError({
          source: 'pipelineRunner:seo',
          message: seoErr?.message || 'Errore generazione SEO in coda',
          error: seoErr,
          productId: product.id,
          metadata: { jobId: job.id, attempt: nextAttempt, modelCode },
        });
      }
    };

    let resolvedFitForVton = normalizeFit(payload.fit || product.fit || '');
    let resolvedCompForVton = normalizeComposition(payload.composition || product.composition || '');
    let resolvedTitleForVton = (product.title || '').trim();
    let resolvedDescForVton = (product.description || '').trim();
    // Il V-TON parte SEMPRE dalla foto originale (raw_item front), mai dal flat-lay
    const rawFrontUrl =
      rawImages.find((i) => i.angle === 'front')?.url ||
      allImages.find((i) => i.type === 'processed' && i.angle === 'front')?.url ||
      '';

    // --- FASE B1: GENERAZIONE FLAT-LAY (ABBIGLIAMENTO) E SCONTORNO (ACCESSORI / DETTAGLI) IN PARALLELO AL SEO ---
    const baseImagesFlow = async () => {
      const pendingRawImages = rawImages.filter((img) => !processedAngles.has(img.angle));

      await Promise.all(
        pendingRawImages.map(async (imgObj) => {
          const mode =
            !isAccessory && (imgObj.angle === 'front' || imgObj.angle === 'back')
              ? 'flatlay'
              : 'product-bg';
          try {
            await runPhotoroomImage({
              productId: product.id,
              garmentImageUrl: imgObj.url,
              angle: imgObj.angle || 'sconosciuto',
              mode,
            });
            stepResults[`img_${imgObj.angle}`] = 'ok';
          } catch (imgErr) {
            console.error(`[Queue Immagine ${imgObj.angle}] Errore:`, imgErr);
            stepResults[`img_${imgObj.angle}`] = `error: ${imgErr.message}`;
            errors.push(`Foto ${imgObj.angle}: ${imgErr.message}`);
            await logAppError({
              source: `pipelineRunner:image:${imgObj.angle}`,
              message: imgErr?.message || `Errore elaborazione foto ${imgObj.angle}`,
              error: imgErr,
              productId: product.id,
              metadata: { jobId: job.id, attempt: nextAttempt, mode, angle: imgObj.angle },
            });
          }
        })
      );
    };

    // Esegue SEO (che estrae anche vestibilità/composizione/descrizione) e Flat-Lay in parallelo
    await Promise.all([seoBranch(), baseImagesFlow()]);

    // --- FASE B2: VIRTUAL TRY-ON PARTENDO SEMPRE DALLA FOTO ORIGINALE FRONT + VESTIBILITÀ ---
    if (!isAccessory && rawFrontUrl && !processedAngles.has('vton_front')) {
      try {
        let preferredModelId = product.vton_model_id || '';
        if (!preferredModelId && modelCode) {
          try {
            const defs = await lookupModelDefaults(supabase, modelCode, product.id);
            if (defs?.vton_model_id) preferredModelId = defs.vton_model_id;
          } catch {}
        }

        const vtonRes = await runPhotoroomVton({
          productId: product.id,
          garmentImageUrl: rawFrontUrl,
          categoryId: product.category_id,
          categoryName,
          gender: product.categories?.gender || '',
          modelCode,
          preferredModelId,
          fit: resolvedFitForVton,
          composition: resolvedCompForVton,
          title: resolvedTitleForVton,
          description: resolvedDescForVton,
          rawText,
          angle: 'vton_front',
        });

        stepResults.img_vton_front = `ok${vtonRes.modelName ? ` (${vtonRes.modelName})` : ''}`;
      } catch (vtonErr) {
        console.error('[Queue V-TON front] Errore:', vtonErr);
        stepResults.img_vton_front = `error: ${vtonErr.message}`;
        errors.push(`V-TON front: ${vtonErr.message}`);
        await logAppError({
          source: 'pipelineRunner:vton_front',
          message: vtonErr?.message || 'Errore V-TON Photoroom in coda',
          error: vtonErr,
          productId: product.id,
          metadata: { jobId: job.id, attempt: nextAttempt, modelCode },
        });
      }
    }

    // --- FASE C: MEGA CONTROLLORE AUTOMATICO ANTI-ALLUCINAZIONI (QA GATE) ---
    if (errors.length === 0) {
      try {
        const qaRes = await runProductAntiHallucinationCheck({
          productId: product.id,
          allowImageAutoRetry: true,
          autoFixText: true,
        });
        stepResults.qa = `${qaRes.qa_status} (${qaRes.qa_score}/100)`;
      } catch (qaErr) {
        console.error('[Queue QA] Errore controllore anti-allucinazioni:', qaErr);
        stepResults.qa = `error: ${qaErr.message}`;
        await logAppError({
          source: 'pipelineRunner:qa',
          message: qaErr?.message || 'Errore controllore QA in coda',
          error: qaErr,
          productId: product.id,
          metadata: { jobId: job.id, attempt: nextAttempt },
        });
      }
    }

    const finishedIso = new Date().toISOString();
    if (errors.length === 0) {
      await supabase
        .from('processing_jobs')
        .update({
          status: 'completed',
          step_results: stepResults,
          last_error: null,
          completed_at: finishedIso,
          updated_at: finishedIso,
        })
        .eq('id', job.id);

      await supabase
        .from('products')
        .update({ status: 'completed', processing_error: null })
        .eq('id', product.id);

      return { success: true, status: 'completed', jobId: job.id, stepResults };
    }

    const hasMoreAttempts = nextAttempt < (job.max_attempts || 3);
    const backoffSeconds = [15, 60, 180][Math.min(nextAttempt - 1, 2)];
    const nextRetryAt = new Date(Date.now() + backoffSeconds * 1000).toISOString();
    const errorSummary = errors.join(' | ').slice(0, 800);

    await supabase
      .from('processing_jobs')
      .update({
        status: hasMoreAttempts ? 'pending' : 'failed',
        step_results: stepResults,
        last_error: errorSummary,
        next_retry_at: nextRetryAt,
        updated_at: finishedIso,
      })
      .eq('id', job.id);

    await supabase
      .from('products')
      .update({
        status: hasMoreAttempts ? 'processing' : 'draft',
        processing_error: errorSummary,
      })
      .eq('id', product.id);

    return {
      success: false,
      status: hasMoreAttempts ? 'pending' : 'failed',
      jobId: job.id,
      error: errorSummary,
      stepResults,
    };
  } catch (fatalErr) {
    const finishedIso = new Date().toISOString();
    const hasMoreAttempts = nextAttempt < (job.max_attempts || 3);
    const backoffSeconds = [15, 60, 180][Math.min(nextAttempt - 1, 2)];
    const errorMsg = fatalErr.message || 'Errore critico pipeline';

    await logAppError({
      level: 'fatal',
      source: 'pipelineRunner:fatal',
      message: errorMsg,
      error: fatalErr,
      productId: job.product_id,
      metadata: { jobId: job.id, attempt: nextAttempt },
    });

    await supabase
      .from('processing_jobs')
      .update({
        status: hasMoreAttempts ? 'pending' : 'failed',
        step_results: stepResults,
        last_error: errorMsg,
        next_retry_at: new Date(Date.now() + backoffSeconds * 1000).toISOString(),
        updated_at: finishedIso,
      })
      .eq('id', job.id);

    await supabase
      .from('products')
      .update({
        status: hasMoreAttempts ? 'processing' : 'draft',
        processing_error: errorMsg,
      })
      .eq('id', job.product_id);

    return { success: false, status: hasMoreAttempts ? 'pending' : 'failed', error: errorMsg };
  }
}

/**
 * Elabora job in sospeso / da ritentare (oppure ritenta uno specifico productId).
 */
export async function processDueJobs({ productId = null, force = false, limit = 5 } = {}) {
  const supabase = getSupabase();

  // Recupero automatico job bloccati in 'running' da oltre 3 minuti (timeout serverless)
  const staleThreshold = new Date(Date.now() - 3 * 60 * 1000).toISOString();
  await supabase
    .from('processing_jobs')
    .update({
      status: 'pending',
      next_retry_at: new Date().toISOString(),
      last_error: 'Timeout esecuzione precedente — riprogrammato automaticamente',
      updated_at: new Date().toISOString(),
    })
    .eq('status', 'running')
    .lt('started_at', staleThreshold);

  if (productId) {
    const { data: existingJobs } = await supabase
      .from('processing_jobs')
      .select('*')
      .eq('product_id', productId)
      .order('created_at', { ascending: false })
      .limit(1);

    let targetJob = existingJobs?.[0];
    if (!targetJob || (targetJob.status === 'completed' && force)) {
      targetJob = await enqueueProductJob({ productId, uploadedImages: [] });
    } else if (targetJob.status === 'failed' || force) {
      // Reset tentativi per retry manuale esplicito
      const { data: resetJob } = await supabase
        .from('processing_jobs')
        .update({
          status: 'pending',
          attempts: 0,
          next_retry_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', targetJob.id)
        .select()
        .single();
      targetJob = resetJob || targetJob;
    }

    const result = await executeProductJob(targetJob);
    return { processed: 1, results: [result] };
  }

  const { data: dueJobs } = await supabase
    .from('processing_jobs')
    .select('*')
    .eq('status', 'pending')
    .lte('next_retry_at', new Date().toISOString())
    .order('created_at', { ascending: true })
    .limit(limit);

  if (!dueJobs || dueJobs.length === 0) {
    return { processed: 0, results: [] };
  }

  const results = [];
  for (const job of dueJobs) {
    results.push(await executeProductJob(job));
  }

  return { processed: results.length, results };
}
