import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  BUNDLE_SCHEMA_REVISION,
  BUNDLE_SCHEMA_VERSION,
  LOADER_SCHEMA_REVISION,
  POSITION_SUMMARIES_REVISION,
} from '@citizenrun/shared';
import {
  EXECUTIVE_LABELS_REVISION,
  RECORDS_FILES_R18,
  RECORDS_FILES_R19,
  RECORDS_FILES_R25,
  RECORDS_FILES_R29,
  RECORDS_FILE_PART,
  RECORDS_SERVICE_REVISION,
} from '@citizenrun/shared/kinds';
import type { KindManifest, RecordsLoadFileName } from '@citizenrun/shared/kinds';
import { labelChangeKey } from '@citizenrun/shared/funding';
import {
  CLAIM_RULE_VERSION,
  attendanceKey,
  bodyMemberKey,
  claimKey,
  committeeKey,
  committeeSeatKey,
  countClaim,
  executiveActionKey,
  executiveActionLabelKey,
  familyKey,
  measureLabelKey,
  measureSlug,
  measureSponsorKey,
  measureVersionKey,
  memberVoteKey,
  openStatesMeasureKey,
  personQuoteKey,
  rollCallKey,
} from '@citizenrun/shared/record';
import type { ClaimKind, CountedVote } from '@citizenrun/shared/record';
import { putTestObject } from '../../../testing/storage.ts';

// The fixture records bundles of TEST-records-bundle-gates: a records bundle that passes every
// gate and one change per gate a bundle can fail. The bodies are the fixture state ZZ's two
// chambers, every measure and roll call carries an all-zero fixture uuid, links are on
// fixture.example.test, and the people and the issue are the live rows the test inserted. No real
// person, body or measure.

export type RecordsFixtureRows = {
  [F in RecordsLoadFileName]?: Array<{ part: string; row: Record<string, unknown> }>;
};
/** Live keys the test inserted; `receiptKey` is a live money receipt, for the gate that mixes money with votes. */
export type RecordsFixtureWorld = {
  personA: string;
  personB: string;
  issueId: string;
  receiptKey?: string;
};
export type RecordsFixture = {
  readonly version: string;
  readonly manifest: KindManifest;
  readonly files: ReadonlyMap<string, Uint8Array>;
};
export type RecordsFixtureOptions = {
  version?: string;
  schemaRevision?: number;
  checks?: KindManifest['checks'];
  bodies?: string[];
  /** As the records writer lays a bundle out: a body or measure part with no row in any of its files has none, and `manifest.bodies` names the bodies with files. */
  sparse?: boolean;
  createdAt?: string;
  kind?: string;
  /** With person_documents rows: the manifest's document_publishers (default: the fixture publisher on the fixture host). */
  documentPublishers?: Record<string, string[]>;
  /** With person_documents rows: the texts written beside the files and listed in document_texts (default: the fixture text). */
  documentTexts?: readonly string[];
};

/** The files a test adds: the person documents, the executive actions and their labels, a scope's committees and seats, and the position summaries. */
type OptionalFile =
  | 'position_summaries'
  | 'person_documents'
  | 'executive_actions'
  | 'executive_action_labels'
  | 'record_committees'
  | 'committee_seats';
/** Every file of revision 7 and member_attendance is present; the optional files only when a test adds them. */
type Rows = Required<Omit<RecordsFixtureRows, OptionalFile>> & Pick<RecordsFixtureRows, OptionalFile>;
type Entry = { part: string; row: Record<string, unknown> };

export const FIXTURE_RECORDS_VERSION = '20260601T110000Z-records';
export const FIXTURE_RECORDS_CREATED_AT = '2026-06-01T11:00:00.000Z';
export const FIXTURE_RECORDS_CHECKED_AT = '2026-06-01T10:00:00.000Z';
export const FIXTURE_HOUSE = 'zz-house';
export const FIXTURE_SENATE = 'zz-senate';
export const FIXTURE_MEASURE_PART = 'ZZ';
export const FIXTURE_RUBRIC_VERSION = '2026.1';
const HOST = 'fixture.example.test';
const GIT_SHA = 'e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2';
const TEXT_SHA256 = 'f'.repeat(64);
/** The base bundle's roll calls: one on each of measures 1 to 5. */
export const BASE_ROLL_CALLS = 5;
/** The base bundle's measures. */
export const BASE_MEASURES = 6;

const pad = (n: number, digits: number): string => String(n).padStart(digits, '0');

/** The key of fixture measure `n`. */
export function measureKeyOf(n: number): string {
  return openStatesMeasureKey(`ocd-bill/00000000-0000-4000-8000-${pad(n, 12)}`);
}
/** The key of fixture measure `n`'s one version. */
export function versionKeyOf(n: number): string {
  return measureVersionKey(measureKeyOf(n), `t${pad(n, 12)}`);
}
/** The key of fixture roll call `n`, on measure `n`. */
export function rollCallKeyOf(n: number): string {
  return rollCallKey({
    source: 'openstates',
    voteId: `ocd-vote/00000000-0000-4000-8000-1${pad(n, 11)}`,
  });
}
/** The family `<issue>.fixture-family-<name>`. */
export function familyOf(issueId: string, name: 'a' | 'b' | 'c' = 'a'): string {
  return familyKey(issueId, `fixture-family-${name}`);
}
/** The key of measure `n`'s label on a family (or on none). */
export function labelKeyOf(n: number, issueId: string, familyId: string | null): string {
  return measureLabelKey({ versionKey: versionKeyOf(n), issueId, familyId });
}
/** Roll call `n`'s date: a day per roll call from 2025-03-01. */
export function voteDateOf(n: number): string {
  return new Date(Date.UTC(2025, 2, n)).toISOString().slice(0, 10);
}

export function bodyRow(key: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const house = key === FIXTURE_HOUSE;
  return {
    source_key: key,
    name: house ? 'Fixture House' : 'Fixture Senate',
    tier: 'state',
    scope: 'ZZ',
    state: 'ZZ',
    office_type_ids: [house ? 'state-house' : 'state-senate'],
    jurisdiction_key: null,
    legistar_client: null,
    coverage: 'votes',
    coverage_reason: null,
    stage: house ? 'directed' : 'listed',
    audit_status: house ? 'passed' : 'none',
    audited_on: house ? '2026-05-01' : null,
    listed_on: '2026-04-01',
    directed_on: house ? '2026-05-02' : null,
    window_from: '2025-01-01',
    as_of: '2026-05-31',
    composition: house
      ? {
          since_year: 2025,
          measures_counted: 5,
          r_for_d_against: 2,
          d_for_r_against: 2,
          both_majorities: 1,
          procedural_only: 0,
          signed_on: '2026-05-01',
        }
      : null,
    asymmetry: null,
    motion_rules: house
      ? [
          {
            kind: 'passage',
            yes_relation: 'for_measure',
            counted: true,
            fast_track_statute: null,
            examples: ['On passage'],
          },
        ]
      : null,
    motion_rules_version: house ? '2026.1' : null,
    minutes_url: null,
    source_url: `https://${HOST}/bodies/${key}`,
    official_hosts: [HOST],
    sort: house ? 10 : 20,
    ...overrides,
  };
}

