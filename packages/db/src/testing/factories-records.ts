import { ISSUE_IDS, civicId, newId } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { entityTopicLinks, issueMoneyLists } from '../schema/money.ts';
import type {
  EntityTopicLinkRow,
  IssueMoneyListRow,
  NewEntityTopicLinkRow,
  NewIssueMoneyListRow,
} from '../schema/money.ts';
import {
  issueFamilies,
  measureLabels,
  measureSponsors,
  measureVersions,
  measures,
  memberVotes,
  personQuotes,
  personReplies,
  positionClaimEvidence,
  positionSummaries,
  positionClaims,
  recordBodies,
  recordBodyMembers,
  rollCalls,
} from '../schema/records.ts';
import type {
  IssueFamilyRow,
  MeasureLabelRow,
  MeasureRow,
  MeasureSponsorRow,
  MeasureVersionRow,
  MemberVoteRow,
  NewIssueFamilyRow,
  NewMeasureLabelRow,
  NewMeasureRow,
  NewMeasureSponsorRow,
  NewMeasureVersionRow,
  NewMemberVoteRow,
  NewPersonQuoteRow,
  NewPersonReplyRow,
  NewPositionClaimEvidenceRow,
  NewPositionClaimRow,
  NewRecordBodyMemberRow,
  NewRecordBodyRow,
  NewRollCallRow,
  PersonQuoteRow,
  PersonReplyRow,
  PositionClaimEvidenceRow,
  PositionClaimRow,
  NewPositionSummaryRow,
  PositionSummaryRow,
  RecordBodyMemberRow,
  RecordBodyRow,
  RollCallRow,
} from '../schema/records.ts';
import { insertUser, makeUser } from './factories/accounts.ts';
import { defaultFactoryContext } from './factories/context.ts';
import type { FactoryContext } from './factories/context.ts';
import { insertPerson, makePerson } from './factories/people.ts';
import { insertDonorEntity, makeDonorEntity } from './factories-money.ts';
import { idAt } from './ids.ts';
import { nextSequence } from './sequence.ts';

// The record factories (TEST-harness-factories). Fixture bodies are in state `ZZ` and keyed
// `zz-fixture-<letters>`, because a chamber word holds letters only; names start `Fixture`; links
// are on `fixture.example.test`. Civic rows take civicId(table, source_key). The scope rules are
// the migration's rows: tests turn them with setRecordScopeRule.

/** The issue every fixture record row names: the first issue by sort. */
export const FIXTURE_RECORD_ISSUE_ID: string = ISSUE_IDS[0];

/** The host of every fixture record link. */
const FIXTURE_HOST = 'fixture.example.test';

/** The rubric version every fixture family, label and claim carries. */
const FIXTURE_RUBRIC_VERSION = '2026.1';

/** The bijective base-26 letter form of a sequence: 1 is `a`, 26 `z`, 27 `aa`. */
export function seqLetters(seq: number): string {
  if (!Number.isInteger(seq) || seq < 1) {
    throw new RangeError(`a letter form takes a sequence from 1, not ${String(seq)}`);
  }
  let rest = seq;
  let letters = '';
  while (rest > 0) {
    const digit = (rest - 1) % 26;
    letters = String.fromCharCode(97 + digit) + letters;
    rest = Math.floor((rest - 1) / 26);
  }
  return letters;
}

/** The UTC calendar date of `at`, as `YYYY-MM-DD`. */
function utcDate(at: Date): string {
  return at.toISOString().slice(0, 10);
}

function firstRow<T>(rows: T[], table: string): T {
  const [row] = rows;
  if (row === undefined) {
    throw new Error(`The ${table} insert returned no row.`);
  }
  return row;
}

/** What a record factory needs of a row it names. */
export type RecordRef = { id: string; sourceKey: string };
/** What a record factory needs of a family it names. */
export type FamilyRef = RecordRef & { issueId: string };
/** What a record factory needs of a measure version it names. */
export type VersionRef = RecordRef & { measureId: string };
/** What a record factory needs of a roll call it names. */
export type RollCallRef = { id: string; measureVersionId: string | null };

function ref(row: { id: string; sourceKey: string }): RecordRef {
  return { id: row.id, sourceKey: row.sourceKey };
}

function versionRef(row: { id: string; sourceKey: string; measureId: string }): VersionRef {
  return { id: row.id, sourceKey: row.sourceKey, measureId: row.measureId };
}

