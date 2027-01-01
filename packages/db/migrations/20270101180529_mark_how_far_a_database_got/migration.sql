CREATE TABLE "restore_mark" (
	"id" smallint PRIMARY KEY,
	"mark" bigint NOT NULL,
	"database_start" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "restore_mark_one_check" CHECK ("id" = 1 and "mark" >= 0)
);
