// Fixture world of the records build tests: the ingest outputs of scope `US` (the House and the
// Senate) and scope `WA` (the Washington House), their cached texts and label findings, and the
// full bundle's people. Every person is a fixture (`Fixture Member <n>`), every host is under
// `example.test`, every number is made up. Test code only.
import { createHash } from 'node:crypto';
import type { BMeasureSponsor, BMemberVote } from '@citizenrun/shared/kinds';
import type { RubricFile } from '../../../lib/data-files-records.ts';
import type { LabelFindingsFile } from '../../label-collect.ts';
import type { RecordsMeasureRow, RecordsMemberServiceRow, RecordsRollCallRow } from '../../rows.ts';
import type { VersionRow } from '../../types.ts';

export const NOW = '2026-12-08T10:00:00.000Z';
export const CHECKED_AT = '2026-12-01T00:00:00.000Z';

export function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

// --- people ---

export const HOUSE_MEMBERS = [1, 2, 3, 4, 5, 6].map((n) => `bioguide:Z90000${String(n)}`);
export const SENATORS = [11, 12, 13].map((n) => `bioguide:Z9000${String(n)}`);
/** Former members in the window who are not in the full bundle's people. */
export const UNKNOWN_MEMBERS = [97, 98, 99].map((n) => `bioguide:Z9000${String(n)}`);
export const WA_MEMBERS = [11, 12, 13, 14].map(
  (n) => `openstates:ocd-person/00000000-0000-4000-8000-0000000000${String(n)}`,
);

export type FullRows = {
  people: Record<string, unknown>[];
  officeholders: Record<string, unknown>[];
  offices: Record<string, unknown>[];
};

/** The full bundle's people, current officeholders and offices of the fixture members. */
export function fullRows(): FullRows {
  const people: Record<string, unknown>[] = [];
  const officeholders: Record<string, unknown>[] = [];
  const offices: Record<string, unknown>[] = [];
  const add = (key: string, n: number, office: string, type: string, jurisdiction: string) => {
    people.push({
      source_key: key,
      name: `Fixture Member ${String(n)}`,
      last_name: 'Member',
      party: n % 2 === 0 ? 'republican' : 'democratic',
      website: null,
    });
    offices.push({ source_key: office, office_type_id: type, jurisdiction_key: jurisdiction });
    officeholders.push({
      source_key: `${office}|${key}`,
      office_key: office,
      person_key: key,
      until: null,
    });
  };
  HOUSE_MEMBERS.forEach((key, i) => { add(key, i + 1, `us-house-zz-0${String(i + 1)}`, 'us-house', 'country:us'); },
  );
  SENATORS.forEach((key, i) => { add(key, i + 11, `us-senate-zz-${String(i + 1)}`, 'us-senate', 'country:us'); },
  );
  WA_MEMBERS.forEach((key, i) => { add(key, i + 21, `wa-house-zz-${String(i + 1)}`, 'state-house', 'state:WA'); },
  );
  return { people, officeholders, offices };
}

// --- the texts and findings ---

export const TEXT_4001 =
  'Fixture bill 4001. An act to remove a limit on greenhouse-gas emissions from fixture plants.';
export const TEXT_4002 = 'Fixture bill 4002. An act whose text was never cached.';
export const TEXT_4003 = 'Fixture bill 4003. An act naming a fixture post office.';
export const TEXT_4004 =
  'Fixture bill 4004. An act on fixture parks, still waiting for its labels.';
export const TEXT_WA_A = 'Fixture bill A. An act relating to limits on rent increases for tenants.';
export const TEXT_WA_B = 'Fixture bill B. An act relating to fixture monuments.';
export const TEXT_WA_C = 'Fixture bill C. An act relating to fixture holidays.';

/** The texts the fixture home caches (`TEXT_4002` is never cached). */
export const CACHED_TEXTS = [TEXT_4001, TEXT_4003, TEXT_4004, TEXT_WA_A, TEXT_WA_B, TEXT_WA_C];

/** Every family's version of the rubric, as a pass A finding records them. */
export function rubricVersions(rubric: ReadonlyMap<string, RubricFile>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const file of rubric.values()) {
    for (const family of file.families) out[family.id] = family.version;
  }
  return out;
}

const USAGE = { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0 };

