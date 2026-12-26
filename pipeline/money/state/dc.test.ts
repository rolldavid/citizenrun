// The District of Columbia Office of Campaign Finance adapter (`dc-ocf`, PIPE-money-state) of the
// scope DC, on the saved answers of the contributions table under __fixtures__/dc: the office read
// from a committee's name, the filers, the receipts, the queries it sends, the join of Council
// members and commissioners, the receipt links and the registry entry. No case fetches: a fake
// fetcher serves the saved answers by query.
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
  ARCGIS_PAGE_ROWS,
  DC_COLUMNS,
  DC_CONTRIBUTION_TYPES,
  DC_LAYER,
  DC_METADATA,
  DC_QUERY,
  DC_TRANSFER_CLASSES,
  DC_UNCLASSIFIED,
  DcOcfError,
  DcOcfFieldsChanged,
  createDcOcfAdapter,
  dcChamberOf,
  dcCommitteeExcluded,
  dcLocalOfficeOf,
  dcOcfEntry,
  dcOcfProfile,
  dcOfficeOf,
  dcStatewideOfficeOf,
  ownReportCandidate,
  parseDcRow,
  parseFilerGroups,
} from '../../sources/states/dc-ocf.ts';
import type { DcFiler, DcReader } from '../../sources/states/dc-ocf.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample, SidecarSchema } from '../../testing/saved-sample.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import { STATE_ADAPTERS, assertAdapterRegistry, stateAdapterFor } from './adapters.ts';
import type { StatePerson } from './inputs.ts';
import { STATE_SCOPE_STATEWIDE_TYPES } from './inputs.ts';
import { proposeLinks, usedLinks } from './join.ts';
import type { UsedLink } from './join.ts';
import { loadLocalOfficeTypes } from './local.ts';
import type { JurisdictionName } from './local.ts';
import { buildStateReceipts, classify, donorIndex, spellingKey } from './rows.ts';
import { unclassifiedStateClassifier } from './rows-individuals.ts';
import { STATE_ADAPTER_ID_PATTERN } from './types.ts';
import type { StateClassifier, StateFiler, StateScopeEntry, StateWindow } from './types.ts';

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'dc');
const REPO_ROOT = join(import.meta.dirname, '..', '..', '..');
const NOW = new Date('2026-12-21T12:00:00.000Z');
const TODAY = '2026-12-21';
const CYCLE = 2026;
const NO_PAIRS: ReadonlySet<string> = new Set();
const CONTACT_VALUES = ['123 Fixture St', 'Testville', '00000', '555-0100', 'fixture@example.test'];
/** Every column of the table that holds an address, a place or a coordinate. */
const NEVER_READ = [
  'ADDRESS',
  'FULLADDRESS',
  'WARD',
  'EMPLOYERADDRESS',
  'ADDRESS_ID',
  'XCOORD',
  'YCOORD',
  'LATITUDE',
  'LONGITUDE',
  'GIS_LAST_MOD_DTTM',
];
const EMPLOYER_CODE = 'fixture-industry';

/** A scope built here: the adapter's links are read against it, never data/funding/scopes.yaml. */
const testScope: StateScopeEntry = {
  scope: 'DC',
  topic_lines_live: false,
  window_rule: 'latest_campaign',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/search',
  local: { jurisdictions: ['census:124214'] },
};

/** The District's city, whose local offices the scope covers, and a second jurisdiction of its name. */
const CITY: JurisdictionName = { source_key: 'census:124214', name: 'Washington city' };
const SAME_NAME: JurisdictionName = { source_key: 'fixture:washington', name: 'Washington town' };

type Attributes = Record<string, unknown>;

function fixtureText(name: string): string {
  return readFileSync(join(FIXTURE_DIR, name), 'utf8');
}

function features(name: string): Attributes[] {
  const answer = JSON.parse(fixtureText(name)) as { features: { attributes: Attributes }[] };
  return answer.features.map((feature) => feature.attributes);
}

function metadataFields(): string[] {
  return (JSON.parse(fixtureText('metadata.json')) as { fields: { name: string }[] }).fields.map(
    (field) => field.name,
  );
}

function str(row: Attributes | undefined, key: string): string {
  const value = row?.[key];
  if (typeof value !== 'string') {
    throw new Error(`the fixture row has no ${key}`);
  }
  return value;
}

// ---------------------------------------------------------------------------------------------
// The fake fetcher and context

type FakeFetcher = Fetcher & {
  readonly urls: string[];
  readonly fetchCalls: number;
  readonly downloadCalls: number;
};

type Answer = { body: string; lastModified?: string | null };
type Route = (url: URL) => Answer | null;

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

function metadataRoute(fields: readonly string[] = metadataFields()): Route {
  return (url) =>
    url.href === DC_METADATA
      ? { body: JSON.stringify({ fields: fields.map((name) => ({ name })) }) }
      : null;
}

function featureSet(rows: readonly Attributes[], exceeded = false): string {
  return JSON.stringify({
    exceededTransferLimit: exceeded,
    features: rows.map((attributes) => ({ attributes })),
  });
}

/** The committee names of a row query's `COMMITTEENAME IN (...)`, quotes undoubled. */
function committeesOf(where: string): string[] {
  const list = /COMMITTEENAME IN \((.*)\) AND OBJECTID/u.exec(where)?.[1] ?? '';
  return [...list.matchAll(/'((?:[^']|'')*)'/gu)].map((match) =>
    (match[1] ?? '').replaceAll("''", "'"),
  );
}

/**
 * The table's queries: a statistics query answered with the saved groups of the capture year (none
 * for another year), a row query with the saved receipts of its committees after its row id, at
 * most `pageRows` a page.
 */
