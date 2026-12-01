-- 01/12/2026 — Cartões: compra cancelada (em vez de excluir), estorno parcial
-- e conferência de parcelas recebidas.
ALTER TABLE "card_sales"
  ADD COLUMN "status" TEXT NOT NULL DEFAULT 'ATIVA',
  ADD COLUMN "canceled_at" TIMESTAMP(3),
  ADD COLUMN "cancel_reason" TEXT,
  ADD COLUMN "refund_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "refunded_at" TIMESTAMP(3),
  ADD COLUMN "refund_note" TEXT;

CREATE TABLE "card_installments_paid" (
    "id" UUID NOT NULL,
    "sale_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "paid_at" DATE NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "card_installments_paid_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "card_installments_paid_sale_id_number_key" ON "card_installments_paid"("sale_id", "number");
ALTER TABLE "card_installments_paid" ADD CONSTRAINT "card_installments_paid_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "card_sales"("id") ON DELETE CASCADE ON UPDATE CASCADE;
