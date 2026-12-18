import { ConflictException, Injectable, Logger } from '@nestjs/common';
import type { LedgerEntry, LedgerEntryType } from '@prisma/client';
import { isUniqueViolation, PrismaService, type Tx } from '../../infra/prisma.service';
import { toDbDate, type LocalDate } from '../../shared/local-date';
import { dec, money, type Dec } from '../../shared/money';

export interface PostEntryInput {
  contractId: string;
  type: LedgerEntryType;
  amount: Dec;
  occurredOn: LocalDate;
  referenceId: string;
  idempotencyKey: string;
  strict?: boolean;
}

export class InsufficientBalanceError extends ConflictException {
  constructor(available: Dec, requested: Dec) {
    super(`Saldo insuficiente: disponível ${available.toFixed(2)}, solicitado ${requested.toFixed(2)}`);
  }
}

// FOR UPDATE serializa por contrato; a idempotência é checada depois do lock.
@Injectable()
export class BalanceService {
  private readonly log = new Logger(BalanceService.name);

  constructor(private readonly prisma: PrismaService) {}

  async post(input: PostEntryInput): Promise<{ entry: LedgerEntry; duplicated: boolean }> {
    try {
      return await this.prisma.$transaction((tx) => this.postInTx(tx, input), { timeout: 15_000 });
    } catch (e) {
      if (isUniqueViolation(e)) {
        const entry = await this.prisma.ledgerEntry.findUniqueOrThrow({ where: { idempotencyKey: input.idempotencyKey } });
        return { entry, duplicated: true };
      }
      throw e;
    }
  }

  async postInTx(tx: Tx, input: PostEntryInput): Promise<{ entry: LedgerEntry; duplicated: boolean }> {
    const abs = money(input.amount).abs();
    if (abs.isZero()) throw new ConflictException('Lançamento de valor zero não é permitido');

    await tx.$executeRaw`
      INSERT INTO "contract_balance" ("cd_contrato", "vl_teto", "vl_consumido", "vl_disponivel", "version", "updated_at")
      VALUES (${input.contractId}, 0, 0, 0, 0, now())
      ON CONFLICT ("cd_contrato") DO NOTHING`;

    const [row] = await tx.$queryRaw<{ vl_teto: string; vl_consumido: string; version: number }[]>`
      SELECT "vl_teto"::text, "vl_consumido"::text, "version"
      FROM "contract_balance" WHERE "cd_contrato" = ${input.contractId}
      FOR UPDATE`;
    if (!row) throw new Error('Linha de saldo inexistente após criação');

    const existing = await tx.ledgerEntry.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (existing) return { entry: existing, duplicated: true };

    let ceiling = dec(row.vl_teto);
    let consumed = dec(row.vl_consumido);
    let signed: Dec;
    switch (input.type) {
      case 'TETO_INICIAL':
      case 'ADITIVO_VALOR':
        signed = input.amount.isNeg() ? money(input.amount) : abs;
        ceiling = ceiling.plus(signed);
        break;
      case 'CONSUMO':
        signed = abs.neg();
        if (input.strict && consumed.plus(abs).gt(ceiling)) throw new InsufficientBalanceError(ceiling.minus(consumed), abs);
        consumed = consumed.plus(abs);
        break;
      case 'ESTORNO':
        signed = abs;
        consumed = consumed.minus(abs);
        break;
    }
    const available = money(ceiling.minus(consumed));

    const entry = await tx.ledgerEntry.create({
      data: {
        contractId: input.contractId,
        type: input.type,
        amount: signed.toFixed(2),
        occurredOn: toDbDate(input.occurredOn),
        referenceId: input.referenceId,
        idempotencyKey: input.idempotencyKey,
        balanceAfter: available.toFixed(2),
      },
    });
    await tx.contractBalance.update({
      where: { contractId: input.contractId },
      data: {
        ceiling: money(ceiling).toFixed(2),
        consumed: money(consumed).toFixed(2),
        available: available.toFixed(2),
        version: { increment: 1 },
      },
    });
    return { entry, duplicated: false };
  }

  async snapshot(contractId: string) {
    const balance = await this.prisma.contractBalance.findUnique({ where: { contractId } });
    const agg = await this.prisma.ledgerEntry.aggregate({ where: { contractId }, _sum: { amount: true }, _count: true });
    const ledgerSum = money(dec(agg._sum.amount));
    return {
      ceiling: dec(balance?.ceiling).toFixed(2),
      consumed: dec(balance?.consumed).toFixed(2),
      available: dec(balance?.available).toFixed(2),
      entries: agg._count,
      consistent: ledgerSum.eq(dec(balance?.available)),
    };
  }
}
