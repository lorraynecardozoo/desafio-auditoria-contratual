import type { Metadata } from 'next';
import { Mark } from '@/components/icons';
import { LoginForm } from '@/components/login-form';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Entrar' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ expired?: string }> }) {
  const { expired } = await searchParams;
  const showDemo = process.env.SHOW_DEMO_USERS !== 'false';
  return (
    <main className="login">
      <section className="login-art" aria-hidden="true">
        <div className="brand">
          <span className="brand-mark">
            <Mark />
          </span>
          <span>Auditoria Contratual</span>
        </div>
        <div>
          <h1>Cada cobrança conferida contra o contrato que valia no dia.</h1>
          <p>
            Aditivos, reajustes retroativos, suspensões e encerramentos entram na conta. Os números são calculados pelo sistema; a IA
            só lê documentos e redige, e nada muda sem aprovação.
          </p>
          <figure className="demo-ruler" style={{ margin: '40px 0 0' }}>
            <div className="track">
              <div className="seg" style={{ left: 0, width: '38%', background: 'rgba(205,227,232,.18)', color: '#cde3e8' }}>v1 Contrato original</div>
              <div className="seg" style={{ left: '38%', width: '14%', background: 'repeating-linear-gradient(-45deg, rgba(240,128,118,.55) 0 2px, rgba(240,128,118,.12) 2px 7px)' }} />
              <div className="seg" style={{ left: '52%', width: '30%', background: '#0e5e6f', color: '#fff' }}>v2 Reajuste</div>
              <div className="pin" style={{ left: '44%' }}>
                <b>15/03</b>
              </div>
              <div style={{ position: 'absolute', left: '82%', top: -8, bottom: -8, borderLeft: '2px solid #f08076' }} />
            </div>
            <div className="ticks">
              <span>jan</span>
              <span>fev</span>
              <span>mar</span>
              <span>abr</span>
              <span>mai</span>
              <span>jun</span>
              <span>jul</span>
              <span>ago</span>
            </div>
            <figcaption>Serviço de 15/03, durante a suspensão: a régua mostra por que a cobrança não procede.</figcaption>
          </figure>
        </div>
        <small>Ambiente de demonstração</small>
      </section>
      <section className="login-side">
        <div className="login-card">
          <h2>Entrar</h2>
          <p>Use seu e-mail corporativo.</p>
          {expired ? (
            <div className="alert alert-info" style={{ marginTop: 16 }}>
              Sua sessão expirou. Entre de novo para continuar.
            </div>
          ) : null}
          <LoginForm showDemo={showDemo} />
        </div>
      </section>
    </main>
  );
}
