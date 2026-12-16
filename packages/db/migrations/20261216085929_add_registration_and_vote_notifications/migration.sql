-- T-notifications: notifications_type_check admits new_registration, new_vote and new_money (D-945, D-948).
set lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_type_check", ADD CONSTRAINT "notifications_type_check" CHECK ("type" in ('like', 'comment', 'reply', 'repost', 'follow', 'tag', 'help_offer', 'new_filing', 'public_declaration', 'claim_prompt', 'deadline_reminder', 'deadline_changed', 'claim_decision', 'report_outcome', 'account_notice', 'admin_alert', 'new_registration', 'new_vote', 'new_money'));
