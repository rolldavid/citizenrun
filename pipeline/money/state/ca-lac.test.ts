// The Los Angeles City Ethics Commission adapter (`ca-laethics`, PIPE-money-state) of the local
// scope CA-LAC, on the saved data.lacity.org responses under __fixtures__/ca-lac: the parsers, the
// queries it sends, the filers, the join of local people, the receipt links and the registry
// entry. No case fetches: a fake fetcher serves the saved files by query.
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
  CaLaethicsError,
  CaLaethicsFieldsChanged,
  FILER_SELECT,
  LAC_CF,
  LAC_CITY,
  LAC_COLUMNS,
  LAC_CONTRIBUTION_SCHEDULES,
  LAC_METADATA,
  LAC_NOT_CONTRIBUTION,
  LAC_UNCLASSIFIED,
  SOCRATA_PAGE_ROWS,
  SUM_SELECT,
  caLaethicsEntry,
  caLaethicsProfile,
  createCaLaethicsAdapter,
  laLocalOfficeOf,
  parseFilerRows,
  parseSumRows,
} from '../../sources/states/ca-laethics.ts';
import type { LacFiler } from '../../sources/states/ca-laethics.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample, SidecarSchema } from '../../testing/saved-sample.ts';
import { parseCents } from '../amounts.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import { STATE_ADAPTERS, assertAdapterRegistry, stateAdapterFor } from './adapters.ts';
import { loadStateReportDates } from './due.ts';
import type { StatePerson } from './inputs.ts';
import { ambiguousJurisdictionFilers, proposeLinks, usedLinks } from './join.ts';
import type { UsedLink } from './join.ts';
import { jurisdictionMatches, loadLocalOfficeTypes } from './local.ts';
import type { JurisdictionName } from './local.ts';
import { buildStateReceipts, classify, donorIndex, spellingKey } from './rows.ts';
import { unclassifiedStateClassifier } from './rows-individuals.ts';
import { STATE_ADAPTER_ID_PATTERN } from './types.ts';
import type { StateFiler, StateScopeEntry, StateWindow } from './types.ts';

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'ca-lac');
const REPO_ROOT = join(import.meta.dirname, '..', '..', '..');
const NOW = new Date('2026-12-21T12:00:00.000Z');
const TODAY = '2026-12-21';
const CYCLE = 2022;
const NO_PAIRS: ReadonlySet<string> = new Set();
const CONTACT_VALUES = ['123 Fixture St', 'Testville', '00000', '555-0100', 'fixture@example.test'];
/** Every column of the dataset that names a contributor or an intermediary, or holds free text. */
const NEVER_READ = [
  'con_name',
  'con_city_nm',
  'con_state_nm',
  'con_zip_cd',
  'con_occp',
  'con_empr',
  'con_desc',
  'int_name',
  'int_city_nm',
  'int_state_nm',
  'int_zip_cd',
  'int_occp',
  'int_empr',
  'memo',
];

/** A scope built here: the adapter's links are read against it, never data/funding/scopes.yaml. */
const testScope: StateScopeEntry = {
  scope: 'CA-LAC',
  topic_lines_live: false,
  window_rule: 'latest_campaign',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/search',
  local: { jurisdictions: ['census:161174', 'census:101250'] },
};

/** The jurisdictions of the dataset's offices, with their B-jurisdictions keys, names and kinds. */
const CITY: JurisdictionName = {
  source_key: 'census:161174',
  name: 'Los Angeles city',
  kind: 'city',
};
const SCHOOL: JurisdictionName = {
  source_key: 'census:101250',
  name: 'Los Angeles Unified School District',
  kind: 'school_district',
};
/** The county shares the city's compared name once CITY and COUNTY are dropped, not its kind. */
const COUNTY: JurisdictionName = {
  source_key: 'census:123085',
  name: 'Los Angeles County',
  kind: 'county',
};

type Row = Record<string, unknown>;

function fixtureText(name: string): string {
  return readFileSync(join(FIXTURE_DIR, name), 'utf8');
}

function fixtureRows(name: string): Row[] {
  return JSON.parse(fixtureText(name)) as Row[];
}

function metadataColumns(): string[] {
  return (JSON.parse(fixtureText('metadata-cf.json')) as { columns: string[] }).columns;
}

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

function metadataRoute(columns: readonly string[] = metadataColumns()): Route {
  return (url) =>
    url.href === LAC_METADATA
      ? { body: JSON.stringify({ columns: columns.map((fieldName) => ({ fieldName })) }) }
      : null;
}

