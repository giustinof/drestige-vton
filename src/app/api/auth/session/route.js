import { NextResponse } from 'next/server';
import { requireWorkerAuth } from '../../../../../lib/auth';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  const auth = requireWorkerAuth(req);
  if (!auth.authorized) {
    return NextResponse.json({ authenticated: false }, { status: 200 });
  }
  return NextResponse.json({ authenticated: true, worker: auth.worker });
}
