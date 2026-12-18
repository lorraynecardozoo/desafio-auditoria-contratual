import { applyDecorators, type INestApplication } from '@nestjs/common';
import { ApiBody, ApiQuery, DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { z } from 'zod';
import type { Env } from '../config/env';

export const DOCS_PATH = 'docs';

export const docsEnabled = (e: Env) => e.API_DOCS_ENABLED ?? e.NODE_ENV !== 'production';

function jsonSchema(schema: z.ZodType): SchemaObject {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any', target: 'openapi-3.0' });
  return rest as SchemaObject;
}

export const ApiZodBody = (schema: z.ZodType) => ApiBody({ schema: jsonSchema(schema) });

export function ApiZodQuery(schema: z.ZodObject) {
  const { properties = {}, required = [] } = jsonSchema(schema);
  return applyDecorators(
    ...Object.entries(properties).map(([name, s]) => ApiQuery({ name, required: required.includes(name), schema: s as SchemaObject })),
  );
}

export function setupOpenApi(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('Auditoria Contratual API')
    .setDescription(
      [
        'API de auditoria de contratos: exceções, linha do tempo contratual, saldo, propostas da IA e operação.',
        '',
        'Autenticação: chame `POST /auth/login`, copie o `accessToken` e use o botão **Authorize**.',
        'O token expira em minutos e não é guardado pelo navegador.',
        '',
        'Rotas de streaming (`notification-draft`, `ask`) respondem `text/event-stream`.',
      ].join('\n'),
    )
    .setVersion('1.0')
    .addTag('Autenticação', 'Login e usuário atual')
    .addTag('Exceções', 'Inconsistências entre cobrança e contrato, e a decisão do auditor')
    .addTag('Contratos', 'Linha do tempo, saldo, consumo e assistente de IA')
    .addTag('Propostas da IA', 'Eventos extraídos de documentos, aguardando aprovação humana')
    .addTag('Operação', 'Ingestão, jobs e consumo da IA. Restrito ao perfil ADMIN')
    .addTag('Saúde', 'Verificação de disponibilidade')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
    .addSecurityRequirements('bearer')
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup(DOCS_PATH, app, document, {
    jsonDocumentUrl: `${DOCS_PATH}/openapi.json`,
    customSiteTitle: 'Auditoria Contratual API',
    swaggerOptions: { persistAuthorization: false, tryItOutEnabled: true, displayRequestDuration: true },
  });
}
