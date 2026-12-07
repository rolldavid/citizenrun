CREATE TABLE "posts" (
	"id" uuid PRIMARY KEY,
	"author_id" uuid NOT NULL,
	"kind" text DEFAULT 'post' NOT NULL,
	"repost_of" uuid,
	"shared_office_id" uuid,
	"caption" text,
	"status" text DEFAULT 'processing' NOT NULL,
	"ai_screen_status" text,
	"like_count" integer DEFAULT 0 NOT NULL,
	"comment_count" integer DEFAULT 0 NOT NULL,
	"repost_count" integer DEFAULT 0 NOT NULL,
	"ranked_like_count" integer DEFAULT 0 NOT NULL,
	"ranked_comment_count" integer DEFAULT 0 NOT NULL,
	"ranked_repost_count" integer DEFAULT 0 NOT NULL,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "posts_kind_check" CHECK ("kind" in ('post', 'repost')),
	CONSTRAINT "posts_status_check" CHECK ("status" in ('processing', 'held', 'live', 'removed', 'failed')),
	CONSTRAINT "posts_ai_screen_status_check" CHECK ("ai_screen_status" in ('ok', 'refused', 'error', 'budget')),
	CONSTRAINT "posts_repost_target_check" CHECK ("kind" = 'post' or "repost_of" is not null or "shared_office_id" is not null),
	CONSTRAINT "posts_counts_check" CHECK ("like_count" >= 0 and "comment_count" >= 0 and "repost_count" >= 0),
	CONSTRAINT "posts_ranked_counts_check" CHECK ("ranked_like_count" between 0 and "like_count"
    and "ranked_comment_count" between 0 and "comment_count"
    and "ranked_repost_count" between 0 and "repost_count")
);
--> statement-breakpoint
CREATE TABLE "post_media" (
	"id" uuid PRIMARY KEY,
	"post_id" uuid NOT NULL,
	"upload_id" uuid,
	"position" smallint NOT NULL,
	"kind" text NOT NULL,
	"object_key" text NOT NULL,
	"thumb_key" text,
	"poster_key" text,
	"width" integer,
	"height" integer,
	"duration_ms" integer,
	"blurhash" text,
	"nsfw_score" real,
	"nsfl_score" real,
	"original_sha256" text,
	"sha256" text,
	"dhash" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "post_media_position_key" UNIQUE("post_id","position"),
	CONSTRAINT "post_media_kind_check" CHECK ("kind" in ('image', 'video')),
	CONSTRAINT "post_media_position_check" CHECK ("position" between 0 and 9)
);
--> statement-breakpoint
CREATE TABLE "post_tags" (
	"post_id" uuid,
	"target_type" text,
	"target_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "post_tags_pkey" PRIMARY KEY("post_id","target_type","target_id"),
	CONSTRAINT "post_tags_target_type_check" CHECK ("target_type" in ('person', 'office', 'user'))
);
--> statement-breakpoint
CREATE TABLE "likes" (
	"user_id" uuid,
	"post_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "likes_pkey" PRIMARY KEY("user_id","post_id")
);
--> statement-breakpoint
CREATE TABLE "comments" (
	"id" uuid PRIMARY KEY,
	"post_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"parent_id" uuid,
	"body" text NOT NULL,
	"status" text DEFAULT 'live' NOT NULL,
	"ai_screen_status" text,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comments_status_check" CHECK ("status" in ('live', 'held', 'removed', 'pending')),
	CONSTRAINT "comments_ai_screen_status_check" CHECK ("ai_screen_status" in ('ok', 'refused', 'error', 'budget'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "posts_one_repost" ON "posts" ("author_id","repost_of") WHERE "repost_of" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "posts_one_share" ON "posts" ("author_id","shared_office_id") WHERE "shared_office_id" is not null;--> statement-breakpoint
CREATE INDEX "posts_author" ON "posts" ("author_id","id" DESC);--> statement-breakpoint
CREATE INDEX "posts_repost_of" ON "posts" ("repost_of") WHERE "repost_of" is not null;--> statement-breakpoint
CREATE INDEX "posts_shared_office" ON "posts" ("shared_office_id") WHERE "shared_office_id" is not null;--> statement-breakpoint
CREATE INDEX "posts_processing" ON "posts" ("id") WHERE "status" = 'processing';--> statement-breakpoint
CREATE INDEX "posts_removed" ON "posts" ("removed_at") WHERE "status" = 'removed';--> statement-breakpoint
CREATE INDEX "post_media_upload" ON "post_media" ("upload_id") WHERE "upload_id" is not null;--> statement-breakpoint
CREATE INDEX "post_tags_target" ON "post_tags" ("target_type","target_id","post_id" DESC);--> statement-breakpoint
CREATE INDEX "likes_post" ON "likes" ("post_id");--> statement-breakpoint
CREATE INDEX "likes_user" ON "likes" ("user_id","created_at" DESC);--> statement-breakpoint
CREATE INDEX "comments_post" ON "comments" ("post_id","id");--> statement-breakpoint
CREATE INDEX "comments_parent" ON "comments" ("parent_id") WHERE "parent_id" is not null;--> statement-breakpoint
CREATE INDEX "comments_author" ON "comments" ("author_id","id");--> statement-breakpoint
CREATE INDEX "comments_pending" ON "comments" ("id") WHERE "status" = 'pending';--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_repost_of_fkey" FOREIGN KEY ("repost_of") REFERENCES "posts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_shared_office_id_fkey" FOREIGN KEY ("shared_office_id") REFERENCES "offices"("id");--> statement-breakpoint
ALTER TABLE "post_media" ADD CONSTRAINT "post_media_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "post_media" ADD CONSTRAINT "post_media_upload_id_fkey" FOREIGN KEY ("upload_id") REFERENCES "uploads"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "post_tags" ADD CONSTRAINT "post_tags_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "likes" ADD CONSTRAINT "likes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "likes" ADD CONSTRAINT "likes_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "comments"("id") ON DELETE CASCADE;