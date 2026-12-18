import { AbilityBuilder, subject as caslSubject, type PureAbility } from '@casl/ability';
import { createPrismaAbility, type PrismaQuery, type Subjects } from '@casl/prisma';
import type { AuditFinding, Contract, ExtractionProposal } from '@prisma/client';
import type { AuthUser } from './auth-user';

export type Action = 'manage' | 'read' | 'decide' | 'draft' | 'ask' | 'review' | 'consume' | 'operate';
export type AppSubjects =
  | Subjects<{ AuditFinding: AuditFinding; Contract: Contract; ExtractionProposal: ExtractionProposal }>
  | 'Ingestion'
  | 'AiOps'
  | 'all';
export type AppAbility = PureAbility<[Action, AppSubjects], PrismaQuery>;

export function defineAbilityFor(user: AuthUser): AppAbility {
  const { can, build } = new AbilityBuilder<AppAbility>(createPrismaAbility);

  if (user.role === 'ADMIN') {
    can('manage', 'all');
    return build();
  }

  const scope = { regional: { in: user.regionais } };
  can('read', 'Contract', scope);
  can('ask', 'Contract', scope);
  can(['read', 'decide', 'draft'], 'AuditFinding', scope);
  can('read', 'ExtractionProposal', scope);

  if (user.role === 'GESTOR') {
    can('review', 'ExtractionProposal', scope);
    can('consume', 'Contract', scope);
  }
  return build();
}

export const subject = caslSubject;
