import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { requireDevAuth } from '../../../../lib/auth';
import { withApiErrorLogging, attachRequestError } from '../../../../lib/errorLogger';
import { resolveVtonModelPose } from '../../../../lib/photoroom';
import {
  GEMINI_IMAGE_MODELS,
  runGeminiFlatLayTest,
  runGeminiVtonTest,
} from '../../../../lib/geminiImaging';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

function getSupabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

// GET /api/gemini-test: carica catalogo prodotti esistenti + modelli studio + stato API key server (riservato DEV-*)
export const GET = withApiErrorLogging('/api/gemini-test', async function GET(req) {
  const auth = requireDevAuth(req);
  if (!auth.authorized) return auth.response;

  try {
    const supabase = getSupabase();
    const { searchParams } = new URL(req.url);
    const search = (searchParams.get('q') || '').trim();

    let prodQuery = supabase
      .from('products')
      .select(
        'id, model_code, variant_code, ean, brand, commercial_name, title, description, fit, composition, made_in, category_id, vton_model_id, status, created_at, categories(id, name, gender, requires_model), product_images(id, url, type, angle, enabled)'
      )
      .order('created_at', { ascending: false })
      .limit(80);

    if (search) {
      prodQuery = prodQuery.or(
        `model_code.ilike.%${search}%,ean.ilike.%${search}%,brand.ilike.%${search}%,commercial_name.ilike.%${search}%,title.ilike.%${search}%`
      );
    }

    const [prodRes, modelsRes] = await Promise.all([
      prodQuery,
      supabase
        .from('ai_models')
        .select('*, ai_poses(id, model_id, category_id, angle, base_image_url)')
        .eq('is_active', true)
        .order('gender', { ascending: true })
        .order('name', { ascending: true }),
    ]);

    if (prodRes.error) throw prodRes.error;
    if (modelsRes.error) throw modelsRes.error;

    const productsWithPhotos = (prodRes.data || []).filter(
      (p) => Array.isArray(p.product_images) && p.product_images.length > 0
    );

    return NextResponse.json({
      hasServerApiKey: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
      geminiModels: GEMINI_IMAGE_MODELS,
      products: productsWithPhotos,
      studioModels: modelsRes.data || [],
    });
  } catch (err) {
    console.error('Errore GET /api/gemini-test:', err);
    attachRequestError(req, err);
    return NextResponse.json(
      { error: err.message || 'Errore caricamento dati Lab Gemini' },
      { status: 500 }
    );
  }
});

