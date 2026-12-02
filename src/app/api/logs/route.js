import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { requireDevAuth, requireWorkerAuth } from '../../../../lib/auth';
import { logAppError } from '../../../../lib/errorLogger';

export const dynamic = 'force-dynamic';

function getSupabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

// Lettura log riservata esclusivamente agli utenti DEV-*
export async function GET(req) {
  const auth = requireDevAuth(req);
  if (!auth.authorized) return auth.response;

  try {
    const supabase = getSupabase();
    const { searchParams } = new URL(req.url);
    const limit = Math.min(Math.max(Number(searchParams.get('limit')) || 250, 10), 1000);
    const category = (searchParams.get('category') || 'all').trim().toLowerCase();
    const search = (searchParams.get('q') || '').trim();

    let query = supabase
      .from('app_error_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (category === 'api') {
      query = query.ilike('source', '/api/%');
    } else if (category === 'pipeline') {
      query = query.or('source.ilike.pipelineRunner%,source.ilike.qaController%');
    } else if (category === 'nextjs') {
      query = query.ilike('source', 'nextjs%');
    }

    if (search) {
      query = query.or(
        `message.ilike.%${search}%,source.ilike.%${search}%,worker_code.ilike.%${search}%`
      );
    }

    const { data, error } = await query;
    if (error) throw error;

    return NextResponse.json({ logs: data || [] });
  } catch (err) {
    console.error('Errore GET /api/logs:', err);
    return NextResponse.json(
      { error: err.message || 'Errore caricamento log' },
      { status: 500 }
    );
  }
}

// Ricezione log lato client / error boundary da qualsiasi sessione
export async function POST(req) {
  try {
    const auth = requireWorkerAuth(req);
    const body = await req.json().catch(() => ({}));

    const message = typeof body?.message === 'string' ? body.message.trim() : '';
    const source = typeof body?.source === 'string' ? body.source.trim() : 'nextjs-client';
    if (!message) {
      return NextResponse.json({ ok: false }, { status: 400 });
    }

    await logAppError({
      level: ['warn', 'error', 'fatal'].includes(body?.level) ? body.level : 'error',
      source: source || 'nextjs-client',
      method: body?.method || null,
      statusCode: typeof body?.statusCode === 'number' ? body.statusCode : null,
      message,
      stack: typeof body?.stack === 'string' ? body.stack : null,
      workerCode: auth?.worker?.code || body?.workerCode || null,
      productId: body?.productId || null,
      metadata: typeof body?.metadata === 'object' && body.metadata ? body.metadata : {},
    });

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 200 });
  }
}

// Eliminazione singolo log o svuotamento totale riservati agli utenti DEV-*
export async function DELETE(req) {
  const auth = requireDevAuth(req);
  if (!auth.authorized) return auth.response;

  try {
    const supabase = getSupabase();
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    const clearAll = searchParams.get('all') === 'true';

    if (clearAll) {
      const { error } = await supabase
        .from('app_error_logs')
        .delete()
        .not('id', 'is', null);
      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    if (!id) {
      return NextResponse.json({ error: 'ID log mancante' }, { status: 400 });
    }

    const { error } = await supabase.from('app_error_logs').delete().eq('id', id);
    if (error) throw error;
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Errore DELETE /api/logs:', err);
    return NextResponse.json(
      { error: err.message || 'Errore eliminazione log' },
      { status: 500 }
    );
  }
}
