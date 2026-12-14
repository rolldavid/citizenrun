CREATE TABLE "member_attendance" (
	"body_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"period_key" text NOT NULL,
	"period_kind" text NOT NULL,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"roll_calls_held" integer NOT NULL,
	"recorded" integer NOT NULL,
	"present" integer NOT NULL,
	"missed" integer NOT NULL,
	"excused" integer,
	"complete" boolean NOT NULL,
	"source_url" text NOT NULL,
	"as_of" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_attendance_pkey" PRIMARY KEY("body_id","person_id","period_key"),
	CONSTRAINT "member_attendance_kind_check" CHECK (period_kind in ('congress', 'session', 'term')),
	CONSTRAINT "member_attendance_key_check" CHECK (period_key ~ '^(c[0-9]{1,3}|s[A-Za-z0-9._-]{1,60}|term)$'
    and ((period_kind = 'congress') = (period_key like 'c%'))
    and ((period_kind = 'term') = (period_key = 'term'))),
	CONSTRAINT "member_attendance_dates_check" CHECK (period_from <= period_to),
	CONSTRAINT "member_attendance_counts_check" CHECK (roll_calls_held >= 1 and recorded between 0 and roll_calls_held
    and present >= 0 and missed >= 0 and coalesce(excused, 0) >= 0
    and present + missed + coalesce(excused, 0) = recorded),
	CONSTRAINT "member_attendance_complete_check" CHECK (complete = (recorded * 20 >= roll_calls_held * 19)),
	CONSTRAINT "member_attendance_source_url_check" CHECK (source_url like 'https://%')
);
--> statement-breakpoint
CREATE INDEX "member_attendance_person" ON "member_attendance" ("person_id");--> statement-breakpoint
ALTER TABLE "member_attendance" ADD CONSTRAINT "member_attendance_body_id_fkey" FOREIGN KEY ("body_id") REFERENCES "record_bodies"("id");--> statement-breakpoint
ALTER TABLE "member_attendance" ADD CONSTRAINT "member_attendance_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id");