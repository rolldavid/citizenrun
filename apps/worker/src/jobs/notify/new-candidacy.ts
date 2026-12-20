import type { Db, FlagReader, Tx } from '@citizenrun/db';
import { FALLBACK_TIME_ZONE } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

// The recipients of a `new_candidacy` event (J-notify.event steps 1 and 2: the
// `new_filing` and `claim_prompt` rows; D-356). There is no actor, so no block test applies.

export type NewCandidacyFanout = {
  officeId: string;
  personId: string;
  candidacyId: string;
  newFiling: readonly string[];
  claimPrompt: readonly string[];
}; // user ids

/** Why a new candidacy notifies nobody now. */
export type NewCandidacyDrop = 'gone' | 'not_notifiable' | 'reported' | 'bundle_not_loaded';

/** The candidacy statuses that notify nobody: a committee is not a candidacy yet. */
const SILENT_STATUSES: ReadonlySet<string> = new Set([
  'committee_registered',
  'withdrawn',
  'disqualified',
]);

/** The claim statuses after which a declarer is not asked "Is this you?" again. */
const ASKED_CLAIM_STATUSES = ['pending', 'approved', 'rejected'] as const;

type FilingInput = { candidacyId: string; bundleId: string | null; now: Date };

type Subject = {
  current_contest: boolean;
  id: string;
  person_id: string;
  status: string;
  office_id: string;
  state: string;
  reported: boolean;
  bundle_status: string | null;
};

/** A delayed filing or registration can cross midnight or outlive its election. */
export async function readFilingSubject(
  db: Db | Tx,
  input: FilingInput,
  event: 'new_candidacy' | 'new_registration',
): Promise<{ subject: Subject } | { dropped: NewCandidacyDrop }> {
  // index: candidacies_pkey; elections_pkey; offices_pkey; jurisdictions_pkey; reports_target; data_bundles_pkey
  const [subject] = await db.execute<Subject>(
    sql`select c.id, c.person_id, c.status, o.id as office_id, o.state,
               (e.retired_at is null and o.retired_at is null and j.retired_at is null
                and e.election_date >= (${input.now.toISOString()}::timestamptz
                    at time zone coalesce(j.timezone, ${FALLBACK_TIME_ZONE}))::date) as current_contest,
               exists (select 1 from reports r
                       where r.target_type = 'candidacy' and r.target_id = c.id
                         and r.status = 'open') as reported,
               (select b.status from data_bundles b where b.id = ${input.bundleId}::uuid) as bundle_status
        from candidacies c
        join elections e on e.id = c.election_id
        join offices o on o.id = e.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        where c.id = ${input.candidacyId}::uuid`,
    'objects',
  );
  if (subject === undefined) {
    return { dropped: 'gone' };
  }
  const silent =
    event === 'new_registration'
      ? subject.status !== 'committee_registered'
      : SILENT_STATUSES.has(subject.status);
  if (!subject.current_contest || silent) {
    return { dropped: 'not_notifiable' };
  }
  if (subject.reported) {
    return { dropped: 'reported' };
  }
  // A reverted bundle cancels its notices.
  if (input.bundleId !== null && subject.bundle_status !== 'loaded') {
    return { dropped: 'bundle_not_loaded' };
  }
  return { subject };
}

/** The new_candidacy fan-out with the reason it is empty, for the job's log line. */
export async function readNewCandidacy(
  db: Db | Tx,
  input: FilingInput,
  flags: FlagReader,
): Promise<{ fanout: NewCandidacyFanout } | { dropped: NewCandidacyDrop }> {
  const found = await readFilingSubject(db, input, 'new_candidacy');
  if ('dropped' in found) {
    return found;
  }
  const { subject } = found;
  // The flag helper caches the rules table; never a direct read.
  const toolsOn = (await flags.stateRule(subject.state))?.candidateTools === true;
  // index: declarations_office; claims_person
  const declarers = await db.execute<{ user_id: string; claimed: boolean }>(
    sql`select distinct d.user_id,
               exists (select 1 from claims cl
                       where cl.user_id = d.user_id and cl.person_id = ${subject.person_id}::uuid
                         and cl.status in ${[...ASKED_CLAIM_STATUSES]}) as claimed
        from declarations d
        join users u on u.id = d.user_id and u.status = 'active'
        where d.office_id = ${subject.office_id}::uuid and d.ended_at is null
        order by d.user_id`,
    'objects',
  );
  // index: follows_target; declarations_office
  const followers = await db.execute<{ user_id: string }>(
    sql`select f.follower_id as user_id from follows f
        join users u on u.id = f.follower_id and u.status = 'active'
        where f.target_type = 'office' and f.target_id = ${subject.office_id}::uuid
          and not exists (select 1 from declarations d
                          where d.office_id = f.target_id and d.user_id = f.follower_id
                            and d.ended_at is null)
        order by f.follower_id`,
    'objects',
  );
  const claimPrompt = toolsOn
    ? declarers.filter((row) => !row.claimed).map((row) => row.user_id)
    : [];
  const prompted = new Set(claimPrompt);
  const newFiling = [
    ...new Set([
      ...followers.map((row) => row.user_id),
      ...declarers.map((row) => row.user_id).filter((id) => !prompted.has(id)),
    ]),
  ];
  return {
    fanout: {
      officeId: subject.office_id,
      personId: subject.person_id,
      candidacyId: subject.id,
      newFiling,
      claimPrompt,
    },
  };
}

/**
 * Recipients of a new candidacy, or null when the event no longer holds (J-notify.event step 1):
 * the contest has passed or retired, the candidacy is gone, `committee_registered`, `withdrawn` or `disqualified`, has an open
 * `candidacy` report, or its bundle is not `loaded`. Every recipient is an active user: the
 * declarers of the office who get the "Is this you?" prompt (candidate tools on in the office's
 * state, no pending, approved or rejected claim for the person), and the office's followers with no
 * open declaration on it plus the other declarers, who get `new_filing`. A user in both lists gets
 * `claim_prompt` only.
 */
export async function newCandidacyFanout(
  tx: Db | Tx,
  input: FilingInput,
  flags: FlagReader,
): Promise<NewCandidacyFanout | null> {
  const read = await readNewCandidacy(tx, input, flags);
  return 'fanout' in read ? read.fanout : null;
}
