import { NextResponse } from 'next/server';
import { requireWorkerAuth } from '../../../../lib/auth';
import { runPhotoroomImage } from '../../../../lib/photoroom';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export async function POST(req) {
  const auth = requireWorkerAuth(req);
  if (!auth.authorized) return auth.response;

  let angle = 'sconosciuto';
  try {
    const body = await req.json();
    const { productId, garmentImageUrl, replaceExisting = false, promptOverride = '' } = body;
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
    });

    return NextResponse.json(result);
  } catch (error) {
    console.error(`Errore Photoroom Flat Lay (${angle}):`, error);
    return NextResponse.json(
      { error: error.message || 'Errore generazione flat lay' },
      { status: 500 }
    );
  }
}
