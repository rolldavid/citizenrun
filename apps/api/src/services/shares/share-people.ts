import {
  electionStandsAloneSql,
  endedTermSql,
  governmentEndedOnSql,
  officeTodaySql,
} from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { fieldFamily, sendableAddress, toFieldMeta } from '@citizenrun/shared';
import type { FieldMeta, SharePerson, ShareSource } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { CivicReadContext } from '../civic/loaders.ts';
import { personSummaryRows } from '../civic/person-summary.ts';
import { officeholderFieldMeta, partyLabelInOffice } from '../offices/office-detail.ts';
import { shareSourceOf } from './share-source.ts';

// The person a share is about (D-1160): the name, the small picture and the one office they are shown
// with, chosen by the same rule for everyone (INV-76). Nothing says who reads it or who claimed the
// page.

export type SharedPerson = {
  person: SharePerson;
  /** Where the seat or the filing was read; null where its page is not known. */
  source: ShareSource | null;
  retired: boolean;
};

type OfficeDbRow = {
  personId: string;
  officeId: string;
  slug: string;
  title: string;
  officeTypeId: string;
  level: NonNullable<SharePerson['office']>['level'];
  place: string;
  state: string;
  partisan: boolean | null;
  partisanMeta: unknown;
};

type SeatDbRow = OfficeDbRow & {
  since: string | null;
  until: string | null;
  termEnd: string | null;
  termEndedOn: string | null;
  current: boolean;
  fieldMeta: unknown;
};

type RaceDbRow = OfficeDbRow & {
  /** Null for a day that was worked out and not read: it is not said as the day people vote. */
  electionDate: string | null;
  sourceUrl: string | null;
};

const OFFICE_COLUMNS = sql`o.id as "officeId", o.slug, o.title, o.office_type_id as "officeTypeId",
               t.level, j.name as place, o.state::text as state, o.partisan,
               o.field_meta -> 'partisan' as "partisanMeta"`;

/** One seat of each person: one still in term first, then one whose term has just ended, then the last held. */
async function readSeats(
  tx: Db | Tx,
  personIds: readonly string[],
  now: Date,
): Promise<Map<string, SeatDbRow>> {
  const today = officeTodaySql(sql`j.timezone`, now);
  const ended = endedTermSql('oh', today);
  const held = sql`(oh.until is null and g.ended_on is null)`;
  const current = sql`(${held} and ${ended.shown})`;
  const until = sql`coalesce(oh.until, case when oh.since is null or oh.since <= g.ended_on then g.ended_on end)`;
  // index: officeholders_person, offices_pkey, office_types_pkey, jurisdictions_pkey
  const rows = await tx.execute<SeatDbRow>(
    sql`select distinct on (oh.person_id) oh.person_id as "personId", ${OFFICE_COLUMNS},
               oh.since::text as since, (${until})::text as until, oh.term_end::text as "termEnd",
               case when g.ended_on is null then (${ended.endedOn})::text end as "termEndedOn",
               ${current} as current, oh.field_meta as "fieldMeta"
        from officeholders oh
        join offices o on o.id = oh.office_id
        join office_types t on t.id = o.office_type_id
        join jurisdictions j on j.id = o.jurisdiction_id
        cross join lateral (select ${governmentEndedOnSql('j', today)} as ended_on) g
        where oh.person_id = any(${sql.param([...personIds])}::uuid[]) and o.retired_at is null
        order by oh.person_id, (${held} and ${ended.inTerm}) desc, ${current} desc, ${until} desc, oh.id`,
    'objects',
  );
  return new Map(rows.map((row) => [row.personId, row]));
}

/**
 * The next race of each person that a filing puts them in. A registered committee is no filing, a
 * race left or lost is over, and a filing reported as another person's is shown nowhere meanwhile.
 */
async function readRaces(
  tx: Db | Tx,
  personIds: readonly string[],
  now: Date,
): Promise<Map<string, RaceDbRow>> {
  // index: candidacies_person_election_key (person prefix), elections_pkey, offices_pkey,
  // office_types_pkey, jurisdictions_pkey, reports_target
  const rows = await tx.execute<RaceDbRow>(
    sql`select distinct on (c.person_id) c.person_id as "personId", ${OFFICE_COLUMNS},
               case when e.field_meta -> 'election_date' ->> 'confidence' in ('high', 'medium')
                     and e.field_meta -> 'election_date' -> 'derived' is null
                    then e.election_date::text end as "electionDate", c.source_url as "sourceUrl"
        from candidacies c
        join elections e on e.id = c.election_id
        join offices o on o.id = e.office_id
        join office_types t on t.id = o.office_type_id
        join jurisdictions j on j.id = o.jurisdiction_id
        where c.person_id = any(${sql.param([...personIds])}::uuid[]) and o.retired_at is null
          and c.status in ('filed', 'qualified', 'on_ballot', 'advanced')
          and e.retired_at is null and e.election_date >= ${officeTodaySql(sql`j.timezone`, now)}
          and ${electionStandsAloneSql('e')}
          and not exists (select 1 from reports r
                          where r.target_type = 'candidacy' and r.target_id = c.id
                            and r.status = 'open')
        order by c.person_id, e.election_date, c.filed_on desc nulls last, c.id`,
    'objects',
  );
  return new Map(rows.map((row) => [row.personId, row]));
}

