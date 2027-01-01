// Fixture world of the records bundle tests: four bodies in two scopes (`us-house` directed with a
// passed fixture audit, `us-senate` listed, the two NC chambers off), their rows, reports and
// checks, an own-words history, the rubric and the data files. Every person is a fixture
// (`Fixture Member <n>`), every host is under `example.test` or an official host, every number is
// made up. Test code only.
import {
  BMeasureLabelSchema,
  BMeasureSchema,
  BMeasureSponsorSchema,
  BMeasureVersionSchema,
  BMemberVoteSchema,
  BPersonQuoteSchema,
  BRecordBodyMemberSchema,
  BRecordBodySchema,
  BRollCallSchema,
} from '@citizenrun/shared/kinds';
import type {
  BMeasure,
  BMeasureLabel,
  BMeasureVersion,
  BMemberVote,
  BPersonQuote,
  BRecordBody,
  BRecordBodyMember,
  BRollCall,
} from '@citizenrun/shared/kinds';
import { personQuoteKey } from '@citizenrun/shared/record';
import {
  LabelOverridesFileSchema,
  RecordsAuditsFileSchema,
  RecordsBodiesFileSchema,
  RecordsCorrectionsFileSchema,
  RecordsFairnessFileSchema,
  RubricFileSchema,
} from '../../../lib/data-files-records.ts';
import type { RubricFile } from '../../../lib/data-files-records.ts';
import type { StageResult } from '../../../lib/runner.ts';
import type { RecordsBundleInputs } from '../../bundle-inputs.ts';
import type { ScopeReports, ScopeRows } from '../../bundle-rows.ts';
import { buildVoteClaims, fairnessSigned } from '../../claims.ts';
import { issueFamilyRows } from '../../rubric.ts';

export const NOW = '2026-12-08T12:00:00.000Z';
export const LATER = '2026-12-09T12:00:00.000Z';
export const TODAY = NOW.slice(0, 10);

export const FM1 = 'bioguide:Z900001';
export const FM2 = 'bioguide:Z900002';
export const FM3 = 'bioguide:Z900003';
export const FM4 = 'openstates:ocd-person/00000000-0000-4000-8000-000000000004';

export const FAMILY_PLAN = 'medicare-for-all.fixture-plan';
export const FAMILY_AID = 'defund-israel.fixture-aid';

export const BODY_KEYS = ['us-house', 'us-senate', 'nc-house', 'nc-senate'] as const;
export type BodyKey = (typeof BODY_KEYS)[number];

export const uid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const CHECKED = '2026-12-07T06:00:00.000Z';
const HEX = 'd'.repeat(64);

// --- the rubric and the data files ---

function family(p: {
  id: string;
  topic: string;
  effect: string;
  reverse: string;
  country: string | null;
}): RubricFile['families'][number] {
  return {
    id: p.id,
    topic_name: p.topic,
    effect_phrase: p.effect,
    reverse_phrase: p.reverse,
    outcome_name: `${p.topic} outcome`,
    topic_name_es: null,
    effect_phrase_es: null,
    reverse_phrase_es: null,
    outcome_name_es: null,
    exclusions: [],
    country: p.country,
    audit_full: false,
    sort: 1,
    version: '2026.1',
    examples: { counted: [], not_counted: [] },
  };
}

const EMPTY_MONEY = {
  subject: 'Fixture money subject',
  scan_terms: [],
  exclusions: [],
  approved_on: null,
};

