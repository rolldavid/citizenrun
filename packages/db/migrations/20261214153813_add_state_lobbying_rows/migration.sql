CREATE TABLE "state_lobbying_rows" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "state_lobbying_rows_source_key_key" UNIQUE,
	"scope" char(2) NOT NULL,
	"kind" text NOT NULL,
	"year" integer NOT NULL,
	"period_from" date,
	"period_to" date,
	"employer_display_name" text NOT NULL,
	"employer_names_as_filed" text[] NOT NULL,
	"entity_id" uuid,
	"person_id" uuid,
	"official_role_text" text,
	"compensation_cents" bigint,
	"expenses_cents" bigint,
	"amount_cents" bigint,
	"amount_text" text,
	"benefit_kind" text,
	"cross_check" text NOT NULL,
	"cross_check_cents" bigint,
	"source_url" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "state_lobbying_rows_source_key_check" CHECK (source_key ~ '^lobby:[A-Z]{2}:[a-z0-9-]+:[A-Za-z0-9._-]{1,80}$'),
	CONSTRAINT "state_lobbying_rows_scope_check" CHECK (scope ~ '^[A-Z]{2}$'),
	CONSTRAINT "state_lobbying_rows_kind_check" CHECK (kind in ('employer_year', 'official_employment', 'official_benefit')),
	CONSTRAINT "state_lobbying_rows_person_check" CHECK ((kind = 'employer_year') = (person_id is null)),
	CONSTRAINT "state_lobbying_rows_benefit_check" CHECK ((kind = 'employer_year' and benefit_kind is null and official_role_text is null and amount_cents is null and amount_text is null)
    or (kind <> 'employer_year' and benefit_kind in ('employment', 'entertainment', 'gift', 'travel', 'other'))),
	CONSTRAINT "state_lobbying_rows_amounts_check" CHECK (coalesce(compensation_cents, 0) >= 0 and coalesce(expenses_cents, 0) >= 0 and coalesce(amount_cents, 0) >= 0
    and coalesce(cross_check_cents, 0) >= 0),
	CONSTRAINT "state_lobbying_rows_cross_check" CHECK ((cross_check = 'single_source' and cross_check_cents is null)
    or (cross_check in ('agrees', 'conflict') and cross_check_cents is not null and kind = 'employer_year')),
	CONSTRAINT "state_lobbying_rows_source_url_check" CHECK (source_url ~ '^https://'),
	CONSTRAINT "state_lobbying_rows_year_check" CHECK (year between 2000 and 2100)
);
--> statement-breakpoint
CREATE INDEX "state_lobbying_rows_person" ON "state_lobbying_rows" ("person_id","scope","year") WHERE person_id is not null;--> statement-breakpoint
CREATE INDEX "state_lobbying_rows_entity" ON "state_lobbying_rows" ("entity_id","scope","year") WHERE entity_id is not null;--> statement-breakpoint
ALTER TABLE "state_lobbying_rows" ADD CONSTRAINT "state_lobbying_rows_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "donor_entities"("id");--> statement-breakpoint
ALTER TABLE "state_lobbying_rows" ADD CONSTRAINT "state_lobbying_rows_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id");