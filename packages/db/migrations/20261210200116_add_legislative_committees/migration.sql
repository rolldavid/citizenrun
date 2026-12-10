CREATE TABLE "committee_memberships" (
	"committee_id" uuid,
	"person_id" uuid,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "committee_memberships_pkey" PRIMARY KEY("committee_id","person_id")
);
--> statement-breakpoint
CREATE TABLE "legislative_committees" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "legislative_committees_source_key_key" UNIQUE,
	"state" char(2) NOT NULL,
	"chamber" text NOT NULL,
	"name" text NOT NULL,
	"parent_committee_id" uuid,
	"website" text,
	"source_url" text,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "legislative_committees_state_check" CHECK ("state" ~ '^[A-Z]{2}$'),
	CONSTRAINT "legislative_committees_chamber_check" CHECK ("chamber" in ('upper', 'lower', 'legislature')),
	CONSTRAINT "legislative_committees_website_check" CHECK ("website" like 'https://%'),
	CONSTRAINT "legislative_committees_source_url_check" CHECK ("source_url" like 'https://%')
);
--> statement-breakpoint
CREATE INDEX "committee_memberships_person" ON "committee_memberships" ("person_id");--> statement-breakpoint
CREATE INDEX "legislative_committees_state_chamber" ON "legislative_committees" ("state","chamber") WHERE "retired_at" is null;--> statement-breakpoint
ALTER TABLE "committee_memberships" ADD CONSTRAINT "committee_memberships_committee_id_fkey" FOREIGN KEY ("committee_id") REFERENCES "legislative_committees"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "committee_memberships" ADD CONSTRAINT "committee_memberships_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "legislative_committees" ADD CONSTRAINT "legislative_committees_parent_committee_id_fkey" FOREIGN KEY ("parent_committee_id") REFERENCES "legislative_committees"("id");