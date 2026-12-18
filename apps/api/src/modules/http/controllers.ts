import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiProduces, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { ApiZodBody, ApiZodQuery } from '../../common/openapi';
import { CurrentAbility, CurrentUser, Public, ZodPipe, type AuthedRequest } from '../../common/http';
import { pipeSse } from '../../common/sse';
import { PrismaService } from '../../infra/prisma.service';
import { parseIsoDate } from '../../shared/local-date';
import { dec } from '../../shared/money';
import { GenerationService } from '../ai/generation.service';
import { ExtractionService } from '../ai/extraction.service';
import { ProposalsService } from '../ai/proposals.service';
import type { AppAbility } from '../auth/ability.factory';
import type { AuthUser } from '../auth/auth-user';
import { CheckPolicies, PoliciesGuard } from '../auth/auth.guard';
import { ContractsService } from '../contracts/application/contracts.service';
import { FindingsService, REJECTION_REASONS } from '../findings/findings.service';
import { IngestionService } from '../ingestion/ingestion.service';
import { BalanceService } from '../ledger/balance.service';
import { pageFields } from '../../shared/pagination';

const contractId = z.string().regex(/^[A-Za-z0-9_-]{1,20}$/, 'código de contrato inválido');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).transform((v) => parseIsoDate(v));

@ApiTags('Saúde')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @SkipThrottle()
  @ApiSecurity({})
  @ApiOperation({ summary: 'Verifica se a API e o banco respondem' })
  @Get()
  async health() {
    await this.prisma.$queryRaw`SELECT 1`;
    return { status: 'ok' };
  }
}

const listFindingsSchema = z
  .object({
    status: z.enum(['OPEN', 'CONFIRMED', 'REJECTED', 'SUPERSEDED']).optional(),
    severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
    ruleCode: z.string().regex(/^[A-Z_]{3,40}$/).optional(),
    contractId: contractId.optional(),
    ...pageFields,
  })
  .strict();

const decisionSchema = z
  .discriminatedUnion('decision', [
    z.object({ decision: z.literal('CONFIRM'), comment: z.string().trim().max(2000).optional(), version: z.number().int().min(0) }).strict(),
    z
      .object({
        decision: z.literal('REJECT'),
        reasonCode: z.enum(REJECTION_REASONS),
        comment: z.string().trim().min(10, 'justifique a rejeição (mín. 10 caracteres)').max(2000),
        version: z.number().int().min(0),
      })
      .strict(),
  ]);

@ApiTags('Exceções')
@Controller('findings')
export class FindingsController {
  constructor(
    private readonly findings: FindingsService,
    private readonly generation: GenerationService,
  ) {}

  @ApiOperation({ summary: 'Lista exceções das regionais do usuário', description: 'Paginada; o total e a exposição cobrem o filtro inteiro.' })
  @ApiZodQuery(listFindingsSchema)
  @Get()
  list(@CurrentAbility() ability: AppAbility, @Query(new ZodPipe(listFindingsSchema)) q: z.infer<typeof listFindingsSchema>) {
    return this.findings.list(ability, q);
  }

  @ApiOperation({ summary: 'Motivos de rejeição aceitos' })
  @Get('reasons')
  reasons() {
    return REJECTION_REASONS;
  }

