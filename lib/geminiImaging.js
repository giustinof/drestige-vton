import sharp from 'sharp';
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

export const GEMINI_ANALYZER_MODEL = 'gemini-2.5-flash';

export const GEMINI_IMAGE_MODELS = [
  {
    id: 'gemini-3-pro-image-preview',
    label: 'Gemini 3 Pro Image Preview (Massima qualità)',
    estCostEur: 0.12,
    badge: 'Max Qualità • ~0,12 €/foto',
  },
  {
    id: 'gemini-3.1-flash-image-preview',
    label: 'Gemini 3.1 Flash Image Preview',
    estCostEur: 0.04,
    badge: 'Flash 3.1 • ~0,04 €/foto',
  },
  {
    id: 'gemini-2.5-flash-image',
    label: 'Gemini 2.5 Flash Image (Nano Banana)',
    estCostEur: 0.036,
    badge: 'Economico • ~0,036 €/foto',
  },
];

function resolveGeminiApiKey(apiKey) {
  const cleanKey = (
    apiKey ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    ''
  ).trim();

  if (!cleanKey) {
    throw new Error(
      'GEMINI_API_KEY mancante. Inseriscila nel file .env (GEMINI_API_KEY=...) e riavvia il server.'
    );
  }
  return cleanKey;
}

