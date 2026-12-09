// Fixtures of the record targets' dispute loop: a made-up House, Senate and state chamber, their
// measures, roll calls, member votes, a quote and labels, the pages each fixture report cites, and
// a fetcher that serves those pages and records every request. Every person, page and host here is
// made up, except the saved House Clerk and Senate files, which are public records stored unchanged.
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { personQuoteKey } from '@citizenrun/shared/record';
import type { DataBucket } from '../lib/bucket.ts';
import type { FundingTopicsFile } from '../lib/data-files-funding.ts';
import { FundingTopicsFileSchema } from '../lib/data-files-funding.ts';
import {
  LabelOverridesFileSchema,
  RecordsCorrectionsFileSchema,
} from '../lib/data-files-records.ts';
import { parseDataFile } from '../lib/data-files-yaml.ts';
import type { FetchRequest, FetchResult, Fetcher, StreamResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { filingsRunContext } from '../testing/filings.ts';
import type { RecordsCheckContext } from './records-check.ts';
import type {
  BodyRow,
  FamilyRow,
  LabelRow,
  MeasureRow,
  MemberVoteRow,
  QuoteRow,
  RecordCorrectionFiles,
  RollCallRow,
} from './records-types.ts';

export const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'records');
/** The fixture day's report export, named for its export run (`<uid(1)>`). */
export const REPORTS_EXPORT = 'zz-export-record-reports.ndjson.gz';
const OVERRIDES_EXPORT = 'zz-export-record-overrides.ndjson.gz';
export const FIXTURE_NOW = '2026-12-04T12:00:00.000Z';

export const uid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const HR1 = 'congress:119:hr:1';
export const HR2102 = 'congress:119:hr:2102';
export const S5 = 'congress:119:s:5';
export const HB1110 = 'openstates:ocd-bill/00000000-0000-4000-8000-000000000001';
export const RC_HOUSE = 'house:119:1:144';
export const RC_SENATE = 'senate:119:2:279';
export const RC_2102 = 'house:119:1:200';
export const RC_ZZ = 'openstates:ocd-vote/00000000-0000-4000-8000-000000000001';
export const ZZ_PERSON = 'openstates:ocd-person/00000000-0000-4000-8000-000000000001';
export const MEMBER_1 = 'bioguide:Z900001';
/** A member whose vote on the saved Clerk file is Nay. */
export const CLERK_NAY_MEMBER = 'bioguide:A000055';
/** A senator whose vote on the saved Senate file is Nay. */
export const SENATE_NAY_MEMBER = 'bioguide:C000127';
export const VOTE_HOUSE = `${RC_HOUSE}|${CLERK_NAY_MEMBER}`;
export const VOTE_SENATE = `${RC_SENATE}|${SENATE_NAY_MEMBER}`;
export const VOTE_ZZ = `${RC_ZZ}|${ZZ_PERSON}`;
export const QUOTE_TEXT = 'Every county deserves a fixture clinic open seven days a week.';
export const QUOTE_KEY = personQuoteKey({
  personKey: MEMBER_1,
  issueId: 'healthcare',
  quote: QUOTE_TEXT,
});
export const QUOTE_URL = 'https://fixture-member-1.example.test/issues/health';
export const CLAIM_KEY = `${MEMBER_1}|us-house|healthcare.fixture-coverage|votes`;
export const VERSION_2102 = `${HR2102}@ih`;
export const LABEL_COVERAGE = `${VERSION_2102}|healthcare|healthcare.fixture-coverage`;
export const LABEL_COSTS = `${VERSION_2102}|healthcare|healthcare.fixture-costs`;
export const LABEL_CLIMATE = `${VERSION_2102}|climate|`;

export function fixtureBytes(name: string): Uint8Array {
  return new Uint8Array(readFileSync(join(FIXTURE_DIR, name)));
}

/**
 * Lays the two fixture exports out as the production exports folder (`record-reports/<day>/<run>.ndjson.gz`
 * and `record-overrides/current.ndjson.gz`) in a new temporary folder; the caller removes it.
 */
export function exportsDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'record-exports-'));
  const day = join(dir, 'record-reports', '2026-11-16');
  mkdirSync(day, { recursive: true });
  mkdirSync(join(dir, 'record-overrides'));
  copyFileSync(join(FIXTURE_DIR, REPORTS_EXPORT), join(day, `${uid(1)}.ndjson.gz`));
  copyFileSync(
    join(FIXTURE_DIR, OVERRIDES_EXPORT),
    join(dir, 'record-overrides', 'current.ndjson.gz'),
  );
  return dir;
}