// POST /api/gemini-test: esegue test Flat-Lay, V-TON oppure applica facoltativamente il risultato al prodotto
export const POST = withApiErrorLogging('/api/gemini-test', async function POST(req) {
  const auth = requireDevAuth(req);
  if (!auth.authorized) return auth.response;

  let currentProductId = null;
  try {
    const supabase = getSupabase();
    const body = await req.json();
    const {
      action, // 'flatlay' | 'vton' | 'apply_to_product'
      productId,
      angle = 'front',
      sourceImageUrl = '',
      studioModelId = '',
      geminiModel = 'gemini-3-pro-image-preview',
      forcePureWhite = true,
      customPrompt = '',
      apiKey = '',
      generatedUrl = '',
    } = body || {};

    currentProductId = productId || null;

    if (!productId) {
      return NextResponse.json({ error: 'productId mancante' }, { status: 400 });
    }

    const { data: product, error: prodErr } = await supabase
      .from('products')
      .select(
        '*, categories(id, name, gender, requires_model), product_images(id, url, type, angle, enabled)'
      )
      .eq('id', productId)
      .single();

    if (prodErr || !product) {
      return NextResponse.json({ error: 'Prodotto non trovato' }, { status: 404 });
    }

    const isAccessory =
      product.categories?.gender?.toLowerCase() === 'unisex' ||
      product.categories?.requires_model === false;

    const productMeta = {
      categoryName: product.categories?.name || '',
      gender: product.categories?.gender || '',
      brand: product.brand || '',
      commercialName: product.commercial_name || '',
      title: product.title || '',
      description: product.description || '',
      fit: product.fit || '',
      composition: product.composition || '',
      madeIn: product.made_in || '',
    };

    if (action === 'flatlay') {
      const rawImg =
        sourceImageUrl ||
        product.product_images?.find((i) => i.type === 'raw_item' && i.angle === angle)?.url ||
        product.product_images?.find((i) => i.angle === angle)?.url;

      if (!rawImg) {
        return NextResponse.json(
          { error: `Nessuna foto sorgente trovata per l'angolo "${angle}"` },
          { status: 400 }
        );
      }

      const res = await runGeminiFlatLayTest({
        productId: product.id,
        rawImageUrl: rawImg,
        angle,
        productMeta,
        isAccessory,
        customPrompt,
        model: geminiModel,
        forcePureWhite: forcePureWhite !== false,
        apiKey,
      });

      return NextResponse.json({ success: true, ...res });
    }

    if (action === 'vton') {
      if (isAccessory) {
        return NextResponse.json(
          { error: 'Il Virtual Try-On su modello è previsto solo per i capi di abbigliamento.' },
          { status: 400 }
        );
      }

      // Il V-TON parte di default sempre dalla foto originale Fronte (raw_item)
      const garmentUrl =
        sourceImageUrl ||
        product.product_images?.find((i) => i.type === 'raw_item' && i.angle === 'front')?.url ||
        product.product_images?.find((i) => i.type === 'processed' && i.angle === 'front')?.url;

      if (!garmentUrl) {
        return NextResponse.json(
          { error: 'Nessuna immagine Fronte del capo disponibile per il V-TON.' },
          { status: 400 }
        );
      }

      const poseInfo = await resolveVtonModelPose({
        categoryId: product.category_id,
        gender: product.categories?.gender || '',
        modelCode: product.model_code || '',
        preferredModelId: studioModelId || product.vton_model_id || '',
      });

      if (!poseInfo?.modelImageUrl) {
        return NextResponse.json(
          { error: 'Nessuna posa modello disponibile per questa categoria/genere.' },
          { status: 400 }
        );
      }

      const res = await runGeminiVtonTest({
        productId: product.id,
        garmentImageUrl: garmentUrl,
        modelImageUrl: poseInfo.modelImageUrl,
        studioModelName: poseInfo.modelName || '',
        productMeta: {
          ...productMeta,
          modelNotes: poseInfo.modelNotes || '',
        },
        customPrompt,
        model: geminiModel,
        forcePureWhite: forcePureWhite !== false,
        apiKey,
      });

      return NextResponse.json({
        success: true,
        ...res,
        modelImageUrl: poseInfo.modelImageUrl,
      });
    }

    if (action === 'apply_to_product') {
      if (!generatedUrl || !angle) {
        return NextResponse.json(
          { error: 'URL generato o angolo mancante per il salvataggio' },
          { status: 400 }
        );
      }

      // Sostituisce solo la foto processed di quell'angolo sul prodotto (azione esplicita dell'utente DEV)
      await supabase
        .from('product_images')
        .delete()
        .eq('product_id', product.id)
        .eq('type', 'processed')
        .eq('angle', angle);

      const { data: inserted, error: insErr } = await supabase
        .from('product_images')
        .insert([
          {
            product_id: product.id,
            url: generatedUrl,
            type: 'processed',
            angle,
            enabled: true,
          },
        ])
        .select('id, url, type, angle, enabled')
        .single();

      if (insErr) throw insErr;

      return NextResponse.json({ success: true, image: inserted });
    }

    return NextResponse.json({ error: `Azione non valida: ${action}` }, { status: 400 });
  } catch (err) {
    console.error('Errore POST /api/gemini-test:', err);
    attachRequestError(req, err, { productId: currentProductId });
    return NextResponse.json(
      { error: err.message || 'Errore durante il test Gemini' },
      { status: 500 }
    );
  }
});
