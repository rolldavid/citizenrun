CREATE TABLE "claims" (
	"id" uuid PRIMARY KEY,
	"user_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"evidence" text,
	"website" text NOT NULL,
	"sender_email" text NOT NULL,
	"code" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "claims_status_check" CHECK ("status" in ('pending', 'approved', 'rejected', 'revoked'))
);
--> statement-breakpoint
CREATE TABLE "help_offers" (
	"user_id" uuid NOT NULL,
	"candidate_user_id" uuid NOT NULL,
	"withdrawn_at" timestamp with time zone,
	"notified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "help_offers_pkey" PRIMARY KEY("user_id","candidate_user_id"),
	CONSTRAINT "help_offers_not_self_check" CHECK ("user_id" <> "candidate_user_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "claims_one_pending" ON "claims" ("user_id") WHERE "status" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "claims_one_approved_user" ON "claims" ("user_id") WHERE "status" = 'approved';--> statement-breakpoint
CREATE UNIQUE INDEX "claims_one_approved_person" ON "claims" ("person_id") WHERE "status" = 'approved';--> statement-breakpoint
CREATE INDEX "claims_queue" ON "claims" ("id") WHERE "status" = 'pending';--> statement-breakpoint
CREATE INDEX "claims_person" ON "claims" ("person_id");--> statement-breakpoint
CREATE INDEX "claims_user" ON "claims" ("user_id","id" DESC);--> statement-breakpoint
CREATE INDEX "help_offers_candidate" ON "help_offers" ("candidate_user_id","created_at" DESC);--> statement-breakpoint
CREATE INDEX "help_offers_user" ON "help_offers" ("user_id","created_at" DESC);--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id");--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "help_offers" ADD CONSTRAINT "help_offers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "help_offers" ADD CONSTRAINT "help_offers_candidate_user_id_fkey" FOREIGN KEY ("candidate_user_id") REFERENCES "users"("id") ON DELETE CASCADE;