export function familyRow(
  issueId: string,
  name: 'a' | 'b' | 'c',
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source_key: familyOf(issueId, name),
    issue_id: issueId,
    topic_name: `Fixture topic ${name}`,
    issue_topic_name: 'Fixture issue topic',
    effect_phrase: `make fixture change ${name}`,
    reverse_phrase: `undo fixture change ${name}`,
    outcome_name: `fixture outcome ${name}`,
    exclusions: [],
    country: null,
    sort: name === 'a' ? 1 : name === 'b' ? 2 : 3,
    version: FIXTURE_RUBRIC_VERSION,
    topic_name_es: null,
    issue_topic_name_es: null,
    effect_phrase_es: null,
    reverse_phrase_es: null,
    outcome_name_es: null,
    ...overrides,
  };
}

export function measureRow(n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const key = measureKeyOf(n);
  const identifier = `HB ${String(n)}`;
  return {
    source_key: key,
    slug: measureSlug('ZZ', '2025', identifier, key),
    scope: 'ZZ',
    body_key: FIXTURE_HOUSE,
    session: '2025',
    identifier,
    measure_type: 'bill',
    title: `Fixture measure ${String(n)}`,
    source_url: `https://${HOST}/measures/${String(n)}`,
    field_meta: {},
    ...overrides,
  };
}

export function versionRow(n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    source_key: versionKeyOf(n),
    measure_key: measureKeyOf(n),
    version_code: `t${pad(n, 12)}`,
    version_date: null,
    text_basis: 'whole',
    text_sha256: TEXT_SHA256,
    text_chars: 1000,
    source_url: null,
    ...overrides,
  };
}

/** Measure `n`'s audited, clean, binding label on `familyId` with yes advancing. */
export function labelRow(
  n: number,
  issueId: string,
  familyId: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source_key: labelKeyOf(n, issueId, familyId),
    version_key: versionKeyOf(n),
    measure_key: measureKeyOf(n),
    issue_id: issueId,
    family_id: familyId,
    country: null,
    yes_means: 'advances',
    clean: 'clean',
    clean_quote: null,
    binding: true,
    quote: `Fixture label quote ${String(n)}`,
    quote_source: 'text',
    method: 'two_pass',
    status: 'audited',
    rubric_version: FIXTURE_RUBRIC_VERSION,
    model: 'fixture-model',
    audited_on: '2026-05-01',
    checked_at: FIXTURE_RECORDS_CHECKED_AT,
    ...overrides,
  };
}

export function rollCallRow(n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    source_key: rollCallKeyOf(n),
    body_key: FIXTURE_HOUSE,
    measure_key: measureKeyOf(n),
    version_key: versionKeyOf(n),
    vote_date: voteDateOf(n),
    session: '2025',
    roll_number: String(n),
    motion_text: 'On passage',
    kind: 'passage',
    yes_relation: 'for_measure',
    fast_track_statute: null,
    contest: 'contested',
    yes_count: 60,
    no_count: 40,
    present_count: null,
    not_voting_count: null,
    party_tallies: null,
    result: 'Passed',
    passed: true,
    not_counted_reason: null,
    source_url: `https://${HOST}/roll-calls/${String(n)}`,
    checked_at: FIXTURE_RECORDS_CHECKED_AT,
    ...overrides,
  };
}

export function memberVoteRow(n: number, personKey: string, option: string): Record<string, unknown> {
  const rollCall = rollCallKeyOf(n);
  return {
    source_key: memberVoteKey({ rollCallKey: rollCall, personKey }),
    roll_call_key: rollCall,
    person_key: personKey,
    option,
  };
}

/** A current, complete member of `bodyKey` who cast all five base votes. */
export function memberRow(
  bodyKey: string,
  personKey: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source_key: bodyMemberKey({ bodyKey, personKey }),
    body_key: bodyKey,
    person_key: personKey,
    office_key: null,
    first_day: '2025-01-06',
    last_day: null,
    is_current: true,
    roll_calls_in_service: BASE_ROLL_CALLS,
    roll_calls_linked: BASE_ROLL_CALLS,
    complete: true,
    votes_cast: BASE_ROLL_CALLS,
    ...overrides,
  };
}

export function quoteRow(
  personKey: string,
  issueId: string,
  quote: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source_key: personQuoteKey({ personKey, issueId, quote }),
    person_key: personKey,
    issue_id: issueId,
    roll_call_key: null,
    quote,
    source_kind: 'official_site',
    source_url: `https://${HOST}/quotes/1`,
    page_date: '2026-01-15',
    checked_at: FIXTURE_RECORDS_CHECKED_AT,
    replaced_by_key: null,
    ...overrides,
  };
}

/** The fixture input hash of a position summary: 64 hex of `n`. */
export function summaryHashOf(n: number): string {
  return createHash('sha256').update(`fixture-summary-${String(n)}`).digest('hex');
}

/**
 * A position summary of `personKey` on `issueId` (B-position_summaries): one sentence per entry
 * of `sentences`, each with its cites, tier 2 (the fixture chambers are a state legislature).
 */
export function summaryRow(
  personKey: string,
  issueId: string,
  sentences: ReadonlyArray<{ text: string; cites: readonly string[] }>,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source_key: `${personKey}|${issueId}`,
    person_key: personKey,
    issue_id: issueId,
    input_hash: summaryHashOf(1),
    tier: 2,
    model: 'fixture-model',
    prompt_version: 'fixture-summary-v1',
    generated_at: FIXTURE_RECORDS_CHECKED_AT,
    sentences: sentences.map((sentence) => ({ text: sentence.text, cites: [...sentence.cites] })),
    ...overrides,
  };
}

export const FIXTURE_DOCUMENT_PUBLISHER = 'fixture-ethics';
/** The fixture text an ethics document's quote grounds in. */
export const FIXTURE_DOCUMENT_TEXT =
  'Fixture Committee statement.\nThe committee closed its fixture review of Fixture Member One with no further action. Nothing else follows.\n';
export const FIXTURE_DOCUMENT_QUOTE =
  'The committee closed its fixture review of Fixture Member One with no further action.';

/** The SHA-256 of a document text's UTF-8 bytes. */
export function documentTextSha(text: string): string {
  return createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

/** An ethics document of the fixture publisher about `personKey`, quoting the fixture text. */
export function ethicsDocumentRow(
  personKey: string,
  id: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source_key: `doc:${FIXTURE_DOCUMENT_PUBLISHER}:${id}`,
    person_key: personKey,
    scope: 'US',
    family: 'ethics',
    kind: 'committee_statement',
    publisher: FIXTURE_DOCUMENT_PUBLISHER,
    title: 'Fixture Committee statement',
    quote: FIXTURE_DOCUMENT_QUOTE,
    report_year: null,
    filed_on: null,
    published_on: '2026-05-01',
    disposition: null,
    filing_type_code: null,
    document_url: `https://${HOST}/documents/${id}.pdf`,
    source_url: `https://${HOST}/documents/`,
    match_basis: 'title_name',
    checked_at: FIXTURE_RECORDS_CHECKED_AT,
    quote_text_sha256: documentTextSha(FIXTURE_DOCUMENT_TEXT),
    ...overrides,
  };
}

