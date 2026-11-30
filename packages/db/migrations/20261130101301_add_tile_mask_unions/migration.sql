CREATE TABLE "tile_mask_unions" (
	"version" text,
	"band" smallint,
	"geom" geometry(MultiPolygon,3857),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tile_mask_unions_pkey" PRIMARY KEY("version","band"),
	CONSTRAINT "tile_mask_unions_band_check" CHECK ("band" in (1, 2))
);
--> statement-breakpoint
ALTER TABLE "tile_mask_unions" ADD CONSTRAINT "tile_mask_unions_version_fkey" FOREIGN KEY ("version") REFERENCES "tile_versions"("version") ON DELETE CASCADE;