-- T-results: the first day in office of a row's winners and what it rests on (D-1134). Both columns are
-- nullable with no default, so the table is not rewritten and the previous code keeps writing its rows.
ALTER TABLE "results" ADD COLUMN "takes_office_on" date;--> statement-breakpoint
ALTER TABLE "results" ADD COLUMN "takes_office_basis" text;--> statement-breakpoint
ALTER TABLE "results" ADD CONSTRAINT "results_takes_office_basis_check" CHECK ("takes_office_basis" in ('cited_term_start', 'window_start', 'unknown_start')) NOT VALID;--> statement-breakpoint
ALTER TABLE "results" ADD CONSTRAINT "results_takes_office_on_check" CHECK (("takes_office_on" is not null) = ("takes_office_basis" is not distinct from 'cited_term_start')) NOT VALID;--> statement-breakpoint
ALTER TABLE "results" VALIDATE CONSTRAINT "results_takes_office_basis_check";--> statement-breakpoint
ALTER TABLE "results" VALIDATE CONSTRAINT "results_takes_office_on_check";
