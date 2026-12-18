-- Exclusão mútua da ingestão segura para pool de conexões (advisory locks de SESSÃO não são,
-- pois lock e unlock podem cair em conexões diferentes do pool).
CREATE UNIQUE INDEX "ingestion_run_single_running_key" ON "ingestion_run" ("status") WHERE "status" = 'RUNNING';
