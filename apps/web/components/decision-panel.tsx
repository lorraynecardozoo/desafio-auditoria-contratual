'use client';

import { useActionState, useState } from 'react';
import { decideAction, type ActionState } from '@/app/actions';
import { IconCheck, IconX } from '@/components/icons';
import { REASON_LABELS } from '@/lib/format';

export function DecisionPanel({ findingId, version }: { findingId: string; version: number }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(decideAction, {});
  const [mode, setMode] = useState<'none' | 'reject' | 'confirm'>('none');

  if (state.ok) {
    return (
      <div className="alert alert-ok" role="status" data-testid="decision-ok">
        Decisão registrada.
      </div>
    );
  }

  return (
    <div>
      <div className="decision-row">
        <div>
          <h2>Sua decisão</h2>
          <p className="small muted">Fica registrada na trilha de auditoria com seu nome e horário.</p>
        </div>
        <span className="spacer" />
        <button type="button" className="btn btn-primary" onClick={() => setMode('confirm')} aria-pressed={mode === 'confirm'} data-testid="btn-confirm">
          <IconCheck /> Confirmar exceção
        </button>
        <button type="button" className="btn btn-danger" onClick={() => setMode('reject')} aria-pressed={mode === 'reject'} data-testid="btn-reject">
          <IconX /> Rejeitar alerta
        </button>
      </div>

      {mode !== 'none' ? (
        <form action={action} noValidate>
          <input type="hidden" name="findingId" value={findingId} />
          <input type="hidden" name="version" value={version} />
          <input type="hidden" name="decision" value={mode === 'reject' ? 'REJECT' : 'CONFIRM'} />
          {mode === 'reject' ? (
            <label className="field">
              Motivo da rejeição
              <select name="reasonCode" defaultValue="" required data-testid="reject-reason" aria-invalid={!!state.fieldErrors?.reasonCode}>
                <option value="" disabled>
                  Selecione o motivo
                </option>
                {Object.entries(REASON_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              {state.fieldErrors?.reasonCode ? <span className="error-text">{state.fieldErrors.reasonCode}</span> : null}
            </label>
          ) : null}
          <label className={`field${mode === 'confirm' ? ' full' : ''}`}>
            <span>
              {mode === 'reject' ? 'Justificativa' : 'Comentário'} <span className="hint">{mode === 'reject' ? '(obrigatória, mínimo de 10 caracteres)' : '(opcional)'}</span>
            </span>
            <textarea name="comment" maxLength={2000} data-testid="decision-comment" aria-invalid={!!state.fieldErrors?.comment} />
            {state.fieldErrors?.comment ? <span className="error-text">{state.fieldErrors.comment}</span> : null}
          </label>
          {state.error ? (
            <div className="alert alert-danger full" role="alert">
              {state.error}
            </div>
          ) : null}
          <div className="actions">
            <button className={`btn ${mode === 'reject' ? 'btn-danger-solid' : 'btn-primary'}`} type="submit" disabled={pending} data-testid="decision-submit">
              {pending ? 'Registrando' : mode === 'reject' ? 'Registrar rejeição' : 'Registrar confirmação'}
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setMode('none')}>
              Cancelar
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
