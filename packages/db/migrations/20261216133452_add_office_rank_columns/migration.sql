-- T-offices: the stored pay sorts, relevance basis and combined rank (D-943 item 4), and the
-- body-level record count (D-948). Nullable columns first, then their checks, then the indexes.
ALTER TABLE "offices" ADD COLUMN "pay_sort_cents" bigint;--> statement-breakpoint
ALTER TABLE "offices" ADD COLUMN "pay_sort_basis" text;--> statement-breakpoint
ALTER TABLE "offices" ADD COLUMN "term_pay_cents" bigint;--> statement-breakpoint
ALTER TABLE "offices" ADD COLUMN "effective_hourly_cents" bigint;--> statement-breakpoint
ALTER TABLE "offices" ADD COLUMN "pay_factor" numeric;--> statement-breakpoint
ALTER TABLE "offices" ADD COLUMN "relevance_basis" text;--> statement-breakpoint
ALTER TABLE "offices" ADD COLUMN "confidence_factor" numeric;--> statement-breakpoint
ALTER TABLE "offices" ADD COLUMN "overall_base" numeric;--> statement-breakpoint
ALTER TABLE "offices" ADD COLUMN "retention_only" boolean;--> statement-breakpoint
ALTER TABLE "offices" ADD COLUMN "record_activity" integer;--> statement-breakpoint
ALTER TABLE "offices" ADD CONSTRAINT "offices_pay_sort_basis_check" CHECK ("pay_sort_basis" in ('annual', 'up_to')) NOT VALID;--> statement-breakpoint
ALTER TABLE "offices" ADD CONSTRAINT "offices_relevance_basis_check" CHECK ("relevance_basis" in ('quoted', 'record_activity', 'default')) NOT VALID;--> statement-breakpoint
ALTER TABLE "offices" VALIDATE CONSTRAINT "offices_pay_sort_basis_check";--> statement-breakpoint
ALTER TABLE "offices" VALIDATE CONSTRAINT "offices_relevance_basis_check";--> statement-breakpoint
CREATE INDEX "offices_state_pay_sort" ON "offices" ("state","pay_sort_cents" DESC NULLS LAST,"id") WHERE "retired_at" is null;--> statement-breakpoint
CREATE INDEX "offices_state_pay_term" ON "offices" ("state","term_pay_cents" DESC NULLS LAST,"id") WHERE "retired_at" is null;--> statement-breakpoint
CREATE INDEX "offices_state_pay_hourly" ON "offices" ("state","effective_hourly_cents" DESC NULLS LAST,"id") WHERE "retired_at" is null;--> statement-breakpoint
CREATE INDEX "offices_state_overall" ON "offices" ("state","overall_base" DESC NULLS LAST,"id") WHERE "retired_at" is null and not "placeholder";
