// The New York adapter (`ny-boe`, PIPE-money-state) on the saved data.ny.gov responses under
// __fixtures__/ny: the parsers, the queries it sends, the amendment rule, the join, the receipt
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
  ACTIVITY_SELECT,
  FILER_SELECT,
  NY_BOE_CF,
  NY_BOE_CF_FILERS,
  NY_BOE_METADATA,
  NY_COLUMNS,
  NY_LISTED_OFFICE_TEXTS,
  NY_PURPOSE_CLASSES,
  NY_STATEWIDE_OFFICE_TEXTS,
  NY_TEXT_COLUMNS,
  NyBoeError,
  NyFieldsChanged,
  ORG_SELECT,
  REPORT_SELECT,
  SOCRATA_PAGE_ROWS,
  SPENDING_SELECT,
  createNyBoeAdapter,
  nyBoeEntry,
  nyBoeProfile,
  nyClassOf,
  nyReportId,
  parseContributionPage,
  parseExpenditurePage,
  parseFilerRows,
  parseIndividualSums,
  parseReportCounts,
  parseSpendingReportCounts,
  sumSelect,
} from '../../sources/states/ny-boe.ts';
import type { NyTextColumns, RecordedFields } from '../../sources/states/ny-boe.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample, SidecarSchema } from '../../testing/saved-sample.ts';
import { parseCents } from '../amounts.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import { STATE_ADAPTERS, assertAdapterRegistry } from './adapters.ts';
import type { StatePerson } from './inputs.ts';
import { filerNameVariants, proposeLinks, usedLinks } from './join.ts';
import type { UsedLink } from './join.ts';
import { buildStateReceipts, classify, donorIndex, spellingKey } from './rows.ts';
import { NO_PURPOSE_MAP, buildStateSpendingLines } from './spending.ts';
import { unclassifiedStateClassifier } from './rows-individuals.ts';
import { STATE_ADAPTER_ID_PATTERN } from './types.ts';
import type { StateFiler, StateScopeEntry, StateWindow } from './types.ts';

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'ny');
const NOW = new Date('2026-12-20T12:00:00.000Z');
const TODAY = '2026-12-20';
const CYCLE = 2024;
const NO_PAIRS: ReadonlySet<string> = new Set();
const CONTACT_VALUES = ['123 Fixture St', 'Testville', '00000', '555-0100', 'fixture@example.test'];

/** A scope built here: the adapter's links are read against it, never data/funding/scopes.yaml. */
const testScope: StateScopeEntry = {
  scope: 'NY',
  topic_lines_live: false,
  window_rule: 'two_year_dated',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/search',
};

type Row = Record<string, unknown>;

function fixtureText(name: string): string {
  return readFileSync(join(FIXTURE_DIR, name), 'utf8');
}

function fixtureRows(name: string): Row[] {
  return JSON.parse(fixtureText(name)) as Row[];
}

function metadataColumns(name: 'metadata-cf.json' | 'metadata-filers.json'): string[] {
  return (JSON.parse(fixtureText(name)) as { columns: string[] }).columns;
}

function str(row: Row | undefined, key: string): string {
  const value = row?.[key];
  if (typeof value !== 'string') {
    throw new Error(`the fixture row has no ${key}`);
  }
  return value;
}

