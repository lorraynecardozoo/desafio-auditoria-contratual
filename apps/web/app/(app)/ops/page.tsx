import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { OpsActions, RetryJobButton } from '@/components/ops-actions';
import { api } from '@/lib/api';
import { dateTimeBr } from '@/lib/format';
import type { Me } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Operação' };

interface Usage { kind: string; model: string; calls: number; inputTokens: number; outputTokens: number; costUsd: string; avgLatencyMs: number }
interface Job { id: string; status: string; attempts: number; model: string; promptVersion: string; lastError: string | null; createdAt: string; costUsd: string | null; document: { contractId: string; fileName: string } }
interface Run { id: string; status: string; startedAt: string; finishedAt: string | null; stats: Record<string, number>; issues: { id: string; sourceTable: string; sourceKey: string; field: string | null; message: string }[] }

const KIND_LABELS: Record<string, string> = { EXTRACTION: 'Leitura de documentos', NOTIFICATION_DRAFT: 'Minutas ao fornecedor', QA: 'Perguntas sobre contratos' };
const JOB_STATUS: Record<string, [string, string]> = {
  QUEUED: ['Na fila', 'state-neutral'],
  RUNNING: ['Processando', 'state-open'],
  SUCCEEDED: ['Concluído', 'state-ok'],
  FAILED: ['Falhou, vai tentar de novo', 'state-open'],
  DEAD_LETTER: ['Esgotou as tentativas', 'state-bad'],
};
const RUN_STATUS: Record<string, [string, string]> = {
  RUNNING: ['Em execução', 'state-open'],
  SUCCEEDED: ['Concluída', 'state-ok'],
  COMPLETED: ['Concluída', 'state-ok'],
  FAILED: ['Falhou', 'state-bad'],
  ABANDONED: ['Abandonada', 'state-neutral'],
};
const STAT_LABELS: Record<string, string> = {
  contracts: 'contratos', events: 'eventos', prices: 'preços', measurements: 'medições', invoices: 'faturas',
  invoiceLinksUpdated: 'vínculos de boletim', ledgerEntries: 'lançamentos', documentsNew: 'documentos novos',
  extractionJobs: 'leituras de IA', issues: 'linhas em quarentena', audited: 'contratos reauditados',
  findingsCreated: 'exceções novas', findingsSuperseded: 'exceções atualizadas',
};
const usd = (v: number, digits = 4) => `US$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

export default async function OpsPage() {
  const me = await api<Me>('/auth/me');
  if (me.role !== 'ADMIN') notFound();
  const [usage, jobs, runs] = await Promise.all([api<Usage[]>('/ops/ai/usage'), api<Job[]>('/ops/ai/jobs'), api<Run[]>('/ops/ingestion/runs')]);
  const totalCost = usage.reduce((s, u) => s + Number(u.costUsd), 0);
  const totalCalls = usage.reduce((s, u) => s + u.calls, 0);
  const dead = jobs.filter((j) => j.status === 'DEAD_LETTER').length;

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Operação</h1>
          <p className="lede">Importação da base de origem, leituras de documentos pela IA e o custo de cada uso.</p>
        </div>
        <OpsActions />
      </header>

      <section className="panel balance" aria-label="Resumo">
        <div>
          <div className="k">Custo estimado de IA</div>
          <div className="v">{usd(totalCost)}</div>
          <div className="s">{totalCalls} chamadas registradas</div>
        </div>
        <div>
          <div className="k">Leituras de documentos</div>
          <div className="v">{jobs.length}</div>
          <div className="s">uma por versão de documento</div>
        </div>
        <div>
          <div className="k">Esgotaram as tentativas</div>
          <div className={`v${dead ? ' neg' : ''}`}>{dead}</div>
          <div className="s">{dead ? 'reprocesse abaixo' : 'nenhuma pendência'}</div>
        </div>
        <div>
          <div className="k">Última importação</div>
          <div className="v" style={{ fontSize: 16, marginTop: 8 }}>{runs[0] ? dateTimeBr(runs[0].startedAt) : 'nunca'}</div>
          <div className="s">{runs[0] ? RUN_STATUS[runs[0].status]?.[0] ?? runs[0].status : ''}</div>
        </div>
      </section>

      <section className="panel" aria-labelledby="usage-title">
        <div className="panel-head">
          <h2 id="usage-title">Consumo de IA por uso</h2>
          <p>Tokens, custo e latência registrados a cada chamada</p>
        </div>
        <div className="table-wrap" style={{ padding: '8px 6px 6px' }}>
          <table className="table">
            <thead>
              <tr>
                <th>Uso</th>
                <th>Modelo</th>
                <th className="num">Chamadas</th>
                <th className="num">Tokens de entrada</th>
                <th className="num">Tokens de saída</th>
                <th className="num">Custo</th>
                <th className="num">Latência média</th>
              </tr>
            </thead>
            <tbody>
              {usage.map((u) => (
                <tr key={u.kind + u.model}>
                  <td style={{ fontWeight: 600 }}>{KIND_LABELS[u.kind] ?? u.kind}</td>
                  <td>{u.model}</td>
                  <td className="num">{u.calls}</td>
                  <td className="num">{u.inputTokens.toLocaleString('pt-BR')}</td>
                  <td className="num">{u.outputTokens.toLocaleString('pt-BR')}</td>
                  <td className="num">{usd(Number(u.costUsd), 6)}</td>
                  <td className="num">{u.avgLatencyMs.toLocaleString('pt-BR')} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!usage.length ? <div className="empty">Nenhuma chamada de IA registrada ainda.</div> : null}
        </div>
      </section>

      <section className="panel section" aria-labelledby="jobs-title">
        <div className="panel-head">
          <h2 id="jobs-title">Leituras de documentos</h2>
          <p>Falhas temporárias são repetidas automaticamente</p>
        </div>
        <div className="table-wrap" style={{ padding: '8px 6px 6px' }}>
          <table className="table">
            <thead>
              <tr>
                <th>Documento</th>
                <th>Situação</th>
                <th className="num">Tentativas</th>
                <th>Modelo</th>
                <th>Último erro</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => {
                const [label, cls] = JOB_STATUS[j.status] ?? [j.status, 'state-neutral'];
                return (
                  <tr key={j.id}>
                    <td>
                      <span style={{ fontWeight: 600 }}>{j.document.fileName}</span>
                      <span className="sub">
                        {j.document.contractId}, {dateTimeBr(j.createdAt)}
                      </span>
                    </td>
                    <td>
                      <span className={`state ${cls}`}>{label}</span>
                    </td>
                    <td className="num">{j.attempts}</td>
                    <td className="small">
                      {j.model}
                      <span className="sub">prompt {j.promptVersion}</span>
                    </td>
                    <td className="small">{j.lastError ?? <span className="muted">nenhum</span>}</td>
                    <td className="num">{j.status === 'DEAD_LETTER' ? <RetryJobButton jobId={j.id} /> : null}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel section" aria-labelledby="runs-title">
        <div className="panel-head">
          <h2 id="runs-title">Importações da base de origem</h2>
          <p>Repetir uma importação não duplica dados</p>
        </div>
        <div className="table-wrap" style={{ padding: '8px 6px 6px' }}>
          <table className="table">
            <thead>
              <tr>
                <th>Início</th>
                <th>Situação</th>
                <th>O que mudou</th>
                <th>Quarentena</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => {
                const [label, cls] = RUN_STATUS[r.status] ?? [r.status, 'state-neutral'];
                const changes = Object.entries(r.stats).filter(([, v]) => typeof v === 'number' && v > 0);
                return (
                  <tr key={r.id}>
                    <td className="figure">{dateTimeBr(r.startedAt)}</td>
                    <td>
                      <span className={`state ${cls}`}>{label}</span>
                    </td>
                    <td className="small">{changes.length ? changes.map(([k, v]) => `${v} ${STAT_LABELS[k] ?? k}`).join(', ') : <span className="muted">nada mudou</span>}</td>
                    <td className="small">
                      {r.issues.length ? r.issues.map((i) => `${i.sourceTable} ${i.sourceKey}${i.field ? `, campo ${i.field}` : ''}: ${i.message}`).join('; ') : <span className="muted">nenhuma linha</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
