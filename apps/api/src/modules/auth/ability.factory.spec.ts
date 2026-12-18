import { accessibleBy } from '@casl/prisma';
import { defineAbilityFor, subject } from './ability.factory';
import type { AuthUser } from './auth-user';
import { DUMMY_HASH, hashPassword, verifyPassword } from './password';

const user = (role: AuthUser['role'], regionais: string[]): AuthUser => ({ id: 'u', email: 'e', name: 'n', role, regionais });
const finding = (regional: string) => subject('AuditFinding', { regional } as never);
const proposal = (regional: string) => subject('ExtractionProposal', { regional } as never);

describe('Autorização (CASL) — isolamento por regional', () => {
  const auditorSudeste = defineAbilityFor(user('AUDITOR', ['SUDESTE']));
  const gestorSul = defineAbilityFor(user('GESTOR', ['SUL']));
  const admin = defineAbilityFor(user('ADMIN', []));

  it('auditor lê e decide achados apenas da sua regional', () => {
    expect(auditorSudeste.can('read', finding('SUDESTE'))).toBe(true);
    expect(auditorSudeste.can('decide', finding('SUDESTE'))).toBe(true);
    expect(auditorSudeste.can('read', finding('SUL'))).toBe(false);
    expect(auditorSudeste.can('decide', finding('NORDESTE'))).toBe(false);
  });

  it('auditor NÃO revisa propostas de IA (segregação de funções)', () => {
    expect(auditorSudeste.can('review', proposal('SUDESTE'))).toBe(false);
  });

  it('gestor revisa propostas apenas da sua regional', () => {
    expect(gestorSul.can('review', proposal('SUL'))).toBe(true);
    expect(gestorSul.can('review', proposal('SUDESTE'))).toBe(false);
  });

  it('somente admin opera ingestão e IA', () => {
    expect(gestorSul.can('operate', 'Ingestion')).toBe(false);
    expect(admin.can('operate', 'Ingestion')).toBe(true);
    expect(admin.can('review', proposal('QUALQUER'))).toBe(true);
  });

  it('as regras viram filtro de consulta (isolamento aplicado no SQL)', () => {
    expect(accessibleBy(auditorSudeste, 'read').AuditFinding).toEqual({ OR: [{ regional: { in: ['SUDESTE'] } }] });
  });

  it('usuário sem regionais não enxerga nada', () => {
    const none = defineAbilityFor(user('AUDITOR', []));
    expect(none.can('read', finding('SUDESTE'))).toBe(false);
  });
});

describe('Hash de senha (scrypt)', () => {
  it('verifica a senha correta e rejeita a incorreta', async () => {
    const h = await hashPassword('Senha-Forte-123');
    expect(h.startsWith('scrypt')).toBe(true);
    expect(await verifyPassword('Senha-Forte-123', h)).toBe(true);
    expect(await verifyPassword('senha-forte-123', h)).toBe(false);
  });

  it('usa salt aleatório (mesma senha => hashes diferentes)', async () => {
    expect(await hashPassword('x')).not.toBe(await hashPassword('x'));
  });

  it('hash fictício nunca valida e formato inválido é rejeitado sem exceção', async () => {
    expect(await verifyPassword('qualquer', DUMMY_HASH)).toBe(false);
    expect(await verifyPassword('qualquer', 'md5:abc')).toBe(false);
  });
});