/** The data queries, each answered by one saved file by its select list. */
function dataRoute(files: { filers?: string; sums?: string; lastModified?: string } = {}): Route {
  const bySelect: Readonly<Record<string, string>> = {
    [FILER_SELECT.join(',')]: files.filers ?? fixtureText('filers.json'),
    [SUM_SELECT.join(',')]: files.sums ?? fixtureText('sums.json'),
  };
  return (url) => {
    if (`${url.origin}${url.pathname}` !== LAC_CF) return null;
    const chosen = bySelect[url.searchParams.get('$select') ?? ''];
    return chosen === undefined ? null : { body: chosen, lastModified: files.lastModified ?? null };
  };
}

const RECORDED = (): Promise<readonly string[] | null> => Promise.resolve(metadataColumns());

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
  rule: StateWindow['rule'] = 'latest_campaign',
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

function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsOf);
  return [];
}

function savedFilers(): LacFiler[] {
  return parseFilerRows(fixtureRows('filers.json'), 2026).filers;
}

/** The saved filer whose office text starts with `office` and whose name starts with `family`. */
function filerOf(office: string, family: string): LacFiler {
  const found = savedFilers().find(
    (filer) =>
      (filer.officeText ?? '').startsWith(office) && filer.candidateName.startsWith(family),
  );
  if (found === undefined) {
    throw new Error('filers.json holds no such filer');
  }
  return found;
}

/** The family and given name of a filed `Family, Given` name. */
function namesOf(filer: StateFiler): { first: string; last: string } {
  const [last = '', first = ''] = filer.candidateName.split(',').map((part) => part.trim());
  return { first, last };
}

/** The expected cents of each filer: its committees' saved contribution lines above zero. */
function expectedCents(filers: readonly LacFiler[]): Map<string, number> {
  const byCommittee = new Map<string, string>();
  for (const filer of filers) {
    for (const id of filer.committeeIds) byCommittee.set(id, filer.filerId);
  }
  const out = new Map<string, number>();
  for (const row of fixtureRows('sums.json')) {
    const filerId = byCommittee.get(str(row, 'cmt_id'));
    if (
      filerId === undefined ||
      !(LAC_CONTRIBUTION_SCHEDULES as readonly string[]).includes(str(row, 'schedule')) ||
      row['positive'] !== true
    ) {
      continue;
    }
    out.set(filerId, (out.get(filerId) ?? 0) + parseCents(str(row, 'amount_sum')));
  }
  return out;
}

function localPerson(
  key: string,
  filer: StateFiler,
  jurisdictionKey: string,
  extra: Partial<StatePerson> = {},
): StatePerson {
  const { first, last } = namesOf(filer);
  const office = laLocalOfficeOf(filer.officeText);
  return {
    personKey: key,
    role: 'officeholder',
    name: `${first} ${last}`,
    firstName: first,
    lastName: last,
    officeKey: `ca-los-angeles-fixture-${office?.officeTypeId ?? 'office'}`,
    chamber: null,
    officeTypeId: office?.officeTypeId ?? 'city-council',
    district: null,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    jurisdictionKey,
    localDistrict: office?.district === null ? null : `district-${office?.district ?? ''}`,
    ...extra,
  };
}

function propose(
  persons: readonly StatePerson[],
  filers: readonly StateFiler[],
  jurisdictions: readonly JurisdictionName[] = [CITY, SCHOOL],
  profile = caLaethicsProfile,
): ReturnType<typeof proposeLinks> {
  return proposeLinks({
    persons,
    filers,
    profile,
    rule: 'latest_campaign',
    pairs: NO_PAIRS,
    today: TODAY,
    jurisdictions,
  });
}

// ---------------------------------------------------------------------------------------------

