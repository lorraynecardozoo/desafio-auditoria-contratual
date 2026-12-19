'use client';

import { useRef, useState } from 'react';
import { IconCalendar } from '@/components/icons';
import { dateBr, parseDateInput } from '@/lib/format';

const mask = (raw: string) => {
  const d = raw.replace(/\D/g, '').slice(0, 8);
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join('/');
};

export function DateField({ name, label, defaultIso }: { name: string; label: string; defaultIso?: string }) {
  const [text, setText] = useState(defaultIso ? dateBr(defaultIso) : '');
  const textRef = useRef<HTMLInputElement>(null);
  const pickerRef = useRef<HTMLInputElement>(null);
  const iso = parseDateInput(text);

  const update = (value: string) => {
    setText(value);
    const ok = value === '' || parseDateInput(value) !== undefined;
    textRef.current?.setCustomValidity(ok ? '' : 'Data inválida. Use dd/mm/aaaa.');
  };

  const openPicker = () => {
    const picker = pickerRef.current;
    if (!picker) return;
    if (typeof picker.showPicker === 'function') picker.showPicker();
    else picker.focus();
  };

  return (
    <label className="field">
      {label}
      <span className="date-field">
        <input
          ref={textRef}
          type="text"
          name={name}
          value={text}
          onChange={(e) => update(mask(e.target.value))}
          placeholder="dd/mm/aaaa"
          inputMode="numeric"
          autoComplete="off"
          maxLength={10}
          data-testid="date-text"
        />
        <button type="button" className="date-field-btn has-tip" onClick={openPicker} aria-label="Abrir calendário" data-tip="Abrir calendário">
          <IconCalendar size={16} />
        </button>
        <input
          ref={pickerRef}
          type="date"
          className="date-field-picker"
          value={iso ?? ''}
          onChange={(e) => update(e.target.value ? dateBr(e.target.value) : '')}
          tabIndex={-1}
          aria-hidden="true"
          data-testid="date-picker"
        />
      </span>
    </label>
  );
}