/** A pass A finding: one grounded label, or none (`no_label`). */
export function passA(p: {
  text: string;
  versionKey: string;
  body: string;
  rubric: ReadonlyMap<string, RubricFile>;
  label: { issue: string; family: string; yesMeans: 'advances' | 'reverses'; quote: string } | null;
}): LabelFindingsFile {
  const sha = sha256(p.text);
  return {
    text_sha256: sha,
    pass: 'LA',
    version_key: p.versionKey,
    body: p.body,
    basis: 'whole',
    batch_id: 'fixture-batch',
    custom_id: `L${sha.slice(0, 40)}A`,
    model: 'fixture-model',
    prompt_version: 'fixture',
    rubric_versions: rubricVersions(p.rubric),
    status: p.label === null ? 'no_label' : 'ok',
    attempt: 1,
    collected_at: CHECKED_AT,
    labels:
      p.label === null
        ? []
        : [
            {
              issue: p.label.issue,
              family: p.label.family,
              country: null,
              yes_means: p.label.yesMeans,
              quote: p.label.quote,
              method: 'two_pass',
            },
          ],
    unrelated: { value: false, quote: null },
    binding: true,
    lines: [],
    items: [],
    dropped: {},
    usage: USAGE,
  };
}

/** A pass B finding agreeing with a pass A label. */
export function passB(p: {
  text: string;
  versionKey: string;
  body: string;
  rubric: ReadonlyMap<string, RubricFile>;
  label: { issue: string; family: string; yesMeans: 'advances' | 'reverses'; quote: string };
}): LabelFindingsFile {
  const sha = sha256(p.text);
  return {
    ...passA({ ...p, label: null }),
    pass: 'LB',
    custom_id: `L${sha.slice(0, 40)}B`,
    status: 'ok',
    unrelated: null,
    binding: null,
    lines: [
      {
        issue: p.label.issue,
        family: p.label.family,
        country: null,
        direction: p.label.yesMeans,
        clean: 'clean',
        quote: p.label.quote,
      },
    ],
  };
}

/** A screen finding answering each item of a block with the issues given. */
export function screenFinding(p: {
  sha: string;
  body: string;
  items: readonly { n: number; measureKey: string; issues: readonly string[] }[];
  rubric: ReadonlyMap<string, RubricFile>;
}): LabelFindingsFile {
  return {
    text_sha256: p.sha,
    pass: 'S',
    version_key: null,
    body: p.body,
    basis: null,
    batch_id: 'fixture-batch',
    custom_id: `S${p.sha.slice(0, 40)}`,
    model: 'fixture-model',
    prompt_version: 'fixture',
    rubric_versions: rubricVersions(p.rubric),
    status: 'ok',
    attempt: 1,
    collected_at: CHECKED_AT,
    labels: [],
    unrelated: null,
    binding: null,
    lines: [],
    items: p.items.map((item) => ({
      n: item.n,
      measure_key: item.measureKey,
      issues: [...item.issues],
    })),
    dropped: {},
    usage: USAGE,
  };
}

export const CLIMATE_LABEL = {
  issue: 'climate',
  family: 'climate.emission-limits',
  yesMeans: 'reverses' as const,
  quote: 'remove a limit on greenhouse-gas emissions',
};
export const RENT_LABEL = {
  issue: 'rent-housing',
  family: 'rent-housing.limit-rent-increases',
  yesMeans: 'advances' as const,
  quote: 'limits on rent increases for tenants',
};

// --- scope US: the House and the Senate ---

export type IngestRows = {
  rollCalls: RecordsRollCallRow[];
  memberVotes: BMemberVote[];
  members: RecordsMemberServiceRow[];
  measures: RecordsMeasureRow[];
  versions: VersionRow[];
  sponsors: BMeasureSponsor[];
};

