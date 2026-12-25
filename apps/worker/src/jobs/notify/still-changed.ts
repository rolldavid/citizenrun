import type { Db } from '@citizenrun/db';
import { FALLBACK_TIME_ZONE } from '@citizenrun/shared';
import type { DeadlineChange, DeadlinePlace } from '@citizenrun/shared';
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
    sql`select d.ballot_line, o.filing_fee_cents::float8 as office_fee_cents,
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

/** The value the field has now at one place; null when the place or the value is unknown. */
function valueNow(plan: PlanNow, field: DeadlineChange['field'], at: DeadlinePlace): Value {
  const track = plan.tracks.find((each) => each.track === at);
  switch (field) {
    case 'election_date':
      return plan.election_date;
    case 'opens_on':
    case 'closes_on':
    case 'closes_time':
    case 'petition_opens':
    case 'petition_due':
      return track?.[field] ?? null;
    case 'fee_cents':
      return at === 'office' ? plan.office_fee_cents : (track?.fee_cents ?? null);
    case 'signatures':
      return at === 'office' ? plan.office_signatures : (track?.signatures ?? null);
    case 'where_to_file':
    case 'eligibility':
    case 'form_status':
      return null; // these carry no places
  }
}

// The tracks that serve one ballot line alone.
const LINE_TRACKS: readonly DeadlinePlace[] = ['party_primary', 'independent', 'write_in'];

// The change without the places of a line the runner has left since the bundle was read, or null
// when it was made on those alone. The nonpartisan and incumbent tracks can serve any line, and a
// runner who names no line reads every track, so those places stay.
function ownPlaces(plan: PlanNow, change: DeadlineChange): DeadlineChange | null {
  const line = plan.ballot_line;
  if (line === null || change.places === undefined) {
    return change;
  }
  const own = line.startsWith('party:') ? 'party_primary' : line;
  const places = change.places.filter(({ at }) => at === own || !LINE_TRACKS.includes(at));
  return places.length === 0 ? null : { ...change, places };
}

// The change with the values of the first place where it still holds, or null when every place it
// was made on has its old value back. One that names no place is told: whether it was undone
// cannot be known.
function holding(plan: PlanNow, change: DeadlineChange): DeadlineChange | null {
  if (change.places === undefined) {
    return change;
  }
  const place = change.places.find((each) => valueNow(plan, change.field, each.at) !== each.old);
  return place === undefined ? null : { ...change, old: place.old, new: place.new };
}

/**
 * The changes of the notice that still hold, in their order, or why it is not sent: every one was
 * on a ballot line the runner has left or was undone, or the election is over. A deadline that has passed since is still told: it moved, and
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
): Promise<
  { changes: DeadlineChange[] } | { dropped: 'gone' | 'not_mine' | 'undone' | 'contest_passed' }
> {
  const plan = await readPlanNow(db, input);
  if (plan === null) {
    return { dropped: 'gone' };
  }
  const own = input.changes
    .map((change) => ownPlaces(plan, change))
    .filter((change) => change !== null);
  if (own.length === 0) {
    return { dropped: 'not_mine' };
  }
  const changes = own.map((change) => holding(plan, change)).filter((change) => change !== null);
  if (changes.length === 0) {
    return { dropped: 'undone' };
  }
  if (plan.passed && !changes.some((change) => change.field === 'election_date')) {
    return { dropped: 'contest_passed' };
  }
  return { changes };
}
