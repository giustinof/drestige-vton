import { NextResponse } from 'next/server';
import { requireWorkerAuth } from '../../../../lib/auth';
import { runProductAntiHallucinationCheck } from '../../../../lib/qaController';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export async function POST(req) {
  const auth = requireWorkerAuth(req);
  if (!auth.authorized) return auth.response;

  try {
    const body = await req.json();
    const {
      productId,
      allowImageAutoRetry = true,
      autoFixText = true,
    } = body || {};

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
    return NextResponse.json(
      { error: error.message || 'Errore durante il controllo anti-allucinazioni' },
      { status: 500 }
    );
  }
}
