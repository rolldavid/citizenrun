CREATE TABLE "chat_store_asks" (
	"account_id" uuid,
	"store_id" uuid,
	"session_id" uuid,
	"asked_at" timestamp with time zone NOT NULL,
	"browser" text,
	"system" text,
	"opened_at" timestamp with time zone,
	CONSTRAINT "chat_store_asks_pkey" PRIMARY KEY("account_id","store_id","session_id")
);
--> statement-breakpoint
CREATE TABLE "chat_store_keys" (
	"version" smallint PRIMARY KEY,
	"proof" bytea NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chat_stores" ADD COLUMN "opened_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chat_stores" ADD COLUMN "known_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "chat_store_asks_session" ON "chat_store_asks" ("session_id");--> statement-breakpoint
ALTER TABLE "chat_store_asks" ADD CONSTRAINT "chat_store_asks_store_fkey" FOREIGN KEY ("account_id","store_id") REFERENCES "chat_stores"("account_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "chat_store_asks" ADD CONSTRAINT "chat_store_asks_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sessions"("id") ON DELETE CASCADE;