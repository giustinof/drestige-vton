import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { requireWorkerAuth, requireDevAuth } from '../../../../lib/auth';
import { cleanModelPhotoToWhiteBg } from '../../../../lib/photoroom';
import { withApiErrorLogging, attachRequestError } from '../../../../lib/errorLogger';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

function getSupabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

function slugify(str = '') {
  return (
    str
      .toString()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'model'
  );
}

export const GET = withApiErrorLogging('/api/models', async function GET(req) {
  const auth = requireWorkerAuth(req);
  if (!auth.authorized) return auth.response;

  try {
    const supabase = getSupabase();
    const [modelsRes, catsRes, usageRes] = await Promise.all([
      supabase
        .from('ai_models')
        .select('*, ai_poses(id, model_id, category_id, angle, base_image_url, created_at)')
        .order('gender', { ascending: true })
        .order('name', { ascending: true }),
      supabase
        .from('categories')
        .select('id, name, gender, requires_model')
        .eq('requires_model', true)
        .order('gender', { ascending: true })
        .order('name', { ascending: true }),
      supabase
        .from('products')
        .select('vton_model_id')
        .not('vton_model_id', 'is', null),
    ]);

    if (modelsRes.error) throw modelsRes.error;
    if (catsRes.error) throw catsRes.error;

    const usageCounts = {};
    for (const row of usageRes.data || []) {
      if (row.vton_model_id) {
        usageCounts[row.vton_model_id] = (usageCounts[row.vton_model_id] || 0) + 1;
      }
    }

    const enrichedModels = (modelsRes.data || []).map((m) => ({
      ...m,
      products_count: usageCounts[m.id] || 0,
    }));

    return NextResponse.json({
      models: enrichedModels,
      categories: catsRes.data || [],
    });
  } catch (err) {
    console.error('Errore GET /api/models:', err);
    attachRequestError(req, err);
    return NextResponse.json(
      { error: err.message || 'Errore lettura modelli' },
      { status: 500 }
    );
  }
});

