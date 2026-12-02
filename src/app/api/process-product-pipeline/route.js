import { NextResponse } from 'next/server';
import { requireWorkerAuth } from '../../../../lib/auth';
import { enqueueProductJob, executeProductJob } from '../../../../lib/pipelineRunner';
import { withApiErrorLogging, attachRequestError } from '../../../../lib/errorLogger';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export const POST = withApiErrorLogging('/api/process-product-pipeline', async function POST(req) {
  const auth = requireWorkerAuth(req);
  if (!auth.authorized) return auth.response;

  let currentProductId = null;
  try {
    const payload = await req.json();
    currentProductId = payload?.productId || null;
    if (!payload?.productId) {
      return NextResponse.json({ error: 'productId mancante' }, { status: 400 });
    }

    const job = await enqueueProductJob(payload);
    const result = await executeProductJob(job);

    return NextResponse.json({
      success: result.success,
      jobId: job.id,
      status: result.status,
      error: result.error || null,
    });
  } catch (error) {
    console.error('[Pipeline] Errore critico:', error);
    attachRequestError(req, error, { productId: currentProductId });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
});