function familyRef(row: { id: string; sourceKey: string; issueId: string }): FamilyRef {
  return { id: row.id, sourceKey: row.sourceKey, issueId: row.issueId };
}

function personRefOf(row: { id: string; sourceKey: string }): RecordRef {
  return ref(row);
}

function madePerson(): RecordRef {
  const row = makePerson();
  return { id: row.id, sourceKey: row.sourceKey };
}

function madeBody(): RecordRef {
  const row = makeRecordBody();
  return { id: row.id, sourceKey: row.sourceKey };
}

function madeFamily(): FamilyRef {
  const row = makeIssueFamily();
  return { id: row.id, sourceKey: row.sourceKey, issueId: row.issueId };
}

function madeMeasure(): RecordRef {
  const row = makeMeasure();
  return { id: row.id, sourceKey: row.sourceKey };
}

/** The overrides of the RecordBody factory: any column, and `congress` for a chamber of Congress. */
export type RecordBodyOverrides = Partial<NewRecordBodyRow> & {
  congress?: 'us-house' | 'us-senate';
};

/**
 * A state body `zz-fixture-<letters>` in `ZZ`, named `Fixture Body <seq>`, with the state lower
 * chamber's office type, vote coverage, stage `off`, no audit and the fixture host; every other
 * column null. `congress` gives that chamber of Congress instead, keyed by its name.
 */
export function makeRecordBody(overrides: RecordBodyOverrides = {}): NewRecordBodyRow & {
  id: string;
} {
  const { congress, ...columns } = overrides;
  const seq = nextSequence();
  const placed =
    congress === undefined
      ? {
          tier: 'state',
          scope: 'ZZ',
          state: 'ZZ',
          officeTypeIds: ['state-house'],
          sourceKey: `zz-fixture-${seqLetters(seq)}`,
        }
      : {
          tier: 'congress',
          scope: 'US',
          state: null,
          officeTypeIds: [congress],
          sourceKey: congress,
        };
  const sourceKey = columns.sourceKey ?? placed.sourceKey;
  return {
    name: `Fixture Body ${String(seq)}`,
    tier: placed.tier,
    scope: placed.scope,
    state: placed.state,
    officeTypeIds: placed.officeTypeIds,
    jurisdictionId: null,
    legistarClient: null,
    coverage: 'votes',
    coverageReason: null,
    stage: 'off',
    auditStatus: 'none',
    auditedOn: null,
    listedOn: null,
    directedOn: null,
    windowFrom: null,
    asOf: null,
    composition: null,
    asymmetry: null,
    motionRules: null,
    motionRulesVersion: null,
    minutesUrl: null,
    sourceUrl: null,
    officialHosts: [FIXTURE_HOST],
    sort: seq * 10,
    retiredAt: null,
    ...columns,
    id: columns.id ?? civicId('record_bodies', sourceKey),
    sourceKey,
  };
}

/** Writes makeRecordBody(overrides) and returns the stored row. */
export async function insertRecordBody(
  db: Db | Tx,
  overrides: RecordBodyOverrides = {},
): Promise<RecordBodyRow> {
  return firstRow(
    await db.insert(recordBodies).values(makeRecordBody(overrides)).returning(),
    'record_bodies',
  );
}

/** A family `<issue>.fixture-family-<seq>` of the first issue, at rubric version 2026.1. */
export function makeIssueFamily(overrides: Partial<NewIssueFamilyRow> = {}): NewIssueFamilyRow & {
  id: string;
} {
  const seq = nextSequence();
  const issueId = overrides.issueId ?? FIXTURE_RECORD_ISSUE_ID;
  const sourceKey = overrides.sourceKey ?? `${issueId}.fixture-family-${String(seq)}`;
  return {
    topicName: `Fixture topic ${String(seq)}`,
    issueTopicName: 'Fixture issue topic',
    effectPhrase: `fixture effect ${String(seq)}`,
    reversePhrase: `fixture reverse ${String(seq)}`,
    outcomeName: `fixture outcome ${String(seq)}`,
    topicNameEs: null,
    issueTopicNameEs: null,
    effectPhraseEs: null,
    reversePhraseEs: null,
    outcomeNameEs: null,
    exclusions: [],
    country: null,
    sort: seq,
    version: FIXTURE_RUBRIC_VERSION,
    retiredAt: null,
    ...overrides,
    issueId,
    id: overrides.id ?? civicId('issue_families', sourceKey),
    sourceKey,
  };
}

