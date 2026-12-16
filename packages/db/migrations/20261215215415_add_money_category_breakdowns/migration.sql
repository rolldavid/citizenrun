CREATE TABLE "donor_categories" (
	"code" text PRIMARY KEY,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"sort" integer NOT NULL CONSTRAINT "donor_categories_sort_key" UNIQUE,
	"basis_source" text NOT NULL,
	"basis_code" text NOT NULL,
	"basis_url" text NOT NULL,
	"scheme_version" text NOT NULL,
	CONSTRAINT "donor_categories_code_check" CHECK (code ~ '^(naics-[0-9]{2,6}(-[0-9]{2})?|ig-[a-z]+(-[a-z]+)*|st-[a-z]+(-[a-z]+)*)$'),
	CONSTRAINT "donor_categories_kind_check" CHECK (kind in ('industry', 'interest_group', 'status')),
	CONSTRAINT "donor_categories_basis_url_check" CHECK (basis_url like 'https://%')
);
--> statement-breakpoint
CREATE TABLE "money_category_breakdowns" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "money_category_breakdowns_source_key_key" UNIQUE,
	"scope" text NOT NULL,
	"cycle" integer NOT NULL,
	"subject_kind" text NOT NULL,
	"person_id" uuid,
	"entity_id" uuid,
	"givers" text NOT NULL,
	"withheld" text,
	"base_cents" bigint,
	"lines" jsonb NOT NULL,
	"smaller_cents" bigint,
	"smaller_includes_not_classified" boolean NOT NULL,
	"not_classified_cents" bigint,
	"agreement" text NOT NULL,
	"second_source_cents" bigint,
	"scheme_version" text NOT NULL,
	"source_url" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "money_category_breakdowns_scope_check" CHECK (scope = 'federal' or scope ~ '^[A-Z]{2}$'),
	CONSTRAINT "money_category_breakdowns_subject_check" CHECK ((subject_kind = 'person' and person_id is not null and entity_id is null)
      or (subject_kind = 'committee' and entity_id is not null and person_id is null)),
	CONSTRAINT "money_category_breakdowns_givers_check" CHECK (givers in ('individuals', 'committees')),
	CONSTRAINT "money_category_breakdowns_withheld_check" CHECK ((withheld is null and base_cents is not null and base_cents >= 0)
      or (withheld in ('few_contributors', 'no_count') and givers = 'individuals' and base_cents is null
          and lines = '[]'::jsonb and smaller_cents is null and not_classified_cents is null
          and not smaller_includes_not_classified)),
	CONSTRAINT "money_category_breakdowns_amounts_check" CHECK (coalesce(smaller_cents, 0) >= 0 and coalesce(not_classified_cents, 0) >= 0 and coalesce(second_source_cents, 0) >= 0),
	CONSTRAINT "money_category_breakdowns_smaller_check" CHECK (not smaller_includes_not_classified or (smaller_cents is not null and not_classified_cents is null)),
	CONSTRAINT "money_category_breakdowns_agreement_check" CHECK ((agreement = 'no_second_source' and second_source_cents is null)
      or (agreement in ('agrees', 'conflict') and second_source_cents is not null)),
	CONSTRAINT "money_category_breakdowns_lines_check" CHECK (jsonb_typeof(lines) = 'array' and jsonb_array_length(lines) <= 64),
	CONSTRAINT "money_category_breakdowns_source_url_check" CHECK (source_url like 'https://%'),
	CONSTRAINT "money_category_breakdowns_cycle_check" CHECK (cycle between 1976 and 2100)
);
--> statement-breakpoint
ALTER TABLE "money_scopes" ADD COLUMN "category_split" jsonb;--> statement-breakpoint
CREATE INDEX "money_category_breakdowns_person" ON "money_category_breakdowns" ("person_id","scope","cycle") WHERE person_id is not null;--> statement-breakpoint
CREATE INDEX "money_category_breakdowns_entity" ON "money_category_breakdowns" ("entity_id","cycle") WHERE entity_id is not null;--> statement-breakpoint
ALTER TABLE "money_category_breakdowns" ADD CONSTRAINT "money_category_breakdowns_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id");--> statement-breakpoint
ALTER TABLE "money_category_breakdowns" ADD CONSTRAINT "money_category_breakdowns_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "donor_entities"("id");