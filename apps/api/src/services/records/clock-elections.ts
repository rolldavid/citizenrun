import { electionStandsSql } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { bodyOfficesSql } from '@citizenrun/db/records';
import { localDateTimeIn } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

// The elections that set a dispute's clock (L-record-clock "Which elections", PC12C-21).

// The earliest US date: every jurisdiction's today is this date or later.
const PREFILTER_ZONE = 'Pacific/Pago_Pago';

/** The spending channels whose rows tie a committee to the people it spends on. */
const SPENDING_CHANNELS = [
  'ie_support',
  'ie_oppose',
  'comm_cost_support',
  'comm_cost_oppose',
  'ec',
];

export type ClockElection = { date: string; zone: string | null };

/**
 * The upcoming elections of the offices the people hold or have a non-withdrawn candidacy for;
 * no statement for an empty list.
 */
export async function upcomingElectionsForPeople(
  tx: Db | Tx,
  personIds: readonly string[],
  now: Date,
): Promise<ClockElection[]> {
  if (personIds.length === 0) {
    return [];
  }
  const ids = sql.param([...personIds]);
  const today = localDateTimeIn(PREFILTER_ZONE, now).date;
  // index: officeholders_person, candidacies_person_election_key, elections_contest_key
  const rows = await tx.execute<{ date: string; zone: string | null }>(
    sql`with offs as (
          select oh.office_id from officeholders oh
          where oh.person_id = any(${ids}::uuid[]) and oh.until is null
          union
          select e.office_id from candidacies c join elections e on e.id = c.election_id
          where c.person_id = any(${ids}::uuid[]) and c.status <> 'withdrawn'
        )
        select e.election_date::text as date, j.timezone as zone
        from elections e
        join offs on offs.office_id = e.office_id
        join offices o on o.id = e.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        where e.retired_at is null and e.election_date >= ${today}::date
          and ${electionStandsSql('e', 'j')}
        order by e.election_date, e.id`,
    'objects',
  );
  return rows.map((row) => ({ date: row.date, zone: row.zone }));
}

/**
 * The upcoming elections of the offices of a body, by the office rule (`bodyOfficesSql`): the clock
 * of a measure label.
 */
export async function upcomingElectionsForBody(
  tx: Db | Tx,
  bodyId: string,
  now: Date,
): Promise<ClockElection[]> {
  const today = localDateTimeIn(PREFILTER_ZONE, now).date;
  // index: record_bodies_pkey, elections_contest_key
  const rows = await tx.execute<{ date: string; zone: string | null }>(
    sql`select distinct e.election_date::text as date, j.timezone as zone
        from record_bodies b
        join offices o on ${bodyOfficesSql('o', 'b')} and o.retired_at is null
        join elections e on e.office_id = o.id and e.retired_at is null
         and e.election_date >= ${today}::date
        join jurisdictions j on j.id = o.jurisdiction_id and ${electionStandsSql('e', 'j')}
        where b.id = ${bodyId}::uuid
        order by 1, 2`,
    'objects',
  );
  return rows.map((row) => ({ date: row.date, zone: row.zone }));
}

/**
 * The people a committee has a spending row for in the federal scope's current period, found
 * through the candidate links of the row's cycle.
 */
export async function spendingPeopleOfEntity(tx: Db | Tx, entityId: string): Promise<string[]> {
  // index: money_receipts_entity, finance_filer_links_candidate
  const rows = await tx.execute<{ person_id: string }>(
    sql`select distinct l.person_id
        from money_scopes s
        join money_receipts r
          on r.entity_id = ${entityId}::uuid and r.scope = s.scope and r.cycle = s.current_cycle
         and r.channel = any(${sql.param(SPENDING_CHANNELS)}::text[])
        join finance_filer_links l
          on l.filer_kind = 'fec_candidate' and l.fec_candidate_id = r.candidate_id
         and l.cycle = r.cycle and l.scope = r.scope
        where s.scope = 'federal'
        order by l.person_id`,
    'objects',
  );
  return rows.map((row) => row.person_id);
}