describe('the ca-laethics parsers', () => {
  it('addresses, phones and emails are dropped at parse', () => {
    const sums = fixtureRows('sums.json');
    // The queries never ask for a contributor's columns; a row that carried them is read the same.
    const withContact = sums.map((row) => ({
      ...row,
      con_name: 'Fixture Person',
      con_city_nm: 'Testville',
      con_zip_cd: '00000',
      con_empr: '123 Fixture St',
      phone: '555-0100',
      email: 'fixture@example.test',
    }));
    const input = JSON.stringify(withContact);
    for (const value of CONTACT_VALUES) {
      expect(input).toContain(value);
    }
    const filers = savedFilers();
    const committees = new Map(
      filers.flatMap((filer) => filer.committeeIds.map((id) => [id, filer.filerId] as const)),
    );
    const parsed = parseSumRows(withContact, (id) => committees.get(id) ?? null);
    expect(parsed.parts.length).toBeGreaterThan(0);
    for (const text of stringsOf(parsed)) {
      for (const value of CONTACT_VALUES) {
        expect(text).not.toContain(value);
      }
      expect(looksPersonal(text), text).toBe(false);
    }
  });

  it("an individual's rows leave the adapter only as one total per filer and class, with no name", async () => {
    const filers = savedFilers();
    const classifier = recordingClassifier();
    const adapter = createCaLaethicsAdapter({ recordedFields: RECORDED, classifier });
    const ctx = context(fakeFetcher([metadataRoute(), dataRoute()]));
    const listed = await collect(adapter.filers(ctx));
    const rows = await collect(adapter.contributions(ctx, window(listed.map((f) => f.filerId))));
    const expected = expectedCents(filers);
    expect(rows.map((row) => [row.filerId, row.amountCents])).toEqual(
      [...expected.entries()].sort(([a], [b]) => (a < b ? -1 : 1)),
    );
    for (const row of rows) {
      expect(row.contributorClass).toBe(LAC_UNCLASSIFIED);
      expect(row.organisationName).toBeNull();
      expect(row.industryKey).toBeNull();
      expect(row.contributorsCapped).toBeNull();
    }
    // Nothing of the dataset reaches the classifier: no class is filed and no text is read.
    expect(classifier.texts).toEqual([]);
    expect(classifier.hashes()).toBe(0);
    expect(adapter.report().categoryCents).toEqual({ rule: 0, model: 0, none: 0 });
  });

  it("every class in the capture's codes file is in the profile", () => {
    const codes = fixtureRows('codes.json');
    expect(codes.length).toBeGreaterThan(0);
    for (const row of codes) {
      const schedule = str(row, 'schedule');
      const known =
        (LAC_CONTRIBUTION_SCHEDULES as readonly string[]).includes(schedule) ||
        Object.hasOwn(LAC_NOT_CONTRIBUTION, schedule);
      expect(known, schedule).toBe(true);
    }
    expect(caLaethicsProfile.classes).toEqual({ [LAC_UNCLASSIFIED]: 'unclassified' });
    const parts = parseSumRows(fixtureRows('sums.json'), (id) => `${id}-2022`).parts;
    const rows = parts.map((part) => ({
      ...part,
      contributorClass: LAC_UNCLASSIFIED,
      organisationName: null,
      industryKey: null,
      contributorsCapped: null,
    }));
    const classified = classify(rows, caLaethicsProfile);
    expect(classified.unknownClasses).toEqual([]);
    expect(classified.rows.every((row) => row.category === 'unclassified')).toBe(true);
  });

  it('loans, miscellaneous increases, zeros and returned contributions add nothing, each counted', () => {
    const sums = fixtureRows('sums.json');
    const parsed = parseSumRows(sums, (id) => `${id}-2022`);
    const count = (test: (row: Row) => boolean): number =>
      sums.filter(test).reduce((total, row) => total + Number(str(row, 'row_count')), 0);
    const schedule = (row: Row): string => str(row, 'schedule');
    const contribution = (row: Row): boolean =>
      (LAC_CONTRIBUTION_SCHEDULES as readonly string[]).includes(schedule(row));
    expect(parsed.dropped['loan'] ?? 0).toBe(count((row) => schedule(row) === 'B'));
    expect(parsed.dropped['other_receipt'] ?? 0).toBe(count((row) => schedule(row) === 'I'));
    expect(parsed.dropped['refund'] ?? 0).toBe(
      count(
        (row) =>
          contribution(row) && row['positive'] === false && parseCents(str(row, 'amount_sum')) < 0,
      ),
    );
    expect(parsed.dropped['zero_amount'] ?? 0).toBe(
      count(
        (row) =>
          contribution(row) &&
          row['positive'] === false &&
          parseCents(str(row, 'amount_sum')) === 0,
      ),
    );
    expect(parsed.dropped['loan']).toBeGreaterThan(0);
    expect(parsed.dropped['refund']).toBeGreaterThan(0);
    expect(parsed.parts.length).toBe(
      sums.filter((row) => contribution(row) && row['positive'] === true).length,
    );
    expect(parsed.parts.every((part) => part.amountCents > 0)).toBe(true);
  });

  it('non-monetary contributions count in the total (in kind)', () => {
    const sums = fixtureRows('sums.json');
    const inKind = sums.find((row) => str(row, 'schedule') === 'C' && row['positive'] === true);
    expect(inKind).toBeDefined();
    const parsed = parseSumRows([inKind], (id) => `${id}-2022`);
    expect(parsed.parts.map((part) => part.amountCents)).toEqual([
      parseCents(str(inKind, 'amount_sum')),
    ]);
  });

  it('a part is dated by its latest receipt, or by its statement when that date is past the period', () => {
    const [row] = fixtureRows('sums.json').filter(
      (saved) => str(saved, 'schedule') === 'A' && saved['positive'] === true,
    );
    if (row === undefined) throw new Error('empty fixture');
    const periodEnd = str(row, 'per_end_date').slice(0, 10);
    const [kept] = parseSumRows([row], (id) => `${id}-2022`).parts;
    expect(kept?.date).toBe(str(row, 'last_date').slice(0, 10));
    expect(kept?.reportId).toBe(`${str(row, 'cmt_id')}-${periodEnd.replaceAll('-', '')}`);
    const [late] = parseSumRows(
      [{ ...row, last_date: '2062-01-01T00:00:00.000' }],
      (id) => `${id}-2022`,
    ).parts;
    expect(late?.date).toBe(periodEnd);
  });

  it('a sum that is not whole cents fails amount_format', () => {
    const [row] = fixtureRows('sums.json').filter(
      (saved) => str(saved, 'schedule') === 'A' && saved['positive'] === true,
    );
    expect(() => parseSumRows([{ ...row, amount_sum: '12.345' }], (id) => `${id}-2022`)).toThrow(
      CaLaethicsError,
    );
  });

  it('each statement counts once: the dataset holds a statement as last filed, so no line is a repeat', async () => {
    expect(caLaethicsProfile.duplicateRule).toBe('none');
    const adapter = createCaLaethicsAdapter({ recordedFields: RECORDED });
    const ctx = context(fakeFetcher([metadataRoute(), dataRoute()]));
    const listed = await collect(adapter.filers(ctx));
    const rows = await collect(adapter.contributions(ctx, window(listed.map((f) => f.filerId))));
    const total = rows.reduce((sum, row) => sum + row.amountCents, 0);
    const expected = [...expectedCents(savedFilers()).values()].reduce((a, b) => a + b, 0);
    expect(total).toBe(expected);
    expect(adapter.report().duplicatesRemoved).toBe(0);
    // No statement totals are published: the run stores no_second_source for every person cycle.
    expect('summaries' in adapter).toBe(false);
  });
});

