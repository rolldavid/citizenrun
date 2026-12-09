CREATE TABLE "person_quotes" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "person_quotes_source_key_key" UNIQUE,
	"person_id" uuid NOT NULL,
	"issue_id" text NOT NULL,
	"roll_call_id" uuid,
	"quote" text NOT NULL,
	"source_kind" text NOT NULL,
	"source_url" text NOT NULL,
	"page_date" date,
	"checked_at" timestamp with time zone NOT NULL,
	"replaced_by" uuid REFERENCES "person_quotes" DEFERRABLE INITIALLY DEFERRED,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "person_quotes_source_kind_check" CHECK (source_kind in (
    'official_site', 'campaign_site', 'filed_questionnaire', 'official_statement')),
	CONSTRAINT "person_quotes_replaced_check" CHECK (replaced_by is distinct from id),
	CONSTRAINT "person_quotes_source_url_check" CHECK (source_url like 'https://%')
);
--> statement-breakpoint
CREATE TABLE "person_replies" (
	"id" uuid PRIMARY KEY,
	"person_id" uuid NOT NULL,
	"issue_id" text NOT NULL,
	"author_id" uuid NOT NULL,
	"body" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "person_replies_person_issue_key" UNIQUE("person_id","issue_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "person_quotes_one_current" ON "person_quotes" ("person_id","issue_id") WHERE replaced_by is null and roll_call_id is null;--> statement-breakpoint
CREATE INDEX "person_quotes_person" ON "person_quotes" ("person_id","issue_id","checked_at" DESC);--> statement-breakpoint
CREATE INDEX "person_quotes_roll_call" ON "person_quotes" ("roll_call_id","person_id") WHERE roll_call_id is not null;--> statement-breakpoint
CREATE INDEX "person_replies_author" ON "person_replies" ("author_id");--> statement-breakpoint
ALTER TABLE "person_quotes" ADD CONSTRAINT "person_quotes_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id");--> statement-breakpoint
ALTER TABLE "person_quotes" ADD CONSTRAINT "person_quotes_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issues"("id");--> statement-breakpoint
ALTER TABLE "person_quotes" ADD CONSTRAINT "person_quotes_roll_call_id_fkey" FOREIGN KEY ("roll_call_id") REFERENCES "roll_calls"("id");--> statement-breakpoint
ALTER TABLE "person_replies" ADD CONSTRAINT "person_replies_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id");--> statement-breakpoint
ALTER TABLE "person_replies" ADD CONSTRAINT "person_replies_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issues"("id");--> statement-breakpoint
ALTER TABLE "person_replies" ADD CONSTRAINT "person_replies_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE CASCADE;