import OpenAI from 'openai';
import { createClient } from '@supabase/supabase-js';
import {
  appendCompositionToDescription,
  normalizeComposition,
  normalizeMadeIn,
  normalizeFit,
  stripTrailingComposition,
} from './composition.js';
import { runPhotoroomImage, runPhotoroomVton } from './photoroom.js';

if (process.env.NODE_ENV === 'development') {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
}

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

function getSupabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

const MATERIAL_CONFLICT_RULES = [
  {
    claimRegex: /\b(?:100%\s*)?seta\b/i,
    allowedCompRegex: /\b(?:seta|silk)\b/i,
    label: 'seta',
  },
  {
    claimRegex: /\b(?:cashmere|cachemire|kashmir)\b/i,
    allowedCompRegex: /\b(?:cashmere|cachemire|kashmir)\b/i,
    label: 'cashmere',
  },
  {
    claimRegex: /\b(?:lana\s+vergine|merino|alpaca|mohair)\b/i,
    allowedCompRegex: /\b(?:lana|wool|merino|alpaca|mohair)\b/i,
    label: 'lana pregiata',
  },
  {
    claimRegex: /\bpuro\s+lino\b|\bin\s+lino\b/i,
    allowedCompRegex: /\b(?:lino|linen|flax)\b/i,
    label: 'lino',
  },
  {
    claimRegex: /\b(?:vera\s+pelle|100%\s*(?:pregiata\s+)?pelle|pelle\s+di\s+vitello|camoscio|nappa)\b/i,
    allowedCompRegex: /\b(?:pelle|cuoio|vitello|camoscio|nabuk|nappa|leather|suede|calf)\b/i,
    label: 'vera pelle',
  },
];

/**
 * Livello 1: Controlli deterministici istantanei su testo e metadati reali.
 */
export function runDeterministicChecks({
  title = '',
  proseBody = '',
  modelCode = '',
  ean = '',
  composition = '',
  madeIn = '',
  fit = '',
  isAccessory = false,
  rawImages = [],
  processedImages = [],
}) {
  const textIssues = [];
  const missingAngles = [];
  const fullText = `${title}\n${proseBody}`;

  // 1. Allucinazione "Made in Italy"
  const mentionsItalyOrigin =
    /\b(?:made\s+in\s+italy|(?:realizzat|confezionat|prodott|fabbricat)[oaie]\s+(?:interamente\s+|artigianalmente\s+)?in\s+italia|manifattura\s+italiana|artigianato\s+italiano)\b/i.test(
      fullText
    );
  const isConfirmedItaly = /\bital(?:ia|y)\b/i.test(madeIn || '');
  if (mentionsItalyOrigin && !isConfirmedItaly) {
    textIssues.push(
      madeIn
        ? `Allucinazione geografica: il testo cita produzione in Italia ma l'etichetta reale indica "${madeIn}".`
        : `Allucinazione geografica: il testo dichiara "in Italia" senza conferma dal Made in reale.`
    );
  }

  // 2. Contraddizioni materiali rispetto alla composizione reale
  if (composition) {
    for (const rule of MATERIAL_CONFLICT_RULES) {
      if (rule.claimRegex.test(fullText) && !rule.allowedCompRegex.test(composition)) {
        textIssues.push(
          `Contraddizione materiale: il testo menziona "${rule.label}" ma la composizione reale è "${composition}".`
        );
      }
    }
  }

  // 3. Contraddizione vestibilità
  if (fit) {
    const isOversizeFit = /\b(?:oversize|relaxed|ampia|boxy|loose)\b/i.test(fit);
    const isSlimFit = /\b(?:slim|skinny|aderente|sfiancat[ao])\b/i.test(fit);
    if (isOversizeFit && /\b(?:slim\s*fit|taglio\s+aderente|silhouette\s+aderente)\b/i.test(fullText)) {
      textIssues.push(`Contraddizione vestibilità: il testo parla di taglio slim/aderente ma la vestibilità è "${fit}".`);
    }
    if (isSlimFit && /\b(?:oversize|vestibilit[aà]\s+ampia)\b/i.test(fullText)) {
      textIssues.push(`Contraddizione vestibilità: il testo parla di linea oversize/ampia ma la vestibilità è "${fit}".`);
    }
  }

  // 4. Leak di EAN o codici numerici lunghi
  const cleanEan = (ean || '').replace(/\s+/g, '');
  if ((cleanEan.length >= 8 && fullText.includes(cleanEan)) || /\b\d{12,14}\b/.test(proseBody)) {
    textIssues.push('Presenza vietata di codice a barre (EAN) nel titolo o nella descrizione.');
  }

  // 5. Verifica chiusura obbligatoria "Modello <modelCode>."
  const cleanModel = (modelCode || '').trim();
  let modelEndingMismatch = false;
  if (cleanModel) {
    const escapedModel = cleanModel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const exactEndingRegex = new RegExp(`Modello\\s+${escapedModel}\\.?\\s*$`, 'i');
    if (!exactEndingRegex.test(proseBody.trim())) {
      modelEndingMismatch = true;
      textIssues.push(`Chiusura "Modello ${cleanModel}." mancante o alterata alla fine della descrizione.`);
    }
  }

  // 6. Completezza angoli fotografici elaborati (incluso vton_front per abbigliamento)
  const processedAngleSet = new Set(processedImages.map((i) => i.angle));
  for (const raw of rawImages) {
    if (raw.angle && !processedAngleSet.has(raw.angle)) {
      missingAngles.push(raw.angle);
    }
  }
  if (
    !isAccessory &&
    rawImages.some((r) => r.angle === 'front') &&
    !processedAngleSet.has('vton_front')
  ) {
    missingAngles.push('vton_front');
  }

  return {
    textIssues,
    modelEndingMismatch,
    missingAngles,
  };
}

