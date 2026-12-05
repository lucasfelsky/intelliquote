-- Aditiva e idempotente: "Referencia interna" do forwarder (uso interno; nunca vai no e-mail da PO).
-- Reversivel com: ALTER TABLE "Forwarder" DROP COLUMN IF EXISTS "internalReference";
ALTER TABLE "Forwarder" ADD COLUMN IF NOT EXISTS "internalReference" TEXT;
