CREATE TABLE "district_labels" (
	"district_id" uuid PRIMARY KEY,
	"level" text NOT NULL,
	"kind" text NOT NULL,
	"state" char(2) NOT NULL,
	"name" text NOT NULL,
	"min_zoom" smallint NOT NULL,
	"rank" integer NOT NULL,
	"point" geometry(Point,3857) NOT NULL,
	CONSTRAINT "district_labels_level_check" CHECK ("level" in ('local', 'county', 'state', 'federal', 'special')),
	CONSTRAINT "district_labels_min_zoom_check" CHECK ("min_zoom" between 0 and 22)
);
--> statement-breakpoint
CREATE TABLE "district_office_counts" (
	"district_id" uuid,
	"profile" text,
	"deadline_day" integer,
	"count" integer NOT NULL,
	CONSTRAINT "district_office_counts_pkey" PRIMARY KEY("district_id","profile","deadline_day"),
	CONSTRAINT "district_office_counts_count_check" CHECK ("count" > 0)
);
--> statement-breakpoint
CREATE TABLE "district_overlap_runs" (
	"district_id" uuid PRIMARY KEY,
	"geom_hash" text NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "district_overlaps" (
	"place_id" uuid,
	"district_id" uuid,
	CONSTRAINT "district_overlaps_pkey" PRIMARY KEY("place_id","district_id")
);
--> statement-breakpoint
CREATE TABLE "special_shapes" (
	"district_id" uuid PRIMARY KEY,
	"precinct" boolean NOT NULL,
	"geom_hash" text,
	"geom" geometry(MultiPolygon,3857) NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tile_versions" ADD COLUMN "filter_keys" jsonb;--> statement-breakpoint
CREATE INDEX "district_labels_point" ON "district_labels" USING gist ("point");--> statement-breakpoint
CREATE INDEX "district_overlaps_district" ON "district_overlaps" ("district_id");--> statement-breakpoint
CREATE INDEX "special_shapes_special" ON "special_shapes" USING gist ("geom") WHERE not "precinct";--> statement-breakpoint
CREATE INDEX "special_shapes_precinct" ON "special_shapes" USING gist ("geom") WHERE "precinct";--> statement-breakpoint
ALTER TABLE "district_labels" ADD CONSTRAINT "district_labels_district_id_fkey" FOREIGN KEY ("district_id") REFERENCES "districts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "district_office_counts" ADD CONSTRAINT "district_office_counts_district_id_fkey" FOREIGN KEY ("district_id") REFERENCES "districts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "district_overlap_runs" ADD CONSTRAINT "district_overlap_runs_district_id_fkey" FOREIGN KEY ("district_id") REFERENCES "districts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "district_overlaps" ADD CONSTRAINT "district_overlaps_place_id_fkey" FOREIGN KEY ("place_id") REFERENCES "districts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "district_overlaps" ADD CONSTRAINT "district_overlaps_district_id_fkey" FOREIGN KEY ("district_id") REFERENCES "districts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "special_shapes" ADD CONSTRAINT "special_shapes_district_id_fkey" FOREIGN KEY ("district_id") REFERENCES "districts"("id") ON DELETE CASCADE;