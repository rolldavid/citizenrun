CREATE TABLE "ai_spend" (
	"id" uuid PRIMARY KEY,
	"month" date NOT NULL,
	"kind" text NOT NULL,
	"target_type" text,
	"target_id" uuid,
	"model" text NOT NULL,
	"reserved_micro_usd" bigint NOT NULL,
	"cost_micro_usd" bigint,
	"input_tokens" integer,
	"output_tokens" integer,
	"settled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_spend_kind_check" CHECK ("kind" in ('text_screen', 'photo_screen')),
	CONSTRAINT "ai_spend_target_type_check" CHECK ("target_type" in ('post', 'post_media', 'comment', 'user')),
	CONSTRAINT "ai_spend_no_user_id_check" CHECK ("target_type" is distinct from 'user' or "target_id" is null)
);
--> statement-breakpoint
CREATE INDEX "ai_spend_month" ON "ai_spend" ("month","kind");