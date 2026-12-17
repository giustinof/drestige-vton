import { createClient } from '@supabase/supabase-js';

function getSupabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

const DEFAULT_SETTINGS = {
  id: 'global',
  image_provider: 'photoroom', // 'photoroom' | 'gemini'
  gemini_model: 'gemini-3-pro-image-preview',
  gemini_pre_analyzer: true,
};

let cachedSettings = null;
let cachedAt = 0;
const CACHE_TTL_MS = 4000;

export async function getAppSettings({ bypassCache = false } = {}) {
  if (!bypassCache && cachedSettings && Date.now() - cachedAt < CACHE_TTL_MS) {
    return cachedSettings;
  }

  try {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('app_settings')
      .select('*')
      .eq('id', 'global')
      .maybeSingle();

    if (error || !data) {
      return cachedSettings || DEFAULT_SETTINGS;
    }

    cachedSettings = {
      ...DEFAULT_SETTINGS,
      ...data,
    };
    cachedAt = Date.now();
    return cachedSettings;
  } catch {
    return cachedSettings || DEFAULT_SETTINGS;
  }
}

export async function updateAppSettings(partial = {}) {
  const supabase = getSupabase();
  const nextRow = {
    id: 'global',
    updated_at: new Date().toISOString(),
  };

  if (partial.image_provider && ['photoroom', 'gemini'].includes(partial.image_provider)) {
    nextRow.image_provider = partial.image_provider;
  }
  if (typeof partial.gemini_model === 'string' && partial.gemini_model.trim()) {
    nextRow.gemini_model = partial.gemini_model.trim();
  }
  if (typeof partial.gemini_pre_analyzer === 'boolean') {
    nextRow.gemini_pre_analyzer = partial.gemini_pre_analyzer;
  }

  const { data, error } = await supabase
    .from('app_settings')
    .upsert(nextRow, { onConflict: 'id' })
    .select('*')
    .single();

  if (error) throw error;

  cachedSettings = {
    ...DEFAULT_SETTINGS,
    ...data,
  };
  cachedAt = Date.now();
  return cachedSettings;
}
