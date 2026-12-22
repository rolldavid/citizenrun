// The San Francisco Ethics Commission adapter (`ca-sfethics`, PIPE-money-state) of the local scope
// CA-SF, on the saved data.sf.gov responses under __fixtures__/ca-sf: the parsers, the queries it
// sends, the filers and their offices, the join of local people, the totals check, the receipt
// links and the registry entry. No case fetches: a fake fetcher serves the saved files by query.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { looksPersonal } from '@citizenrun/shared';
import { hostAllowed } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import type {
  FetchRequest,
  FetchResult,
  Fetcher,
  StreamMeta,
  StreamResult,
} from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  ACTIVE_SELECT,
  CaSfethicsError,
  CaSfethicsFieldsChanged,
  FILER_SELECT,
  ORG_SELECT,
  SF_CF,
  SF_CF_ID,
  SF_COLUMNS,
  SF_FILERS,
  SF_FILERS_ID,
  SF_METADATA,
  SF_OFFICE_PHRASES,
  SF_SUMMARY,
  SF_SUMMARY_ID,
  SF_TRANSFER_TYPE,
  SOCRATA_PAGE_ROWS,
  SUMMARY_SELECT,
  SUM_SELECT,
  caSfethicsEntry,
  caSfethicsProfile,
  createCaSfethicsAdapter,
  parseActiveRows,
  parseFilerRows,
  parseNamedRows,
  parseSumRows,
  parseSummaryRows,
  sfLocalOfficeOf,
} from '../../sources/states/ca-sfethics.ts';
import type { SfDatasetId, SfFiler, SfRecordedFields } from '../../sources/states/ca-sfethics.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { SidecarSchema, readSavedSample } from '../../testing/saved-sample.ts';
import { parseCents } from '../amounts.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import { STATE_ADAPTERS, assertAdapterRegistry, stateAdapterFor } from './adapters.ts';
import { loadStateReportDates } from './due.ts';
import type { StatePerson } from './inputs.ts';
import { proposeLinks, usedLinks } from './join.ts';
import type { UsedLink } from './join.ts';
import { loadLocalOfficeTypes } from './local.ts';
import type { JurisdictionName } from './local.ts';
import {
  buildStateReceipts,
  classify,
  donorIndex,
  latestSummaries,
  personTotals,
  secondSourceSum,
  spellingKey,
} from './rows.ts';
import { unclassifiedStateClassifier } from './rows-individuals.ts';
import { totalsCheckFields } from './scope.ts';
import { STATE_ADAPTER_ID_PATTERN } from './types.ts';
import type {
  StateFiler,
  StateMoneyAdapter,
  StateScopeEntry,
  StateSummaryRow,
  StateWindow,
} from './types.ts';

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'ca-sf');
const REPO_ROOT = join(import.meta.dirname, '..', '..', '..');
const NOW = new Date('2026-12-21T12:00:00.000Z');
const TODAY = '2026-12-21';
const CYCLE = 2020;
const FIXTURE_SCOPE = 'ZZ-TOWN';
const NO_PAIRS: ReadonlySet<string> = new Set();
const CONTACT_VALUES = ['123 Fixture St', 'Testville', '00000', '555-0100', 'fixture@example.test'];
/** Every column of the transactions that names or places a contributor, an intermediary or a treasurer, or holds free text. */
const NEVER_READ = [
  'transaction_first_name',
  'transaction_city',
  'transaction_state',
  'transaction_zip',
  'transaction_name_title',
  'transaction_name_suffix',
  'transaction_description',
  'transaction_id',
  'transaction_check_number',
  'treasurer_first_name',
  'treasurer_last_name',
  'treasurer_city',
  'treasurer_zip',
  'intermediary_first_name',
  'intermediary_last_name',
  'intermediary_employer',
  'intermediary_occupation',
  'intermediary_city',
  'intermediary_zip',
  'lender_name',
  'memo_reference_number',
];

/** A scope built here: the adapter's links are read against it, never data/funding/scopes.yaml. */
const testScope: StateScopeEntry = {
  scope: FIXTURE_SCOPE,
  topic_lines_live: false,
  window_rule: 'two_year_dated',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/search',
  local: { jurisdictions: ['census:161258'] },
};

/** The city's B-jurisdictions row, and a made-up county that shares its compared name. */
const CITY: JurisdictionName = { source_key: 'census:161258', name: 'San Francisco city' };
const COUNTY: JurisdictionName = {
  source_key: 'census:fixture-county',
  name: 'San Francisco County',
};

/** The saved committees: one candidate's two supervisor committees and mayor committee, a districted supervisor, a party committee. */
const PESKIN_SUPERVISOR = '158558556';
const PESKIN_SUPERVISOR_2020 = '176729422';
const PESKIN_MAYOR = '211430184';
const SAFAI = '155348970';
const PARTY_COMMITTEE = '155374543';

type Row = Record<string, unknown>;

function fixtureText(name: string): string {
  return readFileSync(join(FIXTURE_DIR, name), 'utf8');
}

function fixtureRows(name: string): Row[] {
  return JSON.parse(fixtureText(name)) as Row[];
}

function metadataColumns(name: string): string[] {
  return (JSON.parse(fixtureText(name)) as { columns: string[] }).columns;
}

const METADATA_FILES: Readonly<Record<SfDatasetId, string>> = {
  'pitq-e56w': 'metadata-cf.json',
  '9ggq-m8hp': 'metadata-summary.json',
  '4c8t-ngau': 'metadata-filers.json',
};

function str(row: Row | undefined, key: string): string {
  const value = row?.[key];
  if (typeof value !== 'string') {
    throw new Error(`the fixture row has no ${key}`);
  }
  return value;
}

// ---------------------------------------------------------------------------------------------
// The fake fetcher and context

type Answer = { body: string; lastModified?: string | null };
type Route = (url: URL) => Answer | null;

type FakeFetcher = Fetcher & {
  readonly urls: string[];
  readonly fetchCalls: number;
  readonly downloadCalls: number;
};