async function fetchImageBuffer(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Impossibile scaricare immagine sorgente (HTTP ${res.status})`);
  }
  const contentType = res.headers.get('content-type') || 'image/jpeg';
  const arrayBuffer = await res.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuffer),
    mimeType: contentType.includes('png')
      ? 'image/png'
      : contentType.includes('webp')
        ? 'image/webp'
        : 'image/jpeg',
  };
}

function bufferToInlinePart(buffer, mimeType = 'image/jpeg') {
  return {
    inlineData: {
      mimeType,
      data: buffer.toString('base64'),
    },
  };
}

/**
 * Estrae in modo sicuro il JSON da una risposta `gemini-2.5-flash`, ignorando eventuali blocchi `thought`
 * (reasoning interno) e rimuovendo eventuali fence markdown ```json ... ```.
 */
export function parseGeminiJsonResponse(json) {
  const parts = json?.candidates?.[0]?.content?.parts || [];
  const nonThoughtTexts = parts
    .filter((p) => !p?.thought && typeof p?.text === 'string')
    .map((p) => p.text.trim())
    .filter(Boolean);

  let rawText =
    nonThoughtTexts[nonThoughtTexts.length - 1] ||
    parts.find((p) => typeof p?.text === 'string')?.text ||
    '';

  rawText = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const firstBrace = rawText.indexOf('{');
  const lastBrace = rawText.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    rawText = rawText.slice(firstBrace, lastBrace + 1);
  }

  return JSON.parse(rawText);
}

/**
 * Purifica lo sfondo esterno a BIANCO PURO #FFFFFF (RGB 255,255,255) ed elimina aloni/chiazze d'ombra grigie sul pavimento:
 * - Assorbe sia dominanti gialline/crema (#F5F3EA) sia ombre morbide acromatiche sul pavimento (senza tagliare a metà l'ombra lasciando chiazze!)
 * - Si ferma sui contorni netti del capo, delle righe chiare interne e delle suole/scarpe bianche grazie alla barriera di gradiente
 * - Applica una sfumatura morbida multi-anello (4px) per evitare qualsiasi scalino o isola grigia.
 */
export async function purifyWhiteBackgroundBuffer(inputBuffer, { forcePureWhite = true } = {}) {
  const { data, info } = await sharp(inputBuffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width, height, channels } = info;
  const totalPixels = width * height;

  const borderSamplesR = [];
  const borderSamplesG = [];
  const borderSamplesB = [];
  let totalBorderChecked = 0;
  let lightBorderCount = 0;

  const samplePixel = (x, y) => {
    totalBorderChecked++;
    const idx = (y * width + x) * channels;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const minC = Math.min(r, g, b);
    const maxC = Math.max(r, g, b);
    if (r >= 200 && g >= 195 && b >= 178 && maxC - minC <= 44) {
      lightBorderCount++;
      borderSamplesR.push(r);
      borderSamplesG.push(g);
      borderSamplesB.push(b);
    }
  };

  for (let x = 0; x < width; x += 2) {
    samplePixel(x, 0);
    samplePixel(x, 1);
    samplePixel(x, height - 1);
    samplePixel(x, height - 2);
  }
  for (let y = 0; y < height; y += 2) {
    samplePixel(0, y);
    samplePixel(1, y);
    samplePixel(width - 1, y);
    samplePixel(width - 2, y);
  }

  const lightBorderRatio = totalBorderChecked > 0 ? lightBorderCount / totalBorderChecked : 0;
  if (lightBorderRatio < 0.35 || borderSamplesR.length < 20) {
    const outJpg = await sharp(inputBuffer).jpeg({ quality: 95 }).toBuffer();
    return { buffer: outJpg, backgroundWasCleanWhiteish: false, lightBorderRatio };
  }

  if (!forcePureWhite) {
    const outJpg = await sharp(inputBuffer).jpeg({ quality: 95 }).toBuffer();
    return { buffer: outJpg, backgroundWasCleanWhiteish: true, lightBorderRatio };
  }

  borderSamplesR.sort((a, b) => a - b);
  borderSamplesG.sort((a, b) => a - b);
  borderSamplesB.sort((a, b) => a - b);
  const mid = Math.floor(borderSamplesR.length / 2);
  const bgR = borderSamplesR[mid];
  const bgG = borderSamplesG[mid];
  const bgB = borderSamplesB[mid];

  // Flood-Fill BFS dai 4 bordi: include sfondo bianco/crema + ombre morbide acromatiche sul pavimento (fino a L>=158 con salto morbido)
  const visited = new Uint8Array(totalPixels);
  const bgMask = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  let head = 0;
  let tail = 0;

  const isSeedCandidate = (pIdx) => {
    const idx = pIdx * channels;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const minC = Math.min(r, g, b);
    const maxC = Math.max(r, g, b);
    if (r >= 200 && g >= 195 && b >= 178 && maxC - minC <= 44) {
      const distToMedian = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
      if (distToMedian <= 52) return true;
    }
    // Ombra grigia morbida sul bordo inferiore del pavimento
    if (minC >= 165 && maxC - minC <= 18) return true;
    return false;
  };

  const tryEnqueueSeed = (x, y) => {
    const p = y * width + x;
    if (visited[p]) return;
    visited[p] = 1;
    if (isSeedCandidate(p)) {
      bgMask[p] = 1;
      queue[tail++] = p;
    }
  };

  for (let x = 0; x < width; x++) {
    tryEnqueueSeed(x, 0);
    tryEnqueueSeed(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    tryEnqueueSeed(0, y);
    tryEnqueueSeed(width - 1, y);
  }

  while (head < tail) {
    const cur = queue[head++];
    const curOff = cur * channels;
    const cr = data[curOff];
    const cg = data[curOff + 1];
    const cb = data[curOff + 2];

    const cx = cur % width;
    const cy = (cur - cx) / width;

    for (let dir = 0; dir < 4; dir++) {
      const nx = dir === 0 ? cx - 1 : dir === 1 ? cx + 1 : cx;
      const ny = dir === 2 ? cy - 1 : dir === 3 ? cy + 1 : cy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;

      const np = ny * width + nx;
      if (visited[np]) continue;

      const nOff = np * channels;
      const nr = data[nOff];
      const ng = data[nOff + 1];
      const nb = data[nOff + 2];
      const minC = Math.min(nr, ng, nb);
      const maxC = Math.max(nr, ng, nb);
      const chroma = maxC - minC;
      const stepDiff = Math.abs(nr - cr) + Math.abs(ng - cg) + Math.abs(nb - cb);
      const bgDiff = Math.abs(nr - bgR) + Math.abs(ng - bgG) + Math.abs(nb - bgB);

      // Caso A: sfondo chiaro/crema normale
      const isClearBg =
        nr >= 202 &&
        ng >= 196 &&
        nb >= 178 &&
        chroma <= 42 &&
        bgDiff <= 48 &&
        stepDiff <= 13;

      // Caso B: ombra morbida grigia sul pavimento o attorno all'orlo (acromatica e sfumata, non supera mai il bordo netto della suola/scarpa)
      const isSoftNeutralShadow =
        minC >= 156 &&
        chroma <= 18 &&
        stepDiff <= 8;

      visited[np] = 1;
      if (!isClearBg && !isSoftNeutralShadow) continue;

      bgMask[np] = 1;
      queue[tail++] = np;
    }
  }

  // Sfumatura progressiva a 3 anelli (distanza 1..3 px da bgMask) sui soli pixel grigi/neutri residui per zero chiazze!
  const distRing = new Uint8Array(totalPixels); // 0 = non toccato, 1 = bgMask, 2..4 = anelli feather
  let ringQueue = [];
  for (let p = 0; p < totalPixels; p++) {
    if (bgMask[p] === 1) {
      distRing[p] = 1;
    }
  }
  for (let p = 0; p < totalPixels; p++) {
    if (distRing[p] !== 1) continue;
    const cx = p % width;
    const cy = (p - cx) / width;
    if (cx > 0 && distRing[p - 1] === 0) { distRing[p - 1] = 2; ringQueue.push(p - 1); }
    if (cx < width - 1 && distRing[p + 1] === 0) { distRing[p + 1] = 2; ringQueue.push(p + 1); }
    if (cy > 0 && distRing[p - width] === 0) { distRing[p - width] = 2; ringQueue.push(p - width); }
    if (cy < height - 1 && distRing[p + width] === 0) { distRing[p + width] = 2; ringQueue.push(p + width); }
  }
  for (let ring = 3; ring <= 4; ring++) {
    const nextRing = [];
    for (let i = 0; i < ringQueue.length; i++) {
      const p = ringQueue[i];
      const cx = p % width;
      const cy = (p - cx) / width;
      if (cx > 0 && distRing[p - 1] === 0) { distRing[p - 1] = ring; nextRing.push(p - 1); }
      if (cx < width - 1 && distRing[p + 1] === 0) { distRing[p + 1] = ring; nextRing.push(p + 1); }
      if (cy > 0 && distRing[p - width] === 0) { distRing[p - width] = ring; nextRing.push(p - width); }
      if (cy < height - 1 && distRing[p + width] === 0) { distRing[p + width] = ring; nextRing.push(p + width); }
    }
    ringQueue = nextRing;
  }

  const ringAlphas = [0, 1.0, 0.72, 0.45, 0.22];
  for (let p = 0; p < totalPixels; p++) {
    const ring = distRing[p];
    if (ring === 0) continue;
    const off = p * channels;
    if (ring === 1) {
      data[off] = 255;
      data[off + 1] = 255;
      data[off + 2] = 255;
    } else {
      const r = data[off];
      const g = data[off + 1];
      const b = data[off + 2];
      const minC = Math.min(r, g, b);
      const maxC = Math.max(r, g, b);
      if (minC >= 160 && maxC - minC <= 26) {
        const alpha = ringAlphas[ring];
        data[off] = Math.round(r + (255 - r) * alpha);
        data[off + 1] = Math.round(g + (255 - g) * alpha);
        data[off + 2] = Math.round(b + (255 - b) * alpha);
      }
    }
  }

  const purifiedBuffer = await sharp(data, {
    raw: { width, height, channels },
  })
    .jpeg({ quality: 95, chromaSubsampling: '4:4:4' })
    .toBuffer();

  return {
    buffer: purifiedBuffer,
    backgroundWasCleanWhiteish: true,
    lightBorderRatio,
  };
}

/**
 * Pre-impagina la foto 9:16 del modello studio Drestige su una tela 3:4 (1200x1600) bianco puro #FFFFFF
 * SENZA deformare le proporzioni orizzontali ed eliminando le ombre grigie del pavimento sotto le scarpe.
 */
async function prepareModelCanvas3x4(modelBuffer, { isLowerBody = false, isFullBody = false } = {}) {
  const cleanedModel = await purifyWhiteBackgroundBuffer(modelBuffer, { forcePureWhite: true });
  const baseBuf = cleanedModel.buffer;

  const meta = await sharp(baseBuf).metadata();
  const srcW = meta.width || 900;
  const srcH = meta.height || 1600;

  const TARGET_W = 1200;
  const TARGET_H = 1600;

  const desiredH = isLowerBody
    ? Math.round(TARGET_H * 0.95)
    : isFullBody
      ? Math.round(TARGET_H * 0.91)
      : Math.round(TARGET_H * 0.94);

  const scale = Math.min(desiredH / srcH, (TARGET_W * 0.86) / srcW);
  const resizedW = Math.max(1, Math.round(srcW * scale));
  const resizedH = Math.max(1, Math.round(srcH * scale));

  const resizedModelBuf = await sharp(baseBuf)
    .resize(resizedW, resizedH, { fit: 'fill' })
    .toBuffer();

  const left = Math.round((TARGET_W - resizedW) / 2);
  const top = isLowerBody
    ? 0
    : isFullBody
      ? Math.round((TARGET_H - resizedH) / 2)
      : TARGET_H - resizedH;

  return await sharp({
    create: {
      width: TARGET_W,
      height: TARGET_H,
      channels: 3,
      background: { r: 255, g: 255, b: 255 },
    },
  })
    .composite([{ input: resizedModelBuf, left, top }])
    .jpeg({ quality: 95, chromaSubsampling: '4:4:4' })
    .toBuffer();
}

/**
 * Chiamata JSON veloce a `gemini-2.5-flash` (disabilita thinkingBudget per risposta istantanea e JSON pulito).
 */
async function callGeminiFlashJson({ apiKey, parts }) {
  const cleanKey = resolveGeminiApiKey(apiKey);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_ANALYZER_MODEL}:generateContent`;

  const sendReq = async (withThinkingZero) => {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cleanKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.2,
          ...(withThinkingZero ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
        },
      }),
    });
    const json = await res.json().catch(() => ({}));
    return { res, json };
  };

  let { res, json } = await sendReq(true);
  if (!res.ok && res.status === 400) {
    ({ res, json } = await sendReq(false));
  }
  if (!res.ok) {
    throw new Error(json?.error?.message || `HTTP ${res.status}`);
  }
  return parseGeminiJsonResponse(json);
}

