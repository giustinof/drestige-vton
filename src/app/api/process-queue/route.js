import { NextResponse } from 'next/server';
import { requireWorkerAuth } from '../../../../lib/auth';
import { processDueJobs } from '../../../../lib/pipelineRunner';
import { withApiErrorLogging, attachRequestError } from '../../../../lib/errorLogger';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export const POST = withApiErrorLogging('/api/process-queue', async function POST(req) {
  const auth = requireWorkerAuth(req);
  if (!auth.authorized) return auth.response;

  try {
    let body = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const result = await processDueJobs({
      productId: body.productId || null,
      force: Boolean(body.force),
      limit: Number(body.limit) || 5,
    });

    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error('[Process Queue] Errore:', error);
    attachRequestError(req, error);
    return NextResponse.json({ error: error.message || 'Errore coda' }, { status: 500 });
  }
});

export const GET = withApiErrorLogging('/api/process-queue', async function GET(req) {
  const auth = requireWorkerAuth(req);
  if (!auth.authorized) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const limit = Number(searchParams.get('limit')) || 5;
    const result = await processDueJobs({ limit });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error('[Process Queue GET] Errore:', error);
    attachRequestError(req, error);
    return NextResponse.json({ error: error.message || 'Errore coda' }, { status: 500 });
  }
});
