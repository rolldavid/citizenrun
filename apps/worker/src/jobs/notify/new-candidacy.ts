import { electionStandsSql, personTakenDown } from '@citizenrun/db';
import type { Db, FlagReader, Tx } from '@citizenrun/db';
import { FALLBACK_TIME_ZONE } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { bundleVerdict } from './bundle-wait.ts';
import { followerPage } from './followers.ts';

// Whom a new candidacy tells first (J-notify.event steps 1 and 2; D-356): the people running for its
// office, who get "Is this you?" or the news. Its followers come after them, a page at a time
// (walk.ts). There is no actor, so no block test applies.

export type NewCandidacyFanout = {
  officeId: string;
  personId: string;
  candidacyId: string;
  newFiling: readonly string[];
  claimPrompt: readonly string[];
}; // user ids

/** Why a new candidacy notifies nobody now. */
export type NewCandidacyDrop = 'gone' | 'not_notifiable' | 'reported';

/** The candidacy statuses that notify nobody: a committee is not a candidacy yet. */
const SILENT_STATUSES: ReadonlySet<string> = new Set([
  'committee_registered',
  'withdrawn',
  'disqualified',
]);

/** The claim statuses after which a declarer is not asked "Is this you?" again. */
const ASKED_CLAIM_STATUSES = ['pending', 'approved', 'rejected'] as const;

export type FilingInput = { candidacyId: string; now: Date };

export type Subject = {
  current_contest: boolean;
  id: string;
  election_id: string;
  person_id: string;
  status: string;
  office_id: string;
  state: string;
  reported: boolean;
};

/** SQL: the contest is still to come and will be held, for an election `e`, its office `o` and place `j`. */
export function currentContestSql(now: Date): SQL {
  return sql`(e.retired_at is null and o.retired_at is null and j.retired_at is null
    and ${electionStandsSql('e', 'j')}
    and e.election_date >= (${now.toISOString()}::timestamptz
        at time zone coalesce(j.timezone, ${FALLBACK_TIME_ZONE}))::date)`;
}

/** The candidacy as it stands, unless the person was taken down. */
export async function readCandidacySubject(
  db: Db | Tx,
  input: FilingInput,
): Promise<Subject | undefined> {
  // index: candidacies_pkey; elections_pkey; offices_pkey; jurisdictions_pkey; reports_target
  const [subject] = await db.execute<Subject>(
    sql`select c.id, c.person_id, c.election_id, c.status, o.id as office_id, o.state,
               ${currentContestSql(input.now)} as current_contest,
               exists (select 1 from reports r
                       where r.target_type = 'candidacy' and r.target_id = c.id
                         and r.status = 'open') as reported
        from candidacies c
        join elections e on e.id = c.election_id
        join offices o on o.id = e.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        where c.id = ${input.candidacyId}::uuid and not ${personTakenDown(sql`c.person_id`)}`,
    'objects',
  );
  return subject;
}

/** A delayed filing or registration can cross midnight or outlive its election. */
export async function readFilingSubject(
  db: Db | Tx,
  input: FilingInput,
  event: 'new_candidacy' | 'new_registration',
): Promise<{ subject: Subject } | { dropped: NewCandidacyDrop }> {
  const subject = await readCandidacySubject(db, input);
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
  return { subject };
}

/** The people with an open run for the office, and whether each was asked about the person before. */
async function readRunners(
  db: Db | Tx,
  subject: Subject,
): Promise<{ user_id: string; claimed: boolean }[]> {
  // index: declarations_office; claims_person
  return db.execute<{ user_id: string; claimed: boolean }>(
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
}

/**
 * The people running for the office, sorted by what they are told of a candidacy: "Is this you?" where
 * the news `asks` it, candidate tools are on in the office's state and the runner has no pending,
 * approved or rejected claim for the person, and the news itself otherwise.
 */
export async function sortRunners(
  db: Db | Tx,
  subject: Subject,
  { asks, flags }: { asks: boolean; flags: FlagReader },
): Promise<{ claimPrompt: string[]; others: string[] }> {
  // The flag helper caches the rules table; never a direct read.
  const toolsOn = asks && (await flags.stateRule(subject.state))?.candidateTools === true;
  const claimPrompt: string[] = [];
  const others: string[] = [];
  for (const runner of await readRunners(db, subject)) {
    (toolsOn && !runner.claimed ? claimPrompt : others).push(runner.user_id);
  }
  return { claimPrompt, others };
}

/** The runners a new candidacy tells, or why it tells nobody now. */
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
  const { claimPrompt, others } = await sortRunners(db, subject, { asks: true, flags });
  return {
    fanout: {
      officeId: subject.office_id,
      personId: subject.person_id,
      candidacyId: subject.id,
      newFiling: others,
      claimPrompt,
    },
  };
}

/**
 * Everybody a new candidacy tells, or null when the event no longer holds: its runners as
 * readNewCandidacy sorts them, and the followers of the office. A user who is asked "Is this you?" is
 * not told of the filing as well. J-notify.event and J-notify.walk tell the same people a page at a
 * time; this reads them whole.
 */
export async function newCandidacyFanout(
  db: Db | Tx,
  input: FilingInput & { bundleId: string | null },
  flags: FlagReader,
): Promise<NewCandidacyFanout | null> {
  if ((await bundleVerdict(db, input.bundleId)) !== 'go') {
    return null;
  }
  const read = await readNewCandidacy(db, input, flags);
  if ('dropped' in read) {
    return null;
  }
  const { fanout } = read;
  const told = new Set([...fanout.claimPrompt, ...fanout.newFiling]);
  const newFiling = [...fanout.newFiling];
  let before: number | null = null;
  do {
    const target = { type: 'office' as const, id: fanout.officeId };
    const page = await followerPage(db, { target, before, notTold: null });
    newFiling.push(...page.followers.map(({ userId }) => userId).filter((id) => !told.has(id)));
    before = page.next;
  } while (before !== null);
  return { ...fanout, newFiling };
}
