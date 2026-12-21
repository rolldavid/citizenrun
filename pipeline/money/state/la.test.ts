// The Louisiana adapter (`la-ethics`, PIPE-money-state-la) on the contribution fixture under
// __fixtures__/la: the seat or statewide office a filer takes from the covered-office people whose
// names agree with it, the three-way `name_match` rule, the repeat rule, the report links and the
// scope row. No case fetches: a fake fetcher serves the fixture as the 2020-2023 range file.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { parse } from 'csv-parse/sync';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type {
  FetchRequest,
  FetchResult,
  Fetcher,
  StreamMeta,
  StreamResult,
} from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  LA_COLUMNS,
  LA_DATASET_ID,
  LA_FILE_BASE,
  LA_STATEWIDE_OFFICE_TYPES,
  LaFieldsChanged,
  LaFileMissing,
  LaRosterMissing,
  LaSourceRefused,
  cleanAmount,
  laElectionYear,
  laEthicsEntry,
  laEthicsProfile,
  laFileName,
  laReportUrl,
  makeLaEthicsAdapter,
  parseSourceDate,
  seatsAgreeingWith,
  statewideOfficesAgreeingWith,
} from '../../sources/states/la-ethics.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { SidecarSchema, readSavedSample } from '../../testing/saved-sample.ts';
import { parseCents } from '../amounts.ts';
import { STATE_SCOPE_STATEWIDE_TYPES } from './inputs.ts';
import type { StatePerson } from './inputs.ts';
import { proposeLinks, usedLinks } from './join.ts';
import { buildStateReceipts, classify, donorIndex, personTotals } from './rows.ts';
import { unclassifiedStateClassifier } from './rows-individuals.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import type { StateClassifier } from './types.ts';
import {
  assertStatewideProfile,
  buildStatePersonCycles,
  stateScopeRow,
  windowsFor,
} from './scope.ts';
import type {
  Chamber,
  StateContributionRow,
  StateFiler,
  StateScopeEntry,
  StateWindow,
} from './types.ts';

const testScope: StateScopeEntry = {
  scope: 'LA',
  topic_lines_live: false,
  window_rule: 'election_cycle_by_chamber',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: true,
  state_site_url: 'https://fixture.example/search',
};

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'la');
const NOW = new Date('2024-03-01T12:00:00.000Z');
const TODAY = '2024-03-01';
const PAST_FILE = 'Contributions_2020_to_2023.csv';
const CURRENT_FILE = 'Contributions_2024_to_2027.csv';
const NO_PAIRS: ReadonlySet<string> = new Set();
const BOB_PAIRS: ReadonlySet<string> = new Set(['robert|bob']);

/** `<dir>/<name>`; throws naming it when that file does not exist. */
function fixtureFile(dir: string, name: string): string {
  const path = join(dir, name);
  if (!existsSync(path)) {
    throw new Error(`no fixture named ${name} in ${dir}`);
  }
  return path;
}

/** The capture's redacted copy once it is made; until then the made-up copy of the same shape. */
const CONTRIBUTIONS = existsSync(join(FIXTURE_DIR, 'contributions.csv'))
  ? 'contributions.csv'
  : 'zz-contributions.csv';

function fixtureText(): string {
  return readFileSync(fixtureFile(FIXTURE_DIR, CONTRIBUTIONS), 'utf8');
}

type Row = Record<string, string>;

function fixtureRows(text: string = fixtureText()): Row[] {
  return parse<Row>(text, { columns: true, bom: true, skip_empty_lines: true });
}

function col(row: Row | undefined, column: string): string {
  const value = row?.[column];
  if (value === undefined) {
    throw new Error(`the fixture row has no ${column}`);
  }
  return value.trim();
}

/** The filer numbers of the fixture's candidate rows renamed `<last>`, in ascending order. */
function filersNamed(last: string): string[] {
  const ids = fixtureRows()
    .filter(
      (row) =>
        col(row, 'FilerLastName') === last && ['F102', 'F103'].includes(col(row, 'ReportCode')),
    )
    .map((row) => col(row, 'FilerNumber'));
  return [...new Set(ids)].sort();
}

function oneFiler(last: string): string {
  const [id, ...rest] = filersNamed(last);
  if (id === undefined || rest.length > 0) {
    throw new Error(`the fixture has not one filer named ${last}`);
  }
  return id;
}

function cents(text: string): number {
  return parseCents(cleanAmount(text));
}

// ---------------------------------------------------------------------------------------------
// The fake fetcher, roster and context

type Answer =
  | { readonly body: string; readonly lastModified?: string | null }
  | Exclude<StreamResult, { kind: 'streamed' }>;

type FakeFetcher = Fetcher & {
  readonly urls: string[];
  readonly fetchCalls: number;
  readonly downloadCalls: number;
};

const NOT_FOUND: Answer = { kind: 'error', status: 404, reason: 'http_status' };