function officeRefOf(row: OfficeDbRow): NonNullable<SharePerson['office']> {
  return {
    id: row.officeId,
    slug: row.slug,
    title: row.title,
    officeTypeId: row.officeTypeId,
    level: row.level,
    place: row.place,
    state: row.state,
  };
}

type Standing = Pick<SharePerson, 'standing' | 'office' | 'since' | 'until' | 'electionDate'> & {
  source: ShareSource | null;
};

const NO_OFFICE: Standing = {
  standing: 'none',
  office: null,
  since: null,
  until: null,
  electionDate: null,
  source: null,
};

function seatStanding(seat: SeatDbRow, now: Date): Standing {
  const { entries } = officeholderFieldMeta(seat.fieldMeta, seat, { now });
  const base = { office: officeRefOf(seat), since: seat.since, electionDate: null };
  if (!seat.current) {
    return {
      ...base,
      standing: 'held',
      until: seat.until ?? seat.termEndedOn,
      source: shareSourceOf(entries.since ?? null),
    };
  }
  return seat.termEndedOn === null
    ? { ...base, standing: 'holds', until: null, source: shareSourceOf(entries.since ?? null) }
    : {
        ...base,
        standing: 'term_ended',
        until: seat.termEndedOn,
        source: shareSourceOf(entries.termEndedOn ?? null),
      };
}

/** The seat they hold, else the race they are in, else a seat whose term just ended, else the last. */
function standingOf(seat: SeatDbRow | undefined, race: RaceDbRow | undefined, now: Date): Standing {
  if (seat !== undefined && (race === undefined || (seat.current && seat.termEndedOn === null))) {
    return seatStanding(seat, now);
  }
  return race === undefined
    ? NO_OFFICE
    : {
        standing: 'candidate',
        office: officeRefOf(race),
        since: null,
        until: null,
        electionDate: race.electionDate,
        source: shareSourceOf({ sourceUrl: sendableAddress(race.sourceUrl), checkedAt: null }),
      };
}

/**
 * The people of a page of shares, by the id asked for: a merged person as who stands for them now
 * (L-person-resolve). One without a page (a board roster only, a takedown, an unknown id) is left
 * out. The reader's own follows are not read: a card is the same for everyone.
 */
export async function loadSharePeople(
  tx: Db | Tx,
  input: { ids: readonly string[]; now: Date; ctx: CivicReadContext },
): Promise<Map<string, SharedPerson>> {
  const { now, ctx } = input;
  if (input.ids.length === 0) {
    return new Map();
  }
  const summaries = await personSummaryRows(tx, {
    ids: input.ids,
    viewerId: null,
    includeRosterOnly: false,
    now,
    ctx,
  });
  const survivorIds = [...new Set([...summaries.values()].map((summary) => summary.id))];
  if (survivorIds.length === 0) {
    return new Map();
  }
  const seats = await readSeats(tx, survivorIds, now);
  const races = await readRaces(tx, survivorIds, now);
  const people = new Map<string, SharedPerson>();
  for (const [id, summary] of summaries) {
    const seat = seats.get(summary.id);
    const race = races.get(summary.id);
    const { source, ...standing } = standingOf(seat, race, now);
    const row = [seat, race].find((each) => each?.officeId === standing.office?.id);
    people.set(id, {
      person: {
        id: summary.id,
        slug: summary.slug,
        name: summary.name,
        avatar: summary.photo,
        avatarCredit: summary.photoCredit,
        party: partyLabelInOffice(
          summary.partyLabel,
          { partisan: row?.partisan ?? null, partisanMeta: partisanMetaOf(row, now) },
          now,
        ),
        ...standing,
      },
      source,
      retired: summary.retiredAt !== null,
    });
  }
  return people;
}

/** The proof of a nonpartisan seat; read only when it decides the label. */
function partisanMetaOf(row: OfficeDbRow | undefined, now: Date): FieldMeta | null {
  return row?.partisan !== false || row.partisanMeta === null || row.partisanMeta === undefined
    ? null
    : toFieldMeta(row.partisanMeta, { family: fieldFamily('offices', 'partisan'), now });
}
