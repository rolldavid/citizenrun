import {
  activePeople,
  endedTermSql,
  governmentEndedOnSql,
  officesWithLiveRecords,
  officeTodaySql,
  people,
  seatsKnownSql,
} from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import type { OfficeSummary, PersonSummary } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { loadPersonSummaries } from '../civic/loaders.ts';
import type { CivicReadContext } from '../civic/loaders.ts';

const fp = alias(people, 'p');

/** The holder a run-against card features, with the day their term ended: both from one row. */
type FeaturedHolder = { personId: string; termEndedOn: string | null };

/**
 * D-485: the officeholder a run-against card features, or null, read for the whole set at once.
 * For a single-seat office, the current officeholder. For a multi-seat body, and an office whose
 * number of seats is not known (D-1111), the current officeholder whose seat is up next. When
 * there are several, a holder still in their term comes before one whose term ended (D-1114), then
 * the earliest start date; ties after that go to the smaller person id. "Current" means the
 * holding has no end date on both branches: a holder who has left never stands for the seat, nor
 * does one whose term ended longer ago than the office page names them, nor anyone once the
 * office's government has ended (D-1111). Only people who are not retired, not merged and not
 * roster-only are featured, and nobody for an office whose body's records are live (L-22). Every
 * requested id is a key of the result; an office with no such holder maps to null. It reads
 * nothing of a viewer, so a caller with no viewer may use it.
 */
async function featuredHolders(
  tx: Tx | Db,
  officeIds: readonly string[],
  now: Date,
): Promise<Map<string, FeaturedHolder | null>> {
  const ids = [...new Set(officeIds)];
  const featured = new Map<string, FeaturedHolder | null>(ids.map((id) => [id, null]));
  if (ids.length === 0) {
    return featured;
  }
  const today = officeTodaySql(sql`j.timezone`, now);
  const { endedOn, shown, inTerm } = endedTermSql('oh', today);
  // index: officeholders_office, offices_pkey, jurisdictions_pkey
  const rows = await tx.execute<{
    office_id: string;
    person_id: string;
    term_ended_on: string | null;
  }>(
    sql`select distinct on (oh.office_id) oh.office_id, oh.person_id,
               (${endedOn})::text as term_ended_on
        from officeholders oh
        join offices o on o.id = oh.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        join ${people} ${fp} on ${fp.id} = oh.person_id
        where oh.office_id = any(${sql.param(ids)}::uuid[])
          and ${activePeople(fp)}
          and oh.until is null and ${shown}
          and (${governmentEndedOnSql('j', today)}) is null
          and ((${seatsKnownSql('o')} and o.seats = 1) or oh.seat_up_next is true)
        order by oh.office_id, ${inTerm} desc, oh.since asc nulls last, oh.person_id`,
    'objects',
  );
  const live = await officesWithLiveRecords(
    tx,
    rows.map((row) => row.office_id),
  );
  for (const row of rows) {
    if (live.has(row.office_id)) {
      continue;
    }
    featured.set(row.office_id, { personId: row.person_id, termEndedOn: row.term_ended_on });
  }
  return featured;
}

/** The person id of each office's featured holder (D-485), or null; every requested id is a key. */
export async function featuredPersonIds(
  tx: Tx | Db,
  officeIds: readonly string[],
  now: Date,
): Promise<Map<string, string | null>> {
  const holders = await featuredHolders(tx, officeIds, now);
  return new Map([...holders].map(([id, holder]) => [id, holder?.personId ?? null]));
}

/** What a run-against card or preview shows of an office: the holder, and the office beside them. */
export type FeaturedOffice = { office: OfficeSummary; featuredPerson: PersonSummary | null };

/**
 * The holder each office's card or preview names, read as of `now`, with the mark beside the name
 * from the same officeholders row (D-1114). An office whose summary features a holder keeps that
 * one: the summary's start, party and mark are that holder's. For an office whose summary features
 * nobody, the holder of featuredHolders stands in, and `office.featuredHolderTermEndedOn` is that
 * holder's; an office whose body's records are live has no stand-in (L-22). Every given office is a
 * key.
 */
export async function loadFeaturedOffices(
  tx: Tx | Db,
  input: {
    offices: readonly OfficeSummary[];
    viewerId: string | null;
    now: Date;
    ctx: CivicReadContext;
  },
): Promise<Map<string, FeaturedOffice>> {
  const { offices, viewerId, now, ctx } = input;
  const holders = await featuredHolders(
    tx,
    offices.filter((office) => office.featuredOfficeholder === null).map((office) => office.id),
    now,
  );
  const personIds = [...holders.values()].flatMap((holder) =>
    holder === null ? [] : [holder.personId],
  );
  const persons =
    personIds.length === 0
      ? new Map<string, PersonSummary>()
      : await loadPersonSummaries(tx, { ids: personIds, viewerId, now, ctx });
  return new Map(
    offices.map((office): [string, FeaturedOffice] => {
      const holder = holders.get(office.id) ?? null;
      const person = holder === null ? undefined : persons.get(holder.personId);
      return [
        office.id,
        holder === null || person === undefined
          ? { office, featuredPerson: office.featuredOfficeholder }
          : {
              office: { ...office, featuredHolderTermEndedOn: holder.termEndedOn },
              featuredPerson: person,
            },
      ];
    }),
  );
}