/** The fixture rubric: one family in each of the two issues O-43 names. */
export function fixtureRubric(effectPhrase?: string): Map<string, RubricFile> {
  const plan = RubricFileSchema.parse({
    issue: 'medicare-for-all',
    version: '2026.1',
    topic_name: 'Fixture public health plan',
    topic_name_es: null,
    families: [
      family({
        id: FAMILY_PLAN,
        topic: 'Fixture public health plan',
        effect: 'create a fixture public health plan for every resident',
        reverse: 'end the fixture public health plan',
        country: null,
      }),
    ],
    money: EMPTY_MONEY,
  });
  const aid = RubricFileSchema.parse({
    issue: 'defund-israel',
    version: '2026.2',
    topic_name: 'Fixture military aid',
    topic_name_es: null,
    families: [
      family({
        id: FAMILY_AID,
        topic: 'Fixture military aid',
        effect: 'end a fixture military aid program',
        reverse: 'extend a fixture military aid program',
        country: 'IL',
      }),
    ],
    money: EMPTY_MONEY,
  });
  const families = aid.families.map((entry) => ({ ...entry, version: '2026.2' }));
  const out = new Map<string, RubricFile>([
    ['defund-israel', { ...aid, families }],
    ['medicare-for-all', plan],
  ]);
  if (effectPhrase !== undefined) {
    // A phrase the rubric file's own schema refuses: the bundle's rubric_phrases check is the
    // last line that catches it.
    const [first] = plan.families;
    if (first === undefined) throw new Error('fixture rubric has a family');
    out.set('medicare-for-all', {
      ...plan,
      families: [{ ...first, effect_phrase: effectPhrase }],
    });
  }
  return out;
}

const BODY_ENTRIES = RecordsBodiesFileSchema.parse([
  {
    key: 'us-house',
    name: 'Fixture House',
    tier: 'congress',
    scope: 'US',
    state: null,
    office_type_ids: ['us-house'],
    jurisdiction: null,
    legistar_client: null,
    source: 'voteview',
    screen: null,
    clerk_contact_url: null,
    coverage: 'votes',
    coverage_reason: null,
    stage_target: 'directed',
    window_from: '2025-01-03',
    minutes_url: null,
    official_hosts: ['clerk.house.gov', 'www.congress.gov'],
    sort: 1,
  },
  {
    key: 'us-senate',
    name: 'Fixture Senate',
    tier: 'congress',
    scope: 'US',
    state: null,
    office_type_ids: ['us-senate'],
    jurisdiction: null,
    legistar_client: null,
    source: 'voteview',
    screen: null,
    clerk_contact_url: null,
    coverage: 'votes',
    coverage_reason: null,
    stage_target: 'listed',
    window_from: '2025-01-03',
    minutes_url: null,
    official_hosts: ['www.senate.gov', 'clerk.house.gov'],
    sort: 2,
  },
  {
    key: 'nc-house',
    name: 'Fixture NC House',
    tier: 'state',
    scope: 'NC',
    state: 'NC',
    office_type_ids: ['state-house'],
    jurisdiction: null,
    legistar_client: null,
    source: 'openstates',
    screen: 'off',
    clerk_contact_url: null,
    coverage: 'votes',
    coverage_reason: null,
    stage_target: 'listed',
    window_from: '2025-01-01',
    minutes_url: null,
    official_hosts: ['www.ncleg.gov', 'clerk.house.gov'],
    sort: 10,
  },
  {
    key: 'nc-senate',
    name: 'Fixture NC Senate',
    tier: 'state',
    scope: 'NC',
    state: 'NC',
    office_type_ids: ['state-senate'],
    jurisdiction: null,
    legistar_client: null,
    source: 'openstates',
    screen: 'off',
    clerk_contact_url: null,
    coverage: 'votes',
    coverage_reason: null,
    stage_target: 'listed',
    window_from: '2025-01-01',
    minutes_url: null,
    official_hosts: ['www.ncleg.gov', 'clerk.house.gov'],
    sort: 11,
  },
]);

// --- measures, versions, labels and roll calls ---

export const M1 = 'congress:119:hr:9001';
export const M2 = 'congress:119:hr:9002';
export const M3 = 'congress:119:hr:9003';
export const M4 = 'congress:119:hr:9004';
export const M5 = 'congress:119:hr:9005';
export const M6 = 'congress:119:s:9006';
export const MNC = 'openstates:ocd-bill/00000000-0000-4000-8000-000000009001';
export const MNC_GEN = 'openstates:ocd-bill/00000000-0000-4000-8000-000000009002';

