import type { Db } from '@citizenrun/db';
import {
  ElectionKindSchema,
  TurnoutClassSchema,
  decidedIn,
  dominantParty,
  localDateTimeIn,
  targetElection,
} from '@citizenrun/shared';
import type { ScoringElection } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { loadSampleBundle } from '../services/search/testing/sample-bundle.fixtures.ts';

// The sample with derived columns (TEST-harness-app): the committed sample bundle, then what the
// scoring jobs would derive, written for tests only. The scores are fixtures, never shown outside
// a test.

/** Fixture scores written on every non-placeholder office of the sample; a test fixture. */
export const FIXTURE_FEED_SCORES = { scale: 1, pivot: 1, termFactor: 1, ease: 50 } as const; // test fixture, never shown outside a test

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const OfficeRowSchema = z.object({
  id: z.uuid(),
  partisan: z.boolean().nullable(),
  lean: z.number().nullable(),
  timezone: z.string().nullable(),
});

const ElectionRowSchema = z.object({
  id: z.uuid(),
  office_id: z.uuid(),
  election_date: IsoDate,
  kind: ElectionKindSchema,
  party: z.string().nullable(),
  filing_opens: IsoDate.nullable(),
  filing_deadline: IsoDate.nullable(),
  filing_deadline_time: z.string().nullable(),
  turnout_class: TurnoutClassSchema,
  elects_outright: z.boolean().nullable(),
});

type ElectingRow = Pick<
  z.infer<typeof ElectionRowSchema>,
  'election_date' | 'kind' | 'elects_outright'
>;

/**
 * Whether the office's next electing contest set holds a primary that elects outright, as the
 * scoring job reads it (D-1016 A3): of the elections dated `today` or later, the first that elects
 * (a general, or a primary whose elects_outright is true) is such a primary.
 */
function primaryElectsNext(rows: readonly ElectingRow[], today: string): boolean {
  let first: ElectingRow | null = null;
  for (const row of rows) {
    const elects =
      row.kind === 'general' || (row.kind === 'primary' && row.elects_outright === true);
    if (!elects || row.election_date < today) {
      continue;
    }
    if (
      first === null ||
      row.election_date < first.election_date ||
      (row.election_date === first.election_date && row.kind === 'primary')
    ) {
      first = row;
    }
  }
  return first !== null && first.kind === 'primary';
}

type Derived = {
  id: string;
  decided_in: 'primary' | 'general';
  next_election_id: string | null;
  next_filing_deadline: string | null;
};

/** Loads the sample bundle and writes, for tests only, the columns the scoring jobs would derive. */
export async function loadSampleForFeed(db: Db, now: Date): Promise<void> {
  // 1. The sample, as seed step 020-sample-bundle loads it.
  await loadSampleBundle(db, now);

  // 2. office_issues by its definition: the highest relevance among an issue's powers the office holds.
  await db.execute(
    sql`insert into office_issues (office_id, issue_id, relevance)
        select op.office_id, ip.issue_id, max(op.relevance)
        from office_powers op
        join issue_powers ip on ip.power_id = op.power_id
        group by op.office_id, ip.issue_id
        on conflict (office_id, issue_id) do update set relevance = excluded.relevance`,
  );

  // 3. decided_in and the next fileable election of every non-retired office, in its zone at now.
  const officeRows = await db.execute(
    sql`select o.id, o.partisan, d.lean::float8 as lean, j.timezone
        from offices o
        join districts d on d.id = o.district_id
        join jurisdictions j on j.id = o.jurisdiction_id
        where o.retired_at is null
        order by o.id`,
    'objects',
  );
  const electionRows = await db.execute(
    sql`select e.id, e.office_id,
               to_char(e.election_date, 'YYYY-MM-DD') as election_date,
               e.kind, e.party,
               to_char(e.filing_opens, 'YYYY-MM-DD') as filing_opens,
               to_char(e.filing_deadline, 'YYYY-MM-DD') as filing_deadline,
               to_char(e.filing_deadline_time, 'HH24:MI') as filing_deadline_time,
               e.turnout_class, e.elects_outright
        from elections e
        join offices o on o.id = e.office_id
        where o.retired_at is null and e.retired_at is null
        order by e.office_id, e.election_date, e.id`,
    'objects',
  );
  const byOffice = new Map<string, ScoringElection[]>();
  const electingByOffice = new Map<string, ElectingRow[]>();
  for (const raw of electionRows) {
    const row = ElectionRowSchema.parse(raw);
    const electing = electingByOffice.get(row.office_id) ?? [];
    electing.push(row);
    electingByOffice.set(row.office_id, electing);
    const list = byOffice.get(row.office_id) ?? [];
    list.push({
      id: row.id,
      electionDate: row.election_date,
      kind: row.kind,
      party: row.party,
      filingOpens: row.filing_opens,
      filingDeadline: row.filing_deadline,
      filingDeadlineTime: row.filing_deadline_time,
      turnoutClass: row.turnout_class,
    });
    byOffice.set(row.office_id, list);
  }
  const derived: Derived[] = officeRows.map((raw) => {
    const office = OfficeRowSchema.parse(raw);
    const primaryElects = primaryElectsNext(
      electingByOffice.get(office.id) ?? [],
      localDateTimeIn(office.timezone, now).date,
    );
    const decided = decidedIn(office.partisan, office.lean, primaryElects);
    const { nextFileable } = targetElection(
      byOffice.get(office.id) ?? [],
      decided,
      dominantParty(office.partisan, office.lean, primaryElects),
      office.timezone,
      now,
    );
    return {
      id: office.id,
      decided_in: decided,
      next_election_id: nextFileable?.id ?? null,
      next_filing_deadline: nextFileable?.filingDeadline ?? null,
    };
  });
  if (derived.length > 0) {
    await db.execute(
      sql`update offices o
          set decided_in = v.decided_in, next_election_id = v.next_election_id,
              next_filing_deadline = v.next_filing_deadline
          from jsonb_to_recordset(${JSON.stringify(derived)}::jsonb)
            as v(id uuid, decided_in text, next_election_id uuid, next_filing_deadline date)
          where o.id = v.id`,
    );
  }

  // 4. The fixture scores and rank_base on every non-placeholder office.
  const { scale, pivot, termFactor, ease } = FIXTURE_FEED_SCORES;
  await db.execute(
    sql`update offices
        set scale = ${scale}, pivot = ${pivot}, term_factor = ${termFactor}, ease = ${ease},
            rank_base = ${scale}::numeric * ${pivot}::numeric * ${termFactor}::numeric * ${ease}::numeric / 100
        where not placeholder`,
  );
}
