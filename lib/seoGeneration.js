import OpenAI from 'openai';
import {
  appendCompositionToDescription,
  normalizeComposition,
  normalizeMadeIn,
  normalizeFit,
  stripTrailingComposition,
} from './composition';

if (process.env.NODE_ENV === 'development') {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
}

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

/**
 * Genera Titolo SEO e Descrizione persuasiva integrando:
 * - Nome commerciale reale e brand (da match online o da modello esistente)
 * - Riuso intelligente dei testi della prima variante per varianti colore dello stesso modello
 * - Composizione e Made in formattati deterministicamente sotto "Modello <codice>."
 */
export async function generateProductSeo({
  modelCode = '',
  variantCode = '',
  categoryName = '',
  isAccessory = false,
  tagUrl = '',
  imageUrls = [],
  composition = '',
  madeIn = '',
  fit = '',
  brand = '',
  commercialName = '',
  keyFeatures = [],
  referenceTitle = '',
  referenceDescription = '',
  model = 'gpt-4o-mini',
}) {
  const finalComposition = normalizeComposition(composition);
  const finalMadeIn = normalizeMadeIn(madeIn);
  const initialFit = normalizeFit(fit);
  const cleanBrand = (brand || '').trim();
  const cleanCommercialName = (commercialName || '').trim();
  const cleanModelCode = (modelCode || '').trim();
  const validImages = (imageUrls || []).filter((u) => typeof u === 'string' && u.startsWith('http'));

  const extraFacts = [
    cleanBrand ? `- Brand verificato: ${cleanBrand}` : null,
    cleanCommercialName ? `- Nome commerciale esatto del modello (DA VALORIZZARE IN TITOLO E DESCRIZIONE): ${cleanCommercialName}` : null,
    Array.isArray(keyFeatures) && keyFeatures.length > 0
      ? `- Dettagli tecnici verificati online: ${keyFeatures.join(', ')}`
      : null,
    initialFit ? `- Vestibilità reale: ${initialFit}` : null,
    finalComposition ? `- Composizione reale (da etichetta interna): ${finalComposition}` : null,
    finalMadeIn ? `- Provenienza reale (da etichetta interna): ${finalMadeIn}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const canReuseVariantCopy =
    Boolean(referenceTitle && referenceDescription) && validImages.length > 0;

  let messages;

  if (canReuseVariantCopy) {
    const cleanRefDesc = stripTrailingComposition(referenceDescription);
    messages = [
      {
        role: 'system',
        content: `Sei un copywriter esperto di moda per un e-commerce di lusso.
Stai scrivendo il Titolo SEO e la Descrizione per una **nuova variante colore** di un modello già presente a catalogo.
Devi mantenere la STESSA struttura, identità di prodotto, brand e nome modello del testo di riferimento, adattando con precisione il COLORE e gli eventuali dettagli cromatici visibili nella foto della nuova variante.

REGOLE TASSATIVE ANTI-ALLUCINAZIONE:
1. NON inserire mai taglie, misure, EAN o codici variante.
2. ${cleanBrand && cleanCommercialName ? `Il titolo e l'apertura della descrizione DEVONO includere esattamente "${cleanBrand} ${cleanCommercialName}".` : cleanCommercialName ? `Includi il nome commerciale "${cleanCommercialName}" nel titolo e nella descrizione.` : 'Mantieni il brand e il nome del modello coerenti col riferimento.'}
3. ${cleanModelCode ? `Concludi la descrizione ESATTAMENTE con: "Modello ${cleanModelCode}."` : 'Concludi in modo elegante.'}
4. NON scrivere righe "Vestibilità:", "Composizione:" o "Made in" dopo il modello (verranno aggiunte automaticamente dal sistema).
5. NON scrivere MAI "realizzato in Italia" o "artigianalmente in Italia" se non è confermato nei dati reali forniti. Non inventare materiali che contraddicano la composizione reale né vestibilità opposte a quella fornita.
6. Restituisci SOLO JSON valido con chiavi "title", "description" e "inferred_fit" (stringa vestibilità se deducibile dal capo, oppure "").`,
      },
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: `Testo variante precedente dello stesso modello:
- Titolo riferimento: ${referenceTitle}
- Descrizione riferimento: ${cleanRefDesc}

Dati nuova variante:
- Categoria: ${categoryName}
- Codice Modello: ${cleanModelCode}
${extraFacts}

Osserva la foto della nuova variante per rilevare con esattezza il colore/finitura e adatta titolo e descrizione in JSON.`,
          },
          { type: 'image_url', image_url: { url: validImages[0] } },
        ],
      },
    ];
  } else {
    messages = [
      {
        role: 'system',
        content: `Sei un copywriter SEO esperto di moda e sneaker per un e-commerce di lusso.
Il tuo obiettivo è generare un Titolo SEO ad alta indicizzazione, una Descrizione persuasiva fedele al 100% alle foto e ai dati reali, e dedurre la vestibilità visiva del capo quando applicabile.
Segui questo stile e tono di voce:

Titolo Esempio: 3Juin Megan 095 Sandali Donna in Vernice Nera con Tacco Stiletto e Fiocchi
Descrizione Esempio: Sandali da donna firmati 3Juin, modello Megan 095, caratterizzati da una raffinata finitura lucida nera. Il design elegante e femminile presenta una punta aperta, un delicato cinturino alla caviglia e romantiche applicazioni di fiocchi. La calzatura è slanciata da un tacco stiletto dalla linea contemporanea. Modello MEGAN095ILLY.

REGOLE TASSATIVE ANTI-ALLUCINAZIONE:
1. NON INSERIRE MAI taglie, misure, codici a barre (EAN) o codici variante nella descrizione.
2. NON INSERIRE il codice modello alfanumerico all'inizio o in mezzo alla descrizione.
3. ${cleanModelCode ? `Il codice modello (${cleanModelCode}) DEVE ESSERE INSERITO SOLO ALLA FINE ASSOLUTA della descrizione, usando esattamente la frase: "Modello ${cleanModelCode}."` : 'Concludi la descrizione in modo pulito.'}
4. ${cleanBrand && cleanCommercialName ? `OBBLIGATORIO PER SEO: Il titolo DEVE iniziare con "${cleanBrand} ${cleanCommercialName}" seguito da categoria, dettaglio chiave e colore (es. "${cleanBrand} ${cleanCommercialName} ${categoryName || ''} ..."). Menziona "${cleanBrand} ${cleanCommercialName}" anche nella prima frase della descrizione.` : cleanCommercialName ? `OBBLIGATORIO PER SEO: Includi il nome commerciale "${cleanCommercialName}" all'inizio del titolo e nella prima frase della descrizione.` : 'Individua il Brand (se visibile), i colori, la texture e i dettagli REALMENTE visibili nelle foto.'}
5. DIVIETO DI ALLUCINAZIONE GEOGRAFICA E MATERIALE:
   - NON scrivere MAI "realizzato in Italia", "artigianalmente in Italia" o "Made in Italy" a meno che nei dati reali non sia esplicitamente indicato "Made in Italy".
   - NON inventare materiali pregiati (es. seta, pelle, cuoio, cashmere, lana vergine, madreperla) se non sono confermati dalla composizione reale o inequivocabilmente certi. Se la composizione non è nota, descrivi la texture/lavorazione (es. "tessuto strutturato", "maglia rasata", "finitura lucida") senza inventare fibre specifiche.
   - Descrivi SOLO dettagli fisicamente visibili nelle foto (non inventare tasche, bottoni, zip o loghi non visibili).
6. VESTIBILITÀ ("inferred_fit"):
   - Se nei dati è già presente la vestibilità reale, riportala identica in "inferred_fit" e rispettala nel testo.
   - Altrimenti, se è un capo d'abbigliamento, deduci la vestibilità osservando taglio, spalle, fianchi e proporzioni nelle foto o scritte sul cartellino (es. "Regular fit", "Slim fit", "Oversize", "Relaxed fit", "Boxy fit", "Cropped", "Sfiancata", "Taglio dritto"). Per borse, cinture, portafogli o accessori senza vestibilità metti "".
7. NON aggiungere righe finali del tipo "Vestibilità: ...", "Composizione: ..." o "Made in ..." dopo "Modello ${cleanModelCode}.", perché verranno aggiunte automaticamente dal sistema.
8. Restituisci la risposta SOLO in formato JSON valido con tre chiavi esatte: "title", "description", "inferred_fit". Senza markdown o altre scritte.`,
      },
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: `Dati Prodotto:
- Categoria: ${categoryName}
- Codice Modello da inserire alla fine: ${cleanModelCode}
${extraFacts}

Analizza attentamente le seguenti foto (senza inventare dettagli assenti) e scrivi titolo SEO, descrizione e inferred_fit in formato JSON.`,
          },
          ...(tagUrl && tagUrl.startsWith('http')
            ? [{ type: 'image_url', image_url: { url: tagUrl } }]
            : []),
          ...validImages.slice(0, 3).map((url) => ({
            type: 'image_url',
            image_url: { url },
          })),
        ],
      },
    ];
  }

  const response = await openai.chat.completions.create({
    model: canReuseVariantCopy ? 'gpt-4o-mini' : model,
    messages,
    response_format: { type: 'json_object' },
    max_tokens: 600,
    temperature: 0.5,
  });

  const seoData = JSON.parse(response.choices[0].message.content);
  const resolvedFit = initialFit || (isAccessory ? '' : normalizeFit(seoData.inferred_fit || ''));
  const finalDescription = appendCompositionToDescription(
    seoData.description,
    finalComposition,
    finalMadeIn,
    resolvedFit
  );

  return {
    title: seoData.title || '',
    description: finalDescription,
    fit: resolvedFit,
    reusedVariantCopy: canReuseVariantCopy,
  };
}
