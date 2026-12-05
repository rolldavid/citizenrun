ALTER TABLE "officeholders" ADD COLUMN "term_end" date, ADD COLUMN "field_meta" jsonb DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "results" ADD COLUMN "yes_votes" integer, ADD COLUMN "no_votes" integer, ADD COLUMN "retained" boolean;--> statement-breakpoint
ALTER TABLE "elections" DROP CONSTRAINT "elections_kind_check", ADD CONSTRAINT "elections_kind_check" CHECK ("kind" in ('primary', 'general', 'primary_runoff', 'general_runoff', 'special', 'retention'));--> statement-breakpoint
ALTER TABLE "results" DROP CONSTRAINT "results_kind_check", ADD CONSTRAINT "results_kind_check" CHECK ("kind" in ('primary', 'general', 'primary_runoff', 'general_runoff', 'special', 'retention'));--> statement-breakpoint
ALTER TABLE "results" ADD CONSTRAINT "results_retention_check" CHECK ("kind" = 'retention' or ("yes_votes" is null and "no_votes" is null and "retained" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "results" VALIDATE CONSTRAINT "results_retention_check";
