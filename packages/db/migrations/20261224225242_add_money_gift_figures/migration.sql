-- T-money_person_cycles, T-money_scopes, T-finance_filer_links: gift figures from five donors, small
-- donor money, itemisation thresholds, the no_report coverage and the auto_link method (D-1110, D-1117).
-- Every column is nullable with no default, so no table is rewritten, and every existing row passes
-- every check. The two widened checks keep each value the previous code writes.
ALTER TABLE "money_person_cycles" ADD COLUMN "gift_donor_count" integer;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "gift_count" integer;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "gift_cents" bigint;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "gift_median_cents" bigint;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "gift_through" date;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "small_donor_cents" bigint;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "itemisation_threshold_cents" bigint;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "no_report_reason" text;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "no_report_threshold_cents" bigint;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "no_report_url" text;--> statement-breakpoint
ALTER TABLE "money_scopes" ADD COLUMN "itemisation_rule_url" text;--> statement-breakpoint
ALTER TABLE "finance_filer_links" ADD CONSTRAINT "finance_filer_links_auto_link_check" CHECK (method <> 'auto_link' or (filer_kind = 'state_filer' and scope <> 'federal' and reviewed_on is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD CONSTRAINT "money_person_cycles_gifts_check" CHECK ((gift_donor_count is null and gift_count is null and gift_cents is null
        and gift_median_cents is null and gift_through is null)
    or (gift_donor_count is not null and gift_count is not null and gift_cents is not null
        and gift_median_cents is not null and gift_through is not null
        and gift_donor_count >= 5 and gift_count >= gift_donor_count
        and gift_cents > 0 and gift_median_cents > 0)) NOT VALID;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD CONSTRAINT "money_person_cycles_small_donor_check" CHECK (small_donor_cents is null or (scope <> 'federal' and small_donor_cents >= 0)) NOT VALID;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD CONSTRAINT "money_person_cycles_itemisation_check" CHECK (itemisation_threshold_cents >= 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD CONSTRAINT "money_person_cycles_no_report_check" CHECK ((coverage <> 'no_report' and no_report_reason is null and no_report_threshold_cents is null
        and no_report_url is null)
    or (coverage = 'no_report' and no_report_reason is not null
        and no_report_reason in ('office_exempt', 'declared_under', 'none_listed', 'none_on_file')
        and no_report_url is not null and no_report_url like 'https://%'
        and (no_report_threshold_cents is null or no_report_threshold_cents > 0)
        and (no_report_reason not in ('declared_under', 'none_on_file') or no_report_threshold_cents is not null))) NOT VALID;--> statement-breakpoint
ALTER TABLE "money_scopes" ADD CONSTRAINT "money_scopes_itemisation_rule_url_check" CHECK (itemisation_rule_url like 'https://%') NOT VALID;--> statement-breakpoint
ALTER TABLE "finance_filer_links" DROP CONSTRAINT "finance_filer_links_method_check", ADD CONSTRAINT "finance_filer_links_method_check" CHECK (method in (
    'congress_legislators', 'candidate_master_match', 'linked_committee_match', 'state_rule', 'name_match', 'admin',
    'auto_link')) NOT VALID;--> statement-breakpoint
ALTER TABLE "money_person_cycles" DROP CONSTRAINT "money_person_cycles_coverage_check", ADD CONSTRAINT "money_person_cycles_coverage_check" CHECK (coverage in (
    'covered', 'no_committee_link', 'no_registration', 'race_pending', 'window_gap', 'not_covered', 'no_data_source',
    'no_report')) NOT VALID;--> statement-breakpoint
ALTER TABLE "finance_filer_links" VALIDATE CONSTRAINT "finance_filer_links_auto_link_check";--> statement-breakpoint
ALTER TABLE "money_person_cycles" VALIDATE CONSTRAINT "money_person_cycles_gifts_check";--> statement-breakpoint
ALTER TABLE "money_person_cycles" VALIDATE CONSTRAINT "money_person_cycles_small_donor_check";--> statement-breakpoint
ALTER TABLE "money_person_cycles" VALIDATE CONSTRAINT "money_person_cycles_itemisation_check";--> statement-breakpoint
ALTER TABLE "money_person_cycles" VALIDATE CONSTRAINT "money_person_cycles_no_report_check";--> statement-breakpoint
ALTER TABLE "money_scopes" VALIDATE CONSTRAINT "money_scopes_itemisation_rule_url_check";--> statement-breakpoint
ALTER TABLE "finance_filer_links" VALIDATE CONSTRAINT "finance_filer_links_method_check";--> statement-breakpoint
ALTER TABLE "money_person_cycles" VALIDATE CONSTRAINT "money_person_cycles_coverage_check";
