import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { setSessionCookie } from '../../../../../lib/auth';
import { withApiErrorLogging, attachRequestError } from '../../../../../lib/errorLogger';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
);

export const POST = withApiErrorLogging('/api/auth/login', async function POST(req) {
  let attemptedCode = '';
  try {
    const body = await req.json();
    const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : '';
    attemptedCode = code;

    if (!code) {
      return NextResponse.json({ error: 'Codice operatore mancante.' }, { status: 400 });
    }

    const { data: worker, error } = await supabase
      .from('workers')
      .select('id, code, name, is_active')
      .eq('code', code)
      .eq('is_active', true)
      .single();

    if (error || !worker) {
      attachRequestError(req, error, { workerCode: attemptedCode });
      return NextResponse.json({ error: 'Codice errato o operatore non attivo.' }, { status: 401 });
    }

    const response = NextResponse.json({ success: true, worker });
    return setSessionCookie(response, worker);
  } catch (error) {
    console.error('Errore login operatore:', error);
    attachRequestError(req, error, { workerCode: attemptedCode });
    return NextResponse.json({ error: 'Errore durante il login.' }, { status: 500 });
  }
});