function body(key: string, hosts: string[], sort: number, state: string | null): BodyRow {
  return {
    source_key: key,
    name: `Fixture body ${key}`,
    tier: state === null ? 'congress' : 'state',
    scope: state ?? 'US',
    state,
    office_type_ids: ['fixture-office'],
    jurisdiction_key: null,
    legistar_client: null,
    coverage: 'votes',
    coverage_reason: null,
    stage: 'listed',
    audit_status: 'none',
    audited_on: null,
    listed_on: '2026-11-01',
    directed_on: null,
    window_from: '2023-01-03',
    as_of: '2026-11-30',
    composition: null,
    asymmetry: null,
    motion_rules: null,
    motion_rules_version: null,
    minutes_url: null,
    source_url: null,
    official_hosts: hosts,
    sort,
  };
}

export const BODIES: readonly BodyRow[] = [
  body('us-house', ['clerk.house.gov', 'www.congress.gov', 'www.govinfo.gov'], 1, null),
  body('us-senate', ['www.senate.gov', 'www.congress.gov', 'www.govinfo.gov'], 2, null),
  body('zz-house', ['fixture-legislature.example.test'], 3, 'ZZ'),
];

function measure(key: string, bodyKey: string, identifier: string, scope: string): MeasureRow {
  return {
    source_key: key,
    slug: `fixture-${identifier.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    scope,
    body_key: bodyKey,
    session: scope === 'US' ? '119' : '2026',
    identifier,
    measure_type: 'bill',
    title: `Fixture measure ${identifier}`,
    source_url: 'https://www.congress.gov/fixture-measure',
    field_meta: {},
  };
}

export const MEASURES: readonly MeasureRow[] = [
  measure(HR1, 'us-house', 'H.R. 1', 'US'),
  measure(HR2102, 'us-house', 'H.R. 2102', 'US'),
  measure(S5, 'us-senate', 'S. 5', 'US'),
  measure(HB1110, 'zz-house', 'HB 1110', 'ZZ'),
];

function rollCall(key: string, bodyKey: string, measureKey: string, url: string): RollCallRow {
  return {
    source_key: key,
    body_key: bodyKey,
    measure_key: measureKey,
    version_key: null,
    vote_date: '2026-05-22',
    session: '1',
    roll_number: key.split(':').at(-1) ?? '1',
    motion_text: 'On passage',
    kind: 'procedure',
    yes_relation: 'none',
    fast_track_statute: null,
    contest: 'contested',
    yes_count: 212,
    no_count: 216,
    present_count: 0,
    not_voting_count: 4,
    party_tallies: null,
    result: 'Failed',
    passed: false,
    not_counted_reason: 'motion_kind',
    source_url: url,
    checked_at: FIXTURE_NOW,
  };
}

export const ROLL_CALLS: readonly RollCallRow[] = [
  rollCall(RC_HOUSE, 'us-house', HR1, 'https://clerk.house.gov/evs/2025/roll144.xml'),
  rollCall(RC_2102, 'us-house', HR2102, 'https://clerk.house.gov/evs/2025/roll200.xml'),
  rollCall(RC_SENATE, 'us-senate', S5, 'https://www.senate.gov/fixture-vote'),
  rollCall(RC_ZZ, 'zz-house', HB1110, 'https://fixture-legislature.example.test/votes/1'),
];

/** The constructed disagreement: a published row that says yes for a member the Clerk lists as Nay. */
export function constructedDisagreement(): MemberVoteRow {
  const line = readFileSync(join(FIXTURE_DIR, 'zz-constructed-disagreement.ndjson'), 'utf8').trim();
  return JSON.parse(line) as MemberVoteRow;
}

export function publishedVotes(): MemberVoteRow[] {
  return [
    constructedDisagreement(),
    {
      source_key: VOTE_SENATE,
      roll_call_key: RC_SENATE,
      person_key: SENATE_NAY_MEMBER,
      option: 'no',
    },
    { source_key: VOTE_ZZ, roll_call_key: RC_ZZ, person_key: ZZ_PERSON, option: 'yes' },
  ];
}

export const QUOTE: QuoteRow = {
  source_key: QUOTE_KEY,
  person_key: MEMBER_1,
  issue_id: 'healthcare',
  roll_call_key: null,
  quote: QUOTE_TEXT,
  source_kind: 'official_site',
  source_url: QUOTE_URL,
  page_date: '2026-10-01',
  checked_at: FIXTURE_NOW,
  replaced_by_key: null,
};

function family(id: string, country: string | null): FamilyRow {
  const issueId = id.slice(0, id.indexOf('.'));
  return {
    source_key: id,
    issue_id: issueId,
    topic_name: `Fixture topic ${id}`,
    issue_topic_name: `Fixture issue ${issueId}`,
    effect_phrase: 'expand fixture clinics',
    reverse_phrase: 'shrink fixture clinics',
    outcome_name: 'Fixture clinics',
    exclusions: [],
    country,
    sort: 1,
    version: '2026.1',
    topic_name_es: null,
    issue_topic_name_es: null,
    effect_phrase_es: null,
    reverse_phrase_es: null,
    outcome_name_es: null,
  };
}

export const FAMILIES: ReadonlyMap<string, FamilyRow> = new Map(
  [
    family('healthcare.fixture-coverage', null),
    family('healthcare.fixture-costs', null),
    family('healthcare.fixture-abroad', 'ZZ'),
  ].map((f) => [f.source_key, f]),
);

function twoPass(familyId: string, yesMeans: LabelRow['yes_means']): LabelRow {
  return {
    source_key: `${VERSION_2102}|healthcare|${familyId}`,
    version_key: VERSION_2102,
    measure_key: HR2102,
    issue_id: 'healthcare',
    family_id: familyId,
    country: null,
    yes_means: yesMeans,
    clean: 'clean',
    clean_quote: null,
    binding: true,
    quote: 'to open fixture clinics',
    quote_source: 'text',
    method: 'two_pass',
    status: 'tagged',
    rubric_version: '2026.1',
    model: 'fixture-model',
    audited_on: null,
    checked_at: FIXTURE_NOW,
  };
}

export function labels(): LabelRow[] {
  return [
    twoPass('healthcare.fixture-coverage', 'advances'),
    twoPass('healthcare.fixture-costs', 'reverses'),
    {
      ...twoPass('healthcare.fixture-coverage', null),
      source_key: LABEL_CLIMATE,
      issue_id: 'climate',
      family_id: null,
      clean: null,
      binding: null,
      method: 'tag_only',
    },
  ];
}

export function checkContext(overrides: Partial<RecordsCheckContext> = {}): RecordsCheckContext {
  const rollCallsByMeasure = new Map<string, RollCallRow[]>();
  for (const r of ROLL_CALLS) {
    rollCallsByMeasure.set(r.measure_key, [...(rollCallsByMeasure.get(r.measure_key) ?? []), r]);
  }
  return {
    bodies: new Map(BODIES.map((b) => [b.source_key, b])),
    rollCalls: new Map(ROLL_CALLS.map((r) => [r.source_key, r])),
    measures: new Map(MEASURES.map((m) => [m.source_key, m])),
    rollCallsByMeasure,
    quotes: new Map([[QUOTE.source_key, QUOTE]]),
    publishedVotes: new Map(publishedVotes().map((v) => [v.source_key, v])),
    personSiteHosts: (personKey) =>
      personKey === MEMBER_1 ? ['fixture-member-1.example.test'] : [],
    lastNameOf: (personKey) => (personKey === ZZ_PERSON ? 'Fixture' : null),
    bioguideByLis: senateIds(),
    ...overrides,
  };
}

/** The saved legislators file's `lis_id` to `bioguide_id`. */
export function senateIds(): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  const lines = readFileSync(join(FIXTURE_DIR, 'legislators-senate-ids.csv'), 'utf8').split('\n');
  for (const line of lines.slice(1)) {
    const [bioguide = '', lis = ''] = line.split(',');
    if (lis !== '') out.set(lis, bioguide);
  }
  return out;
}

const J = 'https://fixture-legislature.example.test/journal/';
const html = 'text/html; charset=utf-8';

/** Each cited URL the fixtures answer, with the file that answers it. */
export const PAGES: ReadonlyMap<string, { file: string; contentType: string }> = new Map([
  [
    'https://clerk.house.gov/evs/2025/roll144.xml',
    { file: 'house_119_1_144.xml', contentType: 'application/xml; charset=UTF-8' },
  ],
  [
    'https://www.senate.gov/legislative/LIS/roll_call_votes/vote1192/vote_119_2_00279.xml',
    { file: 'senate_119_2_279.xml', contentType: 'text/xml' },
  ],
  [`${J}hb1110.html`, { file: 'pages/zz-journal-hb1110.html', contentType: html }],
  [`${J}hb11100.html`, { file: 'pages/zz-journal-hb11100.html', contentType: html }],
  [`${J}two-lines.html`, { file: 'pages/zz-journal-two-lines.html', contentType: html }],
  [
    'https://www.congress.gov/bill/119th-congress/house-bill/2102',
    { file: 'pages/zz-congress-hr2102.html', contentType: html },
  ],
  [
    'https://www.congress.gov/bill/119th-congress/house-bill/21020',
    { file: 'pages/zz-congress-hr21020.html', contentType: html },
  ],
  [QUOTE_URL, { file: 'pages/zz-member-issues-now.html', contentType: html }],
  [
    'https://fixture-member-1.example.test/news/statement',
    { file: 'pages/zz-member-statement.html', contentType: html },
  ],
  [
    'https://fixture-committee-2.example.test/about',
    { file: 'pages/zz-committee-about-now.html', contentType: html },
  ],
]);

/** Serves PAGES (404 for anything else) into `cache/raw/`, recording every request. */
export class FixtureFetcher implements Fetcher {
  readonly requests: string[] = [];
  readonly #bucket: DataBucket;
  readonly #pages: ReadonlyMap<string, { file: string; contentType: string }>;

  constructor(
    bucket: DataBucket,
    pages: ReadonlyMap<string, { file: string; contentType: string }> = PAGES,
  ) {
    this.#bucket = bucket;
    this.#pages = pages;
  }

  async fetch(req: FetchRequest): Promise<FetchResult> {
    this.requests.push(req.url);
    const page = this.#pages.get(req.url);
    if (page === undefined) {
      return { kind: 'error', status: 404, reason: 'http_status' };
    }
    const bytes = fixtureBytes(page.file);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const cacheKey = `cache/raw/${sha256}.bin`;
    await this.#bucket.putBytes(cacheKey, bytes, page.contentType);
    return {
      kind: 'ok',
      finalUrl: req.url,
      status: 200,
      contentType: page.contentType,
      etag: null,
      lastModified: null,
      sha256,
      bytes: bytes.length,
      cacheKey,
    };
  }

  download(req: FetchRequest): Promise<FetchResult> {
    this.requests.push(req.url);
    return Promise.resolve({ kind: 'error', status: null, reason: 'network' });
  }

  stream(req: FetchRequest): Promise<StreamResult> {
    this.requests.push(req.url);
    return Promise.resolve({ kind: 'error', status: null, reason: 'network' });
  }
}

/** A run context over `bucket` at FIXTURE_NOW with a FixtureFetcher; `lines` is the kept log. */
export function recordsContext(
  bucket: DataBucket,
  pages?: ReadonlyMap<string, { file: string; contentType: string }>,
): { ctx: RunContext; fetcher: FixtureFetcher; lines: () => string[] } {
  const { log, lines } = captureLogger();
  const fetcher = new FixtureFetcher(bucket, pages);
  const ctx: RunContext = { ...filingsRunContext({ bucket, now: FIXTURE_NOW, log }), fetcher };
  return { ctx, fetcher, lines: () => lines.map((line) => line.raw) };
}

function fixtureFile(name: string): string {
  return readFileSync(join(FIXTURE_DIR, 'files', name), 'utf8');
}

/** The fixture label-overrides.yaml and corrections.yaml, parsed with their schemas. */
export function correctionFiles(): RecordCorrectionFiles {
  return {
    labelOverrides: parseDataFile(
      fixtureFile('zz-label-overrides.yaml'),
      'label-overrides.yaml',
      LabelOverridesFileSchema,
    ),
    corrections: parseDataFile(
      fixtureFile('zz-corrections.yaml'),
      'corrections.yaml',
      RecordsCorrectionsFileSchema,
    ),
  };
}

/** The fixture topics/defund-israel.yaml, parsed. */
export function topicsFile(): FundingTopicsFile {
  return parseDataFile(
    fixtureFile('topics/zz-defund-israel.yaml'),
    'defund-israel.yaml',
    FundingTopicsFileSchema,
  );
}
