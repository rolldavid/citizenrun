-- T-money_spending_lines and T-money_spending_payees (D-942 O-O): two new tables and their indexes,
-- so the code already running reads and writes nothing new.
CREATE TABLE "money_spending_lines" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "money_spending_lines_source_key_key" UNIQUE,
	"scope" text NOT NULL,
	"cycle" integer NOT NULL,
	"filer_kind" text NOT NULL,
	"fec_committee_id" text,
	"state_filer_id" text,
	"purpose" text NOT NULL,
	"basis" text NOT NULL,
	"amount_cents" bigint NOT NULL,
	"count" integer NOT NULL,
	"filer_itemised_cents" bigint NOT NULL,
	"second_source_cents" bigint,
	"second_source_url" text,
	"totals_agreement" text NOT NULL,
	"built_from" text NOT NULL,
	"through" date,
	"source_url" text NOT NULL,
	"source_files" integer[],
	"checked_at" timestamp with time zone NOT NULL,
	"individual_payees_cents" bigint,
	"individual_payees_few" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "money_spending_lines_scope_check" CHECK (scope = 'federal' or scope ~ '^[A-Z]{2}(-[A-Z0-9]{2,8})?$'),
	CONSTRAINT "money_spending_lines_cycle_check" CHECK (cycle between 1976 and 2100 and (scope <> 'federal' or cycle % 2 = 0)),
	CONSTRAINT "money_spending_lines_filer_check" CHECK ((filer_kind = 'fec_committee' and scope = 'federal' and fec_committee_id ~ '^C[0-9]{8}$' and state_filer_id is null)
    or (filer_kind = 'state_filer' and scope <> 'federal' and fec_committee_id is null and state_filer_id is not null)),
	CONSTRAINT "money_spending_lines_purpose_check" CHECK (purpose in ('administrative', 'travel', 'fundraising', 'advertising',
    'polling', 'materials', 'events', 'transfers', 'loan_repayments', 'refunds', 'contributions', 'donations', 'not_categorised')),
	CONSTRAINT "money_spending_lines_basis_check" CHECK (basis in ('filed_code', 'purpose_map', 'none')
    and ((purpose = 'not_categorised') = (basis = 'none'))),
	CONSTRAINT "money_spending_lines_count_check" CHECK (count >= 0),
	CONSTRAINT "money_spending_lines_agreement_check" CHECK ((totals_agreement = 'no_second_source' and second_source_cents is null and second_source_url is null)
    or (totals_agreement in ('agrees', 'conflict') and second_source_cents is not null and second_source_url like 'https://%')),
	CONSTRAINT "money_spending_lines_built_from_check" CHECK ((scope = 'federal' and built_from in ('bulk_oppexp', 'raw_filing') and source_files is not null)
    or (scope <> 'federal' and built_from = 'state_file' and source_files is null)),
	CONSTRAINT "money_spending_lines_source_url_check" CHECK (source_url like 'https://%'),
	CONSTRAINT "money_spending_lines_individuals_check" CHECK ((individual_payees_cents is null or individual_payees_cents >= 0) and not (individual_payees_few and individual_payees_cents is not null))
);
--> statement-breakpoint
CREATE TABLE "money_spending_payees" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "money_spending_payees_source_key_key" UNIQUE,
	"line_source_key" text NOT NULL,
	"scope" text NOT NULL,
	"cycle" integer NOT NULL,
	"purpose" text NOT NULL,
	"payee_name" text NOT NULL,
	"payee_entity" text NOT NULL,
	"amount_cents" bigint NOT NULL,
	"count" integer NOT NULL,
	"latest_date" date NOT NULL,
	"source_url" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "money_spending_payees_count_check" CHECK (count >= 1 and amount_cents >= 0),
	CONSTRAINT "money_spending_payees_name_check" CHECK (char_length(payee_name) between 1 and 200),
	CONSTRAINT "money_spending_payees_source_url_check" CHECK (source_url like 'https://%')
);
--> statement-breakpoint
CREATE INDEX "money_spending_lines_fec" ON "money_spending_lines" ("fec_committee_id","cycle") WHERE fec_committee_id is not null;--> statement-breakpoint
CREATE INDEX "money_spending_lines_state" ON "money_spending_lines" ("scope","state_filer_id","cycle") WHERE state_filer_id is not null;--> statement-breakpoint
CREATE INDEX "money_spending_payees_line" ON "money_spending_payees" ("line_source_key");