CREATE TABLE "survey_counts" (
	"month" date NOT NULL,
	"question" text NOT NULL,
	"answer" text NOT NULL,
	"n" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "survey_counts_pkey" PRIMARY KEY("month","question","answer"),
	CONSTRAINT "survey_counts_question_check" CHECK ("question" in ('filed_using_app')),
	CONSTRAINT "survey_counts_answer_check" CHECK ("answer" in ('yes', 'no'))
);
