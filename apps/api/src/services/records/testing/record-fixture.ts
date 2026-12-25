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
import { countClaim, measureSlug, textVersionCode } from '@citizenrun/shared/record';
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

/**
 * A claim of the person on the family with counted evidence, its columns from countClaim: `votes`
 * over the fixture window unless `kind` and `window` say otherwise.
 */
async function insertVotesClaim(
  db: Db,
  input: {
    person: Person;
    body: RecordRef;
    family: FamilyRef;
    votes: ReadonlyArray<{ measure: Labelled; vote: 'yes' | 'no' }>;
    kind?: 'votes' | 'prior_office_votes';
    window?: { from: string; to: string };
  },
): Promise<string> {
  const kind = input.kind ?? 'votes';
  const counted: CountedVote[] = input.votes.map(({ measure, vote }) => ({
    rollCallKey: measure.rollCallKey,
    measureKey: measure.key,
    date: measure.date,
    vote,
    yesMeans: measure.yesMeans,
    fastTrack: false,
    bodyPassed: true,
  }));
  const counts = countClaim(counted, kind);
  const claim = await insertPositionClaim(db, {
    person: refOf(input.person),
    body: input.body,
    family: input.family,
    kind,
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
    windowFrom: input.window?.from ?? WINDOW_FROM,
    windowTo: input.window?.to ?? AS_OF,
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

// The fixture of earlier offices, local lists and the fixed states, on top of the shared one:
// member A served in a state senate before (with a prior-office claim there); a city council is a
// local body listed with a unanimous and a split item; a sheriff, a school board member, a mayor,
// a governor who served in the senate, a county clerk candidate, a former House member running
// again, a council member of a town whose body publishes votes only as documents, and a member of
// a chamber with no vote data. Made-up rows named "Fixture", in state `ZZ`.

export type M16RecordFixture = RecordFixture & {
  earlierBodyKey: 'zz-senate';
  earlierFamilyClaimKey: string;
  localBodyKey: 'legistar:fixture-city';
  councilMember: { id: string; key: string; slug: string };
  localUnanimousRollCallKey: string;
  localSplitRollCallKey: string;
  sheriff: { id: string; slug: string };
  schoolBoardMember: { id: string; slug: string };
  mayor: { id: string; slug: string };
  clerkCandidate: { id: string; slug: string };
  formerMemberCandidate: { id: string; slug: string };
  tokenCouncilMember: { id: string; slug: string };
  noVoteDataMember: { id: string; slug: string };
  governor: { id: string; slug: string };
  /** The earlier body's id, its seven measures (as the shared fixture's) and the senate office. */
  earlierBodyId: string;
  earlierMeasures: Array<{ id: string; key: string; slug: string; rollCallKey: string }>;
  stateSenateOfficeId: string;
  /** The local body's id and its two measures, each with its labelled version. */
  localBodyId: string;
  localMeasures: Array<{ id: string; key: string; versionId: string; versionKey: string }>;
};

const EARLIER_BODY_KEY = 'zz-senate';
const LOCAL_CLIENT = 'fixture-city';
const LOCAL_BODY_KEY = 'legistar:fixture-city';
const TOWN_CLIENT = 'fixture-town';
const EARLIER_FIRST_DAY = '2019-01-14';
const EARLIER_LAST_DAY = '2024-12-31';
const GOVERNOR_LAST_DAY = '2022-12-31';
const ZZ_AS_OF = '2026-10-01';
/** Member A's votes on the senate's seven measures: yes on five advancing, no on one, no on the reversing one. */
const EARLIER_VOTES: ReadonlyArray<'yes' | 'no'> = ['yes', 'yes', 'yes', 'yes', 'yes', 'no', 'no'];

/** A local body's stored rules: the two never-counted rows of its client's action table. */
const LOCAL_MOTION_RULES = [
  {
    kind: 'passage',
    yes_relation: 'for_measure',
    counted: false,
    fast_track_statute: null,
    examples: ['Fixture adopted'],
  },
  { kind: 'unknown', yes_relation: 'none', counted: false, fast_track_statute: null, examples: [] },
];

async function fixturePerson(db: Db, lastName: string): Promise<Person> {
  return personOf(
    await insertPerson(db, { name: `Fixture ${lastName}`, firstName: 'Fixture', lastName }),
  );
}

/** A person seated in a new office of the type in the jurisdiction. */
async function seatedIn(
  db: Db,
  lastName: string,
  office: { jurisdictionId: string; officeTypeId: string },
): Promise<Person> {
  const person = await fixturePerson(db, lastName);
  const row = await insertOffice(db, office);
  await insertOfficeholder(db, { personId: person.id, officeId: row.id });
  return person;
}

function slugOf(person: Person): { id: string; slug: string } {
  return { id: person.id, slug: person.slug };
}

/**
 * Writes the shared fixture, then the rows above. The senate is `directed` with a passed audit
 * unless `earlierStage` says `listed`; record scope rule `ZZ` exists with lists and directions on.
 */
export async function insertM16RecordFixture(
  db: Db,
  opts: { earlierStage?: 'listed' | 'directed' } = {},
): Promise<M16RecordFixture> {
  const base = await insertRecordFixture(db);
  const earlierStage = opts.earlierStage ?? 'directed';
  await db.execute(
    sql`insert into record_scope_rules (scope, lists, directions) values ('ZZ', 'on', 'on')
        on conflict (scope) do update set lists = 'on', directions = 'on'`,
  );
  const [familyRow] = await db.execute<{ id: string }>(
    sql`select id from issue_families where source_key = ${base.familyKey}`,
    'objects',
  );
  if (familyRow === undefined) {
    throw new Error('the shared fixture wrote no family');
  }
  const family: FamilyRef = { id: familyRow.id, sourceKey: base.familyKey, issueId: base.issueId };

  const state = await insertJurisdiction(db, { state: 'ZZ', kind: 'state', name: 'Fixture State' });
  const county = await insertJurisdiction(db, { state: 'ZZ', kind: 'county' });
  const city = await insertJurisdiction(db, { state: 'ZZ', kind: 'city', name: 'Fixture City' });
  const town = await insertJurisdiction(db, { state: 'ZZ', kind: 'city', name: 'Fixture Town' });

  // The earlier office: the state senate, its seven measures and member A's ended membership.
  const senate = await insertRecordBody(db, {
    sourceKey: EARLIER_BODY_KEY,
    name: 'Fixture State Senate',
    officeTypeIds: ['state-senate'],
    stage: earlierStage,
    auditStatus: 'passed',
    auditedOn: '2026-06-01',
    listedOn: '2026-06-01',
    directedOn: earlierStage === 'directed' ? '2026-07-01' : null,
    windowFrom: EARLIER_FIRST_DAY,
    asOf: ZZ_AS_OF,
    officialHosts: ['leg.example.test'],
    composition: {
      since_year: 2019,
      measures_counted: 7,
      r_for_d_against: 2,
      d_for_r_against: 2,
      both_majorities: 3,
      procedural_only: 0,
      signed_on: null,
    },
    motionRules: [
      {
        kind: 'passage',
        yes_relation: 'for_measure',
        counted: true,
        fast_track_statute: null,
        examples: ['Fixture third reading'],
      },
    ],
    motionRulesVersion: RULES_VERSION,
  });
  const senateRef: RecordRef = { id: senate.id, sourceKey: senate.sourceKey };
  const senateOffice = await insertOffice(db, {
    jurisdictionId: state.id,
    officeTypeId: 'state-senate',
  });
  const member = base.member;
  await insertRecordBodyMember(db, {
    body: senateRef,
    person: refOf(member),
    officeId: senateOffice.id,
    firstDay: EARLIER_FIRST_DAY,
    lastDay: EARLIER_LAST_DAY,
    isCurrent: false,
    rollCallsInService: 7,
    rollCallsLinked: 7,
    complete: true,
    votesCast: 7,
  });
  const earlier: Labelled[] = [];
  for (const [index, yesMeans] of DIRECTIONS.entries()) {
    const measure = await insertMeasure(db, { bodyId: senate.id, scope: 'ZZ' });
    const version = await insertMeasureVersion(db, {
      measure: { id: measure.id, sourceKey: measure.sourceKey },
    });
    const versionRef = { id: version.id, sourceKey: version.sourceKey, measureId: measure.id };
    const label = await insertMeasureLabel(db, {
      version: versionRef,
      family,
      yesMeans,
      clean: 'clean',
      method: 'two_pass',
      status: 'audited',
      auditedOn: '2026-06-01',
    });
    const date = `2021-03-${String(index + 10)}`;
    const rollCall = await insertRollCall(db, {
      body: senateRef,
      measure: { id: measure.id, sourceKey: measure.sourceKey },
      version: { id: version.id, sourceKey: version.sourceKey },
      voteDate: date,
      kind: 'passage',
      contest: 'contested',
      sourceUrl: `https://leg.example.test/votes/${String(index + 1)}`,
    });
    earlier.push({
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
  const earlierVotes = earlier.map((measure, index) => ({
    measure,
    vote: EARLIER_VOTES[index] ?? 'no',
  }));
  for (const { measure, vote } of earlierVotes) {
    await insertMemberVote(db, {
      rollCall: { id: measure.rollCallId, measureVersionId: null },
      person: refOf(member),
      option: vote,
    });
  }
  const earlierFamilyClaimKey = await insertVotesClaim(db, {
    person: member,
    body: senateRef,
    family,
    votes: earlierVotes,
    kind: 'prior_office_votes',
    window: { from: EARLIER_FIRST_DAY, to: EARLIER_LAST_DAY },
  });

  // The local body: a city council listed as a plain list, with a unanimous and a split item.
  const local = await insertRecordBody(db, {
    sourceKey: LOCAL_BODY_KEY,
    name: 'Fixture City Council',
    tier: 'local',
    scope: 'ZZ',
    state: 'ZZ',
    jurisdictionId: city.id,
    legistarClient: LOCAL_CLIENT,
    officeTypeIds: ['city-council'],
    stage: 'listed',
    listedOn: '2026-06-01',
    windowFrom: '2025-01-01',
    asOf: ZZ_AS_OF,
    officialHosts: ['fixture-city.example.test'],
    motionRules: LOCAL_MOTION_RULES,
    motionRulesVersion: null,
  });
  const localRef: RecordRef = { id: local.id, sourceKey: local.sourceKey };
  const councilMember = await seatedIn(db, 'Council Member', {
    jurisdictionId: city.id,
    officeTypeId: 'city-council',
  });
  await insertRecordBodyMember(db, {
    body: localRef,
    person: refOf(councilMember),
    firstDay: '2025-01-06',
    rollCallsInService: 2,
    rollCallsLinked: 2,
    complete: true,
    votesCast: 2,
  });
  const localMeasures: M16RecordFixture['localMeasures'] = [];
  for (const number of [1, 2]) {
    const measure = await insertMeasure(db, {
      bodyId: local.id,
      scope: 'ZZ',
      sourceKey: `legistar:${LOCAL_CLIENT}:${String(number)}`,
      measureType: 'local_matter',
      identifier: `Fixture ${String(number)}`,
    });
    const version = await insertMeasureVersion(db, {
      measure: { id: measure.id, sourceKey: measure.sourceKey },
    });
    await insertMeasureLabel(db, {
      version: { id: version.id, sourceKey: version.sourceKey, measureId: measure.id },
      family,
      sourceKey: `${version.sourceKey}|${base.issueId}|`,
      familyId: null,
      yesMeans: null,
      clean: null,
      binding: null,
      method: 'tag_only',
      status: 'tagged',
    });
    localMeasures.push({
      id: measure.id,
      key: measure.sourceKey,
      versionId: version.id,
      versionKey: version.sourceKey,
    });
  }
  const localRollCalls = [
    { number: 1001, yes: 9, no: 0, contest: 'unanimous', date: '2025-06-02' },
    { number: 1002, yes: 5, no: 4, contest: 'contested', date: '2025-06-09' },
  ] as const;
  const localKeys: string[] = [];
  for (const [index, spec] of localRollCalls.entries()) {
    const measure = localMeasures[index];
    if (measure === undefined) {
      throw new Error('no local measure');
    }
    const rollCall = await insertRollCall(db, {
      body: localRef,
      measure: { id: measure.id, sourceKey: measure.key },
      version: { id: measure.versionId, sourceKey: measure.versionKey },
      sourceKey: `legistar:${LOCAL_CLIENT}:${String(spec.number)}`,
      voteDate: spec.date,
      motionText: 'Fixture adopted',
      kind: 'passage',
      contest: spec.contest,
      yesCount: spec.yes,
      noCount: spec.no,
      notCountedReason: spec.contest === 'unanimous' ? 'not_contested' : null,
      sourceUrl: `https://fixture-city.example.test/votes/${String(spec.number)}`,
    });
    await insertMemberVote(db, {
      rollCall: { id: rollCall.id, measureVersionId: null },
      person: refOf(councilMember),
      option: 'yes',
    });
    localKeys.push(rollCall.sourceKey);
  }

  // Offices no body covers.
  const sheriff = await seatedIn(db, 'Sheriff', {
    jurisdictionId: county.id,
    officeTypeId: 'sheriff',
  });
  const schoolBoardMember = await seatedIn(db, 'School Board Member', {
    jurisdictionId: county.id,
    officeTypeId: 'school-board',
  });
  const mayor = await seatedIn(db, 'Mayor', { jurisdictionId: city.id, officeTypeId: 'mayor' });
  const clerkCandidate = await fixturePerson(db, 'Clerk Candidate');
  const clerkOffice = await insertOffice(db, {
    jurisdictionId: county.id,
    officeTypeId: 'county-clerk',
  });
  await insertCandidacy(db, {
    personId: clerkCandidate.id,
    electionId: (await insertElection(db, { officeId: clerkOffice.id })).id,
  });

  // A former House member with no seat, running for the House again.
  const formerMemberCandidate = await fixturePerson(db, 'Former Member');
  await insertRecordBodyMember(db, {
    body: { id: base.bodyId, sourceKey: base.bodyKey },
    person: refOf(formerMemberCandidate),
    officeId: base.officeId,
    firstDay: '2019-01-03',
    lastDay: '2023-01-03',
    isCurrent: false,
    rollCallsInService: 10,
    rollCallsLinked: 10,
    complete: true,
    votesCast: 10,
  });
  // The shared fixture's election for the House office.
  const [houseElection] = await db.execute<{ id: string }>(
    sql`select id from elections where office_id = ${base.officeId}::uuid`,
    'objects',
  );
  if (houseElection === undefined) {
    throw new Error('the shared fixture wrote no election');
  }
  await insertCandidacy(db, { personId: formerMemberCandidate.id, electionId: houseElection.id });

  // A town council whose body publishes votes only as documents.
  await insertRecordBody(db, {
    sourceKey: `legistar:${TOWN_CLIENT}`,
    name: 'Fixture Town Council',
    tier: 'local',
    scope: 'ZZ',
    state: 'ZZ',
    jurisdictionId: town.id,
    legistarClient: TOWN_CLIENT,
    officeTypeIds: ['city-council'],
    coverage: 'documents_only',
    minutesUrl: 'https://fixture.example.test/minutes',
    officialHosts: ['fixture.example.test'],
  });
  const tokenCouncilMember = await seatedIn(db, 'Town Council Member', {
    jurisdictionId: town.id,
    officeTypeId: 'city-council',
  });

  // A chamber with no vote data.
  await insertRecordBody(db, {
    sourceKey: 'zz-house',
    name: 'Fixture State House',
    officeTypeIds: ['state-house'],
    coverage: 'no_vote_data',
    coverageReason: 'Fixture: no roll calls are published',
  });
  const noVoteDataMember = await seatedIn(db, 'House Member', {
    jurisdictionId: state.id,
    officeTypeId: 'state-house',
  });

  // A governor who served in the senate, with votes on two of its roll calls.
  const governor = await seatedIn(db, 'Governor', {
    jurisdictionId: state.id,
    officeTypeId: 'governor',
  });
  await insertRecordBodyMember(db, {
    body: senateRef,
    person: refOf(governor),
    officeId: senateOffice.id,
    firstDay: EARLIER_FIRST_DAY,
    lastDay: GOVERNOR_LAST_DAY,
    isCurrent: false,
    rollCallsInService: 2,
    rollCallsLinked: 2,
    complete: true,
    votesCast: 2,
  });
  for (const measure of earlier.slice(0, 2)) {
    await insertMemberVote(db, {
      rollCall: { id: measure.rollCallId, measureVersionId: null },
      person: refOf(governor),
      option: 'yes',
    });
  }

  return {
    ...base,
    earlierBodyKey: EARLIER_BODY_KEY,
    earlierFamilyClaimKey,
    localBodyKey: LOCAL_BODY_KEY,
    councilMember,
    localUnanimousRollCallKey: localKeys[0] ?? '',
    localSplitRollCallKey: localKeys[1] ?? '',
    sheriff: slugOf(sheriff),
    schoolBoardMember: slugOf(schoolBoardMember),
    mayor: slugOf(mayor),
    clerkCandidate: slugOf(clerkCandidate),
    formerMemberCandidate: slugOf(formerMemberCandidate),
    tokenCouncilMember: slugOf(tokenCouncilMember),
    noVoteDataMember: slugOf(noVoteDataMember),
    governor: slugOf(governor),
    earlierBodyId: senate.id,
    earlierMeasures: earlier.map((measure) => ({
      id: measure.id,
      key: measure.key,
      slug: measure.slug,
      rollCallKey: measure.rollCallKey,
    })),
    stateSenateOfficeId: senateOffice.id,
    localBodyId: local.id,
    localMeasures,
  };
}

/**
 * A person who served in the senate before and holds no office: the ended membership and a yes on
 * its first two roll calls. The caller adds what they do now (a seat, a candidacy or nothing).
 */
export async function insertFormerSenator(
  db: Db,
  m: M16RecordFixture,
  lastName: string,
): Promise<{ id: string; key: string; slug: string }> {
  const person = await fixturePerson(db, lastName);
  await insertRecordBodyMember(db, {
    body: { id: m.earlierBodyId, sourceKey: m.earlierBodyKey },
    person: refOf(person),
    officeId: m.stateSenateOfficeId,
    firstDay: EARLIER_FIRST_DAY,
    lastDay: EARLIER_LAST_DAY,
    isCurrent: false,
    rollCallsInService: 2,
    rollCallsLinked: 2,
    complete: true,
    votesCast: 2,
  });
  for (const measure of m.earlierMeasures.slice(0, 2)) {
    const [rollCall] = await db.execute<{ id: string }>(
      sql`select id from roll_calls where source_key = ${measure.rollCallKey}`,
      'objects',
    );
    await insertMemberVote(db, {
      rollCall: { id: rollCall?.id ?? '', measureVersionId: null },
      person: refOf(person),
      option: 'yes',
    });
  }
  return { id: person.id, key: person.key, slug: person.slug };
}

/** A candidacy of the person for a new office of the type in the fixture city or its state. */
export async function runFor(
  db: Db,
  personId: string,
  officeTypeId: string,
  opts: { status?: 'withdrawn' } = {},
): Promise<{ officeId: string; electionId: string }> {
  const [city] = await db.execute<{ id: string }>(
    sql`select id from jurisdictions where state = 'ZZ' and name = 'Fixture City'`,
    'objects',
  );
  const office = await insertOffice(db, { jurisdictionId: city?.id ?? '', officeTypeId });
  const election = await insertElection(db, { officeId: office.id });
  await insertCandidacy(db, { personId, electionId: election.id, ...opts });
  return { officeId: office.id, electionId: election.id };
}

export type LocalRecordFixture = {
  bodyId: string;
  bodyKey: string;
  /** The council's one official host, the host a dispute of its rows cites. */
  officialHost: string;
  member: Person;
  other: Person;
  issueId: string;
  measure: { id: string; key: string; slug: string };
  rollCallId: string;
  rollCallKey: string;
};

const LOCAL_HOST = 'council.fixture.example.test';

/**
 * A local body beside the shared fixture: the fixture city's council in `ZZ`, keyed
 * `legistar:fixture-city` (L-record-keys) and `listed`, with two members seated on its council
 * office; one matter with a text version and a tag-only label, as a local body's matters are
 * labelled; the council's contested vote on it with the first member's yes and the second's no;
 * and both members' complete rows.
 */
export async function insertLocalRecordFixture(db: Db): Promise<LocalRecordFixture> {
  const city = await insertJurisdiction(db, { kind: 'city', state: 'ZZ' });
  const office = await insertOffice(db, {
    jurisdictionId: city.id,
    officeTypeId: 'city-council',
    seats: 2,
  });
  const body = await insertRecordBody(db, {
    sourceKey: LOCAL_BODY_KEY,
    name: 'Fixture City Council',
    tier: 'local',
    scope: 'ZZ',
    state: 'ZZ',
    officeTypeIds: ['city-council'],
    jurisdictionId: city.id,
    legistarClient: 'fixture-city',
    stage: 'listed',
    listedOn: '2026-06-01',
    windowFrom: WINDOW_FROM,
    asOf: AS_OF,
    officialHosts: [LOCAL_HOST],
  });
  const bodyRef: RecordRef = { id: body.id, sourceKey: body.sourceKey };
  const member = personOf(
    await insertPerson(db, {
      name: 'Fixture Council Member A',
      firstName: 'Fixture',
      lastName: 'Council Member A',
    }),
  );
  const other = personOf(
    await insertPerson(db, {
      name: 'Fixture Council Member B',
      firstName: 'Fixture',
      lastName: 'Council Member B',
    }),
  );
  for (const person of [member, other]) {
    await insertOfficeholder(db, { personId: person.id, officeId: office.id });
  }

  const measureKey = `${LOCAL_BODY_KEY}:81001`;
  const measure = await insertMeasure(db, {
    sourceKey: measureKey,
    slug: measureSlug('ZZ', '2025', 'Ord 1', measureKey),
    scope: 'ZZ',
    bodyId: body.id,
    session: '2025',
    identifier: 'Ord 1',
    measureType: 'local_matter',
    title: 'Fixture ordinance 1',
    sourceUrl: `https://${LOCAL_HOST}/matters/81001`,
  });
  const measureRef: RecordRef = { id: measure.id, sourceKey: measure.sourceKey };
  const textSha256 = 'a'.repeat(64);
  const version = await insertMeasureVersion(db, {
    measure: measureRef,
    versionCode: textVersionCode(textSha256),
    textSha256,
  });
  const family = await insertIssueFamily(db, { issueId: FIXTURE_RECORD_ISSUE_ID });
  await insertMeasureLabel(db, {
    version: { id: version.id, sourceKey: version.sourceKey, measureId: measure.id },
    family: { id: family.id, sourceKey: family.sourceKey, issueId: family.issueId },
    sourceKey: `${version.sourceKey}|${FIXTURE_RECORD_ISSUE_ID}|`,
    familyId: null,
    yesMeans: null,
    clean: null,
    binding: null,
    method: 'tag_only',
    status: 'tagged',
    rubricVersion: null,
  });
  const rollCall = await insertRollCall(db, {
    body: bodyRef,
    measure: measureRef,
    version: { id: version.id, sourceKey: version.sourceKey },
    sourceKey: `${LOCAL_BODY_KEY}:91001`,
    session: '2025',
    rollNumber: '91001',
    voteDate: '2025-03-10',
    motionText: 'Adopt the fixture ordinance',
    yesCount: 5,
    noCount: 2,
    result: 'Adopted',
    sourceUrl: `https://${LOCAL_HOST}/event-items/91001`,
  });
  for (const [person, option] of [
    [member, 'yes'],
    [other, 'no'],
  ] as const) {
    await insertMemberVote(db, {
      rollCall: { id: rollCall.id, measureVersionId: null },
      person: refOf(person),
      option,
    });
    await insertRecordBodyMember(db, {
      body: bodyRef,
      person: refOf(person),
      firstDay: WINDOW_FROM,
      rollCallsInService: 1,
      rollCallsLinked: 1,
      complete: true,
      votesCast: 1,
    });
  }
  return {
    bodyId: body.id,
    bodyKey: LOCAL_BODY_KEY,
    officialHost: LOCAL_HOST,
    member,
    other,
    issueId: FIXTURE_RECORD_ISSUE_ID,
    measure: { id: measure.id, key: measure.sourceKey, slug: measure.slug },
    rollCallId: rollCall.id,
    rollCallKey: rollCall.sourceKey,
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