describe('the ca-laethics filers and queries', () => {
  it("one candidate's primary and general committees for one office and year are one filer", () => {
    const rows = fixtureRows('filers.json');
    const filers = savedFilers();
    expect(filers.length).toBeGreaterThan(1);
    const committees = new Set(rows.map((row) => str(row, 'cmt_id')));
    expect(filers.flatMap((filer) => filer.committeeIds).sort()).toEqual([...committees].sort());
    for (const filer of filers) {
      expect(filer.committeeIds.length).toBe(2);
      expect(filer.filerId).toBe(`${filer.committeeIds[0] ?? ''}-2022`);
      expect(filer.electionYear).toBe(2022);
      expect(filer.jurisdictionText).toBeNull();
      expect(caLaethicsProfile.chamberOf(filer.officeText)).toBeNull();
    }
  });

  it('a filer whose office text names no covered office type is not listed and is counted', () => {
    const [row] = fixtureRows('filers.json');
    const parsed = parseFilerRows(
      [row, { ...row, cmt_id: '1', seat_desc: 'Neighborhood Council Member', row_count: '7' }],
      2026,
    );
    expect(parsed.filers.map((filer) => filer.committeeIds)).toEqual([[str(row, 'cmt_id')]]);
    expect(parsed.dropped['office_not_covered']).toBe(7);
  });

  it("an election after the run's year or before the floor lists no filer", () => {
    const [row] = fixtureRows('filers.json');
    const parsed = parseFilerRows(
      [
        { ...row, election_date: '2028-03-07T00:00:00.000', row_count: '3' },
        { ...row, election_date: '2017-03-07T00:00:00.000', row_count: '2' },
      ],
      2026,
    );
    expect(parsed.filers).toEqual([]);
    expect(parsed.dropped['filer_out_of_years']).toBe(5);
  });

  it('a row with no committee id is counted, never listed', () => {
    const [row] = fixtureRows('filers.json');
    const withoutId = Object.fromEntries(
      Object.entries({ ...row, row_count: '4' }).filter(([key]) => key !== 'cmt_id'),
    );
    const parsed = parseFilerRows([withoutId], 2026);
    expect(parsed.filers).toEqual([]);
    expect(parsed.dropped['filer_id_missing']).toBe(4);
  });

  it("the live queries select no contributor's, intermediary's, memo or description column", async () => {
    const fetcher = fakeFetcher([metadataRoute(), dataRoute()]);
    const adapter = createCaLaethicsAdapter({ recordedFields: RECORDED });
    const ctx = context(fetcher);
    const listed = await collect(adapter.filers(ctx));
    await collect(adapter.contributions(ctx, window(listed.map((f) => f.filerId))));
    const data = fetcher.urls.filter((url) => url.startsWith(LAC_CF));
    expect(data.length).toBeGreaterThan(1);
    for (const url of data) {
      const params = new URL(url).searchParams;
      const named = ['$select', '$where', '$group', '$order']
        .map((key) => params.get(key) ?? '')
        .join(' ');
      for (const column of NEVER_READ) {
        expect(named.split(/[^a-z_]+/u)).not.toContain(column);
      }
      expect(params.get('$where')).toContain("cmt_type='C'");
    }
    for (const column of NEVER_READ) {
      expect(LAC_COLUMNS).not.toContain(column);
    }
  });

  it('a page of exactly 50,000 rows asks for the next page with $offset and the same $order', async () => {
    const [row] = fixtureRows('filers.json');
    const full = JSON.stringify(Array.from({ length: SOCRATA_PAGE_ROWS }, () => row));
    let calls = 0;
    const paged: Route = (url) => {
      if (url.searchParams.get('$select') !== FILER_SELECT.join(',')) return null;
      calls += 1;
      return { body: url.searchParams.get('$offset') === '0' ? full : '[]' };
    };
    const fetcher = fakeFetcher([metadataRoute(), paged]);
    const adapter = createCaLaethicsAdapter({ recordedFields: RECORDED });
    await collect(adapter.filers(context(fetcher)));
    expect(calls).toBe(2);
    const second = new URL(fetcher.urls[fetcher.urls.length - 1] ?? '');
    expect(second.searchParams.get('$offset')).toBe(String(SOCRATA_PAGE_ROWS));
    expect(second.searchParams.get('$order')).toBe(
      new URL(fetcher.urls[1] ?? '').searchParams.get('$order'),
    );
  });

  it('a selected column missing from the header fails with CaLaethicsFieldsChanged', async () => {
    const missing = metadataColumns().filter((column) => column !== 'seat_desc');
    const adapter = createCaLaethicsAdapter({ recordedFields: RECORDED });
    const ctx = context(fakeFetcher([metadataRoute(missing), dataRoute()]));
    await expect(collect(adapter.filers(ctx))).rejects.toThrow(CaLaethicsFieldsChanged);
    // A column the recorded field list leaves out fails the same way.
    const unrecorded = createCaLaethicsAdapter({
      recordedFields: () => Promise.resolve(missing),
    });
    await expect(
      collect(unrecorded.filers(context(fakeFetcher([metadataRoute(), dataRoute()])))),
    ).rejects.toThrow(CaLaethicsFieldsChanged);
  });

  it('a window whose rule is not latest_campaign is refused', async () => {
    const adapter = createCaLaethicsAdapter({ recordedFields: RECORDED });
    const ctx = context(fakeFetcher([metadataRoute(), dataRoute()]));
    await expect(
      collect(adapter.contributions(ctx, window(['1439296-2022'], 'two_year_dated'))),
    ).rejects.toThrow(CaLaethicsError);
  });

  it('a window of another year reads no committee of a filer of 2022', async () => {
    const fetcher = fakeFetcher([metadataRoute(), dataRoute()]);
    const adapter = createCaLaethicsAdapter({ recordedFields: RECORDED });
    const ctx = context(fetcher);
    const listed = await collect(adapter.filers(ctx));
    const other = { ...window(listed.map((f) => f.filerId)), cycle: 2024 };
    expect(await collect(adapter.contributions(ctx, other))).toEqual([]);
    expect(fetcher.urls.some((url) => url.includes('amount_sum'))).toBe(false);
  });

  it('the adapter writes nothing to the bucket and never calls fetch()', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher([
      metadataRoute(),
      dataRoute({ lastModified: 'Mon, 21 Dec 2026 14:38:43 GMT' }),
    ]);
    const adapter = createCaLaethicsAdapter({ recordedFields: RECORDED });
    const ctx = context(fetcher, bucket);
    const listed = await collect(adapter.filers(ctx));
    await collect(adapter.contributions(ctx, window(listed.map((f) => f.filerId))));
    expect(bucket.keys()).toEqual([]);
    expect(fetcher.fetchCalls).toBe(0);
    expect(fetcher.downloadCalls).toBe(0);
    const report = adapter.report();
    expect(report.datasets).toEqual({
      'ca-laethics-cf': { edition: '2026-12-21', downloaded_on: TODAY, source_url: LAC_CF },
    });
    expect(report.requests).toBe(fetcher.urls.length);
    expect(report.rowsRead).toBeGreaterThan(0);
  });
});

