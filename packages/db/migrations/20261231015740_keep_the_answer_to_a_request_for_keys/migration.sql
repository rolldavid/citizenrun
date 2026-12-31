CREATE TABLE "chat_key_claims" (
	"mark" text PRIMARY KEY,
	"answer" bytea NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "chat_key_claims_age" ON "chat_key_claims" ("created_at");