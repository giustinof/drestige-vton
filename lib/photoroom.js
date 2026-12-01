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
  maxRetries = 2,
}) {
  if (!productId || !garmentImageUrl) {
    throw new Error('Parametri mancanti per Photoroom (productId o garmentImageUrl)');
  }

  const supabase = getSupabaseClient();

  // 1. Scarica lo scatto grezzo
  const imageResponse = await fetch(garmentImageUrl);
  if (!imageResponse.ok) {
    throw new Error(`Impossibile scaricare l'immagine originale (HTTP ${imageResponse.status})`);
  }
  const imageArrayBuffer = await imageResponse.arrayBuffer();

  // 2. Chiamata Photoroom con retry su errori transitori
  let lastError = null;
  let resultImageBuffer = null;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const formData = new FormData();
      formData.append('imageFile', new Blob([imageArrayBuffer], { type: 'image/jpeg' }), 'product.jpg');

      if (mode === 'flatlay') {
        formData.append('flatLay.mode', 'ai.auto');
        if (angle === 'back') {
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

  // 3. Upload su Supabase Storage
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

  // 4. Scrittura su public.product_images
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
    image: insertedRow,
  };
}
