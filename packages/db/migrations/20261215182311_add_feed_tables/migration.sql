CREATE TABLE "feed_snapshots" (
	"id" uuid PRIMARY KEY,
	"user_id" uuid NOT NULL,
	"arm" text NOT NULL,
	"model_version" text,
	"log_features" boolean DEFAULT false NOT NULL,
	"items" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feed_snapshots_arm_check" CHECK ("arm" in ('rules', 'model'))
);
--> statement-breakpoint
ALTER TABLE "feed_snapshots" ADD CONSTRAINT "feed_snapshots_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE INDEX "feed_snapshots_user" ON "feed_snapshots" ("user_id","id" DESC);--> statement-breakpoint
CREATE TABLE "feed_hides" (
	"user_id" uuid NOT NULL,
	"item_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feed_hides_pkey" PRIMARY KEY("user_id","item_key")
);
--> statement-breakpoint
ALTER TABLE "feed_hides" ADD CONSTRAINT "feed_hides_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE TABLE "feed_seen" (
	"user_id" uuid NOT NULL,
	"item_key" text NOT NULL,
	"last_shown_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feed_seen_pkey" PRIMARY KEY("user_id","item_key")
);
--> statement-breakpoint
ALTER TABLE "feed_seen" ADD CONSTRAINT "feed_seen_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE INDEX "feed_seen_shown" ON "feed_seen" ("last_shown_at");--> statement-breakpoint
CREATE TABLE "user_affinities" (
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"weight" real NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_affinities_pkey" PRIMARY KEY("user_id","kind","key"),
	CONSTRAINT "user_affinities_kind_check" CHECK ("kind" in ('issue', 'office_type', 'card_type')),
	CONSTRAINT "user_affinities_weight_check" CHECK ("weight" between -0.5 and 0.5)
);
--> statement-breakpoint
ALTER TABLE "user_affinities" ADD CONSTRAINT "user_affinities_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE TABLE "suggestions" (
	"user_id" uuid NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	"score" real NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suggestions_pkey" PRIMARY KEY("user_id","target_type","target_id"),
	CONSTRAINT "suggestions_target_type_check" CHECK ("target_type" in ('user', 'person', 'office')),
	CONSTRAINT "suggestions_reason_check" CHECK ("reason" in ('co_follow', 'declared_in_district', 'posts_in_district', 'candidate_in_district', 'candidate_on_issue', 'similar_office'))
);
--> statement-breakpoint
ALTER TABLE "suggestions" ADD CONSTRAINT "suggestions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE INDEX "suggestions_user_score" ON "suggestions" ("user_id","score" DESC);--> statement-breakpoint
CREATE INDEX "suggestions_target" ON "suggestions" ("target_type","target_id");--> statement-breakpoint
CREATE TABLE "model_versions" (
	"id" uuid PRIMARY KEY,
	"name" text NOT NULL,
	"version" text NOT NULL,
	"object_key" text NOT NULL,
	"model" jsonb,
	"metrics" jsonb,
	"status" text DEFAULT 'candidate' NOT NULL,
	"activated_at" timestamp with time zone,
	"activated_by" uuid,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "model_versions_name_version_key" UNIQUE("name","version"),
	CONSTRAINT "model_versions_status_check" CHECK ("status" in ('candidate', 'active', 'retired'))
);
--> statement-breakpoint
ALTER TABLE "model_versions" ADD CONSTRAINT "model_versions_activated_by_fkey" FOREIGN KEY ("activated_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "model_versions_one_active" ON "model_versions" ("name") WHERE "status" = 'active';
