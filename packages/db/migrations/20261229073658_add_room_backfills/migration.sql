-- T-room_backfills: the runs that add older follows to their discussions. A new table.
CREATE TABLE "room_backfills" (
	"id" uuid PRIMARY KEY,
	"mode" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"cursor" jsonb,
	"counters" jsonb DEFAULT '{}' NOT NULL,
	"started_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "room_backfills_mode_check" CHECK ("mode" in ('dry', 'run')),
	CONSTRAINT "room_backfills_status_check" CHECK ("status" in ('running', 'paused', 'done', 'failed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "room_backfills_one" ON "room_backfills" ((true)) WHERE "status" in ('running', 'paused');--> statement-breakpoint
ALTER TABLE "room_backfills" ADD CONSTRAINT "room_backfills_started_by_fkey" FOREIGN KEY ("started_by") REFERENCES "users"("id") ON DELETE SET NULL;
