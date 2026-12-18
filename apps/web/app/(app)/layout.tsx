import Link from 'next/link';
import { logoutAction } from '@/app/actions';
import { IconLogout, Mark } from '@/components/icons';
import { NavLinks } from '@/components/nav-links';
import { ThemeSwitch } from '@/components/theme-switch';
import { cookies } from 'next/headers';
import { api } from '@/lib/api';
import { ROLE_LABELS } from '@/lib/format';
import { parseTheme, THEME_COOKIE } from '@/lib/theme';
import type { Me } from '@/lib/types';

export const dynamic = 'force-dynamic';

const scopeOf = (me: Me) => (me.role === 'ADMIN' ? 'Todas as regionais' : `Regional ${me.regionais.map((r) => r.charAt(0) + r.slice(1).toLowerCase()).join(', ')}`);

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [me, jar] = await Promise.all([api<Me>('/auth/me'), cookies()]);
  return (
    <div className="shell">
      <aside className="sidebar">
        <Link href="/" className="brand">
          <span className="brand-mark">
            <Mark />
          </span>
          <span>Auditoria Contratual</span>
        </Link>
        <NavLinks isAdmin={me.role === 'ADMIN'} />
        <div className="who">
          <div data-testid="current-user" className="who-id">
            <span className="avatar" aria-hidden="true">
              {me.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}
            </span>
            <div className="who-name">{me.name}</div>
            <div className="who-role">
              {ROLE_LABELS[me.role]}
              <br />
              {scopeOf(me)}
            </div>
          </div>
          <ThemeSwitch initial={parseTheme(jar.get(THEME_COOKIE)?.value)} />
          <form action={logoutAction}>
            <button className="btn btn-quiet btn-sm" type="submit">
              <IconLogout /> <span className="btn-label">Sair</span>
            </button>
          </form>
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
