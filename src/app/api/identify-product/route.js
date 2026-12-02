import { NextResponse } from 'next/server';
import { requireWorkerAuth } from '../../../../lib/auth';
import { identifyProductOnline } from '../../../../lib/productIdentification';
import { withApiErrorLogging, attachRequestError } from '../../../../lib/errorLogger';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export const POST = withApiErrorLogging('/api/identify-product', async function POST(req) {
  const auth = requireWorkerAuth(req);
  if (!auth.authorized) return auth.response;

  try {
    const body = await req.json();
    const result = await identifyProductOnline({
      ean: body.ean || '',
      modelCode: body.modelCode || '',
      variantCode: body.variantCode || '',
      rawText: body.rawText || '',
      categoryName: body.categoryName || '',
      tagUrl: body.tagUrl || '',
      productImageUrls: body.productImageUrls || [],
    });

    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error('Errore identificazione online prodotto:', error);
    attachRequestError(req, error);
    return NextResponse.json(
      { error: error.message || 'Errore durante la ricerca online del modello' },
      { status: 500 }
    );
  }
});
