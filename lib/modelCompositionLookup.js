import { normalizeComposition, normalizeMadeIn, normalizeFit } from './composition.js';

/**
 * Cerca su Supabase tutti i valori precompilabili dallo stesso model_code
 * (composizione, made_in, fit, categoria, stagione, brand, nome commerciale e testi base).
 */
export async function lookupModelDefaults(
  supabaseClient,
  modelCode,
  excludeProductId = null
) {
  const cleanCode = typeof modelCode === 'string' ? modelCode.trim() : '';
  if (!cleanCode) return null;

  const { data, error } = await supabaseClient.rpc('get_model_defaults_v3', {
    p_model_code: cleanCode,
    p_exclude_product_id: excludeProductId || null,
  });

  if (error) {
    console.error('Errore lookup default modello:', error);
    return null;
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return null;

  const composition = normalizeComposition(row.composition || '');
  const made_in = normalizeMadeIn(row.made_in || '');
  const fit = normalizeFit(row.fit || '');

  return {
    composition,
    made_in,
    fit,
    category_id: row.category_id || '',
    collection_id: row.collection_id || '',
    vton_model_id: row.vton_model_id || '',
    brand: (row.brand || '').trim(),
    commercial_name: (row.commercial_name || '').trim(),
    match_confidence: (row.match_confidence || '').trim(),
    match_source_url: (row.match_source_url || '').trim(),
    reference_title: (row.reference_title || '').trim(),
    reference_description: (row.reference_description || '').trim(),
    source_variant_code: (row.source_variant_code || '').trim(),
  };
}

/**
 * Verifica su Supabase se la coppia model_code + variant_code esiste già.
 */
export async function findDuplicateProduct(supabaseClient, modelCode, variantCode) {
  const cleanModel = typeof modelCode === 'string' ? modelCode.trim() : '';
  const cleanVariant = typeof variantCode === 'string' ? variantCode.trim() : '';
  if (!cleanModel || !cleanVariant) return null;

  const { data, error } = await supabaseClient.rpc('find_duplicate_product', {
    p_model_code: cleanModel,
    p_variant_code: cleanVariant,
  });

  if (error) {
    console.error('Errore controllo duplicato modello-variante:', error);
    return null;
  }

  const row = Array.isArray(data) ? data[0] : data;
  return row || null;
}

/**
 * Retrocompatibilità per lookup solo composizione / made_in.
 */
export async function lookupModelCompositionDefaults(
  supabaseClient,
  modelCode,
  excludeProductId = null
) {
  const defaults = await lookupModelDefaults(supabaseClient, modelCode, excludeProductId);
  if (!defaults || (!defaults.composition && !defaults.made_in)) return null;
  return {
    composition: defaults.composition,
    made_in: defaults.made_in,
    source_variant_code: defaults.source_variant_code,
  };
}
