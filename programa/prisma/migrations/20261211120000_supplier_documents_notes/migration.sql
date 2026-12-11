-- Aditiva e idempotente: observacoes internas sobre a documentacao do fornecedor (nunca vai ao portal/e-mail).
-- Reversivel com: ALTER TABLE "Supplier" DROP COLUMN IF EXISTS "documentsNotes";
ALTER TABLE "Supplier" ADD COLUMN IF NOT EXISTS "documentsNotes" TEXT;