/** A financial disclosure filing of the fixture publisher by `personKey`: a link, no quote. */
export function disclosureDocumentRow(
  personKey: string,
  id: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source_key: `doc:${FIXTURE_DOCUMENT_PUBLISHER}:${id}`,
    person_key: personKey,
    scope: 'US',
    family: 'financial_disclosure',
    kind: 'annual_report',
    publisher: FIXTURE_DOCUMENT_PUBLISHER,
    title: 'Fixture annual report',
    quote: null,
    report_year: 2025,
    filed_on: '2026-05-15',
    published_on: null,
    disposition: null,
    filing_type_code: 'O',
    document_url: `https://${HOST}/filings/${id}.pdf`,
    source_url: `https://${HOST}/filings/`,
    match_basis: 'state_district_name',
    checked_at: FIXTURE_RECORDS_CHECKED_AT,
    quote_text_sha256: null,
    ...overrides,
  };
}

/** A roll-call evidence entry: counted for a yes or no, an absence otherwise. */
export function voteEvidence(
  n: number,
  label: string,
  vote: string,
  yesMeans: 'advances' | 'reverses' = 'advances',
): Record<string, unknown> {
  const counted = vote === 'yes' || vote === 'no';
  return {
    type: 'roll_call',
    key: rollCallKeyOf(n),
    label,
    vote,
    yes_means: counted ? yesMeans : null,
    counted,
  };
}

/** The roll-call facts of the rows, by key, as L-claim-rule reads them. */
function rollFacts(rows: RecordsFixtureRows): Map<string, Record<string, unknown>> {
  return new Map((rows.roll_calls ?? []).map((entry) => [String(entry.row.source_key), entry.row]));
}

/**
 * A claim whose numbers L-claim-rule computes from `evidence` and the roll calls of `rows`; a
 * measure entry takes `windowFrom` as its date. `overrides` replaces any field after.
 */
export function claimRow(
  rows: RecordsFixtureRows,
  p: {
    personKey: string;
    bodyKey: string;
    issueId: string;
    familyId: string;
    kind?: ClaimKind;
    evidence: Record<string, unknown>[];
    windowFrom?: string;
  },
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const kind = p.kind ?? 'votes';
  const rolls = rollFacts(rows);
  const votes: CountedVote[] = [];
  let notVoting = 0;
  for (const entry of p.evidence) {
    if (entry.type === 'roll_call' && entry.counted !== true) {
      notVoting += 1;
    } else if (entry.type === 'roll_call') {
      const roll = rolls.get(String(entry.key));
      votes.push({
        rollCallKey: String(entry.key),
        measureKey: String(roll?.measure_key ?? entry.key),
        date: typeof roll?.vote_date === 'string' ? roll.vote_date : (p.windowFrom ?? '2025-03-01'),
        vote: entry.vote === 'yes' ? 'yes' : 'no',
        yesMeans: entry.yes_means === 'reverses' ? 'reverses' : 'advances',
        fastTrack: roll?.kind === 'fast_track',
        bodyPassed: roll?.passed === true,
      });
    } else if (entry.type === 'measure') {
      votes.push({
        rollCallKey: '',
        measureKey: String(entry.key),
        date: p.windowFrom ?? '2025-03-01',
        vote: 'yes',
        yesMeans: entry.yes_means === 'reverses' ? 'reverses' : 'advances',
        fastTrack: false,
        bodyPassed: false,
      });
    }
  }
  const counts = countClaim(votes, kind);
  const dates = votes.map((vote) => vote.date).sort();
  const from = p.windowFrom ?? dates[0] ?? '2025-03-01';
  const to = dates.at(-1) ?? from;
  return {
    source_key: claimKey({ personKey: p.personKey, bodyKey: p.bodyKey, familyId: p.familyId, kind }),
    person_key: p.personKey,
    body_key: p.bodyKey,
    office_key: null,
    issue_id: p.issueId,
    family_id: p.familyId,
    kind,
    advances: {
      for: counts.advances.for,
      of: counts.advances.of,
      passed: kind === 'sponsorship' ? counts.advances.of : counts.bodyPassed.advances,
    },
    reverses: {
      for: counts.reverses.for,
      of: counts.reverses.of,
      passed: kind === 'sponsorship' ? counts.reverses.of : counts.bodyPassed.reverses,
    },
    k_side: counts.kSide,
    m_counted: counts.mCounted,
    not_voting: notVoting,
    fast_track: counts.fastTrack.advances + counts.fastTrack.reverses,
    category: counts.category,
    window: { from: from < to ? from : to, to: from < to ? to : from },
    rule_version: CLAIM_RULE_VERSION,
    rubric_version: FIXTURE_RUBRIC_VERSION,
    evidence: p.evidence,
    ...overrides,
  };
}

/** The base claim of a person on family a over the base roll calls, voting `vote` on each. */
function baseClaim(
  rows: RecordsFixtureRows,
  w: RecordsFixtureWorld,
  personKey: string,
  vote: 'yes' | 'no',
): Record<string, unknown> {
  const family = familyOf(w.issueId);
  const evidence: Record<string, unknown>[] = [];
  for (let n = 1; n <= BASE_ROLL_CALLS; n += 1) {
    evidence.push(voteEvidence(n, labelKeyOf(n, w.issueId, family), vote));
  }
  return claimRow(rows, {
    personKey,
    bodyKey: FIXTURE_HOUSE,
    issueId: w.issueId,
    familyId: family,
    evidence,
  });
}

// Committees and attendance --------------------------------------------------------------------

/** The scope of the fixture state's committees. */
export const FIXTURE_COMMITTEE_SCOPE = 'ZZ';

/** The key of fixture state committee `n`, an Open States organization id of the fixture form. */
export function committeeKeyOf(n: number): string {
  return committeeKey({ openstatesOrgId: `ocd-organization/00000000-0000-4000-8000-2${pad(n, 11)}` });
}

/** Fixture state committee `n` of the lower chamber; with `parentKey`, a subcommittee of it. */
export function committeeRow(
  n: number,
  parentKey: string | null = null,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source_key: committeeKeyOf(n),
    scope: FIXTURE_COMMITTEE_SCOPE,
    chamber: 'lower',
    parent_key: parentKey,
    classification: parentKey === null ? 'committee' : 'subcommittee',
    name: `Fixture Committee ${String(n)}`,
    url: `https://${HOST}/committees/${String(n)}`,
    source_url: `https://${HOST}/data/people`,
    checked_at: FIXTURE_RECORDS_CHECKED_AT,
    ...overrides,
  };
}

