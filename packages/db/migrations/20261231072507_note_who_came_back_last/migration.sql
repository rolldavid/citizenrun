ALTER TABLE "chat_identities" ADD COLUMN "returned_id" uuid;--> statement-breakpoint
ALTER TABLE "chat_identities" ADD COLUMN "returned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chat_identities" ADD CONSTRAINT "chat_identities_returned_check" CHECK (("returned_id" is null) = ("returned_at" is null));