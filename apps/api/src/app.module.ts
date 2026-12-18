import { Global, Module, type DynamicModule, type Provider } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { accountTracker } from './common/throttle';
import { LoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import { SafeExceptionFilter } from './common/http';
import { env } from './config/env';
import { OrigemReader, PgOrigemReader } from './infra/origem.reader';
import { PrismaService } from './infra/prisma.service';
import { AI_CIRCUIT_BREAKER } from './modules/ai/ai.tokens';
import { ExtractionQueue } from './modules/ai/extraction.queue';
import { ExtractionService } from './modules/ai/extraction.service';
import { GenerationService } from './modules/ai/generation.service';
import { GeminiProvider } from './modules/ai/llm/gemini.provider';
import { LlmProvider } from './modules/ai/llm/llm.provider';
import { MockLlmProvider } from './modules/ai/llm/mock.provider';
import { ProposalsService } from './modules/ai/proposals.service';
import { BullMqExtractionQueue } from './modules/ai/queues/bullmq.queue';
import { InlineExtractionQueue } from './modules/ai/queues/inline.queue';
import { CircuitBreaker } from './modules/ai/resilience/circuit-breaker';
import { AuditService } from './modules/audit-engine/application/audit.service';
import { CategoryPolicyRepository } from './modules/audit-engine/application/category-policy.repository';
import { AuthController } from './modules/auth/auth.controller';
import { JwtAuthGuard } from './modules/auth/auth.guard';
import { AuthService } from './modules/auth/auth.service';
import { ContractFactsRepository } from './modules/contracts/application/contract-facts.repository';
import { ContractsService } from './modules/contracts/application/contracts.service';
import { FindingsService } from './modules/findings/findings.service';
import {
  ContractsController,
  FindingsController,
  HealthController,
  OpsController,
  ProposalsController,
} from './modules/http/controllers';
import { IngestionService } from './modules/ingestion/ingestion.service';
import { BalanceService } from './modules/ledger/balance.service';

@Global()
@Module({
  providers: [PrismaService, { provide: OrigemReader, useClass: PgOrigemReader }],
  exports: [PrismaService, OrigemReader],
})
export class InfraModule {}

@Module({
  providers: [BalanceService, ContractFactsRepository, CategoryPolicyRepository, AuditService, ContractsService, FindingsService],
  exports: [BalanceService, ContractFactsRepository, AuditService, ContractsService, FindingsService],
})
export class AuditCoreModule {}

const aiProviders: Provider[] = [
  {
    provide: LlmProvider,
    useFactory: () => (env().AI_PROVIDER === 'gemini' ? new GeminiProvider(env()) : new MockLlmProvider(env())),
  },
  {
    provide: AI_CIRCUIT_BREAKER,
    useFactory: () => new CircuitBreaker({ failureThreshold: env().AI_CIRCUIT_FAILURE_THRESHOLD, resetTimeoutMs: env().AI_CIRCUIT_RESET_MS }),
  },
  { provide: ExtractionQueue, useClass: env().QUEUE_DRIVER === 'bullmq' ? BullMqExtractionQueue : InlineExtractionQueue },
  ExtractionService,
  ProposalsService,
  GenerationService,
];

@Module({
  imports: [AuditCoreModule],
  providers: aiProviders,
  exports: [ExtractionService, ProposalsService, GenerationService, ExtractionQueue],
})
export class AiModule {}

@Module({
  imports: [AuditCoreModule, AiModule],
  providers: [IngestionService],
  exports: [IngestionService],
})
export class IngestionModule {}

export function loggerModule(): DynamicModule {
  return LoggerModule.forRoot({
    pinoHttp: {
      level: env().LOG_LEVEL,
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id = typeof incoming === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(incoming) ? incoming : randomUUID();
        res.setHeader('x-request-id', id);
        return id;
      },
      redact: {
        paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]', 'req.body.password', '*.password', '*.accessToken'],
        censor: '[REDACTED]',
      },
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({ id: req.id, method: req.method, url: req.url }),
      },
      transport: env().NODE_ENV === 'development' ? { target: 'pino-pretty', options: { singleLine: true } } : undefined,
      customProps: () => ({ service: 'auditoria-api' }),
    },
  });
}

@Module({
  imports: [
    loggerModule(),
    InfraModule,
    AuditCoreModule,
    AiModule,
    IngestionModule,
    JwtModule.register({ secret: env().JWT_SECRET, signOptions: { algorithm: 'HS256' } }),
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 120, getTracker: accountTracker }]),
  ],
  controllers: [HealthController, AuthController, FindingsController, ContractsController, ProposalsController, OpsController],
  providers: [
    AuthService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_FILTER, useClass: SafeExceptionFilter },
  ],
})
export class AppModule {}

@Module({ imports: [loggerModule(), InfraModule, AiModule] })
export class WorkerModule {}
