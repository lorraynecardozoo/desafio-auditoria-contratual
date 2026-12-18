'use client';

import { useState } from 'react';
import { IconMonitor, IconMoon, IconSun } from '@/components/icons';
import { THEME_COOKIE, type Theme } from '@/lib/theme';

const OPTIONS: { value: Theme; label: string; icon: React.ReactNode }[] = [
  { value: 'light', label: 'Tema claro', icon: <IconSun size={16} /> },
  { value: 'dark', label: 'Tema escuro', icon: <IconMoon size={16} /> },
  { value: 'system', label: 'Seguir o sistema', icon: <IconMonitor size={16} /> },
];

export function ThemeSwitch({ initial }: { initial: Theme }) {
  const [theme, setTheme] = useState<Theme>(initial);

  function choose(next: Theme) {
    setTheme(next);
    const root = document.documentElement;
    if (next === 'system') delete root.dataset.theme;
    else root.dataset.theme = next;
    document.cookie = `${THEME_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
  }

  return (
    <div className="theme-switch" role="radiogroup" aria-label="Tema" data-testid="theme-switch">
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={theme === o.value}
          aria-label={o.label}
          data-tip={o.label}
          className="has-tip"
          onClick={() => choose(o.value)}
        >
          {o.icon}
        </button>
      ))}
    </div>
  );
}
