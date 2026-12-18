import 'server-only';
import { cookies, headers } from 'next/headers';
import { API_URL } from '@/lib/api';
import { SESSION_COOKIE } from '@/lib/session-cookie';

export async function proxySse(req: Request, path: string, init: RequestInit = {}) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return new Response('Não autenticado', { status: 401 });

  if (req.method !== 'GET') {
    const h = await headers();
    const origin = h.get('origin');
    const host = h.get('x-forwarded-host') ?? h.get('host');
    if (!origin || !host || new URL(origin).host !== host) return new Response('Origem não permitida', { status: 403 });
  }

  const upstream = await fetch(`${API_URL}${path}`, {
    ...init,
    method: req.method,
    headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    signal: req.signal,
    cache: 'no-store',
  });
  if (!upstream.ok || !upstream.body) {
    return new Response(JSON.stringify({ message: upstream.status === 404 ? 'Não encontrado' : 'Falha ao iniciar a geração' }), {
      status: upstream.status === 404 ? 404 : upstream.status === 429 ? 429 : 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return new Response(upstream.body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' },
  });
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CONTRACT_RE = /^[A-Za-z0-9_-]{1,20}$/;