/**
 * Ripara deterministicamente la chiusura "Modello <codice>." ed eventuali leak EAN sul corpo descrizione.
 */
function enforceDeterministicProseFixes(proseBody, modelCode, ean) {
  let cleaned = stripTrailingComposition(proseBody || '');
  const cleanEan = (ean || '').replace(/\s+/g, '');
  if (cleanEan.length >= 8) {
    cleaned = cleaned.split(cleanEan).join('').replace(/\s{2,}/g, ' ').trim();
  }
  cleaned = cleaned.replace(/\b\d{12,14}\b/g, '').replace(/\s{2,}/g, ' ').trim();

  const cleanModel = (modelCode || '').trim();
  if (cleanModel) {
    // Rimuove eventuali frasi finali "Modello XYZ." errate o duplicate
    cleaned = cleaned.replace(/\s*Modello\s+[A-Za-z0-9_./-]+\.?\s*$/i, '').trim();
    if (cleaned && !/[.!?]$/.test(cleaned)) {
      cleaned += '.';
    }
    cleaned = cleaned ? `${cleaned} Modello ${cleanModel}.` : `Modello ${cleanModel}.`;
  }

  return cleaned;
}

/**
 * Mega Controllore Automatico Anti-Allucinazioni (Foto AI + Testi SEO + Metadati).
 * - Confronta visivamente gli scatti originali (raw_item) con quelli generati dall'AI (processed)
 * - Verifica coerenza tra descrizione/titolo e capo reale, composizione, Made in e vestibilità
 * - Auto-corregge allucinazioni testuali e può rigenerare 1 volta automaticamente eventuali foto AI fallite
 */