/**
 * STADIO 1 (ECONOMICO ~0,0002 €): Pre-analisi visiva e semantica con `gemini-2.5-flash` per Flat-Lay / Scontorno.
 */
async function preAnalyzeForFlatLay({
  apiKey,
  rawPart,
  angle = 'front',
  productMeta = {},
  customPrompt = '',
  enabled = true,
}) {
  const startedAt = Date.now();
  if (!enabled) {
    return {
      summary_it: 'Pre-analisi disattivata dalle impostazioni.',
      garment_description_en: productMeta.title || productMeta.categoryName || 'fashion item',
      clutter_to_remove_en: 'hanger, clips, hooks, price tags, wall/table background, and hanging folds',
      geometric_pressing_plan_en:
        'Unclip from hanger, straighten curved/pinched waistband or shoulders into a taut horizontal line, iron out all 3D hanging folds and wrinkles, and align hems symmetrically flat on a 2D surface.',
      must_preserve_details_en: 'exact colors, print pattern, logos, patches, buttons, pockets, and stitching',
      angle_specific_rules_en:
        angle === 'back'
          ? 'Show authentic rear side only without adding front-only closures.'
          : 'Show authentic symmetrical front side.',
      lighting_and_color_fix_en: 'Neutralize warm indoor lighting cast to clean 5500K studio white balance with zero shadows.',
      analyzerDurationMs: 0,
      analyzerModel: 'disabled',
    };
  }

  const metaSummary = [
    productMeta.categoryName ? `Categoria: ${productMeta.categoryName}` : '',
    productMeta.gender ? `Genere: ${productMeta.gender}` : '',
    productMeta.brand ? `Brand: ${productMeta.brand}` : '',
    productMeta.commercialName ? `Modello: ${productMeta.commercialName}` : '',
    productMeta.title ? `Titolo: ${productMeta.title}` : '',
    productMeta.fit ? `Vestibilità: ${productMeta.fit}` : '',
    productMeta.composition ? `Composizione: ${productMeta.composition}` : '',
    productMeta.description ? `Descrizione: ${productMeta.description}` : '',
    customPrompt ? `INDICAZIONE PRIORITARIA OPERATORE: ${customPrompt}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const analyzerPrompt = `You are a technical fashion photography director preparing instructions for an AI flat-lay image generator.
Inspect this RAW warehouse photo (shot angle: "${angle.toUpperCase()}") and the product data below:
${metaSummary || 'No extra metadata'}

IMPORTANT FOR "${angle.toUpperCase()}" VIEW: Notice how the raw garment is currently hanging or crumpled (e.g. U-shaped sagging waistband from clip hangers, deep vertical hanging folds, uneven crooked leg/sleeve hems). We MUST NOT merely cut out the crumpled hanging shape — we must physically un-hang, steam-iron flat, straighten the waistband/shoulders horizontally, and arrange it symmetrically!

Output ONLY valid JSON with these exact keys:
{
  "summary_it": "Breve sintesi in italiano (1-2 frasi) di cosa hai rilevato sul capo (${angle}), quali pieghe/grucce raddrizzare e quali dettagli/loghi preservare",
  "garment_description_en": "Precise English description of the exact garment type, cut, fabric texture, and exact colors/print",
  "clutter_to_remove_en": "Exact list of non-garment items to delete (e.g. plastic clip hanger, metal hook, price tag string, beige wall, shadows)",
  "geometric_pressing_plan_en": "Specific physical reshaping instructions to convert THIS hanging/wrinkled ${angle} garment into a crisp, steam-ironed, flat 2D tabletop layout (e.g. 'Eliminate the U-shaped sag at the top waistband caused by the two hanger clips and make the elastic waistband straight and horizontal; iron out all deep vertical hanging folds across the seat and legs; align left and right leg openings symmetrically flat and even')",
  "must_preserve_details_en": "Exact micro-details on THIS ${angle} side that MUST be sharp, legible, and 100% faithful (e.g. exact brand text/spelling on waist patch or chest embroidery, button count, drawstring, stripes, pockets)",
  "angle_specific_rules_en": "Rules for '${angle}' side of THIS specific garment (e.g. for shorts back: keep rear waist logo patch and rear seat seam, no front drawstring cord; for shirt/jacket back: plain rear collar and back panel, no front buttons)",
  "lighting_and_color_fix_en": "How to neutralize any warm yellow indoor cast while keeping true fabric colors and 100% ZERO drop/contact shadows on #FFFFFF white"
}`;

  try {
    const parsed = await callGeminiFlashJson({
      apiKey,
      parts: [rawPart, { text: analyzerPrompt }],
    });
    return {
      ...parsed,
      analyzerDurationMs: Date.now() - startedAt,
      analyzerModel: GEMINI_ANALYZER_MODEL,
    };
  } catch (err) {
    console.warn('[Gemini Pre-Analyzer FlatLay] Fallback:', err.message);
    return {
      summary_it: 'Analisi geometrica standard applicata.',
      garment_description_en: productMeta.title || productMeta.categoryName || 'fashion garment',
      clutter_to_remove_en: 'hanger, clips, wall, table, background shadows, and price tags',
      geometric_pressing_plan_en:
        'Unclip from hanger, straighten any sagging U-shaped waistband or shoulder line into a taut horizontal line, steam-iron out all 3D hanging folds and creases, and align both sides and hems flat and symmetrical.',
      must_preserve_details_en: 'exact color, print pattern, stitching, buttons, patches, pockets, and sharp legible logos',
      angle_specific_rules_en:
        angle === 'back'
          ? 'Show authentic rear side features only; do not add front-only closures.'
          : 'Clean symmetrical front view of the garment.',
      lighting_and_color_fix_en: 'Neutralize indoor warm yellow cast to clean 5500K daylight with zero drop shadows.',
      analyzerDurationMs: Date.now() - startedAt,
      analyzerModel: GEMINI_ANALYZER_MODEL,
    };
  }
}

/**
 * STADIO 1 V-TON (ECONOMICO ~0,0002 €): Pre-analisi comparativa Modello + Foto Originale Grezza Capo.
 */
async function preAnalyzeForVton({
  apiKey,
  modelPart,
  garmentPart,
  studioModelName = '',
  productMeta = {},
  customPrompt = '',
  enabled = true,
}) {
  const startedAt = Date.now();
  if (!enabled) {
    return {
      summary_it: 'Pre-analisi disattivata dalle impostazioni.',
      body_proportion_lock_en:
        'Keep the exact slim body width, waist width, leg thickness, and pixel coordinates of the person in Image 1 without any horizontal widening.',
      garment_drape_and_fit_en: productMeta.fit
        ? `Respect the "${productMeta.fit}" silhouette and natural length on the body.`
        : 'Natural true-to-size e-commerce fit matching the garment proportions.',
      details_and_styling_en:
        'Ignore any hanger/tags/wall in Image 2; preserve exact garment colors, prints, buttons, drawstrings, pockets, and sharp logos; hide any interior neck brand label.',
      analyzerDurationMs: 0,
      analyzerModel: 'disabled',
    };
  }

  const metaSummary = [
    studioModelName ? `Modello Studio: ${studioModelName}` : '',
    productMeta.modelNotes ? `Note fisiche modello: ${productMeta.modelNotes}` : '',
    productMeta.categoryName ? `Categoria: ${productMeta.categoryName}` : '',
    productMeta.brand ? `Brand: ${productMeta.brand}` : '',
    productMeta.commercialName ? `Nome Modello: ${productMeta.commercialName}` : '',
    productMeta.title ? `Titolo: ${productMeta.title}` : '',
    productMeta.fit ? `Vestibilità dichiarata: ${productMeta.fit}` : '',
    productMeta.composition ? `Composizione: ${productMeta.composition}` : '',
    productMeta.description ? `Descrizione: ${productMeta.description}` : '',
    customPrompt ? `INDICAZIONE PRIORITARIA OPERATORE: ${customPrompt}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const analyzerPrompt = `You are a senior e-commerce Virtual Try-On technical director.
- First image (IMAGE 1): target human studio model already framed on a 3:4 pure white (#FFFFFF) canvas.
- Second image (IMAGE 2): RAW ORIGINAL warehouse photo of the garment (may include a hanger, clips, price tag string, or colored wall — all non-garment clutter must be ignored!).
Product metadata:
${metaSummary || 'No extra metadata'}

Analyze both images together and output ONLY valid JSON with these exact keys:
{
  "summary_it": "Breve sintesi in italiano (1-2 frasi) su come il capo dalla foto originale verrà indossato rispettando il fisico del modello, la vestibilità e i dettagli/loghi",
  "body_proportion_lock_en": "Precise description of the model's exact slim/lean body proportions, limb thickness, waist width, thigh width, and framing in Image 1 that MUST NOT be widened, thickened, or rescaled",
  "garment_drape_and_fit_en": "Exact physical instructions on where the waistband/collar sits, exact hem length on the arms/torso/legs (e.g. mid-thigh above knee, waist-cropped, hip-length), and how loose or tailored the fabric drapes based on fit & composition",
  "details_and_styling_en": "Exact garment details from Image 2 to preserve sharply (pattern, drawstring, buttons, sleeve stripes, crisp legible logo/embroidery, pockets), ignoring any hanger/clips/price-tags/warm wall cast from Image 2, and reminder to NEVER show inside back-neck labels or cast floor shadows"
}`;

  try {
    const parsed = await callGeminiFlashJson({
      apiKey,
      parts: [modelPart, garmentPart, { text: analyzerPrompt }],
    });
    return {
      ...parsed,
      analyzerDurationMs: Date.now() - startedAt,
      analyzerModel: GEMINI_ANALYZER_MODEL,
    };
  } catch (err) {
    console.warn('[Gemini Pre-Analyzer VTON] Fallback:', err.message);
    return {
      summary_it: 'Analisi proporzioni modello + vestibilità da foto originale applicata.',
      body_proportion_lock_en:
        'Keep the exact slim body width, waist width, leg thickness, and pixel coordinates of the person in Image 1 without any horizontal widening.',
      garment_drape_and_fit_en: productMeta.fit
        ? `Respect the "${productMeta.fit}" silhouette and natural length on the body.`
        : 'Natural true-to-size e-commerce fit matching the garment proportions.',
      details_and_styling_en:
        'Ignore hanger, clips, price tags, and warehouse background in Image 2; preserve exact colors, prints, buttons, drawstrings, pockets, and sharp logos; hide any interior neck brand label.',
      analyzerDurationMs: Date.now() - startedAt,
      analyzerModel: GEMINI_ANALYZER_MODEL,
    };
  }
}

function extractImageFromGeminiResponse(json) {
  const candidates = json?.candidates || [];
  let modelText = '';

  for (const cand of candidates) {
    const parts = cand?.content?.parts || [];
    for (const part of parts) {
      if (part?.thought) continue;
      if (part?.text) {
        modelText += (modelText ? '\n' : '') + part.text;
      }
      const inline = part?.inlineData || part?.inline_data;
      if (inline?.data) {
        return {
          buffer: Buffer.from(inline.data, 'base64'),
          mimeType: inline.mimeType || inline.mime_type || 'image/png',
          text: modelText,
        };
      }
    }
  }

  const blockReason =
    json?.promptFeedback?.blockReason ||
    candidates[0]?.finishReason ||
    'Nessuna immagine restituita dal modello';
  throw new Error(
    `Gemini non ha restituito un'immagine (${blockReason})${modelText ? `: ${modelText.slice(0, 220)}` : ''}`
  );
}

async function callGeminiImageGenerate({ apiKey, model, parts, aspectRatio = '3:4' }) {
  const cleanKey = resolveGeminiApiKey(apiKey);
  const targetModel = (model || 'gemini-3-pro-image-preview').trim();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    targetModel
  )}:generateContent`;

  const startedAt = Date.now();

  const sendPayload = async (includeImageConfig) => {
    const payload = {
      contents: [{ role: 'user', parts }],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        ...(includeImageConfig && aspectRatio
          ? { imageConfig: { aspectRatio } }
          : {}),
      },
    };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cleanKey,
      },
      body: JSON.stringify(payload),
    });

    const json = await res.json().catch(() => ({}));
    return { res, json };
  };

  let { res, json } = await sendPayload(true);
  if (!res.ok && res.status === 400 && JSON.stringify(json).includes('imageConfig')) {
    ({ res, json } = await sendPayload(false));
  }

  if (!res.ok) {
    const errMsg =
      json?.error?.message ||
      json?.message ||
      `Errore Gemini API (HTTP ${res.status})`;
    throw new Error(errMsg);
  }

  const extracted = extractImageFromGeminiResponse(json);
  return {
    ...extracted,
    durationMs: Date.now() - startedAt,
    modelUsed: targetModel,
  };
}

/**
 * Core: genera il buffer JPEG finale per Flat-Lay (abbigliamento) o Scontorno (accessori/dettagli) con Gemini.
 */
export async function generateGeminiFlatLayOrCutoutBuffer({
  rawImageUrl,
  angle = 'front',
  mode = 'flatlay', // 'flatlay' | 'product-bg'
  productMeta = {},
  isAccessory = false,
  customPrompt = '',
  model = 'gemini-3-pro-image-preview',
  usePreAnalyzer = true,
  forcePureWhite = true,
  apiKey = '',
}) {
  const startedTotal = Date.now();
  const rawImg = await fetchImageBuffer(rawImageUrl);
  const rawPart = bufferToInlinePart(rawImg.buffer, rawImg.mimeType);

  const treatAsCutout = isAccessory || mode === 'product-bg';

  const analysis = await preAnalyzeForFlatLay({
    apiKey,
    rawPart,
    angle,
    productMeta,
    customPrompt,
    enabled: usePreAnalyzer,
  });

  const buildPrompt = (extraCutoutEmphasis = false) => {
    if (treatAsCutout) {
      return [
        customPrompt?.trim()
          ? `HIGHEST PRIORITY OPERATOR CORRECTION: ${customPrompt.trim()}`
          : '',
        'TASK: Create an ultra-clean luxury e-commerce isolated product photograph on a 100% PURE SOLID DIGITAL WHITE (#FFFFFF, RGB 255,255,255) background.',
        extraCutoutEmphasis
          ? 'CRITICAL OVERRIDE: Completely DELETE 100% of the surrounding wall, table, hands, and room background. Every pixel outside the product MUST be pure solid RGB(255,255,255) #FFFFFF white!'
          : '1. COMPLETE BACKGROUND & SHADOW REMOVAL: Delete 100% of the table, wall, hands, dust, and background. ZERO drop shadows, ZERO floor shadows, ZERO grey halos — pure floating #FFFFFF (RGB 255,255,255) white.',
        `2. PRODUCT IDENTIFIED: ${analysis.garment_description_en}`,
        `3. DETAILS & LOGOS TO PRESERVE SHARPLY: ${analysis.must_preserve_details_en}. Keep every logo, stitched letter, hardware, and texture razor-sharp and 100% faithful.`,
        `4. LIGHTING: ${analysis.lighting_and_color_fix_en} Centered neatly with 12-15% white padding on all sides.`,
      ]
        .filter(Boolean)
        .join('\n');
    }

    return [
      customPrompt?.trim()
        ? `HIGHEST PRIORITY OPERATOR CORRECTION (FOLLOW STRICTLY): ${customPrompt.trim()}`
        : '',
      `TASK: Transform this raw warehouse photo into a pressed, ironed, geometrically symmetrical luxury e-commerce 2D STUDIO FLAT-LAY (${angle.toUpperCase()} VIEW) on a 100% PURE SOLID DIGITAL WHITE (#FFFFFF, RGB 255,255,255) canvas.`,
      extraCutoutEmphasis
        ? 'CRITICAL OVERRIDE: Completely CUT OUT AND DELETE 100% of the original wall, table, and hanger background so every pixel outside the garment is pure solid RGB(255,255,255) #FFFFFF white!'
        : '1. COMPLETE BACKGROUND & HANGER DELETION: Completely delete 100% of the wall, table, hangers, clips, hooks, and price tag strings. Every pixel outside the garment MUST be pure solid #FFFFFF (RGB 255,255,255) white.',
      '2. MANDATORY 3D-TO-2D FLATTENING & STEAM-PRESSING (DO NOT JUST CUT OUT THE CRUMPLED HANGING SHAPE!):',
      `   - ${analysis.geometric_pressing_plan_en || 'Unclip and un-hang the garment, straighten any U-shaped sagging waistband or shoulders into a taut horizontal line, steam-iron out all 3D hanging folds, ripples, and bunching, and arrange left and right legs/sleeves/hems completely flat, even, and symmetrical on a horizontal tabletop.'}`,
      '   - Both Front and Back flat-lays must look equally crisp, ironed, flat, and neatly styled like a high-end luxury catalog (Farfetch / Mytheresa style).',
      `3. GARMENT & MICRO-DETAILS TO PRESERVE 100% SHARP & FAITHFUL: ${analysis.garment_description_en}. Preserve ${analysis.must_preserve_details_en} (keep brand logos, patches, embroidery, and weave razor-sharp).`,
      `4. ${angle.toUpperCase()}-SIDE AUTHENTICITY: ${analysis.angle_specific_rules_en}`,
      `5. ZERO SHADOWS & PURE WHITE BALANCE: ${analysis.lighting_and_color_fix_en} ZERO drop shadow, ZERO contact shadow, ZERO vignette around the garment edges. Leave clean 10-12% pure #FFFFFF margins on all 4 sides.`,
    ]
      .filter(Boolean)
      .join('\n');
  };

  let finalPrompt = buildPrompt(false);
  let generated = await callGeminiImageGenerate({
    apiKey,
    model,
    parts: [rawPart, { text: finalPrompt }],
    aspectRatio: '3:4',
  });

  let purified = await purifyWhiteBackgroundBuffer(generated.buffer, { forcePureWhite });

  let retriedCutout = false;
  if (!purified.backgroundWasCleanWhiteish) {
    retriedCutout = true;
    finalPrompt = buildPrompt(true);
    generated = await callGeminiImageGenerate({
      apiKey,
      model,
      parts: [rawPart, { text: finalPrompt }],
      aspectRatio: '3:4',
    });
    purified = await purifyWhiteBackgroundBuffer(generated.buffer, { forcePureWhite });
  }

  return {
    buffer: purified.buffer,
    durationMs: Date.now() - startedTotal,
    imageGenDurationMs: generated.durationMs,
    analyzerDurationMs: analysis.analyzerDurationMs,
    analysisSummary: analysis.summary_it,
    retriedCutout,
    modelUsed: generated.modelUsed,
    promptUsed: finalPrompt,
  };
}

