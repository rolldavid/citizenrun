CREATE TABLE "chat_store_values" (
	"account_id" uuid PRIMARY KEY,
	"value" bytea NOT NULL,
	CONSTRAINT "chat_store_values_value_check" CHECK (octet_length("value") = 32)
);
--> statement-breakpoint
CREATE TABLE "chat_stores" (
	"account_id" uuid,
	"id" uuid,
	"session_id" uuid,
	"aside_at" timestamp with time zone,
	"aside_identity" bytea,
	"asked_at" timestamp with time zone,
	CONSTRAINT "chat_stores_pkey" PRIMARY KEY("account_id","id"),
	CONSTRAINT "chat_stores_aside_check" CHECK ("aside_at" is not null or ("aside_identity" is null and "asked_at" is null))
);
--> statement-breakpoint
ALTER TABLE "chat_store_values" ADD CONSTRAINT "chat_store_values_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_stores" ADD CONSTRAINT "chat_stores_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "users"("id") ON DELETE CASCADE;