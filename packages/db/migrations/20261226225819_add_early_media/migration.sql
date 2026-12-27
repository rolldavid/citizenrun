CREATE TABLE "early_media" (
	"upload_id" uuid PRIMARY KEY,
	"post_id" uuid NOT NULL,
	"media_id" uuid NOT NULL CONSTRAINT "early_media_media_id_key" UNIQUE,
	"status" text DEFAULT 'waiting' NOT NULL,
	"claim" uuid,
	"beat_at" timestamp with time zone,
	"width" integer,
	"height" integer,
	"duration_ms" integer,
	"blurhash" text,
	"nsfw_score" real,
	"nsfl_score" real,
	"original_sha256" text,
	"sha256" text,
	"dhash" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "early_media_status_check" CHECK ("status" in ('waiting', 'running', 'clean', 'left')),
	CONSTRAINT "early_media_clean_check" CHECK ("status" <> 'clean' or ("width" is not null and "height" is not null and "blurhash" is not null and "nsfw_score" is not null and "nsfl_score" is not null and "original_sha256" is not null and "sha256" is not null and "dhash" is not null))
);
--> statement-breakpoint
ALTER TABLE "uploads" ADD COLUMN "discarded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "early_media" ADD CONSTRAINT "early_media_upload_id_fkey" FOREIGN KEY ("upload_id") REFERENCES "uploads"("id") ON DELETE CASCADE;