/**
 * Core: genera il buffer JPEG finale per il Virtual Try-On su modello studio Drestige a partire dalla FOTO ORIGINALE GREZZA.
 */
export async function generateGeminiVtonBuffer({
  garmentImageUrl,
  modelImageUrl,
  studioModelName = '',
  productMeta = {},
  customPrompt = '',
  model = 'gemini-3-pro-image-preview',
  usePreAnalyzer = true,
  forcePureWhite = true,
  apiKey = '',
}) {
  const startedTotal = Date.now();
  const catHint = `${productMeta.categoryName || ''} ${modelImageUrl}`.toLowerCase();
  const isLowerBody = /\b(pants|pantalon[ei]?|skirt|gonn[ae]|shorts|costum[ei]|bermuda)\b|_pants_|_skirt_/.test(
    catHint
  );
  const isFullBody = /\b(completo|vestito|abit[oi]|tuta)\b|_completo_|_vestito_/.test(catHint);

  const [rawModelImg, garmentImg] = await Promise.all([
    fetchImageBuffer(modelImageUrl),
    fetchImageBuffer(garmentImageUrl),
  ]);

  const paddedModel3x4Buffer = await prepareModelCanvas3x4(rawModelImg.buffer, {
    isLowerBody,
    isFullBody,
  });

  const modelPart = bufferToInlinePart(paddedModel3x4Buffer, 'image/jpeg');
  const garmentPart = bufferToInlinePart(garmentImg.buffer, garmentImg.mimeType);

  const analysis = await preAnalyzeForVton({
    apiKey,
    modelPart,
    garmentPart,
    studioModelName,
    productMeta,
    customPrompt,
    enabled: usePreAnalyzer,
  });

  const framingLock = isLowerBody
    ? 'Keep the EXACT waist-to-shoes framing, exact camera distance, and exact white margins on the left, right, and bottom of IMAGE 1.'
    : isFullBody
      ? 'Keep the EXACT full-body head-to-shoes framing, camera distance, and white margins of IMAGE 1.'
      : 'Keep the EXACT 3/4 upper-body framing (cropped at thighs at the bottom edge) and exact white margins on the left, right, and top of IMAGE 1.';

  const vtonPrompt = [
    customPrompt?.trim()
      ? `HIGHEST PRIORITY OPERATOR CORRECTION (FOLLOW STRICTLY): ${customPrompt.trim()}\n`
      : '',
    'TASK: Ultra-realistic luxury e-commerce Virtual Try-On (in-place garment replacement on a locked 3:4 pure white #FFFFFF canvas).',
    '- IMAGE 1 is the target human studio model ALREADY positioned at the exact 3:4 output aspect ratio on a pure solid #FFFFFF white canvas.',
    '- IMAGE 2 is the ORIGINAL RAW PHOTO of the garment (it may show a hanger, plastic clips, price tag strings, or a colored warehouse wall — completely ignore all non-garment background/hangers/tags from IMAGE 2 and extract ONLY the garment!).',
    '',
    '1. NON-NEGOTIABLE BODY & PROPORTION LOCK:',
    `   - DO NOT WIDEN, THICKEN, BULK UP, ZOOM IN, OR RESCALE THE MODEL! ${analysis.body_proportion_lock_en}`,
    '   - Keep the model’s exact head size, shoulder width, chest/torso width, waist width, hip width, thigh width, calf width, gap between legs, arm position, hands, shoes, face, hair, and skin tone in the EXACT same pixel coordinates and scale as IMAGE 1.',
    `   - ${framingLock}`,
    '',
    '2. GARMENT FIT, DRAPE & SHARP DETAILS:',
    `   - ${analysis.garment_drape_and_fit_en}`,
    `   - ${analysis.details_and_styling_en}`,
    '   - Keep logos, patches, prints, drawstrings, and buttons razor-sharp and 100% accurate to IMAGE 2.',
    '   - NEVER display the garment’s interior back-neck brand tag on the model’s chest or undershirt.',
    '',
    '3. COMPLETELY SHADOWLESS PURE #FFFFFF BACKGROUND:',
    '   - Every single pixel outside the model’s body and shoes MUST be 100% solid pure digital white #FFFFFF (RGB 255, 255, 255).',
    '   - ZERO floor shadow, ZERO contact shadow under or beside the white sneakers/shoes, ZERO grey floor smudges, ZERO drop shadow behind the body, ZERO room/studio horizon.',
    '   - Neutral, soft, even 5500K e-commerce daylight matching IMAGE 1 (neutralize any warm yellow indoor cast from IMAGE 2).',
  ]
    .filter(Boolean)
    .join('\n');

  const generated = await callGeminiImageGenerate({
    apiKey,
    model,
    parts: [modelPart, garmentPart, { text: vtonPrompt }],
    aspectRatio: '3:4',
  });

  const purified = await purifyWhiteBackgroundBuffer(generated.buffer, { forcePureWhite });

  return {
    buffer: purified.buffer,
    durationMs: Date.now() - startedTotal,
    imageGenDurationMs: generated.durationMs,
    analyzerDurationMs: analysis.analyzerDurationMs,
    analysisSummary: analysis.summary_it,
    modelUsed: generated.modelUsed,
    studioModelName,
    promptUsed: vtonPrompt,
  };
}

