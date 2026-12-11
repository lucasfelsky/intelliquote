-- Aditiva e idempotente: quantidade por cotacao (null = usa a da solicitacao) e motivo da edicao de itens da revisao (R2+).
-- Reversivel com (ATENCAO: R2 com quantidade alterada volta a quantidade da solicitacao):
--   ALTER TABLE "IndentQuoteItem" DROP COLUMN IF EXISTS "quantityKg";
--   ALTER TABLE "IndentQuote" DROP COLUMN IF EXISTS "revisionReason";
ALTER TABLE "IndentQuoteItem" ADD COLUMN IF NOT EXISTS "quantityKg" DECIMAL(14,3);
ALTER TABLE "IndentQuote" ADD COLUMN IF NOT EXISTS "revisionReason" TEXT;
