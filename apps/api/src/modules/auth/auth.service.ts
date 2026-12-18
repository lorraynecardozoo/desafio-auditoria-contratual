import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { env } from '../../config/env';
import { PrismaService } from '../../infra/prisma.service';
import type { AuthUser } from './auth-user';
import { DUMMY_HASH, verifyPassword } from './password';

export const JWT_ISSUER = 'auditoria-api';
export const JWT_AUDIENCE = 'auditoria-cockpit';

interface TokenPayload {
  sub: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async login(email: string, password: string) {
    const user = await this.prisma.appUser.findUnique({ where: { email: email.toLowerCase() } });
    const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !user.active || !ok) throw new UnauthorizedException('Credenciais inválidas');

    const ttl = env().JWT_TTL_SECONDS;
    // Papel e regionais são relidos a cada requisição: revogar acesso vale na hora.
    const accessToken = await this.jwt.signAsync({ sub: user.id } satisfies TokenPayload, {
      expiresIn: ttl,
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      algorithm: 'HS256',
    });
    return { accessToken, expiresIn: ttl, user: this.toAuthUser(user) };
  }

  async verify(token: string): Promise<AuthUser> {
    let payload: TokenPayload;
    try {
      payload = await this.jwt.verifyAsync<TokenPayload>(token, { issuer: JWT_ISSUER, audience: JWT_AUDIENCE, algorithms: ['HS256'] });
    } catch {
      throw new UnauthorizedException('Sessão inválida ou expirada');
    }
    const user = await this.prisma.appUser.findUnique({ where: { id: payload.sub } });
    if (!user || !user.active) throw new UnauthorizedException('Sessão inválida ou expirada');
    return this.toAuthUser(user);
  }

  private toAuthUser(u: { id: string; email: string; name: string; role: AuthUser['role']; regionais: string[] }): AuthUser {
    return { id: u.id, email: u.email, name: u.name, role: u.role, regionais: u.regionais };
  }
}
