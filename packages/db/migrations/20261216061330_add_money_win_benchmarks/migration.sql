CREATE TABLE "money_win_benchmarks" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "money_win_benchmarks_source_key_key" UNIQUE,
	"scope" text NOT NULL,
	"office_type_id" text NOT NULL,
	"state" char(2),
	"level" text NOT NULL,
	"cycles" integer[] NOT NULL,
	"sample" integer NOT NULL,
	"median_receipts_cents" bigint,
	"group_level" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "money_win_benchmarks_group_key" UNIQUE("scope","office_type_id","state"),
	CONSTRAINT "money_win_benchmarks_scope_check" CHECK (scope = 'federal' or scope ~ '^[A-Z]{2}$'),
	CONSTRAINT "money_win_benchmarks_group_check" CHECK (group_level in ('state', 'national') and ((group_level = 'national') = (state is null))),
	CONSTRAINT "money_win_benchmarks_median_check" CHECK ((median_receipts_cents is null) = (sample < 5) and sample >= 0
    and (median_receipts_cents is null or median_receipts_cents >= 0)),
	CONSTRAINT "money_win_benchmarks_cycles_check" CHECK (cardinality(cycles) between 1 and 2)
);
--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "candidate_contributions_cents" bigint;--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD COLUMN "candidate_loans_cents" bigint;--> statement-breakpoint
ALTER TABLE "money_win_benchmarks" ADD CONSTRAINT "money_win_benchmarks_office_type_id_fkey" FOREIGN KEY ("office_type_id") REFERENCES "office_types"("id");--> statement-breakpoint
ALTER TABLE "money_person_cycles" ADD CONSTRAINT "money_person_cycles_own_check" CHECK ((candidate_contributions_cents is null or candidate_contributions_cents >= 0)
    and (candidate_loans_cents is null or candidate_loans_cents >= 0));