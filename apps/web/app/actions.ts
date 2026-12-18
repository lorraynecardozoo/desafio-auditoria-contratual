'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { api, API_URL, ApiError } from '@/lib/api';
import { SESSION_COOKIE } from '@/lib/session-cookie';

export interface ActionState {
  ok?: boolean;
  error?: string;
  fieldErrors?: Record<string, string>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === 'string' ? v.trim() : '';
};
const errorMessage = (e: unknown) => {
  if (e instanceof ApiError) {
    if (e.status === 409) return e.message;
    if (e.status === 400) return e.body.issues?.map((i) => i.message).join('; ') ?? 'Dados inválidos';
    if (e.status === 404) return 'Registro não encontrado ou fora do seu escopo.';
    if (e.status === 429) return 'Muitas tentativas. Aguarde um minuto.';
    return e.message;
  }
  return 'Erro inesperado. Tente novamente.';
};

export async function loginAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const email = str(fd, 'email').toLowerCase();
  const password = typeof fd.get('password') === 'string' ? (fd.get('password') as string) : '';
  if (!email || !password || email.length > 254 || password.length > 200) return { error: 'Informe e-mail e senha.' };

  const res = await fetch(`${API_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
    cache: 'no-store',
  });
  if (res.status === 429) return { error: 'Muitas tentativas de login. Aguarde um minuto.' };
  if (!res.ok) return { error: 'E-mail ou senha inválidos.' };
  const { accessToken, expiresIn } = (await res.json()) as { accessToken: string; expiresIn: number };

  (await cookies()).set(SESSION_COOKIE, accessToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: expiresIn,
  });
  redirect('/');
}

export async function logoutAction() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect('/login');
}

export async function decideAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const id = str(fd, 'findingId');
  const decision = str(fd, 'decision');
  const version = Number(str(fd, 'version'));
  if (!UUID_RE.test(id) || !['CONFIRM', 'REJECT'].includes(decision) || !Number.isInteger(version)) return { error: 'Requisição inválida.' };

  const body: Record<string, unknown> = { decision, version };
  if (decision === 'REJECT') {
    const reasonCode = str(fd, 'reasonCode');
    const comment = str(fd, 'comment');
    const fieldErrors: Record<string, string> = {};
    if (!reasonCode) fieldErrors.reasonCode = 'Selecione o motivo da rejeição.';
    if (comment.length < 10) fieldErrors.comment = 'Justifique com pelo menos 10 caracteres.';
    if (Object.keys(fieldErrors).length) return { fieldErrors };
    Object.assign(body, { reasonCode, comment });
  } else if (str(fd, 'comment')) {
    body.comment = str(fd, 'comment');
  }

  try {
    await api(`/findings/${id}/decision`, { method: 'POST', body: JSON.stringify(body) });
  } catch (e) {
    return { error: errorMessage(e) };
  }
  revalidatePath(`/findings/${id}`);
  revalidatePath('/');
  return { ok: true };
}

export async function reviewProposalAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const id = str(fd, 'proposalId');
  const verdict = str(fd, 'verdict');
  const version = Number(str(fd, 'version'));
  const comment = str(fd, 'comment');
  if (!UUID_RE.test(id) || !['approve', 'reject'].includes(verdict) || !Number.isInteger(version)) return { error: 'Requisição inválida.' };
  if (verdict === 'reject' && comment.length < 10) return { fieldErrors: { comment: 'Justifique a rejeição (mín. 10 caracteres).' } };
  try {
    await api(`/proposals/${id}/${verdict}`, { method: 'POST', body: JSON.stringify({ version, ...(comment ? { comment } : {}) }) });
  } catch (e) {
    return { error: errorMessage(e) };
  }
  revalidatePath('/proposals');
  return { ok: true };
}

export async function runIngestionAction(): Promise<ActionState> {
  try {
    await api('/ops/ingestion/run', { method: 'POST' });
  } catch (e) {
    return { error: errorMessage(e) };
  }
  revalidatePath('/ops');
  return { ok: true };
}

export async function retryJobAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const id = str(fd, 'jobId');
  if (!UUID_RE.test(id)) return { error: 'Requisição inválida.' };
  try {
    await api(`/ops/ai/jobs/${id}/retry`, { method: 'POST' });
  } catch (e) {
    return { error: errorMessage(e) };
  }
  revalidatePath('/ops');
  return { ok: true };
}
