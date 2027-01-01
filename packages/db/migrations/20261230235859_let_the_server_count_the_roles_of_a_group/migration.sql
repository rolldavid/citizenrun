ALTER TABLE "chat_cursors" ADD COLUMN "came_place" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_queues" DROP COLUMN "roster_top";--> statement-breakpoint
ALTER TABLE "chat_envelopes" DROP CONSTRAINT "chat_envelopes_sender_check", ADD CONSTRAINT "chat_envelopes_sender_check" CHECK ("sender_id" is null or "kind" <> 'text');--> statement-breakpoint
-- A group made before keeps the smaller number it was made with otherwise.
UPDATE "room_seats" s SET "member_limit" = 1000 FROM "rooms" r WHERE r."id" = s."room_id" AND r."kind" = 'group' AND s."member_limit" = 256;
