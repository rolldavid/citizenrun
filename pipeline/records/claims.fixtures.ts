// Fixture rows for the claim tests: the six members of the worked appendix (read from
// __fixtures__/claims/six-members) and a small one-body world made from per-measure specs. Every
// person is a fixture (`Fixture Member <n>`, bioguide:Z9000<nn>); the measure keys are real forms.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BIssueFamilySchema,
  BMeasureLabelSchema,
  BMeasureSchema,
  BMeasureSponsorSchema,
  BMeasureVersionSchema,
  BMemberVoteSchema,
  BRecordBodyMemberSchema,
  BRecordBodySchema,
  BRollCallSchema,
  type BIssueFamily,
  type BMeasure,
  type BMeasureLabel,
  type BMeasureSponsor,
  type BMeasureVersion,
  type BMemberVote,
  type BRecordBody,
  type BRecordBodyMember,
  type BRollCall,
} from '@citizenrun/shared/kinds';
import type {
  LabelStatus,
  MemberVoteOption,
  RollCallNotCountedReason,
  TextBasis,
  YesMeans,
} from '@citizenrun/shared/record';
import { parse } from 'yaml';
import { z } from 'zod';
import type { ClaimRows } from './claims.ts';

const SIX = join(import.meta.dirname, '__fixtures__', 'claims', 'six-members');

function ndjson<T>(name: string, schema: z.ZodType<T>): T[] {
  const text = readFileSync(join(SIX, `zz-${name}.ndjson`), 'utf8');
  return text
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => schema.parse(JSON.parse(line)));
}

export type SixMembers = { bodies: BRecordBody[]; rows: ClaimRows };

/** The six-members fixture, every row parsed with its bundle schema. */
export function loadSixMembers(): SixMembers {
  return {
    bodies: ndjson('record_bodies', BRecordBodySchema),
    rows: {
      families: ndjson('issue_families', BIssueFamilySchema),
      versions: ndjson('measure_versions', BMeasureVersionSchema),
      labels: ndjson('measure_labels', BMeasureLabelSchema),
      rollCalls: ndjson('roll_calls', BRollCallSchema),
      memberVotes: ndjson('member_votes', BMemberVoteSchema),
      members: ndjson('record_body_members', BRecordBodyMemberSchema),
      measures: ndjson('measures', BMeasureSchema),
      sponsors: ndjson('measure_sponsors', BMeasureSponsorSchema),
    },
  };
}

const DirectionSchema = z.strictObject({
  for: z.int().min(0),
  of: z.int().min(0),
  passed: z.int().min(0),
});
const ExpectedSchema = z.array(
  z.strictObject({
    member: z.string().startsWith('Fixture Member '),
    person_key: z.string(),
    body_key: z.string(),
    family_id: z.string(),
    advances: DirectionSchema,
    reverses: DirectionSchema,
    k_side: z.int().min(0),
    m_counted: z.int().min(0),
    fast_track: z.int().min(0),
    not_voting: z.int().min(0),
    category: z.enum(['mostly_for', 'mostly_against']).nullable(),
  }),
);
export type SixExpected = z.infer<typeof ExpectedSchema>;

export function loadSixExpected(): SixExpected {
  return ExpectedSchema.parse(parse(readFileSync(join(SIX, 'zz-expected.yaml'), 'utf8')));
}

/** A body the claim tests change one field of. */
export function withBody(body: BRecordBody, change: Partial<BRecordBody>): BRecordBody {
  return BRecordBodySchema.parse({ ...body, ...change });
}

/** A body moved to `listed` with no audit, as the schema allows it. */
export function listed(body: BRecordBody): BRecordBody {
  return withBody(body, {
    stage: 'listed',
    audit_status: 'none',
    audited_on: null,
    directed_on: null,
  });
}

/** Every label of the rows moved back to `tagged`. */
export function tagged(rows: ClaimRows): ClaimRows {
  return {
    ...rows,
    labels: rows.labels.map((label) =>
      BMeasureLabelSchema.parse({ ...label, status: 'tagged', audited_on: null }),
    ),
  };
}

// The one-body world ---------------------------------------------------------------------------