export async function runProductAntiHallucinationCheck({
  productId,
  allowImageAutoRetry = true,
  autoFixText = true,
}) {
  const supabase = getSupabase();

  const { data: product, error: prodError } = await supabase
    .from('products')
    .select('*, categories(id, name, gender, requires_model), product_images(id, url, type, enabled, angle, created_at)')
    .eq('id', productId)
    .single();

  if (prodError || !product) {
    throw new Error(`Prodotto ${productId} non trovato per controllo QA`);
  }

  const isAccessory =
    product.categories?.gender?.toLowerCase() === 'unisex' ||
    product.categories?.requires_model === false;
  const categoryName = product.categories?.name || '';
  const modelCode = (product.model_code || '').trim();
  const ean = (product.ean || '').trim();
  const brand = (product.brand || '').trim();
  const commercialName = (product.commercial_name || '').trim();
  const composition = normalizeComposition(product.composition || '');
  const madeIn = normalizeMadeIn(product.made_in || '');
  let fit = normalizeFit(product.fit || '');

  let allImages = product.product_images || [];
  const rawImages = allImages.filter((i) => i.type === 'raw_item');
  let processedImages = allImages.filter((i) => i.type === 'processed');

  const currentTitle = (product.title || '').trim();
  const currentProseBody = stripTrailingComposition(product.description || '');

  // --- LIVELLO 1: CONTROLLI DETERMINISTICI ---
  const det = runDeterministicChecks({
    title: currentTitle,
    proseBody: currentProseBody,
    modelCode,
    ean,
    composition,
    madeIn,
    fit,
    isAccessory,
    rawImages,
    processedImages,
  });

  const autoFixes = [];
  let imageChecks = [];
  let visionTextIssues = [];
  let visionSummary = '';
  let visionScore = 95;
  let correctedTitle = '';
  let correctedProse = '';

  // Costruiamo le coppie (riferimento <-> processed) per l'ispezione visiva comparativa (incluso vton_front)
  const pairedAngles = [];
  const vtonFrontProc = processedImages.find((i) => i.angle === 'vton_front');
  const frontFlatProc = processedImages.find((i) => i.angle === 'front');
  const frontRaw = rawImages.find((i) => i.angle === 'front');
  if (vtonFrontProc && (frontFlatProc || frontRaw)) {
    pairedAngles.push({
      angle: 'vton_front',
      raw: frontFlatProc || frontRaw,
      proc: vtonFrontProc,
    });
  }

  const priorityAngles = ['front', 'back', 'side', 'detail_1', 'top', 'detail'];
  for (const angle of priorityAngles) {
    const raw = rawImages.find((i) => i.angle === angle);
    const proc = processedImages.find((i) => i.angle === angle);
    if (raw && proc && pairedAngles.length < 3) {
      pairedAngles.push({ angle, raw, proc });
    }
  }
  // Aggiunge eventuali altri angoli non standard fino a max 3 coppie
  if (pairedAngles.length < 3) {
    for (const proc of processedImages) {
      if (pairedAngles.length >= 3) break;
      if (pairedAngles.some((p) => p.angle === proc.angle)) continue;
      const raw = rawImages.find((i) => i.angle === proc.angle);
      if (raw) pairedAngles.push({ angle: proc.angle, raw, proc });
    }
  }

  // --- LIVELLO 2: ISPEZIONE MULTIMODALE VISION (ORIGINALE vs AI + TESTO vs REALTÀ) ---
  if (pairedAngles.length > 0 || rawImages.length > 0) {
    try {
      const visionContent = [
        {
          type: 'text',
          text: `Sei un Ispettore di Controllo Qualità (QA) e Anti-Allucinazioni per un catalogo e-commerce moda di lusso.
Devi confrontare con rigore forense:
A) Ogni foto [ORIGINALE] scattata in magazzino contro la relativa foto [ELABORATA AI] per lo stesso angolo.
B) Il Titolo SEO e la Descrizione generati contro ciò che è REALMENTE visibile nelle foto originali e nei metadati certificati.

METADATI REALI CERTIFICATI:
- Categoria: ${categoryName || 'N/D'} (${isAccessory ? 'Accessorio' : 'Abbigliamento'})
- Codice Modello: ${modelCode || 'N/D'}
- Brand noto: ${brand || 'da verificare su foto'}
- Nome Modello noto: ${commercialName || 'N/D'}
- Vestibilità attuale: ${fit || 'non ancora impostata'}
- Composizione reale certificata: ${composition || 'non specificata'}
- Made in reale certificato: ${madeIn || 'non specificato'}

TESTO ATTUALE DA VERIFICARE:
- Titolo: ${currentTitle || '(vuoto)'}
- Corpo Descrizione: ${currentProseBody || '(vuoto)'}
${det.textIssues.length > 0 ? `\nANOMALIE GIÀ RILEVATE DAL FILTRO STATICO (DA CORREGGERE OBBLIGATORIAMENTE):\n- ${det.textIssues.join('\n- ')}` : ''}

COSA DEVI CONTROLLARE SULLE FOTO ("image_checks"):
Per ciascuna coppia di angolo fornita (${pairedAngles.map((p) => p.angle).join(', ') || 'nessuna coppia'}):
1. Allucinazione colletto/scollo sul retro ("back"): la foto AI del retro ha inventato uno scollo anteriore, bottoni frontali o un'etichetta al collo che NON c'erano nella foto originale del retro? -> status: "failed".
2. Alterazione colore o pattern: il colore o la fantasia sono cambiati sensibilmente rispetto alla foto originale? -> "warning" (lieve) o "failed" (grave).
3. Deformazione loghi/dettagli/stampe: loghi cancellati/storpiati, tasche o bottoni inventati o spariti? -> "warning" o "failed".
4. Tagli o artefatti scontorno: maniche/bordi/tracolla amputati, mani o grucce rimaste visibili? -> "failed".
5. Virtual Try-On ("vton_front"): lo sfondo DEVE essere bianco puro da e-commerce con luce neutra naturale (se compaiono stanze, strade, ombre pesanti o sfondi d'ambiente -> "failed"), NON deve mai apparire l'etichetta interna del collo incollata sul petto/maglietta del modello (-> "failed"), e il capo indossato deve rispettare bottoni, tasche e taglio del flat-lay originale.
Se la foto AI è fedele e pulita -> status: "passed".

COSA DEVI CONTROLLARE SUL TESTO ("text_issues", "has_text_hallucination"):
1. Dettagli inventati: il testo nomina tasche, bottoni, zip, cappucci, fiocchi, cinturini, tacchi o loghi che NON esistono nelle foto originali?
2. Falsi geografici o materiali: dichiara "in Italia" senza che Made in sia Italy, oppure inventa materiali (seta, pelle, cashmere, madreperla, cuoio) non confermati dalla composizione reale?
3. Colore o categoria errati rispetto alla foto originale?
Se trovi QUALSIASI allucinazione testuale (o se ci sono anomalie del filtro statico sopra), imposta "has_text_hallucination": true e fornisci "corrected_title" e "corrected_description" (testo elegante, 100% fedele al vero, concluso con "Modello ${modelCode}." e SENZA righe finali Vestibilità/Composizione/Made in).

VESTIBILITÀ ("verified_fit"):
- Se è abbigliamento/calzatura e la vestibilità attuale è vuota (o palesemente opposta alla foto), indica la vestibilità reale deducibile dal taglio ("Regular fit", "Slim fit", "Oversize", "Relaxed fit", "Cropped", "Sfiancata", "Calzata regolare"). Per borse/cinture/accessori senza vestibilità restituisci "".

Restituisci SOLO JSON valido:
{
  "score": 0-100,
  "summary": "Breve verdetto in italiano (1 frase)",
  "image_checks": [
    { "angle": "front", "status": "passed | warning | failed", "issues": ["eventuale problema preciso in italiano"] }
  ],
  "text_issues": ["eventuali allucinazioni testuali rilevate"],
  "has_text_hallucination": true | false,
  "corrected_title": "titolo corretto se has_text_hallucination=true, altrimenti stringa vuota",
  "corrected_description": "corpo descrizione corretto terminante con Modello ${modelCode}. se has_text_hallucination=true, altrimenti stringa vuota",
  "verified_fit": "vestibilità confermata/dedotta o stringa vuota"
}`,
        },
      ];

      if (pairedAngles.length > 0) {
        for (const pair of pairedAngles) {
          visionContent.push({
            type: 'text',
            text: `Coppia angolo "${pair.angle}": prima [ORIGINALE ${pair.angle}], poi [ELABORATA AI ${pair.angle}]:`,
          });
          visionContent.push({ type: 'image_url', image_url: { url: pair.raw.url } });
          visionContent.push({ type: 'image_url', image_url: { url: pair.proc.url } });
        }
      } else {
        for (const raw of rawImages.slice(0, 2)) {
          visionContent.push({ type: 'image_url', image_url: { url: raw.url } });
        }
      }

      const response = await openai.chat.completions.create({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: visionContent }],
        response_format: { type: 'json_object' },
        max_tokens: 800,
        temperature: 0.2,
      });

      const audit = JSON.parse(response.choices[0].message.content);
      visionScore = typeof audit.score === 'number' ? Math.max(0, Math.min(100, Math.round(audit.score))) : 90;
      visionSummary = typeof audit.summary === 'string' ? audit.summary.trim() : '';
      imageChecks = Array.isArray(audit.image_checks) ? audit.image_checks : [];
      visionTextIssues = Array.isArray(audit.text_issues) ? audit.text_issues.filter(Boolean) : [];

      if (audit.has_text_hallucination || det.textIssues.length > 0) {
        correctedTitle = typeof audit.corrected_title === 'string' ? audit.corrected_title.trim() : '';
        correctedProse = typeof audit.corrected_description === 'string' ? audit.corrected_description.trim() : '';
      }

      if (!fit && !isAccessory && audit.verified_fit) {
        const inferred = normalizeFit(audit.verified_fit);
        if (inferred) {
          fit = inferred;
          autoFixes.push(`Vestibilità estratta dall'analisi visiva del capo: "${fit}".`);
        }
      }
    } catch (visionErr) {
      console.error('[QA Controller] Errore Vision Audit:', visionErr);
      visionSummary = 'Controllo deterministico eseguito (ispezione visiva AI non disponibile temporaneamente).';
    }
  }

  // --- LIVELLO 3A: AUTO-RETRY INTELLIGENTE SULLE FOTO FALLITE (FLAT-LAY, SCONTORNO E V-TON) ---
  if (allowImageAutoRetry) {
    // Ordina in modo che 'front' venga rigenerato prima di 'vton_front' (così vton_front usa il nuovo Flat-Lay front)
    const failedChecks = imageChecks
      .filter((c) => c.status === 'failed' && c.angle)
      .sort((a, b) => (a.angle === 'vton_front' ? 1 : b.angle === 'vton_front' ? -1 : 0));

    for (const failedCheck of failedChecks) {
      if (failedCheck.angle === 'vton_front' && !isAccessory) {
        const frontSource =
          processedImages.find((p) => p.angle === 'front')?.url ||
          rawImages.find((r) => r.angle === 'front')?.url;
        if (!frontSource) continue;

        try {
          const regenVton = await runPhotoroomVton({
            productId: product.id,
            garmentImageUrl: frontSource,
            categoryId: product.category_id,
            categoryName,
            gender: product.categories?.gender || '',
            modelCode,
            preferredModelId: product.vton_model_id || '',
            fit,
            composition,
            title: correctedTitle || currentTitle,
            description: correctedProse || currentProseBody,
            rawText: product.raw_text || '',
            angle: 'vton_front',
            replaceExisting: true,
          });

          processedImages = [
            ...processedImages.filter((p) => p.angle !== 'vton_front'),
            regenVton.image || {
              id: regenVton.id,
              url: regenVton.url,
              type: 'processed',
              angle: 'vton_front',
              enabled: true,
            },
          ];

          failedCheck.status = 'warning';
          failedCheck.auto_retried = true;
          autoFixes.push('Foto indossata "vton_front" rigenerata automaticamente su sfondo bianco puro con info vestibilità. Verifica consigliata.');
        } catch (vtonRetryErr) {
          console.error('[QA Controller] Errore auto-retry vton_front:', vtonRetryErr);
        }
        continue;
      }

      const rawImg = rawImages.find((r) => r.angle === failedCheck.angle);
      const oldProc = processedImages.find((p) => p.angle === failedCheck.angle);
      if (!rawImg) continue;

      try {
        // Per l'abbigliamento (front e back) rigeneriamo SEMPRE il Flat-Lay (mai lo scontorno product-bg),
        // rinforzando il prompt anti-allucinazione se il controllo ha rilevato problemi sul retro/colletto.
        const retryMode =
          !isAccessory && (failedCheck.angle === 'front' || failedCheck.angle === 'back')
            ? 'flatlay'
            : 'product-bg';

        let promptOverride = '';
        if (retryMode === 'flatlay') {
          if (failedCheck.angle === 'back') {
            promptOverride =
              'strict rear back view of the garment laid flat on pure white background, plain reverse collar, NO front V-neck or front collar opening, NO front buttons, NO interior brand neck tag visible';
          } else if (failedCheck.angle === 'front') {
            promptOverride =
              'clean symmetrical front flat-lay view of the garment on pure white background, preserve exact color, buttons, pockets, collar and sleeve length';
          }
        }

        const regen = await runPhotoroomImage({
          productId: product.id,
          garmentImageUrl: rawImg.url,
          angle: failedCheck.angle,
          mode: retryMode,
          replaceExisting: true,
          promptOverride,
        });

        processedImages = [
          ...processedImages.filter((p) => p.id !== oldProc?.id && p.angle !== failedCheck.angle),
          regen.image || { id: regen.id, url: regen.url, type: 'processed', angle: failedCheck.angle, enabled: true },
        ];

        failedCheck.status = 'warning';
        failedCheck.auto_retried = true;
        autoFixes.push(
          `Foto "${failedCheck.angle}" rigenerata automaticamente in modalità ${retryMode === 'flatlay' ? 'Flat-Lay' : 'Scontorno'}. Verifica consigliata.`
        );
      } catch (retryErr) {
        console.error(`[QA Controller] Errore auto-retry foto ${failedCheck.angle}:`, retryErr);
      }
    }
  }

  // --- LIVELLO 3B: AUTO-CORREZIONE TESTI E FORMATTAZIONE DETERMINISTICA ---
  const combinedTextIssues = [
    ...det.textIssues,
    ...visionTextIssues.filter((vi) => !det.textIssues.includes(vi)),
  ];

  let nextTitle = currentTitle;
  let nextDescription = product.description || '';

  if (autoFixText && (combinedTextIssues.length > 0 || (fit && !(product.fit || '').trim()))) {
    if (correctedTitle) {
      nextTitle = correctedTitle;
    }

    const baseProseToFix = correctedProse || currentProseBody;
    const sanitizedProse = enforceDeterministicProseFixes(baseProseToFix, modelCode, ean);
    nextDescription = appendCompositionToDescription(sanitizedProse, composition, madeIn, fit);

    if (combinedTextIssues.length > 0 && (correctedProse || det.modelEndingMismatch)) {
      autoFixes.push('Testo SEO sanitizzato e corretto automaticamente contro allucinazioni/incongruenze.');
    }
  } else if (fit && !(product.fit || '').trim() && nextDescription) {
    nextDescription = appendCompositionToDescription(nextDescription, composition, madeIn, fit);
  }

  // Segnala eventuali angoli mancanti
  for (const missingAngle of det.missingAngles) {
    if (!imageChecks.some((c) => c.angle === missingAngle)) {
      imageChecks.push({
        angle: missingAngle,
        status: 'failed',
        issues: [`Foto elaborata mancante per l'angolo "${missingAngle}".`],
      });
    }
  }

  // Calcolo stato finale del semaforo QA
  const hasFailedImages = imageChecks.some((c) => c.status === 'failed');
  const hasWarningImages = imageChecks.some((c) => c.status === 'warning');
  const hasUnresolvedTextIssues = combinedTextIssues.length > 0 && !correctedProse && !det.modelEndingMismatch;

  let qaStatus = 'passed';
  if (hasFailedImages) {
    qaStatus = 'failed';
    visionScore = Math.min(visionScore, 55);
  } else if (hasWarningImages || hasUnresolvedTextIssues) {
    qaStatus = 'warning';
    visionScore = Math.min(visionScore, 78);
  } else if (autoFixes.length > 0) {
    qaStatus = 'auto_fixed';
    visionScore = Math.max(visionScore, 88);
  } else {
    qaStatus = 'passed';
    visionScore = Math.max(visionScore, 92);
  }

  const qaReport = {
    summary:
      visionSummary ||
      (qaStatus === 'passed'
        ? 'Foto e testi verificati: nessuna allucinazione rilevata.'
        : qaStatus === 'auto_fixed'
          ? 'Anomalie corrette automaticamente dal controllore QA.'
          : 'Rilevate anomalie da verificare manualmente.'),
    image_checks: imageChecks,
    text_issues: combinedTextIssues,
    auto_fixes: autoFixes,
    checked_at: new Date().toISOString(),
  };

  const productUpdate = {
    qa_status: qaStatus,
    qa_score: visionScore,
    qa_report: qaReport,
    qa_reviewed: false,
  };
  if (fit && fit !== (product.fit || '')) {
    productUpdate.fit = fit;
  }
  if (nextTitle && nextTitle !== currentTitle) {
    productUpdate.title = nextTitle;
  }
  if (nextDescription && nextDescription !== (product.description || '')) {
    productUpdate.description = nextDescription;
  }

  await supabase.from('products').update(productUpdate).eq('id', product.id);

  return {
    success: true,
    productId: product.id,
    qa_status: qaStatus,
    qa_score: visionScore,
    qa_report: qaReport,
    fit: fit || product.fit || null,
    title: productUpdate.title || currentTitle,
    description: productUpdate.description || product.description,
  };
}
