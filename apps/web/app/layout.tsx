import type { Metadata } from 'next';
import { Hanken_Grotesk, Source_Serif_4 } from 'next/font/google';
import { cookies, headers } from 'next/headers';
import { parseTheme, THEME_COOKIE } from '@/lib/theme';
import './globals.css';

const sans = Hanken_Grotesk({ subsets: ['latin'], variable: '--font-sans', display: 'swap' });
const serif = Source_Serif_4({ subsets: ['latin'], variable: '--font-serif', display: 'swap', style: ['normal', 'italic'] });

export const metadata: Metadata = {
  title: { default: 'Auditoria Contratual', template: '%s | Auditoria Contratual' },
  description: 'Medições e faturas conferidas contra o contrato vigente na data do serviço',
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Ler os headers deixa as páginas dinâmicas, e assim os scripts recebem o nonce da CSP.
  await headers();
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html lang="pt-BR" className={`${sans.variable} ${serif.variable}`} data-theme={theme === 'system' ? undefined : theme}>
      <body>{children}</body>
    </html>
  );
}
