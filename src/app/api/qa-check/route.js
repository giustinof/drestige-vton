import { NextResponse } from 'next/server';
import { requireDevAuth } from '../../../../lib/auth';
import { runProductAntiHallucinationCheck } from '../../../../lib/qaController';
import { withApiErrorLogging, attachRequestError } from '../../../../lib/errorLogger';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export const POST = withApiErrorLogging('/api/qa-check', async function POST(req) {
  const auth = requireDevAuth(req);
  if (!auth.authorized) return auth.response;

  let currentProductId = null;
  try {
    const body = await req.json();
    const {
      productId,
      allowImageAutoRetry = true,
      autoFixText = true,
    } = body || {};
    currentProductId = productId || null;

    if (!productId) {
      return NextResponse.json({ error: 'productId mancante' }, { status: 400 });
    }

    const result = await runProductAntiHallucinationCheck({
      productId,
      allowImageAutoRetry: Boolean(allowImageAutoRetry),
      autoFixText: Boolean(autoFixText),
    });

    return NextResponse.json(result);
  } catch (error) {
    console.error('[API QA Check] Errore:', error);
    attachRequestError(req, error, { productId: currentProductId });
    return NextResponse.json(
      { error: error.message || 'Errore durante il controllo anti-allucinazioni' },
      { status: 500 }
    );
  }
});
