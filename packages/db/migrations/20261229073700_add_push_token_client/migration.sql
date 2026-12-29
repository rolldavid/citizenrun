-- T-push_tokens: the app version a token was registered by. Nullable with no default: no row is rewritten.
ALTER TABLE "push_tokens" ADD COLUMN "client_version" text;
