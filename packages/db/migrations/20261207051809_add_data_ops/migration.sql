CREATE TABLE "data_blockers" (
	"key" text PRIMARY KEY,
	"kind" text NOT NULL,
	"state" text,
	"source_id" text,
	"host" text,
	"item_id" text,
	"title" text NOT NULL,
	"detail" jsonb NOT NULL,
	"first_seen_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"cleared_at" timestamp with time zone,
	"status" text DEFAULT 'open' NOT NULL,
	"emailed_on" date,
	"status_note" text,
	"status_set_at" timestamp with time zone,
	"status_set_by" uuid,
	CONSTRAINT "data_blockers_key_check" CHECK (key ~ '^(policy|technical|unreachable|missing_reader|owner_file):[a-z0-9][a-z0-9._:-]{0,199}$'),
	CONSTRAINT "data_blockers_kind_check" CHECK (kind in ('policy', 'technical', 'unreachable', 'missing_reader', 'owner_file')),
	CONSTRAINT "data_blockers_state_check" CHECK (state ~ '^[A-Z]{2}$'),
	CONSTRAINT "data_blockers_title_check" CHECK (char_length(title) between 1 and 160),
	CONSTRAINT "data_blockers_status_check" CHECK (status in ('open', 'emailed', 'received', 'loaded', 'closed')),
	CONSTRAINT "data_blockers_status_note_check" CHECK (char_length(status_note) <= 500),
	CONSTRAINT "data_blockers_emailed_check" CHECK (status <> 'emailed' or emailed_on is not null)
);
--> statement-breakpoint
CREATE TABLE "data_ops_runs" (
	"id" uuid PRIMARY KEY,
	"record_id" uuid NOT NULL CONSTRAINT "data_ops_runs_record_key" UNIQUE,
	"run_id" text NOT NULL,
	"workflow" text,
	"job" text,
	"trigger" text NOT NULL,
	"command" text NOT NULL,
	"scope" text,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	"outcome" text NOT NULL,
	"exit_code" integer NOT NULL,
	"error_class" text,
	"counts" jsonb DEFAULT '{}' NOT NULL,
	"ingested_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "data_ops_runs_run_id_check" CHECK (run_id ~ '^[A-Za-z0-9-]{1,64}$'),
	CONSTRAINT "data_ops_runs_workflow_check" CHECK (workflow ~ '^[a-z0-9-]{1,80}\.yml$'),
	CONSTRAINT "data_ops_runs_job_check" CHECK (char_length(job) <= 100),
	CONSTRAINT "data_ops_runs_trigger_check" CHECK (trigger in ('schedule', 'dispatch', 'hand')),
	CONSTRAINT "data_ops_runs_command_check" CHECK (char_length(command) <= 60),
	CONSTRAINT "data_ops_runs_scope_check" CHECK (char_length(scope) <= 120),
	CONSTRAINT "data_ops_runs_outcome_check" CHECK (outcome in ('success', 'partial', 'failure')),
	CONSTRAINT "data_ops_runs_error_class_check" CHECK (char_length(error_class) <= 100)
);
--> statement-breakpoint
CREATE TABLE "data_ops_snapshots" (
	"id" uuid PRIMARY KEY,
	"generated_at" timestamp with time zone NOT NULL CONSTRAINT "data_ops_snapshots_generated_key" UNIQUE,
	"body" jsonb NOT NULL,
	"ingested_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "data_owner_uploads" (
	"id" uuid PRIMARY KEY,
	"blocker_key" text,
	"folder" text NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"declared_bytes" bigint NOT NULL,
	"media_key" text NOT NULL CONSTRAINT "data_owner_uploads_media_key" UNIQUE,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"copied_at" timestamp with time zone,
	"data_key" text,
	"sha256" text,
	"bytes" bigint,
	"failed_reason" text,
	CONSTRAINT "data_owner_uploads_folder_check" CHECK (folder ~ '^[a-z]{2}(-[a-z0-9]+){0,3}$'),
	CONSTRAINT "data_owner_uploads_file_name_check" CHECK (char_length(file_name) between 1 and 200),
	CONSTRAINT "data_owner_uploads_declared_bytes_check" CHECK (declared_bytes between 1 and 2000000000),
	CONSTRAINT "data_owner_uploads_sha256_check" CHECK (sha256 ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "data_owner_uploads_failed_reason_check" CHECK (failed_reason in ('missing', 'too_large', 'copy_failed', 'abandoned'))
);
--> statement-breakpoint
CREATE INDEX "data_blockers_open" ON "data_blockers" ("kind","state") WHERE cleared_at is null and status <> 'closed';--> statement-breakpoint
CREATE INDEX "data_ops_runs_job" ON "data_ops_runs" ("workflow","job","started_at" DESC);--> statement-breakpoint
CREATE INDEX "data_ops_runs_started" ON "data_ops_runs" ("started_at");--> statement-breakpoint
CREATE INDEX "data_owner_uploads_pending" ON "data_owner_uploads" ("created_at") WHERE copied_at is null and failed_reason is null;--> statement-breakpoint
ALTER TABLE "data_blockers" ADD CONSTRAINT "data_blockers_status_set_by_fkey" FOREIGN KEY ("status_set_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "data_owner_uploads" ADD CONSTRAINT "data_owner_uploads_blocker_key_fkey" FOREIGN KEY ("blocker_key") REFERENCES "data_blockers"("key") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "data_owner_uploads" ADD CONSTRAINT "data_owner_uploads_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "users"("id") ON DELETE SET NULL;