/** Writes makeIssueFamily(overrides) and returns the stored row. */
export async function insertIssueFamily(
  db: Db | Tx,
  overrides: Partial<NewIssueFamilyRow> = {},
): Promise<IssueFamilyRow> {
  return firstRow(
    await db.insert(issueFamilies).values(makeIssueFamily(overrides)).returning(),
    'issue_families',
  );
}

/** A federal bill `congress:200:hr:<seq>`, `H.R. <seq>`, of session 999, with no body. */
export function makeMeasure(overrides: Partial<NewMeasureRow> = {}): NewMeasureRow & {
  id: string;
} {
  const seq = String(nextSequence());
  const sourceKey = overrides.sourceKey ?? `congress:200:hr:${seq}`;
  return {
    slug: `fixture-measure-${seq}`,
    scope: 'US',
    bodyId: null,
    session: '999',
    identifier: `H.R. ${seq}`,
    measureType: 'bill',
    title: `Fixture measure ${seq}`,
    sourceUrl: `https://${FIXTURE_HOST}/measures/${seq}`,
    fieldMeta: {},
    retiredAt: null,
    ...overrides,
    id: overrides.id ?? civicId('measures', sourceKey),
    sourceKey,
  };
}

/** Writes makeMeasure(overrides) and returns the stored row. */
export async function insertMeasure(
  db: Db | Tx,
  overrides: Partial<NewMeasureRow> = {},
): Promise<MeasureRow> {
  return firstRow(await db.insert(measures).values(makeMeasure(overrides)).returning(), 'measures');
}

/** The overrides of a row that names its measure. */
export type MeasureRowOverrides<T> = Partial<T> & { measure?: RecordRef };

/** The introduced version `ih` of a measure, its whole text hashed. */
export function makeMeasureVersion(
  overrides: MeasureRowOverrides<NewMeasureVersionRow> = {},
): NewMeasureVersionRow & { id: string } {
  const { measure: given, ...columns } = overrides;
  const measure = given ?? madeMeasure();
  const versionCode = columns.versionCode ?? 'ih';
  const sourceKey = columns.sourceKey ?? `${measure.sourceKey}@${versionCode}`;
  return {
    measureId: measure.id,
    versionDate: null,
    textBasis: 'whole',
    textSha256: 'a'.repeat(64),
    textChars: 1000,
    sourceUrl: null,
    ...columns,
    versionCode,
    id: columns.id ?? civicId('measure_versions', sourceKey),
    sourceKey,
  };
}

/** Writes makeMeasureVersion, creating its measure when none is given; returns the stored row. */
export async function insertMeasureVersion(
  db: Db | Tx,
  overrides: MeasureRowOverrides<NewMeasureVersionRow> = {},
): Promise<MeasureVersionRow> {
  return db.transaction(async (tx) => {
    const measure = overrides.measure ?? ref(await insertMeasure(tx));
    return firstRow(
      await tx
        .insert(measureVersions)
        .values(makeMeasureVersion({ ...overrides, measure }))
        .returning(),
      'measure_versions',
    );
  });
}

/** The overrides of the MeasureLabel factory: any column, its version and its family. */
export type MeasureLabelOverrides = Partial<NewMeasureLabelRow> & {
  version?: VersionRef;
  family?: FamilyRef;
};

