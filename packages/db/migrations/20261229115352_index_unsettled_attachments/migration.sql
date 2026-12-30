-- T-chat_attachments: one index for what still waits and what was refused, in place of the refused alone.
DROP INDEX "chat_attachments_blocked";--> statement-breakpoint
CREATE INDEX "chat_attachments_unsettled" ON "chat_attachments" ("created_at") WHERE "state" <> 'ready' and "object_deleted_at" is null;