'use client';

import { useRef, useState } from 'react';
import { IconSpark } from '@/components/icons';
import { readSse } from '@/lib/sse-client';

interface Msg {
  role: 'user' | 'ai';
  text: string;
}

const SUGGESTIONS = ['Qual é o saldo disponível?', 'Até quando vai a vigência?', 'Houve suspensão?', 'Quais exceções estão abertas?'];

export function QaChat({ contractId }: { contractId: string }) {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ctrl = useRef<AbortController | null>(null);

  async function ask(q: string) {
    const text = q.trim();
    if (text.length < 3 || text.length > 500 || busy) return;
    setError(null);
    setBusy(true);
    setQuestion('');
    setMessages((m) => [...m, { role: 'user', text }, { role: 'ai', text: '' }]);
    const ac = new AbortController();
    ctrl.current = ac;
    try {
      const res = await fetch(`/api/contracts/${encodeURIComponent(contractId)}/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: text }),
        signal: ac.signal,
      });
      if (res.status === 429) throw new Error('Limite de perguntas atingido. Tente de novo em um minuto.');
      if (!res.ok) throw new Error('A resposta não pôde ser gerada agora. Tente de novo.');
      for await (const msg of readSse(res)) {
        if (msg.event === 'token') {
          const chunk = (msg.data as { text: string }).text;
          setMessages((m) => {
            const copy = [...m];
            const last = copy[copy.length - 1]!;
            copy[copy.length - 1] = { ...last, text: last.text + chunk };
            return copy;
          });
        }
        if (msg.event === 'reset') setMessages((m) => [...m.slice(0, -1), { role: 'ai', text: '' }]);
        if (msg.event === 'error') throw new Error((msg.data as { message: string }).message);
      }
    } catch (e) {
      if (!ac.signal.aborted) setError(e instanceof Error ? e.message : 'Erro inesperado');
      setMessages((m) => (m.at(-1)?.text ? m : m.slice(0, -1)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel letter" aria-labelledby="qa-title">
      <div className="panel-head">
        <h2 id="qa-title">Pergunte sobre este contrato</h2>
        <span className="tag tag-ai">
          <IconSpark /> IA
        </span>
      </div>
      <div className="panel-body stack">
        <div className="chat" aria-live="polite" data-testid="qa-messages">
          {messages.length === 0 ? (
            <p className="small muted">As respostas usam apenas números já calculados pelo sistema e indicam de onde vieram.</p>
          ) : null}
          {messages.map((m, i) => (
            <div key={i} className={`msg ${m.role}`}>
              {m.text || (busy && i === messages.length - 1 ? 'Consultando os dados do contrato' : '')}
            </div>
          ))}
        </div>
        {messages.length === 0 ? (
          <div className="chips">
            {SUGGESTIONS.map((s) => (
              <button key={s} type="button" className="chip" disabled={busy} onClick={() => void ask(s)}>
                {s}
              </button>
            ))}
          </div>
        ) : null}
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(question);
          }}
        >
          <label className="sr-only" htmlFor="qa-input">
            Pergunta
          </label>
          <input id="qa-input" type="text" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={500} placeholder="Ex.: qual o preço vigente do item?" data-testid="qa-input" />
          <button className="btn" type="submit" disabled={busy || question.trim().length < 3}>
            Perguntar
          </button>
        </form>
        {error ? (
          <div className="alert alert-danger" role="alert">
            {error}
          </div>
        ) : null}
      </div>
    </section>
  );
}
