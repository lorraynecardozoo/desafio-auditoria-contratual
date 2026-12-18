'use client';

import { useActionState } from 'react';
import { retryJobAction, runIngestionAction, type ActionState } from '@/app/actions';

export function OpsActions() {
  const [state, action, pending] = useActionState<ActionState, FormData>(runIngestionAction, {});
  return (
    <form action={action} className="row">
      {state.error ? <span className="error-text">{state.error}</span> : null}
      {state.ok ? <span className="state state-ok">Importação concluída</span> : null}
      <button className="btn btn-primary" disabled={pending}>
        {pending ? 'Importando' : 'Importar da origem agora'}
      </button>
    </form>
  );
}

export function RetryJobButton({ jobId }: { jobId: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(retryJobAction, {});
  if (state.ok) return <span className="state state-open">Reenviado para a fila</span>;
  return (
    <form action={action}>
      <input type="hidden" name="jobId" value={jobId} />
      <button className="btn btn-ghost btn-sm" disabled={pending} title={state.error}>
        Reprocessar
      </button>
    </form>
  );
}
