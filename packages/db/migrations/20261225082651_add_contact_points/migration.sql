-- T-contact_points (D-1125)
CREATE TABLE "contact_points" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "contact_points_source_key_key" UNIQUE,
	"owner_kind" text NOT NULL,
	"jurisdiction_id" uuid,
	"office_type_id" text,
	"office_id" uuid,
	"kind" text NOT NULL,
	"value" text NOT NULL,
	"value_keys" text[] NOT NULL,
	"desk" text NOT NULL,
	"source_url" text NOT NULL,
	"source_page" text NOT NULL,
	"checked_at" date NOT NULL,
	"confirmation" text NOT NULL,
	"refused_at" timestamp with time zone,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contact_points_owner_check" CHECK (case "owner_kind"
    when 'unit' then "jurisdiction_id" is not null and "office_type_id" is null and "office_id" is null
    when 'body' then "jurisdiction_id" is not null and "office_type_id" is not null and "office_id" is null
    when 'office' then "jurisdiction_id" is null and "office_type_id" is null and "office_id" is not null
    else false end),
	CONSTRAINT "contact_points_kind_check" CHECK ("kind" in (
    'phone', 'postal_address', 'office_mailbox', 'hours', 'social_account', 'meeting_link', 'contact_page')),
	CONSTRAINT "contact_points_confirmation_check" CHECK ("confirmation" in ('confirmed', 'single_source')),
	CONSTRAINT "contact_points_desk_check" CHECK ("desk" ~ '^[a-z]+(_[a-z]+)*$'),
	CONSTRAINT "contact_points_source_url_check" CHECK ("source_url" like 'https://%'),
	CONSTRAINT "contact_points_source_page_check" CHECK ("source_page" like 'https://%')
);
--> statement-breakpoint
CREATE INDEX "contact_points_office" ON "contact_points" ("office_id") WHERE "retired_at" is null and "office_id" is not null;--> statement-breakpoint
CREATE INDEX "contact_points_jurisdiction" ON "contact_points" ("jurisdiction_id","office_type_id") WHERE "retired_at" is null and "jurisdiction_id" is not null;--> statement-breakpoint
ALTER TABLE "contact_points" ADD CONSTRAINT "contact_points_jurisdiction_id_fkey" FOREIGN KEY ("jurisdiction_id") REFERENCES "jurisdictions"("id");--> statement-breakpoint
ALTER TABLE "contact_points" ADD CONSTRAINT "contact_points_office_type_id_fkey" FOREIGN KEY ("office_type_id") REFERENCES "office_types"("id");--> statement-breakpoint
ALTER TABLE "contact_points" ADD CONSTRAINT "contact_points_office_id_fkey" FOREIGN KEY ("office_id") REFERENCES "offices"("id");--> statement-breakpoint
-- T-suppressions: a contact point can be taken down for good. The rows on file already satisfy the
-- wider list, so the check is validated apart and the table is locked for a moment only.
ALTER TABLE "suppressions" DROP CONSTRAINT "suppressions_target_table_check", ADD CONSTRAINT "suppressions_target_table_check" CHECK ("target_table" in (
    'people', 'offices', 'candidacies', 'officeholders', 'contact_points')) NOT VALID;--> statement-breakpoint
ALTER TABLE "suppressions" VALIDATE CONSTRAINT "suppressions_target_table_check";