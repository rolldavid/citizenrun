import { governmentEndedOnSql, officeTodaySql } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { ELECTION_OFFICE_DESKS } from '@citizenrun/shared';
import type { ElectionOfficeView } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { linkOf } from './contact-points.ts';

// L-election-office: whom a person asks about running for an office. The desk belongs to a unit of
// government, never to a person, and no value is ever logged.

/** The offices whose members choose them: no election office knows of the vote. */
const CHOSEN_BY_MEMBERS = [
  'coop-board',
  'party-committee',
  'party-precinct-committee',
  'pension-board',
] as const;

/** Where a city's or a town's own clerk runs its elections, so its county is never named for it. */
const OWN_CLERK_STATES = ['CT', 'MA', 'ME', 'MI', 'NH', 'RI', 'VT', 'WI'] as const;

/** The exact districts that are a whole unit; a ward of one tells nothing of where the unit lies. */
const WHOLE_UNIT_KEY = '^tiger:(county|place|concity|cousub|unsd|elsd|scsd):';

/** More than one unit's desks hold: a few may have an address that is held back. */
const ROWS_READ = 40;

/** A live phone or page of an elections or clerk's desk, nearest unit first. */
export type ElectionOfficeRow = {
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
 * The view of the first desk that can be reached. Its phone and its page are never taken from two
 * desks or two units, and a row whose address is held back is as if it were not on file.
 */
export function electionOfficeView(rows: readonly ElectionOfficeRow[]): ElectionOfficeView | null {
  let view: ElectionOfficeView | null = null;
  for (const row of rows) {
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

/**
 * The desks electionOfficeView chooses from (L-election-office): the elections desk of the office's own
 * unit, or the clerk of a city or a town; then the elections desk of the one county its unit lies in.
 * A state or federal office belongs to the state's own unit, so no county is named for it. No rows
 * where the county is not certain, where towns run their own elections, where members choose the
 * office, and from the last day of the government on.
 */
export function electionOfficeRowsSql(input: { officeId: string; now: Date }): SQL {
  // index: offices_pkey, jurisdictions_pkey, districts_jurisdiction, district_overlaps_district,
  // districts_pkey, contact_points_jurisdiction
  return sql`with unit as materialized (
          select j.id, j.kind, j.state, j.parent_id
          from offices o join jurisdictions j on j.id = o.jurisdiction_id
          where o.id = ${input.officeId}::uuid
            and o.office_type_id <> all (${sql.param([...CHOSEN_BY_MEMBERS])}::text[])
            and ${governmentEndedOnSql('j', officeTodaySql(sql`j.timezone`, input.now))} is null
        ), county as materialized (
          -- The area of the unit, and that of the government a school system is part of.
          select (array_agg(c.jurisdiction_id))[1] as id
          from unit u
          join districts a on a.jurisdiction_id in (u.id, u.parent_id) and a.retired_at is null
                          and a.source_key ~ ${WHOLE_UNIT_KEY}::text
          cross join lateral (
            select a.id
            union all
            select v.place_id from district_overlaps v where v.district_id = a.id) w
          join districts c on c.id = w.id and c.retired_at is null
                          and starts_with(c.source_key, 'tiger:county:')
          where u.kind in ('city', 'township', 'school_district', 'special_district')
            and u.state <> all (${sql.param([...OWN_CLERK_STATES])}::text[])
          having count(distinct c.id) = 1
        )
        select p.desk, j.name, j.kind, j.state::text as state, p.kind as what, p.value,
               p.source_page as "sourceUrl", p.checked_at::text as "checkedOn"
        from (select id, 0 as far from unit union all select id, 1 from county) n
        join jurisdictions j on j.id = n.id
        join contact_points p on p.jurisdiction_id = j.id and p.retired_at is null
        where (n.far = 0 or (j.kind = 'county' and j.retired_at is null and j.ended_on is null))
          and p.owner_kind = 'unit' and p.refused_at is null
          and p.kind in ('phone', 'contact_page')
          and (p.desk = 'elections' or (p.desk = 'clerk' and j.kind in ('city', 'township')))
        order by n.far, array_position(${sql.param([...ELECTION_OFFICE_DESKS])}::text[], p.desk),
                 p.kind = 'phone' desc, p.source_key
        limit ${ROWS_READ}`;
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
