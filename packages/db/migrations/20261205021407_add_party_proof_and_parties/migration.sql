CREATE TABLE "parties" (
	"key" text PRIMARY KEY,
	"name" text NOT NULL,
	"source_url" text,
	"checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "parties_key_check" CHECK ("key" ~ '^[a-z][a-z0-9_]{0,39}$'),
	CONSTRAINT "parties_source_url_check" CHECK ("source_url" like 'https://%')
);
--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "field_meta" jsonb DEFAULT '{}' NOT NULL;