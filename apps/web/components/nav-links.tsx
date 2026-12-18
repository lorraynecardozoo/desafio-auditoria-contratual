'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { IconContracts, IconExceptions, IconOps, IconProposals } from '@/components/icons';

const LINKS = [
  { href: '/', label: 'Exceções', Icon: IconExceptions, match: (p: string) => p === '/' || p.startsWith('/findings') },
  { href: '/contracts', label: 'Contratos', Icon: IconContracts, match: (p: string) => p.startsWith('/contracts') },
  { href: '/proposals', label: 'Propostas da IA', Icon: IconProposals, match: (p: string) => p.startsWith('/proposals') },
];
const ADMIN_LINK = { href: '/ops', label: 'Operação', Icon: IconOps, match: (p: string) => p.startsWith('/ops') };

export function NavLinks({ isAdmin }: { isAdmin: boolean }) {
  const path = usePathname();
  const links = isAdmin ? [...LINKS, ADMIN_LINK] : LINKS;
  return (
    <nav className="nav" aria-label="Principal">
      {links.map(({ href, label, Icon, match }) => (
        <Link key={href} href={href} aria-current={match(path) ? 'page' : undefined}>
          <Icon />
          <span className="nav-label">{label}</span>
        </Link>
      ))}
    </nav>
  );
}