/** A member's seat on a committee, listed by one source. */
export function seatRow(
  committee: string,
  personKey: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source_key: committeeSeatKey(committee, personKey),
    committee_key: committee,
    person_key: personKey,
    role: 'member',
    role_as_written: null,
    side: null,
    rank: null,
    sources: ['openstates-people'],
    conflict: false,
    checked_at: FIXTURE_RECORDS_CHECKED_AT,
    ...overrides,
  };
}

/** A member's attendance in one period: five roll calls held, all recorded and present. */
export function attendanceRow(
  bodyKey: string,
  personKey: string,
  periodKey: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source_key: attendanceKey(bodyKey, personKey, periodKey),
    body_key: bodyKey,
    person_key: personKey,
    period_key: periodKey,
    period_kind: periodKey === 'term' ? 'term' : periodKey.startsWith('c') ? 'congress' : 'session',
    period_from: '2025-01-06',
    period_to: '2025-03-05',
    roll_calls_held: BASE_ROLL_CALLS,
    recorded: BASE_ROLL_CALLS,
    present: BASE_ROLL_CALLS,
    missed: 0,
    excused: 0,
    complete: true,
    source_url: `https://${HOST}/data/openstates`,
    as_of: '2025-03-05',
    ...overrides,
  };
}

const none = (row: Record<string, unknown>): Entry => ({ part: '', row });
const measurePart = (row: Record<string, unknown>): Entry => ({ part: FIXTURE_MEASURE_PART, row });
const house = (row: Record<string, unknown>): Entry => ({ part: FIXTURE_HOUSE, row });

/** A valid records bundle that passes every gate. */
export function baseRecordsRows(w: RecordsFixtureWorld): Rows {
  const family = familyOf(w.issueId);
  const rows: Rows = {
    record_bodies: [none(bodyRow(FIXTURE_HOUSE)), none(bodyRow(FIXTURE_SENATE))],
    issue_families: [none(familyRow(w.issueId, 'a')), none(familyRow(w.issueId, 'b'))],
    measures: [],
    measure_versions: [],
    measure_labels: [],
    measure_sponsors: [
      measurePart({
        source_key: measureSponsorKey({ measureKey: measureKeyOf(1), personKey: w.personA }),
        measure_key: measureKeyOf(1),
        person_key: w.personA,
        role: 'primary',
      }),
    ],
    roll_calls: [],
    member_votes: [],
    record_body_members: [
      house(memberRow(FIXTURE_HOUSE, w.personA)),
      house(memberRow(FIXTURE_HOUSE, w.personB)),
    ],
    position_claims: [],
    person_quotes: [
      none(quoteRow(w.personA, w.issueId, 'Fixture words of person A on the fixture topic.')),
    ],
    label_changes: [
      none({
        source_key: labelChangeKey({
          subjectType: 'measure_label',
          subjectKey: measureKeyOf(1),
          changedOn: '2026-05-01',
          n: 1,
        }),
        subject_type: 'measure_label',
        subject_key: measureKeyOf(1),
        measure_key: measureKeyOf(1),
        entity_key: null,
        issue_id: w.issueId,
        old_value: { issue_id: w.issueId, family, yes_means: 'advances', clean: 'clean', status: 'tagged' },
        new_value: { issue_id: w.issueId, family, yes_means: 'advances', clean: 'clean', status: 'audited' },
        reason: 'audit_correction',
        report_id: null,
        changed_on: '2026-05-01',
      }),
    ],
    override_resolutions: [],
    record_report_resolutions: [],
    member_attendance: [],
  };
  for (let n = 1; n <= BASE_MEASURES; n += 1) {
    rows.measures.push(measurePart(measureRow(n)));
    rows.measure_versions.push(measurePart(versionRow(n)));
    rows.measure_labels.push(measurePart(labelRow(n, w.issueId, family)));
  }
  for (let n = 1; n <= BASE_ROLL_CALLS; n += 1) {
    rows.roll_calls.push(house(rollCallRow(n)));
    rows.member_votes.push(house(memberVoteRow(n, w.personA, 'yes')));
    rows.member_votes.push(house(memberVoteRow(n, w.personB, 'no')));
  }
  rows.position_claims.push(house(baseClaim(rows, w, w.personA, 'yes')));
  rows.position_claims.push(house(baseClaim(rows, w, w.personB, 'no')));
  return rows;
}

