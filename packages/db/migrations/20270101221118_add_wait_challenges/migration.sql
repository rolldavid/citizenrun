-- T-auth_challenges (D-1257): one more purpose, so every row that is there passes and the code already
-- running writes as before.
ALTER TABLE "auth_challenges" DROP CONSTRAINT "auth_challenges_kind_check", ADD CONSTRAINT "auth_challenges_kind_check" CHECK ("kind" in ('nonce', 'apple_handoff', 'ws_ticket', 'passkey_sign_in', 'passkey_sign_up', 'passkey_add', 'passkey_prove', 'passkey_wait', 'not_me'));--> statement-breakpoint
ALTER TABLE "auth_challenges" DROP CONSTRAINT "auth_challenges_session_id_check", ADD CONSTRAINT "auth_challenges_session_id_check" CHECK ("session_id" is null or "kind" in ('ws_ticket', 'passkey_add', 'passkey_prove', 'passkey_wait'));
