import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { loginTracker } from '../../common/throttle';
import { z } from 'zod';
import { ApiZodBody } from '../../common/openapi';
import { CurrentUser, Public, ZodPipe } from '../../common/http';
import { env } from '../../config/env';
import type { AuthUser } from './auth-user';
import { AuthService } from './auth.service';

const loginSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    password: z.string().min(1).max(200),
  })
  .strict();

@ApiTags('Autenticação')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Throttle({ default: { limit: () => env().AUTH_RATE_LIMIT_PER_MIN, ttl: 60_000, getTracker: loginTracker } })
  @ApiSecurity({})
  @ApiOperation({ summary: 'Autentica e devolve o token de acesso', description: 'Limite de tentativas por conta. E-mail inexistente e senha errada têm a mesma resposta.' })
  @ApiZodBody(loginSchema)
  @Post('login')
  @HttpCode(200)
  login(@Body(new ZodPipe(loginSchema)) body: z.infer<typeof loginSchema>) {
    return this.auth.login(body.email, body.password);
  }

  @ApiOperation({ summary: 'Usuário autenticado, papel e regionais' })
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return user;
  }
}