function fakeFetcher(files: Readonly<Record<string, Answer>>): FakeFetcher {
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
      const name = req.url.startsWith(LA_FILE_BASE) ? req.url.slice(LA_FILE_BASE.length) : '';
      const answer = files[name];
      if (answer === undefined) {
        throw new Error(`no fixture answers ${req.url}`);
      }
      if ('kind' in answer) {
        return answer;
      }
      // Two chunks, the second starting inside a record, as a network body arrives.
      const bytes = Buffer.from(`\uFEFF${answer.body}`, 'utf8');
      const cut = Math.floor(bytes.length / 2);
      const verdict = await consume(Readable.from([bytes.subarray(0, cut), bytes.subarray(cut)]), {
        status: 200,
        contentType: 'text/csv',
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

function servedFixture(text: string = fixtureText()): Readonly<Record<string, Answer>> {
  return {
    [PAST_FILE]: { body: text, lastModified: 'Mon, 26 Feb 2024 09:00:00 GMT' },
    [CURRENT_FILE]: NOT_FOUND,
  };
}

function header(): string[] {
  const first = fixtureText().split('\n')[0];
  if (first === undefined) throw new Error('the fixture has no header');
  return first.split(',');
}

/** A register entry holding only what the adapter reads from it. */
function sourcesWith(fields: readonly string[] | null): () => Promise<readonly SourceEntry[]> {
  return () => Promise.resolve([{ id: LA_DATASET_ID, fields } as unknown as SourceEntry]);
}

let personCount = 0;

function person(
  firstName: string,
  lastName: string,
  chamber: Chamber,
  district: number | null,
): StatePerson {
  personCount += 1;
  return {
    personKey: `openstates:fixture-${String(personCount)}`,
    role: 'officeholder',
    name: `${firstName} ${lastName}`,
    firstName,
    lastName,
    officeKey: `la-${chamber}-district-${String(district)}`,
    chamber,
    district,
    raceKey: null,
    electionKey: null,
    electionYear: null,
  };
}

function roster(): { pat: StatePerson; lee: StatePerson; bob: StatePerson; all: StatePerson[] } {
  const pat = person('Pat', 'Fixtureone', 'house', 7);
  const lee = person('Lee', 'Fixturetwo', 'house', 9);
  const bob = person('Bob', 'Fixturethree', 'senate', 3);
  return { pat, lee, bob, all: [pat, lee, bob] };
}

type Setup = {
  persons?: readonly StatePerson[];
  pairs?: ReadonlySet<string>;
  missing?: readonly string[];
  files?: Readonly<Record<string, Answer>>;
  fields?: readonly string[] | null;
  today?: Date;
  bucket?: MemoryBucket;
  classifier?: StateClassifier;
};

function setup(input: Setup = {}) {
  const fetcher = fakeFetcher(input.files ?? servedFixture());
  const { log, lines } = captureLogger();
  const bucket = input.bucket ?? createMemoryBucket();
  const ctx: RunContext = fixtureContext({ bucket, fetcher, now: input.today ?? NOW, log });
  const adapter = makeLaEthicsAdapter({
    loadRoster: () =>
      Promise.resolve({
        persons: [...(input.persons ?? roster().all)],
        missing: input.missing ?? [],
      }),
    loadPairs: () => Promise.resolve({ pairs: input.pairs ?? BOB_PAIRS, found: true }),
    sources: sourcesWith(input.fields === undefined ? header() : input.fields),
    ...(input.classifier === undefined ? {} : { classifier: input.classifier }),
  });
  return { adapter, ctx, fetcher, lines, bucket, files: input.files ?? servedFixture() };
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

function windowOf(filerIds: readonly string[], cycle = 2023): StateWindow {
  return {
    rule: 'election_cycle_by_chamber',
    cycle,
    from: `${String(cycle - 3)}-01-01`,
    to: `${String(cycle)}-12-31`,
    chamber: 'house',
    filerIds: [...filerIds].sort(),
  };
}

/** Filers, proposals, used links and windows, as the run makes them. */
async function joinRun(input: Setup = {}) {
  const run = setup(input);
  const persons = [...(input.persons ?? roster().all)];
  const filers = await collect(run.adapter.filers(run.ctx));
  const { proposals, noFiler } = proposeLinks({
    persons,
    filers,
    profile: laEthicsProfile,
    rule: 'election_cycle_by_chamber',
    pairs: input.pairs ?? BOB_PAIRS,
    today: TODAY,
  });
  const used = usedLinks({
    state: laEthicsEntry.state,
    rule: 'election_cycle_by_chamber',
    proposals,
    noFiler,
    entries: [],
    filers: new Map(filers.map((filer) => [filer.filerId, filer])),
  });
  const chamberOf = new Map(persons.map((p) => [p.personKey, p.chamber]));
  const windows = windowsFor({
    rule: 'election_cycle_by_chamber',
    links: used.links,
    chamberOf: (key) => chamberOf.get(key) ?? 'house',
    termYears: laEthicsProfile.termYears,
  });
  return { ...run, persons, filers, proposals, noFiler, used, windows };
}

/** The organisation spellings of a filer's rows in the fixture, with their summed cents. */
function spellingSums(filerId: string): Map<string, number> {
  const sums = new Map<string, number>();
  for (const row of fixtureRows()) {
    const code = col(row, 'ContributorTypeCode');
    if (col(row, 'FilerNumber') !== filerId || laEthicsProfile.classes[code] !== 'organisation') {
      continue;
    }
    const name = col(row, 'ContributorName');
    sums.set(name, (sums.get(name) ?? 0) + cents(col(row, 'ContributionAmt')));
  }
  return sums;
}

/** A donor table naming every organisation spelling of the filer. */
function donorTableFor(filerId: string) {
  return {
    state: laEthicsEntry.state,
    reviewedOn: '2024-02-01',
    sha256: '0'.repeat(64),
    donors: [...spellingSums(filerId).keys()].map((spelling, i) => ({
      key: `state:${laEthicsEntry.state}:fixture-donor-${String(i + 1)}`,
      name: `Fixture donor ${String(i + 1)}`,
      spellings: [spelling],
      decidedOn: '2024-02-01',
    })),
  };
}

async function receiptsFor(text: string, filerId: string) {
  const run = await joinRun({ files: servedFixture(text) });
  const rows: StateContributionRow[] = [];
  for (const window of run.windows) {
    rows.push(...(await collect(run.adapter.contributions(run.ctx, window))));
  }
  const classified = classify(rows, laEthicsProfile);
  const built = buildStateReceipts({
    state: laEthicsEntry.state,
    scopeEntry: testScope,
    profile: laEthicsProfile,
    links: run.used.links,
    windows: run.windows,
    rows: classified.rows,
    spending: [],
    donors: donorIndex(donorTableFor(filerId)),
    today: TODAY,
    now: NOW.toISOString(),
  });
  return { ...run, classified, built };
}

function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsOf);
  return [];
}

// ---------------------------------------------------------------------------------------------

describe('the la-ethics join', () => {
  it('a name that matches two filers gives no link and no row', async () => {
    const { pat } = roster();
    const twins = filersNamed('Fixtureone');
    expect(twins).toHaveLength(2);
    const lee = roster().lee;
    const run = await receiptsFor(fixtureText(), oneFiler('Fixturetwo'));
    const seated = run.filers.filter((filer) => twins.includes(filer.filerId));
    expect(seated.map((filer) => [filer.officeText, filer.district])).toEqual([
      ['state-house', String(pat.district)],
      ['state-house', String(pat.district)],
    ]);
    // The roster of joinRun is a fresh one; its Pat is the first person.
    const patKey = run.persons[0]?.personKey ?? '';
    expect(run.persons[0]?.lastName).toBe(pat.lastName);
    expect(lee.lastName).toBe('Fixturetwo');
    const ofPat = run.proposals.filter((p) => p.personKey === patKey);
    expect(ofPat.map((p) => [p.filerId, p.outcome])).toEqual(twins.map((id) => [id, 'ambiguous']));
    expect(run.used.links.filter((link) => link.personKey === patKey)).toEqual([]);
    expect(run.built.receipts.filter((r) => twins.includes(r.state_filer_id ?? ''))).toEqual([]);
  });

  it('a single three-way match gives rows marked matched_by_name', async () => {
    const filerId = oneFiler('Fixturetwo');
    const run = await receiptsFor(fixtureText(), filerId);
    const leeKey = run.persons[1]?.personKey ?? '';
    const link = run.used.links.find((l) => l.personKey === leeKey);
    expect(link).toEqual(
      expect.objectContaining({ filerId, method: 'name_match', reviewedOn: null, cycle: 2023 }),
    );
    const direct = run.built.receipts.filter((r) => r.channel === 'state_direct');
    expect(direct.length).toBeGreaterThan(0);
    expect(direct.every((r) => r.matched_by_name)).toBe(true);
    expect(direct.every((r) => r.state_filer_id === filerId)).toBe(true);
    // The spelling of $1,000 or more is a row; the receipts are the run's, not a copy.
    const floor = [...spellingSums(filerId).values()].filter((sum) => sum >= 100_000);
    expect(direct.length).toBe(floor.length);
  });

  it('a listed nickname agrees: Robert on the file and Bob in the roster', async () => {
    const filerId = oneFiler('Fixturethree');
    const withPairs = await joinRun();
    const bobKey = withPairs.persons[2]?.personKey ?? '';
    expect(withPairs.filers.find((f) => f.filerId === filerId)).toEqual(
      expect.objectContaining({ officeText: 'state-senate', district: '3' }),
    );
    expect(withPairs.used.links.find((l) => l.personKey === bobKey)).toEqual(
      expect.objectContaining({ filerId, method: 'name_match' }),
    );
    const withoutPairs = await joinRun({ pairs: NO_PAIRS });
    expect(withoutPairs.filers.find((f) => f.filerId === filerId)).toBeUndefined();
    const bobAgain = withoutPairs.persons[2]?.personKey ?? '';
    expect(withoutPairs.used.links.find((l) => l.personKey === bobAgain)).toBeUndefined();
    expect(withoutPairs.noFiler).toContain(bobAgain);
  });

  it('a filer whose name agrees with people in two seats is listed with no office and matches nobody', async () => {
    const filerId = oneFiler('Fixturetwo');
    const { pat, lee, bob } = roster();
    const otherLee = person('Lee', 'Fixturetwo', 'house', 12);
    expect(
      seatsAgreeingWith({ last: 'Fixturetwo', first: 'Lee' }, [pat, lee, bob, otherLee], NO_PAIRS),
    ).toEqual([
      { chamber: 'house', district: 9 },
      { chamber: 'house', district: 12 },
    ]);
    const run = await joinRun({ persons: [pat, lee, bob, otherLee] });
    expect(run.filers.find((f) => f.filerId === filerId)).toEqual(
      expect.objectContaining({ officeText: null, district: null }),
    );
    expect(run.used.links.filter((l) => l.filerId === filerId)).toEqual([]);
    expect(run.noFiler).toEqual(expect.arrayContaining([lee.personKey, otherLee.personKey]));
    expect(run.adapter.report().rowsDropped).toContainEqual({
      reason: 'filer_seat_ambiguous',
      count: 1,
    });
  });

  it('a family name alone never places a filer', async () => {
    const filerId = oneFiler('Fixturetwo');
    const kim = person('Kim', 'Fixturetwo', 'house', 9);
    expect(seatsAgreeingWith({ last: 'Fixturetwo', first: 'Lee' }, [kim], NO_PAIRS)).toEqual([]);
    const run = await joinRun({ persons: [kim] });
    expect(run.filers.find((f) => f.filerId === filerId)).toBeUndefined();
    expect(run.used.links).toEqual([]);
    expect(run.noFiler).toEqual([kim.personKey]);
    expect(run.adapter.report().rowsDropped).toContainEqual(
      expect.objectContaining({ reason: 'filer_no_covered_office' }),
    );
  });
});

describe('the la-ethics rows', () => {
  it('two exactly repeated rows under different report numbers count once, two equal rows in one report count twice', async () => {
    const rows = fixtureRows().filter((row) => ['F102', 'F103'].includes(col(row, 'ReportCode')));
    const key = (row: Row): string =>
      JSON.stringify([
        col(row, 'FilerNumber'),
        col(row, 'ContributorName'),
        parseSourceDate(col(row, 'ContributionDate')),
        cents(col(row, 'ContributionAmt')),
      ]);
    const groups = new Map<string, Row[]>();
    for (const row of rows) groups.set(key(row), [...(groups.get(key(row)) ?? []), row]);
    const cross = [...groups.values()].filter(
      (g) => new Set(g.map((row) => col(row, 'ReportNumber'))).size === 2 && g.length === 2,
    );
    const inReport = [...groups.values()].filter(
      (g) => g.length === 2 && new Set(g.map((row) => col(row, 'ReportNumber'))).size === 1,
    );
    expect(cross).toHaveLength(1);
    expect(inReport).toHaveLength(1);
    const repeated = cross[0]?.[0];
    const equal = inReport[0]?.[0];
    const filerId = col(repeated, 'FilerNumber');
    expect(col(equal, 'FilerNumber')).toBe(filerId);

    const { adapter, ctx, lines } = setup();
    await collect(adapter.filers(ctx));
    const out = await collect(adapter.contributions(ctx, windowOf([filerId])));
    expect(adapter.report().duplicatesRemoved).toBe(1);
    expect(adapter.report().rowsDropped).toContainEqual({
      reason: 'exact_repeat_other_report',
      count: 1,
    });
    const repeats = lines.filter((line) => line.parsed['event'] === 'la_ethics.repeats');
    expect(repeats).toHaveLength(1);
    expect(repeats[0]?.parsed).toEqual(expect.objectContaining({ rows: 1, cents: null }));

    // The two equal rows in one report are both yielded (or both summed in their class total).
    const equalCode = col(equal, 'ContributorTypeCode');
    const equalCents = cents(col(equal, 'ContributionAmt'));
    const byClass = (code: string) =>
      rows.filter(
        (row) => col(row, 'FilerNumber') === filerId && col(row, 'ContributorTypeCode') === code,
      );
    const sumOf = (list: readonly Row[]) =>
      list.reduce((sum, row) => sum + cents(col(row, 'ContributionAmt')), 0);
    if (['IND', 'CAN'].includes(equalCode)) {
      const total = out.find((r) => r.contributorClass === equalCode);
      expect(total?.amountCents).toBe(
        sumOf(byClass(equalCode)) -
          (equalCode === col(repeated, 'ContributorTypeCode')
            ? cents(col(repeated, 'ContributionAmt'))
            : 0),
      );
    } else {
      const named = out.filter(
        (r) =>
          r.contributorClass === equalCode &&
          r.organisationName === col(equal, 'ContributorName') &&
          r.amountCents === equalCents &&
          r.date === parseSourceDate(col(equal, 'ContributionDate')),
      );
      expect(named).toHaveLength(2);
    }
    // The repeated pair counts once.
    const repeatedCode = col(repeated, 'ContributorTypeCode');
    const repeatedCents = cents(col(repeated, 'ContributionAmt'));
    if (['IND', 'CAN'].includes(repeatedCode)) {
      const total = out.find((r) => r.contributorClass === repeatedCode);
      expect(total?.amountCents).toBe(sumOf(byClass(repeatedCode)) - repeatedCents);
    } else {
      expect(
        out.filter(
          (r) =>
            r.organisationName === col(repeated, 'ContributorName') &&
            r.amountCents === repeatedCents &&
            r.date === parseSourceDate(col(repeated, 'ContributionDate')),
        ),
      ).toHaveLength(1);
    }
  });

  it('the Louisiana scope row has totals_as_filed true', async () => {
    const run = await receiptsFor(fixtureText(), oneFiler('Fixturetwo'));
    const { personCycles } = buildStatePersonCycles({
      state: laEthicsEntry.state,
      rule: 'election_cycle_by_chamber',
      persons: run.persons,
      links: run.used.links,
      termYears: laEthicsProfile.termYears,
      totalsOf: (personKey, cycle) => {
        const links = run.used.links.filter((l) => l.personKey === personKey && l.cycle === cycle);
        const window = run.windows.find(
          (w) => w.cycle === cycle && links.some((l) => w.filerIds.includes(l.filerId)),
        );
        if (window === undefined) throw new Error('no window');
        return personTotals(
          links.map((l) => l.filerId),
          window,
          run.classified.rows,
        );
      },
      partyClassFiled: false,
      now: NOW.toISOString(),
    });
    expect(personCycles.length).toBeGreaterThan(0);
    const row = stateScopeRow({
      state: laEthicsEntry.state,
      entry: testScope,
      personCycles,
      periods: new Map(),
      now: NOW.toISOString(),
    });
    expect(row).toEqual(
      expect.objectContaining({ totals_as_filed: true, topic_lines_live: false }),
    );
    const off = stateScopeRow({
      state: laEthicsEntry.state,
      entry: { ...testScope, totals_as_filed: false },
      personCycles,
      periods: new Map(),
      now: NOW.toISOString(),
    });
    expect(off?.totals_as_filed).toBe(false);
  });

  it('rows of other report codes are not read and are counted by code', async () => {
    const others = fixtureRows().filter(
      (row) => !['F102', 'F103'].includes(col(row, 'ReportCode')),
    );
    expect(others.length).toBeGreaterThan(0);
    // A roster person agreeing with that filer's name places nothing: its rows are never read.
    const other = others[0];
    const sam = person(col(other, 'FilerFirstName'), col(other, 'FilerLastName'), 'house', 20);
    const { adapter, ctx } = setup({ persons: [...roster().all, sam] });
    const filers = await collect(adapter.filers(ctx));
    expect(filers.map((f) => f.filerId)).not.toContain(col(other, 'FilerNumber'));
    const counts = new Map<string, number>();
    for (const row of others) {
      const reason = `report_code:${col(row, 'ReportCode')}`;
      counts.set(reason, (counts.get(reason) ?? 0) + 1);
    }
    for (const [reason, count] of counts) {
      expect(adapter.report().rowsDropped).toContainEqual({ reason, count });
    }
  });

  it("an individual's and the candidate's own rows leave only as totals with no name; no individual's name or address is in any yielded value or log line", async () => {
    const { adapter, ctx, lines } = setup();
    const filers = await collect(adapter.filers(ctx));
    const out = await collect(adapter.contributions(ctx, windowOf(filers.map((f) => f.filerId))));
    const personal = out.filter((r) => ['IND', 'CAN'].includes(r.contributorClass));
    expect(personal.length).toBeGreaterThan(0);
    expect(personal.every((r) => r.organisationName === null)).toBe(true);
    const keys = personal.map((r) => `${r.filerId}|${r.contributorClass}`);
    expect(new Set(keys).size).toBe(keys.length);
    const texts = [...stringsOf(filers), ...stringsOf(out), ...lines.map((line) => line.raw)];
    for (const text of texts) {
      expect(looksPersonal(text), text).toBe(false);
      for (const value of ['Fixture Person', '123 Fixture St', 'Testville']) {
        expect(text.includes(value), text).toBe(false);
      }
    }
  });

  it("the report link is ShowEForm with the report's digits, and a report number in another form links to the state_site_url", async () => {
    const filerId = oneFiler('Fixturetwo');
    const { built } = await receiptsFor(fixtureText(), filerId);
    const direct = built.receipts.filter((r) => r.channel === 'state_direct');
    expect(direct.length).toBeGreaterThan(0);
    // The latest report of each group, from the file.
    const latest = (spelling: string): string => {
      const rows = fixtureRows().filter(
        (row) => col(row, 'FilerNumber') === filerId && col(row, 'ContributorName') === spelling,
      );
      rows.sort((a, b) => {
        const da = parseSourceDate(col(a, 'ContributionDate')) ?? '';
        const db = parseSourceDate(col(b, 'ContributionDate')) ?? '';
        return da === db
          ? col(a, 'ReportNumber') < col(b, 'ReportNumber')
            ? -1
            : 1
          : da < db
            ? -1
            : 1;
      });
      return col(rows[rows.length - 1], 'ReportNumber');
    };
    const spellings = [...spellingSums(filerId).entries()].filter(([, sum]) => sum >= 100_000);
    const [spelling] = spellings[0] ?? [''];
    const report = latest(spelling);
    expect(direct[0]?.source_url).toBe(laReportUrl(report));
    expect(laReportUrl(report)).toMatch(
      /^https:\/\/www\.ethics\.la\.gov\/CampaignFinanceSearch\/ShowEForm\.aspx\?ReportID=\d+$/,
    );

    const digits = /([0-9]+)$/.exec(report)?.[1] ?? '';
    const rewrite = (form: string): string =>
      fixtureText()
        .split('\n')
        .map((line, i) =>
          i > 0 && line.startsWith(`${filerId},`) ? line.replace(`,${report},`, `,${form},`) : line,
        )
        .join('\n');
    const prefixed = await receiptsFor(rewrite(`LA-${digits}`), filerId);
    expect(prefixed.built.receipts[0]?.source_url).toBe(laReportUrl(`LA-${digits}`));
    expect(laReportUrl(`LA-${digits}`)).toBe(laReportUrl(digits));
    const other = await receiptsFor(rewrite(`X${digits}`), filerId);
    expect(other.built.receipts.length).toBeGreaterThan(0);
    expect(other.built.receipts[0]?.source_url).toBe(testScope.state_site_url);
    expect(laReportUrl(`X${digits}`)).toBeNull();
  });
});

describe('the la-ethics files and dates', () => {
  it('election years: rows in 2022 give 2023 in 2026; rows only in 2024 give null in 2026 and 2027 in 2027', () => {
    expect(laElectionYear(new Set([2022]), '2026-11-16')).toBe(2023);
    expect(laElectionYear(new Set([2024]), '2026-11-16')).toBeNull();
    expect(laElectionYear(new Set([2024]), '2027-11-16')).toBe(2027);
    expect(laElectionYear(new Set([2013]), '2026-11-16')).toBeNull();
    expect(laElectionYear(new Set([2016]), '2026-11-16')).toBe(2019);
  });

  it('laFileName: 2026 gives Contributions_2024_to_2027.csv and 2023 gives Contributions_2020_to_2023.csv', () => {
    expect(laFileName(2026)).toBe('Contributions_2024_to_2027.csv');
    expect(laFileName(2023)).toBe('Contributions_2020_to_2023.csv');
    expect(laFileName(2020)).toBe('Contributions_2020_to_2023.csv');
    expect(laFileName(2019)).toBe('Contributions_2016_to_2019.csv');
  });

  it('amounts and dates are read by the listed forms only', () => {
    expect(cleanAmount(' $1,500.00 ')).toBe('1500.00');
    expect(cleanAmount('1,5')).toBe('15');
    expect(parseSourceDate('6/30/2022 12:00:00 AM')).toBe('2022-06-30');
    expect(parseSourceDate('06/30/2022')).toBe('2022-06-30');
    expect(parseSourceDate('2022-06-30T00:00:00')).toBe('2022-06-30');
    expect(parseSourceDate('02/30/2022')).toBeNull();
    expect(parseSourceDate('June 30, 2022')).toBeNull();
  });

  it('a missing roster fails with LaRosterMissing before any request', async () => {
    const { adapter, ctx, fetcher } = setup({ missing: ['s02-known'] });
    await expect(collect(adapter.filers(ctx))).rejects.toBeInstanceOf(LaRosterMissing);
    expect(fetcher.urls).toEqual([]);
  });

  it('a missing past range file fails with LaFileMissing; a missing current range file in its first year is skipped', async () => {
    const late = setup({
      today: new Date('2026-11-16T12:00:00.000Z'),
      files: { [PAST_FILE]: NOT_FOUND, [CURRENT_FILE]: { body: `${header().join(',')}\n` } },
    });
    await expect(collect(late.adapter.filers(late.ctx))).rejects.toEqual(
      expect.objectContaining({ name: 'LaFileMissing', fileName: PAST_FILE }),
    );
    expect(late.fetcher.urls).toEqual([LA_FILE_BASE + PAST_FILE]);
    await expect(
      collect(setup({ today: late.ctx.now, files: late.files }).adapter.filers(late.ctx)),
    ).rejects.toBeInstanceOf(LaFileMissing);
    const early = setup();
    const filers = await collect(early.adapter.filers(early.ctx));
    expect(filers.length).toBeGreaterThan(0);
    expect(early.fetcher.urls).toEqual([LA_FILE_BASE + PAST_FILE, LA_FILE_BASE + CURRENT_FILE]);
    expect(early.adapter.report().rowsDropped).toContainEqual({ reason: 'file_absent', count: 1 });
  });

  it('a missing column fails with LaFieldsChanged naming it', async () => {
    const renamed = fixtureText().replace('ContributionAmt', 'ContributionAmount');
    const fromHeader = setup({ files: servedFixture(renamed) });
    await expect(collect(fromHeader.adapter.filers(fromHeader.ctx))).rejects.toEqual(
      expect.objectContaining({
        name: 'LaFieldsChanged',
        datasetId: LA_DATASET_ID,
        column: 'ContributionAmt',
      }),
    );
    const unrecorded = header().filter((column) => column !== 'ContributorName');
    const fromRegister = setup({ fields: unrecorded });
    const error: unknown = await collect(fromRegister.adapter.filers(fromRegister.ctx)).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(LaFieldsChanged);
    expect((error as LaFieldsChanged).column).toBe('ContributorName');
    const none = setup({ fields: null });
    await collect(none.adapter.filers(none.ctx));
    expect(
      none.lines.filter((line) => line.parsed['event'] === 'la_ethics.fields_unrecorded'),
    ).toHaveLength(1);
  });

  it('every column the adapter reads is in the fields data/sources.yaml records for its dataset', async () => {
    const entry = (await loadSources()).find((source) => source.id === LA_DATASET_ID);
    expect(entry?.fields).not.toBeNull();
    const recorded = new Set(entry?.fields ?? []);
    expect(LA_COLUMNS.filter((column) => !recorded.has(column))).toEqual([]);
    expect(laEthicsProfile.datasets).toEqual([LA_DATASET_ID]);
  });

  it('a challenge throws LaSourceRefused and yields no row', async () => {
    const { adapter, ctx } = setup({
      files: { [PAST_FILE]: { kind: 'challenge', status: 403 }, [CURRENT_FILE]: NOT_FOUND },
    });
    const yielded: StateFiler[] = [];
    const error: unknown = await (async () => {
      for await (const filer of adapter.filers(ctx)) yielded.push(filer);
    })().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LaSourceRefused);
    expect((error as LaSourceRefused).reason).toBe('challenge');
    expect((error as LaSourceRefused).datasetId).toBe(LA_DATASET_ID);
    expect(yielded).toEqual([]);
  });

  it('the adapter writes nothing to the bucket and never calls fetch() or download()', async () => {
    const bucket = createMemoryBucket();
    const { adapter, ctx, fetcher } = setup({ bucket });
    const filers = await collect(adapter.filers(ctx));
    await collect(adapter.contributions(ctx, windowOf(filers.map((f) => f.filerId))));
    expect(bucket.keys()).toEqual([]);
    expect(fetcher.fetchCalls).toBe(0);
    expect(fetcher.downloadCalls).toBe(0);
    const report = adapter.report();
    expect(report.datasets).toEqual({
      [LA_DATASET_ID]: {
        edition: '2024-02-26',
        downloaded_on: TODAY,
        source_url: LA_FILE_BASE + PAST_FILE,
      },
    });
    expect(report.requests).toBe(fetcher.urls.length);
    expect(report.rowsRead).toBe(fixtureRows().length);
  });

  it('a window whose rule is not election_cycle_by_chamber is refused', async () => {
    const { adapter, ctx } = setup();
    await expect(
      collect(
        adapter.contributions(ctx, { ...windowOf(['1']), rule: 'two_year_dated', cycle: 2024 }),
      ),
    ).rejects.toThrow('window_rule_unsupported');
  });
});

describe('the la-ethics statewide campaigns', () => {
  /** The capture's statewide cut once it is made; until then the made-up one of the same shape. */
  const STATEWIDE = existsSync(join(FIXTURE_DIR, 'contributions-statewide.csv'))
    ? 'contributions-statewide.csv'
    : 'zz-contributions-statewide.csv';

  function statewideText(): string {
    return readFileSync(fixtureFile(FIXTURE_DIR, STATEWIDE), 'utf8');
  }

  /** The range file of the legislative fixture with the statewide fixture's rows after it. */
  function withStatewide(rows: (lines: string[]) => string[] = (lines) => lines): string {
    const [head, ...lines] = statewideText()
      .split('\n')
      .filter((line) => line !== '');
    if (head !== header().join(',')) {
      throw new Error('the statewide fixture has another header');
    }
    return `${fixtureText().replace(/\n?$/u, '\n')}${rows(lines).join('\n')}\n`;
  }

  function statewideFilerIds(last: string): string[] {
    const ids = fixtureRows(statewideText())
      .filter((row) => col(row, 'FilerLastName') === last)
      .map((row) => col(row, 'FilerNumber'));
    return [...new Set(ids)].sort();
  }

  function statewideNameOf(filerId: string): { first: string; last: string } {
    const row = fixtureRows(statewideText()).find((r) => col(r, 'FilerNumber') === filerId);
    return { first: col(row, 'FilerFirstName'), last: col(row, 'FilerLastName') };
  }

  /** The first statewide filer, the governor's campaign, and the one placed by the Supreme Court. */
  function fixtureFilers(): { governor: string; court: string } {
    const [governor] = statewideFilerIds('Fixturegov');
    const [court] = statewideFilerIds('Fixturecourt');
    if (governor === undefined || court === undefined) {
      throw new Error('the statewide fixture lacks the governor or the court filer');
    }
    return { governor, court };
  }

  function statewidePerson(first: string, last: string, officeTypeId: string): StatePerson {
    personCount += 1;
    return {
      personKey: `wikidata:Q${String(800_000 + personCount)}`,
      role: 'officeholder',
      name: `${first} ${last}`,
      firstName: first,
      lastName: last,
      officeKey: `la-${officeTypeId}`,
      chamber: null,
      officeTypeId,
      district: null,
      raceKey: null,
      electionKey: null,
      electionYear: null,
    };
  }

  /** The roster's legislators, a governor named as the governor's filer and a Supreme Court justice. */
  function statewideRoster(): { governor: StatePerson; court: StatePerson; all: StatePerson[] } {
    const { governor: governorFiler, court: courtFiler } = fixtureFilers();
    const g = statewideNameOf(governorFiler);
    const c = statewideNameOf(courtFiler);
    const governor = statewidePerson(g.first, g.last, 'governor');
    const court = statewidePerson(c.first, c.last, 'state-appellate-judge');
    return { governor, court, all: [...roster().all, governor, court] };
  }

  /** Filers, proposals, used links, windows and rows, as the run makes them, statewide seat group included. */
  async function statewideRun(persons: readonly StatePerson[], text: string = withStatewide()) {
    const run = setup({ persons, files: servedFixture(text) });
    const filers = await collect(run.adapter.filers(run.ctx));
    assertStatewideProfile('election_cycle_by_chamber', laEthicsProfile, filers);
    const { proposals, noFiler } = proposeLinks({
      persons,
      filers,
      profile: laEthicsProfile,
      rule: 'election_cycle_by_chamber',
      pairs: BOB_PAIRS,
      today: TODAY,
    });
    const used = usedLinks({
      state: laEthicsEntry.state,
      rule: 'election_cycle_by_chamber',
      proposals,
      noFiler,
      entries: [],
      filers: new Map(filers.map((filer) => [filer.filerId, filer])),
    });
    const chamberOf = new Map(persons.map((p) => [p.personKey, p.chamber]));
    const windows = windowsFor({
      rule: 'election_cycle_by_chamber',
      links: used.links,
      chamberOf: (key) => chamberOf.get(key) ?? null,
      termYears: laEthicsProfile.termYears,
      statewideTermYears: laEthicsProfile.statewideTermYears ?? null,
    });
    const rows: StateContributionRow[] = [];
    for (const window of windows) {
      rows.push(...(await collect(run.adapter.contributions(run.ctx, window))));
    }
    return { ...run, filers, proposals, noFiler, used, windows, rows };
  }

  it('a statewide filer is resolved to its office type and a legislative one is not', async () => {
    const { governor, court } = fixtureFilers();
    const people = statewideRoster();
    expect(statewideOfficesAgreeingWith(statewideNameOf(governor), people.all, NO_PAIRS)).toEqual([
      'governor',
    ]);
    expect(seatsAgreeingWith(statewideNameOf(governor), people.all, NO_PAIRS)).toEqual([]);
    const run = await statewideRun(people.all);
    const statewide = run.filers.find((f) => f.filerId === governor);
    expect(statewide).toEqual(
      expect.objectContaining({ officeText: 'governor', district: null, electionYear: 2023 }),
    );
    expect(laEthicsProfile.statewideOfficeOf?.(statewide?.officeText ?? null)).toBe('governor');
    expect(laEthicsProfile.chamberOf(statewide?.officeText ?? null)).toBeNull();
    const legislative = run.filers.find((f) => f.filerId === oneFiler('Fixturetwo'));
    expect(legislative?.officeText).toBe('state-house');
    expect(laEthicsProfile.statewideOfficeOf?.(legislative?.officeText ?? null)).toBeNull();
    // A filer placed only by an office elected on another schedule is not listed.
    expect(run.filers.find((f) => f.filerId === court)).toBeUndefined();
    expect(run.adapter.report().rowsDropped).toContainEqual({
      reason: 'filer_statewide_off_cycle',
      count: 1,
    });
    expect(run.noFiler).toContain(people.court.personKey);
    for (const type of LA_STATEWIDE_OFFICE_TYPES) {
      expect(STATE_SCOPE_STATEWIDE_TYPES).toContain(type);
      expect(laEthicsProfile.statewideOfficeOf?.(type)).toBe(type);
    }
    for (const text of ['utility-commission', 'state-appellate-judge', 'state-house', null]) {
      expect(laEthicsProfile.statewideOfficeOf?.(text)).toBeNull();
    }
    expect(laEthicsProfile.statewideTermYears).toBe(4);
  });

  it('a statewide person is linked only through the unique name, office and no-district tier, and its rows are read in a four-year statewide window', async () => {
    const { governor } = fixtureFilers();
    const people = statewideRoster();
    const run = await statewideRun(people.all);
    const ofGovernor = run.proposals.filter((p) => p.personKey === people.governor.personKey);
    expect(ofGovernor).toEqual([
      expect.objectContaining({
        filerId: governor,
        tier: 'name_office_district_unique',
        outcome: 'unique_name_match',
        cycle: 2023,
      }),
    ]);
    expect(ofGovernor[0]?.evidence.district).toBeNull();
    expect(run.used.links.find((l) => l.personKey === people.governor.personKey)).toEqual(
      expect.objectContaining({ filerId: governor, method: 'name_match', cycle: 2023 }),
    );
    const window = run.windows.find((w) => w.seatGroup === 'statewide');
    expect(window).toEqual(
      expect.objectContaining({
        cycle: 2023,
        from: '2020-01-01',
        to: '2023-12-31',
        chamber: null,
        filerIds: [governor],
      }),
    );
    const own = fixtureRows(statewideText()).filter((row) => col(row, 'FilerNumber') === governor);
    const read = run.rows.filter((row) => row.filerId === governor);
    expect(read.reduce((sum, row) => sum + row.amountCents, 0)).toBe(
      own.reduce((sum, row) => sum + cents(col(row, 'ContributionAmt')), 0),
    );
    // A legislator of the governor's name makes the filer agree with two offices: no link.
    const { first, last } = statewideNameOf(governor);
    const namesake = person(first, last, 'house', 21);
    const both = await statewideRun([...people.all, namesake]);
    expect(both.filers.find((f) => f.filerId === governor)).toEqual(
      expect.objectContaining({ officeText: null, district: null }),
    );
    expect(both.used.links.filter((l) => l.filerId === governor)).toEqual([]);
    expect(both.noFiler).toEqual(
      expect.arrayContaining([people.governor.personKey, namesake.personKey]),
    );
  });

  it('a statewide name matching two filers makes no link', async () => {
    const { governor } = fixtureFilers();
    const twin = '90999';
    expect(statewideFilerIds('Fixturegov')).toEqual([governor]);
    const text = withStatewide((lines) => [
      ...lines,
      ...lines
        .filter((line) => line.startsWith(`${governor},`))
        .map((line) => `${twin}${line.slice(governor.length)}`),
    ]);
    const people = statewideRoster();
    const run = await statewideRun(people.all, text);
    expect(
      run.filers
        .filter((f) => f.filerId === governor || f.filerId === twin)
        .map((f) => f.officeText),
    ).toEqual(['governor', 'governor']);
    const ofGovernor = run.proposals.filter((p) => p.personKey === people.governor.personKey);
    expect(ofGovernor.map((p) => [p.filerId, p.outcome])).toEqual([
      [governor, 'ambiguous'],
      [twin, 'ambiguous'],
    ]);
    expect(run.used.links.filter((l) => l.personKey === people.governor.personKey)).toEqual([]);
    expect(run.rows.filter((r) => r.filerId === governor || r.filerId === twin)).toEqual([]);
  });
});

describe('the la-ethics registry entry and fixtures', () => {
  it('the entry is la-ethics for LA with the profile of the unique three-way tier', () => {
    expect(laEthicsEntry.id).toBe('la-ethics');
    expect(laEthicsEntry.profile).toBe(laEthicsProfile);
    expect(laEthicsProfile.tiers).toEqual(['name_office_district_unique']);
    expect(laEthicsProfile.duplicateRule).toBe('exact_repeat_other_report');
    expect(laEthicsProfile.termYears).toEqual({ house: 4, senate: 4 });
    expect(laEthicsProfile.chamberOf('state-house')).toBe('house');
    expect(laEthicsProfile.chamberOf('state-senate')).toBe('senate');
    expect(laEthicsProfile.chamberOf('governor')).toBeNull();
    expect(Object.values(laEthicsProfile.classes)).not.toContain('party_caucus');
    expect(laEthicsEntry.create(unclassifiedStateClassifier()).id).toBe('la-ethics');
  });

  it('every committed fixture under __fixtures__/la is either named zz- with no sidecar, or has a sidecar holding only url, fetchedAt, sha256, contentType and, together or not at all, originalSha256 and transformations; the sidecar of contributions.csv holds an originalSha256 of 64 lower-case hex characters different from its sha256, an entry beginning `cut to ` and a `redacted: ` entry that lists the renaming', async () => {
    const names = readdirSync(FIXTURE_DIR).sort();
    const sidecars = new Set(names.filter((name) => name.endsWith('.meta.json')));
    const files = names.filter((name) => !name.endsWith('.meta.json'));
    expect(files.length).toBeGreaterThan(0);
    const allowed = new Set([
      'url',
      'fetchedAt',
      'sha256',
      'contentType',
      'originalSha256',
      'transformations',
    ]);
    for (const name of files) {
      if (name.startsWith('zz-')) {
        expect(sidecars.has(`${name}.meta.json`)).toBe(false);
        continue;
      }
      const path = fixtureFile(FIXTURE_DIR, name);
      const raw = JSON.parse(
        readFileSync(fixtureFile(FIXTURE_DIR, `${name}.meta.json`), 'utf8'),
      ) as Record<string, unknown>;
      expect(Object.keys(raw).filter((key) => !allowed.has(key))).toEqual([]);
      expect(SidecarSchema.safeParse(raw).success).toBe(true);
      const { meta } = await readSavedSample(path);
      expect(meta.originalSha256 === undefined).toBe(meta.transformations === undefined);
      if (name === 'contributions.csv') {
        expect(meta.originalSha256).toMatch(/^[0-9a-f]{64}$/);
        expect(meta.originalSha256).not.toBe(meta.sha256);
        const notes = meta.transformations ?? [];
        expect(notes.some((note) => note.startsWith('cut to '))).toBe(true);
        expect(
          notes.some((note) => note.startsWith('redacted: ') && note.includes('Fixtureone')),
        ).toBe(true);
      }
    }
    // A sidecar always belongs to a file.
    for (const sidecar of sidecars) {
      expect(files).toContain(sidecar.slice(0, -'.meta.json'.length));
    }
  });
});

describe('the la-ethics contributor classifier', () => {
  /** Seven made-up individuals of filer 90003 in 2023, after the fixture's own rows. */
  function withIndividuals(): string {
    const made = [1, 2, 3, 4, 5, 6, 7].map(
      (n) =>
        `90003,Fixturetwo,Lee,F102,10-P,100399,IND,Fixture Person ${String(n)},123 Fixture St,,Testville,ZZ,00000,CONTRIB,Fixture,03/0${String(n)}/2023,10.00,`,
    );
    return `${fixtureText().trimEnd()}\n${made.join('\n')}\n`;
  }

  it('the classifier gets no employer or occupation (the file has none) and no name reaches a row', async () => {
    const classifier = recordingClassifier();
    const run = setup({ files: servedFixture(withIndividuals()), classifier });
    await collect(run.adapter.filers(run.ctx));
    const rows = await collect(run.adapter.contributions(run.ctx, windowOf(['90003'])));
    const individual = classifier.texts.filter((text) => text.kind === 'individual');
    expect(individual.length).toBeGreaterThan(0);
    expect(individual.every((text) => text.employer === null && text.occupation === null)).toBe(
      true,
    );
    const text = JSON.stringify(rows);
    for (const marker of ['Fixture Person', '123 Fixture St']) {
      expect(text).not.toContain(marker);
    }
    expect(classifier.hashes()).toBeGreaterThanOrEqual(7);
  });

  it('contributorsCapped counts distinct contributors up to five', async () => {
    const run = setup({
      files: servedFixture(withIndividuals()),
      classifier: recordingClassifier(),
    });
    await collect(run.adapter.filers(run.ctx));
    const rows = await collect(run.adapter.contributions(run.ctx, windowOf(['90003'])));
    const ind = rows.filter((row) => row.contributorClass === 'IND');
    expect(ind).toHaveLength(1);
    expect(ind[0]?.contributorsCapped).toBe(5);
    // The fixture's own rows alone: one name and one ZIP code, one contributor.
    const plain = setup({ classifier: recordingClassifier() });
    await collect(plain.adapter.filers(plain.ctx));
    const own = await collect(plain.adapter.contributions(plain.ctx, windowOf(['90003'])));
    expect(
      own.filter((row) => row.contributorClass === 'IND').map((r) => r.contributorsCapped),
    ).toEqual([1]);
  });
});