export const POST = withApiErrorLogging('/api/models', async function POST(req) {
  const auth = requireDevAuth(req);
  if (!auth.authorized) return auth.response;

  try {
    const supabase = getSupabase();
    const contentType = req.headers.get('content-type') || '';

    let action = '';
    let fields = {};
    let uploadedFile = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      action = (formData.get('action') || '').toString();
      for (const [key, val] of formData.entries()) {
        if (key === 'file' && val && typeof val.arrayBuffer === 'function') {
          uploadedFile = val;
        } else {
          fields[key] = val?.toString() ?? '';
        }
      }
    } else {
      fields = await req.json();
      action = fields.action || '';
    }

    const uploadModelAsset = async (fileObj, prefixSlug, cleanWhiteBg) => {
      let arrayBuf = await fileObj.arrayBuffer();
      if (cleanWhiteBg) {
        arrayBuf = await cleanModelPhotoToWhiteBg(arrayBuf);
      }
      const fileName = `${prefixSlug}_${Date.now()}.jpg`;
      const { error: upErr } = await supabase.storage
        .from('model-assets')
        .upload(fileName, arrayBuf, { contentType: 'image/jpeg', upsert: true });
      if (upErr) throw upErr;

      const {
        data: { publicUrl },
      } = supabase.storage.from('model-assets').getPublicUrl(fileName);
      return publicUrl;
    };

    if (action === 'create_model') {
      const name = (fields.name || '').trim();
      const gender = (fields.gender || 'donna').trim().toLowerCase();
      const notes = (fields.notes || '').trim();
      const isActive = fields.is_active !== 'false' && fields.is_active !== false;
      const cleanWhiteBg = fields.clean_white_bg === 'true' || fields.clean_white_bg === true;
      const applyAllCats = fields.apply_all_categories === 'true' || fields.apply_all_categories === true;

      if (!name) {
        return NextResponse.json({ error: 'Inserisci il nome del modello' }, { status: 400 });
      }
      if (!['donna', 'uomo'].includes(gender)) {
        return NextResponse.json({ error: 'Genere non valido (donna o uomo)' }, { status: 400 });
      }

      let defaultImageUrl = (fields.default_image_url || '').trim() || null;
      if (uploadedFile) {
        defaultImageUrl = await uploadModelAsset(
          uploadedFile,
          `${slugify(name)}_default_front`,
          cleanWhiteBg
        );
      }

      const { data: createdModel, error: createErr } = await supabase
        .from('ai_models')
        .insert([
          {
            name,
            gender,
            notes: notes || null,
            is_active: isActive,
            default_image_url: defaultImageUrl,
          },
        ])
        .select('*')
        .single();

      if (createErr) throw createErr;

      let insertedPoses = [];
      if (defaultImageUrl && applyAllCats) {
        const { data: genderCats } = await supabase
          .from('categories')
          .select('id')
          .ilike('gender', gender)
          .eq('requires_model', true);

        if (genderCats && genderCats.length > 0) {
          const poseRows = genderCats.map((c) => ({
            model_id: createdModel.id,
            category_id: c.id,
            angle: 'front',
            base_image_url: defaultImageUrl,
          }));
          const { data: pData, error: pErr } = await supabase
            .from('ai_poses')
            .insert(poseRows)
            .select('*');
          if (!pErr && pData) insertedPoses = pData;
        }
      }

      return NextResponse.json({
        success: true,
        model: { ...createdModel, ai_poses: insertedPoses, products_count: 0 },
      });
    }

    if (action === 'update_model') {
      const modelId = (fields.modelId || '').trim();
      if (!modelId) {
        return NextResponse.json({ error: 'modelId mancante' }, { status: 400 });
      }

      const updates = {};
      if (typeof fields.name === 'string' && fields.name.trim()) {
        updates.name = fields.name.trim();
      }
      if (typeof fields.gender === 'string' && ['donna', 'uomo'].includes(fields.gender.trim().toLowerCase())) {
        updates.gender = fields.gender.trim().toLowerCase();
      }
      if (typeof fields.notes === 'string') {
        updates.notes = fields.notes.trim() || null;
      }
      if (typeof fields.is_active !== 'undefined') {
        updates.is_active = fields.is_active === 'true' || fields.is_active === true;
      }

      if (uploadedFile) {
        const cleanWhiteBg = fields.clean_white_bg === 'true' || fields.clean_white_bg === true;
        const modelSlug = slugify(updates.name || fields.modelName || 'model');
        updates.default_image_url = await uploadModelAsset(
          uploadedFile,
          `${modelSlug}_default_front`,
          cleanWhiteBg
        );
      } else if (fields.clear_default_image === 'true' || fields.clear_default_image === true) {
        updates.default_image_url = null;
      }

      const { data: updatedModel, error: updErr } = await supabase
        .from('ai_models')
        .update(updates)
        .eq('id', modelId)
        .select('*, ai_poses(id, model_id, category_id, angle, base_image_url, created_at)')
        .single();

      if (updErr) throw updErr;
      return NextResponse.json({ success: true, model: updatedModel });
    }

    if (action === 'delete_model') {
      const modelId = (fields.modelId || '').trim();
      if (!modelId) {
        return NextResponse.json({ error: 'modelId mancante' }, { status: 400 });
      }

      await supabase.from('ai_poses').delete().eq('model_id', modelId);
      const { error: delErr } = await supabase.from('ai_models').delete().eq('id', modelId);
      if (delErr) throw delErr;

      return NextResponse.json({ success: true });
    }

    if (action === 'upsert_pose') {
      const modelId = (fields.modelId || '').trim();
      const categoryId = (fields.categoryId || '').trim();
      const angle = (fields.angle || 'front').trim().toLowerCase();
      const cleanWhiteBg = fields.clean_white_bg === 'true' || fields.clean_white_bg === true;

      if (!modelId || !categoryId || !uploadedFile) {
        return NextResponse.json(
          { error: 'Parametri mancanti per caricamento posa (modelId, categoryId o file)' },
          { status: 400 }
        );
      }

      const modelSlug = slugify(fields.modelName || 'model');
      const catSlug = slugify(fields.categoryName || 'cat');
      const publicUrl = await uploadModelAsset(
        uploadedFile,
        `${modelSlug}_${catSlug}_${angle}`,
        cleanWhiteBg
      );

      // Rimuove eventuale posa precedente per la stessa tripla (model_id, category_id, angle)
      await supabase
        .from('ai_poses')
        .delete()
        .eq('model_id', modelId)
        .eq('category_id', categoryId)
        .eq('angle', angle);

      const { data: poseRow, error: poseErr } = await supabase
        .from('ai_poses')
        .insert([
          {
            model_id: modelId,
            category_id: categoryId,
            angle,
            base_image_url: publicUrl,
          },
        ])
        .select('*')
        .single();

      if (poseErr) throw poseErr;
      return NextResponse.json({ success: true, pose: poseRow });
    }

    if (action === 'delete_pose') {
      const poseId = (fields.poseId || '').trim();
      if (!poseId) {
        return NextResponse.json({ error: 'poseId mancante' }, { status: 400 });
      }

      const { error: delErr } = await supabase.from('ai_poses').delete().eq('id', poseId);
      if (delErr) throw delErr;
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: `Azione non riconosciuta: ${action}` }, { status: 400 });
  } catch (err) {
    console.error('Errore POST /api/models:', err);
    attachRequestError(req, err);
    return NextResponse.json(
      { error: err.message || 'Errore gestione modello' },
      { status: 500 }
    );
  }
});
