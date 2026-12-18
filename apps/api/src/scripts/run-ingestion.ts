/* eslint-disable no-console */
import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AiModule, AuditCoreModule, InfraModule, IngestionModule } from '../app.module';
import { IngestionService } from '../modules/ingestion/ingestion.service';

@Module({ imports: [InfraModule, AuditCoreModule, AiModule, IngestionModule] })
class CliModule {}

async function main() {
  const app = await NestFactory.createApplicationContext(CliModule, { logger: ['error', 'warn', 'log'] });
  const r = await app.get(IngestionService).run();
  console.log(JSON.stringify(r, null, 2));
  await app.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
