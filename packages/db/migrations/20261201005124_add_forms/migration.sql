CREATE TABLE "forms" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "forms_source_key_key" UNIQUE,
	"state" char(2) NOT NULL,
	"office_type_id" text,
	"jurisdiction_id" uuid,
	"kind" text NOT NULL,
	"ballot_line" text,
	"title" text NOT NULL,
	"source_url" text NOT NULL,
	"object_key" text NOT NULL,
	"sha256" text NOT NULL,
	"field_map" jsonb,
	"status" text NOT NULL,
	"check_by_hand" boolean DEFAULT false NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "forms_state_check" CHECK ("state" ~ '^[A-Z]{2}$'),
	CONSTRAINT "forms_kind_check" CHECK ("kind" in ('declaration', 'petition', 'finance_registration', 'other')),
	CONSTRAINT "forms_status_check" CHECK ("status" in ('fillable', 'link_only')),
	CONSTRAINT "forms_ballot_line_check" CHECK ("ballot_line" ~ '^(party:[a-z][a-z0-9_]{0,39}|independent|write_in)$'),
	CONSTRAINT "forms_source_url_check" CHECK ("source_url" like 'https://%'),
	CONSTRAINT "forms_sha256_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "forms_field_map_check" CHECK ("status" = 'link_only' or "field_map" is not null)
);
--> statement-breakpoint
CREATE INDEX "forms_lookup" ON "forms" ("state","office_type_id");--> statement-breakpoint
CREATE INDEX "forms_jurisdiction" ON "forms" ("jurisdiction_id") WHERE "jurisdiction_id" is not null;--> statement-breakpoint
CREATE INDEX "forms_object_key" ON "forms" ("object_key");--> statement-breakpoint
ALTER TABLE "forms" ADD CONSTRAINT "forms_office_type_id_fkey" FOREIGN KEY ("office_type_id") REFERENCES "office_types"("id");--> statement-breakpoint
ALTER TABLE "forms" ADD CONSTRAINT "forms_jurisdiction_id_fkey" FOREIGN KEY ("jurisdiction_id") REFERENCES "jurisdictions"("id");