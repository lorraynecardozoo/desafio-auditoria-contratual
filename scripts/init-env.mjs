import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const envFile = resolve(root, '.env');
if (!existsSync(envFile)) {
  const example = readFileSync(resolve(root, '.env.example'), 'utf8');
  const secret = randomBytes(48).toString('base64url');
  writeFileSync(envFile, example.replace(/^JWT_SECRET=.*$/m, `JWT_SECRET=${secret}`), { mode: 0o600 });
  console.log('✔ .env criado com JWT_SECRET aleatório');
} else {
  console.log('• .env já existe (mantido)');
}
const apiEnv = resolve(root, 'apps/api/.env');
if (!existsSync(apiEnv)) {
  try {
    symlinkSync('../../.env', apiEnv);
  } catch {
    copyFileSync(envFile, apiEnv);
  }
  console.log('✔ apps/api/.env vinculado');
}
