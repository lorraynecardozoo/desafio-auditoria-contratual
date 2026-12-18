const brlFmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const numFmt = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 4 });

export const brl = (v: string | number | null | undefined) => (v === null || v === undefined ? '—' : brlFmt.format(Number(v)));
export const price = (v: string | number | null | undefined) =>
  v === null || v === undefined ? '—' : `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
export const num = (v: string | number | null | undefined) => (v === null || v === undefined ? '—' : numFmt.format(Number(v)));

export const dateBr = (iso: string | null | undefined) => {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
};

export const dateTimeBr = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }) : '—';

export const RULE_LABELS: Record<string, string> = {
  LPU_PRICE_DIVERGENCE: 'Preço diverge da LPU',
  NO_PRICE_FOR_COMPETENCE: 'Sem preço na competência',
  TOTAL_INCONSISTENT: 'Total inconsistente',
  QTY_EXCEEDS_MEASURED: 'Quantidade acima da medida',
  BILLING_WITHOUT_MEASUREMENT: 'Fatura sem boletim',
  ORPHAN_REVERSAL: 'Estorno sem fatura',
  SLA_DEFLATOR_NOT_APPLIED: 'Deflator de SLA não aplicado',
  BALANCE_EXCEEDED: 'Saldo excedido',
  SERVICE_OUTSIDE_TERM: 'Fora da vigência',
  SERVICE_DURING_SUSPENSION: 'Durante suspensão',
  SERVICE_AFTER_TERMINATION: 'Após encerramento',
  APPROVAL_LAG: 'Aprovação tardia (categoria)',
};

export const EVENT_LABELS: Record<string, string> = {
  VIGENCIA_ORIGINAL: 'Contrato original',
  ADITIVO_VALOR: 'Aditivo de valor',
  PRORROGACAO: 'Prorrogação',
  SUSPENSAO: 'Suspensão',
  ENCERRAMENTO_ANTECIPADO: 'Encerramento antecipado',
  REAJUSTE_LPU: 'Reajuste de LPU',
};

export const SEVERITY_LABELS: Record<string, string> = { LOW: 'Baixa', MEDIUM: 'Média', HIGH: 'Alta', CRITICAL: 'Crítica' };
export const STATUS_LABELS: Record<string, string> = {
  OPEN: 'Em aberto',
  CONFIRMED: 'Confirmado',
  REJECTED: 'Rejeitado',
  SUPERSEDED: 'Substituído',
  PENDING_REVIEW: 'Aguardando revisão',
  APPROVED: 'Aprovada',
};
export const PHASE_LABELS: Record<string, string> = {
  NOT_STARTED: 'Não iniciado',
  ACTIVE: 'Vigente',
  SUSPENDED: 'Suspenso',
  TERMINATED: 'Encerrado antecipadamente',
  EXPIRED: 'Vigência encerrada',
};
export const REASON_LABELS: Record<string, string> = {
  FALSO_POSITIVO_REGRA: 'Falso positivo da regra',
  DADO_ORIGEM_INCORRETO: 'Dado incorreto na origem',
  EXCECAO_CONTRATUAL_DOCUMENTADA: 'Exceção contratual documentada',
  JA_TRATADO_EM_OUTRO_PROCESSO: 'Já tratado em outro processo',
  VALOR_IMATERIAL: 'Valor imaterial',
  OUTRO: 'Outro',
};
export const ROLE_LABELS: Record<string, string> = { AUDITOR: 'Auditor(a)', GESTOR: 'Gestor(a)', ADMIN: 'Administrador(a)' };

const CATEGORY_LABELS: Record<string, string> = {
  LIMPEZA: 'Limpeza',
  MANUTENCAO_PREDIAL: 'Manutenção predial',
  VIGILANCIA: 'Vigilância',
  JARDINAGEM: 'Jardinagem',
};
export const regionLabel = (r: string) => r.charAt(0) + r.slice(1).toLowerCase();
export const categoryLabel = (c: string) => CATEGORY_LABELS[c] ?? regionLabel(c.replace(/_/g, ' '));
