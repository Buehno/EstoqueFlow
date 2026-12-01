-- 01/12/2026
-- 1) Item temporário em estoque: fora da contagem de itens efetivos e do alerta de compra.
ALTER TABLE "products" ADD COLUMN "temporary" BOOLEAN NOT NULL DEFAULT false;

-- 2) Editar/excluir produto passa a ser uma permissão própria (EDITAR_PRODUTOS),
--    que nenhum papel tem de fábrica além do proprietário. Pedido: só a Daniele.
UPDATE "users"
   SET "permission_overrides" = COALESCE("permission_overrides", '{}'::jsonb) || '{"EDITAR_PRODUTOS": true}'::jsonb
 WHERE lower("name") LIKE 'daniele%';

-- 3) Recebíveis de cartão.
CREATE TABLE "card_brands" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "card_brands_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "card_rates" (
    "id" UUID NOT NULL,
    "brand_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "fee_percent" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "settlement_days" INTEGER NOT NULL DEFAULT 0,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "card_rates_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "card_sales" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "sale_date" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "brand_id" UUID,
    "brand_name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "fee_percent" DECIMAL(7,4) NOT NULL,
    "settlement_days" INTEGER NOT NULL DEFAULT 0,
    "installments" INTEGER NOT NULL DEFAULT 1,
    "net_amount" DECIMAL(14,2) NOT NULL,
    "first_due_date" DATE NOT NULL,
    "notes" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "card_sales_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "card_brands_company_id_name_key" ON "card_brands"("company_id", "name");
CREATE UNIQUE INDEX "card_rates_brand_id_type_key" ON "card_rates"("brand_id", "type");
CREATE INDEX "card_sales_company_id_sale_date_idx" ON "card_sales"("company_id", "sale_date");
CREATE INDEX "card_sales_company_id_brand_id_idx" ON "card_sales"("company_id", "brand_id");
ALTER TABLE "card_brands" ADD CONSTRAINT "card_brands_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "card_rates" ADD CONSTRAINT "card_rates_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "card_brands"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "card_sales" ADD CONSTRAINT "card_sales_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "card_sales" ADD CONSTRAINT "card_sales_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "card_brands"("id") ON DELETE SET NULL ON UPDATE CASCADE;