function fakeFetcher(routes: readonly Route[]): FakeFetcher {
  const urls: string[] = [];
  let fetchCalls = 0;
  let downloadCalls = 0;
  return {
    urls,
    get fetchCalls() {
      return fetchCalls;
    },
    get downloadCalls() {
      return downloadCalls;
    },
    fetch(): Promise<FetchResult> {
      fetchCalls += 1;
      return Promise.reject(new Error('the adapter called fetch()'));
    },
    download(): Promise<FetchResult> {
      downloadCalls += 1;
      return Promise.reject(new Error('the adapter called download()'));
    },
    async stream(
      req: FetchRequest,
      consume: (body: Readable, meta: StreamMeta) => Promise<'done' | 'abort'>,
    ): Promise<StreamResult> {
      urls.push(req.url);
      const url = new URL(req.url);
      const answer = routes
        .map((route) => route(url))
        .find((found): found is Answer => found !== null);
      if (answer === undefined) {
        throw new Error(`no fixture answers ${req.url}`);
      }
      const bytes = Buffer.from(answer.body, 'utf8');
      const verdict = await consume(Readable.from([bytes]), {
        status: 200,
        contentType: 'application/json',
        etag: null,
        lastModified: answer.lastModified ?? null,
        contentRange: null,
        contentLength: bytes.length,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: bytes.length,
        aborted: verdict === 'abort',
      };
    },
  };
}

function metadataRoute(overrides: Partial<Record<SfDatasetId, readonly string[]>> = {}): Route {
  return (url) => {
    for (const datasetId of [SF_CF_ID, SF_SUMMARY_ID, SF_FILERS_ID]) {
      if (url.href === SF_METADATA(datasetId)) {
        const columns = overrides[datasetId] ?? metadataColumns(METADATA_FILES[datasetId]);
        return { body: JSON.stringify({ columns: columns.map((fieldName) => ({ fieldName })) }) };
      }
    }
    return null;
  };
}

type Files = {
  committees?: string;
  active?: string;
  named?: string;
  sums?: string;
  summaries?: string;
  lastModified?: string;
};

/** The data queries, each answered by one saved file by its dataset and select list. */
function dataRoute(files: Files = {}): Route {
  const bySelect: Readonly<Record<string, string>> = {
    [`${SF_FILERS}|${FILER_SELECT.join(',')}`]: files.committees ?? fixtureText('committees.json'),
    [`${SF_CF}|${ACTIVE_SELECT.join(',')}`]: files.active ?? fixtureText('active.json'),
    [`${SF_CF}|${ORG_SELECT.join(',')}`]: files.named ?? fixtureText('named.json'),
    [`${SF_CF}|${SUM_SELECT.join(',')}`]: files.sums ?? fixtureText('sums.json'),
    [`${SF_SUMMARY}|${SUMMARY_SELECT.join(',')}`]: files.summaries ?? fixtureText('summaries.json'),
  };
  return (url) => {
    const chosen =
      bySelect[`${url.origin}${url.pathname}|${url.searchParams.get('$select') ?? ''}`];
    return chosen === undefined ? null : { body: chosen, lastModified: files.lastModified ?? null };
  };
}

const RECORDED = (): Promise<SfRecordedFields> =>
  Promise.resolve({
    'pitq-e56w': metadataColumns('metadata-cf.json'),
    '9ggq-m8hp': metadataColumns('metadata-summary.json'),
    '4c8t-ngau': metadataColumns('metadata-filers.json'),
  });

function context(fetcher: Fetcher, bucket: MemoryBucket = createMemoryBucket()): RunContext {
  return fixtureContext({ bucket, fetcher, now: NOW });
}

/** The adapter's summaries of a window; the adapter reads them. */
function summariesOf(
  adapter: StateMoneyAdapter,
  ctx: RunContext,
  w: StateWindow,
): AsyncIterable<StateSummaryRow> {
  if (adapter.summaries === undefined) {
    throw new Error('the adapter reads no summaries');
  }
  return adapter.summaries(ctx, w);
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

function window(
  filerIds: readonly string[],
  rule: StateWindow['rule'] = 'two_year_dated',
  cycle = CYCLE,
): StateWindow {
  return {
    rule,
    cycle,
    from: `${String(cycle - 1)}-01-01`,
    to: `${String(cycle)}-12-31`,
    chamber: null,
    filerIds: [...filerIds].sort(),
  };
}

function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsOf);
  return [];
}

function savedFilers(): SfFiler[] {
  return parseFilerRows(fixtureRows('committees.json'), parseActiveRows(fixtureRows('active.json')))
    .filers;
}

function filerById(filerId: string): SfFiler {
  const found = savedFilers().find((filer) => filer.filerId === filerId);
  if (found === undefined) {
    throw new Error('committees.json holds no such filer');
  }
  return found;
}

/** The committee-to-filer map of the saved filers. */
function savedFilerOf(): (committeeId: string) => string | null {
  const byCommittee = new Map(
    savedFilers().flatMap((filer) => filer.committeeIds.map((id) => [id, filer.filerId] as const)),
  );
  return (committeeId) => byCommittee.get(committeeId) ?? null;
}

/** A contribution row of the saved files: A or C, above zero, no transfer and no memo entry. */
function kept(row: Row, amountColumn: string): boolean {
  return (
    row['transaction_type'] !== SF_TRANSFER_TYPE &&
    row['memo_code'] !== true &&
    parseCents(str(row, amountColumn)) > 0 &&
    (row['positive'] === undefined || row['positive'] === true)
  );
}

/** The expected cents of each filer: its committees' saved contribution rows and sums. */
function expectedCents(): Map<string, number> {
  const filerOf = savedFilerOf();
  const out = new Map<string, number>();
  const add = (rows: readonly Row[], amountColumn: string): void => {
    for (const row of rows) {
      const filerId = filerOf(str(row, 'filer_nid'));
      if (filerId === null || !kept(row, amountColumn)) continue;
      out.set(filerId, (out.get(filerId) ?? 0) + parseCents(str(row, amountColumn)));
    }
  };
  add(fixtureRows('named.json'), 'transaction_amount_1');
  add(fixtureRows('sums.json'), 'amount_sum');
  return out;
}