function opt(row: Row, key: string): string | null {
  const value = row[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** The profile's class of a saved row, by its filed schedule and type. */
function classOfRow(row: Row): string {
  return nyClassOf(str(row, 'filing_sched_abbrev'), opt(row, 'cntrbr_type_desc'));
}

function isOrganisationRow(row: Row): boolean {
  const category = nyBoeProfile.classes[classOfRow(row)];
  return category === 'organisation' || category === 'party_caucus';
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

const NO_TEXT: NyTextColumns = { employer: null, occupation: null };
const SELECT_FILERS = FILER_SELECT.join(',');
const SELECT_ACTIVITY = ACTIVITY_SELECT.join(',');
const SELECT_REPORTS = REPORT_SELECT.join(',');
const SELECT_ORG = ORG_SELECT.join(',');
const SELECT_SUMS = sumSelect(NY_TEXT_COLUMNS).join(',');
const SELECT_SUMS_NO_TEXT = sumSelect(NO_TEXT).join(',');

function select(url: URL): string | null {
  return url.searchParams.get('$select');
}

function base(url: URL): string {
  return `${url.origin}${url.pathname}`;
}

function metadataRoute(overrides: { cf?: string[]; filers?: string[] } = {}): Route {
  return (url) => {
    const columns =
      url.href === NY_BOE_METADATA('e9ss-239a')
        ? (overrides.cf ?? metadataColumns('metadata-cf.json'))
        : url.href === NY_BOE_METADATA('7x2g-h32p')
          ? (overrides.filers ?? metadataColumns('metadata-filers.json'))
          : null;
    return columns === null
      ? null
      : { body: JSON.stringify({ columns: columns.map((fieldName) => ({ fieldName })) }) };
  };
}

/** The data queries, each answered by one saved file. */
function dataRoute(
  files: {
    filers?: string;
    activity?: string;
    reports?: string;
    org?: string;
    sums?: string;
    lastModified?: string;
  } = {},
): Route {
  const bySelect: Readonly<Record<string, string>> = {
    [SELECT_FILERS]: files.filers ?? fixtureText('filers.json'),
    [SELECT_ACTIVITY]: files.activity ?? fixtureText('activity.json'),
    [SELECT_REPORTS]: files.reports ?? fixtureText('reports.json'),
    [SELECT_ORG]: files.org ?? fixtureText('contributions-org.json'),
    [SELECT_SUMS]: files.sums ?? fixtureText('individual-sums.json'),
    [SELECT_SUMS_NO_TEXT]: files.sums ?? fixtureText('individual-sums.json'),
  };
  return (url) => {
    const chosen = bySelect[select(url) ?? ''];
    return chosen === undefined ? null : { body: chosen, lastModified: files.lastModified ?? null };
  };
}

/** The fixture metadata as the recorded field lists. */
const RECORDED: () => Promise<RecordedFields> = () =>
  Promise.resolve({
    'ny-boe-cf': metadataColumns('metadata-cf.json'),
    'ny-boe-cf-filers': metadataColumns('metadata-filers.json'),
  });

function context(fetcher: Fetcher, bucket: MemoryBucket = createMemoryBucket()): RunContext {
  return fixtureContext({ bucket, fetcher, now: NOW });
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

function window(
  filerIds: readonly string[],
  rule: StateWindow['rule'] = 'two_year_dated',
): StateWindow {
  return {
    rule,
    cycle: CYCLE,
    from: `${String(CYCLE - 1)}-01-01`,
    to: `${String(CYCLE)}-12-31`,
    chamber: null,
    filerIds: [...filerIds].sort(),
  };
}

function filersOf(rows: readonly Row[]): string[] {
  return [...new Set(rows.map((row) => str(row, 'filer_id')))].sort();
}

function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsOf);
  return [];
}

function person(
  extra: Partial<StatePerson> & Pick<StatePerson, 'firstName' | 'lastName'>,
): StatePerson {
  return {
    personKey: 'openstates:ocd-person/fixture-ny-1',
    role: 'officeholder',
    name: `${extra.firstName ?? ''} ${extra.lastName ?? ''}`,
    officeKey: 'ny-senate-fixture',
    chamber: 'senate',
    district: null,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    ...extra,
  };
}

function filerWhere(test: (filer: StateFiler) => boolean): StateFiler {
  const found = parseFilerRows(fixtureRows('filers.json')).filers.find(test);
  if (found === undefined) {
    throw new Error('filers.json holds no such filer');
  }
  return found;
}

// ---------------------------------------------------------------------------------------------

describe('the ny-boe parsers', () => {
  it('addresses, phones and emails are dropped at parse', () => {
    const full = fixtureRows('contributions-full.json');
    // The saved rows carry no phone or email; one row gets both, as a filing can.
    const withContact = { ...full[0], flng_ent_email: 'fixture@example.test', phone: '555-0100' };
    const input = JSON.stringify([full, withContact]);
    for (const value of CONTACT_VALUES) {
      expect(input).toContain(value);
    }
    const parsed = parseContributionPage([...full, withContact]);
    expect(parsed.named.length + parsed.individuals.length).toBe(full.length + 1);
    expect(parsed.named.length).toBeGreaterThan(0);
    expect(parsed.individuals.length).toBeGreaterThan(0);
    for (const text of stringsOf([parsed.named, parsed.individuals])) {
      for (const value of CONTACT_VALUES) {
        expect(text).not.toContain(value);
      }
      expect(looksPersonal(text), text).toBe(false);
    }
  });

  it("an individual's rows leave the adapter only as one total per filer and class, with no name", async () => {
    const full = fixtureRows('contributions-full.json');
    const sums = fixtureRows('individual-sums.json');
    const keyOf = (row: Row): string => `${str(row, 'filer_id')}|${classOfRow(row)}`;
    const expected = new Map<string, number>();
    for (const row of full) {
      if (isOrganisationRow(row)) continue;
      expected.set(keyOf(row), (expected.get(keyOf(row)) ?? 0) + parseCents(str(row, 'org_amt')));
    }
    expect(expected.size).toBeGreaterThan(0);
    for (const sum of sums) {
      expected.set(
        keyOf(sum),
        (expected.get(keyOf(sum)) ?? 0) + parseCents(str(sum, 'amount_sum')),
      );
    }
    // The full rows stand for the named query's answer: their individuals become parts of a total.
    const fetcher = fakeFetcher([
      metadataRoute(),
      dataRoute({ org: fixtureText('contributions-full.json') }),
    ]);
    const adapter = createNyBoeAdapter({ recordedFields: RECORDED });
    const rows = await collect(
      adapter.contributions(context(fetcher), window(filersOf([...full, ...sums]))),
    );
    const totals = rows.filter((row) => {
      const category = nyBoeProfile.classes[row.contributorClass];
      return category === 'individual' || category === 'self';
    });
    expect(totals.every((row) => row.organisationName === null)).toBe(true);
    expect(totals.every((row) => row.industryKey === null)).toBe(true);
    const keys = totals.map((row) => `${row.filerId}|${row.contributorClass}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(
      new Map(totals.map((row) => [`${row.filerId}|${row.contributorClass}`, row.amountCents])),
    ).toEqual(expected);
    expect(JSON.stringify(totals)).not.toContain('Fixture Person');
    expect(JSON.stringify(rows)).not.toContain('Fixture Person');
  });

  it("every class in the capture's codes file is in the profile", () => {
    const codes = fixtureRows('codes.json');
    expect(codes.length).toBeGreaterThan(0);
    for (const row of codes) {
      const key = classOfRow(row);
      expect(Object.hasOwn(nyBoeProfile.classes, key), key).toBe(true);
    }
    expect(nyBoeProfile.classes['A|Individual']).toBe('individual');
    expect(nyBoeProfile.classes['A|Candidate/Candidate Spouse']).toBe('self');
    expect(nyBoeProfile.classes['B|Corporation']).toBe('organisation');
    expect(nyBoeProfile.classes['C|Political Action Committee (PAC)']).toBe('organisation');
    expect(nyBoeProfile.classes['A|Unitemized']).toBe('individual');
    expect(nyBoeProfile.classes['C|Unitemized']).toBe('organisation');
    expect(nyBoeProfile.classes['A|']).toBe('individual');
    expect(nyBoeProfile.classes['C|']).toBe('organisation');
    expect(Object.hasOwn(nyBoeProfile.classes, 'A|Fixture Type')).toBe(false);
    expect(Object.hasOwn(nyBoeProfile.classes, 'E|Individual')).toBe(false);
  });

  it("a partnership row is an individual's or an organisation's by its filed code only", () => {
    const template = fixtureRows('contributions-org.json')[0];
    const row = (type: string | null, name: string): Row => {
      const out: Row = { ...template, filing_sched_abbrev: 'A', flng_ent_name: name };
      if (type === null) delete out['cntrbr_type_desc'];
      else out['cntrbr_type_desc'] = type;
      return out;
    };
    const parsed = parseContributionPage([
      // A partnership is named whatever its name looks like.
      row('Partnership including LLPs', 'Fixture Name'),
      // A row filed as an individual's is never named, even under a firm's name.
      row('Individual', 'FIXTURE PARTNERS LLP'),
      // So is a sole proprietor's.
      row('Sole Proprietorship', 'FIXTURE SERVICES LLC'),
    ]);
    expect(nyBoeProfile.classes['A|Partnership including LLPs']).toBe('organisation');
    expect(nyBoeProfile.classes['D|Partnership including LLPs']).toBe('organisation');
    expect(nyBoeProfile.classes['A|Sole Proprietorship']).toBe('individual');
    expect(parsed.named.map((r) => r.organisationName)).toEqual(['Fixture Name']);
    expect(parsed.named.map((r) => r.contributorClass)).toEqual(['A|Partnership including LLPs']);
    expect(parsed.individuals.map((p) => p.contributorClass)).toEqual([
      'A|Individual',
      'A|Sole Proprietorship',
    ]);
    expect(JSON.stringify(parsed.individuals)).not.toContain('FIXTURE');
  });

  it("a report's superseded amendment adds no row", async () => {
    const org = fixtureRows('contributions-org.json');
    const first = org[0];
    if (first === undefined) throw new Error('empty fixture');
    const reportKey = (row: Row): string =>
      `${str(row, 'filer_id')}|${str(row, 'election_year')}|${str(row, 'filing_abbrev')}`;
    const sameReport = org.filter((row) => reportKey(row) === reportKey(first));
    // The original of the first row's report, filed again before its amendment: every row N.
    const original = sameReport.map((row) => ({ ...row, r_amend: 'N', org_amt: '999999' }));
    const amended = sameReport.map((row) => ({ ...row, r_amend: 'Y' }));
    const others = org.filter((row) => reportKey(row) !== reportKey(first));
    const counts = [
      {
        filer_id: str(first, 'filer_id'),
        election_year: str(first, 'election_year'),
        filing_abbrev: str(first, 'filing_abbrev'),
        r_amend: 'N',
        filing_sched_abbrev: str(first, 'filing_sched_abbrev'),
        row_count: String(original.length),
      },
      {
        filer_id: str(first, 'filer_id'),
        election_year: str(first, 'election_year'),
        filing_abbrev: str(first, 'filing_abbrev'),
        r_amend: 'Y',
        filing_sched_abbrev: str(first, 'filing_sched_abbrev'),
        row_count: String(amended.length),
      },
    ];
    const facts = parseReportCounts(counts);
    expect([...facts.superseded]).toHaveLength(1);
    expect(facts.supersededRows).toBe(original.length);
    // The file as it usually is, one version per report, supersedes nothing.
    expect(parseReportCounts(fixtureRows('reports.json')).superseded.size).toBe(0);

    const fetcher = fakeFetcher([
      metadataRoute(),
      dataRoute({
        reports: JSON.stringify(counts),
        org: JSON.stringify([...original, ...amended, ...others]),
        sums: '[]',
      }),
    ]);
    const adapter = createNyBoeAdapter({ recordedFields: RECORDED });
    const rows = await collect(adapter.contributions(context(fetcher), window(filersOf(org))));
    const named = rows.filter((row) => row.organisationName !== null);
    expect(named).toHaveLength(amended.length + others.length);
    expect(rows.some((row) => row.amountCents === 99_999_900)).toBe(false);
    const report = adapter.report();
    expect(report.duplicatesRemoved).toBe(original.length);
    expect(report.rowsDropped).toContainEqual({
      reason: 'superseded_original',
      count: original.length,
    });
  });

  it('receipt rows that are not contributions are counted by their reason and never yielded', async () => {
    const reports = fixtureRows('reports.json');
    const expected = new Map<string, number>();
    const reasons: Readonly<Record<string, string>> = {
      E: 'other_receipt',
      G: 'transfer_in',
      I: 'loan',
      K: 'loan_forgiven',
      L: 'refund',
      M: 'refund',
      O: 'attribution_memo',
      S: 'public_funds',
    };
    for (const row of reports) {
      const reason = reasons[str(row, 'filing_sched_abbrev')];
      if (reason !== undefined) {
        expected.set(reason, (expected.get(reason) ?? 0) + Number(str(row, 'row_count')));
      }
    }
    const loan = { ...fixtureRows('contributions-org.json')[0], filing_sched_abbrev: 'I' };
    const parsed = parseContributionPage([loan]);
    expect(parsed.named).toEqual([]);
    expect(parsed.individuals).toEqual([]);
    expect(parsed.dropped).toEqual({ loan: 1 });
    const fetcher = fakeFetcher([metadataRoute(), dataRoute({ sums: '[]' })]);
    const adapter = createNyBoeAdapter({ recordedFields: RECORDED });
    await collect(
      adapter.contributions(
        context(fetcher),
        window(filersOf(fixtureRows('contributions-org.json'))),
      ),
    );
    const dropped = new Map(adapter.report().rowsDropped.map((d) => [d.reason, d.count]));
    for (const [reason, count] of expected) {
      expect(dropped.get(reason), reason).toBe(count);
    }
  });

  it('a server sum that is not whole cents fails amount_format', () => {
    const first = fixtureRows('individual-sums.json')[0];
    expect(() => parseIndividualSums([{ ...first, amount_sum: '218.125' }])).toThrow(NyBoeError);
    expect(() => parseIndividualSums([{ ...first, amount_sum: '218.125' }])).toThrow(
      expect.objectContaining({ reason: 'amount_format' }) as Error,
    );
    expect(parseIndividualSums([{ ...first, amount_sum: '218.1200' }]).parts[0]?.amountCents).toBe(
      21_812,
    );
    const sums = fixtureRows('individual-sums.json');
    expect(parseIndividualSums(sums).parts.map((part) => part.amountCents)).toEqual(
      sums.map((row) => parseCents(str(row, 'amount_sum'))),
    );
  });

  it('employer and occupation reach the classifier and not the row', async () => {
    const filerId = filersOf(fixtureRows('individual-sums.json'))[0] ?? '1';
    const reply = [1, 2, 3, 4, 5, 6, 7].map((n) => ({
      filer_id: filerId,
      election_year: '2024',
      filing_abbrev: 'K',
      r_amend: 'N',
      filing_sched_abbrev: 'A',
      cntrbr_type_desc: 'Individual',
      flng_ent_first_name: 'Fixture',
      flng_ent_last_name: `Person ${String(n)}`,
      flng_ent_zip: '00000',
      employer: n <= 6 ? 'FIXTURE EMPLOYER MARKER 1' : 'FIXTURE EMPLOYER 2',
      emp_occupation: 'FIXTURE OCCUPATION MARKER 1',
      amount_sum: '100',
      row_count: '1',
      last_date: `2024-05-0${String(n)}T00:00:00.000`,
    }));
    const classifier = recordingClassifier({ 'FIXTURE EMPLOYER MARKER 1': 'naics-54' });
    const fetcher = fakeFetcher([
      metadataRoute(),
      dataRoute({ reports: '[]', org: '[]', sums: JSON.stringify(reply) }),
    ]);
    const adapter = createNyBoeAdapter({ recordedFields: RECORDED, classifier });
    const rows = await collect(adapter.contributions(context(fetcher), window([filerId])));
    expect(classifier.texts).toContainEqual({
      kind: 'individual',
      employer: 'FIXTURE EMPLOYER MARKER 1',
      occupation: 'FIXTURE OCCUPATION MARKER 1',
    });
    expect(classifier.hashes()).toBe(7);
    const text = JSON.stringify(rows);
    for (const value of ['MARKER', 'Fixture', 'FIXTURE EMPLOYER', '00000']) {
      expect(text).not.toContain(value);
    }
    const reportId = `${filerId}-2024-K`;
    expect(rows).toEqual([
      {
        filerId,
        reportId,
        date: '2024-05-07',
        amountCents: 10_000,
        contributorClass: 'A|Individual',
        organisationName: null,
        industryKey: null,
        contributorsCapped: 1,
      },
      {
        filerId,
        reportId,
        date: '2024-05-06',
        amountCents: 60_000,
        contributorClass: 'A|Individual',
        organisationName: null,
        industryKey: 'naics-54',
        contributorsCapped: 5,
      },
    ]);
    expect(adapter.report().categoryCents).toEqual({ rule: 60_000, model: 0, none: 10_000 });
  });

  it('distinct reports sharing filer_id, election_year and filing_abbrev across report_type or election_type do not collide or supersede each other', () => {
    const base = fixtureRows('contributions-org.json')[0];
    if (base === undefined) throw new Error('empty fixture');
    const junePrimary = {
      ...base,
      election_year: '2022',
      election_type: 'State/Local',
      report_type: 'Primary',
      filing_abbrev: 'B',
      r_amend: 'Y',
      org_amt: '500',
    };
    const augustPrimary = {
      ...base,
      election_year: '2022',
      election_type: 'State/Local',
      report_type: 'August Primary',
      filing_abbrev: 'B',
      r_amend: 'N',
      org_amt: '750',
    };
    const countyPrimary = {
      ...base,
      election_year: '2022',
      election_type: 'County',
      report_type: 'Primary',
      filing_abbrev: 'B',
      r_amend: 'N',
      org_amt: '250',
    };
    const ids = [junePrimary, augustPrimary, countyPrimary].map((r) =>
      nyReportId(
        str(r, 'filer_id'),
        str(r, 'election_year'),
        str(r, 'filing_abbrev'),
        str(r, 'election_type'),
        str(r, 'report_type'),
      ),
    );
    expect(new Set(ids).size).toBe(3);

    const facts = parseReportCounts([
      { ...junePrimary, row_count: '2' },
      { ...augustPrimary, row_count: '3' },
      { ...countyPrimary, row_count: '1' },
    ]);
    expect(facts.superseded.size).toBe(0);
    expect(facts.supersededRows).toBe(0);

    const parsed = parseContributionPage([junePrimary, augustPrimary, countyPrimary], {
      classifier: unclassifiedStateClassifier(),
      text: NO_TEXT,
      superseded: facts.superseded,
    });
    expect(parsed.named.map((r) => r.amountCents)).toEqual([50_000, 75_000, 25_000]);
    expect(parsed.dropped).toEqual({});

    const spendBase = fixtureRows('expenditures.json').find(
      (row) => opt(row, 'r_itemized') === 'Y' && str(row, 'filing_sched_abbrev') === 'F',
    );
    if (spendBase === undefined) throw new Error('no itemised schedule F row');
    const spendJune = {
      ...spendBase,
      election_year: '2022',
      election_type: 'State/Local',
      report_type: 'Primary',
      filing_abbrev: 'B',
      r_amend: 'Y',
    };
    const spendAugust = {
      ...spendBase,
      election_year: '2022',
      election_type: 'State/Local',
      report_type: 'August Primary',
      filing_abbrev: 'B',
      r_amend: 'N',
    };
    const spendSuperseded = parseSpendingReportCounts([
      { ...spendJune, row_count: '1' },
      { ...spendAugust, row_count: '1' },
    ]);
    expect(spendSuperseded.size).toBe(0);
    const spendParsed = parseExpenditurePage([spendJune, spendAugust], spendSuperseded);
    expect(spendParsed.rows).toHaveLength(2);
    expect(new Set(spendParsed.rows.map((r) => r.reportId)).size).toBe(2);
  });

  it("an organisation row whose filed name reads as a person's name or personal data is withheld and never classified", () => {
    const template = fixtureRows('contributions-org.json')[0];
    if (template === undefined) throw new Error('empty fixture');
    const classifier = recordingClassifier();
    const parsed = parseContributionPage(
      [
        { ...template, flng_ent_name: '123 Fixture St' },
        { ...template, flng_ent_name: 'Smith, Jane' },
        { ...template, flng_ent_name: "O'Neil, John A." },
        { ...template, flng_ent_name: 'Smith Consulting, LLC' },
      ],
      { classifier, text: NO_TEXT, superseded: new Set() },
    );
    expect(parsed.named.map((r) => r.organisationName)).toEqual([
      null,
      null,
      null,
      'Smith Consulting, LLC',
    ]);
    expect(classifier.texts).toEqual([
      { kind: 'organisation', name: 'Smith Consulting, LLC', connectedOrg: null },
    ]);
  });
});

describe('the ny-boe filers and queries', () => {
  it("the filer list gives a candidate's own record its office and district and a committee neither; a filer with no contribution since the floor is left out", async () => {
    const listed = fixtureRows('filers.json');
    const active = new Set(filersOf(fixtureRows('activity.json')));
    const fetcher = fakeFetcher([metadataRoute(), dataRoute()]);
    const adapter = createNyBoeAdapter({ recordedFields: RECORDED });
    const filers = await collect(adapter.filers(context(fetcher)));
    expect(filers.map((f) => f.filerId)).toEqual(filersOf(listed).filter((id) => active.has(id)));
    for (const row of listed) {
      const parsed = parseFilerRows([row]).filers[0];
      if (str(row, 'compliance_type_desc') === 'CANDIDATE') {
        expect(parsed?.officeText).toBe(str(row, 'office_desc'));
        expect(parsed?.district).toBe(str(row, 'district'));
        expect(nyBoeProfile.chamberOf(parsed?.officeText ?? null)).not.toBeNull();
      } else {
        expect(parsed?.officeText).toBeNull();
        expect(parsed?.district).toBeNull();
      }
      expect(parsed?.electionYear).toBeNull();
      expect(parsed?.candidateName).toBe(str(row, 'filer_name'));
    }
    const dropped = new Map(adapter.report().rowsDropped.map((d) => [d.reason, d.count]));
    expect(dropped.get('filer_inactive') ?? 0).toBe(listed.length - filers.length);
    expect(nyBoeProfile.chamberOf('State Senator')).toBe('senate');
    expect(nyBoeProfile.chamberOf('Member of Assembly')).toBe('house');
    expect(nyBoeProfile.chamberOf('Council Member')).toBeNull();
  });

  it("the live queries select no address, phone or email, and an individual's name, ZIP code and texts only in the sums query", async () => {
    const org = fixtureRows('contributions-org.json');
    const fetcher = fakeFetcher([metadataRoute(), dataRoute()]);
    const adapter = createNyBoeAdapter({ recordedFields: RECORDED });
    const ctx = context(fetcher);
    await collect(adapter.filers(ctx));
    await collect(adapter.contributions(ctx, window(filersOf(org))));
    const data = fetcher.urls
      .map((url) => new URL(url))
      .filter((url) => url.pathname.startsWith('/resource/'));
    const allowed = new Set([
      SELECT_FILERS,
      SELECT_ACTIVITY,
      SELECT_REPORTS,
      SELECT_ORG,
      SELECT_SUMS,
    ]);
    for (const url of data) {
      const list = select(url) ?? '';
      expect(allowed.has(list), list).toBe(true);
      expect(list).not.toMatch(/add1|addr|city|state|phone|email|treasurer|\*/);
      if (list !== SELECT_SUMS) {
        expect(list).not.toMatch(/first_name|last_name|zip|occupation|employer/);
      }
    }
    expect(data.filter((url) => select(url) === SELECT_FILERS).map(base)).toEqual([
      NY_BOE_CF_FILERS,
    ]);
    expect(
      data.filter((url) => select(url) !== SELECT_FILERS).every((url) => base(url) === NY_BOE_CF),
    ).toBe(true);
    const named = data.filter((url) => select(url) === SELECT_ORG);
    expect(named).toHaveLength(1);
    expect(named[0]?.searchParams.get('$where')).toContain("cntrbr_type_desc in('Partnership");
    expect(named[0]?.searchParams.get('$where')).toContain(
      "sched_date between '2023-01-01T00:00:00.000' and '2024-12-31T23:59:59.999'",
    );
    const sums = data.find((url) => select(url) === SELECT_SUMS);
    expect(sums?.searchParams.get('$group')).toBe(
      'filer_id,election_year,election_type,report_type,filing_abbrev,r_amend,filing_sched_abbrev,cntrbr_type_desc,flng_ent_first_name,flng_ent_last_name,flng_ent_name,flng_ent_zip,employer,emp_occupation',
    );
    expect(sums?.searchParams.get('$where')).toContain('cntrbr_type_desc not in(');
  });

  it('the employer and occupation columns are requested only when the recorded fields name them', async () => {
    const fields = (await loadSources()).find((entry) => entry.id === 'ny-boe-cf')?.fields ?? [];
    const withoutText = fields.filter(
      (column) => column !== NY_TEXT_COLUMNS.employer && column !== NY_TEXT_COLUMNS.occupation,
    );
    const fetcher = fakeFetcher([metadataRoute(), dataRoute()]);
    const adapter = createNyBoeAdapter({
      recordedFields: () =>
        Promise.resolve({
          'ny-boe-cf': withoutText,
          'ny-boe-cf-filers': metadataColumns('metadata-filers.json'),
        }),
    });
    await collect(
      adapter.contributions(
        context(fetcher),
        window(filersOf(fixtureRows('contributions-org.json'))),
      ),
    );
    const lists = fetcher.urls.map((url) => select(new URL(url)) ?? '');
    expect(lists).toContain(SELECT_SUMS_NO_TEXT);
    expect(lists.some((list) => /occupation|employer/.test(list))).toBe(false);
  });

  it('a page of exactly 50,000 rows asks for the next page with $offset and the same $order', async () => {
    const template = fixtureRows('filers.json')[0];
    const full = Array.from({ length: SOCRATA_PAGE_ROWS }, (_, i) => ({
      ...template,
      filer_id: String(1_000_000 + i),
    }));
    const pages: string[] = [];
    const route: Route = (url) => {
      if (select(url) !== SELECT_FILERS) return null;
      pages.push(
        `${url.searchParams.get('$offset') ?? ''}|${url.searchParams.get('$order') ?? ''}`,
      );
      return { body: url.searchParams.get('$offset') === '0' ? JSON.stringify(full) : '[]' };
    };
    const fetcher = fakeFetcher([metadataRoute(), route, dataRoute({ activity: '[]' })]);
    const adapter = createNyBoeAdapter({ recordedFields: RECORDED });
    await collect(adapter.filers(context(fetcher)));
    expect(pages).toEqual(['0|filer_id', `${String(SOCRATA_PAGE_ROWS)}|filer_id`]);
  });

  it('a selected column missing from the header fails with NyFieldsChanged', async () => {
    for (const [dataset, column] of [
      ['cf', 'org_amt'],
      ['filers', 'filer_name'],
    ] as const) {
      const columns = metadataColumns(
        dataset === 'cf' ? 'metadata-cf.json' : 'metadata-filers.json',
      );
      const fetcher = fakeFetcher([
        metadataRoute({ [dataset]: columns.filter((c) => c !== column) }),
        dataRoute(),
      ]);
      const adapter = createNyBoeAdapter({ recordedFields: RECORDED });
      const failure = collect(adapter.filers(context(fetcher)));
      await expect(failure).rejects.toThrow(NyFieldsChanged);
      await expect(failure).rejects.toThrow(
        `dataset_fields_changed: ${dataset === 'cf' ? 'e9ss-239a' : '7x2g-h32p'} lacks ${column}`,
      );
      expect(fetcher.urls.some((url) => new URL(url).pathname.startsWith('/resource/'))).toBe(
        false,
      );
    }
    // A column the register's field list leaves out fails the same way.
    const fetcher = fakeFetcher([metadataRoute(), dataRoute()]);
    const adapter = createNyBoeAdapter({
      recordedFields: () =>
        Promise.resolve({
          'ny-boe-cf': metadataColumns('metadata-cf.json').filter((c) => c !== 'sched_date'),
          'ny-boe-cf-filers': metadataColumns('metadata-filers.json'),
        }),
    });
    await expect(collect(adapter.filers(context(fetcher)))).rejects.toThrow(NyFieldsChanged);
  });

  it('a window whose rule is not two_year_dated is refused', async () => {
    const fetcher = fakeFetcher([metadataRoute(), dataRoute()]);
    const adapter = createNyBoeAdapter({ recordedFields: RECORDED });
    await expect(
      collect(adapter.contributions(context(fetcher), window(['1'], 'latest_campaign'))),
    ).rejects.toThrow(expect.objectContaining({ reason: 'window_rule_unsupported' }) as Error);
    expect(fetcher.urls).toEqual([]);
  });

  it('a filer id that is not 1 to 9 digits never enters a query', async () => {
    const fetcher = fakeFetcher([metadataRoute(), dataRoute()]);
    const adapter = createNyBoeAdapter({ recordedFields: RECORDED });
    await expect(
      collect(adapter.contributions(context(fetcher), window(['1) OR (1=1']))),
    ).rejects.toThrow(expect.objectContaining({ reason: 'filer_id_invalid' }) as Error);
    expect(fetcher.urls.some((url) => new URL(url).pathname.startsWith('/resource/'))).toBe(false);
    expect(parseFilerRows([{ filer_id: 'A12', filer_name: 'Fixture' }]).dropped).toBe(1);
  });

  it('the adapter writes nothing to the bucket and never calls fetch()', async () => {
    const org = fixtureRows('contributions-org.json');
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher([
      metadataRoute(),
      dataRoute({ lastModified: 'Sat, 19 Dec 2026 10:51:55 GMT' }),
    ]);
    const adapter = createNyBoeAdapter({ recordedFields: RECORDED });
    const ctx = context(fetcher, bucket);
    await collect(adapter.filers(ctx));
    await collect(adapter.contributions(ctx, window(filersOf(org))));
    expect(bucket.keys()).toEqual([]);
    expect(fetcher.fetchCalls).toBe(0);
    expect(fetcher.downloadCalls).toBe(0);
    const report = adapter.report();
    expect(report.datasets).toEqual({
      'ny-boe-cf': { edition: '2026-12-19', downloaded_on: TODAY, source_url: NY_BOE_CF },
      'ny-boe-cf-filers': {
        edition: '2026-12-19',
        downloaded_on: TODAY,
        source_url: NY_BOE_CF_FILERS,
      },
    });
    expect(report.requests).toBe(fetcher.urls.length);
    expect(report.rowsRead).toBeGreaterThan(0);
    // No summary file exists: the run stores no_second_source for every New York person cycle.
    expect('summaries' in adapter).toBe(false);
  });
});

describe('the ny-boe join and links', () => {
  it('a filer whose family name matches and whose given name does not is queued, not linked', () => {
    const filers = parseFilerRows(fixtureRows('filers.json')).filers;
    // A committee named for its candidate ("Friends of ..."): its tokens hold the candidate's
    // names, but the name read as filed gives another given name.
    const holds = (committee: StateFiler, candidate: StateFiler): boolean => {
      const names = filerNameVariants(candidate.candidateName, 'first_last')[0];
      const filed = filerNameVariants(committee.candidateName, 'first_last')[0];
      return (
        names?.first != null &&
        names.last !== null &&
        filed !== undefined &&
        filed.tokens.includes(names.first.toUpperCase()) &&
        filed.tokens.includes(names.last.toUpperCase()) &&
        filed.first?.toUpperCase() !== names.first.toUpperCase()
      );
    };
    const candidate = filerWhere(
      (f) => f.officeText !== null && filers.some((c) => c.officeText === null && holds(c, f)),
    );
    const committee = filerWhere((f) => f.officeText === null && holds(f, candidate));
    const names = filerNameVariants(candidate.candidateName, 'first_last')[0];
    const someone = person({
      firstName: names?.first ?? null,
      lastName: names?.last ?? null,
      chamber: nyBoeProfile.chamberOf(candidate.officeText) ?? 'senate',
      district: Number(candidate.district),
    });
    const { proposals, noFiler } = proposeLinks({
      persons: [someone],
      filers: [committee],
      profile: nyBoeProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(noFiler).toEqual([]);
    expect(proposals.length).toBeGreaterThan(0);
    expect(new Set(proposals.map((p) => p.outcome))).toEqual(new Set(['given_name_disagrees']));
    expect(new Set(proposals.map((p) => p.tier))).toEqual(new Set(['full_name']));
    const used = usedLinks({
      state: 'NY',
      rule: 'two_year_dated',
      proposals,
      noFiler,
      entries: [],
      filers: new Map([[committee.filerId, committee]]),
    });
    expect(used.links).toEqual([]);
    expect(used.queue.length).toBeGreaterThan(0);
    expect(
      used.queue.every(
        (entry) =>
          entry.kind === 'state_given_name_disagrees' && entry.personKey === someone.personKey,
      ),
    ).toBe(true);
    // With the candidate's own record listed too, chamber_district_family decides on the seat.
    const both = proposeLinks({
      persons: [someone],
      filers,
      profile: nyBoeProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(new Set(both.proposals.map((p) => p.tier))).toEqual(
      new Set(['chamber_district_family']),
    );
    expect(new Set(both.proposals.map((p) => p.filerId))).toEqual(new Set([candidate.filerId]));
    expect(new Set(both.proposals.map((p) => p.outcome))).toEqual(new Set(['proposed']));
  });

  it('an unreviewed spelling is never named', () => {
    const rows = parseContributionPage(fixtureRows('contributions-org.json')).named;
    const classified = classify(rows, nyBoeProfile);
    expect(classified.unknownClasses).toEqual([]);
    const centsBySpelling = new Map<string, number>();
    for (const row of rows) {
      const spelling = spellingKey(row.organisationName ?? '');
      centsBySpelling.set(spelling, (centsBySpelling.get(spelling) ?? 0) + row.amountCents);
    }
    const [omitted, omittedCents] = [...centsBySpelling.entries()].sort(
      (a, b) => b[1] - a[1],
    )[0] ?? ['', 0];
    const listed = [...centsBySpelling.keys()].filter((spelling) => spelling !== omitted);
    const donors = donorIndex({
      state: 'NY',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: listed.map((spelling, i) => ({
        key: `state:NY:fixture-donor-${String(i + 1)}`,
        name: `Fixture Donor ${String(i + 1)}`,
        spellings: [spelling],
        decidedOn: '2026-12-01',
      })),
    });
    const filerIds = [...new Set(rows.map((row) => row.filerId))].sort();
    const links: UsedLink[] = filerIds.map((filerId, i) => ({
      personKey: `openstates:ocd-person/fixture-ny-${String(i + 1)}`,
      filerId,
      cycle: CYCLE,
      method: 'state_rule',
      reviewedOn: '2026-12-01',
      committeeName: 'Fixture Campaign',
    }));
    const built = buildStateReceipts({
      state: 'NY',
      scopeEntry: testScope,
      profile: nyBoeProfile,
      links,
      windows: [window(filerIds)],
      rows: classified.rows,
      spending: [],
      donors,
      today: TODAY,
      now: NOW.toISOString(),
    });
    expect(omittedCents).toBeGreaterThan(0);
    expect(built.unnamedOrgCents).toBe(omittedCents);
    expect(JSON.stringify(built.receipts).toUpperCase()).not.toContain(omitted);
    const entities = new Set(donors.values());
    expect(built.receipts.every((receipt) => entities.has(receipt.entity_key))).toBe(true);
  });

  it("the report link is on a host of the scope's official_hosts", () => {
    const rows = parseContributionPage(fixtureRows('contributions-org.json')).named;
    const classified = classify(rows, nyBoeProfile);
    // The largest row, so its receipt clears the row floor.
    const first = [...rows].sort((a, b) => b.amountCents - a.amountCents)[0];
    if (first === undefined) throw new Error('empty fixture');
    // The Board's report pages sit behind a challenge: no per-report link, the scope's page instead.
    expect(nyBoeProfile.reportUrl(first.reportId, first.filerId)).toBeNull();
    const spelling = spellingKey(first.organisationName ?? '');
    const donors = donorIndex({
      state: 'NY',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:NY:fixture-donor-1',
          name: 'Fixture Donor 1',
          spellings: [spelling],
          decidedOn: '2026-12-01',
        },
      ],
    });
    const built = buildStateReceipts({
      state: 'NY',
      scopeEntry: testScope,
      profile: nyBoeProfile,
      links: [
        {
          personKey: 'openstates:ocd-person/fixture-ny-1',
          filerId: first.filerId,
          cycle: CYCLE,
          method: 'state_rule',
          reviewedOn: '2026-12-01',
          committeeName: 'Fixture Campaign',
        },
      ],
      windows: [window([first.filerId])],
      rows: classified.rows,
      spending: [],
      donors,
      today: TODAY,
      now: NOW.toISOString(),
    });
    expect(built.receipts.length).toBeGreaterThan(0);
    for (const receipt of built.receipts) {
      expect(receipt.source_url).toBe(testScope.state_site_url);
      expect(hostAllowed(receipt.source_url, testScope.official_hosts)).toBe(true);
    }
  });
});

describe('the ny-boe statewide campaigns', () => {
  /** The captured statewide campaign: a statewide candidate's own record and its committees. */
  const statewideRows = (): Row[] => fixtureRows('statewide-filers.json');
  const statewideCandidate = (): StateFiler => {
    const found = parseFilerRows(statewideRows()).filers.find(
      (filer) => nyBoeProfile.statewideOfficeOf?.(filer.officeText) != null,
    );
    if (found === undefined) throw new Error('statewide-filers.json holds no statewide candidate');
    return found;
  };
  const statewideRoute = (): Route =>
    dataRoute({
      filers: fixtureText('statewide-filers.json'),
      activity: fixtureText('statewide-activity.json'),
      reports: fixtureText('statewide-reports.json'),
      org: fixtureText('statewide-contributions-org.json'),
      sums: fixtureText('statewide-individual-sums.json'),
    });
  const namesOf = (filer: StateFiler): { firstName: string | null; lastName: string | null } => {
    const variant = filerNameVariants(filer.candidateName, 'first_last')[0];
    return { firstName: variant?.first ?? null, lastName: variant?.last ?? null };
  };

  it('a statewide filer is resolved to its office type and a legislative one is not', async () => {
    // Every office text the filer list gives a state candidate's own record, as captured.
    const texts = fixtureRows('statewide-codes.json').map((row) => str(row, 'office_desc'));
    for (const [text, type] of Object.entries(NY_STATEWIDE_OFFICE_TEXTS)) {
      expect(texts, text).toContain(text);
      expect(nyBoeProfile.statewideOfficeOf?.(text)).toBe(type);
      expect(nyBoeProfile.statewideOfficeOf?.(` ${text.toLowerCase()} `)).toBe(type);
      expect(nyBoeProfile.chamberOf(text)).toBeNull();
    }
    for (const text of texts) {
      const chamber = nyBoeProfile.chamberOf(text);
      const office = nyBoeProfile.statewideOfficeOf?.(text) ?? null;
      expect(chamber === null || office === null, text).toBe(true);
      if (!Object.hasOwn(NY_STATEWIDE_OFFICE_TEXTS, text)) expect(office, text).toBeNull();
    }
    // The Supreme Court is New York's trial court: no statewide office.
    expect(nyBoeProfile.statewideOfficeOf?.('Supreme Court Justice')).toBeNull();
    expect(nyBoeProfile.statewideOfficeOf?.('State Senator')).toBeNull();
    expect(nyBoeProfile.statewideOfficeOf?.('Member of Assembly')).toBeNull();
    expect(nyBoeProfile.statewideOfficeOf?.(null)).toBeNull();

    const candidate = statewideCandidate();
    expect(nyBoeProfile.chamberOf(candidate.officeText)).toBeNull();
    expect(candidate.district).toBeNull();

    // The filer list query asks for the statewide candidates' own records beside the chambers'.
    const fetcher = fakeFetcher([metadataRoute(), statewideRoute()]);
    const adapter = createNyBoeAdapter({ recordedFields: RECORDED });
    const filers = await collect(adapter.filers(context(fetcher)));
    const filerQuery = fetcher.urls
      .map((href) => new URL(href))
      .find((url) => base(url) === NY_BOE_CF_FILERS && select(url) === SELECT_FILERS);
    const where = filerQuery?.searchParams.get('$where') ?? '';
    for (const text of NY_LISTED_OFFICE_TEXTS) {
      expect(where).toContain(`'${text}'`);
    }
    // Only filers with a contribution since the floor are listed: the committees that file.
    const active = new Set(filersOf(fixtureRows('statewide-activity.json')));
    expect(filers.map((f) => f.filerId)).toEqual(
      filersOf(statewideRows()).filter((id) => active.has(id)),
    );
    expect(filers.length).toBeGreaterThan(0);
  });

  it('a statewide person is linked only through office_full_name or full_name', () => {
    const filers = parseFilerRows(statewideRows()).filers;
    const candidate = statewideCandidate();
    const office = nyBoeProfile.statewideOfficeOf?.(candidate.officeText) ?? null;
    expect(office).not.toBeNull();
    const statewide = person({
      ...namesOf(candidate),
      personKey: 'wikidata:Q-fixture-ny-statewide',
      officeKey: 'ny-statewide-fixture',
      chamber: null,
      officeTypeId: office ?? '',
    });
    const run = (who: StatePerson, among: readonly StateFiler[] = filers) =>
      proposeLinks({
        persons: [who],
        filers: among,
        profile: nyBoeProfile,
        rule: 'two_year_dated',
        pairs: NO_PAIRS,
        today: TODAY,
      });

    // The candidate's own record names the office: office_full_name decides, before full_name.
    const own = run(statewide);
    expect(own.noFiler).toEqual([]);
    expect(new Set(own.proposals.map((p) => p.tier))).toEqual(new Set(['office_full_name']));
    expect(new Set(own.proposals.map((p) => p.filerId))).toEqual(new Set([candidate.filerId]));
    expect(new Set(own.proposals.map((p) => p.outcome))).toEqual(new Set(['proposed']));

    // A committee names no office: the same person reaches it through full_name only.
    const committees = filers.filter((filer) => filer.officeText === null);
    expect(committees.length).toBeGreaterThan(0);
    const viaName = run(statewide, committees);
    expect(viaName.proposals.length).toBeGreaterThan(0);
    expect(new Set(viaName.proposals.map((p) => p.tier))).toEqual(new Set(['full_name']));

    // Another statewide office of the same name: the office disagrees, so full_name decides.
    const other = run({ ...statewide, officeTypeId: 'attorney-general' });
    expect(other.proposals.length).toBeGreaterThan(0);
    expect(new Set(other.proposals.map((p) => p.tier))).toEqual(new Set(['full_name']));

    // A legislator of the same name is never tried on office_full_name.
    const legislator = run(person({ ...namesOf(candidate), chamber: 'senate' }));
    expect(legislator.proposals.some((p) => p.tier === 'office_full_name')).toBe(false);
  });

  it("the statewide committee's window yields its rows", async () => {
    const fetcher = fakeFetcher([metadataRoute(), statewideRoute()]);
    const adapter = createNyBoeAdapter({ recordedFields: RECORDED });
    const committees = filersOf(fixtureRows('statewide-activity.json'));
    const rows = await collect(adapter.contributions(context(fetcher), window(committees)));
    const named = rows.filter((row) => row.organisationName !== null);
    expect(named.length).toBeGreaterThan(0);
    expect(rows.some((row) => row.organisationName === null)).toBe(true);
    expect(rows.every((row) => committees.includes(row.filerId))).toBe(true);
    const classified = classify(rows, nyBoeProfile);
    expect(classified.unknownClasses).toEqual([]);
  });
});

describe('the ny-boe registry entry', () => {
  it('the entry, its id and its profile', () => {
    expect(nyBoeEntry.id).toBe('ny-boe');
    expect(nyBoeEntry.state).toBe('NY');
    expect(STATE_ADAPTER_ID_PATTERN.test(nyBoeEntry.id)).toBe(true);
    expect(() => {
      assertAdapterRegistry([
        ...STATE_ADAPTERS.filter((entry) => entry.state !== nyBoeEntry.state),
        nyBoeEntry,
      ]);
    }).not.toThrow();
    expect(nyBoeEntry.profile).toBe(nyBoeProfile);
    expect(nyBoeProfile.datasets).toEqual(['ny-boe-cf', 'ny-boe-cf-filers']);
    expect(nyBoeProfile.tiers).toEqual(['chamber_district_family', 'full_name']);
    expect(nyBoeProfile.duplicateRule).toBe('superseded_original');
    expect(nyBoeEntry.create(unclassifiedStateClassifier())).not.toBe(
      nyBoeEntry.create(unclassifiedStateClassifier()),
    );
  });

  it('every column the adapter names is in the fields list data/sources.yaml records for its dataset', async () => {
    const sources = await loadSources();
    for (const [datasetId, sourceId] of [
      ['e9ss-239a', 'ny-boe-cf'],
      ['7x2g-h32p', 'ny-boe-cf-filers'],
    ] as const) {
      const fields = sources.find((entry) => entry.id === sourceId)?.fields ?? null;
      expect(fields).not.toBeNull();
      const recorded = new Set(fields ?? []);
      const named = [
        ...NY_COLUMNS[datasetId],
        ...(datasetId === 'e9ss-239a'
          ? [NY_TEXT_COLUMNS.employer, NY_TEXT_COLUMNS.occupation]
          : []),
      ];
      expect(named.filter((column) => !recorded.has(column))).toEqual([]);
      const metadata = new Set(
        metadataColumns(datasetId === 'e9ss-239a' ? 'metadata-cf.json' : 'metadata-filers.json'),
      );
      expect(named.filter((column) => !metadata.has(column))).toEqual([]);
    }
  });

  it('every committed fixture under __fixtures__/ny has a sidecar of the six allowed keys, and no zz- file is left', async () => {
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
      const entries = meta.transformations ?? [];
      if (name === 'contributions-full.json' || name === 'expenditures.json') {
        expect(meta.originalSha256).toMatch(/^[0-9a-f]{64}$/);
        expect(meta.originalSha256).not.toBe(meta.sha256);
        expect(entries.some((entry) => entry.startsWith('cut to '))).toBe(true);
        expect(entries.some((entry) => entry.startsWith('redacted: '))).toBe(true);
      } else {
        expect(entries.filter((entry) => entry.startsWith('redacted: '))).toEqual([]);
      }
      const rows = JSON.parse(readFileSync(path, 'utf8')) as unknown;
      if (Array.isArray(rows) && name !== 'codes.json') {
        expect(rows.length, name).toBeLessThanOrEqual(20);
      }
    }
  });
});

describe('the ny-boe expenditures', () => {
  const SAVED = fixtureRows('expenditures.json');
  const FILER = '20710';
  const SELECT_SPENDING = SPENDING_SELECT.join(',');

  /** The payment queries: the amendment counts (the report select over the payment schedules) and the rows. */
  function spendingRoute(rows: string = fixtureText('expenditures.json')): Route {
    return (url) => {
      const where = url.searchParams.get('$where') ?? '';
      if (select(url) === SELECT_REPORTS && where.includes("filing_sched_abbrev in('F','H','J')")) {
        return { body: fixtureText('expenditure-reports.json') };
      }
      return select(url) === SELECT_SPENDING ? { body: rows } : null;
    };
  }

  async function spend(rows?: string) {
    const fetcher = fakeFetcher([metadataRoute(), spendingRoute(rows), dataRoute()]);
    const adapter = createNyBoeAdapter({ recordedFields: RECORDED });
    const bucket = createMemoryBucket();
    const ctx = context(fetcher, bucket);
    const out = await collect(adapter.expenditures(ctx, window([FILER])));
    return { adapter, fetcher, bucket, rows: out, report: adapter.report() };
  }

  function lines(rows: Awaited<ReturnType<typeof spend>>['rows']) {
    return buildStateSpendingLines({
      scope: 'NY',
      profile: nyBoeProfile,
      stateSiteUrl: testScope.state_site_url,
      reads: [{ window: window([FILER]), rows, totals: [] }],
      purposeMap: NO_PURPOSE_MAP,
      now: NOW.toISOString(),
    });
  }

  it('the payment query selects no address, city or state, and the payee name and ZIP code only for the payee test', async () => {
    const { fetcher, bucket } = await spend();
    const queries = fetcher.urls
      .map((url) => new URL(url))
      .filter((url) => url.pathname.startsWith('/resource/'));
    expect(queries.map(select)).toEqual([SELECT_REPORTS, SELECT_SPENDING]);
    for (const url of queries) {
      expect(select(url)).not.toMatch(/add1|addr|city|state|phone|email|\*/);
      expect(url.searchParams.get('$where')).toContain(
        "sched_date between '2023-01-01T00:00:00.000' and '2024-12-31T23:59:59.999'",
      );
    }
    expect(bucket.keys()).toEqual([]);
    expect(fetcher.fetchCalls).toBe(0);
    expect(fetcher.downloadCalls).toBe(0);
  });

  it('every saved row of a payment schedule is yielded with its code, an unitemised row dropped and counted', async () => {
    const itemised = SAVED.filter((row) => opt(row, 'r_itemized') !== 'N');
    expect(itemised.length).toBeLessThan(SAVED.length);
    const { rows, report } = await spend();
    expect(rows.map((row) => [row.reportId, row.date, row.amountCents])).toEqual(
      itemised.map((row) => [
        `${FILER}-${str(row, 'election_year')}-${str(row, 'filing_abbrev')}`,
        str(row, 'sched_date').slice(0, 10),
        parseCents(str(row, 'org_amt')),
      ]),
    );
    expect(report.rowsDropped).toContainEqual({
      reason: 'expense_unitemised',
      count: SAVED.length - itemised.length,
    });
    for (const row of rows) {
      expect(Object.hasOwn(NY_PURPOSE_CLASSES, row.purposeCode ?? ''), row.purposeCode ?? '').toBe(
        true,
      );
      expect(row.payeeEntityCode).toBeNull();
    }
  });

  it('Board purpose codes map to purposes by code, transfers out and loan repayments by schedule, and an unknown code is not_categorised', () => {
    expect(NY_PURPOSE_CLASSES['F|Political Contributions']).toBe('contributions');
    expect(NY_PURPOSE_CLASSES['F|Non-Political Donations']).toBe('donations');
    expect(NY_PURPOSE_CLASSES['F|Print Ads']).toBe('advertising');
    expect(NY_PURPOSE_CLASSES['H']).toBe('transfers');
    expect(NY_PURPOSE_CLASSES['J']).toBe('loan_repayments');
    const base = SAVED.find(
      (row) => opt(row, 'r_itemized') === 'Y' && str(row, 'filing_sched_abbrev') === 'F',
    );
    if (base === undefined) throw new Error('no itemised schedule F row');
    const parsed = parseExpenditurePage([
      { ...base, purpose_code_desc: 'Print Ads' },
      { ...base, filing_sched_abbrev: 'H', purpose_code_desc: undefined },
      { ...base, purpose_code_desc: 'Fixture Unknown Code' },
    ]);
    const built = lines(parsed.rows);
    expect(built.lines.map((line) => [line.purpose, line.basis]).sort()).toEqual([
      ['advertising', 'filed_code'],
      ['not_categorised', 'none'],
      ['transfers', 'filed_code'],
    ]);
    expect(built.report.rows.unknown_code).toBe(1);
  });

  it("a reimbursement's detail items and a superseded original's rows add nothing, each counted", () => {
    const base = SAVED.find(
      (row) => opt(row, 'r_itemized') === 'Y' && str(row, 'filing_sched_abbrev') === 'F',
    );
    if (base === undefined) throw new Error('no itemised schedule F row');
    const reportId = `${FILER}-${str(base, 'election_year')}-${str(base, 'filing_abbrev')}`;
    const superseded = parseSpendingReportCounts([
      { ...base, r_amend: 'Y', row_count: '3' },
      { ...base, r_amend: 'N', row_count: '2' },
    ]);
    expect([...superseded]).toEqual([reportId]);
    const parsed = parseExpenditurePage(
      [
        { ...base, r_amend: 'N' },
        { ...base, r_amend: 'Y' },
        { ...base, r_amend: 'Y', purpose_code_desc: 'Reimbursement Detail Item' },
      ],
      superseded,
    );
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.dropped).toEqual({ expense_superseded: 1, reimbursement_detail: 1 });
  });

  it('no payee is named and, with no report summary, every line reads no_second_source', async () => {
    const { adapter, rows } = await spend();
    expect('expenditureTotals' in adapter).toBe(false);
    const built = lines(rows);
    expect(built.lines.length).toBeGreaterThan(0);
    expect(built.payees).toEqual([]);
    for (const line of built.lines) {
      expect(line.totals_agreement).toBe('no_second_source');
    }
    const text = JSON.stringify(built);
    for (const value of ['Fixture', '00000']) {
      expect(text).not.toContain(value);
    }
  });

  it('a row whose date or amount cannot be read is yielded unreadable, never dropped', () => {
    const base = SAVED.find((row) => opt(row, 'r_itemized') === 'Y');
    if (base === undefined) throw new Error('no itemised row');
    const parsed = parseExpenditurePage([
      { ...base, sched_date: 'not a date' },
      { ...base, org_amt: '12.345' },
    ]);
    expect(parsed.unreadable).toBe(2);
    expect(parsed.rows.map((row) => [row.date, Number.isNaN(row.amountCents)])).toEqual([
      ['', false],
      [str(base, 'sched_date').slice(0, 10), true],
    ]);
    expect(lines(parsed.rows).report.rows.unreadable).toBe(2);
  });

  it('propagates office and district from zero-gift candidate records onto unique full-name active committees while rejecting surname-only and duplicate names', async () => {
    const syntheticFilers = [
      {
        filer_id: '90001',
        filer_name: 'Elena M. Alvarez',
        compliance_type_desc: 'CANDIDATE',
        filer_type_desc: 'State',
        filer_status: 'ACTIVE',
        office_desc: 'State Senator',
        district: '18',
      },
      {
        filer_id: '90002',
        filer_name: 'Friends of Elena Alvarez',
        compliance_type_desc: 'COMMITTEE',
        filer_type_desc: 'State',
        committee_type_desc: 'Authorized Single Candidate Committee',
        filer_status: 'ACTIVE',
      },
      {
        filer_id: '90003',
        filer_name: 'Friends of Alvarez',
        compliance_type_desc: 'COMMITTEE',
        filer_type_desc: 'State',
        committee_type_desc: 'Authorized Single Candidate Committee',
        filer_status: 'ACTIVE',
      },
      {
        filer_id: '90004',
        filer_name: 'Marcus Bennett',
        compliance_type_desc: 'CANDIDATE',
        filer_type_desc: 'State',
        filer_status: 'ACTIVE',
        office_desc: 'Member of Assembly',
        district: '52',
      },
      {
        filer_id: '90005',
        filer_name: 'Marcus Bennett Jr.',
        compliance_type_desc: 'CANDIDATE',
        filer_type_desc: 'State',
        filer_status: 'ACTIVE',
        office_desc: 'State Senator',
        district: '33',
      },
      {
        filer_id: '90006',
        filer_name: 'Friends of Marcus Bennett',
        compliance_type_desc: 'COMMITTEE',
        filer_type_desc: 'State',
        committee_type_desc: 'Authorized Single Candidate Committee',
        filer_status: 'ACTIVE',
      },
    ];
    const syntheticActivity = [
      { filer_id: '90002', row_count: '25' },
      { filer_id: '90003', row_count: '10' },
      { filer_id: '90006', row_count: '40' },
    ];
    const fetcher = fakeFetcher([
      metadataRoute(),
      dataRoute({
        filers: JSON.stringify(syntheticFilers),
        activity: JSON.stringify(syntheticActivity),
      }),
    ]);
    const adapter = createNyBoeAdapter({ recordedFields: RECORDED });
    const filers = await collect(adapter.filers(context(fetcher)));
    const byId = new Map(filers.map((f) => [f.filerId, f]));

    // Unique full-name committee inherits Senate district 18 from 0-gift candidate 90001.
    expect(byId.get('90002')).toMatchObject({
      filerId: '90002',
      officeText: 'State Senator',
      district: '18',
      candidateName: 'Friends of Elena Alvarez',
      linkedCandidateName: 'Elena M. Alvarez',
    });
    // Surname-only committee never inherits an office or district.
    expect(byId.get('90003')).toMatchObject({
      filerId: '90003',
      officeText: null,
      district: null,
    });
    // Duplicate full-name candidates (Marcus Bennett / Marcus Bennett Jr.) never enrich committee.
    expect(byId.get('90006')).toMatchObject({
      filerId: '90006',
      officeText: null,
      district: null,
    });
    // Zero-gift candidate records stay excluded from active filers.
    expect(byId.has('90001')).toBe(false);
    expect(byId.has('90004')).toBe(false);
    expect(byId.has('90005')).toBe(false);
  });

  it('links redistricted and re-registered NY legislators via active candidate status while keeping conflicting active namesakes unlinked', async () => {
    const syntheticFilers = [
      // Redistricted senator: historical TERMINATED Assembly 90 + single ACTIVE Senate 37.
      {
        filer_id: '91001',
        filer_name: 'Miriam  K. Vance',
        compliance_type_desc: 'CANDIDATE',
        filer_type_desc: 'State',
        filer_status: 'TERMINATED',
        office_desc: 'Member of Assembly',
        district: '90',
      },
      {
        filer_id: '91002',
        filer_name: 'Miriam Vance',
        compliance_type_desc: 'CANDIDATE',
        filer_type_desc: 'State',
        filer_status: 'ACTIVE',
        office_desc: 'State Senator',
        district: '37',
      },
      {
        filer_id: '91003',
        filer_name: 'Miriam Vance for NY',
        compliance_type_desc: 'COMMITTEE',
        filer_type_desc: 'State',
        committee_type_desc: 'Authorized Single Candidate Committee',
        filer_status: 'ACTIVE',
      },
      // Re-registered assemblymember: two rows for the exact same seat (Assembly 75).
      {
        filer_id: '91004',
        filer_name: 'Devon  P. Morales',
        compliance_type_desc: 'CANDIDATE',
        filer_type_desc: 'State',
        filer_status: 'TERMINATED',
        office_desc: 'Member of Assembly',
        district: '75',
      },
      {
        filer_id: '91005',
        filer_name: 'Devon Morales',
        compliance_type_desc: 'CANDIDATE',
        filer_type_desc: 'State',
        filer_status: 'ACTIVE',
        office_desc: 'Member of Assembly',
        district: '75',
      },
      {
        filer_id: '91006',
        filer_name: 'Friends of Devon Morales',
        compliance_type_desc: 'COMMITTEE',
        filer_type_desc: 'State',
        committee_type_desc: 'Public Campaign Finance Committee',
        filer_status: 'ACTIVE',
      },
      // Two distinct ACTIVE candidates with identical full name remain strictly unlinked.
      {
        filer_id: '91007',
        filer_name: 'Owen Brooks',
        compliance_type_desc: 'CANDIDATE',
        filer_type_desc: 'State',
        filer_status: 'ACTIVE',
        office_desc: 'Member of Assembly',
        district: '14',
      },
      {
        filer_id: '91008',
        filer_name: 'Owen Brooks',
        compliance_type_desc: 'CANDIDATE',
        filer_type_desc: 'State',
        filer_status: 'ACTIVE',
        office_desc: 'State Senator',
        district: '8',
      },
      {
        filer_id: '91009',
        filer_name: 'Friends of Owen Brooks',
        compliance_type_desc: 'COMMITTEE',
        filer_type_desc: 'State',
        committee_type_desc: 'Authorized Single Candidate Committee',
        filer_status: 'ACTIVE',
      },
    ];
    const syntheticActivity = [
      { filer_id: '91003', row_count: '30' },
      { filer_id: '91006', row_count: '18' },
      { filer_id: '91009', row_count: '22' },
    ];
    const fetcher = fakeFetcher([
      metadataRoute(),
      dataRoute({
        filers: JSON.stringify(syntheticFilers),
        activity: JSON.stringify(syntheticActivity),
      }),
    ]);
    const adapter = createNyBoeAdapter({ recordedFields: RECORDED });
    const filers = await collect(adapter.filers(context(fetcher)));
    const byId = new Map(filers.map((f) => [f.filerId, f]));

    const miriam = person({
      personKey: 'openstates:ocd-person/ny-miriam-vance',
      firstName: 'Miriam',
      lastName: 'Vance',
      chamber: 'senate',
      district: 37,
    });
    const devon = person({
      personKey: 'openstates:ocd-person/ny-devon-morales',
      firstName: 'Devon',
      lastName: 'Morales',
      chamber: 'house',
      district: 75,
    });
    const owen = person({
      personKey: 'openstates:ocd-person/ny-owen-brooks',
      firstName: 'Owen',
      lastName: 'Brooks',
      chamber: 'house',
      district: 14,
    });

    const proposed = proposeLinks({
      persons: [miriam, devon, owen],
      filers,
      profile: nyBoeProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    const used = usedLinks({
      state: 'NY',
      rule: 'two_year_dated',
      proposals: proposed.proposals,
      noFiler: proposed.noFiler,
      entries: [],
      filers: byId,
      today: TODAY,
      autoLink: true,
    });

    expect(new Set(used.links.map((l) => `${l.personKey}|${l.filerId}`))).toEqual(
      new Set([`${miriam.personKey}|91003`, `${devon.personKey}|91006`]),
    );
    expect(used.links.every((l) => l.method === 'auto_link')).toBe(true);
    expect(used.links.some((l) => l.personKey === owen.personKey)).toBe(false);
  });
});
