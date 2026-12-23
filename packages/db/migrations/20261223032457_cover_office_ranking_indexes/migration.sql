-- Six indexes of the loaded civic tables gain INCLUDE columns, so that ranking an office, a map tile, an
-- office's issues and a power's offices read the index alone and not one wide offices row, or one page
-- per issue or power. Names, key columns and order do not change, so the previous code uses them as before.
-- The builds block only writes to the three tables, which the loads alone make; the swaps at the end
-- hold their lock for the time of a rename.
set lock_timeout = '5s';--> statement-breakpoint
CREATE UNIQUE INDEX "office_issues_pkey_cover" ON "office_issues" ("office_id","issue_id") INCLUDE ("relevance");--> statement-breakpoint
CREATE INDEX "office_powers_power_cover" ON "office_powers" ("power_id","relevance" DESC) INCLUDE ("office_id");--> statement-breakpoint
CREATE INDEX "offices_state_rank_cover" ON "offices" ("state","rank_base" DESC NULLS LAST,"id") INCLUDE ("ease","scale","pivot","term_factor","placeholder","district_id","office_type_id") WHERE "retired_at" is null;--> statement-breakpoint
CREATE INDEX "offices_state_spt_cover" ON "offices" ("state",("scale" * "pivot" * "term_factor") DESC NULLS LAST,"id") INCLUDE ("scale","pivot","term_factor","placeholder") WHERE "retired_at" is null;--> statement-breakpoint
CREATE INDEX "offices_state_overall_cover" ON "offices" ("state","overall_base" DESC NULLS LAST,"id") INCLUDE ("ease","scale","pivot","term_factor","pay_factor","confidence_factor") WHERE "retired_at" is null and not "placeholder";--> statement-breakpoint
CREATE INDEX "offices_district_cover" ON "offices" ("district_id") INCLUDE ("id","retired_at","state","office_type_id","rank_base","placeholder","ease","next_filing_deadline","scale","pivot","term_factor","pay_annual_cents","pay_kind");--> statement-breakpoint
ALTER TABLE "office_issues" DROP CONSTRAINT "office_issues_pkey", ADD CONSTRAINT "office_issues_pkey" PRIMARY KEY USING INDEX "office_issues_pkey_cover";--> statement-breakpoint
DROP INDEX "office_powers_power";--> statement-breakpoint
ALTER INDEX "office_powers_power_cover" RENAME TO "office_powers_power";--> statement-breakpoint
DROP INDEX "offices_state_rank";--> statement-breakpoint
ALTER INDEX "offices_state_rank_cover" RENAME TO "offices_state_rank";--> statement-breakpoint
DROP INDEX "offices_state_spt";--> statement-breakpoint
ALTER INDEX "offices_state_spt_cover" RENAME TO "offices_state_spt";--> statement-breakpoint
DROP INDEX "offices_state_overall";--> statement-breakpoint
ALTER INDEX "offices_state_overall_cover" RENAME TO "offices_state_overall";--> statement-breakpoint
DROP INDEX "offices_district";--> statement-breakpoint
ALTER INDEX "offices_district_cover" RENAME TO "offices_district";
