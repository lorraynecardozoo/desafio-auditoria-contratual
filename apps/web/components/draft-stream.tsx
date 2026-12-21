'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { IconSpark } from '@/components/icons';
import { readSse } from '@/lib/sse-client';

type Phase = 'idle' | 'waiting' | 'streaming' | 'done' | 'error';

export function DraftStream({ findingId }: { findingId: string }) {
  const [text, setText] = useState('');
  const [phase, setPhase] = useState<Phase>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [meta, setMeta] = useState<{ model?: string; promptVersion?: string }>({});
  const ctrl = useRef<AbortController | null>(null);

  const start = useCallback(async () => {
    ctrl.current?.abort();
    const ac = new AbortController();
    ctrl.current = ac;
    setText('');
    setPhase('waiting');
    const t0 = performance.now();
    const timer = setInterval(() => setElapsed((performance.now() - t0) / 1000), 200);
    try {
      const res = await fetch(`/api/findings/${findingId}/draft`, { signal: ac.signal, cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      for await (const msg of readSse(res)) {
        if (msg.event === 'meta') setMeta(msg.data as typeof meta);
        if (msg.event === 'token') {
          setPhase('streaming');
          setText((prev) => prev + (msg.data as { text: string }).text);
        }
        if (msg.event === 'reset') {
          setText('');
          setPhase('waiting');
        }
        if (msg.event === 'error') throw new Error((msg.data as { message: string }).message);
        if (msg.event === 'done') setPhase('done');
      }
    } catch {
      if (!ac.signal.aborted) setPhase('error');
    } finally {
      clearInterval(timer);
    }
  }, [findingId]);

  useEffect(() => {
    void start();
    return () => ctrl.current?.abort();
  }, [start]);

  const progress = phase === 'done' ? 100 : Math.min(95, (elapsed / 6) * 100);
  const busy = phase === 'waiting' || phase === 'streaming';

  return (
    <section id="minuta" className="panel letter" aria-labelledby="draft-title" aria-busy={busy}>
      <div className="panel-head">
        <h2 id="draft-title">Minuta ao fornecedor</h2>
        <span className="tag tag-ai">
          <IconSpark /> Rascunho da IA, revise antes de enviar
        </span>
      </div>
      <div className="panel-body">
        {busy ? (
          <div className="streamline" aria-hidden="true">
            <div style={{ width: `${progress}%` }} />
          </div>
        ) : null}
        {phase === 'waiting' ? (
          <div aria-live="polite">
            <p className="small muted">Redigindo a partir dos fatos calculados ({elapsed.toFixed(1)} s)</p>
            <div className="skeleton" style={{ width: '90%' }} />
            <div className="skeleton" style={{ width: '76%' }} />
            <div className="skeleton" style={{ width: '84%' }} />
            <div className="skeleton" style={{ width: '60%' }} />
          </div>
        ) : null}
        {text ? (
          <div className="draft" data-testid="draft-text" aria-live="polite">
            {text}
            {phase === 'streaming' ? <span className="cursor" /> : null}
          </div>
        ) : null}
        {phase === 'error' ? (
          <div className="alert alert-danger" role="alert">
            A minuta não pôde ser gerada agora. Os números e a cláusula ao lado não dependem dela.
            <div style={{ marginTop: 10 }}>
              <button className="btn btn-ghost btn-sm" onClick={() => void start()}>
                Gerar de novo
              </button>
            </div>
          </div>
        ) : null}
        {phase === 'done' ? (
          <div className="provenance" data-testid="draft-done">
            <span>
              Gerada em {elapsed.toFixed(1)} s com {meta.model}, prompt {meta.promptVersion}
            </span>
            <span className="spacer" />
            <button className="btn btn-quiet btn-sm" onClick={() => void start()}>
              Gerar de novo
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
