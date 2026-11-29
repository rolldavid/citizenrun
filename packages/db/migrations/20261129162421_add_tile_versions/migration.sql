CREATE TABLE "tile_versions" (
	"id" uuid PRIMARY KEY,
	"version" text NOT NULL CONSTRAINT "tile_versions_version_key" UNIQUE,
	"bundle_id" uuid,
	"status" text DEFAULT 'warming' NOT NULL,
	"activated_at" timestamp with time zone,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tile_versions_version_check" CHECK ("version" ~ '^[a-z0-9]{6,24}$'),
	CONSTRAINT "tile_versions_status_check" CHECK ("status" in ('warming', 'current', 'retired'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "tile_versions_one_current" ON "tile_versions" ((true)) WHERE "status" = 'current';--> statement-breakpoint
ALTER TABLE "tile_versions" ADD CONSTRAINT "tile_versions_bundle_id_fkey" FOREIGN KEY ("bundle_id") REFERENCES "data_bundles"("id") ON DELETE SET NULL;