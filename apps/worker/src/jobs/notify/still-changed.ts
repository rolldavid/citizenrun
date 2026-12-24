import type { Db } from '@citizenrun/db';
import { selectedTrackKinds } from '@citizenrun/db/bundle';
import { FALLBACK_TIME_ZONE } from '@citizenrun/shared';
import type { DeadlineChange } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

// What is still true of a `deadline_changed` notice a bundle raised, read when it is sent: the
// notice can have waited days for its bundle, and the values can have moved again (D-1115).

type Value = string | number | null;

type TrackNow = {
  track: string;
  opens_on: string | null;
  closes_on: string | null;
  closes_time: string | null;
  petition_opens: string | null;
  petition_due: string | null;
  fee_cents: number | null;
  signatures: number | null;
};

type PlanNow = {
  ballot_line: string | null;
  partisan: boolean | null;
  office_fee_cents: number | null;
  office_signatures: number | null;
  election_date: string | null; // null when the election is gone or retired
  passed: boolean;
  tracks: TrackNow[];
};

async function readPlanNow(
  db: Db,
  input: { declarationId: string; electionId: string | null; now: Date },
): Promise<PlanNow | null> {
  // index: declarations_pkey; offices_pkey; jurisdictions_pkey; elections_pkey;
  // filing_tracks_track_key
  const [row] = await db.execute<PlanNow>(
    sql`select d.ballot_line, o.partisan, o.filing_fee_cents::float8 as office_fee_cents,
               o.signatures_required as office_signatures, e.election_date::text as election_date,
               coalesce(e.election_date < (${input.now.toISOString()}::timestamptz
                 at time zone coalesce(j.timezone, ${FALLBACK_TIME_ZONE}))::date, false) as passed,
               coalesce((select jsonb_agg(jsonb_build_object(
                   'track', t.track, 'opens_on', t.opens_on, 'closes_on', t.closes_on,
                   'closes_time', to_char(t.closes_time, 'HH24:MI'),
                   'petition_opens', t.petition_opens, 'petition_due', t.petition_due,
                   'fee_cents', t.fee_cents, 'signatures', t.signatures))
                 from filing_tracks t where t.election_id = e.id), '[]'::jsonb) as tracks
        from declarations d
        join offices o on o.id = d.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        left join elections e on e.id = ${input.electionId}::uuid and e.retired_at is null
        where d.id = ${input.declarationId}::uuid`,
    'objects',
  );
  return row ?? null;
}

/** The values the field has now, on each track of the runner's plan and on the office. */
function valuesNow(plan: PlanNow, field: DeadlineChange['field']): readonly Value[] | null {
  const kinds: readonly string[] = selectedTrackKinds(
    plan.ballot_line,
    plan.partisan,
    plan.tracks.map((track) => track.track),
  );
  const onTracks = (name: Exclude<keyof TrackNow, 'track'>): Value[] =>
    kinds.map((kind) => plan.tracks.find((track) => track.track === kind)?.[name] ?? null);
  switch (field) {
    case 'election_date':
      return [plan.election_date];
    case 'opens_on':
    case 'closes_on':
    case 'closes_time':
    case 'petition_opens':
    case 'petition_due':
      return onTracks(field);
    case 'fee_cents':
      return [...onTracks('fee_cents'), plan.office_fee_cents];
    case 'signatures':
      return [...onTracks('signatures'), plan.office_signatures];
    case 'where_to_file':
    case 'eligibility':
    case 'form_status':
      return null; // the change carries no value to compare
  }
}

// A change was undone when the old value is back and the plan shows no other. The change does not
// name its track, so with two different values in the plan the runner is told, as they are of a
// value that moved on to a third.
function undone(plan: PlanNow, change: DeadlineChange): boolean {
  const values = valuesNow(plan, change.field);
  if (values === null) {
    return false;
  }
  const known = values.filter((value) => value !== null);
  return change.old === null
    ? known.length === 0
    : known.length > 0 && known.every((value) => value === change.old);
}

/**
 * The changes of the notice that still hold, in their order, or why it is not sent: every one was
 * undone, or the election is over. A deadline that has passed since is still told: it moved, and
 * the notice names no date. A new election date is told even when it lies in the past.
 */
export async function stillChanged(
  db: Db,
  input: {
    declarationId: string;
    electionId: string | null;
    changes: readonly DeadlineChange[];
    now: Date;
  },
): Promise<{ changes: DeadlineChange[] } | { dropped: 'gone' | 'undone' | 'contest_passed' }> {
  const plan = await readPlanNow(db, input);
  if (plan === null) {
    return { dropped: 'gone' };
  }
  const changes = input.changes.filter((change) => !undone(plan, change));
  if (changes.length === 0) {
    return { dropped: 'undone' };
  }
  if (plan.passed && !changes.some((change) => change.field === 'election_date')) {
    return { dropped: 'contest_passed' };
  }
  return { changes };
}
