-- T-users, T-feed_snapshots, T-data_export_attempts: the mark a stored feed must share with its user to be
-- served, and the export files no ready export owns yet. A new table, a column with a constant default and a
-- nullable one, so no row is rewritten and the previous code runs on unchanged.
CREATE TABLE "data_export_attempts" (
	"id" uuid PRIMARY KEY,
	"export_id" uuid NOT NULL,
	"object_key" text NOT NULL,
	"lease_ends_at" timestamp with time zone NOT NULL,
	"abandoned_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "feed_revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "feed_snapshots" ADD COLUMN "feed_revision" integer;
