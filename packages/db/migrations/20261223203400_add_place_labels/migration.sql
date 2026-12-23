CREATE TABLE "place_labels" (
	"geoid" text PRIMARY KEY,
	"state" char(2) NOT NULL,
	"name" text NOT NULL,
	"min_zoom" smallint NOT NULL,
	"rank" integer NOT NULL,
	"point" geometry(Point,3857) NOT NULL,
	CONSTRAINT "place_labels_min_zoom_check" CHECK ("min_zoom" between 0 and 22)
);
--> statement-breakpoint
CREATE INDEX "place_labels_point" ON "place_labels" USING gist ("point");