function queryRoute(
  opts: {
    groups?: readonly Attributes[];
    receipts?: readonly Attributes[];
    pageRows?: number;
    truncated?: boolean;
    lastModified?: string;
  } = {},
): Route {
  const groups = opts.groups ?? features('filers.json');
  const receipts = opts.receipts ?? features('contributions.json');
  const pageRows = opts.pageRows ?? ARCGIS_PAGE_ROWS;
  return (url) => {
    if (`${url.origin}${url.pathname}` !== DC_QUERY) return null;
    const where = url.searchParams.get('where') ?? '';
    const lastModified = opts.lastModified ?? null;
    if (url.searchParams.has('outStatistics')) {
      if (!where.startsWith(`ELECTIONYEAR = ${String(CYCLE)}`)) {
        return { body: featureSet([]), lastModified };
      }
      if (where.endsWith('CANDIDATENAME IS NOT NULL')) {
        return { body: featureSet(groups.filter((g) => g['CANDIDATENAME'] !== null)) };
      }
      if (where.endsWith('CANDIDATENAME IS NULL')) {
        return { body: featureSet(groups.filter((g) => g['CANDIDATENAME'] === null)) };
      }
      return {
        body: featureSet(opts.truncated === true ? [] : groups, opts.truncated),
        lastModified,
      };
    }
    const after = Number(/OBJECTID > (\d+)/u.exec(where)?.[1] ?? 'NaN');
    const names = new Set(committeesOf(where));
    const year = /^ELECTIONYEAR = (\d{4})/u.exec(where)?.[1];
    const matching = receipts.filter(
      (row) =>
        String(row['ELECTIONYEAR']) === year &&
        names.has(str(row, 'COMMITTEENAME')) &&
        Number(row['OBJECTID']) > after,
    );
    const page = matching.slice(0, pageRows);
    return { body: featureSet(page, matching.length > pageRows), lastModified };
  };
}

const RECORDED = (): Promise<readonly string[] | null> => Promise.resolve(metadataFields());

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

function savedFilers(): DcFiler[] {
  return parseFilerGroups(features('filers.json'), 2026).filers;
}

/** The saved filer whose candidate's name starts with `name`. */
function filerOf(name: string): DcFiler {
  const found = savedFilers().find((filer) => filer.candidateName.startsWith(name));
  if (found === undefined) {
    throw new Error('filers.json holds no such filer');
  }
  return found;
}

function namesOf(filer: StateFiler): { first: string; last: string } {
  const parts = filer.candidateName.split(' ');
  return { first: parts[0] ?? '', last: parts[parts.length - 1] ?? '' };
}

function councilMember(
  key: string,
  filer: StateFiler,
  extra: Partial<StatePerson> = {},
): StatePerson {
  const { first, last } = namesOf(filer);
  return {
    personKey: key,
    role: 'officeholder',
    name: `${first} ${last}`,
    firstName: first,
    lastName: last,
    officeKey: 'dc-council-fixture',
    chamber: 'senate',
    officeTypeId: 'state-senate',
    district: filer.district === null ? null : Number(filer.district),
    raceKey: null,
    electionKey: null,
    electionYear: null,
    ...extra,
  };
}

function commissioner(
  key: string,
  filer: StateFiler,
  extra: Partial<StatePerson> = {},
): StatePerson {
  const { first, last } = namesOf(filer);
  return {
    personKey: key,
    role: 'officeholder',
    name: `${first} ${last}`,
    firstName: first,
    lastName: last,
    officeKey: 'dc-anc-fixture',
    chamber: null,
    officeTypeId: 'city-council',
    district: null,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    jurisdictionKey: CITY.source_key,
    localDistrict: '6B04',
    ...extra,
  };
}