function ndjsonGz(rows: readonly Record<string, unknown>[]): Uint8Array {
  return new Uint8Array(
    gzipSync(Buffer.from(rows.map((row) => `${JSON.stringify(row)}\n`).join(''), 'utf8')),
  );
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** The path of a file part: `<name>.ndjson.gz`, or `<name>/<part>.ndjson.gz` with `:` as `_`. */
export function recordsFilePath(name: string, part: string): string {
  return part === '' ? `${name}.ndjson.gz` : `${name}/${part.replaceAll(':', '_')}.ndjson.gz`;
}

/** The checks a pipeline run records: the motion rules and recall of each body, the rubric phrases and personal data. */
export function fixtureChecks(bodies: readonly string[]): KindManifest['checks'] {
  return [
    ...bodies.flatMap((body) => [
      { name: `motion_rules:${body}`, passed: true, detail: 'fixture' },
      { name: `recall:${body}`, passed: true, detail: 'fixture' },
    ]),
    { name: 'rubric_phrases', passed: true, detail: 'fixture' },
    { name: 'personal_data', passed: true, detail: 'fixture' },
  ];
}

/**
 * The bundle of `rows`: every unparted file given, each measure file for every measure part its
 * rows name, each scope file for every scope its rows name, and each body file for every body
 * (the record_bodies rows' keys, or `bodies`), an empty file where a part has no row; and its
 * manifest. A revision below RECORDS_SERVICE_REVISION or EXECUTIVE_LABELS_REVISION carries none of
 * the files it added.
 */
export function buildRecordsFixture(
  rows: RecordsFixtureRows,
  opts: RecordsFixtureOptions = {},
): RecordsFixture {
  const version = opts.version ?? FIXTURE_RECORDS_VERSION;
  const everyBody =
    opts.bodies ?? (rows.record_bodies ?? []).map((entry) => String(entry.row.source_key));
  const withRows = new Set(
    RECORDS_FILES_R25.filter((file) => RECORDS_FILE_PART[file] === 'body').flatMap((file) =>
      (rows[file] ?? []).map((entry) => entry.part),
    ),
  );
  const bodies =
    opts.sparse === true ? everyBody.filter((body) => withRows.has(body)) : everyBody;
  const measureParts = [
    ...new Set(
      RECORDS_FILES_R25.filter((file) => RECORDS_FILE_PART[file] === 'measure').flatMap((file) =>
        (rows[file] ?? []).map((entry) => entry.part),
      ),
    ),
  ].sort();
  const scopeParts = [
    ...new Set(
      RECORDS_FILES_R25.filter((file) => RECORDS_FILE_PART[file] === 'scope').flatMap((file) =>
        (rows[file] ?? []).map((entry) => entry.part),
      ),
    ),
  ].sort();
  const revision = opts.schemaRevision ?? BUNDLE_SCHEMA_REVISION;
  const files = new Map<string, Uint8Array>();
  const entries: KindManifest['files'] = [];
  const revisionFiles =
    revision >= POSITION_SUMMARIES_REVISION
      ? RECORDS_FILES_R29
      : revision >= EXECUTIVE_LABELS_REVISION
        ? RECORDS_FILES_R25
        : revision >= RECORDS_SERVICE_REVISION
          ? RECORDS_FILES_R19
          : RECORDS_FILES_R18;
  for (const name of revisionFiles) {
    const fileRows = rows[name];
    if (fileRows === undefined) {
      continue;
    }
    const kind = RECORDS_FILE_PART[name];
    const parts =
      kind === 'none'
        ? ['']
        : kind === 'measure'
          ? measureParts
          : kind === 'scope'
            ? scopeParts
            : bodies;
    for (const part of parts) {
      const partRows = fileRows.filter((entry) => entry.part === part).map((entry) => entry.row);
      const path = recordsFilePath(name, part);
      const bytes = ndjsonGz(partRows);
      files.set(path, bytes);
      entries.push({
        name,
        part,
        path,
        sha256: sha256(bytes),
        bytes: bytes.length,
        rows: partRows.length,
      });
    }
  }
  const documents =
    rows.person_documents === undefined
      ? {}
      : {
          document_publishers: opts.documentPublishers ?? { [FIXTURE_DOCUMENT_PUBLISHER]: [HOST] },
          document_texts: (opts.documentTexts ?? [FIXTURE_DOCUMENT_TEXT]).map((text) => {
            const bytes = new Uint8Array(Buffer.from(text, 'utf8'));
            const sha = sha256(bytes);
            const path = `document-texts/${sha}.txt`;
            files.set(path, bytes);
            return { sha256: sha, path, bytes: bytes.length };
          }),
        };
  const manifest = {
    format: 'citizenrun-bundle',
    kind: opts.kind ?? 'records',
    version,
    schema_version: BUNDLE_SCHEMA_VERSION,
    schema_revision: revision,
    created_at: opts.createdAt ?? FIXTURE_RECORDS_CREATED_AT,
    git_sha: GIT_SHA,
    scopes: [...new Set(['ZZ', ...scopeParts])].sort(),
    bodies,
    rule_version: CLAIM_RULE_VERSION,
    rubric_version: FIXTURE_RUBRIC_VERSION,
    files: entries,
    datasets: {
      'openstates-zz': {
        edition: '2026-05-31',
        downloaded_on: '2026-06-01',
        source_url: `https://${HOST}/data/openstates`,
      },
    },
    checks: opts.checks ?? fixtureChecks(bodies),
    reports_path: null,
    attribution_path: null,
    ...documents,
  } as KindManifest;
  return { version, manifest, files };
}

/** The bundle with one byte of a file part flipped; the manifest keeps the old SHA-256. */
export function corruptFile(fx: RecordsFixture, file: RecordsLoadFileName, part: string): RecordsFixture {
  const path = recordsFilePath(file, part);
  const bytes = fx.files.get(path);
  if (bytes === undefined) {
    throw new Error(`The fixture has no ${file} file for that part.`);
  }
  const copy = new Uint8Array(bytes);
  const at = copy.length - 1;
  copy[at] = (copy[at] ?? 0) ^ 0xff;
  const files = new Map(fx.files);
  files.set(path, copy);
  return { ...fx, files };
}

/** The bundle with one file part left out of its manifest. */
export function dropFile(fx: RecordsFixture, file: RecordsLoadFileName, part: string): RecordsFixture {
  return {
    ...fx,
    manifest: {
      ...fx.manifest,
      files: fx.manifest.files.filter((entry) => !(entry.name === file && entry.part === part)),
    },
  };
}

/** Writes the bundle under `<dir>/<version>/` and returns the manifest path. */
export async function writeRecordsFixture(fx: RecordsFixture, dir: string): Promise<string> {
  const folder = join(dir, fx.version);
  for (const [path, bytes] of fx.files) {
    const target = join(folder, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }
  await mkdir(folder, { recursive: true });
  const manifestPath = join(folder, 'manifest.json');
  await writeFile(manifestPath, JSON.stringify(fx.manifest));
  return manifestPath;
}

/** Writes manifest.json and every file to `bundles/<version>/` of the test `data` bucket and returns the manifest key. */
export async function putRecordsFixture(fx: RecordsFixture): Promise<string> {
  for (const [path, bytes] of fx.files) {
    await putTestObject('data', `bundles/${fx.version}/${path}`, bytes, 'application/gzip');
  }
  const key = `bundles/${fx.version}/manifest.json`;
  await putTestObject(
    'data',
    key,
    new Uint8Array(Buffer.from(JSON.stringify(fx.manifest), 'utf8')),
    'application/json',
  );
  return key;
}

// Changing rows -------------------------------------------------------------------------------

/** The base rows with `change` applied to a deep copy. */
export function withRecordsChange(w: RecordsFixtureWorld, change: (rows: Rows) => void): Rows {
  const rows = structuredClone(baseRecordsRows(w));
  change(rows);
  return rows;
}

/** Replaces the row of `file` whose source_key is `key` with `next(row)`, keeping its part. */
export function replaceRecordsRow(
  rows: RecordsFixtureRows,
  file: RecordsLoadFileName,
  key: string,
  next: (row: Record<string, unknown>) => Record<string, unknown>,
): void {
  const list = rows[file] ?? [];
  const index = list.findIndex((entry) => entry.row.source_key === key);
  const entry = list[index];
  if (entry === undefined) {
    throw new Error(`The fixture has no ${file} row of that key.`);
  }
  list[index] = { part: entry.part, row: next(entry.row) };
}

/** Removes the rows of `file` whose source_key `drop` accepts. */
export function removeRecordsRows(
  rows: RecordsFixtureRows,
  file: RecordsLoadFileName,
  drop: (key: string, row: Record<string, unknown>) => boolean,
): void {
  rows[file] = (rows[file] ?? []).filter((entry) => !drop(String(entry.row.source_key), entry.row));
}

/** The claim of `personKey` on family a in zz-house. */
export function baseClaimKey(w: RecordsFixtureWorld, personKey: string): string {
  return claimKey({
    personKey,
    bodyKey: FIXTURE_HOUSE,
    familyId: familyOf(w.issueId),
    kind: 'votes',
  });
}

/** Recomputes a claim's numbers from its evidence as it now stands. */
export function rebuildClaim(rows: RecordsFixtureRows, key: string): void {
  replaceRecordsRow(rows, 'position_claims', key, (row) =>
    claimRow(rows, {
      personKey: String(row.person_key),
      bodyKey: String(row.body_key),
      issueId: String(row.issue_id),
      familyId: String(row.family_id),
      kind: row.kind as ClaimKind,
      evidence: row.evidence as Record<string, unknown>[],
    }),
  );
}

/** Removes roll call `n` with its member votes and evidence, and rebuilds the two base claims. */
export function withoutRollCall(w: RecordsFixtureWorld, rows: Rows, n: number): void {
  const key = rollCallKeyOf(n);
  removeRecordsRows(rows, 'roll_calls', (k) => k === key);
  removeRecordsRows(rows, 'member_votes', (_k, row) => row.roll_call_key === key);
  for (const person of [w.personA, w.personB]) {
    replaceRecordsRow(rows, 'position_claims', baseClaimKey(w, person), (row) => ({
      ...row,
      evidence: (row.evidence as Record<string, unknown>[]).filter((entry) => entry.key !== key),
    }));
    rebuildClaim(rows, baseClaimKey(w, person));
  }
}

/**
 * The base with measures 7 to 101 added, each with its version and label, and a roll call on the
 * first `extra` of them in zz-house: 5 + `extra` roll calls in all.
 */
export function rollCallVolumeRows(w: RecordsFixtureWorld, extra: number): Rows {
  return withRecordsChange(w, (rows) => {
    const family = familyOf(w.issueId);
    for (let n = BASE_MEASURES + 1; n <= BASE_MEASURES + 95; n += 1) {
      rows.measures.push(measurePart(measureRow(n)));
      rows.measure_versions.push(measurePart(versionRow(n)));
      rows.measure_labels.push(measurePart(labelRow(n, w.issueId, family)));
      if (n - BASE_MEASURES <= extra) {
        rows.roll_calls.push(house(rollCallRow(n)));
      }
    }
  });
}

/** Adds roll call 6 on measure 6 in zz-house, with person A's and B's options. */
export function addRollCallSix(w: RecordsFixtureWorld, rows: Rows, a: string | null, b: string | null): void {
  rows.roll_calls.push(house(rollCallRow(6)));
  if (a !== null) {
    rows.member_votes.push(house(memberVoteRow(6, w.personA, a)));
  }
  if (b !== null) {
    rows.member_votes.push(house(memberVoteRow(6, w.personB, b)));
  }
}

// A local body ---------------------------------------------------------------------------------

/** The fixture city's client slug, and its council's body key (12a section 1.3: `legistar:<client>`). */
export const FIXTURE_LOCAL_CLIENT = 'fixture-city';
export const FIXTURE_LOCAL_BODY = `legistar:${FIXTURE_LOCAL_CLIENT}`;
/** The local body's matters and votes. */
export const LOCAL_MEASURES = 2;

/** The key of the fixture city's matter `n`: `legistar:<client>:<matter id>`. */
export function localMeasureKeyOf(n: number): string {
  return `${FIXTURE_LOCAL_BODY}:${String(81000 + n)}`;
}
/** The key of matter `n`'s one version: no source version code, so `t` and 12 hex. */
export function localVersionKeyOf(n: number): string {
  return `${localMeasureKeyOf(n)}@t${pad(n, 12)}`;
}
/** The key of the fixture city's event item `n`, the council's vote on matter `n`. */
export function localRollCallKeyOf(n: number): string {
  return `${FIXTURE_LOCAL_BODY}:${String(91000 + n)}`;
}

/** The fixture city's council: a listed local body of the fixture state in `jurisdictionKey`. */
export function localBodyRow(
  jurisdictionKey: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return bodyRow(FIXTURE_LOCAL_BODY, {
    name: 'Fixture City Council',
    tier: 'local',
    office_type_ids: ['city-council'],
    jurisdiction_key: jurisdictionKey,
    legistar_client: FIXTURE_LOCAL_CLIENT,
    sort: 30,
    ...overrides,
  });
}

export function localMeasureRow(n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const key = localMeasureKeyOf(n);
  const identifier = `Ord ${String(n)}`;
  return measureRow(n, {
    source_key: key,
    slug: measureSlug('ZZ', '2025', identifier, key),
    body_key: FIXTURE_LOCAL_BODY,
    identifier,
    measure_type: 'local_matter',
    title: `Fixture ordinance ${String(n)}`,
    source_url: `https://${HOST}/matters/${String(n)}`,
    ...overrides,
  });
}

export function localVersionRow(n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return versionRow(n, {
    source_key: localVersionKeyOf(n),
    measure_key: localMeasureKeyOf(n),
    ...overrides,
  });
}

/** Matter `n`'s tag-only label on `issueId`, the label a local body's matters take. */
export function localLabelRow(
  n: number,
  issueId: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source_key: `${localVersionKeyOf(n)}|${issueId}|`,
    version_key: localVersionKeyOf(n),
    measure_key: localMeasureKeyOf(n),
    issue_id: issueId,
    family_id: null,
    country: null,
    yes_means: null,
    clean: null,
    clean_quote: null,
    binding: null,
    quote: `Fixture ordinance text ${String(n)}`,
    quote_source: 'text',
    method: 'tag_only',
    status: 'tagged',
    rubric_version: null,
    model: 'fixture-model',
    audited_on: null,
    checked_at: FIXTURE_RECORDS_CHECKED_AT,
    ...overrides,
  };
}

/** The council's contested vote to adopt matter `n`, tied to its one version. */
export function localRollCallRow(n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return rollCallRow(n, {
    source_key: localRollCallKeyOf(n),
    body_key: FIXTURE_LOCAL_BODY,
    measure_key: localMeasureKeyOf(n),
    version_key: localVersionKeyOf(n),
    motion_text: 'Adopt the fixture ordinance',
    yes_count: 5,
    no_count: 2,
    result: 'Adopted',
    source_url: `https://${HOST}/event-items/${String(n)}`,
    ...overrides,
  });
}

export function localMemberVoteRow(n: number, personKey: string, option: string): Record<string, unknown> {
  const rollCall = localRollCallKeyOf(n);
  return {
    source_key: `${rollCall}|${personKey}`,
    roll_call_key: rollCall,
    person_key: personKey,
    option,
  };
}

/** A current, complete council member who cast both votes. */
export function localMemberRow(personKey: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...memberRow(FIXTURE_HOUSE, personKey),
    source_key: `${FIXTURE_LOCAL_BODY}|${personKey}`,
    body_key: FIXTURE_LOCAL_BODY,
    roll_calls_in_service: LOCAL_MEASURES,
    roll_calls_linked: LOCAL_MEASURES,
    votes_cast: LOCAL_MEASURES,
    ...overrides,
  };
}

