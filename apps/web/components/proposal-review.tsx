'use client';

import { useActionState } from 'react';
import { reviewProposalAction, type ActionState } from '@/app/actions';

export function ProposalReview({ id, version, canApprove }: { id: string; version: number; canApprove: boolean }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(reviewProposalAction, {});
  if (state.ok) return <div className="alert alert-ok">Revisão registrada.</div>;
  return (
    <form action={action} className="stack" style={{ gap: 10 }}>
      <input type="hidden" name="proposalId" value={id} />
      <input type="hidden" name="version" value={version} />
      <label className="field">
        <span>
          Comentário <span className="hint">(obrigatório para rejeitar)</span>
        </span>
        <textarea name="comment" maxLength={2000} style={{ minHeight: 64 }} aria-invalid={!!state.fieldErrors?.comment} />
        {state.fieldErrors?.comment ? <span className="error-text">{state.fieldErrors.comment}</span> : null}
      </label>
      {state.error ? (
        <div className="alert alert-danger" role="alert">
          {state.error}
        </div>
      ) : null}
      <div className="row">
        <button className="btn btn-primary" name="verdict" value="approve" disabled={pending || !canApprove} title={canApprove ? undefined : 'Sem comprovação na citação: não pode ser aprovada'}>
          Aprovar e aplicar
        </button>
        <button className="btn btn-danger" name="verdict" value="reject" disabled={pending}>
          Rejeitar
        </button>
      </div>
    </form>
  );
}