export const PERSON = 'bioguide:Z900011';
export const FAMILY = 'foreign-wars.remove-forces-iran';
const CHECKED = '2026-12-01T00:00:00.000Z';
const HEX = 'c'.repeat(64);

/** One measure, its version, label and roll call, and the member's vote on it. */
export type Spec = {
  yesMeans?: YesMeans | null;
  /** The member's option; null for no row. */
  vote?: MemberVoteOption | null;
  kind?: 'passage' | 'fast_track';
  passed?: boolean | null;
  clean?: 'clean' | 'mixed';
  binding?: boolean;
  textBasis?: TextBasis;
  status?: LabelStatus;
  storedReason?: RollCallNotCountedReason | null;
  /** The label sits on another version of the measure than the one voted on. */
  labelOnOtherVersion?: boolean;
  /** Share a measure number with another spec. */
  measure?: number;
  date?: string;
};

export type World = { body: BRecordBody; rows: ClaimRows };

export const HOUSE: BRecordBody = BRecordBodySchema.parse({
  source_key: 'us-house',
  name: 'House',
  tier: 'congress',
  scope: 'US',
  state: null,
  office_type_ids: ['us-representative'],
  jurisdiction_key: null,
  legistar_client: null,
  coverage: 'votes',
  coverage_reason: null,
  stage: 'directed',
  audit_status: 'passed',
  audited_on: '2026-11-20',
  listed_on: '2026-11-01',
  directed_on: '2026-11-20',
  window_from: '2023-01-03',
  as_of: '2026-11-30',
  composition: null,
  asymmetry: null,
  motion_rules: null,
  motion_rules_version: null,
  minutes_url: null,
  source_url: null,
  official_hosts: ['clerk.house.gov'],
  sort: 1,
});

export const IRAN: BIssueFamily = BIssueFamilySchema.parse({
  source_key: FAMILY,
  issue_id: 'foreign-wars',
  topic_name: 'Forces abroad: Iran',
  issue_topic_name: 'Forces abroad',
  effect_phrase: 'direct the President to remove US forces from hostilities with Iran',
  reverse_phrase: 'fixture reverse phrase',
  outcome_name: 'fixture outcome',
  exclusions: [],
  country: 'IR',
  sort: 1,
  version: '2026.1',
  topic_name_es: null,
  issue_topic_name_es: null,
  effect_phrase_es: null,
  reverse_phrase_es: null,
  outcome_name_es: null,
});

/** A complete current member row of the House for `person`. */
export function memberRow(
  person: string = PERSON,
  counts: { inService: number; linked: number } = { inService: 100, linked: 100 },
): BRecordBodyMember {
  return BRecordBodyMemberSchema.parse({
    source_key: `us-house|${person}`,
    body_key: 'us-house',
    person_key: person,
    office_key: 'us-house-zz-01',
    first_day: '2025-01-03',
    last_day: null,
    is_current: true,
    roll_calls_in_service: counts.inService,
    roll_calls_linked: counts.linked,
    complete: counts.linked * 20 >= counts.inService * 19,
    votes_cast: counts.linked,
  });
}