/**
 * The fixture city's council added to `rows` as the pipeline writes a local body: the body row,
 * its matters with their versions and tag-only labels in the measure part `legistar:<client>`,
 * and its votes, its members' votes and its members in its body part. No sponsor, claim or
 * attendance row: a local body has none.
 */
export function addLocalBody(
  rows: Rows,
  p: { issueId: string; jurisdictionKey: string; members: readonly [string, string] },
): void {
  const local = (row: Record<string, unknown>): Entry => ({ part: FIXTURE_LOCAL_BODY, row });
  const [yes, no] = p.members;
  rows.record_bodies.push(none(localBodyRow(p.jurisdictionKey)));
  for (let n = 1; n <= LOCAL_MEASURES; n += 1) {
    rows.measures.push(local(localMeasureRow(n)));
    rows.measure_versions.push(local(localVersionRow(n)));
    rows.measure_labels.push(local(localLabelRow(n, p.issueId)));
    rows.roll_calls.push(local(localRollCallRow(n)));
    rows.member_votes.push(local(localMemberVoteRow(n, yes, 'yes')));
    rows.member_votes.push(local(localMemberVoteRow(n, no, 'no')));
  }
  rows.record_body_members.push(local(localMemberRow(yes)), local(localMemberRow(no)));
}

// The gate cases -------------------------------------------------------------------------------