export const label = {
  L1: `${M1}@ih|medicare-for-all|${FAMILY_PLAN}`,
  L2: `${M2}@ih|medicare-for-all|${FAMILY_PLAN}`,
  L3: `${M3}@ih|medicare-for-all|${FAMILY_PLAN}`,
  L4: `${M4}@ih|defund-israel|${FAMILY_AID}`,
  L5: `${M5}@ih|medicare-for-all|${FAMILY_PLAN}`,
  L6: `${M6}@is|medicare-for-all|${FAMILY_PLAN}`,
  LNC: `${MNC}@v1|medicare-for-all|${FAMILY_PLAN}`,
} as const;

export const RC = {
  R1: 'house:119:1:9001',
  R2: 'house:119:1:9002',
  R3: 'house:119:1:9003',
  R4: 'house:119:1:9004',
  R5: 'house:119:1:9005',
  R6: 'senate:119:1:9006',
  RNC: 'openstates:ocd-vote/00000000-0000-4000-8000-000000009001',
} as const;

function measure(key: string, scope: string, body: string, n: number): BMeasure {
  const congress = key.startsWith('congress:');
  return BMeasureSchema.parse({
    source_key: key,
    slug: `fixture-${scope.toLowerCase()}-${String(n)}`,
    scope,
    body_key: body,
    session: congress ? '119' : '2025',
    identifier: congress ? `H.R. ${String(n)}` : `HB ${String(n)}`,
    measure_type: 'bill',
    title: `Fixture measure ${String(n)}`,
    source_url: congress
      ? `https://www.congress.gov/bill/119th-congress/house-bill/${String(n)}`
      : `https://www.ncleg.gov/BillLookUp/2025/H${String(n)}`,
    field_meta: {},
  });
}

function version(measureKey: string, code: string, date: string): BMeasureVersion {
  return BMeasureVersionSchema.parse({
    source_key: `${measureKey}@${code}`,
    measure_key: measureKey,
    version_code: code,
    version_date: date,
    text_basis: 'whole',
    text_sha256: HEX,
    text_chars: 4000,
    source_url: null,
  });
}

function labelRow(p: {
  key: string;
  issue: string;
  family: string;
  country: string | null;
  yesMeans: 'advances' | 'reverses';
  status: 'tagged' | 'audited';
}): BMeasureLabel {
  const [versionKey] = p.key.split('|');
  const measureKey = (versionKey ?? '').split('@')[0] ?? '';
  return BMeasureLabelSchema.parse({
    source_key: p.key,
    version_key: versionKey,
    measure_key: measureKey,
    issue_id: p.issue,
    family_id: p.family,
    country: p.country,
    yes_means: p.yesMeans,
    clean: 'clean',
    clean_quote: null,
    binding: true,
    quote: `Fixture quote of ${measureKey}`,
    quote_source: 'text',
    method: 'two_pass',
    status: p.status,
    rubric_version: '2026.1',
    model: 'fixture-model',
    audited_on: p.status === 'audited' ? '2026-11-20' : null,
    checked_at: CHECKED,
  });
}

function rollCall(p: {
  key: string;
  body: string;
  measure: string;
  version: string | null;
  date: string;
  kind?: 'passage' | 'procedure';
  passed?: boolean;
}): BRollCall {
  const kind = p.kind ?? 'passage';
  const passage = kind === 'passage';
  return BRollCallSchema.parse({
    source_key: p.key,
    body_key: p.body,
    measure_key: p.measure,
    version_key: p.version,
    vote_date: p.date,
    session: '1',
    roll_number: p.key.slice(p.key.lastIndexOf(':') + 1).slice(-6),
    motion_text: passage ? 'On Passage (fixture)' : 'On Motion to Adjourn (fixture)',
    kind,
    yes_relation: passage ? 'for_measure' : 'none',
    fast_track_statute: null,
    contest: 'contested',
    yes_count: 220,
    no_count: 206,
    present_count: 0,
    not_voting_count: 9,
    party_tallies: [
      { party: 'democratic', yes: 200, no: 10, other: 3 },
      { party: 'republican', yes: 20, no: 196, other: 6 },
    ],
    result: p.passed === false ? 'Failed' : 'Passed',
    passed: p.passed ?? true,
    not_counted_reason: passage ? null : 'motion_kind',
    source_url: p.body.startsWith('us-')
      ? `https://clerk.house.gov/Votes/fixture-${p.key.slice(p.key.lastIndexOf(':') + 1)}`
      : 'https://www.ncleg.gov/Legislation/Votes/fixture',
    checked_at: CHECKED,
  });
}

