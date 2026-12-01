import OpenAI from 'openai';
import { normalizeFit } from './composition.js';

if (process.env.NODE_ENV === 'development') {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
}

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

/**
 * Identifica online il nome commerciale reale di un prodotto (es. "Nike Air Force 1 '07")
 * usando OpenAI Responses API + Live Web Search, verificando visivamente con la foto del capo/accessorio.
 */
export async function identifyProductOnline({
  ean = '',
  modelCode = '',
  variantCode = '',
  rawText = '',
  categoryName = '',
  tagUrl = '',
  productImageUrls = [],
}) {
  const cleanEan = (ean || '').replace(/\s+/g, '').trim();
  const cleanModel = (modelCode || '').trim();
  const cleanVariant = (variantCode || '').trim();
  const cleanRawText = (rawText || '').trim();
  const validImages = [
    tagUrl,
    ...(Array.isArray(productImageUrls) ? productImageUrls : []),
  ]
    .filter((u) => typeof u === 'string' && u.startsWith('http'))
    .slice(0, 3);

  if (!cleanEan && !cleanModel && !cleanRawText && validImages.length === 0) {
    return {
      brand: '',
      commercial_name: '',
      color_name: '',
      fit: '',
      key_features: [],
      confidence: 'low',
      source_url: '',
      notes: 'Dati insufficienti per la ricerca online',
    };
  }

  const promptText = `Sei un esperto di catalogazione moda e sneaker/luxury e-commerce.
Il tuo compito è trovare ONLINE il **Brand ufficiale**, il **Nome Commerciale esatto del modello** e la **Vestibilità / Calzata** (es. per codice Nike CW2288-111 -> brand: "Nike", commercial_name: "Air Force 1 '07", fit: "Calzata regolare"; per camicia Slim -> fit: "Slim fit"; per felpa ampia -> fit: "Oversize").

DATI DISPONIBILI DAL CARTELLINO:
- Codice Modello: ${cleanModel || 'non disponibile'}
- Codice Variante/Colore: ${cleanVariant || 'non disponibile'}
- EAN / Barcode: ${cleanEan || 'non disponibile'}
- Categoria: ${categoryName || 'non specificata'}
- Testo grezzo etichetta (OCR):
${cleanRawText ? cleanRawText.slice(0, 800) : 'non disponibile'}

STRATEGIA DI RICERCA WEB OBBLIGATORIA:
1. Usa lo strumento web_search per cercare prima l'EAN esatto (se presente e lungo 8-14 cifre).
2. Cerca il codice modello abbinato al brand ricavabile dall'etichetta/foto (es. "<brand> <model_code>", "<model_code>-<variant_code>", "<model_code> <variant_code>").
3. Se il codice modello da solo è troppo generico, combina testo del cartellino, brand e categoria/dettagli visivi visibili nelle foto allegate.
4. CONFRONTA SEMPRE i risultati trovati sul web con le immagini del prodotto allegate per essere sicuro che si tratti davvero dello stesso articolo (stesso brand, silhouette, categoria).
5. Estrai la **vestibilità ("fit")** cercando:
   - indicazioni esplicite nella scheda prodotto online (es. "Regular fit", "Slim fit", "Oversize", "Relaxed fit", "Boxy fit", "Sfiancata", "Cropped", "Taglio dritto", "Calzata regolare");
   - oppure diciture sul cartellino OCR (es. SLIM FIT, REGULAR FIT, RELAXED, OVERSIZE);
   - oppure, se si tratta di un capo d'abbigliamento e le foto allegate mostrano chiaramente il taglio (es. spalle scese ampie -> "Oversize", vita sciancrata -> "Slim fit", taglio classico dritto -> "Regular fit"), indicalo in modo sobrio. Per borse, cinture, occhiali o accessori privi di vestibilità restituisci "".
6. NON INVENTARE MAI un nome modello se non trovi riscontro reale: in caso di dubbio metti "confidence": "low" e "commercial_name": "".
7. In "commercial_name" inserisci SOLO il nome del modello commerciale (es. "Air Force 1 '07", "Gazelle Indoor", "Super-Star", "Megan 095"), SENZA ripetere il nome del brand (che va nel campo "brand") e SENZA inserire taglie o codici EAN.

Restituisci ESCLUSIVAMENTE un oggetto JSON valido (senza markdown né spiegazioni):
{
  "brand": "Nome ufficiale del brand (es. Nike, Golden Goose, Stone Island, Truzzi) o stringa vuota",
  "commercial_name": "Nome commerciale esatto del modello (es. Air Force 1 '07) o stringa vuota",
  "color_name": "Nome colore commerciale in italiano (es. Bianco, Nero, Verde Oliva) o stringa vuota",
  "fit": "Vestibilità/calzata (es. Regular fit, Slim fit, Oversize, Relaxed fit, Calzata regolare) o stringa vuota se non applicabile",
  "key_features": ["max 4 caratteristiche reali verificate utili per SEO"],
  "confidence": "high | medium | low",
  "source_url": "URL principale della fonte trovata (sito ufficiale, Farfetch, Zalando, StockX, boutique...) o stringa vuota",
  "notes": "Breve nota su come è stato trovato il match"
}`;

  const content = [
    { type: 'input_text', text: promptText },
    ...validImages.map((url) => ({
      type: 'input_image',
      image_url: url,
    })),
  ];

  const response = await openai.responses.create({
    model: 'gpt-4o-mini',
    tools: [{ type: 'web_search' }],
    input: [{ role: 'user', content }],
  });

  const rawOutput = (response.output_text || '').trim();
  const cleanJson = rawOutput.replace(/```json/gi, '').replace(/```/g, '').trim();

  let parsed;
  try {
    parsed = JSON.parse(cleanJson);
  } catch {
    const match = cleanJson.match(/\{[\s\S]*\}/);
    if (!match) {
      throw new Error('Risposta identificazione online non in formato JSON valido');
    }
    parsed = JSON.parse(match[0]);
  }

  // Fallback estrazione URL citato dalle annotations se source_url è vuoto
  let sourceUrl = typeof parsed.source_url === 'string' ? parsed.source_url.trim() : '';
  if (!sourceUrl && Array.isArray(response.output)) {
    for (const item of response.output) {
      if (Array.isArray(item.content)) {
        for (const part of item.content) {
          const urlCitation = part.annotations?.find((a) => a.type === 'url_citation' && a.url);
          if (urlCitation?.url) {
            sourceUrl = urlCitation.url;
            break;
          }
        }
      }
      if (sourceUrl) break;
    }
  }

  const confidence = ['high', 'medium', 'low'].includes(parsed.confidence)
    ? parsed.confidence
    : 'low';

  const brand = typeof parsed.brand === 'string' ? parsed.brand.trim() : '';
  let commercialName =
    typeof parsed.commercial_name === 'string' ? parsed.commercial_name.trim() : '';

  // Se il nome commerciale ripete il brand all'inizio, ripulisce la duplicazione
  if (brand && commercialName.toLowerCase().startsWith(brand.toLowerCase() + ' ')) {
    commercialName = commercialName.slice(brand.length).trim();
  }

  // Se confidenza bassa, non iniettiamo nomi dubbi
  if (confidence === 'low') {
    commercialName = '';
  }

  return {
    brand,
    commercial_name: commercialName,
    color_name: typeof parsed.color_name === 'string' ? parsed.color_name.trim() : '',
    fit: normalizeFit(parsed.fit || ''),
    key_features: Array.isArray(parsed.key_features)
      ? parsed.key_features.filter((f) => typeof f === 'string' && f.trim()).slice(0, 5)
      : [],
    confidence,
    source_url: sourceUrl,
    notes: typeof parsed.notes === 'string' ? parsed.notes.trim() : '',
  };
}
