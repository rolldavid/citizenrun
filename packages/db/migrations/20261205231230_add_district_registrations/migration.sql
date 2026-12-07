CREATE TABLE "district_registrations" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "district_registrations_source_key_key" UNIQUE,
	"district_id" uuid NOT NULL,
	"as_of" date NOT NULL,
	"registered" integer NOT NULL,
	"active" integer,
	"basis" text NOT NULL,
	"source_url" text NOT NULL,
	"quote" text,
	"checked_at" timestamp with time zone NOT NULL,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "district_registrations_basis_check" CHECK ("basis" in ('state_statistics', 'eavs')),
	CONSTRAINT "district_registrations_counts_check" CHECK ("registered" >= 0 and ("active" is null or ("active" >= 0 and "active" <= "registered"))),
	CONSTRAINT "district_registrations_source_url_check" CHECK ("source_url" like 'https://%')
);
--> statement-breakpoint
CREATE INDEX "district_registrations_district" ON "district_registrations" ("district_id","as_of" DESC) WHERE "retired_at" is null;--> statement-breakpoint
ALTER TABLE "district_registrations" ADD CONSTRAINT "district_registrations_district_id_fkey" FOREIGN KEY ("district_id") REFERENCES "districts"("id");