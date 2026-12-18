import { cpSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = process.env.NEXT_DIST_DIR || '.next';
const out = resolve(web, dist, 'standalone/apps/web');
if (!existsSync(resolve(out, 'server.js'))) throw new Error('Rode "npm run build" antes.');
cpSync(resolve(web, dist, 'static'), resolve(out, dist, 'static'), { recursive: true });
if (existsSync(resolve(web, 'public'))) cpSync(resolve(web, 'public'), resolve(out, 'public'), { recursive: true });
process.env.PORT ??= '3000';
process.env.HOSTNAME ??= '127.0.0.1';
await import(resolve(out, 'server.js'));
