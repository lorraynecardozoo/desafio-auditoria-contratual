import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC, type AuthedRequest } from '../../common/http';
import { defineAbilityFor, type AppAbility } from './ability.factory';
import { AuthService } from './auth.service';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException('Autenticação necessária');
    req.user = await this.auth.verify(header.slice(7).trim());
    req.ability = defineAbilityFor(req.user);
    return true;
  }
}

export type PolicyCheck = (ability: AppAbility) => boolean;
export const CHECK_POLICIES = 'checkPolicies';
export const CheckPolicies = (...checks: PolicyCheck[]) => SetMetadata(CHECK_POLICIES, checks);

@Injectable()
export class PoliciesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const checks = this.reflector.getAllAndOverride<PolicyCheck[]>(CHECK_POLICIES, [ctx.getHandler(), ctx.getClass()]) ?? [];
    if (!checks.length) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!req.ability || !checks.every((c) => c(req.ability))) throw new ForbiddenException('Permissão insuficiente');
    return true;
  }
}