function propose(
  persons: readonly StatePerson[],
  filers: readonly StateFiler[],
  jurisdictions: readonly JurisdictionName[] = [CITY],
  profile = dcOcfProfile,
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

/** A commissioner's campaign made here: the saved year holds no committee naming the commission. */
function ancFiler(): DcFiler {
  const filer = parseFilerGroups(
    [
      {
        COMMITTEENAME: 'Fixture Person for ANC 6B04',
        CANDIDATENAME: 'Fixture Person',
        ELECTIONYEAR: CYCLE,
        ROW_COUNT: 3,
      },
    ],
    2026,
  ).filers[0];
  if (filer === undefined) throw new Error('no commissioner filer');
  return filer;
}

function reader(
  classifier: StateClassifier = recordingClassifier({ 'Fixture Organisation': EMPLOYER_CODE }),
) {
  return { classifier, count: true, text: true } satisfies DcReader;
}

/** The expected cents of each filer and class: its committees' saved receipts above zero. */
function expectedCents(filers: readonly DcFiler[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const row of features('contributions.json')) {
    const filer = filers.find((f) =>
      f.committees.some((c) => c.committee === row['COMMITTEENAME']),
    );
    const amount = Number(row['AMOUNT']);
    if (filer === undefined || !(amount > 0)) continue;
    const key = `${filer.filerId}|${str(row, 'CONTRIBUTORTYPE')}`;
    out.set(key, (out.get(key) ?? 0) + amount * 100);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------

describe('the dc-ocf office read from a committee name', () => {
  it("a committee's name states its office, ward or single member district", () => {
    expect(dcOfficeOf('Murphy For Ward 6, Inc.')).toEqual({ kind: 'council_ward', district: '6' });
    expect(dcOfficeOf('Lauren Rogers for W5')).toEqual({ kind: 'council_ward', district: '5' });
    expect(dcOfficeOf('Abi-Ananiah Prudent for DC Chair')?.kind).toBe('council_chair');
    expect(dcOfficeOf('Paul Trantham for Member At-Large')?.kind).toBe('council_at_large');
    expect(dcOfficeOf('Doug Sloan 4 DC Council')?.kind).toBe('council');
    expect(dcOfficeOf('Eric Goulet for Ward 3 State Board of Education')).toEqual({
      kind: 'state_board_of_education',
      district: '3',
    });
    expect(dcOfficeOf('Fixture Person for ANC 6B04')).toEqual({ kind: 'anc', district: '6B04' });
    expect(dcOfficeOf('Rivera for DC Attorney General')?.kind).toBe('attorney_general');
    expect(dcOfficeOf('Chef Charles Breedlove for Mayor')?.kind).toBe('mayor');
    expect(dcOfficeOf('Franklin for U.S. Senate')?.kind).toBe('federal');
    expect(dcOfficeOf('Free DC Slate')?.kind).toBe('party');
    expect(dcOfficeOf('Committee to Elect Nina Taylor')).toBeNull();
    expect(dcOfficeOf(null)).toBeNull();
  });

  it('the Council is the one chamber; the commission is local; the Attorney General and the board are statewide', () => {
    expect(dcChamberOf('Murphy For Ward 6, Inc.')).toBe('senate');
    expect(dcChamberOf('Mendelson for Chairman 2026')).toBe('senate');
    expect(dcChamberOf('Fixture Person for ANC 6B04')).toBeNull();
    expect(dcChamberOf('Committee to Elect Nina Taylor')).toBeNull();
    expect(dcLocalOfficeOf('Fixture Person for ANC 6B04')).toEqual({
      officeTypeId: 'city-council',
      jurisdictionName: 'Washington city',
      district: '6B04',
    });
    expect(dcLocalOfficeOf('Murphy For Ward 6, Inc.')).toBeNull();
    expect(dcStatewideOfficeOf('Rivera for DC Attorney General')).toBe('attorney-general');
    expect(dcStatewideOfficeOf('David Parker for Board of Education')).toBe(
      'state-education-board',
    );
    expect(dcStatewideOfficeOf('Chef Charles Breedlove for Mayor')).toBeNull();
    for (const type of ['attorney-general', 'state-education-board']) {
      expect(STATE_SCOPE_STATEWIDE_TYPES).toContain(type);
    }
    const local = loadLocalOfficeTypes(REPO_ROOT);
    expect(local.has(dcLocalOfficeOf('ANC 1A01')?.officeTypeId ?? '')).toBe(true);
  });

  it('a committee that is not a candidate campaign is never a filer', () => {
    expect(dcCommitteeExcluded('Janeese for DC Inaugural Committee')).toBe('inaugural_committee');
    expect(dcCommitteeExcluded('Janeese for DC Transition Committee')).toBe('transition_committee');
    expect(dcCommitteeExcluded('McDuffie Constituent Services Fund')).toBe('constituent_services');
    expect(dcCommitteeExcluded('Bike Walk and Bus PAC')).toBe('political_committee');
    expect(dcCommitteeExcluded('Committee to Recall Fixture Person')).toBe('ballot_committee');
    expect(dcCommitteeExcluded('Butler Mayoral Exploratory Committee')).toBe(
      'exploratory_committee',
    );
    expect(dcCommitteeExcluded('Murphy For Ward 6, Inc.')).toBeNull();
  });

  it("a committee filed with no candidate is a candidate's own report only when its name is a person's", () => {
    expect(ownReportCandidate('Alex Marshall')).toBe('Alex Marshall');
    expect(ownReportCandidate("Fredrica ''Rikki'' Kramer")).toBe("Fredrica ''Rikki'' Kramer");
    expect(ownReportCandidate('Stephen Marencic, Jr.')).toBe('Stephen Marencic, Jr.');
    expect(ownReportCandidate('Julian Hunt (withdrew 10/13/26)')).toBe('Julian Hunt');
    for (const name of [
      'Affordable Future DC',
      'Homes Not Stadiums',
      'Bike Walk and Bus PAC',
      'Safe Ward 7',
      'People for a United DC',
      'Regional Alliance for Small Business Executives',
    ]) {
      expect(ownReportCandidate(name), name).toBeNull();
    }
  });
});

describe('the dc-ocf filers and queries', () => {
  it("one candidate's committees for one office and year are one filer", () => {
    const murphy = filerOf('Michael Murphy');
    expect(murphy.committees.map((c) => c.committee)).toEqual([
      'Murphy For Ward 6, Inc.',
      'Murphy for Ward 6 DC, Inc.',
    ]);
    expect(murphy.officeText).toBe('Murphy For Ward 6, Inc.');
    expect(murphy.district).toBe('6');
    expect(murphy.electionYear).toBe(2026);
    expect(murphy.filerId).toMatch(/^2026-[0-9a-f]{12}$/u);
    expect(
      savedFilers()
        .map((f) => f.candidateName)
        .sort(),
    ).toEqual([
      'Abi-Ananiah Prudent',
      'Alex Marshall',
      'David Parker',
      'Douglass Sloan',
      'Jeffrey Kihien',
      'Michael Murphy',
      'Nina Taylor',
    ]);
  });

  it('a committee naming only the Council, or no office, takes the one office its candidate names that year', () => {
    const group = (committee: string, rows = 1): Attributes => ({
      COMMITTEENAME: committee,
      CANDIDATENAME: 'Fixture Person',
      ELECTIONYEAR: CYCLE,
      ROW_COUNT: rows,
    });
    const merged = parseFilerGroups(
      [
        group('Fixture Person for Council', 5),
        group('Fixture Person for Ward 3'),
        group('Friends of Fixture Person'),
      ],
      2026,
    ).filers;
    expect(merged.map((f) => [f.officeText, f.district, f.committees.length])).toEqual([
      ['Fixture Person for Ward 3', '3', 3],
    ]);
    const mayor = parseFilerGroups(
      [group('Fixture Person for Mayor', 4), group('Elect Fixture Person', 6)],
      2026,
    );
    expect(mayor.filers).toEqual([]);
    expect(mayor.dropped['office_not_covered']).toBe(10);
    const two = parseFilerGroups(
      [group('Fixture Person for Ward 2'), group('Fixture Person for Ward 3')],
      2026,
    );
    expect(two.filers.map((f) => f.district).sort()).toEqual(['2', '3']);
  });

  it('a filer whose office text names no covered office type is not listed and is counted', () => {
    const { dropped } = parseFilerGroups(features('filers.json'), 2026);
    expect(dropped).toEqual({
      office_not_covered: 7,
      political_committee: 28,
      inaugural_committee: 500,
      committee_not_candidate: 38,
    });
  });

  it("an election after the run's year or before the floor lists no filer", () => {
    const group = (year: number): Attributes => ({
      COMMITTEENAME: 'Fixture Person for Ward 1',
      CANDIDATENAME: 'Fixture Person',
      ELECTIONYEAR: year,
      ROW_COUNT: 2,
    });
    const parsed = parseFilerGroups([group(2027), group(2017), { COMMITTEENAME: null }], 2026);
    expect(parsed.filers).toEqual([]);
    expect(parsed.dropped).toEqual({ filer_out_of_years: 4, filer_invalid: 1 });
  });

  it('the live queries request no address, ward, coordinate or employer address column', async () => {
    const fetcher = fakeFetcher([metadataRoute(), queryRoute()]);
    const adapter = createDcOcfAdapter({ recordedFields: RECORDED });
    const ctx = context(fetcher);
    const listed = await collect(adapter.filers(ctx));
    await collect(adapter.contributions(ctx, window(listed.map((f) => f.filerId))));
    expect(fetcher.urls.some((url) => url.includes('outFields'))).toBe(true);
    for (const url of fetcher.urls) {
      const query = new URL(url).searchParams;
      const named = [
        ...(query.get('outFields') ?? '').split(','),
        ...(query.get('groupByFieldsForStatistics') ?? '').split(','),
      ];
      for (const column of NEVER_READ) {
        expect(named).not.toContain(column);
        expect(query.get('where') ?? '').not.toMatch(new RegExp(`\\b${column}\\b`, 'u'));
      }
      expect(query.get('returnGeometry') ?? 'false').toBe('false');
    }
  });

  it('a truncated statistics answer is asked again for named and unnamed candidates', async () => {
    const fetcher = fakeFetcher([metadataRoute(), queryRoute({ truncated: true })]);
    const adapter = createDcOcfAdapter({ recordedFields: RECORDED });
    const listed = await collect(adapter.filers(context(fetcher)));
    expect(listed.map((f) => f.filerId).sort()).toEqual(
      savedFilers()
        .map((f) => f.filerId)
        .sort(),
    );
    const halves = fetcher.urls
      .map((url) => new URL(url).searchParams.get('where') ?? '')
      .filter((where) => where.startsWith(`ELECTIONYEAR = ${String(CYCLE)} AND CANDIDATENAME`));
    expect(halves).toEqual([
      `ELECTIONYEAR = ${String(CYCLE)} AND CANDIDATENAME IS NOT NULL`,
      `ELECTIONYEAR = ${String(CYCLE)} AND CANDIDATENAME IS NULL`,
    ]);
  });

  it('a page that reports more rows asks for the rows after its last row id', async () => {
    const all = await (async () => {
      const adapter = createDcOcfAdapter({ recordedFields: RECORDED });
      const ctx = context(fakeFetcher([metadataRoute(), queryRoute()]));
      const listed = await collect(adapter.filers(ctx));
      return collect(adapter.contributions(ctx, window(listed.map((f) => f.filerId))));
    })();
    const fetcher = fakeFetcher([metadataRoute(), queryRoute({ pageRows: 7 })]);
    const adapter = createDcOcfAdapter({ recordedFields: RECORDED });
    const ctx = context(fetcher);
    const listed = await collect(adapter.filers(ctx));
    const paged = await collect(adapter.contributions(ctx, window(listed.map((f) => f.filerId))));
    expect(paged).toEqual(all);
    const afters = fetcher.urls
      .map((url) => /OBJECTID > (\d+)/u.exec(new URL(url).searchParams.get('where') ?? '')?.[1])
      .filter((after): after is string => after !== undefined);
    expect(afters.slice(0, 3)).toEqual(['0', '7', '14']);
  });

  it('a selected column missing from the header fails with DcOcfFieldsChanged', async () => {
    const without = metadataFields().filter((field) => field !== 'CONTRIBUTORTYPE');
    const adapter = createDcOcfAdapter({ recordedFields: RECORDED });
    const ctx = context(fakeFetcher([metadataRoute(without), queryRoute()]));
    await expect(collect(adapter.filers(ctx))).rejects.toThrow(DcOcfFieldsChanged);
    const unrecorded = createDcOcfAdapter({
      recordedFields: () => Promise.resolve(metadataFields().filter((f) => f !== 'AMOUNT')),
    });
    await expect(
      collect(unrecorded.filers(context(fakeFetcher([metadataRoute(), queryRoute()])))),
    ).rejects.toThrow(DcOcfFieldsChanged);
  });

  it('a window whose rule is not latest_campaign is refused', async () => {
    const adapter = createDcOcfAdapter({ recordedFields: RECORDED });
    const ctx = context(fakeFetcher([metadataRoute(), queryRoute()]));
    await expect(
      collect(adapter.contributions(ctx, window([filerOf('Michael').filerId], 'two_year_dated'))),
    ).rejects.toThrow(DcOcfError);
  });

  it('a window of another year reads no receipt of a filer of 2026, and a later year none at all', async () => {
    const fetcher = fakeFetcher([metadataRoute(), queryRoute()]);
    const adapter = createDcOcfAdapter({ recordedFields: RECORDED });
    const ctx = context(fetcher);
    const listed = await collect(adapter.filers(ctx));
    const ids = listed.map((f) => f.filerId);
    expect(await collect(adapter.contributions(ctx, { ...window(ids), cycle: 2024 }))).toEqual([]);
    expect(await collect(adapter.contributions(ctx, { ...window(ids), cycle: 2027 }))).toEqual([]);
    expect(fetcher.urls.some((url) => url.includes('outFields'))).toBe(false);
  });

  it('the adapter writes nothing to the bucket and never calls fetch()', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher([
      metadataRoute(),
      queryRoute({ lastModified: 'Mon, 21 Dec 2026 14:38:43 GMT' }),
    ]);
    const adapter = createDcOcfAdapter({ recordedFields: RECORDED });
    const ctx = context(fetcher, bucket);
    const listed = await collect(adapter.filers(ctx));
    await collect(adapter.contributions(ctx, window(listed.map((f) => f.filerId))));
    expect(bucket.keys()).toEqual([]);
    expect(fetcher.fetchCalls).toBe(0);
    expect(fetcher.downloadCalls).toBe(0);
    const report = adapter.report();
    expect(report.datasets).toEqual({
      'dc-ocf-cf': { edition: '2026-12-21', downloaded_on: TODAY, source_url: DC_LAYER },
    });
    expect(report.requests).toBe(fetcher.urls.length);
    expect(report.rowsRead).toBeGreaterThan(0);
  });
});

describe('the dc-ocf receipts', () => {
  it('addresses, phones and emails are dropped at parse', () => {
    const filers = savedFilers();
    const filerFor = (committee: string): DcFiler | null =>
      filers.find((f) => f.committees.some((c) => c.committee === committee)) ?? null;
    const rows = features('contributions.json').map((row, i) => ({
      ...row,
      ADDRESS: '123 Fixture St',
      FULLADDRESS: '123 Fixture St Testville ZZ 00000',
      WARD: 'Ward 6',
      EMPLOYERADDRESS: '123 Fixture St',
      ...(i === 15 ? { CONTRIBUTORNAME: 'Fixture Organisation 919-555-0100' } : {}),
      ...(i === 16 ? { CONTRIBUTORNAME: 'fixture@example.test' } : {}),
    }));
    const input = JSON.stringify(rows);
    for (const value of CONTACT_VALUES) {
      expect(input).toContain(value);
    }
    const outcomes = rows.map((row) =>
      parseDcRow(row, (committee) => filerFor(committee), reader()),
    );
    expect(outcomes.filter((o) => o.kind !== 'drop').length).toBeGreaterThan(0);
    for (const text of stringsOf(outcomes)) {
      for (const value of CONTACT_VALUES) {
        expect(text).not.toContain(value);
      }
      expect(looksPersonal(text), text).toBe(false);
    }
  });

  it("an individual's rows leave the adapter only as one total per filer and class, with no name", async () => {
    const classifier = recordingClassifier({ 'Fixture Organisation': EMPLOYER_CODE });
    const adapter = createDcOcfAdapter({ recordedFields: RECORDED, classifier });
    const ctx = context(fakeFetcher([metadataRoute(), queryRoute()]));
    const listed = await collect(adapter.filers(ctx));
    const rows = await collect(adapter.contributions(ctx, window(listed.map((f) => f.filerId))));
    const expected = expectedCents(savedFilers());
    const got = new Map<string, number>();
    for (const row of rows) {
      const key = `${row.filerId}|${row.contributorClass}`;
      got.set(key, (got.get(key) ?? 0) + row.amountCents);
    }
    expect(got).toEqual(expected);
    const individual = rows.filter((row) => row.contributorClass === 'Individual');
    // One total per filer and class: both campaigns' individuals share one employer category.
    expect(new Set(individual.map((row) => row.filerId)).size).toBe(individual.length);
    for (const row of individual) {
      expect(row.organisationName).toBeNull();
      expect(row.industryKey).toBe(EMPLOYER_CODE);
      expect(row.contributorsCapped).toBe(1);
    }
    const own = rows.filter((row) => row.contributorClass === 'Candidate');
    expect(own.map((row) => [row.organisationName, row.industryKey])).toEqual([[null, null]]);
    // Only the employer reaches the classifier for an individual: no name, address or occupation.
    const individuals = classifier.texts.filter((text) => text.kind === 'individual');
    for (const text of individuals) {
      expect(text).toEqual({
        kind: 'individual',
        employer: 'Fixture Organisation',
        occupation: null,
      });
    }
    expect(individuals.length).toBe(
      features('contributions.json').filter((row) => row['CONTRIBUTORTYPE'] === 'Individual')
        .length,
    );
    expect(classifier.texts.filter((text) => text.kind === 'organisation')).toEqual([
      { kind: 'organisation', name: 'DC Republican Party', connectedOrg: null },
    ]);
    expect(adapter.report().categoryCents.rule).toBe(
      individual.reduce((total, row) => total + row.amountCents, 0),
    );
  });

  it("every class in the capture's codes file is in the profile, and every form in the receipts' list", () => {
    const codes = features('codes.json');
    expect(codes.length).toBeGreaterThan(0);
    for (const row of codes) {
      const filed =
        typeof row['CONTRIBUTORTYPE'] === 'string' ? row['CONTRIBUTORTYPE'] : DC_UNCLASSIFIED;
      const known =
        Object.hasOwn(dcOcfProfile.classes, filed) || DC_TRANSFER_CLASSES.includes(filed);
      expect(known, filed).toBe(true);
    }
    for (const row of features('forms.json')) {
      const form = row['CONTRIBUTIONTYPE'];
      const label = typeof form === 'string' ? form : 'none';
      expect(form === null || DC_CONTRIBUTION_TYPES.includes(label), label).toBe(true);
    }
    const filers = savedFilers();
    const outcomes = features('contributions.json').map((row) =>
      parseDcRow(
        row,
        (committee) =>
          filers.find((f) => f.committees.some((c) => c.committee === committee)) ?? null,
        reader(unclassifiedStateClassifier()),
      ),
    );
    const rows = outcomes.flatMap((o) =>
      o.kind === 'drop'
        ? []
        : [
            {
              filerId: o.filerId,
              reportId: o.reportId,
              date: o.date,
              amountCents: o.amountCents,
              contributorClass: o.contributorClass,
              organisationName: o.kind === 'named' ? o.organisationName : null,
              industryKey: null,
              contributorsCapped: null,
            },
          ],
    );
    expect(classify(rows, dcOcfProfile).unknownClasses).toEqual([]);
  });

  it('in-kind receipts count; zeros, returned contributions and transfers add nothing, each counted', () => {
    const filers = savedFilers();
    const murphy = filerOf('Michael Murphy');
    const filerFor = (committee: string): DcFiler | null =>
      filers.find((f) => f.committees.some((c) => c.committee === committee)) ?? null;
    const saved = features('contributions.json');
    const inKind = saved.find((row) => row['CONTRIBUTIONTYPE'] === 'InKind');
    const individual = saved.find((row) => row['CONTRIBUTORTYPE'] === 'Individual');
    if (inKind === undefined || individual === undefined) throw new Error('fixture lacks a kind');
    const parse = (row: Attributes) => parseDcRow(row, filerFor, reader());
    expect(parse(inKind)).toMatchObject({
      kind: 'individual',
      amountCents: Number(inKind['AMOUNT']) * 100,
    });
    expect(parse({ ...individual, AMOUNT: 0 })).toEqual({ kind: 'drop', reason: 'zero_amount' });
    expect(parse({ ...individual, AMOUNT: -100 })).toEqual({ kind: 'drop', reason: 'refund' });
    expect(parse({ ...individual, AMOUNT: null })).toEqual({ kind: 'drop', reason: 'row_invalid' });
    expect(parse({ ...individual, DATEOFRECEIPT: null })).toEqual({
      kind: 'drop',
      reason: 'row_invalid',
    });
    expect(parse({ ...individual, CONTRIBUTIONTYPE: 'Loan' })).toEqual({
      kind: 'drop',
      reason: 'contribution_form_unknown',
    });
    expect(parse({ ...individual, CONTRIBUTORTYPE: 'transfer of contributions' })).toEqual({
      kind: 'drop',
      reason: 'transfer',
    });
    // A receipt from the campaign's other committee is a transfer within the campaign.
    const other = murphy.committees[1]?.committee ?? '';
    expect(
      parse({ ...individual, CONTRIBUTORTYPE: 'Committee', CONTRIBUTORNAME: other.toUpperCase() }),
    ).toEqual({ kind: 'drop', reason: 'transfer' });
    expect(parse({ ...individual, COMMITTEENAME: 'Bike Walk and Bus PAC' })).toEqual({
      kind: 'drop',
      reason: 'filer_not_listed',
    });
  });

  it("a non-individual name of a person's shape is kept unnamed and never classified", () => {
    const filers = savedFilers();
    const party = features('contributions.json').find(
      (row) => row['CONTRIBUTORTYPE'] === 'Republican',
    );
    if (party === undefined) throw new Error('fixture lacks a party receipt');
    const filerFor = (committee: string): DcFiler | null =>
      filers.find((f) => f.committees.some((c) => c.committee === committee)) ?? null;
    const classifier = recordingClassifier();
    const named = parseDcRow(party, filerFor, reader(classifier));
    expect(named).toMatchObject({ kind: 'named', organisationName: str(party, 'CONTRIBUTORNAME') });
    expect(classifier.texts).toEqual([
      { kind: 'organisation', name: str(party, 'CONTRIBUTORNAME'), connectedOrg: null },
    ]);
    const quiet = recordingClassifier();
    for (const personShaped of [
      'PERSON, FIXTURE',
      'Jane Fixture',
      'John A. Fixture',
      'Robert Fixture Jr.',
    ]) {
      const shaped = parseDcRow(
        { ...party, CONTRIBUTORTYPE: 'Sole Proprietorship', CONTRIBUTORNAME: personShaped },
        filerFor,
        reader(quiet),
      );
      expect(shaped, personShaped).toMatchObject({
        kind: 'named',
        organisationName: null,
        industryKey: null,
      });
    }
    expect(quiet.texts).toEqual([]);
    // Two- or three-word names carrying an organisation word still remain named.
    const orgClassifier = recordingClassifier();
    const keptOrg = parseDcRow(
      { ...party, CONTRIBUTORTYPE: 'Corporation', CONTRIBUTORNAME: 'Fixture Builders LLC' },
      filerFor,
      reader(orgClassifier),
    );
    expect(keptOrg).toMatchObject({ kind: 'named', organisationName: 'Fixture Builders LLC' });
    expect(orgClassifier.texts).toEqual([
      { kind: 'organisation', name: 'Fixture Builders LLC', connectedOrg: null },
    ]);
  });

  it('each receipt counts once: the table holds a receipt as filed, so no row is a repeat', async () => {
    expect(dcOcfProfile.duplicateRule).toBe('none');
    const adapter = createDcOcfAdapter({ recordedFields: RECORDED });
    const ctx = context(fakeFetcher([metadataRoute(), queryRoute()]));
    const listed = await collect(adapter.filers(ctx));
    await collect(adapter.contributions(ctx, window(listed.map((f) => f.filerId))));
    expect(adapter.report().duplicatesRemoved).toBe(0);
  });

  async function savedRows(receipts?: readonly Attributes[]) {
    const adapter = createDcOcfAdapter({ recordedFields: RECORDED });
    const ctx = context(
      fakeFetcher([metadataRoute(), queryRoute(receipts === undefined ? {} : { receipts })]),
    );
    const listed = await collect(adapter.filers(ctx));
    const rows = await collect(adapter.contributions(ctx, window(listed.map((f) => f.filerId))));
    return { rows, filerIds: [...new Set(rows.map((row) => row.filerId))].sort() };
  }

  function links(filerIds: readonly string[]): UsedLink[] {
    return filerIds.map((filerId, i) => ({
      personKey: `roster:dc-council-fixture-${String(i + 1)}`,
      filerId,
      cycle: CYCLE,
      method: 'state_rule',
      reviewedOn: '2026-12-01',
      committeeName: 'Fixture Campaign',
    }));
  }

  it('an unreviewed spelling is never named', async () => {
    const saved = features('contributions.json');
    const party = saved.find((row) => row['CONTRIBUTORTYPE'] === 'Republican');
    if (party === undefined) throw new Error('fixture lacks a party receipt');
    // A second spelling of the saved party's name, made here.
    const second = { ...party, CONTRIBUTORNAME: 'D.C. Republican Party', OBJECTID: 21 };
    const { rows, filerIds } = await savedRows([...saved, second]);
    const classified = classify(rows, dcOcfProfile).rows;
    const reviewed = str(party, 'CONTRIBUTORNAME');
    const donors = donorIndex({
      state: 'DC',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:DC:fixture-donor-1',
          name: 'Fixture Donor 1',
          spellings: [reviewed],
          decidedOn: '2026-12-01',
        },
      ],
    });
    const built = buildStateReceipts({
      state: 'DC',
      scopeEntry: testScope,
      profile: dcOcfProfile,
      links: links(filerIds),
      windows: [window(filerIds)],
      rows: classified,
      spending: [],
      donors,
      today: TODAY,
      now: NOW.toISOString(),
    });
    const entities = new Set(donors.values());
    expect(built.receipts.some((receipt) => entities.has(receipt.entity_key))).toBe(true);
    expect(
      built.receipts.every(
        (receipt) => !receipt.entity_key.startsWith('state:') || entities.has(receipt.entity_key),
      ),
    ).toBe(true);
    expect(JSON.stringify(built.receipts).toUpperCase()).not.toContain(
      spellingKey('D.C. Republican Party'),
    );
  });

  it("the report link is on a host of the scope's official_hosts", async () => {
    const { rows } = await savedRows();
    const first = rows[0];
    if (first === undefined) throw new Error('empty fixture');
    // The table carries no report: every row links to the scope's search page.
    expect(dcOcfProfile.reportUrl(first.reportId, first.filerId)).toBeNull();
    const link = dcOcfProfile.reportUrl(first.reportId, first.filerId) ?? testScope.state_site_url;
    expect(hostAllowed(link, testScope.official_hosts)).toBe(true);
  });
});

