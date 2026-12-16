CREATE TABLE "position_summaries" (
	"id" uuid PRIMARY KEY,
	"source_key" text NOT NULL CONSTRAINT "position_summaries_source_key_key" UNIQUE,
	"person_id" uuid NOT NULL,
	"issue_id" text NOT NULL,
	"input_hash" text NOT NULL,
	"tier" smallint NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"generated_at" timestamp with time zone NOT NULL,
	"sentences" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "position_summaries_pair_key" UNIQUE("person_id","issue_id"),
	CONSTRAINT "position_summaries_tier_check" CHECK (tier between 1 and 4),
	CONSTRAINT "position_summaries_hash_check" CHECK (input_hash ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "position_summaries_sentences_check" CHECK (jsonb_typeof(sentences) = 'array' and jsonb_array_length(sentences) between 1 and 4)
);
--> statement-breakpoint
ALTER TABLE "position_summaries" ADD CONSTRAINT "position_summaries_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "position_summaries" ADD CONSTRAINT "position_summaries_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issues"("id");