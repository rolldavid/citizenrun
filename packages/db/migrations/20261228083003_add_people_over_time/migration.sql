-- T-person_facts, T-office_past_terms, T-officeholders, T-person_merges, T-suppressions: what a person did,
-- the terms of an office that are over, the roles of a holder, and the edition that joined two records of
-- one person. Two new tables and two nullable columns with no default, so no row is rewritten and the
-- previous code runs on unchanged; the wider check still allows every table it names.
CREATE TABLE "office_past_terms" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "office_past_terms_source_key_key" UNIQUE,
	"office_id" uuid NOT NULL,
	"person_id" uuid,
	"name" text NOT NULL,
	"seat_label" text,
	"first_listed" text,
	"last_listed" text NOT NULL,
	"next_listed" text,
	"basis" text NOT NULL,
	"chosen" text,
	"source_url" text NOT NULL,
	"next_source_url" text,
	"quote" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "office_past_terms_basis_check" CHECK ("basis" in ('list_editions', 'register', 'wikidata')),
	CONSTRAINT "office_past_terms_chosen_check" CHECK ("chosen" in ('elected', 'appointed')),
	CONSTRAINT "office_past_terms_source_url_check" CHECK ("source_url" like 'https://%'),
	CONSTRAINT "office_past_terms_next_source_url_check" CHECK ("next_source_url" like 'https://%')
);
--> statement-breakpoint
CREATE TABLE "person_facts" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "person_facts_source_key_key" UNIQUE,
	"person_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"values" text[] NOT NULL,
	"issuer" text,
	"year" integer,
	"stated_by" text NOT NULL,
	"source_url" text NOT NULL,
	"quote" text NOT NULL,
	"confidence" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"retired_at" timestamp with time zone,
	CONSTRAINT "person_facts_kind_check" CHECK ("kind" in ('job', 'education', 'military_service', 'public_service', 'official_evaluation')),
	CONSTRAINT "person_facts_values_check" CHECK (cardinality("values") >= 1),
	CONSTRAINT "person_facts_stated_by_check" CHECK ("stated_by" in ('person', 'ballot', 'official_page', 'dataset')),
	CONSTRAINT "person_facts_confidence_check" CHECK ("confidence" in ('high', 'medium', 'low')),
	CONSTRAINT "person_facts_source_url_check" CHECK ("source_url" like 'https://%')
);
--> statement-breakpoint
ALTER TABLE "officeholders" ADD COLUMN "roles" jsonb;--> statement-breakpoint
ALTER TABLE "person_merges" ADD COLUMN "bundle_id" uuid;--> statement-breakpoint
CREATE INDEX "office_past_terms_office" ON "office_past_terms" ("office_id");--> statement-breakpoint
CREATE INDEX "office_past_terms_person" ON "office_past_terms" ("person_id") WHERE "person_id" is not null;--> statement-breakpoint
CREATE INDEX "person_facts_person" ON "person_facts" ("person_id") WHERE "retired_at" is null;--> statement-breakpoint
CREATE INDEX "person_merges_bundle" ON "person_merges" ("bundle_id") WHERE "bundle_id" is not null;--> statement-breakpoint
ALTER TABLE "office_past_terms" ADD CONSTRAINT "office_past_terms_office_id_fkey" FOREIGN KEY ("office_id") REFERENCES "offices"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "office_past_terms" ADD CONSTRAINT "office_past_terms_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id");--> statement-breakpoint
ALTER TABLE "person_facts" ADD CONSTRAINT "person_facts_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id");--> statement-breakpoint
ALTER TABLE "person_merges" ADD CONSTRAINT "person_merges_bundle_id_fkey" FOREIGN KEY ("bundle_id") REFERENCES "data_bundles"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "suppressions" DROP CONSTRAINT "suppressions_target_table_check", ADD CONSTRAINT "suppressions_target_table_check" CHECK ("target_table" in (
    'people', 'offices', 'candidacies', 'officeholders', 'contact_points', 'office_past_terms'));