describe('the dc-ocf join', () => {
  it('a ward campaign links to the ward member through the seat, and an unstated office only by the full name, for a hand decision', () => {
    const murphy = filerOf('Michael Murphy');
    const taylor = filerOf('Nina Taylor');
    const ward = councilMember('openstates:dc-fixture-1', murphy);
    const elsewhere = councilMember('openstates:dc-fixture-2', taylor, { district: 3 });
    const { proposals } = propose([ward, elsewhere], savedFilers());
    expect(proposals.map((p) => [p.personKey, p.filerId, p.tier, p.outcome])).toEqual([
      [ward.personKey, murphy.filerId, 'chamber_district_family', 'proposed'],
      [elsewhere.personKey, taylor.filerId, 'full_name', 'office_unconfirmed'],
    ]);
    expect(proposals.every((p) => p.cycle === CYCLE)).toBe(true);
  });

  it("a campaign whose name states no office is not proposed for a Council member's seat through the full name", () => {
    // The 2018 State Board of Education campaign of the Ward 5 member: its name states no office.
    const filers = parseFilerGroups(
      [
        {
          COMMITTEENAME: 'Committee to Elect Zachary Parker 2018',
          CANDIDATENAME: 'Zachary Parker',
          ELECTIONYEAR: 2018,
          ROW_COUNT: 3,
        },
      ],
      2026,
    ).filers;
    const [campaign] = filers;
    if (campaign === undefined) throw new Error('no filer');
    expect(dcChamberOf(campaign.officeText)).toBeNull();
    const member = councilMember('openstates:dc-fixture-ward-5', campaign, { district: 5 });
    const { proposals, noFiler } = propose([member], filers);
    expect(proposals.map((p) => [p.filerId, p.tier, p.outcome, p.cycle])).toEqual([
      [campaign.filerId, 'full_name', 'office_unconfirmed', 2018],
    ]);
    // Queued for a hand decision, and never used as a link.
    const used = usedLinks({
      state: 'DC',
      rule: 'latest_campaign',
      proposals,
      noFiler,
      entries: [],
      filers: new Map([[campaign.filerId, campaign]]),
    });
    expect(used.links).toEqual([]);
    expect(used.queue.map((entry) => [entry.kind, entry.personKey, entry.evidence.tier])).toEqual([
      ['state_office_unconfirmed', member.personKey, 'full_name'],
    ]);
    expect(used.counts['state_office_unconfirmed']).toBe(1);
    expect(used.counts['state_link_proposed']).toBe(0);
  });

  it('a local filer resolves to its jurisdiction and office type', () => {
    const anc = ancFiler();
    expect(anc.district).toBe('6B04');
    expect(dcLocalOfficeOf(anc.officeText)).toEqual({
      officeTypeId: 'city-council',
      jurisdictionName: 'Washington city',
      district: '6B04',
    });
    const person = commissioner('roster:dc-anc:fixture-1', anc);
    const { proposals } = propose([person], [...savedFilers(), anc]);
    expect(proposals.map((p) => [p.personKey, p.filerId, p.tier, p.outcome])).toEqual([
      [person.personKey, anc.filerId, 'jurisdiction_office_full_name', 'proposed'],
    ]);
    // The commissioner of another single member district is not this campaign's on that tier.
    const other = commissioner('roster:dc-anc:fixture-2', anc, { localDistrict: '6B05' });
    const onlyTier = { ...dcOcfProfile, tiers: ['jurisdiction_office_full_name'] as const };
    expect(propose([other], [anc], [CITY], onlyTier).noFiler).toEqual([other.personKey]);
  });

  it('a filer whose jurisdiction name matches two jurisdictions is not linked', () => {
    const anc = ancFiler();
    const person = commissioner('roster:dc-anc:fixture-1', anc);
    const onlyTier = { ...dcOcfProfile, tiers: ['jurisdiction_office_full_name'] as const };
    expect(propose([person], [anc], [CITY, SAME_NAME], onlyTier)).toEqual({
      proposals: [],
      noFiler: [person.personKey],
    });
    const { proposals } = propose([person], [anc], [CITY, SAME_NAME]);
    expect(proposals.map((p) => p.tier)).toEqual(['full_name']);
  });

  it('a local person is linked only through jurisdiction_office_full_name or full_name', () => {
    const anc = ancFiler();
    const person = commissioner('roster:dc-anc:fixture-1', anc);
    // A Council campaign of the same name is never the commissioner's through a chamber tier.
    const council = {
      ...filerOf('Michael Murphy'),
      filerId: '2026-fixture',
      candidateName: anc.candidateName,
    };
    const { proposals } = propose([person], [anc, council]);
    expect(proposals.length).toBeGreaterThan(0);
    for (const proposal of proposals) {
      expect(['jurisdiction_office_full_name', 'full_name']).toContain(proposal.tier);
    }
    expect(proposals.filter((p) => p.filerId === council.filerId)).toEqual([]);
  });

  it('a filer whose family name matches and whose given name does not is queued, not linked', () => {
    const murphy = filerOf('Michael Murphy');
    const someone = councilMember('openstates:dc-fixture-3', murphy, {
      firstName: 'Fixture',
      name: 'Fixture Murphy',
    });
    const { proposals, noFiler } = propose([someone], [murphy]);
    expect(proposals.map((p) => [p.tier, p.outcome])).toEqual([
      ['chamber_district_family', 'given_name_disagrees'],
    ]);
    const used = usedLinks({
      state: 'DC',
      rule: 'latest_campaign',
      proposals,
      noFiler,
      entries: [],
      filers: new Map([[murphy.filerId, murphy]]),
    });
    expect(used.links).toEqual([]);
    expect(used.queue.map((entry) => [entry.kind, entry.personKey])).toEqual([
      ['state_given_name_disagrees', someone.personKey],
    ]);
  });
});