/** A tagged two-pass label: yes advances, clean, binding, quoted from the text. */
export function makeMeasureLabel(
  overrides: MeasureLabelOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewMeasureLabelRow & { id: string } {
  const { version: givenVersion, family: givenFamily, ...columns } = overrides;
  const version = givenVersion ?? versionRef(makeMeasureVersion());
  const family = givenFamily ?? madeFamily();
  const seq = nextSequence();
  const sourceKey =
    columns.sourceKey ?? `${version.sourceKey}|${family.issueId}|${family.sourceKey}`;
  return {
    measureVersionId: version.id,
    measureId: version.measureId,
    issueId: family.issueId,
    familyId: family.id,
    country: null,
    yesMeans: 'advances',
    clean: 'clean',
    cleanQuote: null,
    binding: true,
    quote: `Fixture quote ${String(seq)}`,
    quoteSource: 'text',
    method: 'two_pass',
    status: 'tagged',
    rubricVersion: FIXTURE_RUBRIC_VERSION,
    model: 'fixture-model',
    auditedOn: null,
    checkedAt: ctx.now,
    ...columns,
    id: columns.id ?? civicId('measure_labels', sourceKey),
    sourceKey,
  };
}

/** Writes makeMeasureLabel, creating its version and family when not given; returns the stored row. */
export async function insertMeasureLabel(
  db: Db | Tx,
  overrides: MeasureLabelOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<MeasureLabelRow> {
  return db.transaction(async (tx) => {
    const version: VersionRef = overrides.version ?? versionRef(await insertMeasureVersion(tx));
    const family: FamilyRef = overrides.family ?? familyRef(await insertIssueFamily(tx));
    return firstRow(
      await tx
        .insert(measureLabels)
        .values(makeMeasureLabel({ ...overrides, version, family }, ctx))
        .returning(),
      'measure_labels',
    );
  });
}

/** The overrides of a row that names a measure and a person. */
export type SponsorOverrides = Partial<NewMeasureSponsorRow> & {
  measure?: RecordRef;
  person?: RecordRef;
};

/** A primary sponsor of a measure. */
export function makeMeasureSponsor(overrides: SponsorOverrides = {}): NewMeasureSponsorRow {
  const { measure: givenMeasure, person: givenPerson, ...columns } = overrides;
  const measure = givenMeasure ?? madeMeasure();
  const person = givenPerson ?? madePerson();
  return { measureId: measure.id, personId: person.id, role: 'primary', ...columns };
}

/** Writes makeMeasureSponsor, creating its measure and person when not given. */
export async function insertMeasureSponsor(
  db: Db | Tx,
  overrides: SponsorOverrides = {},
): Promise<MeasureSponsorRow> {
  return db.transaction(async (tx) => {
    const measure = overrides.measure ?? ref(await insertMeasure(tx));
    const person = overrides.person ?? personRefOf(await insertPerson(tx));
    return firstRow(
      await tx
        .insert(measureSponsors)
        .values(makeMeasureSponsor({ ...overrides, measure, person }))
        .returning(),
      'measure_sponsors',
    );
  });
}

/** The overrides of the RollCall factory: any column, its body, measure and version. */
export type RollCallOverrides = Partial<NewRollCallRow> & {
  body?: RecordRef;
  measure?: RecordRef;
  version?: RecordRef;
};

/** A contested passage vote of 60 to 40 on the measure's version, passed, dated today. */
export function makeRollCall(
  overrides: RollCallOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewRollCallRow & { id: string } {
  const { body: givenBody, measure: givenMeasure, version: givenVersion, ...columns } = overrides;
  const body = givenBody ?? madeBody();
  const measure = givenMeasure ?? madeMeasure();
  const version = givenVersion ?? ref(makeMeasureVersion({ measure }));
  const seq = String(nextSequence());
  const sourceKey = columns.sourceKey ?? `house:200:1:${seq}`;
  return {
    bodyId: body.id,
    measureId: measure.id,
    measureVersionId: version.id,
    voteDate: utcDate(ctx.now),
    session: '999-1',
    rollNumber: seq,
    motionText: 'On passage',
    kind: 'passage',
    yesRelation: 'for_measure',
    fastTrackStatute: null,
    contest: 'contested',
    yesCount: 60,
    noCount: 40,
    presentCount: null,
    notVotingCount: null,
    partyTallies: null,
    result: 'Passed',
    passed: true,
    notCountedReason: null,
    sourceUrl: `https://${FIXTURE_HOST}/roll-calls/${seq}`,
    checkedAt: ctx.now,
    ...columns,
    id: columns.id ?? civicId('roll_calls', sourceKey),
    sourceKey,
  };
}

/** Writes makeRollCall, creating its body, measure and version when not given. */
export async function insertRollCall(
  db: Db | Tx,
  overrides: RollCallOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<RollCallRow> {
  return db.transaction(async (tx) => {
    const body = overrides.body ?? ref(await insertRecordBody(tx));
    const measure = overrides.measure ?? ref(await insertMeasure(tx));
    const version =
      overrides.version ??
      ('measureVersionId' in overrides && overrides.measureVersionId === null
        ? undefined
        : ref(await insertMeasureVersion(tx, { measure })));
    return firstRow(
      await tx
        .insert(rollCalls)
        .values(
          makeRollCall(
            { ...overrides, body, measure, ...(version === undefined ? {} : { version }) },
            ctx,
          ),
        )
        .returning(),
      'roll_calls',
    );
  });
}

/** The overrides of the MemberVote factory: any column, its roll call and person. */
export type MemberVoteOverrides = Partial<NewMemberVoteRow> & {
  rollCall?: RollCallRef;
  person?: RecordRef;
};

/** A member's yes on a roll call. */
export function makeMemberVote(overrides: MemberVoteOverrides = {}): NewMemberVoteRow {
  const { rollCall: givenRollCall, person: givenPerson, ...columns } = overrides;
  const rollCallId = givenRollCall?.id ?? makeRollCall().id;
  const person = givenPerson ?? madePerson();
  return { rollCallId, personId: person.id, option: 'yes', ...columns };
}

/** Writes makeMemberVote, creating its roll call and person when not given. */
export async function insertMemberVote(
  db: Db | Tx,
  overrides: MemberVoteOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<MemberVoteRow> {
  return db.transaction(async (tx) => {
    const rollCall = overrides.rollCall ?? (await insertRollCall(tx, {}, ctx));
    const person = overrides.person ?? personRefOf(await insertPerson(tx));
    return firstRow(
      await tx
        .insert(memberVotes)
        .values(makeMemberVote({ ...overrides, rollCall, person }))
        .returning(),
      'member_votes',
    );
  });
}

/** The overrides of the PositionClaim factory: any column, its person, body and family. */
export type PositionClaimOverrides = Partial<NewPositionClaimRow> & {
  person?: RecordRef;
  body?: RecordRef;
  family?: FamilyRef;
};

/** A `votes` claim resting on one counted vote for an advancing measure, today, with no category. */
export function makePositionClaim(
  overrides: PositionClaimOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewPositionClaimRow & { id: string } {
  const { person: givenPerson, body: givenBody, family: givenFamily, ...columns } = overrides;
  const person = givenPerson ?? madePerson();
  const body = givenBody ?? madeBody();
  const family = givenFamily ?? madeFamily();
  const kind = columns.kind ?? 'votes';
  const sourceKey =
    columns.sourceKey ?? `${person.sourceKey}|${body.sourceKey}|${family.sourceKey}|${kind}`;
  const today = utcDate(ctx.now);
  return {
    personId: person.id,
    bodyId: body.id,
    officeId: null,
    issueId: family.issueId,
    familyId: family.id,
    advancesFor: 1,
    advancesOf: 1,
    reversesFor: 0,
    reversesOf: 0,
    advancesPassed: 1,
    reversesPassed: 0,
    kSide: 1,
    mCounted: 1,
    notVoting: 0,
    fastTrack: 0,
    category: null,
    windowFrom: today,
    windowTo: today,
    ruleVersion: 'r2',
    rubricVersion: FIXTURE_RUBRIC_VERSION,
    ...columns,
    kind,
    id: columns.id ?? civicId('position_claims', sourceKey),
    sourceKey,
  };
}

/** Writes makePositionClaim, creating its person, body and family when not given. */
export async function insertPositionClaim(
  db: Db | Tx,
  overrides: PositionClaimOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<PositionClaimRow> {
  return db.transaction(async (tx) => {
    const person = overrides.person ?? personRefOf(await insertPerson(tx));
    const body = overrides.body ?? ref(await insertRecordBody(tx));
    const family: FamilyRef = overrides.family ?? familyRef(await insertIssueFamily(tx));
    return firstRow(
      await tx
        .insert(positionClaims)
        .values(makePositionClaim({ ...overrides, person, body, family }, ctx))
        .returning(),
      'position_claims',
    );
  });
}

/** A counted `roll_call` receipt, ordinal 1: the claim's person's yes on an advancing label. */
export function makePositionClaimEvidence(
  overrides: Partial<NewPositionClaimEvidenceRow> = {},
): NewPositionClaimEvidenceRow {
  const claimId = overrides.claimId ?? makePositionClaim().id;
  return {
    claimId,
    ordinal: 1,
    type: 'roll_call',
    rollCallId: overrides.rollCallId ?? makeRollCall().id,
    personId: overrides.personId ?? madePerson().id,
    measureId: null,
    measureLabelId: overrides.measureLabelId ?? makeMeasureLabel().id,
    moneyReceiptId: null,
    personQuoteId: null,
    vote: 'yes',
    yesMeans: 'advances',
    counted: true,
    ...overrides,
  };
}

/**
 * Writes makePositionClaimEvidence. Without a claim it inserts one; without a roll call it inserts
 * the claim's person's vote on a new roll call, and a label on that roll call's version.
 */
export async function insertPositionClaimEvidence(
  db: Db | Tx,
  overrides: Partial<NewPositionClaimEvidenceRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<PositionClaimEvidenceRow> {
  return db.transaction(async (tx) => {
    const claim =
      overrides.claimId === undefined
        ? await insertPositionClaim(tx, {}, ctx)
        : { id: overrides.claimId, personId: overrides.personId ?? null };
    const personId = overrides.personId ?? claim.personId;
    if (personId === null) {
      throw new Error('Evidence on a given claim needs its personId.');
    }
    let rollCallId = overrides.rollCallId;
    let measureLabelId = overrides.measureLabelId;
    if (rollCallId === undefined) {
      const rollCall = await insertRollCall(tx, {}, ctx);
      const [person] = await tx.execute<{ id: string; source_key: string }>(
        sql`select id, source_key from people where id = ${personId}`,
        'objects',
      );
      if (person === undefined) {
        throw new Error('The claim names no person.');
      }
      await insertMemberVote(
        tx,
        { rollCall, person: { id: person.id, sourceKey: person.source_key } },
        ctx,
      );
      rollCallId = rollCall.id;
      if (measureLabelId === undefined) {
        const [version] = await tx.execute<{ id: string; source_key: string; measure_id: string }>(
          sql`select id, source_key, measure_id from measure_versions where id = ${rollCall.measureVersionId}`,
          'objects',
        );
        if (version === undefined) {
          throw new Error('The roll call has no version.');
        }
        const label = await insertMeasureLabel(
          tx,
          {
            version: versionRef({
              id: version.id,
              sourceKey: version.source_key,
              measureId: version.measure_id,
            }),
          },
          ctx,
        );
        measureLabelId = label.id;
      }
    }
    if (measureLabelId === undefined) {
      measureLabelId = (await insertMeasureLabel(tx, {}, ctx)).id;
    }
    return firstRow(
      await tx
        .insert(positionClaimEvidence)
        .values(
          makePositionClaimEvidence({
            ...overrides,
            claimId: claim.id,
            personId,
            rollCallId,
            measureLabelId,
          }),
        )
        .returning(),
      'position_claim_evidence',
    );
  });
}

/** The overrides of a row that names a body and a person. */
export type BodyMemberOverrides = Partial<NewRecordBodyMemberRow> & {
  body?: RecordRef;
  person?: RecordRef;
};

/** A current member since 2025-01-03, complete, with 90 votes cast of 100 roll calls. */
export function makeRecordBodyMember(
  overrides: BodyMemberOverrides = {},
): NewRecordBodyMemberRow & { id: string } {
  const { body: givenBody, person: givenPerson, ...columns } = overrides;
  const body = givenBody ?? madeBody();
  const person = givenPerson ?? madePerson();
  const sourceKey = columns.sourceKey ?? `${body.sourceKey}|${person.sourceKey}`;
  return {
    bodyId: body.id,
    personId: person.id,
    officeId: null,
    firstDay: '2025-01-03',
    lastDay: null,
    isCurrent: true,
    rollCallsInService: 100,
    rollCallsLinked: 100,
    complete: true,
    votesCast: 90,
    ...columns,
    id: columns.id ?? civicId('record_body_members', sourceKey),
    sourceKey,
  };
}

/** Writes makeRecordBodyMember, creating its body and person when not given. */
export async function insertRecordBodyMember(
  db: Db | Tx,
  overrides: BodyMemberOverrides = {},
): Promise<RecordBodyMemberRow> {
  return db.transaction(async (tx) => {
    const body = overrides.body ?? ref(await insertRecordBody(tx));
    const person = overrides.person ?? personRefOf(await insertPerson(tx));
    return firstRow(
      await tx
        .insert(recordBodyMembers)
        .values(makeRecordBodyMember({ ...overrides, body, person }))
        .returning(),
      'record_body_members',
    );
  });
}

/** The overrides of a row that names a person. */
export type PersonWordsOverrides<T> = Partial<T> & { person?: RecordRef };

/** A current quote from the person's official site on the first issue, dated 2026-01-15. */
export function makePersonQuote(
  overrides: PersonWordsOverrides<NewPersonQuoteRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewPersonQuoteRow & { id: string } {
  const { person: givenPerson, ...columns } = overrides;
  const person = givenPerson ?? madePerson();
  const seq = nextSequence();
  const issueId = columns.issueId ?? FIXTURE_RECORD_ISSUE_ID;
  const sourceKey =
    columns.sourceKey ?? `${person.sourceKey}|${issueId}|${seq.toString(16).padStart(16, '0')}`;
  return {
    personId: person.id,
    rollCallId: null,
    quote: `Fixture statement ${String(seq)}`,
    sourceKind: 'official_site',
    sourceUrl: `https://${FIXTURE_HOST}/statements/${String(seq)}`,
    pageDate: '2026-01-15',
    checkedAt: ctx.now,
    replacedBy: null,
    ...columns,
    issueId,
    id: columns.id ?? civicId('person_quotes', sourceKey),
    sourceKey,
  };
}

/** Writes makePersonQuote, creating its person when none is given. */
export async function insertPersonQuote(
  db: Db | Tx,
  overrides: PersonWordsOverrides<NewPersonQuoteRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<PersonQuoteRow> {
  return db.transaction(async (tx) => {
    const person = overrides.person ?? personRefOf(await insertPerson(tx));
    return firstRow(
      await tx
        .insert(personQuotes)
        .values(makePersonQuote({ ...overrides, person }, ctx))
        .returning(),
      'person_quotes',
    );
  });
}

/** A reply on the first issue whose text carries the run's privacy marker. */
export function makePersonReply(
  overrides: PersonWordsOverrides<NewPersonReplyRow> = {},
): NewPersonReplyRow & { id: string } {
  const { person: givenPerson, ...columns } = overrides;
  const person = givenPerson ?? madePerson();
  const seq = nextSequence();
  return {
    issueId: FIXTURE_RECORD_ISSUE_ID,
    authorId: columns.authorId ?? makeUser().id,
    body: `Fixture reply ${String(seq)} ${marker()}`,
    ...columns,
    personId: person.id,
    id: columns.id ?? (columns.createdAt === undefined ? newId() : idAt(columns.createdAt)),
  };
}

/** Writes makePersonReply, creating its person and author when not given. */
export async function insertPersonReply(
  db: Db | Tx,
  overrides: PersonWordsOverrides<NewPersonReplyRow> = {},
): Promise<PersonReplyRow> {
  return db.transaction(async (tx) => {
    const person = overrides.person ?? personRefOf(await insertPerson(tx));
    const authorId = overrides.authorId ?? (await insertUser(tx)).id;
    return firstRow(
      await tx
        .insert(personReplies)
        .values(makePersonReply({ ...overrides, person, authorId }))
        .returning(),
      'person_replies',
    );
  });
}

/** The overrides of the EntityTopicLink factory: any column, and its committee. */
export type EntityTopicLinkOverrides = Partial<NewEntityTopicLinkRow> & { entity?: RecordRef };

/** A committee listed on the first issue by its name, the term `FIXTURE`, reviewed today. */
export function makeEntityTopicLink(
  overrides: EntityTopicLinkOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewEntityTopicLinkRow & { id: string } {
  const { entity: givenEntity, ...columns } = overrides;
  const entity =
    givenEntity ??
    ((): RecordRef => {
      const row = makeDonorEntity();
      return { id: row.id, sourceKey: row.sourceKey };
    })();
  const issueId = columns.issueId ?? FIXTURE_RECORD_ISSUE_ID;
  const sourceKey = columns.sourceKey ?? `${entity.sourceKey}|${issueId}`;
  return {
    entityId: entity.id,
    basis: 'name',
    term: 'FIXTURE',
    quote: null,
    quoteUrl: null,
    quoteReadOn: null,
    savedCopySha256: null,
    connectedOrgName: null,
    connectedOrgSource: null,
    status: 'listed',
    method: 'term_scan',
    reviewedOn: utcDate(ctx.now),
    ...columns,
    issueId,
    id: columns.id ?? civicId('entity_topic_links', sourceKey),
    sourceKey,
  };
}

/** Writes makeEntityTopicLink, creating its committee when none is given. */
export async function insertEntityTopicLink(
  db: Db | Tx,
  overrides: EntityTopicLinkOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<EntityTopicLinkRow> {
  return db.transaction(async (tx) => {
    const entity = overrides.entity ?? ref(await insertDonorEntity(tx));
    return firstRow(
      await tx
        .insert(entityTopicLinks)
        .values(makeEntityTopicLink({ ...overrides, entity }, ctx))
        .returning(),
      'entity_topic_links',
    );
  });
}

/** The first issue's money list: one scan term, nothing queued, not yet approved. */
export function makeIssueMoneyList(
  overrides: Partial<NewIssueMoneyListRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewIssueMoneyListRow & { id: string } {
  const issueId = overrides.issueId ?? FIXTURE_RECORD_ISSUE_ID;
  const sourceKey = overrides.sourceKey ?? issueId;
  return {
    subject: 'Fixture subject',
    scanTerms: ['FIXTURE'],
    exclusions: [],
    queuedCount: 0,
    listedCount: 0,
    rejectedCount: 0,
    equalTreatment: null,
    approvedOn: null,
    rubricVersion: FIXTURE_RUBRIC_VERSION,
    checkedAt: ctx.now,
    ...overrides,
    issueId,
    id: overrides.id ?? civicId('issue_money_lists', sourceKey),
    sourceKey,
  };
}

/** Writes makeIssueMoneyList(overrides) and returns the stored row. */
export async function insertIssueMoneyList(
  db: Db | Tx,
  overrides: Partial<NewIssueMoneyListRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<IssueMoneyListRow> {
  return firstRow(
    await db.insert(issueMoneyLists).values(makeIssueMoneyList(overrides, ctx)).returning(),
    'issue_money_lists',
  );
}

/**
 * Turns one scope's rules the way tests turn flags: one update of the migration's row. Throws a
 * RangeError for a scope with no row. resetDb() puts every row back.
 */
export async function setRecordScopeRule(
  db: Db | Tx,
  scope: string,
  rule: { lists?: 'on' | 'off'; directions?: 'on' | 'off' },
): Promise<void> {
  const rows = await db.execute<{ scope: string }>(
    sql`update record_scope_rules
        set lists = coalesce(${rule.lists ?? null}::text, lists),
            directions = coalesce(${rule.directions ?? null}::text, directions)
        where scope = ${scope}
        returning scope`,
    'objects',
  );
  if (rows.length === 0) {
    throw new RangeError(`no record scope rule for ${scope}`);
  }
}

/**
 * A position summary of the person on the first issue (T-position_summaries): tier 1, one fixture
 * sentence citing `cites` (default: one fixture key), generated at the context's time. Its id is
 * the civic id of `<person key>|<issue id>`.
 */
export function makePositionSummary(
  overrides: PersonWordsOverrides<NewPositionSummaryRow> & { cites?: readonly string[] } = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewPositionSummaryRow & { id: string } {
  const { person: givenPerson, cites, ...columns } = overrides;
  const person = givenPerson ?? madePerson();
  const seq = nextSequence();
  const issueId = columns.issueId ?? FIXTURE_RECORD_ISSUE_ID;
  const sourceKey = columns.sourceKey ?? `${person.sourceKey}|${issueId}`;
  return {
    inputHash: seq.toString(16).padStart(64, '0'),
    tier: 1,
    model: 'fixture-model',
    promptVersion: 'fixture-summary-v1',
    generatedAt: ctx.now,
    sentences: [
      {
        text: `Fixture summary sentence ${String(seq)}.`,
        cites: [...(cites ?? [`fixture-cite-${String(seq)}`])],
      },
    ],
    ...columns,
    personId: person.id,
    issueId,
    id: columns.id ?? civicId('position_summaries', sourceKey),
    sourceKey,
  };
}

/** Writes makePositionSummary, creating its person when none is given. */
export async function insertPositionSummary(
  db: Db | Tx,
  overrides: PersonWordsOverrides<NewPositionSummaryRow> & { cites?: readonly string[] } = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<PositionSummaryRow> {
  return db.transaction(async (tx) => {
    const person = overrides.person ?? personRefOf(await insertPerson(tx));
    return firstRow(
      await tx
        .insert(positionSummaries)
        .values(makePositionSummary({ ...overrides, person }, ctx))
        .returning(),
      'position_summaries',
    );
  });
}
