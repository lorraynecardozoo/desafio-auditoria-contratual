import { JwtService } from '@nestjs/jwt';
import { env } from '../config/env';
import { JWT_AUDIENCE, JWT_ISSUER } from '../modules/auth/auth.service';

// Atrás do BFF todos chegam pelo mesmo IP: a cota é por usuário e, no login, por conta.
let verifier: JwtService | undefined;
const jwt = () => (verifier ??= new JwtService({ secret: env().JWT_SECRET }));

type Req = { headers?: Record<string, unknown>; body?: unknown; ip?: string };

export async function accountTracker(req: Req): Promise<string> {
  const auth = req.headers?.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    try {
      const { sub } = await jwt().verifyAsync<{ sub?: string }>(auth.slice(7).trim(), {
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
        algorithms: ['HS256'],
      });
      if (sub) return `user:${sub}`;
    } catch {
    }
  }
  return `ip:${req.ip ?? 'unknown'}`;
}

export function loginTracker(req: Req): string {
  const email = (req.body as { email?: unknown } | undefined)?.email;
  if (typeof email === 'string' && email.trim()) return `login:${email.trim().toLowerCase().slice(0, 254)}`;
  return `ip:${req.ip ?? 'unknown'}`;
}