function namesOf(filer: StateFiler): { first: string; last: string } {
  const [last = '', first = ''] = filer.candidateName.split(',').map((part) => part.trim());
  return { first, last };
}

function localPerson(
  key: string,
  filer: StateFiler,
  extra: Partial<StatePerson> = {},
): StatePerson {
  const { first, last } = namesOf(filer);
  const office = sfLocalOfficeOf(filer.officeText);
  return {
    personKey: key,
    role: 'officeholder',
    name: `${first} ${last}`,
    firstName: first,
    lastName: last,
    officeKey: `zz-town-fixture-${office?.officeTypeId ?? 'office'}`,
    chamber: null,
    officeTypeId: office?.officeTypeId ?? 'city-council',
    district: null,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    jurisdictionKey: CITY.source_key,
    localDistrict:
      office?.district === null || office === null ? null : `district-${office.district}`,
    ...extra,
  };
}

function propose(
  persons: readonly StatePerson[],
  filers: readonly StateFiler[],
  jurisdictions: readonly JurisdictionName[] = [CITY],
  profile = caSfethicsProfile,
): ReturnType<typeof proposeLinks> {
  return proposeLinks({
    persons,
    filers,
    profile,
    rule: 'two_year_dated',
    pairs: NO_PAIRS,
    today: TODAY,
    jurisdictions,
  });
}

async function runSaved(files: Files = {}, classifier = recordingClassifier()) {
  const fetcher = fakeFetcher([metadataRoute(), dataRoute(files)]);
  const adapter = createCaSfethicsAdapter({ recordedFields: RECORDED, classifier });
  const ctx = context(fetcher);
  const listed = await collect(adapter.filers(ctx));
  const w = window(listed.map((f) => f.filerId));
  const rows = await collect(adapter.contributions(ctx, w));
  const summaries = await collect(summariesOf(adapter, ctx, w));
  return { adapter, fetcher, listed, rows, summaries, window: w, classifier };
}

// ---------------------------------------------------------------------------------------------

