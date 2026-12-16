CREATE TABLE "person_merges" (
	"id" uuid PRIMARY KEY,
	"kind" text NOT NULL,
	"from_person_id" uuid NOT NULL,
	"to_person_id" uuid NOT NULL,
	"moved" jsonb DEFAULT '{}' NOT NULL,
	"admin_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "person_merges_kind_check" CHECK ("kind" in ('merge', 'split')),
	CONSTRAINT "person_merges_distinct_check" CHECK ("from_person_id" <> "to_person_id")
);
--> statement-breakpoint
CREATE INDEX "person_merges_from" ON "person_merges" ("from_person_id");--> statement-breakpoint
CREATE INDEX "person_merges_to" ON "person_merges" ("to_person_id");--> statement-breakpoint
ALTER TABLE "person_merges" ADD CONSTRAINT "person_merges_from_person_id_fkey" FOREIGN KEY ("from_person_id") REFERENCES "people"("id");--> statement-breakpoint
ALTER TABLE "person_merges" ADD CONSTRAINT "person_merges_to_person_id_fkey" FOREIGN KEY ("to_person_id") REFERENCES "people"("id");--> statement-breakpoint
ALTER TABLE "person_merges" ADD CONSTRAINT "person_merges_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "users"("id") ON DELETE SET NULL;