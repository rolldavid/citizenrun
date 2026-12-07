ALTER TABLE "offices" ADD COLUMN "pay_max_cents" bigint;--> statement-breakpoint
ALTER TABLE "offices" ADD COLUMN "pay_max_period" text;--> statement-breakpoint
ALTER TABLE "offices" ADD COLUMN "pay_max_annual_cents" bigint;--> statement-breakpoint
ALTER TABLE "offices" ADD CONSTRAINT "offices_pay_max_period_check" CHECK ("pay_max_period" in ('meeting', 'day', 'month', 'year')) NOT VALID;--> statement-breakpoint
ALTER TABLE "offices" ADD CONSTRAINT "offices_pay_max_cents_check" CHECK ("pay_max_cents" >= 0 and "pay_max_annual_cents" >= 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "offices" VALIDATE CONSTRAINT "offices_pay_max_period_check";--> statement-breakpoint
ALTER TABLE "offices" VALIDATE CONSTRAINT "offices_pay_max_cents_check";