describe('the ca-sfethics parsers', () => {
  it('addresses, phones and emails are dropped at parse', () => {
    const contact = {
      transaction_first_name: 'Fixture',
      transaction_city: 'Testville',
      transaction_zip: '00000',
      transaction_description: '123 Fixture St',
      phone: '555-0100',
      email: 'fixture@example.test',
    };
    const named = fixtureRows('named.json').map((row) => ({ ...row, ...contact }));
    const sums = fixtureRows('sums.json').map((row) => ({ ...row, ...contact }));
    const input = JSON.stringify([...named, ...sums]);
    for (const value of CONTACT_VALUES) {
      expect(input).toContain(value);
    }
    const parsed = [parseNamedRows(named, savedFilerOf()), parseSumRows(sums, savedFilerOf())];
    expect(parsed[0]?.named.length).toBeGreaterThan(0);
    expect(parsed[1]?.parts.length).toBeGreaterThan(0);
    for (const text of stringsOf(parsed.map((p) => ({ named: p.named, parts: p.parts })))) {
      for (const value of CONTACT_VALUES) {
        expect(text).not.toContain(value);
      }
      expect(looksPersonal(text), text).toBe(false);
    }
  });

  it("an individual's rows leave the adapter only as one total per filer and class, with no name", async () => {
    const classifier = recordingClassifier({ 'Fixture Employer 1': 'fixture-code' });
    const { rows, adapter } = await runSaved({}, classifier);
    const individual = rows.filter((row) => row.contributorClass === 'IND');
    expect(individual.length).toBeGreaterThan(0);
    const keys = individual.map((row) => `${row.filerId}|${row.industryKey ?? ''}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const row of individual) {
      expect(row.organisationName).toBeNull();
      expect(row.contributorsCapped).toBeNull();
    }
    // The classified employer's dollars are their own total, with the classifier's code.
    const coded = individual.filter((row) => row.industryKey === 'fixture-code');
    expect(coded.map((row) => row.filerId)).toEqual([SAFAI]);
    const sums = fixtureRows('sums.json');
    const codedCents = sums
      .filter((row) => row['transaction_employer'] === 'Fixture Employer 1')
      .reduce((total, row) => total + parseCents(str(row, 'amount_sum')), 0);
    expect(coded[0]?.amountCents).toBe(codedCents);
    // The classifier saw employers and occupations only, never a name, and hashed nobody.
    const texts = classifier.texts.filter((text) => text.kind === 'individual');
    expect(texts.length).toBe(
      sums.filter((row) => row['entity_code'] === 'IND' && kept(row, 'amount_sum')).length,
    );
    expect(classifier.hashes()).toBe(0);
    expect(adapter.report().categoryCents.rule).toBe(codedCents);
  });

  it("every class in the capture's codes file is in the profile", async () => {
    const codes = fixtureRows('codes.json');
    expect(codes.length).toBeGreaterThan(0);
    for (const row of codes) {
      const code = typeof row['entity_code'] === 'string' ? row['entity_code'] : '';
      expect(Object.hasOwn(caSfethicsProfile.classes, code), code).toBe(true);
    }
    expect(caSfethicsProfile.classes).toEqual({
      IND: 'individual',
      COM: 'organisation',
      OTH: 'organisation',
      SCC: 'organisation',
      PTY: 'party_caucus',
      '': 'unclassified',
    });
    const { rows } = await runSaved();
    expect(classify(rows, caSfethicsProfile).unknownClasses).toEqual([]);
  });

  it('transfers in, returned contributions, memo entries and zeros add nothing, each counted', () => {
    const [row] = fixtureRows('named.json');
    const parsed = parseNamedRows(
      [
        row,
        { ...row, transaction_type: SF_TRANSFER_TYPE },
        { ...row, transaction_amount_1: '-500.0', transaction_type: 'R' },
        { ...row, memo_code: true },
        { ...row, transaction_amount_1: '0.0' },
      ],
      savedFilerOf(),
    );
    expect(parsed.named.length).toBe(1);
    expect(parsed.dropped).toEqual({ transfer: 1, refund: 1, memo: 1, zero_amount: 1 });
    const refunds = fixtureRows('sums.json').filter((sum) => sum['positive'] === false);
    expect(refunds.length).toBeGreaterThan(0);
    const sums = parseSumRows(refunds, savedFilerOf());
    expect(sums.parts).toEqual([]);
    expect(sums.dropped['refund']).toBe(
      refunds.reduce((total, sum) => total + Number(str(sum, 'row_count')), 0),
    );
  });

  it("a transfer, a return or an unreadable row withholds its filer's summary; a memo entry does not", () => {
    const [row] = fixtureRows('named.json');
    const filerOf = savedFilerOf();
    const filerId = filerOf(str(row, 'filer_nid'));
    for (const change of [
      { transaction_type: SF_TRANSFER_TYPE },
      { transaction_amount_1: '-25.0' },
      { transaction_date: 'not a date' },
      { filing_id_number: null },
    ]) {
      expect([...parseNamedRows([{ ...row, ...change }], filerOf).withheld]).toEqual([filerId]);
    }
    expect([...parseNamedRows([{ ...row, memo_code: true }], filerOf).withheld]).toEqual([]);
    const [sum] = fixtureRows('sums.json');
    expect([...parseSumRows([{ ...sum, last_date: null }], filerOf).withheld]).toEqual([
      filerOf(str(sum, 'filer_nid')),
    ]);
  });

  it('non-monetary contributions count in the total (in kind)', () => {
    const [row] = fixtureRows('named.json');
    const parsed = parseNamedRows([{ ...row, form_type: 'C' }], savedFilerOf());
    expect(parsed.named.map((named) => named.amountCents)).toEqual([
      parseCents(str(row, 'transaction_amount_1')),
    ]);
    // Another schedule is not a contribution.
    expect(parseNamedRows([{ ...row, form_type: 'B1' }], savedFilerOf()).dropped).toEqual({
      schedule_other: 1,
    });
  });

  it("a non-individual name with a person's shape or contact details is withheld and never classified", () => {
    const [row] = fixtureRows('named.json');
    const classifier = recordingClassifier();
    const parsed = parseNamedRows(
      [
        { ...row, transaction_last_name: 'Fixture, Person' },
        { ...row, transaction_last_name: '123 Fixture St' },
        row,
      ],
      savedFilerOf(),
      { classifier },
    );
    expect(parsed.named.map((named) => named.organisationName)).toEqual([
      null,
      null,
      str(row, 'transaction_last_name'),
    ]);
    expect(parsed.dropped['organisation_name_withheld']).toBe(2);
    expect(classifier.texts).toEqual([
      { kind: 'organisation', name: str(row, 'transaction_last_name'), connectedOrg: null },
    ]);
  });

  it('a sum or an amount that is not whole cents fails amount_format', () => {
    const [row] = fixtureRows('named.json');
    expect(() =>
      parseNamedRows([{ ...row, transaction_amount_1: '12.345' }], savedFilerOf()),
    ).toThrow(CaSfethicsError);
    const [sum] = fixtureRows('sums.json');
    expect(() => parseSumRows([{ ...sum, amount_sum: '1.001' }], savedFilerOf())).toThrow(
      CaSfethicsError,
    );
  });

  it('each filing counts once: the dataset holds a filing at its current version', async () => {
    expect(caSfethicsProfile.duplicateRule).toBe('none');
    const { rows, adapter } = await runSaved();
    const totals = new Map<string, number>();
    for (const row of rows)
      totals.set(row.filerId, (totals.get(row.filerId) ?? 0) + row.amountCents);
    expect([...totals].sort()).toEqual([...expectedCents()].sort());
    expect(adapter.report().duplicatesRemoved).toBe(0);
  });
});

describe('the ca-sfethics summaries and the totals check', () => {
  it('summaries yield the monetary and non-monetary lines, not loans, with the unitemised lines', () => {
    const rows = fixtureRows('summaries.json');
    const withLoans = rows.map((row) => ({
      ...row,
      line_2_col_a: '999999.0',
      line_5_col_a: '1.0',
    }));
    const parsed = parseSummaryRows(withLoans, savedFilerOf(), new Set());
    expect(parsed.rows.length).toBe(rows.length);
    for (const row of parsed.rows) {
      const saved = rows.find((r) => r['filing_id_number'] === row.reportId);
      expect(row.contributionsCents).toBe(
        parseCents(str(saved, 'line_1_col_a')) + parseCents(str(saved, 'line_4_col_a')),
      );
      expect(row.unitemisedCents).toBe(
        parseCents(str(saved, 'schedulea_line_2')) + parseCents(str(saved, 'schedulec_line_2')),
      );
      expect(row.periodTo).toBe(str(saved, 'end_date').slice(0, 10));
    }
  });

  it("a filer with a dropped return gets no summary, and an unreadable summary withholds the filer's others", async () => {
    // The saved sums hold a returned contribution of the supervisor committee of 2020.
    const { summaries, adapter } = await runSaved();
    expect(summaries.map((row) => row.filerId)).not.toContain(PESKIN_SUPERVISOR);
    expect(summaries.every((row) => row.filerId === SAFAI)).toBe(true);
    expect(summaries.length).toBeGreaterThan(0);
    expect(adapter.report().rowsDropped).toContainEqual({
      reason: 'summary_withheld',
      count: fixtureRows('summaries.json').filter(
        (row) => row['filer_nid'] === PESKIN_SUPERVISOR_2020,
      ).length,
    });
    const rows = fixtureRows('summaries.json');
    const broken = rows.map((row, i) =>
      i === 0 ? { ...row, line_1_col_a: 'not an amount' } : row,
    );
    const parsed = parseSummaryRows(broken, savedFilerOf(), new Set());
    const brokenFiler = savedFilerOf()(str(rows[0], 'filer_nid'));
    expect(parsed.rows.some((row) => row.filerId === brokenFiler)).toBe(false);
  });

  it('a run with summaries stores agrees for matching fixture totals and conflict for a fixture whose summary is 1% higher', async () => {
    const check = async (bump: number) => {
      // The districted supervisor's saved rows are every row of its two years.
      const summaries = fixtureRows('summaries.json');
      const last = summaries.findLast((row) => row['filer_nid'] === SAFAI);
      const bumped = summaries.map((row) =>
        row === last
          ? {
              ...row,
              line_1_col_a: ((parseCents(str(row, 'line_1_col_a')) + bump) / 100).toFixed(2),
            }
          : row,
      );
      const {
        rows,
        summaries: read,
        window: w,
      } = await runSaved({
        summaries: JSON.stringify(bumped),
      });
      const classified = classify(rows, caSfethicsProfile).rows;
      const totals = personTotals([SAFAI], w, classified);
      const second = secondSourceSum([SAFAI], w, latestSummaries(read));
      return {
        total: totals.totalCents ?? 0,
        fields: totalsCheckFields(
          totals.totalCents,
          second === null ? null : { cents: second.cents, url: testScope.state_site_url },
        ),
      };
    };
    const agreeing = await check(0);
    expect(agreeing.total).toBe(expectedCents().get(SAFAI));
    expect(agreeing.fields).toEqual({
      second_source_cents: agreeing.total,
      second_source_url: testScope.state_site_url,
      totals_agreement: 'agrees',
    });
    const onePercent = Math.ceil(agreeing.total / 100);
    expect((await check(onePercent)).fields).toEqual({
      second_source_cents: agreeing.total + onePercent,
      second_source_url: testScope.state_site_url,
      totals_agreement: 'conflict',
    });
  });
});

describe('the ca-sfethics filers and queries', () => {
  it("a candidate's committees for one office are one filer, and another office is another filer", () => {
    const filers = savedFilers();
    expect(filers.map((filer) => [filer.filerId, filer.committeeIds])).toEqual([
      [SAFAI, [SAFAI]],
      [PESKIN_SUPERVISOR, [PESKIN_SUPERVISOR, PESKIN_SUPERVISOR_2020]],
      [PESKIN_MAYOR, [PESKIN_MAYOR]],
    ]);
    // The office text is the committee name with most contribution rows.
    expect(filerById(PESKIN_SUPERVISOR).officeText).toBe('Aaron Peskin for Supervisor 2020');
    for (const filer of filers) {
      // No election the dataset vouches for: the window is dated.
      expect(filer.electionYear).toBeNull();
      expect(filer.jurisdictionText).toBeNull();
      expect(caSfethicsProfile.chamberOf(filer.officeText)).toBeNull();
    }
    expect(filerById(SAFAI).district).toBe('11');
    expect(filerById(PESKIN_SUPERVISOR).district).toBeNull();
  });

  it('a filer whose office text names no covered office type is not listed and is counted', () => {
    const parsed = parseFilerRows(
      fixtureRows('committees.json'),
      parseActiveRows(fixtureRows('active.json')),
    );
    expect(parsed.filers.flatMap((filer) => filer.committeeIds)).not.toContain(PARTY_COMMITTEE);
    expect(parsed.dropped).toEqual({ office_not_covered: 1 });
  });

  it('a committee with no contribution since the floor, or with no candidate or id, is not listed', () => {
    const rows = fixtureRows('committees.json');
    const active = parseActiveRows(fixtureRows('active.json'));
    active.delete(SAFAI);
    const mayor = rows.find((row) => row['filer_nid'] === PESKIN_MAYOR);
    const parsed = parseFilerRows(
      [
        ...rows.filter((row) => row !== mayor),
        { ...mayor, candidate_name: null },
        { ...mayor, filer_nid: 'x1' },
      ],
      active,
    );
    expect(parsed.filers.map((filer) => filer.filerId)).not.toContain(SAFAI);
    expect(parsed.filers.map((filer) => filer.filerId)).not.toContain(PESKIN_MAYOR);
    expect(parsed.dropped['filer_inactive']).toBe(1);
    expect(parsed.dropped['filer_invalid']).toBe(1);
    expect(parsed.dropped['filer_id_missing']).toBe(1);
  });

  it("the live queries select no individual's name", async () => {
    const { fetcher } = await runSaved();
    const data = fetcher.urls.filter((url) => url.startsWith(SF_CF));
    expect(data.length).toBeGreaterThan(2);
    for (const url of data) {
      const params = new URL(url).searchParams;
      const selected = ['$select', '$group', '$order']
        .map((key) => params.get(key) ?? '')
        .join(' ')
        .split(/[^a-z0-9_]+/u);
      const where = params.get('$where') ?? '';
      expect(selected).not.toContain('transaction_first_name');
      for (const column of NEVER_READ) {
        expect(selected).not.toContain(column);
      }
      // The last-name column is read only where no individual's row can answer.
      if (selected.includes('transaction_last_name')) {
        expect(where).toContain("entity_code in('COM','OTH','PTY','SCC')");
        expect(where).toContain('transaction_first_name IS NULL');
        expect(where).not.toContain(' OR ');
      }
      expect(where).toContain("filer_type='Candidate or Officeholder'");
    }
    for (const column of NEVER_READ.filter((name) => name !== 'transaction_first_name')) {
      expect(SF_COLUMNS[SF_CF_ID]).not.toContain(column);
    }
  });

  it('a page of exactly 50,000 rows asks for the next page with $offset and the same $order', async () => {
    const [row] = fixtureRows('committees.json');
    const full = JSON.stringify(Array.from({ length: SOCRATA_PAGE_ROWS }, () => row));
    let calls = 0;
    const paged: Route = (url) => {
      if (`${url.origin}${url.pathname}` !== SF_FILERS) return null;
      calls += 1;
      return { body: url.searchParams.get('$offset') === '0' ? full : '[]' };
    };
    const fetcher = fakeFetcher([metadataRoute(), paged, dataRoute()]);
    const adapter = createCaSfethicsAdapter({ recordedFields: RECORDED });
    await collect(adapter.filers(context(fetcher)));
    expect(calls).toBe(2);
    const filerUrls = fetcher.urls.filter((url) => url.startsWith(SF_FILERS));
    const second = new URL(filerUrls[1] ?? '');
    expect(second.searchParams.get('$offset')).toBe(String(SOCRATA_PAGE_ROWS));
    expect(second.searchParams.get('$order')).toBe(
      new URL(filerUrls[0] ?? '').searchParams.get('$order'),
    );
  });

  it('a selected column missing from the header fails with CaSfethicsFieldsChanged', async () => {
    const missing = metadataColumns('metadata-cf.json').filter(
      (column) => column !== 'entity_code',
    );
    const adapter = createCaSfethicsAdapter({ recordedFields: RECORDED });
    const ctx = context(fakeFetcher([metadataRoute({ 'pitq-e56w': missing }), dataRoute()]));
    await expect(collect(adapter.filers(ctx))).rejects.toThrow(CaSfethicsFieldsChanged);
    // A column the recorded field list leaves out fails the same way.
    const unrecorded = createCaSfethicsAdapter({
      recordedFields: async () => ({ ...(await RECORDED()), '9ggq-m8hp': ['filer_nid'] }),
    });
    await expect(
      collect(unrecorded.filers(context(fakeFetcher([metadataRoute(), dataRoute()])))),
    ).rejects.toThrow(CaSfethicsFieldsChanged);
  });

  it("a latest_campaign window is refused, and a window past the run's year reads nothing", async () => {
    const fetcher = fakeFetcher([metadataRoute(), dataRoute()]);
    const adapter = createCaSfethicsAdapter({ recordedFields: RECORDED });
    const ctx = context(fetcher);
    const listed = await collect(adapter.filers(ctx));
    const ids = listed.map((f) => f.filerId);
    await expect(
      collect(adapter.contributions(ctx, window(ids, 'latest_campaign'))),
    ).rejects.toThrow(CaSfethicsError);
    const before = fetcher.urls.length;
    expect(await collect(adapter.contributions(ctx, window(ids, 'two_year_dated', 2028)))).toEqual(
      [],
    );
    expect(await collect(summariesOf(adapter, ctx, window(ids, 'two_year_dated', 2028)))).toEqual(
      [],
    );
    expect(fetcher.urls.length).toBe(before);
  });

  it('the adapter writes nothing to the bucket and never calls fetch()', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher([
      metadataRoute(),
      dataRoute({ lastModified: 'Sat, 19 Dec 2026 08:20:29 GMT' }),
    ]);
    const adapter = createCaSfethicsAdapter({ recordedFields: RECORDED });
    const ctx = context(fetcher, bucket);
    const listed = await collect(adapter.filers(ctx));
    const w = window(listed.map((f) => f.filerId));
    await collect(adapter.contributions(ctx, w));
    await collect(summariesOf(adapter, ctx, w));
    expect(bucket.keys()).toEqual([]);
    expect(fetcher.fetchCalls).toBe(0);
    expect(fetcher.downloadCalls).toBe(0);
    const report = adapter.report();
    expect(report.datasets).toEqual({
      'ca-sfethics-cf': { edition: '2026-12-19', downloaded_on: TODAY, source_url: SF_CF },
      'ca-sfethics-cf-summary': {
        edition: '2026-12-19',
        downloaded_on: TODAY,
        source_url: SF_SUMMARY,
      },
      'ca-sfethics-filers': { edition: '2026-12-19', downloaded_on: TODAY, source_url: SF_FILERS },
    });
    expect(report.requests).toBe(fetcher.urls.length);
    expect(report.rowsRead).toBeGreaterThan(0);
  });
});

describe('the ca-sfethics offices and the join of local people', () => {
  it("a committee's name names its office, its jurisdiction and a supervisor's district", () => {
    const cases: readonly [string, ReturnType<typeof sfLocalOfficeOf>][] = [
      [
        'Fixture Person for Supervisor 2024',
        { officeTypeId: 'city-council', jurisdictionName: 'San Francisco city', district: null },
      ],
      [
        'Fixture for D4 Supervisor 2018',
        { officeTypeId: 'city-council', jurisdictionName: 'San Francisco city', district: '4' },
      ],
      [
        'Fixture for D-10 Supervisor 2018',
        { officeTypeId: 'city-council', jurisdictionName: 'San Francisco city', district: '10' },
      ],
      [
        'Fixture for Board of Supervisors District 6 2022',
        { officeTypeId: 'city-council', jurisdictionName: 'San Francisco city', district: '6' },
      ],
      [
        'Re-Elect Mayor Fixture Person 2024',
        { officeTypeId: 'mayor', jurisdictionName: 'San Francisco city', district: null },
      ],
      [
        'Supervisor Fixture Person for Mayor 2024',
        { officeTypeId: 'mayor', jurisdictionName: 'San Francisco city', district: null },
      ],
      [
        'Fixture Person for District Attorney 2019',
        {
          officeTypeId: 'district-attorney',
          jurisdictionName: 'San Francisco city',
          district: null,
        },
      ],
      [
        'Fixture Person 4 Public Defender 2022',
        {
          officeTypeId: 'county-row-other',
          jurisdictionName: 'San Francisco city',
          district: null,
        },
      ],
      [
        'Fixture Person for Board of Education 2018',
        {
          officeTypeId: 'school-board',
          jurisdictionName: 'San Francisco Unified School District',
          district: null,
        },
      ],
      [
        'Fixture Person for Community College Board 2022',
        {
          officeTypeId: 'community-college-board',
          jurisdictionName: 'City College of San Francisco',
          district: null,
        },
      ],
      ['SUPERVISOR FIXTURE PERSON FOR DEMOCRATIC COUNTY CENTRAL COMMITTEE 2020', null],
      ['Fixture Person for SF DCCC 2024', null],
      ['Fixture Person Legal Defense Fund', null],
      ['Fixture Person for Assembly 2024', null],
      ['Fixture Person for Supervisor and Mayor', null],
    ];
    for (const [name, office] of cases) {
      expect(sfLocalOfficeOf(name), name).toEqual(office);
    }
  });

  it('a local filer resolves to its jurisdiction and office type', () => {
    const safai = filerById(SAFAI);
    const mayor = filerById(PESKIN_MAYOR);
    expect(sfLocalOfficeOf(safai.officeText)).toEqual({
      officeTypeId: 'city-council',
      jurisdictionName: 'San Francisco city',
      district: '11',
    });
    const supervisor = localPerson('roster:zz-town:fixture-1', safai);
    const mayorPerson = localPerson('roster:zz-town:fixture-2', mayor);
    const { proposals } = propose([supervisor, mayorPerson], savedFilers());
    expect(proposals.map((p) => [p.personKey, p.filerId, p.tier, p.outcome])).toEqual(
      expect.arrayContaining([
        [supervisor.personKey, SAFAI, 'jurisdiction_office_full_name', 'proposed'],
        [mayorPerson.personKey, PESKIN_MAYOR, 'jurisdiction_office_full_name', 'proposed'],
      ]),
    );
    // A dated filer of a seat held is proposed for every two-year period since the floor.
    expect(new Set(proposals.map((p) => p.filerId))).toEqual(new Set([SAFAI, PESKIN_MAYOR]));
  });

  it('a filer whose jurisdiction name matches two jurisdictions is not linked', () => {
    const person = localPerson('roster:zz-town:fixture-1', filerById(SAFAI));
    const onlyTier = { ...caSfethicsProfile, tiers: ['jurisdiction_office_full_name'] as const };
    expect(propose([person], savedFilers(), [CITY, COUNTY], onlyTier)).toEqual({
      proposals: [],
      noFiler: [person.personKey],
    });
    // The profile's own tiers then try the full name, a proposal the owner reviews.
    const { proposals } = propose([person], savedFilers(), [CITY, COUNTY]);
    expect([...new Set(proposals.map((p) => p.tier))]).toEqual(['full_name']);
  });

  it('a local person is linked only through jurisdiction_office_full_name or full_name', () => {
    const supervisor = filerById(PESKIN_SUPERVISOR);
    const person = localPerson('roster:zz-town:fixture-3', supervisor);
    const { proposals } = propose([person], savedFilers());
    expect(proposals.length).toBeGreaterThan(0);
    for (const proposal of proposals) {
      expect(['jurisdiction_office_full_name', 'full_name']).toContain(proposal.tier);
    }
    // The supervisor is the supervisor filer's on the office tier, never the mayor filer's.
    expect(new Set(proposals.map((p) => p.filerId))).toEqual(new Set([PESKIN_SUPERVISOR]));
    // Another seat's holder of the same name: the district disagrees, so only the name proposes.
    const elsewhere = localPerson('roster:zz-town:fixture-4', filerById(SAFAI), {
      localDistrict: 'district-3',
    });
    const other = propose([elsewhere], [filerById(SAFAI)]);
    expect([...new Set(other.proposals.map((p) => p.tier))]).toEqual(['full_name']);
  });

  it('a filer whose family name matches and whose given name does not is queued, not linked', () => {
    const safai = filerById(SAFAI);
    const someone = localPerson('roster:zz-town:fixture-5', safai, {
      firstName: 'Fixture',
      name: `Fixture ${namesOf(safai).last}`,
    });
    const { proposals, noFiler } = propose([someone], [safai]);
    expect(proposals).toEqual([]);
    expect(noFiler).toEqual([someone.personKey]);
    const used = usedLinks({
      state: FIXTURE_SCOPE,
      rule: 'two_year_dated',
      proposals,
      noFiler,
      entries: [],
      filers: new Map([[safai.filerId, safai]]),
    });
    expect(used.links).toEqual([]);
    expect(used.queue.map((entry) => [entry.kind, entry.personKey])).toEqual([
      ['state_no_filer', someone.personKey],
    ]);
  });
});

describe('the ca-sfethics receipts', () => {
  function links(filerIds: readonly string[]): UsedLink[] {
    return filerIds.map((filerId, i) => ({
      personKey: `roster:zz-town:fixture-${String(i + 1)}`,
      filerId,
      cycle: CYCLE,
      method: 'state_rule',
      reviewedOn: '2026-12-01',
      committeeName: 'Fixture Campaign',
    }));
  }

  it('an unreviewed spelling is never named', async () => {
    const { rows, window: w } = await runSaved();
    const classified = classify(rows, caSfethicsProfile).rows;
    const names = [
      ...new Set(
        classified
          .map((row) => row.organisationName)
          .filter((name): name is string => name !== null),
      ),
    ].sort();
    // Two spellings of one filer, reviewed as one donor, reach the row floor together.
    const ofFiler = classified.filter(
      (row) => row.filerId === PESKIN_SUPERVISOR && row.organisationName !== null,
    );
    const reviewed = [...new Set(ofFiler.map((row) => row.organisationName ?? ''))].slice(0, 2);
    expect(reviewed.length).toBe(2);
    const omitted = names.filter((name) => !reviewed.includes(name));
    expect(omitted.length).toBeGreaterThan(0);
    const donors = donorIndex({
      state: FIXTURE_SCOPE,
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: `state:${FIXTURE_SCOPE}:fixture-donor-1`,
          name: 'Fixture Donor 1',
          spellings: reviewed,
          decidedOn: '2026-12-01',
        },
      ],
    });
    const filerIds = [...new Set(classified.map((row) => row.filerId))].sort();
    const built = buildStateReceipts({
      state: FIXTURE_SCOPE,
      scopeEntry: testScope,
      profile: caSfethicsProfile,
      links: links(filerIds),
      windows: [{ ...w, filerIds }],
      rows: classified,
      spending: [],
      donors,
      today: TODAY,
      now: NOW.toISOString(),
    });
    const entities = new Set(donors.values());
    expect(built.receipts.length).toBeGreaterThan(0);
    expect(built.receipts.every((receipt) => entities.has(receipt.entity_key))).toBe(true);
    expect(built.unnamedOrgCents).toBeGreaterThan(0);
    const text = JSON.stringify(built);
    for (const name of omitted) {
      expect(text).not.toContain(name);
      expect(text).not.toContain(spellingKey(name));
    }
  });

  it("the report link is on a host of the scope's official_hosts", async () => {
    const { rows } = await runSaved();
    const first = rows[0];
    if (first === undefined) throw new Error('empty fixture');
    // No statement has a page on a host the scope lists: every row links to the search page.
    expect(caSfethicsProfile.reportUrl(first.reportId, first.filerId)).toBeNull();
    const link =
      caSfethicsProfile.reportUrl(first.reportId, first.filerId) ?? testScope.state_site_url;
    expect(hostAllowed(link, testScope.official_hosts)).toBe(true);
  });
});

describe('the ca-sfethics registry entry', () => {
  it('the entry, its id, its scope and its profile', () => {
    expect(caSfethicsEntry.id).toBe('ca-sfethics');
    expect(caSfethicsEntry.state).toBe('CA');
    expect(caSfethicsEntry.scope).toBe('CA-SF');
    expect(STATE_ADAPTER_ID_PATTERN.test(caSfethicsEntry.id)).toBe(true);
    const registry = [
      ...STATE_ADAPTERS.filter((entry) => entry.id !== caSfethicsEntry.id),
      caSfethicsEntry,
    ];
    expect(() => {
      assertAdapterRegistry(registry);
    }).not.toThrow();
    expect(stateAdapterFor('CA-SF', registry)).toBe(caSfethicsEntry);
    expect(stateAdapterFor('CA', registry)?.id).toBe('ca-calaccess');
    expect(caSfethicsEntry.profile).toBe(caSfethicsProfile);
    expect(caSfethicsProfile.datasets).toEqual([
      'ca-sfethics-cf',
      'ca-sfethics-cf-summary',
      'ca-sfethics-filers',
    ]);
    expect(caSfethicsProfile.tiers).toEqual(['jurisdiction_office_full_name', 'full_name']);
    expect(caSfethicsProfile.statewideOfficeOf?.('Mayor')).toBeNull();
    expect(caSfethicsEntry.create(unclassifiedStateClassifier())).not.toBe(
      caSfethicsEntry.create(unclassifiedStateClassifier()),
    );
  });

  it('every office a committee name can name is a local office type of data/office-types.yaml', () => {
    const local = loadLocalOfficeTypes(REPO_ROOT);
    for (const office of SF_OFFICE_PHRASES) {
      expect(local.has(office.officeTypeId), office.phrase).toBe(true);
    }
    for (const row of fixtureRows('committees.json')) {
      const office = sfLocalOfficeOf(str(row, 'filer_name'));
      if (office !== null) expect(local.has(office.officeTypeId)).toBe(true);
    }
  });

  it('every column the adapter names is in the fields list data/sources.yaml records for its dataset', async () => {
    const sources = await loadSources();
    const datasets: readonly [SfDatasetId, string, string][] = [
      [SF_CF_ID, 'ca-sfethics-cf', 'metadata-cf.json'],
      [SF_SUMMARY_ID, 'ca-sfethics-cf-summary', 'metadata-summary.json'],
      [SF_FILERS_ID, 'ca-sfethics-filers', 'metadata-filers.json'],
    ];
    for (const [datasetId, sourceId, metadataFile] of datasets) {
      const fields = sources.find((entry) => entry.id === sourceId)?.fields ?? null;
      expect(fields, sourceId).not.toBeNull();
      const recorded = new Set(fields ?? []);
      expect(SF_COLUMNS[datasetId].filter((column) => !recorded.has(column))).toEqual([]);
      const metadata = new Set(metadataColumns(metadataFile));
      expect(SF_COLUMNS[datasetId].filter((column) => !metadata.has(column))).toEqual([]);
    }
  });

  it("the scope's report dates parse and name their scope", () => {
    const files = loadStateReportDates(REPO_ROOT, ['CA-SF']);
    const file = files.get('CA-SF');
    expect(file?.state).toBe('CA-SF');
    expect(file?.dates.length).toBeGreaterThan(0);
  });

  it('every committed fixture under __fixtures__/ca-sf has a sidecar of the six allowed keys, and no zz- file is left', async () => {
    const names = readdirSync(FIXTURE_DIR).sort();
    expect(names.filter((name) => name.startsWith('zz-'))).toEqual([]);
    const files = names.filter((name) => !name.endsWith('.meta.json'));
    expect(names.filter((name) => name.endsWith('.meta.json')).sort()).toEqual(
      files.map((name) => `${name}.meta.json`).sort(),
    );
    const allowed = new Set([
      'url',
      'fetchedAt',
      'sha256',
      'contentType',
      'originalSha256',
      'transformations',
    ]);
    for (const name of files) {
      const path = join(FIXTURE_DIR, name);
      const raw = JSON.parse(readFileSync(`${path}.meta.json`, 'utf8')) as Record<string, unknown>;
      expect(Object.keys(raw).filter((key) => !allowed.has(key))).toEqual([]);
      expect(SidecarSchema.safeParse(raw).success).toBe(true);
      const { meta } = await readSavedSample(path);
      expect(meta.originalSha256 === undefined).toBe(meta.transformations === undefined);
      for (const entry of meta.transformations ?? []) {
        expect(entry.startsWith('cut to ') || entry.startsWith('redacted: '), entry).toBe(true);
      }
      const rows = JSON.parse(readFileSync(path, 'utf8')) as unknown;
      if (Array.isArray(rows) && name !== 'codes.json') {
        expect(rows.length, name).toBeLessThanOrEqual(20);
      }
    }
    // The sums carry no individual's own employer or occupation: only fixture values.
    for (const row of fixtureRows('sums.json')) {
      for (const column of ['transaction_employer', 'transaction_occupation']) {
        const value = row[column];
        if (value !== undefined)
          expect(typeof value === 'string' ? value : null).toMatch(
            /^Fixture (Employer|Occupation) \d+$/u,
          );
      }
    }
  });
});