function rollCall(p: {
  key: string;
  body: string;
  session: string;
  roll: string;
  date: string;
  question: string;
  procedure?: string[];
  measureKey: string | null;
  measureType?: RecordsRollCallRow['measure_type'];
  yes: number;
  no: number;
  tallyOnly?: boolean;
  crossCheck?: RecordsRollCallRow['cross_check'];
}): RecordsRollCallRow {
  const least = Math.min(p.yes, p.no);
  return {
    source_key: p.key,
    body_key: p.body,
    session: p.session,
    roll_number: p.roll,
    vote_date: p.date,
    motion_text: p.question,
    question: p.question,
    procedure: p.procedure ?? [],
    measure_key: p.measureKey,
    measure_type: p.measureKey === null ? null : (p.measureType ?? 'bill'),
    measure_title: p.measureKey === null ? null : 'Fixture measure',
    yes_count: p.yes,
    no_count: p.no,
    present_count: null,
    not_voting_count: null,
    party_tallies: null,
    tally_only: p.tallyOnly ?? false,
    result: 'Passed',
    passed: p.yes > p.no,
    source_url: `https://votes.example.test/${p.key.replaceAll(/[^a-z0-9]+/g, '-')}`,
    cross_check: p.crossCheck ?? 'clerk',
    checked_at: CHECKED_AT,
    // As the ingest stored them; records-build classifies, ties and decides again.
    kind: 'unknown',
    yes_relation: 'none',
    fast_track_statute: null,
    rule_id: null,
    contest: least === 0 ? 'unanimous' : least * 10 >= p.yes + p.no ? 'contested' : 'lopsided',
    version_key: null,
    not_counted_reason: 'motion_kind',
  };
}

function votes(
  rollCallKey: string,
  rows: readonly [string, BMemberVote['option']][],
): BMemberVote[] {
  return rows.map(([person, option]) => ({
    source_key: `${rollCallKey}|${person}`,
    roll_call_key: rollCallKey,
    person_key: person,
    option,
  }));
}

function congressMeasure(n: number, body: 'us-house' | 'us-senate'): RecordsMeasureRow {
  return {
    source_key: `congress:119:hr:${String(n)}`,
    scope: 'US',
    body_key: body,
    session: '119',
    identifier: `H.R. ${String(n)}`,
    measure_type: 'bill',
    title: `Fixture Act ${String(n)}`,
    source_url: `https://congress.example.test/bill/${String(n)}`,
    policy_area: null,
    subjects: [],
    summary_source: null,
    summary_sha256: null,
    checked_at: CHECKED_AT,
  };
}

function wholeVersion(measureKey: string, code: string, date: string, text: string): VersionRow {
  const chars = Array.from(text).length;
  return {
    source_key: `${measureKey}@${code}`,
    measure_key: measureKey,
    version_code: code,
    version_date: date,
    dated_versions: [],
    source_url: `https://texts.example.test/${code}/${measureKey.replaceAll(/[^a-z0-9]+/g, '-')}`,
    raw_sha256: null,
    full_text_sha256: sha256(text),
    full_text_chars: chars,
    text_basis: 'whole',
    text_sha256: sha256(text),
    text_chars: chars,
    division_text_sha256: [],
    units_from_summary: false,
    code_half: { mixed: false, quote: null },
  };
}

/** House roll call keys of the fixture. */
export const RC = {
  passage4001: 'house:119:1:1',
  passage4002: 'house:119:1:2',
  passage4003: 'house:119:1:3',
  passage4004: 'house:119:1:4',
  recommit4001: 'house:119:1:5',
  tallyOnly: 'house:119:1:6',
  unlinked: 'house:119:1:7',
  formerOnly: 'house:119:1:8',
  senatePassage4001: 'senate:119:1:1',
  senateNomination: 'senate:119:1:2',
} as const;

/** Procedural House roll calls with every member's vote, so two unlinked roll calls keep members complete. */
export const FILLERS = 40;

