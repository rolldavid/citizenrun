-- T-money_person_cycles, T-money_win_benchmarks, T-money_category_breakdowns, T-money_scopes,
-- T-jurisdictions, and the new T-money_reports and T-money_seat_cycles. Every added column is nullable
-- with no default, so no table is rewritten, the previous code keeps writing its rows, and null means
-- not given. No new check reads an older column, so the previous code can never meet one, and the two
-- widened scope checks keep each value it writes. The money tables are small and validated here;
-- jurisdictions has no value yet in the new column, so its check holds for every row written from now on
-- and its rows are not read under the lock of this migration.
--
-- Everything pending runs in one transaction, so each lock is held to its end. The order is that of a
-- money load, which reads money_scopes before anything else and then writes the person cycles, the
-- breakdowns and the benchmarks: money_scopes first, so this waits for a running load while it holds
-- nothing, and neither can wait for the other. jurisdictions, offices and people, which every page
-- reads, are locked last, once no money table can keep this waiting.
CREATE TABLE "money_reports" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "money_reports_source_key_key" UNIQUE,
	"scope" text NOT NULL,
	"cycle" integer NOT NULL,
	"filer_kind" text NOT NULL,
	"fec_committee_id" text,
	"state_filer_id" text,
	"report_name" text,
	"coverage_from" date NOT NULL,
	"coverage_through" date NOT NULL,
	"filed_on" date,
	"receipts_cents" bigint,
	"spent_cents" bigint,
	"cash_on_hand_cents" bigint,
	"debts_cents" bigint,
	"source_url" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "money_reports_scope_check" CHECK (scope = 'federal' or scope ~ '^[A-Z]{2}(-[A-Z0-9]{2,8})?$'),
	CONSTRAINT "money_reports_cycle_check" CHECK (cycle between 1976 and 2100 and (scope <> 'federal' or cycle % 2 = 0)),
	CONSTRAINT "money_reports_filer_check" CHECK ((filer_kind = 'fec_committee' and scope = 'federal' and fec_committee_id is not null
        and fec_committee_id ~ '^C[0-9]{8}$' and state_filer_id is null)
    or (filer_kind = 'state_filer' and scope <> 'federal' and fec_committee_id is null and state_filer_id is not null)),
	CONSTRAINT "money_reports_name_check" CHECK (char_length(report_name) between 1 and 80),
	CONSTRAINT "money_reports_days_check" CHECK (coverage_from <= coverage_through),
	CONSTRAINT "money_reports_amounts_check" CHECK (num_nonnulls(receipts_cents, spent_cents, cash_on_hand_cents, debts_cents) > 0
    and coalesce(debts_cents, 0) >= 0),
	CONSTRAINT "money_reports_source_url_check" CHECK (source_url like 'https://%')
);
--> statement-breakpoint
CREATE TABLE "money_seat_cycles" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "money_seat_cycles_source_key_key" UNIQUE,
	"scope" text NOT NULL,
	"cycle" integer NOT NULL,
	"office_id" uuid NOT NULL,
	"election_date" date NOT NULL,
	"finish" text NOT NULL,
	"person_id" uuid,
	"filer_kind" text NOT NULL,
	"fec_candidate_id" text,
	"state_filer_id" text,
	"total_receipts_cents" bigint,
	"total_spent_cents" bigint,
	"through" date,
	"source_url" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "money_seat_cycles_scope_check" CHECK (scope = 'federal' or scope ~ '^[A-Z]{2}(-[A-Z0-9]{2,8})?$'),
	CONSTRAINT "money_seat_cycles_cycle_check" CHECK (cycle between 1976 and 2100 and (scope <> 'federal' or cycle % 2 = 0)),
	CONSTRAINT "money_seat_cycles_finish_check" CHECK (finish in ('winner', 'runner_up')),
	CONSTRAINT "money_seat_cycles_filer_check" CHECK ((filer_kind = 'fec_candidate' and scope = 'federal' and fec_candidate_id is not null and state_filer_id is null)
    or (filer_kind = 'state_filer' and scope <> 'federal' and fec_candidate_id is null and state_filer_id is not null)),
	CONSTRAINT "money_seat_cycles_amounts_check" CHECK (num_nonnulls(total_receipts_cents, total_spent_cents) > 0
    and coalesce(total_receipts_cents, 0) >= 0 and coalesce(total_spent_cents, 0) >= 0),
	CONSTRAINT "money_seat_cycles_source_url_check" CHECK (source_url like 'https://%')
);
--> statement-breakpoint
CREATE INDEX "money_reports_fec" ON "money_reports" ("fec_committee_id","cycle") WHERE fec_committee_id is not null;--> statement-breakpoint
CREATE INDEX "money_reports_state" ON "money_reports" ("scope","state_filer_id","cycle") WHERE state_filer_id is not null;--> statement-breakpoint
CREATE INDEX "money_seat_cycles_office" ON "money_seat_cycles" ("office_id","election_date");--> statement-breakpoint
CREATE INDEX "money_seat_cycles_person" ON "money_seat_cycles" ("person_id") WHERE person_id is not null;--> statement-breakpoint
ALTER TABLE "money_scopes" ADD COLUMN "source_changed_on" date;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "total_spent_cents" bigint;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "candidate_loans_repaid_cents" bigint;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "cash_on_hand_cents" bigint;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "debts_cents" bigint;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "balances_as_of" date;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "covered_from" date;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "place_base_cents" bigint;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "home_state_cents" bigint;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "home_district_cents" bigint;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "district_unsure_cents" bigint;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "place_gift_count" integer;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "place_min_donors" integer;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD CONSTRAINT "money_person_cycles_campaign_check" CHECK (total_spent_cents >= 0 and candidate_loans_repaid_cents >= 0 and debts_cents >= 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD CONSTRAINT "money_person_cycles_balances_check" CHECK ((balances_as_of is null) = (cash_on_hand_cents is null and debts_cents is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD CONSTRAINT "money_person_cycles_place_check" CHECK ((num_nonnulls(place_base_cents, home_state_cents, home_district_cents, district_unsure_cents,
        place_gift_count, place_min_donors) = 0)
    or (num_nonnulls(place_base_cents, home_state_cents, place_gift_count, place_min_donors) = 4
        and num_nonnulls(home_district_cents, district_unsure_cents) in (0, 2)
        and place_base_cents > 0 and home_state_cents between 0 and place_base_cents
        and coalesce(home_district_cents, 0) >= 0 and coalesce(district_unsure_cents, 0) >= 0
        and coalesce(home_district_cents, 0) + coalesce(district_unsure_cents, 0) <= home_state_cents
        and place_gift_count >= 100 and place_min_donors >= 5 and place_gift_count >= place_min_donors)) NOT VALID;--> statement-breakpoint
ALTER TABLE "money_category_breakdowns" DROP CONSTRAINT "money_category_breakdowns_scope_check", ADD CONSTRAINT "money_category_breakdowns_scope_check" CHECK (scope = 'federal' or scope ~ '^[A-Z]{2}(-[A-Z0-9]{2,8})?$') NOT VALID;--> statement-breakpoint
ALTER TABLE "money_win_benchmarks" ADD COLUMN "spent_sample" integer;--> statement-breakpoint
ALTER TABLE "money_win_benchmarks" ADD COLUMN "median_spent_cents" bigint;--> statement-breakpoint
ALTER TABLE "money_win_benchmarks" ADD CONSTRAINT "money_win_benchmarks_spent_check" CHECK ((median_spent_cents is null) = (coalesce(spent_sample, 0) < 5)
    and coalesce(spent_sample, 0) >= 0 and coalesce(median_spent_cents, 0) >= 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "money_win_benchmarks" DROP CONSTRAINT "money_win_benchmarks_scope_check", ADD CONSTRAINT "money_win_benchmarks_scope_check" CHECK (scope = 'federal' or scope ~ '^[A-Z]{2}(-[A-Z0-9]{2,8})?$') NOT VALID;--> statement-breakpoint
ALTER TABLE "money_person_cycles" VALIDATE CONSTRAINT "money_person_cycles_campaign_check";--> statement-breakpoint
ALTER TABLE "money_person_cycles" VALIDATE CONSTRAINT "money_person_cycles_balances_check";--> statement-breakpoint
ALTER TABLE "money_person_cycles" VALIDATE CONSTRAINT "money_person_cycles_place_check";--> statement-breakpoint
ALTER TABLE "money_win_benchmarks" VALIDATE CONSTRAINT "money_win_benchmarks_spent_check";--> statement-breakpoint
ALTER TABLE "money_category_breakdowns" VALIDATE CONSTRAINT "money_category_breakdowns_scope_check";--> statement-breakpoint
ALTER TABLE "money_win_benchmarks" VALIDATE CONSTRAINT "money_win_benchmarks_scope_check";--> statement-breakpoint
ALTER TABLE "jurisdictions" ADD COLUMN "budget_basis" text;--> statement-breakpoint
ALTER TABLE "jurisdictions" ADD CONSTRAINT "jurisdictions_budget_basis_check" CHECK ("budget_basis" in ('census_total_expenditure', 'school_total_expenditure', 'adopted_budget', 'state_report')) NOT VALID;--> statement-breakpoint
ALTER TABLE "money_seat_cycles" ADD CONSTRAINT "money_seat_cycles_office_id_fkey" FOREIGN KEY ("office_id") REFERENCES "offices"("id");--> statement-breakpoint
ALTER TABLE "money_seat_cycles" ADD CONSTRAINT "money_seat_cycles_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id");
