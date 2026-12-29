-- A table that each scoring run fills: the offices the first page of Explore is drawn from, by issue and
-- by how complete a record is. No code before this one reads or writes it, so the previous version runs on
-- unchanged. Until the next run it is empty, and the page begins with the opening order as before.
CREATE TABLE "office_bucket_order" (
	"bucket" text,
	"place" integer,
	"office_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "office_bucket_order_pkey" PRIMARY KEY("bucket","place"),
	CONSTRAINT "office_bucket_order_place_check" CHECK ("place" > 0),
	CONSTRAINT "office_bucket_order_bucket_check" CHECK ("bucket" = 'complete' or "bucket" ~ '^issue:[a-z0-9]+(-[a-z0-9]+)*$')
);
--> statement-breakpoint
CREATE INDEX "office_bucket_order_office" ON "office_bucket_order" ("office_id");--> statement-breakpoint
ALTER TABLE "office_bucket_order" ADD CONSTRAINT "office_bucket_order_office_id_fkey" FOREIGN KEY ("office_id") REFERENCES "offices"("id") ON DELETE CASCADE;