export type RecordsGateCase = {
  readonly gate: string;
  readonly outcome: 'rejected' | 'held';
  /** The bundle loaded first. */
  readonly preload?: (w: RecordsFixtureWorld) => RecordsFixtureRows;
  readonly build: (w: RecordsFixtureWorld) => {
    rows: RecordsFixtureRows;
    options?: RecordsFixtureOptions;
    corrupt?: [RecordsLoadFileName, string];
  };
};

/** One case per gate a records bundle can fail (TEST-records-bundle-gates). records_gate_03 has none: the row schema refuses every bundle that would. */
export const RECORDS_GATE_CASES: readonly RecordsGateCase[] = [
  {
    gate: 'schema_compatible',
    outcome: 'rejected',
    build: (w) => ({
      rows: baseRecordsRows(w),
      options: { schemaRevision: LOADER_SCHEMA_REVISION + 1 },
    }),
  },
  {
    gate: 'pipeline_checks',
    outcome: 'rejected',
    build: (w) => ({
      rows: baseRecordsRows(w),
      options: {
        checks: fixtureChecks([FIXTURE_HOUSE, FIXTURE_SENATE]).map((check) =>
          check.name === `recall:${FIXTURE_HOUSE}` ? { ...check, passed: false } : check,
        ),
      },
    }),
  },
  {
    gate: 'checksums',
    outcome: 'rejected',
    build: (w) => ({ rows: baseRecordsRows(w), corrupt: ['roll_calls', FIXTURE_HOUSE] }),
  },
  {
    gate: 'schema_valid',
    outcome: 'rejected',
    build: (w) => ({
      rows: withRecordsChange(w, (rows) => {
        replaceRecordsRow(rows, 'position_claims', baseClaimKey(w, w.personA), (row) => ({
          ...row,
          summary: 'Fixture prose',
        }));
      }),
    }),
  },
  {
    gate: 'references',
    outcome: 'rejected',
    build: (w) => ({
      rows: withRecordsChange(w, (rows) => {
        rows.record_body_members.push(house(memberRow(FIXTURE_HOUSE, 'fixture:unknown-person')));
      }),
    }),
  },
  {
    gate: 'records_gate_01',
    outcome: 'rejected',
    build: (w) => ({
      rows: withRecordsChange(w, (rows) => {
        replaceRecordsRow(rows, 'position_claims', baseClaimKey(w, w.personA), (row) => {
          const evidence = structuredClone(row.evidence as Record<string, unknown>[]);
          const first = evidence[0];
          if (first !== undefined) {
            first.key = rollCallKeyOf(99);
          }
          return { ...row, evidence };
        });
      }),
    }),
  },
  {
    gate: 'records_gate_02',
    outcome: 'rejected',
    build: (w) => ({
      rows: withRecordsChange(w, (rows) => {
        replaceRecordsRow(rows, 'position_claims', baseClaimKey(w, w.personA), (row) => ({
          ...row,
          advances: { for: 4, of: 5, passed: 5 },
          k_side: 4,
        }));
      }),
    }),
  },
  {
    gate: 'records_gate_04',
    outcome: 'rejected',
    build: (w) => ({
      rows: withRecordsChange(w, (rows) => {
        replaceRecordsRow(rows, 'measure_labels', labelKeyOf(1, w.issueId, familyOf(w.issueId)), (row) => ({
          ...row,
          status: 'tagged',
          audited_on: null,
        }));
      }),
    }),
  },
  {
    gate: 'records_gate_05',
    outcome: 'rejected',
    build: (w) => ({
      rows: withRecordsChange(w, (rows) => {
        replaceRecordsRow(rows, 'record_body_members', bodyMemberKey({ bodyKey: FIXTURE_HOUSE, personKey: w.personA }), (row) => ({
          ...row,
          roll_calls_in_service: 100,
          roll_calls_linked: 94,
          complete: false,
          votes_cast: 90,
        }));
      }),
    }),
  },
  {
    gate: 'records_gate_06',
    outcome: 'rejected',
    build: (w) => ({
      rows: withRecordsChange(w, (rows) => {
        if (w.receiptKey === undefined) {
          throw new Error('The records_gate_06 case needs a live money receipt.');
        }
        const receipt = w.receiptKey;
        replaceRecordsRow(rows, 'position_claims', baseClaimKey(w, w.personA), (row) => ({
          ...row,
          evidence: [
            ...(row.evidence as Record<string, unknown>[]),
            { type: 'money', key: receipt, counted: false },
          ],
        }));
      }),
    }),
  },
  {
    gate: 'records_gate_07',
    outcome: 'rejected',
    build: (w) => ({
      rows: withRecordsChange(w, (rows) => {
        const family = familyOf(w.issueId);
        const evidence: Record<string, unknown>[] = [];
        for (let n = 1; n <= BASE_ROLL_CALLS; n += 1) {
          evidence.push(voteEvidence(n, labelKeyOf(n, w.issueId, family), 'yes'));
        }
        rows.record_body_members.push({
          part: FIXTURE_SENATE,
          row: memberRow(FIXTURE_SENATE, w.personA),
        });
        rows.position_claims.push({
          part: FIXTURE_SENATE,
          row: claimRow(rows, {
            personKey: w.personA,
            bodyKey: FIXTURE_SENATE,
            issueId: w.issueId,
            familyId: family,
            evidence,
          }),
        });
      }),
    }),
  },
  {
    gate: 'records_gate_08',
    outcome: 'rejected',
    build: (w) => ({
      rows: withRecordsChange(w, (rows) => {
        const titleLabel = labelKeyOf(6, w.issueId, null);
        rows.measure_labels.push(
          measurePart(
            labelRow(6, w.issueId, familyOf(w.issueId), {
              source_key: titleLabel,
              family_id: null,
              yes_means: null,
              clean: null,
              binding: null,
              quote: 'Fixture title 6',
              quote_source: 'title',
              method: 'title_only',
              status: 'tagged',
              rubric_version: null,
              model: null,
              audited_on: null,
            }),
          ),
        );
        addRollCallSix(w, rows, 'not_voting', 'no');
        const key = baseClaimKey(w, w.personA);
        replaceRecordsRow(rows, 'position_claims', key, (row) => ({
          ...row,
          evidence: [...(row.evidence as Record<string, unknown>[]), voteEvidence(6, titleLabel, 'not_voting')],
        }));
        rebuildClaim(rows, key);
      }),
    }),
  },
  {
    gate: 'records_gate_09',
    outcome: 'rejected',
    build: (w) => ({
      rows: withRecordsChange(w, (rows) => {
        replaceRecordsRow(rows, 'issue_families', familyOf(w.issueId, 'b'), (row) => ({
          ...row,
          issue_topic_name: 'Another fixture issue topic',
        }));
      }),
    }),
  },
  {
    gate: 'records_gate_13',
    outcome: 'rejected',
    build: (w) => ({
      rows: withRecordsChange(w, (rows) => {
        rows.member_attendance.push({
          part: FIXTURE_SENATE,
          row: attendanceRow(FIXTURE_SENATE, w.personA, 'term'),
        });
      }),
    }),
  },
  {
    gate: 'records_gate_10',
    outcome: 'held',
    preload: (w) => rollCallVolumeRows(w, 95),
    build: (w) => ({ rows: rollCallVolumeRows(w, 89) }),
  },
  {
    gate: 'records_gate_12',
    outcome: 'rejected',
    build: (w) => ({
      rows: withRecordsChange(w, (rows) => {
        rows.executive_actions = [
          {
            part: FIXTURE_MEASURE_PART,
            row: executiveOrderRow({ officeKey: 'fixture-office-with-no-row' }),
          },
        ];
      }),
    }),
  },
  {
    gate: 'records_gate_14',
    outcome: 'rejected',
    build: (w) => ({
      rows: withRecordsChange(w, (rows) => {
        // A label of an order that is not in the bundle's actions, nor live.
        rows.executive_actions = [];
        rows.executive_action_labels = [
          {
            part: FIXTURE_MEASURE_PART,
            row: executiveLabelRow({
              actionKey: executiveActionKey({
                scope: FIXTURE_MEASURE_PART,
                kind: 'executive_order',
                ref: '9001',
              }),
              issueId: w.issueId,
              familyId: familyOf(w.issueId),
            }),
          },
        ];
      }),
    }),
  },
  {
    gate: 'personal_data',
    outcome: 'rejected',
    build: (w) => ({
      rows: withRecordsChange(w, (rows) => {
        rows.person_quotes = [
          none(quoteRow(w.personA, w.issueId, 'Call the fixture office at 919-555-0100 about this.')),
        ];
      }),
    }),
  },
];

