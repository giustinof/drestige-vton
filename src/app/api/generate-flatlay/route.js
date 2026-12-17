import { NextResponse } from 'next/server';
import { requireWorkerAuth } from '../../../../lib/auth';
import { runPhotoroomImage } from '../../../../lib/photoroom';
import { withApiErrorLogging, attachRequestError } from '../../../../lib/errorLogger';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export const POST = withApiErrorLogging('/api/generate-flatlay', async function POST(req) {
  const auth = requireWorkerAuth(req);
  if (!auth.authorized) return auth.response;

  let angle = 'sconosciuto';
  let currentProductId = null;
  try {
    const body = await req.json();
    const {
      productId,
      garmentImageUrl,
      replaceExisting = false,
      promptOverride = '',
      customPrompt = '',
      providerOverride = '',
    } = body;
    currentProductId = productId || null;
    if (body.angle) angle = body.angle;

    if (!garmentImageUrl) {
      return NextResponse.json({ error: 'Immagine prodotto mancante' }, { status: 400 });
    }

    const result = await runPhotoroomImage({
      productId,
      garmentImageUrl,
      angle,
      mode: 'flatlay',
      replaceExisting: Boolean(replaceExisting),
      promptOverride,
      customPrompt,
      providerOverride,
    });

    return NextResponse.json(result);
  } catch (error) {
    console.error(`Errore Photoroom Flat Lay (${angle}):`, error);
    attachRequestError(req, error, { productId: currentProductId, metadata: { angle } });
    return NextResponse.json(
      { error: error.message || 'Errore generazione flat lay' },
      { status: 500 }
    );
  }
});
