-- T-data_bundles: when an edition was published and began to load, and what each lane of it brings
-- (D-1135). Nullable with no default, so the table is not rewritten and the previous code, which names
-- no such column, still writes it.
ALTER TABLE "data_bundles" ADD COLUMN "published_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "data_bundles" ADD COLUMN "load_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "data_bundles" ADD COLUMN "lanes" jsonb;
