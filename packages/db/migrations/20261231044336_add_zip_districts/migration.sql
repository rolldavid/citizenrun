-- T-zip_districts, T-user_districts (D-1233): a new table and two columns that may be empty, so the code
-- already running reads and writes nothing new.
CREATE TABLE "zip_districts" (
	"zip" char(5),
	"district_id" uuid,
	"share" real NOT NULL,
	"outline" char(16) NOT NULL,
	CONSTRAINT "zip_districts_pkey" PRIMARY KEY("zip","district_id"),
	CONSTRAINT "zip_districts_zip_check" CHECK ("zip" ~ '^[0-9]{5}$'),
	CONSTRAINT "zip_districts_share_check" CHECK ("share" > 0 and "share" <= 1),
	CONSTRAINT "zip_districts_outline_check" CHECK ("outline" ~ '^[0-9a-f]{16}$')
);
--> statement-breakpoint
ALTER TABLE "user_districts" ADD COLUMN "share_rank" smallint;--> statement-breakpoint
ALTER TABLE "user_districts" ADD COLUMN "certain_outline" char(16);--> statement-breakpoint
CREATE INDEX "zip_districts_district" ON "zip_districts" ("district_id");--> statement-breakpoint
ALTER TABLE "zip_districts" ADD CONSTRAINT "zip_districts_district_id_fkey" FOREIGN KEY ("district_id") REFERENCES "districts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "user_districts" ADD CONSTRAINT "user_districts_share_rank_check" CHECK ("share_rank" >= 1);--> statement-breakpoint
ALTER TABLE "user_districts" ADD CONSTRAINT "user_districts_certain_outline_check" CHECK ("certain_outline" is null or "share_rank" is not null);