import { docsEnabled } from '../common/openapi';
import { loadEnv } from './env';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  ORIGEM_DATABASE_URL: 'postgresql://r:r@localhost:5432/db',
  JWT_SECRET: 'x'.repeat(48),
};

describe('Validação de configuração (fail-fast)', () => {
  it('aceita configuração mínima válida com padrões seguros', () => {
    const e = loadEnv(base);
    expect(e.AI_PROVIDER).toBe('mock');
    expect(e.JWT_TTL_SECONDS).toBe(900);
  });

  it('documentação da API desligada em produção, salvo opt-in explícito', () => {
    expect(docsEnabled(loadEnv(base))).toBe(true);
    expect(docsEnabled(loadEnv({ ...base, NODE_ENV: 'production', JWT_SECRET: 'y'.repeat(48) }))).toBe(false);
    expect(docsEnabled(loadEnv({ ...base, NODE_ENV: 'production', JWT_SECRET: 'y'.repeat(48), API_DOCS_ENABLED: 'true' }))).toBe(true);
    expect(docsEnabled(loadEnv({ ...base, API_DOCS_ENABLED: 'false' }))).toBe(false);
  });

  it('rejeita JWT_SECRET curto', () => {
    expect(() => loadEnv({ ...base, JWT_SECRET: 'curto' })).toThrow(/JWT_SECRET/);
  });

  it('rejeita o segredo de exemplo em produção', () => {
    expect(() =>
      loadEnv({ ...base, NODE_ENV: 'production', JWT_SECRET: 'troque-este-segredo-por-um-valor-aleatorio-com-48-bytes' }),
    ).toThrow(/produção/);
  });

  it('exige credencial quando o provedor real de IA é escolhido', () => {
    expect(() => loadEnv({ ...base, AI_PROVIDER: 'gemini' })).toThrow(/GEMINI_API_KEY/);
    expect(() => loadEnv({ ...base, AI_PROVIDER: 'gemini', GOOGLE_GENAI_USE_VERTEXAI: 'true' })).toThrow(/GOOGLE_CLOUD_PROJECT/);
  });

  it('não vaza valores de segredo na mensagem de erro', () => {
    try {
      loadEnv({ ...base, JWT_SECRET: 'segredo-curto' });
    } catch (e) {
      expect(String(e)).not.toContain('segredo-curto');
    }
  });
});
