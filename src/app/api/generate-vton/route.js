import { NextResponse } from 'next/server';
import { requireWorkerAuth } from '../../../../lib/auth';
import { runPhotoroomVton } from '../../../../lib/photoroom';
import { withApiErrorLogging, attachRequestError } from '../../../../lib/errorLogger';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export const POST = withApiErrorLogging('/api/generate-vton', async function POST(req) {
  const auth = requireWorkerAuth(req);
  if (!auth.authorized) return auth.response;

  let angle = 'vton_front';
  let currentProductId = null;
  try {
    const body = await req.json();
    const {
      productId,
      garmentImageUrl,
      modelImageUrl = '',
      categoryId = '',
      categoryName = '',
      gender = '',
      modelCode = '',
      preferredModelId = '',
      excludeModelId = '',
      fit = '',
      composition = '',
      title = '',
      description = '',
      rawText = '',
      customPrompt = '',
      providerOverride = '',
      replaceExisting = false,
    } = body;
    currentProductId = productId || null;

    if (body.angle) angle = body.angle;

    if (!productId || !garmentImageUrl) {
      return NextResponse.json(
        { error: 'Immagine capo o productId mancante per V-TON' },
        { status: 400 }
      );
    }

    const result = await runPhotoroomVton({
      productId,
      garmentImageUrl,
      modelImageUrl,
      categoryId,
      categoryName,
      gender,
      modelCode,
      preferredModelId,
      excludeModelId,
      fit,
      composition,
      title,
      description,
      rawText,
      customPrompt,
      providerOverride,
      angle,
      replaceExisting: Boolean(replaceExisting),
    });

    return NextResponse.json(result);
  } catch (error) {
    console.error(`Errore Photoroom V-TON (${angle}):`, error);
    attachRequestError(req, error, { productId: currentProductId, metadata: { angle } });
    return NextResponse.json(
      { error: error.message || 'Errore Virtual Try-On' },
      { status: 500 }
    );
  }
});