describe('the ca-laethics join of local people', () => {
  it('a local filer resolves to its jurisdiction and office type', () => {
    const council = filerOf('City Council Member - District 11', 'Park');
    const school = filerOf('LAUSD Board Member', 'Gonez');
    expect(laLocalOfficeOf(council.officeText)).toEqual({
      officeTypeId: 'city-council',
      jurisdictionName: 'Los Angeles city',
      district: '11',
    });
    expect(laLocalOfficeOf(school.officeText)).toMatchObject({
      officeTypeId: 'school-board',
      jurisdictionName: 'Los Angeles Unified School District',
    });
    expect(laLocalOfficeOf('Mayor')).toEqual({
      officeTypeId: 'mayor',
      jurisdictionName: 'Los Angeles city',
      district: null,
    });
    const councilPerson = localPerson('roster:ca-la-council:fixture-1', council, CITY.source_key);
    // The school board office has no seat of its own: its holders carry no district.
    const schoolPerson = localPerson('roster:ca-lausd:fixture-2', school, SCHOOL.source_key, {
      localDistrict: null,
    });
    const { proposals } = propose([councilPerson, schoolPerson], savedFilers());
    expect(proposals.map((p) => [p.personKey, p.filerId, p.tier, p.outcome])).toEqual([
      [councilPerson.personKey, council.filerId, 'jurisdiction_office_full_name', 'proposed'],
      [schoolPerson.personKey, school.filerId, 'jurisdiction_office_full_name', 'proposed'],
    ]);
    expect(proposals.every((p) => p.cycle === 2022)).toBe(true);
  });

  it('the city and the county of one name are told apart by their kind', () => {
    const council = filerOf('City Council Member - District 11', 'Park');
    const person = localPerson('roster:ca-la-council:fixture-1', council, CITY.source_key);
    // "Los Angeles city" names the city's kind, so the county of the same name is not a match.
    expect(jurisdictionMatches(LAC_CITY, [CITY, SCHOOL, COUNTY])).toEqual([CITY.source_key]);
    const { proposals } = propose([person], savedFilers(), [CITY, SCHOOL, COUNTY]);
    expect(proposals.map((p) => [p.filerId, p.tier, p.outcome])).toEqual([
      [council.filerId, 'jurisdiction_office_full_name', 'proposed'],
    ]);
  });

  it('a filer whose jurisdiction name matches two jurisdictions is not linked', () => {
    const council = filerOf('City Council Member - District 11', 'Park');
    const person = localPerson('roster:ca-la-council:fixture-1', council, CITY.source_key);
    // A made-up second city of the same compared name: "Los Angeles city" names two of them.
    const twin: JurisdictionName = {
      source_key: 'census:fixture-city',
      name: 'City of Los Angeles',
      kind: 'city',
    };
    const jurisdictions = [CITY, SCHOOL, COUNTY, twin];
    expect(
      ambiguousJurisdictionFilers({
        filers: [council],
        profile: caLaethicsProfile,
        jurisdictions,
      }),
    ).toBe(1);
    const onlyTier = { ...caLaethicsProfile, tiers: ['jurisdiction_office_full_name'] as const };
    expect(propose([person], savedFilers(), jurisdictions, onlyTier)).toEqual({
      proposals: [],
      noFiler: [person.personKey],
    });
    // The profile's own tiers then try the full name, a proposal held for a hand decision.
    const { proposals } = propose([person], savedFilers(), jurisdictions);
    expect(proposals.map((p) => [p.tier, p.outcome])).toEqual([
      ['full_name', 'office_unconfirmed'],
    ]);
  });

  it('a local person is linked only through jurisdiction_office_full_name or full_name', () => {
    const council = filerOf('City Council Member - District 11', 'Park');
    const person = localPerson('roster:ca-la-council:fixture-1', council, CITY.source_key);
    const elsewhere = localPerson('roster:ca-la-council:fixture-3', council, CITY.source_key, {
      officeTypeId: 'mayor',
      localDistrict: null,
    });
    const { proposals } = propose([person, elsewhere], savedFilers());
    expect(proposals.length).toBeGreaterThan(0);
    for (const proposal of proposals) {
      expect(['jurisdiction_office_full_name', 'full_name']).toContain(proposal.tier);
    }
    // A mayor of the same name is not the council campaign's on the jurisdiction tier.
    expect(
      proposals.filter(
        (p) => p.personKey === elsewhere.personKey && p.tier === 'jurisdiction_office_full_name',
      ),
    ).toEqual([]);
  });

  it("a council filer links to the holder of its district and not the other district's", () => {
    const council = filerOf('City Council Member - District 11', 'Park');
    const holder = localPerson('roster:ca-la-council:fixture-1', council, CITY.source_key);
    const otherSeat = localPerson('roster:ca-la-council:fixture-4', council, CITY.source_key, {
      localDistrict: 'district-13',
    });
    const onlyTier = { ...caLaethicsProfile, tiers: ['jurisdiction_office_full_name'] as const };
    const { proposals, noFiler } = propose(
      [holder, otherSeat],
      [council],
      [CITY, SCHOOL],
      onlyTier,
    );
    expect(proposals.map((p) => [p.personKey, p.outcome])).toEqual([
      [holder.personKey, 'proposed'],
    ]);
    expect(noFiler).toEqual([otherSeat.personKey]);
  });

  it('a filer whose family name matches and whose given name does not is queued, not linked', () => {
    const council = filerOf('City Council Member - District 11', 'Park');
    const someone = localPerson('roster:ca-la-council:fixture-5', council, CITY.source_key, {
      firstName: 'Fixture',
      name: 'Fixture Park',
    });
    // The office, jurisdiction, seat and family name agree; the given name does not, so neither
    // local tier proposes the filer and the person waits in the queue with no filer.
    const { proposals, noFiler } = propose([someone], [council]);
    expect(proposals).toEqual([]);
    expect(noFiler).toEqual([someone.personKey]);
    const used = usedLinks({
      state: 'CA-LAC',
      rule: 'latest_campaign',
      proposals,
      noFiler,
      entries: [],
      filers: new Map([[council.filerId, council]]),
    });
    expect(used.links).toEqual([]);
    expect(used.queue.map((entry) => [entry.kind, entry.personKey])).toEqual([
      ['state_no_filer', someone.personKey],
    ]);
    // With the given name the filer's, the same person is proposed, still only for review.
    const named = propose([{ ...someone, firstName: namesOf(council).first }], [council]);
    expect(named.proposals.map((p) => [p.tier, p.outcome])).toEqual([
      ['jurisdiction_office_full_name', 'proposed'],
    ]);
  });
});

