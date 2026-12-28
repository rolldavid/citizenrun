-- How often an office page says that holders are not known, by kind of office and by state. Read
-- only. It repeats the rule of seatsWithHolderNotKnown over every office in force, before any hold
-- of HELD_BOARD_SIZES (both in apps/api/src/services/offices/office-detail.ts, beside the test that
-- compares the two).
--
--   psql "$DATABASE_URL" --csv -f packages/db/src/sql/holders-not-known.sql
--
-- The rows of state "all" come first. Signs of a wrong size, for each kind:
--   more_holders_than_seats  offices with more people on file than seats: the size is too small
--   some_on_file             offices with the line although people are listed: the size may be too large
--   size_without_source      offices with the line whose size no source states
-- board_of_several_offices counts the offices of several seats whose body is split over several
-- offices: they say nothing of a seat nobody is on file for.
begin transaction read only;
set local statement_timeout = '120s';
with office as (
  select o.id, o.office_type_id as kind, o.state::text as state, o.seats,
         -- A vacancy the count states and an answer for a seat that may be vacant may be the same seat.
         greatest(coalesce(o.vacant_seats_up_next, 0), a.vacant) as vacancies, a.vacant, a.other,
         -- The rule of seatsKnownSql (seats-known.ts).
         o.seats_known and (not o.placeholder or o.overrides ? 'seats'
           or (o.office_type_id in ('county-executive', 'mayor')
               and (select count(*) from officeholders sh
                    where sh.office_id = o.id and sh.until is null) <= 1)) as size_known,
         -- One seat is counted by itself. Several are where the office is the whole body: another
         -- office of the type and the government may fill seats of the same one.
         o.seats = 1
           or (coalesce(o.body_size, o.seats) = o.seats
               and count(*) filter (where o.seats <> 1 or o.body_size is distinct from 1)
                     over (partition by o.jurisdiction_id, o.office_type_id) = 1)
           as counts_its_seats,
         coalesce(o.field_meta -> 'seats' ->> 'source_url',
                  o.field_meta -> 'body_size' ->> 'source_url') is not null as size_sourced,
         t.today
  from offices o
  join jurisdictions j on j.id = o.jurisdiction_id
  cross join lateral (
    select (now() at time zone coalesce(j.timezone, 'America/New_York'))::date as today
  ) t
  cross join lateral (
    -- The seats whose missing name has an answer on file: those that may be vacant, and the others.
    -- The page also drops an answer once a newer result or holder is on file; the next load does here.
    select coalesce(sum(s.seats) filter (where s.may_be_vacant), 0)::int as vacant,
           coalesce(sum(s.seats) filter (where not s.may_be_vacant), 0)::int as other
    from (select (x.item ->> 'seats')::int as seats,
                 x.item ->> 'reason' in ('vacant', 'too_few_filed', 'moved_to_other_office',
                                         'list_names_nobody', 'tie') as may_be_vacant
          from jsonb_array_elements(coalesce(o.unnamed_seats, '[]')) as x (item)) s
  ) a
  where o.retired_at is null and (j.ended_on is null or j.ended_on > t.today)
), taken_down as (
  select p.id
  from suppressions s
  join people p on p.source_key = s.target_key
  where s.target_table = 'people' and s.field = '*' and p.claimed_by is null
), holder as (
  select o.id,
         -- A last holder is named for 90 days after the term, then their seat is not known.
         count(distinct oh.person_id)
           filter (where oh.term_ended_on is null or o.today - oh.term_ended_on <= 90)::int as shown,
         count(*) filter (where o.today - oh.term_ended_on > 90)::int as long_over
  from office o
  join officeholders oh on oh.office_id = o.id
  where oh.until is null and oh.person_id not in (select id from taken_down)
  group by o.id
), line as (
  select o.kind, o.state, o.seats, o.size_sourced, o.size_known,
         o.size_known and o.counts_its_seats as counted,
         coalesce(h.shown, 0) as shown,
         case when o.size_known and o.counts_its_seats
              then greatest(0, o.seats - coalesce(h.shown, 0) - o.vacancies - o.other)
              when o.size_known
              then greatest(0, least(coalesce(h.long_over, 0), o.seats - coalesce(h.shown, 0))
                                 - o.vacant - o.other)
              else greatest(0, coalesce(h.long_over, 0) - o.vacant - o.other) end as not_known
  from office o
  left join holder h on h.id = o.id
)
select kind,
       coalesce(state, 'all') as state,
       count(*) as offices,
       count(*) filter (where not_known > 0) as with_line,
       round(100.0 * count(*) filter (where not_known > 0) / count(*), 1) as with_line_pct,
       sum(not_known) as seats_not_known,
       count(*) filter (where counted and not_known > 0 and shown = 0) as nobody_on_file,
       count(*) filter (where counted and not_known > 0 and shown > 0) as some_on_file,
       count(*) filter (where counted and shown > seats) as more_holders_than_seats,
       count(*) filter (where counted and not_known > 0 and not size_sourced) as size_without_source,
       count(*) filter (where not counted and not_known > 0) as term_long_over_only,
       count(*) filter (where not size_known) as size_not_known,
       count(*) filter (where size_known and not counted) as board_of_several_offices
from line
group by grouping sets ((kind), (kind, state))
order by grouping(state) desc, with_line desc, kind, state;
commit;