function vote(rollCallKey: string, person: string, option: BMemberVote['option']): BMemberVote {
  return BMemberVoteSchema.parse({
    source_key: `${rollCallKey}|${person}`,
    roll_call_key: rollCallKey,
    person_key: person,
    option,
  });
}

function member(p: {
  body: string;
  person: string;
  office: string | null;
  inService: number;
  linked: number;
  cast: number;
  firstDay?: string;
  lastDay?: string | null;
}): BRecordBodyMember {
  const lastDay = p.lastDay ?? null;
  return BRecordBodyMemberSchema.parse({
    source_key: `${p.body}|${p.person}`,
    body_key: p.body,
    person_key: p.person,
    office_key: p.office,
    first_day: p.firstDay ?? '2025-01-03',
    last_day: lastDay,
    is_current: lastDay === null,
    roll_calls_in_service: p.inService,
    roll_calls_linked: p.linked,
    complete: p.linked * 20 >= p.inService * 19,
    votes_cast: p.cast,
  });
}

/** A body row as `records-build` writes it, with the build's own dates. */
export function bodyRow(key: BodyKey, change: Partial<BRecordBody> = {}): BRecordBody {
  const entry = BODY_ENTRIES.find((body) => body.key === key);
  if (entry === undefined) throw new Error('fixture body');
  const stage = key === 'us-house' ? 'directed' : key === 'us-senate' ? 'listed' : 'off';
  return BRecordBodySchema.parse({
    source_key: entry.key,
    name: entry.name,
    tier: entry.tier,
    scope: entry.scope,
    state: entry.state,
    office_type_ids: [...entry.office_type_ids],
    jurisdiction_key: null,
    legistar_client: null,
    coverage: entry.coverage,
    coverage_reason: null,
    stage,
    audit_status: stage === 'directed' ? 'passed' : 'none',
    audited_on: stage === 'directed' ? '2026-11-20' : null,
    listed_on: stage === 'off' ? null : TODAY,
    directed_on: stage === 'directed' ? TODAY : null,
    window_from: entry.window_from,
    as_of: '2025-03-05',
    composition:
      stage === 'directed'
        ? {
            since_year: 2025,
            measures_counted: 4,
            r_for_d_against: 0,
            d_for_r_against: 4,
            both_majorities: 0,
            procedural_only: 0,
            signed_on: '2026-11-20',
          }
        : null,
    asymmetry: null,
    motion_rules: null,
    motion_rules_version: null,
    minutes_url: null,
    source_url: null,
    official_hosts: [...entry.official_hosts],
    sort: entry.sort,
    ...change,
  });
}