describe('the ca-laethics receipts', () => {
  async function savedRows() {
    const adapter = createCaLaethicsAdapter({ recordedFields: RECORDED });
    const ctx = context(fakeFetcher([metadataRoute(), dataRoute()]));
    const listed = await collect(adapter.filers(ctx));
    const rows = await collect(adapter.contributions(ctx, window(listed.map((f) => f.filerId))));
    return { rows, filerIds: listed.map((f) => f.filerId).sort() };
  }

  function links(filerIds: readonly string[]): UsedLink[] {
    return filerIds.map((filerId, i) => ({
      personKey: `roster:ca-la-fixture-${String(i + 1)}`,
      filerId,
      cycle: CYCLE,
      method: 'state_rule',
      reviewedOn: '2026-12-01',
      committeeName: 'Fixture Campaign',
    }));
  }

  it('an unreviewed spelling is never named', async () => {
    const { rows, filerIds } = await savedRows();
    const classified = classify(rows, caLaethicsProfile);
    // Even with a reviewed table, no row carries a name to match: every dollar is unclassified.
    const donors = donorIndex({
      state: 'CA-LAC',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:CA-LAC:fixture-donor-1',
          name: 'Fixture Donor 1',
          spellings: ['Fixture Organisation'],
          decidedOn: '2026-12-01',
        },
      ],
    });
    const built = buildStateReceipts({
      state: 'CA-LAC',
      scopeEntry: testScope,
      profile: caLaethicsProfile,
      links: links(filerIds),
      windows: [window(filerIds)],
      rows: classified.rows,
      spending: [],
      donors,
      today: TODAY,
      now: NOW.toISOString(),
    });
    expect(built.receipts).toEqual([]);
    expect(built.unnamedOrgCents).toBe(0);
    expect(rows.every((row) => row.organisationName === null)).toBe(true);
    expect(JSON.stringify(built)).not.toContain(spellingKey('Fixture Organisation'));
  });

  it("the report link is on a host of the scope's official_hosts", async () => {
    const { rows } = await savedRows();
    const first = rows[0];
    if (first === undefined) throw new Error('empty fixture');
    // The dataset carries no statement id: every row links to the scope's search page.
    expect(caLaethicsProfile.reportUrl(first.reportId, first.filerId)).toBeNull();
    const link =
      caLaethicsProfile.reportUrl(first.reportId, first.filerId) ?? testScope.state_site_url;
    expect(hostAllowed(link, testScope.official_hosts)).toBe(true);
  });
});

