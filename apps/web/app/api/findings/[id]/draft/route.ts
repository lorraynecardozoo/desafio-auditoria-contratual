import { proxySse, UUID_RE } from '@/lib/sse-proxy';

export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID_RE.test(id)) return new Response('Identificador inválido', { status: 400 });
  return proxySse(req, `/findings/${id}/notification-draft`);
}
