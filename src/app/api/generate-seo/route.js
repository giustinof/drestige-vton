import { NextResponse } from 'next/server';
import { requireWorkerAuth } from '../../../../lib/auth';
import { withApiErrorLogging, attachRequestError } from '../../../../lib/errorLogger';
import { normalizeComposition, normalizeMadeIn, normalizeFit } from '../../../../lib/composition';
import { extractCompositionFromImageUrls } from '../../../../lib/deepseekComposition';
import { identifyProductOnline } from '../../../../lib/productIdentification';
import { generateProductSeo } from '../../../../lib/seoGeneration';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export const POST = withApiErrorLogging('/api/generate-seo', async function POST(req) {
  const auth = requireWorkerAuth(req);
  if (!auth.authorized) return auth.response;

  try {
    const {
      modelCode = '',
      variantCode = '',
      ean = '',
      rawText = '',
      categoryName = '',
      isAccessory = false,
      imageUrls = [],
      tagUrl = '',
      composition: initialComposition = '',
      madeIn: initialMadeIn = '',
      fit: initialFit = '',
      compositionImageUrls = [],
      brand: initialBrand = '',
      commercialName: initialCommercialName = '',
      identifyOnline = false,
      referenceTitle = '',
      referenceDescription = '',
    } = await req.json();

    let finalComposition = normalizeComposition(initialComposition);
    let finalMadeIn = normalizeMadeIn(initialMadeIn);
    let finalFit = normalizeFit(initialFit);

    if (
      Array.isArray(compositionImageUrls) &&
      compositionImageUrls.length > 0 &&
      (!finalComposition || !finalMadeIn)
    ) {
      try {
        const extracted = await extractCompositionFromImageUrls(compositionImageUrls);
        finalComposition = finalComposition || extracted.composition || '';
        finalMadeIn = finalMadeIn || extracted.made_in || '';
      } catch (compErr) {
        console.error('Errore DeepSeek Composizione in generate-seo:', compErr);
      }
    }

    let finalBrand = (initialBrand || '').trim();
    let finalCommercialName = (initialCommercialName || '').trim();
    let matchConfidence = '';
    let matchSourceUrl = '';
    let keyFeatures = [];

    if (identifyOnline || (!finalCommercialName && (modelCode || ean))) {
      try {
        const identified = await identifyProductOnline({
          ean,
          modelCode,
          variantCode,
          rawText,
          categoryName,
          tagUrl,
          productImageUrls: imageUrls,
        });
        if (identified.brand) finalBrand = identified.brand;
        if (identified.commercial_name) {
          finalCommercialName = identified.commercial_name;
          matchConfidence = identified.confidence;
          matchSourceUrl = identified.source_url;
        }
        if (identified.fit && !finalFit) {
          finalFit = identified.fit;
        }
        keyFeatures = identified.key_features || [];
      } catch (idErr) {
        console.error('Errore identificazione online in generate-seo:', idErr);
      }
    }

    const seo = await generateProductSeo({
      modelCode,
      variantCode,
      categoryName,
      isAccessory,
      tagUrl,
      imageUrls,
      composition: finalComposition,
      madeIn: finalMadeIn,
      fit: finalFit,
      brand: finalBrand,
      commercialName: finalCommercialName,
      keyFeatures,
      referenceTitle: identifyOnline ? '' : referenceTitle,
      referenceDescription: identifyOnline ? '' : referenceDescription,
      model: 'gpt-4o',
    });

    return NextResponse.json({
      title: seo.title,
      description: seo.description,
      composition: finalComposition,
      made_in: finalMadeIn,
      fit: seo.fit || finalFit,
      brand: finalBrand,
      commercial_name: finalCommercialName,
      match_confidence: matchConfidence,
      match_source_url: matchSourceUrl,
    });
  } catch (error) {
    console.error('Errore Generazione SEO:', error);
    attachRequestError(req, error);
    return NextResponse.json({ error: error.message || 'Errore durante la generazione' }, { status: 500 });
  }
});