/** The US scope's rows before claims: two House members, one former Senator. */
function usTables(): Omit<ScopeRows, 'position_claims' | 'recallPool'> {
  const days = ['2025-03-01', '2025-03-02', '2025-03-03', '2025-03-04', '2025-03-05'];
  const houseMeasures = [M1, M2, M3, M4, M5];
  return {
    record_bodies: [bodyRow('us-house'), bodyRow('us-senate')],
    measures: [
      ...houseMeasures.map((key, i) => measure(key, 'US', 'us-house', 9001 + i)),
      measure(M6, 'US', 'us-senate', 9006),
    ],
    measure_versions: [
      ...houseMeasures.map((key, i) => version(key, 'ih', days[i] ?? '2025-03-01')),
      version(M6, 'is', '2024-11-20'),
    ],
    measure_labels: [
      labelRow({ key: label.L1, issue: 'medicare-for-all', family: FAMILY_PLAN, country: null, yesMeans: 'advances', status: 'audited' }),
      labelRow({ key: label.L2, issue: 'medicare-for-all', family: FAMILY_PLAN, country: null, yesMeans: 'reverses', status: 'audited' }),
      labelRow({ key: label.L3, issue: 'medicare-for-all', family: FAMILY_PLAN, country: null, yesMeans: 'advances', status: 'audited' }),
      labelRow({ key: label.L4, issue: 'defund-israel', family: FAMILY_AID, country: 'IL', yesMeans: 'advances', status: 'audited' }),
      labelRow({ key: label.L5, issue: 'medicare-for-all', family: FAMILY_PLAN, country: null, yesMeans: 'advances', status: 'tagged' }),
      labelRow({ key: label.L6, issue: 'medicare-for-all', family: FAMILY_PLAN, country: null, yesMeans: 'advances', status: 'audited' }),
    ],
    measure_sponsors: [
      BMeasureSponsorSchema.parse({
        source_key: `${M1}|${FM2}`,
        measure_key: M1,
        person_key: FM2,
        role: 'co',
      }),
    ],
    roll_calls: [
      ...[RC.R1, RC.R2, RC.R3, RC.R4, RC.R5].map((key, i) =>
        rollCall({
          key,
          body: 'us-house',
          measure: houseMeasures[i] ?? M1,
          version: `${houseMeasures[i] ?? M1}@ih`,
          date: days[i] ?? '2025-03-01',
        }),
      ),
      rollCall({ key: RC.R6, body: 'us-senate', measure: M6, version: `${M6}@is`, date: '2024-12-01' }),
    ],
    member_votes: [
      vote(RC.R1, FM1, 'yes'),
      vote(RC.R2, FM1, 'no'),
      vote(RC.R3, FM1, 'not_voting'),
      vote(RC.R4, FM1, 'yes'),
      vote(RC.R5, FM1, 'yes'),
      vote(RC.R1, FM2, 'no'),
      vote(RC.R2, FM2, 'yes'),
      vote(RC.R3, FM2, 'absent'),
      vote(RC.R4, FM2, 'no'),
      vote(RC.R5, FM2, 'no'),
      vote(RC.R6, FM3, 'yes'),
    ],
    record_body_members: [
      member({ body: 'us-house', person: FM1, office: 'us-house-zz-01', inService: 40, linked: 38, cast: 30 }),
      member({ body: 'us-house', person: FM2, office: 'us-house-zz-02', inService: 40, linked: 40, cast: 35 }),
      member({
        body: 'us-senate',
        person: FM3,
        office: null,
        inService: 20,
        linked: 20,
        cast: 20,
        firstDay: '2019-01-03',
        lastDay: '2025-01-03',
      }),
    ],
  };
}

function ncTables(): Omit<ScopeRows, 'position_claims' | 'recallPool'> {
  return {
    record_bodies: [bodyRow('nc-house'), bodyRow('nc-senate')],
    measures: [measure(MNC, 'NC', 'nc-house', 9001)],
    measure_versions: [version(MNC, 'v1', '2025-04-01')],
    measure_labels: [
      { ...labelRow({ key: label.LNC, issue: 'medicare-for-all', family: FAMILY_PLAN, country: null, yesMeans: 'reverses', status: 'tagged' }) },
    ],
    measure_sponsors: [],
    roll_calls: [rollCall({ key: RC.RNC, body: 'nc-house', measure: MNC, version: `${MNC}@v1`, date: '2025-04-02' })],
    member_votes: [vote(RC.RNC, FM4, 'no')],
    record_body_members: [
      member({ body: 'nc-house', person: FM4, office: 'nc-house-district-90', inService: 10, linked: 10, cast: 10 }),
    ],
  };
}

/** The `votes` claims the claim builder makes for the directed House over `rows`. */
export function houseClaims(rows: Omit<ScopeRows, 'position_claims' | 'recallPool'>) {
  const rubric = fixtureRubric();
  const families = issueFamilyRows(rubric);
  const house = rows.record_bodies.find((body) => body.source_key === 'us-house');
  if (house === undefined) throw new Error('fixture house');
  return buildVoteClaims(
    house,
    {
      families,
      versions: rows.measure_versions,
      labels: rows.measure_labels,
      rollCalls: rows.roll_calls,
      memberVotes: rows.member_votes,
      members: rows.record_body_members,
      measures: rows.measures,
      sponsors: rows.measure_sponsors,
    },
    { mode: 'publish', fairnessSigned: fairnessSigned(families, fixtureFairness()) },
  ).claims;
}