// Executive actions -----------------------------------------------------------------------------

/** The fields every fixture executive action may set; the rest are fixed. */
export type ExecutiveRowInput = {
  officeKey: string;
  scope?: string;
  personKey?: string | null;
  date?: string;
  holderConflict?: boolean;
};

function executiveBase(p: ExecutiveRowInput): Record<string, unknown> {
  const personKey = p.personKey ?? null;
  return {
    scope: p.scope ?? FIXTURE_MEASURE_PART,
    office_key: p.officeKey,
    person_key: personKey,
    holder_basis: personKey === null ? null : 'term_dates',
    holder_conflict: p.holderConflict ?? false,
    action_date: p.date ?? '2025-03-14',
    agreement_model: null,
    source_url: `https://${HOST}/executive/source`,
    document_url: null,
    checked_at: FIXTURE_RECORDS_CHECKED_AT,
  };
}

/** A fixture executive order numbered `number` (default 1), in the order of B-executive_actions' fields. */
export function executiveOrderRow(p: ExecutiveRowInput & { number?: string }): Record<string, unknown> {
  const base = executiveBase(p);
  const number = p.number ?? '1';
  return {
    key: executiveActionKey({ scope: String(base.scope), kind: 'executive_order', ref: number }),
    kind: 'executive_order',
    ...base,
    measure_key: null,
    identifier: `E.O. ${number}`,
    title: `Fixture order ${number}`,
    action_text: `Executive Order ${number}`,
    number,
    document_url: `https://${HOST}/executive/order-${number}.txt`,
  };
}

/** A fixture bill signature (or another bill kind) on `measureKey`. */
export function executiveBillRow(
  p: ExecutiveRowInput & {
    measureKey: string;
    kind?: 'bill_signed' | 'bill_vetoed' | 'bill_line_item_veto' | 'bill_pocket_veto';
  },
): Record<string, unknown> {
  const base = executiveBase(p);
  const kind = p.kind ?? 'bill_signed';
  return {
    key: executiveActionKey({ scope: String(base.scope), kind, ref: p.measureKey }),
    kind,
    ...base,
    measure_key: p.measureKey,
    identifier: 'FIXTURE 1',
    title: 'Fixture bill',
    action_text: kind === 'bill_signed' ? 'Signed by the fixture executive.' : 'Vetoed by the fixture executive.',
    number: null,
  };
}

/** A fixture 287(g) agreement of `officeKey`, signed on `date` (default 2025-02-20). */
export function executiveAgreementRow(p: ExecutiveRowInput): Record<string, unknown> {
  const base = executiveBase({ date: '2025-02-20', ...p });
  return {
    key: executiveActionKey({
      scope: String(base.scope),
      kind: 'agreement_287g',
      ref: `${p.officeKey}@${String(base.action_date)}`,
    }),
    kind: 'agreement_287g',
    ...base,
    measure_key: null,
    identifier: null,
    title: 'Fixture agreement',
    action_text: 'Task Force Model',
    number: null,
    agreement_model: 'task_force',
    document_url: `https://${HOST}/executive/agreement.pdf`,
  };
}

// Executive action labels ------------------------------------------------------------------------

/** The fixture rule entry id a rule label names. */
export const FIXTURE_EXECUTIVE_RULE = 'fixture-287g-rule';

/**
 * A fixture label of `actionKey` on `issueId`: `two_pass` with `familyId`, `tag_only` with no
 * family, or `rule` (no quote, no model), in the order of B-executive_action_labels' fields.
 */
export function executiveLabelRow(
  p: {
    actionKey: string;
    issueId: string;
    familyId?: string | null;
    method?: 'two_pass' | 'tag_only' | 'rule';
  },
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const method = p.method ?? (p.familyId === undefined || p.familyId === null ? 'tag_only' : 'two_pass');
  const familyId = method === 'two_pass' ? (p.familyId ?? null) : null;
  const rule = method === 'rule';
  return {
    source_key: executiveActionLabelKey(p.actionKey, p.issueId, familyId),
    action_key: p.actionKey,
    issue_id: p.issueId,
    family_id: familyId,
    quote: rule ? null : 'Fixture order text quoted as the label.',
    quote_source: rule ? null : 'text',
    method,
    rule_basis: rule ? FIXTURE_EXECUTIVE_RULE : null,
    rubric_version: method === 'two_pass' ? FIXTURE_RUBRIC_VERSION : null,
    model: rule ? null : 'fixture-model',
    checked_at: FIXTURE_RECORDS_CHECKED_AT,
    ...overrides,
  };
}