describe('the ca-laethics registry entry', () => {
  it('the entry, its id, its scope and its profile', () => {
    expect(caLaethicsEntry.id).toBe('ca-laethics');
    expect(caLaethicsEntry.state).toBe('CA');
    expect(caLaethicsEntry.scope).toBe('CA-LAC');
    expect(STATE_ADAPTER_ID_PATTERN.test(caLaethicsEntry.id)).toBe(true);
    const registry = [
      ...STATE_ADAPTERS.filter((entry) => entry.id !== caLaethicsEntry.id),
      caLaethicsEntry,
    ];
    expect(() => {
      assertAdapterRegistry(registry);
    }).not.toThrow();
    expect(stateAdapterFor('CA-LAC', registry)).toBe(caLaethicsEntry);
    expect(stateAdapterFor('CA', registry)?.id).toBe('ca-calaccess');
    expect(caLaethicsEntry.profile).toBe(caLaethicsProfile);
    expect(caLaethicsProfile.datasets).toEqual([
      'ca-laethics-cf',
      'ca-laethics-expenditures',
      'ca-laethics-statements',
    ]);
    expect(caLaethicsProfile.tiers).toEqual(['jurisdiction_office_full_name', 'full_name']);
    expect(caLaethicsProfile.statewideOfficeOf?.('Mayor')).toBeNull();
    expect(caLaethicsEntry.create(unclassifiedStateClassifier())).not.toBe(
      caLaethicsEntry.create(unclassifiedStateClassifier()),
    );
  });

  it('every office text in the capture names a local office type of data/office-types.yaml', () => {
    const local = loadLocalOfficeTypes(REPO_ROOT);
    const texts = fixtureRows('offices.json')
      .map((row) => row['seat_desc'])
      .filter((text): text is string => typeof text === 'string');
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts) {
      const office = laLocalOfficeOf(text);
      expect(office, text).not.toBeNull();
      expect(local.has(office?.officeTypeId ?? '')).toBe(true);
    }
    for (const text of ['Governor', 'State Senator', 'City Council Member']) {
      expect(laLocalOfficeOf(text), text).toBeNull();
    }
  });

  it('every column the adapter names is in the fields list data/sources.yaml records for its dataset', async () => {
    const sources = await loadSources();
    const fields = sources.find((entry) => entry.id === 'ca-laethics-cf')?.fields ?? null;
    expect(fields).not.toBeNull();
    const recorded = new Set(fields ?? []);
    expect(LAC_COLUMNS.filter((column) => !recorded.has(column))).toEqual([]);
    const metadata = new Set(metadataColumns());
    expect(LAC_COLUMNS.filter((column) => !metadata.has(column))).toEqual([]);
  });

  it("the scope's report dates parse and name their scope", () => {
    const files = loadStateReportDates(REPO_ROOT, ['CA-LAC']);
    const file = files.get('CA-LAC');
    expect(file?.state).toBe('CA-LAC');
    expect(file?.dates.length).toBeGreaterThan(0);
  });

  it('every committed fixture under __fixtures__/ca-lac has a sidecar of the six allowed keys, and no zz- file is left', async () => {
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
      // No query names a contributor: nothing is redacted, only cut.
      expect(
        (meta.transformations ?? []).filter((entry) => entry.startsWith('redacted: ')),
      ).toEqual([]);
      const rows = JSON.parse(readFileSync(path, 'utf8')) as unknown;
      if (Array.isArray(rows) && name !== 'codes.json' && name !== 'offices.json') {
        expect(rows.length, name).toBeLessThanOrEqual(20);
      }
    }
  });
});
