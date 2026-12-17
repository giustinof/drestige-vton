import { NextResponse } from 'next/server';
import { requireDevAuth } from '../../../../lib/auth';
import { withApiErrorLogging, attachRequestError } from '../../../../lib/errorLogger';
import { getAppSettings, updateAppSettings } from '../../../../lib/appSettings';
import { GEMINI_IMAGE_MODELS } from '../../../../lib/geminiImaging';

export const dynamic = 'force-dynamic';

export const GET = withApiErrorLogging('/api/settings', async function GET(req) {
  const auth = requireDevAuth(req);
  if (!auth.authorized) return auth.response;

  try {
    const settings = await getAppSettings({ bypassCache: true });
    return NextResponse.json({
      settings,
      geminiModels: GEMINI_IMAGE_MODELS,
      envStatus: {
        GEMINI_API_KEY: Boolean(
          (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim()
        ),
        PHOTOROOM_API_KEY: Boolean((process.env.PHOTOROOM_API_KEY || '').trim()),
        OPENAI_API_KEY: Boolean((process.env.OPENAI_API_KEY || '').trim()),
        DEEPSEEK_API_KEY: Boolean((process.env.DEEPSEEK_API_KEY || '').trim()),
      },
    });
  } catch (err) {
    attachRequestError(req, err);
    return NextResponse.json(
      { error: err.message || 'Errore lettura impostazioni' },
      { status: 500 }
    );
  }
});

export const POST = withApiErrorLogging('/api/settings', async function POST(req) {
  const auth = requireDevAuth(req);
  if (!auth.authorized) return auth.response;

  try {
    const body = await req.json();
    const updated = await updateAppSettings({
      image_provider: body.image_provider,
      gemini_model: body.gemini_model,
      gemini_pre_analyzer: body.gemini_pre_analyzer,
    });

    return NextResponse.json({ success: true, settings: updated });
  } catch (err) {
    attachRequestError(req, err);
    return NextResponse.json(
      { error: err.message || 'Errore salvataggio impostazioni' },
      { status: 500 }
    );
  }
});
