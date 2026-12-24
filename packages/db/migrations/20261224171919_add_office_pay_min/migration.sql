-- T-offices: the least a law lets the body pay, shown only and never pay (D-1111)
ALTER TABLE "offices" ADD COLUMN "pay_min_cents" bigint;--> statement-breakpoint
ALTER TABLE "offices" ADD COLUMN "pay_min_period" text;--> statement-breakpoint
ALTER TABLE "offices" ADD COLUMN "pay_min_annual_cents" bigint;--> statement-breakpoint
ALTER TABLE "offices" ADD CONSTRAINT "offices_pay_min_period_check" CHECK ("pay_min_period" in ('meeting', 'day', 'month', 'year')) NOT VALID;--> statement-breakpoint
ALTER TABLE "offices" ADD CONSTRAINT "offices_pay_min_cents_check" CHECK ("pay_min_cents" >= 0 and "pay_min_annual_cents" >= 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "offices" VALIDATE CONSTRAINT "offices_pay_min_period_check";--> statement-breakpoint
ALTER TABLE "offices" VALIDATE CONSTRAINT "offices_pay_min_cents_check";
