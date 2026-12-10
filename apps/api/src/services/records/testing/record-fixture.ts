import type { Db } from '@citizenrun/db';
import {
  FIXTURE_RECORD_ISSUE_ID,
  insertCandidacy,
  insertElection,
  insertIssueFamily,
  insertJurisdiction,
  insertMeasure,
  insertMeasureLabel,
  insertMeasureVersion,
  insertMemberVote,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertPersonQuote,
  insertPositionClaim,
  insertPositionClaimEvidence,
  insertRecordBody,
  insertRecordBodyMember,
  insertRollCall,
  setRecordScopeRule,
} from '@citizenrun/db/testing';
import type { FamilyRef, RecordRef } from '@citizenrun/db/testing';
import { countClaim } from '@citizenrun/shared/record';
import type { CountedVote, MemberVoteOption, YesMeans } from '@citizenrun/shared/record';
import type { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';

// The shared record fixture of the record suites: made-up rows named "Fixture", in state `ZZ`.
// One House body; one office held by two members through two seats, and a filed candidate for it;
// one family; seven labelled measures with a contested passage roll call each (six advance the
// family, one reverses it); a larger bill with a mixed label, a procedural roll call and a
// title-only measure; both members' `votes` claims with their evidence, counted with L-claim-rule;
// complete member rows; and a current quote of the first member.

export type RecordFixture = {
  bodyId: string;
  bodyKey: 'us-house';
  officeId: string;
  officeSlug: string;
  member: { id: string; key: string; slug: string };
  other: { id: string; key: string; slug: string };
  candidate: { id: string; key: string; slug: string };
  issueId: string;
  familyKey: string;
  measures: Array<{ id: string; key: string; slug: string; rollCallKey: string }>;
  claimKeys: { member: string; other: string };
  quoteKey: string;
  largerMeasureKey: string;
  titleOnlyMeasureKey: string;
};

const BODY_KEY = 'us-house';
const WINDOW_FROM = '2023-01-03';
const AS_OF = '2026-11-01';
const OFFICIAL_HOSTS = ['clerk.house.gov', 'www.congress.gov', 'www.govinfo.gov'];
const RULES_VERSION = '2026.1';
/** The directions of the seven measures: six advance the family, the last reverses it. */
const DIRECTIONS: readonly YesMeans[] = [
  'advances',
  'advances',
  'advances',
  'advances',
  'advances',
  'advances',
  'reverses',
];
/** The second member's votes: four advancing yes, one advancing no, one reversing no. */
const OTHER_VOTES: ReadonlyArray<MemberVoteOption | null> = [
  'yes',
  'yes',
  'yes',
  'yes',
  'no',
  null,
  'no',
];

type Person = { id: string; key: string; slug: string };
type Labelled = {
  id: string;
  key: string;
  slug: string;
  rollCallId: string;
  rollCallKey: string;
  labelId: string;
  yesMeans: YesMeans;
  date: string;
};

function personOf(row: { id: string; sourceKey: string; slug: string }): Person {
  return { id: row.id, key: row.sourceKey, slug: row.slug };
}

function refOf(person: Person): RecordRef {
  return { id: person.id, sourceKey: person.key };
}

/** A measure of the body with one version; `title` makes a title-only version. */
async function measureWithVersion(
  db: Db,
  bodyId: string,
  title = false,
): Promise<{ measure: RecordRef & { slug: string }; version: RecordRef & { measureId: string } }> {
  const measure = await insertMeasure(db, { bodyId });
  const version = await insertMeasureVersion(db, {
    measure: { id: measure.id, sourceKey: measure.sourceKey },
    ...(title ? { textBasis: 'title', textSha256: null, textChars: null } : {}),
  });
  return {
    measure: { id: measure.id, sourceKey: measure.sourceKey, slug: measure.slug },
    version: { id: version.id, sourceKey: version.sourceKey, measureId: measure.id },
  };
}

/** A `votes` claim of the person on the family with counted evidence, its columns from countClaim. */
async function insertVotesClaim(
  db: Db,
  input: {
    person: Person;
    body: RecordRef;
    family: FamilyRef;
    votes: ReadonlyArray<{ measure: Labelled; vote: 'yes' | 'no' }>;
  },
): Promise<string> {
  const counted: CountedVote[] = input.votes.map(({ measure, vote }) => ({
    rollCallKey: measure.rollCallKey,
    measureKey: measure.key,
    date: measure.date,
    vote,
    yesMeans: measure.yesMeans,
    fastTrack: false,
    bodyPassed: true,
  }));
  const counts = countClaim(counted, 'votes');
  const claim = await insertPositionClaim(db, {
    person: refOf(input.person),
    body: input.body,
    family: input.family,
    kind: 'votes',
    advancesFor: counts.advances.for,
    advancesOf: counts.advances.of,
    reversesFor: counts.reverses.for,
    reversesOf: counts.reverses.of,
    advancesPassed: counts.bodyPassed.advances,
    reversesPassed: counts.bodyPassed.reverses,
    kSide: counts.kSide,
    mCounted: counts.mCounted,
    notVoting: 0,
    fastTrack: 0,
    category: counts.category,
    windowFrom: WINDOW_FROM,
    windowTo: AS_OF,
  });
  let ordinal = 0;
  for (const { measure, vote } of input.votes) {
    ordinal += 1;
    await insertPositionClaimEvidence(db, {
      claimId: claim.id,
      ordinal,
      type: 'roll_call',
      rollCallId: measure.rollCallId,
      personId: input.person.id,
      measureLabelId: measure.labelId,
      vote,
      yesMeans: measure.yesMeans,
      counted: true,
    });
  }
  return claim.sourceKey;
}

/**
 * Writes the fixture. The body is `directed` with a passed audit unless `stage` or `auditStatus`
 * say otherwise; a `directed` body needs a passed audit (`record_bodies_directed_check`).
 */
export async function insertRecordFixture(
  db: Db,
  opts: { stage?: 'listed' | 'directed'; auditStatus?: 'none' | 'passed' } = {},
): Promise<RecordFixture> {
  const auditStatus = opts.auditStatus ?? 'passed';
  const stage = opts.stage ?? (auditStatus === 'passed' ? 'directed' : 'listed');
  if (stage === 'directed' && auditStatus !== 'passed') {
    throw new RangeError('a directed body needs a passed audit');
  }
  const body = await insertRecordBody(db, {
    congress: BODY_KEY,
    stage,
    auditStatus,
    auditedOn: auditStatus === 'passed' ? '2026-06-01' : null,
    listedOn: '2026-06-01',
    directedOn: stage === 'directed' ? '2026-07-01' : null,
    windowFrom: WINDOW_FROM,
    asOf: AS_OF,
    officialHosts: OFFICIAL_HOSTS,
    composition: {
      since_year: 2023,
      measures_counted: 7,
      r_for_d_against: 3,
      d_for_r_against: 2,
      both_majorities: 1,
      procedural_only: 1,
      signed_on: null,
    },
    motionRules: [
      {
        kind: 'passage',
        yes_relation: 'for_measure',
        counted: true,
        fast_track_statute: null,
        examples: ['On passage'],
      },
      {
        kind: 'fast_track',
        yes_relation: 'stopped_measure',
        counted: true,
        fast_track_statute: 'aeca_36b',
        examples: ['On the joint resolution of disapproval'],
      },
      {
        kind: 'procedure',
        yes_relation: 'none',
        counted: false,
        fast_track_statute: null,
        examples: ['On ordering the previous question'],
      },
    ],
    motionRulesVersion: RULES_VERSION,
  });
  const bodyRef: RecordRef = { id: body.id, sourceKey: body.sourceKey };

  const zz = await insertJurisdiction(db, { state: 'ZZ' });
  const office = await insertOffice(db, {
    jurisdictionId: zz.id,
    officeTypeId: 'us-house',
    seats: 2,
  });
  const member = personOf(
    await insertPerson(db, {
      name: 'Fixture Member A',
      firstName: 'Fixture',
      lastName: 'Member A',
    }),
  );
  const other = personOf(
    await insertPerson(db, {
      name: 'Fixture Member B',
      firstName: 'Fixture',
      lastName: 'Member B',
    }),
  );
  const candidate = personOf(
    await insertPerson(db, {
      name: 'Fixture Candidate C',
      firstName: 'Fixture',
      lastName: 'Candidate C',
    }),
  );
  await insertOfficeholder(db, { personId: member.id, officeId: office.id });
  await insertOfficeholder(db, { personId: other.id, officeId: office.id });
  const election = await insertElection(db, { officeId: office.id });
  await insertCandidacy(db, { personId: candidate.id, electionId: election.id });

  const familyRow = await insertIssueFamily(db, {
    issueId: FIXTURE_RECORD_ISSUE_ID,
    sourceKey: `${FIXTURE_RECORD_ISSUE_ID}.fixture-family`,
    topicName: 'Fixture housing',
    issueTopicName: 'Fixture housing topic',
    effectPhrase: 'expand fixture housing',
    reversePhrase: 'cut fixture housing',
    outcomeName: 'fixture housing',
  });
  const family: FamilyRef = {
    id: familyRow.id,
    sourceKey: familyRow.sourceKey,
    issueId: familyRow.issueId,
  };

  const measures: Labelled[] = [];
  for (const [index, yesMeans] of DIRECTIONS.entries()) {
    const { measure, version } = await measureWithVersion(db, body.id);
    const label = await insertMeasureLabel(db, {
      version,
      family,
      yesMeans,
      clean: 'clean',
      method: 'two_pass',
      status: 'audited',
      auditedOn: '2026-06-01',
    });
    const date = `2025-03-${String(index + 10)}`;
    const rollCall = await insertRollCall(db, {
      body: bodyRef,
      measure,
      version,
      voteDate: date,
      kind: 'passage',
      contest: 'contested',
    });
    measures.push({
      id: measure.id,
      key: measure.sourceKey,
      slug: measure.slug,
      rollCallId: rollCall.id,
      rollCallKey: rollCall.sourceKey,
      labelId: label.id,
      yesMeans,
      date,
    });
  }

  for (const [index, measure] of measures.entries()) {
    if (measure.yesMeans === 'advances') {
      await insertMemberVote(db, {
        rollCall: { id: measure.rollCallId, measureVersionId: null },
        person: refOf(member),
        option: 'yes',
      });
    }
    const vote = OTHER_VOTES[index] ?? null;
    if (vote !== null) {
      await insertMemberVote(db, {
        rollCall: { id: measure.rollCallId, measureVersionId: null },
        person: refOf(other),
        option: vote,
      });
    }
  }

  // The larger bill: a mixed label, voted on by both members, counted for no one.
  const larger = await measureWithVersion(db, body.id);
  await insertMeasureLabel(db, {
    version: larger.version,
    family,
    yesMeans: 'advances',
    clean: 'mixed',
    cleanQuote: 'Fixture unrelated section',
    method: 'two_pass',
    status: 'tagged',
  });
  const largerRollCall = await insertRollCall(db, {
    body: bodyRef,
    measure: larger.measure,
    version: larger.version,
    voteDate: '2025-04-01',
  });
  // A procedural vote on the first measure: listed, never counted.
  const procedure = await insertRollCall(db, {
    body: bodyRef,
    measure: { id: measures[0]?.id ?? '', sourceKey: measures[0]?.key ?? '' },
    measureVersionId: null,
    voteDate: '2025-03-01',
    kind: 'procedure',
    yesRelation: 'none',
    notCountedReason: 'motion_kind',
    motionText: 'On ordering the previous question',
  });
  // A measure labelled from its title only.
  const titleOnly = await measureWithVersion(db, body.id, true);
  await insertMeasureLabel(db, {
    version: titleOnly.version,
    family,
    sourceKey: `${titleOnly.version.sourceKey}|${FIXTURE_RECORD_ISSUE_ID}|`,
    familyId: null,
    yesMeans: null,
    clean: null,
    binding: null,
    quoteSource: 'title',
    method: 'title_only',
    status: 'tagged',
    model: null,
  });
  const titleRollCall = await insertRollCall(db, {
    body: bodyRef,
    measure: titleOnly.measure,
    version: titleOnly.version,
    voteDate: '2025-04-02',
  });
  for (const person of [member, other]) {
    for (const rollCallId of [largerRollCall.id, procedure.id, titleRollCall.id]) {
      await insertMemberVote(db, {
        rollCall: { id: rollCallId, measureVersionId: null },
        person: refOf(person),
        option: 'yes',
      });
    }
  }

  const advancing = measures.filter((measure) => measure.yesMeans === 'advances');
  const memberClaim = await insertVotesClaim(db, {
    person: member,
    body: bodyRef,
    family,
    votes: advancing.map((measure) => ({ measure, vote: 'yes' })),
  });
  const otherClaim = await insertVotesClaim(db, {
    person: other,
    body: bodyRef,
    family,
    votes: measures.flatMap((measure, index) => {
      const vote = OTHER_VOTES[index];
      return vote === 'yes' || vote === 'no' ? [{ measure, vote }] : [];
    }),
  });

  for (const person of [member, other]) {
    await insertRecordBodyMember(db, {
      body: bodyRef,
      person: refOf(person),
      firstDay: WINDOW_FROM,
      rollCallsInService: 10,
      rollCallsLinked: 10,
      complete: true,
      votesCast: 10,
    });
  }
  const quote = await insertPersonQuote(db, {
    person: refOf(member),
    issueId: FIXTURE_RECORD_ISSUE_ID,
    pageDate: '2026-01-15',
  });

  return {
    bodyId: body.id,
    bodyKey: BODY_KEY,
    officeId: office.id,
    officeSlug: office.slug,
    member,
    other,
    candidate,
    issueId: FIXTURE_RECORD_ISSUE_ID,
    familyKey: family.sourceKey,
    measures: measures.map((measure) => ({
      id: measure.id,
      key: measure.key,
      slug: measure.slug,
      rollCallKey: measure.rollCallKey,
    })),
    claimKeys: { member: memberClaim, other: otherClaim },
    quoteKey: quote.sourceKey,
    largerMeasureKey: larger.measure.sourceKey,
    titleOnlyMeasureKey: titleOnly.measure.sourceKey,
  };
}

const FLAG_WAIT_MS = 30_000;

/**
 * Turns the record switches and scope rules the way an admin would, then moves the clock past the
 * 30 seconds the flag helper and the record context keep what they read. `directions` turns that
 * rule on for each scope named; `lists` sets each scope's lists rule.
 */
export async function turnRecordSwitches(
  db: Db,
  clock: FakeClock,
  s: {
    records?: boolean;
    topicLines?: boolean;
    funding?: boolean;
    disclosures?: boolean;
    directions?: readonly string[];
    lists?: Record<string, 'on' | 'off'>;
  },
): Promise<void> {
  const flags: Array<[string, boolean | undefined]> = [
    ['records_on', s.records],
    ['topic_lines_on', s.topicLines],
    ['funding_on', s.funding],
    ['disclosures_on', s.disclosures],
  ];
  for (const [key, enabled] of flags) {
    if (enabled !== undefined) {
      await db.execute(sql`update app_flags set enabled = ${enabled} where key = ${key}`);
    }
  }
  for (const scope of s.directions ?? []) {
    await setRecordScopeRule(db, scope, { directions: 'on' });
  }
  for (const [scope, lists] of Object.entries(s.lists ?? {})) {
    await setRecordScopeRule(db, scope, { lists });
  }
  clock.advance(FLAG_WAIT_MS);
}
