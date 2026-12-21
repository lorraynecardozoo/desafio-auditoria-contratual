import { brl, dateBr, num, price } from '@/lib/format';
import type { CalcStep } from '@/lib/types';

function render(s: CalcStep) {
  switch (s.kind) {
    case 'money':
      return brl(s.value);
    case 'price':
      return price(s.value);
    case 'date':
      return dateBr(s.value);
    case 'pct':
      return `${num(s.value)}%`;
    case 'qty':
      return num(s.value);
    default:
      return s.value;
  }
}

export function CalcMemo({ steps }: { steps: CalcStep[] }) {
  return (
    <ol className="ledger" data-testid="calc-memo">
      {steps.map((s, i) => (
        <li key={i} className={s.label.startsWith('Exposição') ? 'total' : undefined}>
          <div className="ledger-line">
            <span className="label">{s.label}</span>
            <span className="dots" aria-hidden="true" />
            <span className={s.kind === 'text' ? 'value text' : 'value'}>{render(s)}</span>
          </div>
          {s.note ? <div className="note">{s.note}</div> : null}
        </li>
      ))}
    </ol>
  );
}
