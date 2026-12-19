import { z } from 'zod';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
const KNOWN_WEAK_SECRETS = ['troque-este-segredo-por-um-valor-aleatorio-com-48-bytes', 'secret', 'changeme'];

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    PROCESS_ROLE: z.enum(['api', 'worker']).default('api'),

    DATABASE_URL: z.string().url(),
    ORIGEM_DATABASE_URL: z.string().url(),
    REDIS_URL: z.string().url().default('redis://localhost:6380'),
    QUEUE_DRIVER: z.enum(['bullmq', 'inline']).default('bullmq'),

    JWT_SECRET: z.string().min(32, 'JWT_SECRET precisa de pelo menos 32 caracteres'),
    JWT_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    AUTH_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).max(1000).default(5),
    API_DOCS_ENABLED: bool.optional(),
    CORS_ORIGINS: z
      .string()
      .default('http://localhost:3000')
      .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),

    AI_PROVIDER: z.enum(['mock', 'gemini']).default('mock'),
    GEMINI_MODEL: z.string().min(1).default('gemini-3.5-flash-lite'),
    GEMINI_THINKING_LEVEL: z.enum(['minimal', 'low', 'medium', 'high']).default('minimal'),
    GOOGLE_GENAI_USE_VERTEXAI: bool.default(false),
    GOOGLE_CLOUD_PROJECT: z.string().optional().default(''),
    GOOGLE_CLOUD_LOCATION: z.string().default('us-central1'),
    GEMINI_API_KEY: z.string().optional().default(''),
    AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(20_000),
    AI_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(4),
    AI_CIRCUIT_FAILURE_THRESHOLD: z.coerce.number().int().min(1).max(100).default(5),
    AI_CIRCUIT_RESET_MS: z.coerce.number().int().min(1000).default(30_000),
    AI_MAX_INPUT_CHARS: z.coerce.number().int().min(1000).max(1_000_000).default(60_000),
    AI_MOCK_STREAM_LATENCY_MS: z.coerce.number().int().min(0).max(30_000).default(5500),
    AI_MOCK_FAILURE_RATE: z.coerce.number().min(0).max(1).default(0),
    AI_PRICE_INPUT_PER_MTOK: z.coerce.number().min(0).default(0.3),
    AI_PRICE_OUTPUT_PER_MTOK: z.coerce.number().min(0).default(2.5),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && KNOWN_WEAK_SECRETS.includes(env.JWT_SECRET)) {
      ctx.addIssue({ code: 'custom', path: ['JWT_SECRET'], message: 'JWT_SECRET de exemplo não pode ser usado em produção' });
    }
    if (env.AI_PROVIDER === 'gemini' && !env.GOOGLE_GENAI_USE_VERTEXAI && !env.GEMINI_API_KEY) {
      ctx.addIssue({ code: 'custom', path: ['GEMINI_API_KEY'], message: 'AI_PROVIDER=gemini exige GEMINI_API_KEY ou GOOGLE_GENAI_USE_VERTEXAI=true' });
    }
    if (env.AI_PROVIDER === 'gemini' && env.GOOGLE_GENAI_USE_VERTEXAI && !env.GOOGLE_CLOUD_PROJECT) {
      ctx.addIssue({ code: 'custom', path: ['GOOGLE_CLOUD_PROJECT'], message: 'Vertex AI exige GOOGLE_CLOUD_PROJECT' });
    }
  });

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Configuração inválida: ${problems}`);
  }
  return parsed.data;
}

export function env(): Env {
  cached ??= loadEnv();
  return cached;
}

export function resetEnvCache() {
  cached = undefined;
}

export const ENV = Symbol('ENV');