  @ApiOperation({ summary: 'Detalhe da exceção', description: 'Inclui memória de cálculo, cláusula, linha do tempo e histórico. Registro de outra regional responde 404.' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @Get(':id')
  detail(@Param('id', ParseUUIDPipe) id: string, @CurrentAbility() ability: AppAbility) {
    return this.findings.detail(id, ability);
  }

  @ApiOperation({ summary: 'Confirma ou rejeita a exceção', description: 'Usa `version` para controle de concorrência otimista; rejeição exige motivo e justificativa.' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiZodBody(decisionSchema)
  @Post(':id/decision')
  @HttpCode(200)
  decide(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
    @Body(new ZodPipe(decisionSchema)) body: z.infer<typeof decisionSchema>,
  ) {
    return this.findings.decide(id, user, ability, body);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Minuta de notificação ao fornecedor (IA, streaming)', description: 'Resposta em Server-Sent Events. Rascunho para revisão humana.' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiProduces('text/event-stream')
  @Get(':id/notification-draft')
  async draft(@Param('id', ParseUUIDPipe) id: string, @Req() req: AuthedRequest, @Res() res: Response) {
    const user = req.user;
    const ability = req.ability;
    await this.findings.findAccessible(id, ability);
    await pipeSse(req, res, (signal) => this.generation.notificationDraft(id, user, ability, signal));
  }
}

const timelineQuery = z.object({ competence: isoDate.optional() }).strict();
const askSchema = z.object({ question: z.string().trim().min(3).max(500) }).strict();
const consumptionSchema = z
  .object({
    amount: z.string().regex(/^\d{1,13}(\.\d{1,2})?$/, 'valor decimal positivo com até 2 casas'),
    reference: z.string().trim().min(3).max(120),
    idempotencyKey: z.string().regex(/^[A-Za-z0-9:_-]{8,120}$/),
    occurredOn: isoDate,
  })
  .strict();

const pageQuery = z.object(pageFields).strict();

@ApiTags('Contratos')
@Controller('contracts')
export class ContractsController {
  constructor(
    private readonly contracts: ContractsService,
    private readonly generation: GenerationService,
    private readonly balance: BalanceService,
  ) {}

  @ApiOperation({ summary: 'Lista contratos das regionais do usuário, com saldo' })
  @ApiZodQuery(pageQuery)
  @Get()
  list(@CurrentAbility() ability: AppAbility, @Query(new ZodPipe(pageQuery)) q: z.infer<typeof pageQuery>) {
    return this.contracts.list(ability, q);
  }

  @ApiOperation({ summary: 'Linha do tempo do contrato', description: 'Versões, suspensões, preços LPU e estado na competência informada (YYYY-MM-DD).' })
  @ApiParam({ name: 'id', description: 'Código do contrato', example: 'CT-1002' })
  @ApiZodQuery(timelineQuery)
  @Get(':id/timeline')
  timeline(
    @Param('id', new ZodPipe(contractId)) id: string,
    @CurrentAbility() ability: AppAbility,
    @Query(new ZodPipe(timelineQuery)) q: z.infer<typeof timelineQuery>,
  ) {
    return this.contracts.timeline(id, ability, q.competence);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Pergunta ao assistente do contrato (IA, streaming)', description: 'Resposta em Server-Sent Events, baseada apenas nos dados calculados do contrato.' })
  @ApiParam({ name: 'id', description: 'Código do contrato', example: 'CT-1002' })
  @ApiZodBody(askSchema)
  @ApiProduces('text/event-stream')
  @Post(':id/ask')
  async ask(
    @Param('id', new ZodPipe(contractId)) id: string,
    @Body(new ZodPipe(askSchema)) body: z.infer<typeof askSchema>,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ) {
    await this.contracts.assertAccess(id, req.ability, 'ask');
    await pipeSse(req, res, (signal) => this.generation.ask(id, body.question, req.user, req.ability, signal));
  }

  @ApiOperation({ summary: 'Registra consumo no razão do contrato', description: 'Idempotente por `idempotencyKey`; recusa consumo acima do saldo. Exige perfil GESTOR ou ADMIN.' })
  @ApiParam({ name: 'id', description: 'Código do contrato', example: 'CT-1002' })
  @ApiZodBody(consumptionSchema)
  @Post(':id/consumptions')
  async consume(
    @Param('id', new ZodPipe(contractId)) id: string,
    @CurrentAbility() ability: AppAbility,
    @CurrentUser() user: AuthUser,
    @Body(new ZodPipe(consumptionSchema)) body: z.infer<typeof consumptionSchema>,
  ) {
    await this.contracts.assertAccess(id, ability, 'consume');
    const r = await this.balance.post({
      contractId: id,
      type: 'CONSUMO',
      amount: dec(body.amount),
      occurredOn: body.occurredOn,
      referenceId: `${body.reference} (por ${user.email})`,
      idempotencyKey: `api:${id}:${body.idempotencyKey}`,
      strict: true,
    });
    return { entryId: r.entry.id, duplicated: r.duplicated, balanceAfter: dec(r.entry.balanceAfter).toFixed(2) };
  }
}

const proposalsQuery = z.object({ status: z.enum(['PENDING_REVIEW', 'APPROVED', 'REJECTED']).optional(), ...pageFields }).strict();
const approveSchema = z.object({ version: z.number().int().min(0), comment: z.string().trim().max(2000).optional() }).strict();
const rejectSchema = z.object({ version: z.number().int().min(0), comment: z.string().trim().min(10).max(2000) }).strict();

@ApiTags('Propostas da IA')
@Controller('proposals')
export class ProposalsController {
  constructor(private readonly proposals: ProposalsService) {}

  @ApiOperation({ summary: 'Lista eventos extraídos pela IA aguardando revisão' })
  @ApiZodQuery(proposalsQuery)
  @Get()
  list(@CurrentAbility() ability: AppAbility, @Query(new ZodPipe(proposalsQuery)) q: z.infer<typeof proposalsQuery>) {
    return this.proposals.list(ability, q);
  }

  @ApiOperation({ summary: 'Aprova a proposta e cria o evento no contrato', description: 'Exige GESTOR ou ADMIN da regional e citação verificada.' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiZodBody(approveSchema)
  @Post(':id/approve')
  @HttpCode(200)
  approve(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
    @Body(new ZodPipe(approveSchema)) body: z.infer<typeof approveSchema>,
  ) {
    return this.proposals.approve(id, user, ability, body);
  }

  @ApiOperation({ summary: 'Rejeita a proposta com justificativa' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiZodBody(rejectSchema)
  @Post(':id/reject')
  @HttpCode(200)
  reject(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
    @Body(new ZodPipe(rejectSchema)) body: z.infer<typeof rejectSchema>,
  ) {
    return this.proposals.reject(id, user, ability, body);
  }
}

const jobsQuery = z.object({ status: z.enum(['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'DEAD_LETTER']).optional() }).strict();

@ApiTags('Operação')
@Controller('ops')
@UseGuards(PoliciesGuard)
@CheckPolicies((a) => a.can('operate', 'Ingestion'))
export class OpsController {
  constructor(
    private readonly ingestion: IngestionService,
    private readonly extraction: ExtractionService,
    private readonly prisma: PrismaService,
  ) {}

  @ApiOperation({ summary: 'Executa a ingestão da base de origem', description: 'Incremental e idempotente; uma execução por vez.' })
  @Post('ingestion/run')
  @HttpCode(200)
  @Throttle({ default: { limit: 2, ttl: 60_000 } })
  run() {
    return this.ingestion.run();
  }

  @ApiOperation({ summary: 'Últimas execuções de ingestão e seus problemas' })
  @Get('ingestion/runs')
  runs() {
    return this.prisma.ingestionRun.findMany({ orderBy: { startedAt: 'desc' }, take: 20, include: { issues: { take: 50 } } });
  }

  @ApiOperation({ summary: 'Jobs de extração da IA' })
  @ApiZodQuery(jobsQuery)
  @Get('ai/jobs')
  jobs(@Query(new ZodPipe(jobsQuery)) q: z.infer<typeof jobsQuery>) {
    return this.extraction.listJobs(q.status);
  }

  @ApiOperation({ summary: 'Reenfileira um job da fila de mensagens mortas (DLQ)' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @Post('ai/jobs/:id/retry')
  @HttpCode(200)
  retry(@Param('id', ParseUUIDPipe) id: string) {
    return this.extraction.retryDeadLetter(id);
  }

  @ApiOperation({ summary: 'Consumo da IA por tipo e modelo: chamadas, tokens, custo e latência' })
  @Get('ai/usage')
  async usage() {
    const rows = await this.prisma.aiInteraction.groupBy({
      by: ['kind', 'model'],
      _count: true,
      _sum: { inputTokens: true, outputTokens: true, costUsd: true },
      _avg: { latencyMs: true },
    });
    return rows.map((r) => ({
      kind: r.kind,
      model: r.model,
      calls: r._count,
      inputTokens: r._sum.inputTokens ?? 0,
      outputTokens: r._sum.outputTokens ?? 0,
      costUsd: dec(r._sum.costUsd).toFixed(6),
      avgLatencyMs: Math.round(r._avg.latencyMs ?? 0),
    }));
  }
}
