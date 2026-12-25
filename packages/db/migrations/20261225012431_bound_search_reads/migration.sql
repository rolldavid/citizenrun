-- A search reads a bounded number of pages: the first offices of each power from office_power_tops,
-- the words a misspelling may mean from search_words, and of a common word the offices whose
-- titles hold little else, by the new offices_search. The offices are read once, into a temporary
-- table, and both tables are filled from it: the words of all of them, so that a retired office that
-- comes back has its words, and the first offices of a power from the live ones. The index builds
-- block only writes to offices and jurisdictions; readers wait only while the finished index takes
-- the old one's place. The previous code runs with all of it: it writes neither table, the next
-- scoring run brings both up to date, and it uses the new index as it used the old one.
set lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "office_power_tops" (
	"scope" text,
	"power_id" text,
	"office_id" uuid,
	"relevance" smallint NOT NULL,
	"level" text NOT NULL,
	"rank_base" numeric,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "office_power_tops_pkey" PRIMARY KEY("scope","power_id","office_id"),
	CONSTRAINT "office_power_tops_scope_check" CHECK ("scope" ~ '^([A-Z]{2}|nation)$')
);
--> statement-breakpoint
CREATE TABLE "search_words" (
	"word" text PRIMARY KEY,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
create temporary table office_rows on commit drop as
select id, state::text as state, office_type_id, rank_base, placeholder, retired_at is null as live, search
from offices;--> statement-breakpoint
insert into search_words (word)
select distinct w.word
from office_rows o cross join unnest(tsvector_to_array(o.search)) as w(word)
order by w.word;--> statement-breakpoint
insert into office_power_tops (scope, power_id, office_id, relevance, level, rank_base)
with ranked as materialized (
  select o.state, op.power_id, o.id, op.relevance, t.level, o.rank_base,
         row_number() over (partition by op.power_id
                            order by op.relevance desc, l.near, o.rank_base desc nulls last, o.id) as in_nation,
         row_number() over (partition by op.power_id, o.state
                            order by op.relevance desc, l.near, o.rank_base desc nulls last, o.id) as in_state
  from office_powers op
  join office_rows o on o.id = op.office_id
  join office_types t on t.id = o.office_type_id
  cross join lateral (select case t.level when 'local' then 0 when 'county' then 1 when 'special' then 2
                                          when 'state' then 3 else 4 end as near) l
  where o.live and not o.placeholder
)
select 'nation', power_id, id, relevance, level, rank_base from ranked where in_nation <= 60
union all
select state, power_id, id, relevance, level, rank_base from ranked where in_state <= 60
order by 1, 2, 3;--> statement-breakpoint
CREATE INDEX "search_words_near" ON "search_words" USING gin ("word" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "office_power_tops_office" ON "office_power_tops" ("office_id");--> statement-breakpoint
CREATE INDEX "jurisdictions_name_by_id" ON "jurisdictions" ("id","name","retired_at");--> statement-breakpoint
CREATE INDEX "jurisdictions_lower_name" ON "jurisdictions" (lower("name") text_pattern_ops,"name","id") WHERE "retired_at" is null;--> statement-breakpoint
CREATE INDEX "offices_search_new" ON "offices" USING gin ("search",(ts_filter("search", '{a}')),(array[width_bucket(cardinality(show_trgm("title")), array[16, 17, 18, 19, 20, 22, 25, 30, 36])::text, "state"::text])) WHERE "retired_at" is null;--> statement-breakpoint
ALTER TABLE "office_power_tops" ADD CONSTRAINT "office_power_tops_office_id_fkey" FOREIGN KEY ("office_id") REFERENCES "offices"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "office_power_tops" ADD CONSTRAINT "office_power_tops_power_id_fkey" FOREIGN KEY ("power_id") REFERENCES "powers"("id");--> statement-breakpoint
analyze search_words;--> statement-breakpoint
analyze office_power_tops;--> statement-breakpoint
-- A search asks the statistics which words are common, and is planned with them.
analyze offices;--> statement-breakpoint
analyze jurisdictions;--> statement-breakpoint
DROP INDEX "offices_search";--> statement-breakpoint
ALTER INDEX "offices_search_new" RENAME TO "offices_search";