/** The ingest output of scope `US`. */
export function congressIngest(): IngestRows {
  const house = 'us-house';
  const rc = (
    key: string,
    roll: string,
    date: string,
    question: string,
    measureKey: string | null,
    yes: number,
    no: number,
    tallyOnly = false,
  ) =>
    rollCall({
      key,
      body: house,
      session: '119-1',
      roll,
      date,
      question,
      measureKey,
      yes,
      no,
      tallyOnly,
    });
  const four = (key: string): BMemberVote[] =>
    votes(key, [
      [HOUSE_MEMBERS[0] ?? '', 'yes'],
      [HOUSE_MEMBERS[1] ?? '', 'yes'],
      [HOUSE_MEMBERS[2] ?? '', 'yes'],
      [HOUSE_MEMBERS[3] ?? '', 'yes'],
      [HOUSE_MEMBERS[4] ?? '', 'no'],
      [HOUSE_MEMBERS[5] ?? '', 'no'],
    ]);
  const rollCalls: RecordsRollCallRow[] = [
    rc(RC.passage4001, '1', '2025-03-03', 'On Passage', 'congress:119:hr:4001', 4, 3),
    rc(RC.passage4002, '2', '2025-03-04', 'On Passage', 'congress:119:hr:4002', 4, 2),
    rc(RC.passage4003, '3', '2025-03-05', 'On Passage', 'congress:119:hr:4003', 4, 2),
    rc(RC.passage4004, '4', '2025-03-06', 'On Passage', 'congress:119:hr:4004', 4, 2),
    rc(RC.recommit4001, '5', '2025-03-02', 'On Motion to Recommit', 'congress:119:hr:4001', 2, 4),
    rc(RC.tallyOnly, '6', '2025-03-10', 'On Motion to Adjourn', null, 3, 3, true),
    rc(RC.unlinked, '7', '2025-03-11', 'On Motion to Adjourn', null, 3, 3),
    rc(RC.formerOnly, '8', '2025-03-12', 'On Motion to Adjourn', null, 3, 3),
    rollCall({
      key: RC.senatePassage4001,
      body: 'us-senate',
      session: '119-1',
      roll: '1',
      date: '2025-04-01',
      question: 'On Passage of the Bill',
      measureKey: 'congress:119:hr:4001',
      yes: 2,
      no: 1,
      crossCheck: 'voteview_only',
    }),
    rollCall({
      key: RC.senateNomination,
      body: 'us-senate',
      session: '119-1',
      roll: '2',
      date: '2025-04-02',
      question: 'On the Nomination',
      measureKey: 'congress:119:hr:4001',
      yes: 2,
      no: 1,
      crossCheck: 'voteview_only',
    }),
  ];
  const memberVotes: BMemberVote[] = [
    ...four(RC.passage4001),
    ...votes(RC.passage4001, [[UNKNOWN_MEMBERS[0] ?? '', 'no']]),
    ...four(RC.passage4002),
    ...four(RC.passage4003),
    ...four(RC.passage4004),
    ...four(RC.recommit4001),
    // RC.tallyOnly and RC.unlinked have no member-vote row; RC.formerOnly only former members'.
    ...votes(
      RC.formerOnly,
      UNKNOWN_MEMBERS.map((key) => [key, 'yes'] as [string, 'yes']),
    ),
    ...votes(RC.senatePassage4001, [
      [SENATORS[0] ?? '', 'yes'],
      [SENATORS[1] ?? '', 'yes'],
      [SENATORS[2] ?? '', 'no'],
    ]),
    ...votes(RC.senateNomination, [
      [SENATORS[0] ?? '', 'yes'],
      [SENATORS[1] ?? '', 'yes'],
      [SENATORS[2] ?? '', 'no'],
    ]),
  ];
  for (let i = 0; i < FILLERS; i += 1) {
    const key = `house:119:1:${String(100 + i)}`;
    const day = String(1 + (i % 28)).padStart(2, '0');
    rollCalls.push(rc(key, String(100 + i), `2025-05-${day}`, 'On Motion to Adjourn', null, 4, 2));
    memberVotes.push(...four(key));
  }
  const measures = [4001, 4002, 4003, 4004].map((n) => congressMeasure(n, house));
  const versions = [
    wholeVersion('congress:119:hr:4001', 'eh', '2025-03-03', TEXT_4001),
    wholeVersion('congress:119:hr:4002', 'eh', '2025-03-04', TEXT_4002),
    wholeVersion('congress:119:hr:4003', 'eh', '2025-03-05', TEXT_4003),
    wholeVersion('congress:119:hr:4004', 'eh', '2025-03-06', TEXT_4004),
  ];
  const sponsor = (measure: string, person: string, role: 'primary' | 'co'): BMeasureSponsor => ({
    source_key: `${measure}|${person}`,
    measure_key: measure,
    person_key: person,
    role,
  });
  const sponsors = [
    sponsor('congress:119:hr:4001', HOUSE_MEMBERS[0] ?? '', 'primary'),
    sponsor('congress:119:hr:4001', HOUSE_MEMBERS[1] ?? '', 'co'),
    sponsor('congress:119:hr:4001', UNKNOWN_MEMBERS[1] ?? '', 'co'),
    sponsor('congress:119:hr:4002', HOUSE_MEMBERS[2] ?? '', 'primary'),
  ];
  return { rollCalls, memberVotes, members: [], measures, versions, sponsors };
}

