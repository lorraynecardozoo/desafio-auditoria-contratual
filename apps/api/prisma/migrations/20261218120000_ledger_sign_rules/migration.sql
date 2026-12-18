-- Correções de teto vindas da origem (coluna fixa de aditivo alterada para menos) são
-- registradas como ADITIVO_VALOR negativo: o razão continua append-only, sem sobrescrita.
ALTER TABLE "ledger_entry" DROP CONSTRAINT "ledger_entry_sign_chk";
ALTER TABLE "ledger_entry"
  ADD CONSTRAINT "ledger_entry_sign_chk" CHECK (
       ("type" = 'CONSUMO'       AND "valor" < 0)
    OR ("type" = 'ESTORNO'       AND "valor" > 0)
    OR ("type" = 'TETO_INICIAL'  AND "valor" > 0)
    OR ("type" = 'ADITIVO_VALOR' AND "valor" <> 0)
  );
