import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { DOCS_PATH, docsEnabled, setupOpenApi } from './common/openapi';
import { env } from './config/env';
import { AppModule } from './app.module';

export async function createApp() {
  const e = env();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  const common = { crossOriginResourcePolicy: { policy: 'same-site' as const }, hsts: e.NODE_ENV === 'production' };
  const apiHeaders = helmet({ ...common, contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } } });
  const docsHeaders = helmet({
    ...common,
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        formAction: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
  });
  const docs = docsEnabled(e);
  app.use((req: { path: string }, res: unknown, next: () => void) =>
    (docs && req.path.startsWith(`/${DOCS_PATH}`) ? docsHeaders : apiHeaders)(req as never, res as never, next),
  );
  app.useBodyParser('json', { limit: '64kb' });
  app.enableCors({
    origin: e.CORS_ORIGINS,
    methods: ['GET', 'POST'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Request-Id'],
    credentials: false,
    maxAge: 600,
  });
  if (docs) setupOpenApi(app);
  app.enableShutdownHooks();
  return app;
}

async function bootstrap() {
  const app = await createApp();
  await app.listen(env().PORT, '0.0.0.0');
}

if (require.main === module) {
  void bootstrap();
}
