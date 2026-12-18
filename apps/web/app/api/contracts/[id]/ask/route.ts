import { CONTRACT_RE, proxySse } from '@/lib/sse-proxy';

export const dynamic = 'force-dynamic';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!CONTRACT_RE.test(id)) return new Response('Identificador inválido', { status: 400 });
  let question: unknown;
  try {
    question = ((await req.json()) as { question?: unknown }).question;
  } catch {
    return new Response('JSON inválido', { status: 400 });
  }
  if (typeof question !== 'string' || question.trim().length < 3 || question.length > 500) {
    return new Response('Pergunta deve ter entre 3 e 500 caracteres', { status: 400 });
  }
  return proxySse(req, `/contracts/${id}/ask`, { body: JSON.stringify({ question: question.trim() }) });
}
