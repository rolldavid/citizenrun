-- T-waiting_ways_in (D-1235): a new table and two columns that may be empty, so the code already running
-- reads and writes nothing new.
CREATE TABLE "waiting_ways_in" (
	"user_id" uuid PRIMARY KEY,
	"session_id" uuid,
	"email" citext,
	"credential_id" text CONSTRAINT "waiting_ways_in_credential_id_key" UNIQUE,
	"user_handle" bytea,
	"public_key" bytea,
	"algorithm" integer,
	"counter" bigint,
	"transports" text[],
	"backup_eligible" boolean,
	"backed_up" boolean,
	"aaguid" uuid,
	"gives_secret" boolean,
	"starts_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "waiting_ways_in_kind_check" CHECK (num_nonnulls("credential_id", "user_handle", "public_key", "algorithm", "counter", "transports", "backup_eligible", "backed_up") = case when "email" is null then 8 else 0 end)
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "confirms" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "way_since" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "waiting_ways_in_session" ON "waiting_ways_in" ("session_id");--> statement-breakpoint
CREATE INDEX "waiting_ways_in_email" ON "waiting_ways_in" ("email");--> statement-breakpoint
CREATE INDEX "waiting_ways_in_starts" ON "waiting_ways_in" ("starts_at");--> statement-breakpoint
ALTER TABLE "waiting_ways_in" ADD CONSTRAINT "waiting_ways_in_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "waiting_ways_in" ADD CONSTRAINT "waiting_ways_in_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sessions"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_confirms_check" CHECK ("confirms" is null or "way_since" is not null);