/** The two scopes' rows; `US` has the House's claims made by the claim builder. */
export function fixtureScopeRows(): Record<'US' | 'NC', ScopeRows> {
  const us = usTables();
  return {
    US: {
      ...us,
      position_claims: houseClaims(us),
      recallPool: [
        {
          body_key: 'us-house',
          measure_key: 'congress:119:hr:9100',
          identifier: 'H.R. 9100',
          title: 'Fixture recall measure',
          version_key: 'congress:119:hr:9100@ih',
          reason: 'no_label',
          source_url: 'https://www.congress.gov/bill/119th-congress/house-bill/9100',
        },
      ],
    },
    NC: { ...ncTables(), position_claims: [], recallPool: [] },
  };
}

/** `n` procedural roll calls of a body on one fixture measure, for the hold's boundaries. */
export function generatedRollCalls(body: BodyKey, n: number): { measure: BMeasure; rollCalls: BRollCall[] } {
  const rollCalls: BRollCall[] = [];
  for (let i = 1; i <= n; i += 1) {
    rollCalls.push(
      rollCall({
        key: `openstates:ocd-vote/00000000-0000-4000-8000-0000000${String(10_000 + i).padStart(5, '0')}`,
        body,
        measure: MNC_GEN,
        version: null,
        date: '2025-05-01',
        kind: 'procedure',
      }),
    );
  }
  return { measure: measure(MNC_GEN, 'NC', body, 9002), rollCalls };
}

export function fixtureReports(scope: 'US' | 'NC'): ScopeReports {
  const bodies = scope === 'US' ? ['us-house', 'us-senate'] : ['nc-house', 'nc-senate'];
  return {
    composition: {
      bodies:
        scope === 'US'
          ? [
              {
                body_key: 'us-house',
                report: {
                  since_year: 2025,
                  measures_counted: 4,
                  r_for_d_against: 0,
                  d_for_r_against: 4,
                  both_majorities: 0,
                  procedural_only: 0,
                  signed_on: '2026-11-20',
                  procedural_split: {},
                },
              },
            ]
          : [],
    },
    unlabelled: { bodies: [] },
    coalition: { pairs: [] },
    motionClasses: {
      bodies: bodies.map((body) => ({
        body_key: body,
        roll_calls: 1,
        by_kind: [{ kind: 'passage' as const, roll_calls: 1 }],
        unknown_bp: 0,
      })),
    },
    recallPool: {
      bodies:
        scope === 'US' ? [{ body_key: 'us-house', no_label: 1, screened_out: 0, total: 1 }] : [],
    },
    stability: null,
  };
}

const HELD: Record<BodyKey, string> = {
  'us-house': 'stage=directed; reason=ok',
  'us-senate': 'stage=listed; reason=ok',
  'nc-house': 'stage=off; reason=no_rule_file',
  'nc-senate': 'stage=off; reason=no_rule_file',
};

/** The per-body checks of a scope: `us-house` dropped one member-vote row. */
export function fixtureChecks(scope: 'US' | 'NC'): StageResult['checks'] {
  const bodies: BodyKey[] = scope === 'US' ? ['us-house', 'us-senate'] : ['nc-house', 'nc-senate'];
  return bodies.flatMap((body) => [
    { name: `motion_rules:${body}`, passed: true, detail: HELD[body] },
    { name: `recall:${body}`, passed: true, detail: HELD[body] },
    { name: `people_missing:${body}`, passed: true, detail: body === 'us-house' ? '1' : '0' },
  ]);
}

export function fixtureDatasets(scope: 'US' | 'NC'): StageResult['datasets'] {
  return scope === 'US'
    ? {
        'voteview-rollcalls': {
          edition: '2026-12-07',
          downloaded_on: '2026-12-07',
          source_url: 'https://voteview.com/static/data/out/rollcalls/HS119_rollcalls.csv',
        },
      }
    : {
        'openstates-dump': {
          edition: '2026-12',
          downloaded_on: '2026-12-01',
          source_url: 'https://data.openstates.org/postgres/monthly/2026-12-public.pgdump',
        },
      };
}

// --- own words ---

