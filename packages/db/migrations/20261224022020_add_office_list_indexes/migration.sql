CREATE INDEX "office_issues_list" ON "office_issues" ("issue_id","office_id","relevance");--> statement-breakpoint
CREATE INDEX "offices_list" ON "offices" ("state","id","office_type_id","jurisdiction_id","district_id","rank_base","overall_base","scale","pivot","term_factor","ease","pay_sort_cents","term_pay_cents","effective_hourly_cents","next_filing_deadline","pay_annual_cents","fits_day_job","hours_per_week") WHERE "retired_at" is null and not "placeholder";--> statement-breakpoint
-- An index-only read visits the table for each page changed since the last vacuum, so both tables are
-- vacuumed after one row in a hundred has changed, not one in five.
ALTER TABLE "offices" SET (autovacuum_vacuum_scale_factor = 0.01, autovacuum_vacuum_insert_scale_factor = 0.01);--> statement-breakpoint
ALTER TABLE "office_issues" SET (autovacuum_vacuum_scale_factor = 0.01, autovacuum_vacuum_insert_scale_factor = 0.01);