import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PrismaService } from '../../src/infra/prisma.service';
import { createApp } from '../../src/main';
import { IngestionService } from '../../src/modules/ingestion/ingestion.service';
import { LlmProvider } from '../../src/modules/ai/llm/llm.provider';
import { ExtractionQueue } from '../../src/modules/ai/extraction.queue';
import { InlineExtractionQueue } from '../../src/modules/ai/queues/inline.queue';
import { PASSWORD, resetAll, seedUsersAndPolicies } from './helpers';

describe('API HTTP (BFF): autenticação, RBAC por regional, validação e streaming', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens: Record<string, string> = {};

  const login = async (email: string) => {
    const r = await request(app.getHttpServer()).post('/auth/login').send({ email, password: PASSWORD }).expect(200);
    return r.body.accessToken as string;
  };
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    prisma = app.get(PrismaService);
    await resetAll();
    await seedUsersAndPolicies(prisma);
    await app.get(IngestionService).run();
    const q = app.get(ExtractionQueue);
    if (q instanceof InlineExtractionQueue) await q.drain();
    for (const who of ['auditor.sudeste', 'auditor.sul', 'gestor', 'admin']) tokens[who] = await login(`${who}@test.local`);
  });
  afterAll(() => app.close());

  describe('autenticação', () => {
    it('rotas exigem token', async () => {
      await request(app.getHttpServer()).get('/findings').expect(401);
      await request(app.getHttpServer()).get('/findings').set('Authorization', 'Bearer lixo').expect(401);
    });

    it('mesma resposta genérica para e-mail inexistente e senha errada (anti-enumeração)', async () => {
      const a = await request(app.getHttpServer()).post('/auth/login').send({ email: 'ninguem@test.local', password: 'x' });
      const b = await request(app.getHttpServer()).post('/auth/login').send({ email: 'admin@test.local', password: 'errada' });
      expect(a.status).toBe(401);
      expect(b.status).toBe(401);
      expect(a.body.message).toBe(b.body.message);
    });

    it('força bruta no login é bloqueada por rate limit (429)', async () => {
      const statuses: number[] = [];
      for (let i = 0; i < 16; i++) {
        statuses.push((await request(app.getHttpServer()).post('/auth/login').send({ email: 'admin@test.local', password: `tentativa-${i}` })).status);
      }
      expect(statuses).toContain(429);
      expect(statuses.filter((s) => s === 200)).toHaveLength(0);
    });

    it('rate limit é por conta, não por IP: ataque a uma conta não bloqueia o login das demais (todos atrás do mesmo BFF)', async () => {
      for (let i = 0; i < 16; i++) {
        await request(app.getHttpServer()).post('/auth/login').send({ email: 'auditor.sul@test.local', password: `forca-bruta-${i}` });
      }
      const blocked = await request(app.getHttpServer()).post('/auth/login').send({ email: 'auditor.sul@test.local', password: PASSWORD });
      expect(blocked.status).toBe(429);
      const other = await request(app.getHttpServer()).post('/auth/login').send({ email: 'gestor.sul@test.local', password: PASSWORD });
      expect(other.status).toBe(200);
    });

    it('cota das rotas autenticadas é por usuário: esgotar a de um usuário não afeta outro', async () => {
      const ask = (who: string) =>
        request(app.getHttpServer()).post('/contracts/CT-1002/ask').set('Authorization', `Bearer ${tokens[who]}`).send({ question: 'Qual o saldo?' });
      const statuses: number[] = [];
      for (let i = 0; i < 11; i++) statuses.push((await ask('auditor.sul')).status);
      expect(statuses.at(-1)).toBe(429);
      expect((await ask('gestor')).status).toBe(200);
    });

    it('token de outro emissor/assinatura é rejeitado', async () => {
      const forged = tokens['admin']!.split('.').slice(0, 2).join('.') + '.assinatura-falsa';
      await request(app.getHttpServer()).get('/auth/me').set('Authorization', `Bearer ${forged}`).expect(401);
    });

    it('usuário desativado perde acesso imediatamente, mesmo com token válido', async () => {
      await prisma.appUser.update({ where: { email: 'auditor.sul@test.local' }, data: { active: false } });
      await request(app.getHttpServer()).get('/auth/me').set(as('auditor.sul')).expect(401);
      await prisma.appUser.update({ where: { email: 'auditor.sul@test.local' }, data: { active: true } });
    });

    it('respostas não expõem tecnologia e incluem cabeçalhos de segurança', async () => {
      const r = await request(app.getHttpServer()).get('/health').expect(200);
      expect(r.headers['x-powered-by']).toBeUndefined();
      expect(r.headers['x-content-type-options']).toBe('nosniff');
      expect(r.headers['content-security-policy']).toContain("default-src 'none'");
      expect(r.headers['x-request-id']).toBeDefined();
    });
  });

  describe('isolamento estrito entre regionais', () => {
    it('auditor do Sudeste só lista achados do Sudeste', async () => {
      const r = await request(app.getHttpServer()).get('/findings?pageSize=100').set(as('auditor.sudeste')).expect(200);
      expect(r.body.total).toBeGreaterThan(0);
      expect(new Set(r.body.items.map((i: { regional: string }) => i.regional))).toEqual(new Set(['SUDESTE']));
    });

    it('acesso direto a achado/contrato de outra regional responde 404 (não revela existência)', async () => {
      const sul = await prisma.auditFinding.findFirstOrThrow({ where: { regional: 'SUL' } });
      await request(app.getHttpServer()).get(`/findings/${sul.id}`).set(as('auditor.sudeste')).expect(404);
      await request(app.getHttpServer()).get(`/findings/${sul.id}/notification-draft`).set(as('auditor.sudeste')).expect(404);
      await request(app.getHttpServer()).get('/contracts/CT-1002/timeline').set(as('auditor.sudeste')).expect(404);
      await request(app.getHttpServer()).post('/contracts/CT-1002/ask').set(as('auditor.sudeste')).send({ question: 'qual o saldo?' }).expect(404);
      await request(app.getHttpServer())
        .post(`/findings/${sul.id}/decision`)
        .set(as('auditor.sudeste'))
        .send({ decision: 'CONFIRM', version: 0 })
        .expect(404);
    });

    it('filtro por contrato de outra regional retorna vazio, não erro nem dados', async () => {
      const r = await request(app.getHttpServer()).get('/findings?contractId=CT-1002').set(as('auditor.sudeste')).expect(200);
      expect(r.body.total).toBe(0);
    });

    it('operações administrativas exigem ADMIN', async () => {
      await request(app.getHttpServer()).post('/ops/ingestion/run').set(as('gestor')).expect(403);
      await request(app.getHttpServer()).get('/ops/ai/usage').set(as('auditor.sudeste')).expect(403);
      const r = await request(app.getHttpServer()).get('/ops/ai/usage').set(as('admin')).expect(200);
      expect(r.body[0]).toHaveProperty('costUsd');
    });
  });

  describe('validação de entrada', () => {
    it('rejeição exige motivo estruturado e justificativa', async () => {
      const f = await prisma.auditFinding.findFirstOrThrow({ where: { regional: 'SUDESTE', status: 'OPEN' } });
      const url = `/findings/${f.id}/decision`;
      await request(app.getHttpServer()).post(url).set(as('auditor.sudeste')).send({ decision: 'REJECT', version: f.version }).expect(400);
      await request(app.getHttpServer())
        .post(url)
        .set(as('auditor.sudeste'))
        .send({ decision: 'REJECT', reasonCode: 'INVENTADO', comment: 'justificativa longa', version: f.version })
        .expect(400);
    });

    it('campos desconhecidos são rejeitados (proteção contra mass assignment)', async () => {
      const f = await prisma.auditFinding.findFirstOrThrow({ where: { regional: 'SUDESTE', status: 'OPEN' } });
      const r = await request(app.getHttpServer())
        .post(`/findings/${f.id}/decision`)
        .set(as('auditor.sudeste'))
        .send({ decision: 'CONFIRM', version: f.version, status: 'REJECTED', regional: 'SUL' })
        .expect(400);
      expect(JSON.stringify(r.body)).not.toMatch(/prisma|stack|at /i);
    });

    it('parâmetros malformados não chegam ao banco', async () => {
      await request(app.getHttpServer()).get('/findings/1%27%20OR%201=1').set(as('admin')).expect(400);
      await request(app.getHttpServer()).get("/contracts/CT'--/timeline").set(as('admin')).expect(400);
      await request(app.getHttpServer()).get('/findings?pageSize=100000').set(as('admin')).expect(400);
    });
  });

  describe('paginação', () => {
    const get = (url: string, user = 'admin') => request(app.getHttpServer()).get(url).set(as(user));
    type Row = { id: string; exposureAmount: string | null };

    it('páginas de achados não se sobrepõem e, juntas, reproduzem a lista completa na mesma ordem', async () => {
      const full = (await get('/findings?pageSize=100').expect(200)).body;
      expect(full.total).toBeGreaterThan(5);
      const pages: Row[] = [];
      for (let page = 1; page <= Math.ceil(full.total / 5); page++) {
        const r = (await get(`/findings?pageSize=5&page=${page}`).expect(200)).body;
        expect(r).toMatchObject({ page, pageSize: 5, total: full.total });
        pages.push(...r.items);
      }
      expect(pages.map((i) => i.id)).toEqual(full.items.map((i: Row) => i.id));
      expect(new Set(pages.map((i) => i.id)).size).toBe(full.total);
    });

    it('total e exposição se referem ao filtro inteiro, não só à página', async () => {
      const full = (await get('/findings?pageSize=100').expect(200)).body;
      const one = (await get('/findings?pageSize=1&page=2').expect(200)).body;
      expect(one.items).toHaveLength(1);
      expect(one.total).toBe(full.total);
      expect(one.totalExposure).toBe(full.totalExposure);
      const expected = full.items.reduce((s: number, i: Row) => s + Math.abs(Number(i.exposureAmount ?? 0)) * 100, 0) / 100;
      expect(Number(full.totalExposure)).toBeCloseTo(expected, 2);
    });

    it('página além do fim responde vazia, mantendo o total', async () => {
      const r = (await get('/findings?page=999').expect(200)).body;
      expect(r.items).toEqual([]);
      expect(r.total).toBeGreaterThan(0);
    });

    it('contratos são paginados e respeitam a regional do usuário', async () => {
      const all = await prisma.contract.count();
      const p1 = (await get('/contracts?pageSize=2').expect(200)).body;
      expect(p1).toMatchObject({ page: 1, pageSize: 2, total: all });
      expect(p1.items).toHaveLength(2);
      const last = (await get(`/contracts?pageSize=2&page=${Math.ceil(all / 2)}`).expect(200)).body;
      expect(last.items).toHaveLength(all % 2 || 2);

      const sudeste = await prisma.contract.count({ where: { regional: 'SUDESTE' } });
      const r = (await get('/contracts?pageSize=100', 'auditor.sudeste').expect(200)).body;
      expect(r.total).toBe(sudeste);
      expect(new Set(r.items.map((c: { regional: string }) => c.regional))).toEqual(new Set(['SUDESTE']));
    });

    it('propostas são paginadas com as pendentes primeiro', async () => {
      const all = (await get('/proposals?pageSize=100', 'gestor').expect(200)).body;
      expect(all.total).toBeGreaterThan(2);
      const statuses: string[] = all.items.map((p: { status: string }) => p.status);
      const firstDone = statuses.findIndex((st) => st !== 'PENDING_REVIEW');
      expect(statuses.slice(firstDone === -1 ? statuses.length : firstDone)).not.toContain('PENDING_REVIEW');
      const p2 = (await get('/proposals?pageSize=2&page=2', 'gestor').expect(200)).body;
      expect(p2.items.map((p: { id: string }) => p.id)).toEqual(all.items.slice(2, 4).map((p: { id: string }) => p.id));
    });

    it('tamanho de página acima do limite, página inválida ou parâmetro desconhecido são recusados', async () => {
      for (const url of ['/contracts?pageSize=101', '/proposals?pageSize=1000', '/contracts?page=0', '/contracts?page=abc', '/contracts?limit=5']) {
        await get(url).expect(400);
      }
    });
  });

  describe('fluxo de decisão', () => {
    it('rejeição com feedback estruturado fica na trilha de auditoria; segunda decisão é recusada', async () => {
      const f = await prisma.auditFinding.findFirstOrThrow({ where: { regional: 'SUDESTE', status: 'OPEN', ruleCode: 'TOTAL_INCONSISTENT' } });
      await request(app.getHttpServer())
        .post(`/findings/${f.id}/decision`)
        .set(as('auditor.sudeste'))
        .send({ decision: 'REJECT', reasonCode: 'DADO_ORIGEM_INCORRETO', comment: 'Total corrigido no SAP pelo documento 5400003-A.', version: f.version })
        .expect(200);
      const detail = await request(app.getHttpServer()).get(`/findings/${f.id}`).set(as('auditor.sudeste')).expect(200);
      expect(detail.body.finding.status).toBe('REJECTED');
      expect(detail.body.decisions[0]).toMatchObject({ decision: 'REJECTED', reasonCode: 'DADO_ORIGEM_INCORRETO' });
      await request(app.getHttpServer())
        .post(`/findings/${f.id}/decision`)
        .set(as('auditor.sudeste'))
        .send({ decision: 'CONFIRM', version: f.version + 1 })
        .expect(409);
    });

    it('workspace traz memória de cálculo e linha do tempo com a versão vigente na competência', async () => {
      const f = await prisma.auditFinding.findFirstOrThrow({ where: { ruleCode: 'LPU_PRICE_DIVERGENCE', exposureAmount: { gt: 0 } } });
      const r = await request(app.getHttpServer()).get(`/findings/${f.id}`).set(as('gestor')).expect(200);
      expect(r.body.finding.calculation.length).toBeGreaterThan(5);
      expect(r.body.timeline.state.competence).toBe('2025-06-20');
      expect(r.body.timeline.versions.filter((v: { isActiveAtCompetence: boolean }) => v.isActiveAtCompetence)).toHaveLength(1);
      expect(r.body.lpuVersions[0]).toMatchObject({ unitPrice: '12.5000', resolvedValidTo: '2025-06-30', endInferred: true });
    });
  });

  describe('streaming (SSE)', () => {
    it('minuta de notificação chega em eventos token -> done', async () => {
      const f = await prisma.auditFinding.findFirstOrThrow({ where: { regional: 'SUDESTE', status: 'OPEN' } });
      const r = await request(app.getHttpServer()).get(`/findings/${f.id}/notification-draft`).set(as('auditor.sudeste')).expect(200);
      expect(r.headers['content-type']).toContain('text/event-stream');
      expect(r.text).toContain('event: meta');
      expect(r.text).toContain('event: token');
      expect(r.text).toContain('event: done');
      expect(r.text).toContain(f.contractId);
    });

    it('minuta e tela citam só a cláusula do item e da vigência usados no cálculo', async () => {
      for (const p of await prisma.extractionProposal.findMany({ where: { contractId: 'CT-1001', status: 'PENDING_REVIEW' }, orderBy: { effectiveFrom: 'asc' } })) {
        await request(app.getHttpServer()).post(`/proposals/${p.id}/approve`).set(as('gestor')).send({ version: p.version }).expect((r) => expect(r.status).toBeLessThan(300));
      }
      const lpuFinding = (competenceDate: string) =>
        prisma.auditFinding.findFirstOrThrow({
          where: { contractId: 'CT-1001', ruleCode: 'LPU_PRICE_DIVERGENCE', title: { contains: 'LIM-01' }, status: 'OPEN', competenceDate: new Date(competenceDate) },
        });
      const beforeAdjustment = await lpuFinding('2025-06-20');
      const other = await request(app.getHttpServer()).get(`/findings/${beforeAdjustment.id}`).set(as('gestor')).expect(200);
      expect(other.body.clauses).toEqual([]);

      const f = await lpuFinding('2025-08-15');
      const detail = await request(app.getHttpServer()).get(`/findings/${f.id}`).set(as('gestor')).expect(200);
      expect(detail.body.clauses).toHaveLength(1);
      expect(detail.body.clauses[0].literalQuote).toContain('LIM-01');

      const r = await request(app.getHttpServer()).get(`/findings/${f.id}/notification-draft`).set(as('gestor')).expect(200);
      const draft = r.text
        .split('\n')
        .filter((l) => l.startsWith('data: {"text"'))
        .map((l) => JSON.parse(l.slice(6)).text)
        .join('');
      expect(draft).toContain('item LIM-01 para R$ 13,40');
      expect(draft).toContain('Preço LPU: R$ 13,40');
      expect(draft).not.toContain('LIM-02');
      expect(draft).not.toContain('150.000,00');
    });

    describe('resposta do modelo interrompida no meio', () => {
      const broken = () =>
        Promise.resolve({
          chunks: (async function* () {
            yield 'texto parcial';
            throw new Error('Incomplete JSON segment at the end');
          })(),
          usage: () => ({ inputTokens: 0, outputTokens: 0 }),
        });
      afterEach(() => jest.restoreAllMocks());

      it('descarta o texto parcial, tenta de novo uma vez e conclui', async () => {
        const f = await prisma.auditFinding.findFirstOrThrow({ where: { regional: 'SUDESTE', status: 'OPEN' } });
        const spy = jest.spyOn(app.get(LlmProvider), 'stream').mockImplementationOnce(broken);
        const r = await request(app.getHttpServer()).get(`/findings/${f.id}/notification-draft`).set(as('auditor.sudeste')).expect(200);
        expect(spy).toHaveBeenCalledTimes(2);
        const [partial, final] = r.text.split('event: reset');
        expect(partial).toContain('texto parcial');
        expect(final).toContain('event: done');
        expect(final).toContain(f.contractId);
        expect(r.text).not.toContain('event: error');
        expect(await prisma.aiInteraction.count({ where: { subjectId: f.id, outcome: { contains: 'Incomplete JSON' } } })).toBe(1);
      });

      it('se a segunda tentativa também falhar, informa o erro e para', async () => {
        const f = await prisma.auditFinding.findFirstOrThrow({ where: { regional: 'SUDESTE', status: 'OPEN' } });
        const spy = jest.spyOn(app.get(LlmProvider), 'stream').mockImplementation(broken);
        const r = await request(app.getHttpServer()).get(`/findings/${f.id}/notification-draft`).set(as('auditor.sudeste')).expect(200);
        expect(spy).toHaveBeenCalledTimes(2);
        expect(r.text).toContain('event: error');
        expect(r.text).not.toContain('event: done');
      });
    });

    it('Q&A responde com base nos dados determinísticos do contrato', async () => {
      const r = await request(app.getHttpServer())
        .post('/contracts/CT-1004/ask')
        .set(as('auditor.sudeste'))
        .send({ question: 'Qual é o saldo disponível?' })
        .expect(200);
      const answer = r.text
        .split('\n')
        .filter((l) => l.startsWith('data: {"text"'))
        .map((l) => JSON.parse(l.slice(6)).text)
        .join('')
        .replace(/\u00a0/g, ' ');
      expect(answer).toContain('-R$ 32.500,00');
      expect(await prisma.aiInteraction.count({ where: { kind: 'QA' } })).toBeGreaterThan(0);
    });

    it('pergunta vazia ou longa demais é recusada', async () => {
      await request(app.getHttpServer()).post('/contracts/CT-1004/ask').set(as('auditor.sudeste')).send({ question: '' }).expect(400);
      await request(app.getHttpServer()).post('/contracts/CT-1004/ask').set(as('auditor.sudeste')).send({ question: 'x'.repeat(501) }).expect(400);
    });
  });

  describe('consumo de saldo via API', () => {
    it('gestor registra consumo idempotente; auditor não pode', async () => {
      const body = { amount: '100.00', reference: 'Pré-aprovação medição', idempotencyKey: 'pre-aprov-0001', occurredOn: '2025-07-01' };
      await request(app.getHttpServer()).post('/contracts/CT-1001/consumptions').set(as('auditor.sudeste')).send(body).expect(404);
      const a = await request(app.getHttpServer()).post('/contracts/CT-1001/consumptions').set(as('gestor')).send(body).expect(201);
      const b = await request(app.getHttpServer()).post('/contracts/CT-1001/consumptions').set(as('gestor')).send(body).expect(201);
      expect(b.body).toMatchObject({ entryId: a.body.entryId, duplicated: true });
    });

    it('consumo acima do saldo é recusado com 409', async () => {
      await request(app.getHttpServer())
        .post('/contracts/CT-1004/consumptions')
        .set(as('gestor'))
        .send({ amount: '1.00', reference: 'teste', idempotencyKey: 'sem-saldo-0001', occurredOn: '2025-07-01' })
        .expect(409);
    });
  });

  describe('documentação OpenAPI', () => {
    it('publica o contrato de todas as rotas, com autenticação bearer e schemas do zod', async () => {
      const r = await request(app.getHttpServer()).get('/docs/openapi.json').expect(200);
      const doc = r.body;
      expect(doc.components.securitySchemes.bearer).toMatchObject({ type: 'http', scheme: 'bearer' });
      expect(Object.keys(doc.paths)).toEqual(
        expect.arrayContaining(['/auth/login', '/findings', '/findings/{id}/decision', '/contracts/{id}/timeline', '/proposals', '/ops/ai/usage']),
      );
      expect(doc.paths['/auth/login'].post.security).toEqual([{}]);
      expect(doc.paths['/findings'].get.security).toBeUndefined();
      expect(doc.security).toEqual([{ bearer: [] }]);
      const pageSize = doc.paths['/findings'].get.parameters.find((p: { name: string }) => p.name === 'pageSize');
      expect(pageSize.schema).toMatchObject({ maximum: 100, default: 25 });
      expect(doc.paths['/findings/{id}/decision'].post.requestBody.content['application/json'].schema.oneOf).toHaveLength(2);
    });

    it('CSP relaxada só na interface da documentação; a API continua com default-src none', async () => {
      const ui = await request(app.getHttpServer()).get('/docs').expect(200);
      expect(ui.headers['content-security-policy']).toContain("script-src 'self'");
      expect(ui.headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(ui.headers['content-security-policy']).not.toContain('unsafe-eval');
      const api = await request(app.getHttpServer()).get('/health').expect(200);
      expect(api.headers['content-security-policy']).toContain("default-src 'none'");
    });
  });
});