/** Member-vote rows of the House the full bundle cannot resolve. */
export const HOUSE_UNKNOWN_ROWS = 1 + UNKNOWN_MEMBERS.length;

// --- scope WA: the Washington House ---

const BILL = (n: number) => `openstates:ocd-bill/00000000-0000-4000-8000-00000000010${String(n)}`;
const VOTE = (n: number) => `openstates:ocd-vote/00000000-0000-4000-8000-00000000020${String(n)}`;
export const WA_BILLS = { a: BILL(1), b: BILL(2), c: BILL(3) } as const;
export const WA_VOTES = {
  passageA: VOTE(1),
  committeeA: VOTE(2),
  passageB: VOTE(3),
  passageC: VOTE(4),
} as const;

/** A state version's code: `t` and the first 12 hex characters of its text's hash. */
export function stateVersionKey(measureKey: string, text: string): string {
  return `${measureKey}@t${sha256(text).slice(0, 12)}`;
}

function stateVersion(measureKey: string, text: string): VersionRow {
  return {
    ...wholeVersion(measureKey, `t${sha256(text).slice(0, 12)}`, '2025-02-01', text),
    raw_sha256: null,
    dated_versions: [{ date: '2025-02-01', note: null }],
  };
}

function waMeasure(key: string, n: string, title: string): RecordsMeasureRow {
  return {
    source_key: key,
    scope: 'WA',
    body_key: 'wa-house',
    session: '2025-2026',
    identifier: `HB ${n}`,
    measure_type: 'bill',
    title,
    source_url: `https://leg.example.test/bills/${n}`,
    policy_area: null,
    subjects: [],
    summary_source: null,
    summary_sha256: null,
    checked_at: CHECKED_AT,
  };
}

/** The ingest output of scope `WA`. */
export function washingtonIngest(): IngestRows {
  const rc = (key: string, roll: string, question: string, measure: string, procedure: string[]) =>
    rollCall({
      key,
      body: 'wa-house',
      session: '2025-2026',
      roll,
      date: '2025-03-10',
      question,
      procedure,
      measureKey: measure,
      yes: 3,
      no: 1,
      crossCheck: 'openstates',
    });
  const rollCalls = [
    rc(WA_VOTES.passageA, '1', 'Final Passage', WA_BILLS.a, ['passage']),
    rc(WA_VOTES.committeeA, '2', 'Do pass', WA_BILLS.a, ['committee-passage']),
    rc(WA_VOTES.passageB, '3', 'Final Passage', WA_BILLS.b, ['passage']),
    rc(WA_VOTES.passageC, '4', 'Final Passage', WA_BILLS.c, ['passage']),
  ];
  const memberVotes = rollCalls.flatMap((row) =>
    votes(row.source_key, [
      [WA_MEMBERS[0] ?? '', 'yes'],
      [WA_MEMBERS[1] ?? '', 'yes'],
      [WA_MEMBERS[2] ?? '', 'yes'],
      [WA_MEMBERS[3] ?? '', 'no'],
    ]),
  );
  const members: RecordsMemberServiceRow[] = WA_MEMBERS.map((person) => ({
    body_key: 'wa-house',
    person_key: person,
    first_day: '2025-01-13',
    last_day: null,
    basis: 'chamber_membership',
  }));
  return {
    rollCalls,
    memberVotes,
    members,
    measures: [
      waMeasure(WA_BILLS.a, '1001', 'Concerning limits on rent increases'),
      waMeasure(WA_BILLS.b, '1002', 'Concerning fixture monuments'),
      waMeasure(WA_BILLS.c, '1003', 'Concerning fixture holidays'),
    ],
    versions: [
      stateVersion(WA_BILLS.a, TEXT_WA_A),
      stateVersion(WA_BILLS.b, TEXT_WA_B),
      stateVersion(WA_BILLS.c, TEXT_WA_C),
    ],
    sponsors: [],
  };
}

export const US_DATASETS = {
  'voteview-rollcalls': {
    edition: '2026-12-07',
    downloaded_on: '2026-12-07',
    source_url: 'https://voteview.example.test/HS119_rollcalls.csv',
  },
};
