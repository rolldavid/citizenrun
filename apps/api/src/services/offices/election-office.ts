import { governmentEndedOnSql, officeTodaySql } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { ELECTION_OFFICE_DESKS } from '@citizenrun/shared';
import type { ElectionOfficeView } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { linkOf } from './contact-points.ts';
import { filingLevelOf } from './filing-level.ts';
import type { FilingLevel } from './filing-level.ts';

// L-election-office: whom a person asks about running for an office. The desk belongs to a unit of
// government, never to a person, and no value is ever logged.

/** The offices whose members choose them: no election office knows of the vote. */
const CHOSEN_BY_MEMBERS = [
  'coop-board',
  'party-committee',
  'party-precinct-committee',
  'pension-board',
] as const;

/** The exact districts that are a whole unit; a ward of one tells nothing of where the unit lies. */
const WHOLE_UNIT_KEY = '^tiger:(county|place|concity|cousub|unsd|elsd|scsd):';

/** More than the desks of a unit hold: a few may have an address that is held back. */
const ROWS_READ = 40;

/**
 * A live phone or page of an elections or clerk's desk of the office's unit or of its county,
 * with what the office's own filing texts say.
 */
export type ElectionOfficeRow = {
  level: FilingLevel;
  unitKind: string;
  unitState: string;
  officeText: string | null;
  trackTexts: string[];
  desk: ElectionOfficeView['desk'];
  name: string;
  kind: ElectionOfficeView['place']['kind'];
  state: string;
  what: 'phone' | 'contact_page';
  value: string;
  sourceUrl: string;
  checkedOn: string;
};

/**
 * The view of the first desk that can be reached, of the government filingLevelOf names. Its phone and
 * its page are never taken from two desks or two units, and a row whose address is held back is as if
 * it were not on file.
 */
export function electionOfficeView(rows: readonly ElectionOfficeRow[]): ElectionOfficeView | null {
  const [first] = rows;
  if (first === undefined) {
    return null;
  }
  const level = filingLevelOf({ ...first, state: first.unitState });
  let view: ElectionOfficeView | null = null;
  for (const row of rows.filter((one) => one.level === level)) {
    const { desk, name, kind, state, checkedOn } = row;
    const sourceUrl = linkOf(row.sourceUrl);
    const value = row.what === 'phone' ? row.value : linkOf(row.value);
    if (sourceUrl === null || value === null) {
      continue;
    }
    if (view === null) {
      view = {
        desk,
        place: { name, kind, state },
        phone: null,
        pageUrl: null,
        sourceUrl,
        checkedOn,
      };
    } else if (view.desk !== desk || view.place.kind !== kind || view.place.name !== name) {
      break;
    }
    // The phones of a desk come before its pages, so the source is the phone's where there is one.
    if (row.what === 'phone') {
      view.phone ??= value;
    } else {
      view.pageUrl ??= value;
    }
  }
  return view;
}

/** The desk, its phones before its pages, and the surest and newest of each first. */
function deskOrder(of: SQL): SQL {
  return sql`array_position(${sql.param([...ELECTION_OFFICE_DESKS])}::text[], ${of}.desk),
             ${of}.kind = 'phone' desc, ${of}.confirmation = 'confirmed' desc,
             ${of}.checked_at desc, ${of}.source_key`;
}

/**
 * The desks electionOfficeView chooses from (L-election-office): the elections desk of the office's own
 * unit, or the clerk of a city or a town; and the elections desk of the one county its unit lies in.
 * No rows of a county where it is not certain, and none at all where members choose the office or from
 * the last day of the government on. Of two phones of a desk the confirmed one comes first, then the
 * one checked last.
 */
export function electionOfficeRowsSql(input: { officeId: string; now: Date }): SQL {
  // index: offices_pkey, elections_contest_key, filing_tracks_track_key, jurisdictions_pkey,
  // districts_jurisdiction, district_overlaps_district, districts_pkey,
  // contact_points_jurisdiction
  return sql`with unit as materialized (
          select j.id, j.kind, j.state, j.parent_id, o.where_to_file,
                 array(select distinct f.where_to_file
                       from elections e join filing_tracks f on f.election_id = e.id
                       where e.office_id = o.id and e.retired_at is null
                         and f.where_to_file is not null) as track_texts
          from offices o join jurisdictions j on j.id = o.jurisdiction_id
          where o.id = ${input.officeId}::uuid
            and o.office_type_id <> all (${sql.param([...CHOSEN_BY_MEMBERS])}::text[])
            and ${governmentEndedOnSql('j', officeTodaySql(sql`j.timezone`, input.now))} is null
        ), county as materialized (
          -- The area of the unit, and that of the government a school system is part of. A city in a
          -- county without a government of its own answers for the county: an independent city, or one
          -- merged with it. No other government that holds the area is ever taken for a county.
          select case when min(o.kind) = 'county' then (array_agg(o.id))[1]
                      when min(u.kind) = 'city' then (array_agg(u.id))[1] end as id
          from unit u
          join districts a on a.jurisdiction_id in (u.id, u.parent_id) and a.retired_at is null
                          and a.source_key ~ ${WHOLE_UNIT_KEY}::text
          cross join lateral (
            select a.id
            union all
            select v.place_id from district_overlaps v where v.district_id = a.id) w
          join districts c on c.id = w.id and c.retired_at is null
                          and starts_with(c.source_key, 'tiger:county:')
          left join jurisdictions o on o.id = c.jurisdiction_id
          where u.kind in ('city', 'township', 'school_district', 'special_district')
          having count(distinct c.id) = 1
        )
        select n.level, u.kind as "unitKind", u.state::text as "unitState",
               u.where_to_file as "officeText", u.track_texts as "trackTexts",
               p.desk, j.name, j.kind, j.state::text as state, p.kind as what, p.value,
               p.source_page as "sourceUrl", p.checked_at::text as "checkedOn"
        from unit u
        cross join lateral (
          select u.id, 'own' as level
          union all select id, 'county' from county) n
        join jurisdictions j on j.id = n.id
                            and (j.id = u.id or (j.retired_at is null and j.ended_on is null))
        cross join lateral (
          select c.* from contact_points c
          where c.jurisdiction_id = j.id and c.retired_at is null
            and c.owner_kind = 'unit' and c.refused_at is null
            and c.kind in ('phone', 'contact_page')
            and (c.desk = 'elections'
                 or (c.desk = 'clerk' and n.level = 'own' and j.kind in ('city', 'township')))
          order by ${deskOrder(sql`c`)}
          limit ${ROWS_READ}) p
        order by n.level, ${deskOrder(sql`p`)}`;
}

/** The election office of one office; null when none is certain or on file. */
export async function loadElectionOffice(
  db: Db,
  input: { officeId: string; now: Date },
): Promise<ElectionOfficeView | null> {
  return electionOfficeView(
    await db.execute<ElectionOfficeRow>(electionOfficeRowsSql(input), 'objects'),
  );
}