/**
 * Test non distruttivo Flat-Lay per il Lab Gemini (salva solo in `gemini-lab/...` senza scrivere in `product_images`).
 */
export async function runGeminiFlatLayTest({
  productId,
  rawImageUrl,
  angle = 'front',
  productMeta = {},
  isAccessory = false,
  customPrompt = '',
  model = 'gemini-3-pro-image-preview',
  usePreAnalyzer = true,
  forcePureWhite = true,
  apiKey = '',
}) {
  const supabase = getSupabaseClient();
  const res = await generateGeminiFlatLayOrCutoutBuffer({
    rawImageUrl,
    angle,
    mode: isAccessory ? 'product-bg' : 'flatlay',
    productMeta,
    isAccessory,
    customPrompt,
    model,
    usePreAnalyzer,
    forcePureWhite,
    apiKey,
  });

  const filePath = `gemini-lab/${productId}_gemini_flatlay_${angle}_${Date.now()}.jpg`;
  const { error: upErr } = await supabase.storage
    .from('product-images')
    .upload(filePath, res.buffer, { contentType: 'image/jpeg', upsert: true });

  if (upErr) throw upErr;

  const {
    data: { publicUrl },
  } = supabase.storage.from('product-images').getPublicUrl(filePath);

  return {
    url: publicUrl,
    durationMs: res.durationMs,
    imageGenDurationMs: res.imageGenDurationMs,
    analyzerDurationMs: res.analyzerDurationMs,
    analysisSummary: res.analysisSummary,
    retriedCutout: res.retriedCutout,
    modelUsed: res.modelUsed,
    promptUsed: res.promptUsed,
    angle,
  };
}

