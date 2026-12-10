-- Installments: tell tuition payments (surplus rolls over) apart from one-off fees.
ALTER TABLE "payments" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'TUITION';