describe('the dc-ocf registry entry', () => {
  it('the entry, its id, its scope and its profile', () => {
    expect(dcOcfEntry.id).toBe('dc-ocf');
    expect(dcOcfEntry.state).toBe('DC');
    expect(dcOcfEntry.scope).toBe('DC');
    expect(STATE_ADAPTER_ID_PATTERN.test(dcOcfEntry.id)).toBe(true);
    const registry = [...STATE_ADAPTERS.filter((entry) => entry.id !== dcOcfEntry.id), dcOcfEntry];
    expect(() => {
      assertAdapterRegistry(registry);
    }).not.toThrow();
    expect(stateAdapterFor('DC', registry)).toBe(dcOcfEntry);
    expect(dcOcfEntry.profile).toBe(dcOcfProfile);
    expect(dcOcfProfile.datasets).toEqual(['dc-ocf-cf']);
    expect(dcOcfProfile.tiers).not.toContain('name_office_district_unique');
    expect(dcOcfEntry.create(unclassifiedStateClassifier())).not.toBe(
      dcOcfEntry.create(unclassifiedStateClassifier()),
    );
  });

  it('every column the adapter names is in the fields list data/sources.yaml records for its dataset', async () => {
    const sources = await loadSources();
    const fields = sources.find((entry) => entry.id === 'dc-ocf-cf')?.fields ?? null;
    expect(fields).not.toBeNull();
    const recorded = new Set(fields ?? []);
    expect(DC_COLUMNS.filter((column) => !recorded.has(column))).toEqual([]);
    const metadata = new Set(metadataFields());
    expect(DC_COLUMNS.filter((column) => !metadata.has(column))).toEqual([]);
  });

  it('every committed fixture under __fixtures__/dc has a sidecar of the six allowed keys, and no zz- file is left', async () => {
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
      if (name === 'contributions.json') {
        expect((meta.transformations ?? []).some((entry) => entry.startsWith('redacted: '))).toBe(
          true,
        );
        expect(features(name).length).toBeLessThanOrEqual(20);
        for (const row of features(name)) {
          if (row['CONTRIBUTORTYPE'] === 'Individual' || row['CONTRIBUTORTYPE'] === 'Candidate') {
            expect(row['CONTRIBUTORNAME']).toBe('Fixture Person');
          }
          if (row['EMPLOYER'] !== null) expect(row['EMPLOYER']).toBe('Fixture Organisation');
        }
      }
      if (name === 'filers.json') {
        expect(features(name).length).toBeLessThanOrEqual(20);
      }
    }
  });
});