const QUOTE_URL = 'https://www.fm1.example.test/issues/health';
export const QUOTE_OLD_TEXT = 'Every fixture county deserves a public clinic.';
export const QUOTE_NEW_TEXT = 'A fixture public plan should cover every resident.';
export const QUOTE_OLD = personQuoteKey({ personKey: FM1, issueId: 'medicare-for-all', quote: QUOTE_OLD_TEXT });
export const QUOTE_NEW = personQuoteKey({ personKey: FM1, issueId: 'medicare-for-all', quote: QUOTE_NEW_TEXT });

function quote(key: string, text: string, pageDate: string, replacedBy: string | null): BPersonQuote {
  return BPersonQuoteSchema.parse({
    source_key: key,
    person_key: FM1,
    issue_id: 'medicare-for-all',
    roll_call_key: null,
    quote: text,
    source_kind: 'official_site',
    source_url: QUOTE_URL,
    page_date: pageDate,
    checked_at: CHECKED,
    replaced_by_key: replacedBy,
  });
}

/** Fixture Member 1's history on one issue: the older quote replaced by the newer. */
export function fixtureQuotes(): BPersonQuote[] {
  return [
    quote(QUOTE_OLD, QUOTE_OLD_TEXT, '2025-01-10', QUOTE_NEW),
    quote(QUOTE_NEW, QUOTE_NEW_TEXT, '2025-06-01', null),
  ];
}

/** A quote that holds a street address, for `personal_data`. */
export function personalQuote(): BPersonQuote {
  const text = 'Visit the fixture office at 123 Main Street to talk health care.';
  return quote(
    personQuoteKey({ personKey: FM1, issueId: 'medicare-for-all', quote: text }),
    text,
    '2025-07-01',
    null,
  );
}

// --- data files ---

function fixtureFairness() {
  return RecordsFairnessFileSchema.parse([
    { family: FAMILY_PLAN, signed_on: '2026-11-25' },
    { family: FAMILY_AID, signed_on: '2026-11-25' },
  ]);
}

/** The fixture data files of a passing run, with any part replaced. */
export function fixtureInputs(change: Partial<RecordsBundleInputs> = {}): RecordsBundleInputs {
  const audits = RecordsAuditsFileSchema.parse({
    body: 'us-house',
    runs: [
      {
        run_id: uid(901),
        drawn_on: '2026-11-10',
        rubric_version: '2026.1',
        recall_by: 'owner',
        labels: [
          { label: label.L1, verdict: 'correct' },
          { label: label.L2, verdict: 'correct' },
        ],
        lines: [],
        recall: [],
        composition_signed_on: '2026-11-20',
        result: 'passed',
        monthly: [{ drawn_on: '2026-12-01', labels: [{ label: label.L3, verdict: 'error' }] }],
      },
    ],
  });
  // Every body has a passed recall check, so its topics show.
  const recalled = (body: string, runs: (typeof audits)['runs'] = []) =>
    RecordsAuditsFileSchema.parse({
      body,
      runs: [
        ...runs,
        {
          run_id: uid(902),
          drawn_on: '2026-11-08',
          rubric_version: '2026.1',
          recall_by: 'agent',
          labels: [],
          lines: [],
          recall: [],
          composition_signed_on: null,
          result: 'in_progress',
          monthly: [],
        },
      ],
    });
  return {
    bodies: BODY_ENTRIES,
    rubric: fixtureRubric(),
    labelOverrides: [],
    corrections: [],
    fairness: fixtureFairness(),
    audits: new Map([
      ['us-house', recalled('us-house', audits.runs)],
      ...['us-senate', 'nc-house', 'nc-senate'].map((key) => [key, recalled(key)] as const),
    ]),
    issues: ['medicare-for-all', 'defund-israel'],
    ...change,
  };
}

/** `label-overrides.yaml` entries, parsed with the file's schema. */
export function labelOverrides(entries: readonly unknown[]): RecordsBundleInputs['labelOverrides'] {
  return LabelOverridesFileSchema.parse(entries);
}

/** `corrections.yaml` entries, parsed with the file's schema. */
export function corrections(entries: readonly unknown[]): RecordsBundleInputs['corrections'] {
  return RecordsCorrectionsFileSchema.parse(entries);
}
