import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const DB = 'postgresql://auditoria:auditoria@localhost:5433/auditoria_e2e';
const API_PORT = 3101;
const WEB_PORT = 3100;

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: `node e2e/prepare-db.mjs && node -r ts-node/register/transpile-only apps/api/src/main.ts`,
      cwd: '..',
      url: `http://localhost:${API_PORT}/health`,
      timeout: 180_000,
      reuseExistingServer: false,
      stdout: 'ignore',
      stderr: 'pipe',
      env: {
        NODE_ENV: 'test',
        TS_NODE_PROJECT: resolve(__dirname, '../apps/api/tsconfig.json'),
        PORT: String(API_PORT),
        LOG_LEVEL: 'warn',
        E2E_DATABASE_URL: `${DB}?schema=audit`,
        DATABASE_URL: `${DB}?schema=audit`,
        ORIGEM_DATABASE_URL: 'postgresql://origem_reader:origem_reader@localhost:5433/auditoria_e2e',
        QUEUE_DRIVER: 'inline',
        JWT_SECRET: 'e2e-only-secret-not-used-anywhere-else-0123456789abcdef',
        AUTH_RATE_LIMIT_PER_MIN: '100',
        CORS_ORIGINS: `http://localhost:${WEB_PORT}`,
        AI_PROVIDER: 'mock',
        SEED_PASSWORD: 'Demo@2025!',
      },
    },
    {
      command: `npm run build && node scripts/start-standalone.mjs`,
      cwd: '../apps/web',
      url: `http://localhost:${WEB_PORT}/login`,
      timeout: 240_000,
      reuseExistingServer: false,
      stdout: 'ignore',
      stderr: 'pipe',
      env: { NEXT_DIST_DIR: '.next-e2e', API_URL: `http://localhost:${API_PORT}`, PORT: String(WEB_PORT), HOSTNAME: 'localhost', NEXT_TELEMETRY_DISABLED: '1' },
    },
  ],
});
