CREATE TABLE "chat_log_seen" (
	"id" smallint PRIMARY KEY DEFAULT 1,
	"epoch" bigint NOT NULL,
	"root" bytea NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_log_seen_id_check" CHECK ("id" = 1),
	CONSTRAINT "chat_log_seen_root_check" CHECK (octet_length("root") = 32)
);