/**
 * Test non distruttivo V-TON per il Lab Gemini (salva solo in `gemini-lab/...` senza scrivere in `product_images`).
 */
export async function runGeminiVtonTest({
  productId,
  garmentImageUrl,
  modelImageUrl,
  studioModelName = '',
  productMeta = {},
  customPrompt = '',
  model = 'gemini-3-pro-image-preview',
  usePreAnalyzer = true,
  forcePureWhite = true,
  apiKey = '',
}) {
  const supabase = getSupabaseClient();
  const res = await generateGeminiVtonBuffer({
    garmentImageUrl,
    modelImageUrl,
    studioModelName,
    productMeta,
    customPrompt,
    model,
    usePreAnalyzer,
    forcePureWhite,
    apiKey,
  });

  const filePath = `gemini-lab/${productId}_gemini_vton_${Date.now()}.jpg`;
  const { error: upErr } = await supabase.storage
    .from('product-images')
    .upload(filePath, res.buffer, { contentType: 'image/jpeg', upsert: true });

  if (upErr) throw upErr;

  const {
    data: { publicUrl },
  } = supabase.storage.from('product-images').getPublicUrl(filePath);

  return {
    url: publicUrl,
    durationMs: res.durationMs,
    imageGenDurationMs: res.imageGenDurationMs,
    analyzerDurationMs: res.analyzerDurationMs,
    analysisSummary: res.analysisSummary,
    modelUsed: res.modelUsed,
    studioModelName,
    promptUsed: res.promptUsed,
    angle: 'vton_front',
  };
}
