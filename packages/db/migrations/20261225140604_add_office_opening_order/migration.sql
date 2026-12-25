-- The first offices of the office list for someone who named no place, issue or filter. The next
-- scoring run fills it; until then, and with the previous code, the list keeps the order of the scores.
-- The foreign key waits for writers of offices and holds them only while it is added to an empty table.
set lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "office_opening_order" (
	"place" integer PRIMARY KEY,
	"office_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "office_opening_order_place_check" CHECK ("place" > 0)
);
--> statement-breakpoint
CREATE INDEX "office_opening_order_office" ON "office_opening_order" ("office_id");--> statement-breakpoint
ALTER TABLE "office_opening_order" ADD CONSTRAINT "office_opening_order_office_id_fkey" FOREIGN KEY ("office_id") REFERENCES "offices"("id") ON DELETE CASCADE;