/** A one-body world: each spec is one House roll call in 2025 on its own measure (or a shared one). */
export function world(specs: readonly Spec[], member: BRecordBodyMember = memberRow()): World {
  const measures = new Map<string, BMeasure>();
  const versions = new Map<string, BMeasureVersion>();
  const labels: BMeasureLabel[] = [];
  const rollCalls: BRollCall[] = [];
  const memberVotes: BMemberVote[] = [];
  specs.forEach((spec, index) => {
    const n = index + 1;
    const measureN = spec.measure ?? n;
    const measureKey = `congress:119:hr:${String(measureN)}`;
    const date = spec.date ?? `2025-03-${String(n).padStart(2, '0')}`;
    const textBasis = spec.textBasis ?? 'whole';
    measures.set(
      measureKey,
      BMeasureSchema.parse({
        source_key: measureKey,
        slug: `us-119-hr-${String(measureN)}-0000000${String(measureN % 10)}`,
        scope: 'US',
        body_key: 'us-house',
        session: '119',
        identifier: `HR ${String(measureN)}`,
        measure_type: 'bill',
        title: `Fixture measure HR ${String(measureN)}`,
        source_url: `https://www.congress.gov/bill/119th-congress/fixture/${String(measureN)}`,
        field_meta: {},
      }),
    );
    const version = (code: string, basis: TextBasis): BMeasureVersion =>
      BMeasureVersionSchema.parse({
        source_key: `${measureKey}@${code}`,
        measure_key: measureKey,
        version_code: code,
        version_date: date,
        text_basis: basis,
        text_sha256: basis === 'title' ? null : HEX,
        text_chars: basis === 'title' ? null : 4000,
        source_url: null,
      });
    const voted = version('ih', textBasis);
    versions.set(voted.source_key, voted);
    let labelVersion = voted;
    if (spec.labelOnOtherVersion === true) {
      labelVersion = version('eh', 'whole');
      versions.set(labelVersion.source_key, labelVersion);
    }
    const status = spec.status ?? 'audited';
    const clean = spec.clean ?? 'clean';
    const labelKey = `${labelVersion.source_key}|foreign-wars|${FAMILY}`;
    if (!labels.some((label) => label.source_key === labelKey)) {
      labels.push(
        BMeasureLabelSchema.parse({
          source_key: labelKey,
          version_key: labelVersion.source_key,
          measure_key: measureKey,
          issue_id: 'foreign-wars',
          family_id: FAMILY,
          country: 'IR',
          yes_means: spec.yesMeans === undefined ? 'advances' : spec.yesMeans,
          clean,
          clean_quote: clean === 'mixed' ? 'Fixture quote of the unrelated part' : null,
          binding: spec.binding ?? true,
          quote: `Fixture quote of ${measureKey}`,
          quote_source: 'text',
          method: 'two_pass',
          status,
          rubric_version: '2026.1',
          model: 'fixture-model',
          audited_on: status === 'audited' ? '2026-11-20' : null,
          checked_at: CHECKED,
        }),
      );
    }
    const kind = spec.kind ?? 'passage';
    const reason = spec.storedReason ?? null;
    const lopsided = reason === 'not_contested';
    const rollKey = `house:119:1:${String(n)}`;
    rollCalls.push(
      BRollCallSchema.parse({
        source_key: rollKey,
        body_key: 'us-house',
        measure_key: measureKey,
        version_key: voted.source_key,
        vote_date: date,
        session: '119-1',
        roll_number: String(n),
        motion_text: 'On Passage (fixture)',
        kind,
        yes_relation: 'for_measure',
        fast_track_statute: kind === 'fast_track' ? 'cra' : null,
        contest: lopsided ? 'lopsided' : 'contested',
        yes_count: lopsided ? 400 : 220,
        no_count: lopsided ? 10 : 206,
        present_count: 0,
        not_voting_count: 2,
        party_tallies: null,
        result: spec.passed === true ? 'Passed' : 'Failed',
        passed: spec.passed === undefined ? false : spec.passed,
        not_counted_reason: reason,
        source_url: `https://clerk.house.gov/Votes/2025${String(n)}`,
        checked_at: CHECKED,
      }),
    );
    const option = spec.vote === undefined ? 'yes' : spec.vote;
    if (option !== null) {
      memberVotes.push(
        BMemberVoteSchema.parse({
          source_key: `${rollKey}|${member.person_key}`,
          roll_call_key: rollKey,
          person_key: member.person_key,
          option,
        }),
      );
    }
  });
  return {
    body: HOUSE,
    rows: {
      families: [IRAN],
      versions: [...versions.values()],
      labels,
      rollCalls,
      memberVotes,
      members: [member],
      measures: [...measures.values()],
      sponsors: [] as BMeasureSponsor[],
    },
  };
}

/** A sponsor row. */
export function sponsorRow(
  measureKey: string,
  person: string,
  role: 'primary' | 'co',
): BMeasureSponsor {
  return BMeasureSponsorSchema.parse({
    source_key: `${measureKey}|${person}`,
    measure_key: measureKey,
    person_key: person,
    role,
  });
}
