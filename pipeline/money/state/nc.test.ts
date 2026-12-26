// The North Carolina adapter (`nc-sbe-cf`, PIPE-money-state-nc) on the fixtures under
// __fixtures__/nc: the export parser, superseded originals, the committee lookup and its cache, the
// clearance before any request, the form steps, the join, the receipt links and the expenditure
// exports with the spending lines they make. No case starts a browser or fetches: a fake form
// session serves the fixture exports and lookup pages.
// The join and the receipt links cover the two chambers and the Council of State.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createLogger, looksPersonal } from '@citizenrun/shared';
import { BMoneySpendingLineSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { SourceEntrySchema } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import { FormExportError } from '../../lib/fetch/form-export.ts';
import type { FormSession, FormStep, RequestStart } from '../../lib/fetch/form-export.ts';
import type { PipelineFetcher } from '../../lib/fetch/fetcher.ts';
import type { FetchResult, Fetcher, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  NC_COLUMNS,
  NC_COMMITTEE_CACHE_KEY,
  NC_COMMITTEE_REFRESH_DAYS,
  NC_EXPORT_OFFICES,
  NC_EXPORT_URL,
  NC_OFFICE_CHECKBOX,
  NC_OFFICE_TEXT,
  NC_SEARCH_PAGE,
  NC_SIDE_CHECKBOX,
  NC_STATEWIDE_OFFICES,
  NcCommitteeCacheSchema,
  NcFieldsChanged,
  NcSourceNotCleared,
  NcSourceRefused,
  cleanAmount,
  dropSupersededOriginals,
  formStepsFor,
  makeNcSbeCfAdapter,
  ncFilerPageUrl,
  ncLookupUrl,
  ncOfficeText,
  ncReportId,
  ncSbeCfEntry,
  ncSbeCfProfile,
  parseCommitteeLookup,
  parseNcExport,
  parseNcExpenditures,
  parseSourceDate,
  ncStatewideCheckbox,
} from '../../sources/states/nc-sbe-cf.ts';
import type { NcExportOffice, NcRow, NcStatewideOffice } from '../../sources/states/nc-sbe-cf.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { SidecarSchema, readSavedSample } from '../../testing/saved-sample.ts';
import { STATE_SCOPE_STATEWIDE_TYPES } from './inputs.ts';
import type { StatePerson } from './inputs.ts';
import { proposeLinks, usedLinks } from './join.ts';
import type { UsedLink } from './join.ts';
import { buildStateReceipts, classify, donorIndex, spellingKey } from './rows.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  unclassifiedStateClassifier,
} from './rows-individuals.ts';
import { NO_PURPOSE_MAP, buildStateSpendingLines, normaliseSpendingText } from './spending.ts';
import type { PurposeMapLookup } from './spending.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import type {
  StateContributionRow,
  StateExpenditureRow,
  StateFiler,
  StateScopeEntry,
  StateWindow,
} from './types.ts';

const testScope: StateScopeEntry = {
  scope: 'NC',
  topic_lines_live: false,
  window_rule: 'two_year_dated',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/search',
};

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'nc');
const NOW = new Date('2026-12-14T12:00:00.000Z');
const TODAY = '2026-12-14';
const CYCLE = 2026;
/** A seat held reads every two-year period since 2018 (D-1024). */
const CYCLES_SINCE_2018 = [2018, 2020, 2022, 2024, 2026];
const WINDOW = { from: '2025-01-01', to: '2026-12-31' } as const;
const NO_PAIRS: ReadonlySet<string> = new Set();
const CONTACT_VALUES = ['123 Fixture St', 'Testville', '00000', '555-0100', 'fixture@example.test'];

/** The path of an NC fixture; throws naming it when the file does not exist. */
function fixtureFile(dir: string, name: string): string {
  const path = join(dir, name);
  if (!existsSync(path)) {
    throw new Error(`no fixture named ${name}`);
  }
  return path;
}

function fixtureBytes(name: string): Uint8Array {
  return new Uint8Array(readFileSync(fixtureFile(FIXTURE_DIR, name)));
}

function fixtureText(name: string): string {
  return readFileSync(fixtureFile(FIXTURE_DIR, name), 'utf8');
}

/** A Council of State office's saved sample: the captured cut, else the made-up one; null for none. */
function statewideFixture(office: NcStatewideOffice): string | null {
  const name = `export-${office.text.toLowerCase().replace(/[^a-z0-9]+/gu, '-')}.csv`;
  return [name, `zz-${name}`].find((found) => existsSync(join(FIXTURE_DIR, found))) ?? null;
}

/** The fixture an office's export answers with; null for an office with none (an empty export). */
function exportFixture(office: NcExportOffice): string | null {
  return typeof office === 'string' ? `zz-export-${office}.csv` : statewideFixture(office);
}

/** The export fixtures, in export order: the House, the Senate, then the Council of State's. */
const EXPORT_FIXTURES: readonly string[] = NC_EXPORT_OFFICES.flatMap((office) => {
  const name = exportFixture(office);
  return name === null ? [] : [name];
});

/** The Council of State offices with a fixture export. */
const STATEWIDE_WITH_FIXTURE = NC_STATEWIDE_OFFICES.filter(
  (office) => statewideFixture(office) !== null,
);

type LookupEntry = { OrgName: string; SBoEID: string; CandName: string; OrgGroupID: number };

/** The lookup fixtures, by committee id. */
function lookupFixtures(): Map<string, LookupEntry> {
  const out = new Map<string, LookupEntry>();
  for (const name of readdirSync(FIXTURE_DIR).sort()) {
    if (/^(zz-)?lookup-.+\.json$/u.test(name) && !name.endsWith('.meta.json')) {
      const entry = JSON.parse(fixtureText(name)) as LookupEntry;
      out.set(entry.SBoEID, entry);
    }
  }
  return out;
}

/** Every row of a fixture export as the file holds it, by header name. */
function rawRows(name: string): Record<string, string>[] {
  const text = fixtureText(name).replace(/^\uFEFF/u, '');
  const [head, ...lines] = text.split(/\r?\n/u).filter((line) => line !== '');
  const split = (line: string): string[] => {
    const cells: string[] = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const char = line[i] ?? '';
      if (quoted) {
        if (char === '"' && line[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else if (char === '"') {
          quoted = false;
        } else {
          cell += char;
        }
      } else if (char === '"') {
        quoted = true;
      } else if (char === ',') {
        cells.push(cell);
        cell = '';
      } else {
        cell += char;
      }
    }
    cells.push(cell);
    return cells;
  };
  const header = split(head ?? '');
  return lines.map((line) => {
    const cells = split(line);
    return Object.fromEntries(header.map((name, i) => [name, cells[i] ?? '']));
  });
}

/** Every row of every export fixture. */
function allRawRows(): Record<string, string>[] {
  return EXPORT_FIXTURES.flatMap((name) => rawRows(name));
}

const TYPE = NC_COLUMNS.type[0];
const NAME = NC_COLUMNS.name[0];
const COMMITTEE = NC_COLUMNS.committeeId[0];
const COMMITTEE_NAME = NC_COLUMNS.committeeName[0];
const REPORT = NC_COLUMNS.report[0];

const ORG_TYPES = new Set(
  Object.entries(ncSbeCfProfile.classes)
    .filter(([, category]) => category === 'organisation' || category === 'party_caucus')
    .map(([type]) => type),
);

// ---------------------------------------------------------------------------------------------
// The fake session, fetcher and context

type SessionCalls = {
  exports: FormStep[][];
  lookups: string[];
  events: string[];
  closed: number;
};

/** A form session that answers the fixture exports by the office checked and the lookup pages by name. */
function fakeSession(
  opts: {
    exportError?: FormExportError;
    lookupError?: FormExportError;
    events?: string[];
    /** An export's bytes by the office text searched, in place of the fixture's. */
    exportBytes?: (office: string, side: 'export' | 'expenditures') => Uint8Array | undefined;
  } = {},
): { session: FormSession; calls: SessionCalls } {
  const calls: SessionCalls = { exports: [], lookups: [], events: opts.events ?? [], closed: 0 };
  const log: RequestStart[] = [];
  const lookups = lookupFixtures();
  const start = (path: string): void => {
    log.push({ host: 'cf.ncsbe.gov', path, at: log.length * 2_000 });
  };
  const session: FormSession = {
    exportAfterForm(o) {
      calls.exports.push([...o.steps]);
      calls.events.push('export');
      start('/CFTxnLkup/AdvancedSearch');
      if (opts.exportError !== undefined) {
        return Promise.reject(opts.exportError);
      }
      start('/CFTxnLkup/Results');
      start('/CFTxnLkup/Export');
      const office = NC_EXPORT_OFFICES.find((candidate) =>
        o.steps.some(
          (step) =>
            step.kind === 'check' &&
            step.selector ===
              (typeof candidate === 'string'
                ? NC_OFFICE_CHECKBOX[candidate]
                : ncStatewideCheckbox(candidate)),
        ),
      );
      if (office === undefined) {
        return Promise.reject(new Error('no office is checked'));
      }
      const side = o.steps.some(
        (step) => step.kind === 'check' && step.selector === NC_SIDE_CHECKBOX.expenditures,
      )
        ? 'expenditures'
        : 'export';
      const own = opts.exportBytes?.(ncOfficeText(office), side);
      if (own !== undefined) {
        return Promise.resolve({ bytes: own, finalUrl: NC_EXPORT_URL });
      }
      if (side === 'expenditures') {
        // Only the chambers have an expenditure fixture; another office answers the header alone.
        const bytes =
          typeof office === 'string'
            ? fixtureBytes(`zz-${side}-${office}.csv`)
            : headerOnly(`zz-${side}-house.csv`);
        return Promise.resolve({ bytes, finalUrl: NC_EXPORT_URL });
      }
      const name = exportFixture(office);
      // An office with no fixture answers an export of the header alone.
      const bytes = name === null ? headerOnly() : fixtureBytes(name);
      return Promise.resolve({ bytes, finalUrl: NC_EXPORT_URL });
    },
    readDocument(o) {
      const name = new URL(o.url).searchParams.get('name') ?? '';
      calls.lookups.push(name);
      calls.events.push('lookup');
      start('/CFOrgLkup/CommitteeGeneralResult');
      if (opts.lookupError !== undefined) {
        return Promise.reject(opts.lookupError);
      }
      const entry = [...lookups.values()].find((found) => found.OrgName === name);
      const data = entry === undefined ? [] : [entry];
      const html = `<html><script>var x = {"data":{"Data":${JSON.stringify(data)},"Total":${String(data.length)}}};</script></html>`;
      return Promise.resolve({ status: 200, html, finalUrl: o.url });
    },
    requestLog: () => [...log],
    close() {
      calls.closed += 1;
      return Promise.resolve();
    },
  };
  return { session, calls };
}

/** A fixture's header line alone (the house export's by default): an export with no rows. */
function headerOnly(name = 'zz-export-house.csv'): Uint8Array {
  const [head] = fixtureText(name).split(/\r?\n/u);
  return new TextEncoder().encode(`${head ?? ''}\r\n`);
}

type Robots = Awaited<ReturnType<PipelineFetcher['robotsFor']>>;
const ABSENT: Robots = {
  verdict: { status: 404, kind: 'absent', rules: null },
  decision: 'absent',
};

type FakeFetcher = Fetcher &
  Pick<PipelineFetcher, 'robotsFor'> & {
    readonly fetchCalls: number;
    readonly downloadCalls: number;
    readonly streamCalls: number;
    readonly robotsUrls: string[];
  };

function fakeFetcher(robots: (url: string) => Robots = () => ABSENT): FakeFetcher {
  let fetchCalls = 0;
  let downloadCalls = 0;
  let streamCalls = 0;
  const robotsUrls: string[] = [];
  return {
    get fetchCalls() {
      return fetchCalls;
    },
    get downloadCalls() {
      return downloadCalls;
    },
    get streamCalls() {
      return streamCalls;
    },
    robotsUrls,
    fetch(): Promise<FetchResult> {
      fetchCalls += 1;
      return Promise.reject(new Error('the adapter called fetch()'));
    },
    download(): Promise<FetchResult> {
      downloadCalls += 1;
      return Promise.reject(new Error('the adapter called download()'));
    },
    stream(): Promise<StreamResult> {
      streamCalls += 1;
      return Promise.reject(new Error('the adapter called stream()'));
    },
    robotsFor(url) {
      robotsUrls.push(url);
      return Promise.resolve(robots(url));
    },
  };
}

function sourceEntry(overrides: Partial<Record<string, unknown>> = {}): SourceEntry {
  return SourceEntrySchema.parse({
    id: 'nc-sbe-cf',
    kind: 'dataset',
    name: 'Fixture transaction search export',
    publisher: 'Fixture board',
    url: NC_EXPORT_URL,
    terms_url: 'https://fixture.example/terms',
    terms_read_on: '2026-12-01',
    basis: 'Fixture basis',
    licence_spdx: null,
    attribution: null,
    robots_checked_on: '2026-12-01',
    ci_status: 'unknown',
    notes: null,
    hosts: ['cf.ncsbe.gov'],
    ...overrides,
  });
}

/** A captured logger: every line it writes, as JSON text. */
function capturedLog(): { lines: string[]; log: ReturnType<typeof createLogger> } {
  const lines: string[] = [];
  return {
    lines,
    log: createLogger({ service: 'pipeline', level: 'info', sink: (line) => lines.push(line) }),
  };
}

type Harness = {
  ctx: RunContext;
  fetcher: FakeFetcher;
  bucket: MemoryBucket;
  calls: SessionCalls;
  opened: number;
  lines: string[];
  adapter: ReturnType<typeof makeNcSbeCfAdapter>;
};

function harness(
  opts: {
    entry?: SourceEntry;
    robots?: (url: string) => Robots;
    exportError?: FormExportError;
    lookupError?: FormExportError;
    bucket?: MemoryBucket;
    events?: string[];
    exportBytes?: (office: string, side: 'export' | 'expenditures') => Uint8Array | undefined;
  } = {},
): Harness {
  const fetcher = fakeFetcher(opts.robots);
  const bucket = opts.bucket ?? createMemoryBucket();
  const { lines, log } = capturedLog();
  const ctx = fixtureContext({ bucket, fetcher, now: NOW, log });
  const { session, calls } = fakeSession({
    ...(opts.exportError === undefined ? {} : { exportError: opts.exportError }),
    ...(opts.lookupError === undefined ? {} : { lookupError: opts.lookupError }),
    ...(opts.events === undefined ? {} : { events: opts.events }),
    ...(opts.exportBytes === undefined ? {} : { exportBytes: opts.exportBytes }),
  });
  const state = { opened: 0 };
  const adapter = makeNcSbeCfAdapter({
    openSession: () => {
      state.opened += 1;
      return Promise.resolve(session);
    },
    sources: () => Promise.resolve([opts.entry ?? sourceEntry()]),
  });
  return {
    ctx,
    fetcher,
    bucket,
    calls,
    get opened() {
      return state.opened;
    },
    lines,
    adapter,
  };
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

function windowOf(filerIds: readonly string[]): StateWindow {
  return {
    rule: 'two_year_dated',
    cycle: CYCLE,
    from: WINDOW.from,
    to: WINDOW.to,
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

/** All fixture rows of every export, parsed and with superseded originals dropped. */
function keptRows(): NcRow[] {
  return EXPORT_FIXTURES.flatMap(
    (name) => dropSupersededOriginals(parseNcExport(fixtureBytes(name)).rows).kept,
  );
}

function person(n: number, fullName: string, chamber: 'house' | 'senate'): StatePerson {
  const tokens = fullName.split(/\s+/u);
  return {
    personKey: `openstates:fixture-${String(n)}`,
    role: 'officeholder',
    name: fullName,
    firstName: tokens[0] ?? null,
    lastName: tokens[tokens.length - 1] ?? null,
    officeKey: `nc-${chamber}-fixture`,
    chamber,
    district: null,
    raceKey: null,
    electionKey: null,
    electionYear: null,
  };
}

function daysBefore(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------------------------

describe('the nc-sbe-cf parser', () => {
  it('addresses, professions and employers are dropped at parse', async () => {
    // The fixture's unread columns also get a contact value the source could hold.
    const text = fixtureText('zz-export-house.csv').replace(
      /,Fixture,,(\r?\n)/gu,
      ',fixture@example.test 555-0100,,$1',
    );
    const bytes = new TextEncoder().encode(text);
    for (const value of CONTACT_VALUES) {
      expect(text).toContain(value);
    }
    const parsed = parseNcExport(bytes);
    expect(parsed.rows.length).toBeGreaterThan(0);
    const h = harness();
    const filers = await collect(h.adapter.filers(h.ctx));
    const rows = await collect(
      h.adapter.contributions(h.ctx, windowOf(filers.map((f) => f.filerId))),
    );
    expect(rows.length).toBeGreaterThan(0);
    const out = stringsOf([parsed.rows, rows, filers, h.adapter.report(), h.lines]);
    for (const value of out) {
      for (const contact of CONTACT_VALUES) {
        expect(value).not.toContain(contact);
      }
      expect(value).not.toContain('Fixture Person');
      expect(looksPersonal(value), value).toBe(false);
    }
  });

  it('loans, refunds and interest are not contributions and are dropped by type', () => {
    const raw = allRawRows();
    const notContribution = ['Outstanding Loan', 'Loan', 'Forgiven Loan', 'Refund', 'Interest'];
    const expected: Record<string, number> = {};
    for (const row of raw) {
      const type = row[TYPE] ?? '';
      if (notContribution.includes(type)) {
        expected[`not_contribution:${type}`] = (expected[`not_contribution:${type}`] ?? 0) + 1;
      }
    }
    expect(Object.keys(expected).sort()).toEqual(
      notContribution.map((type) => `not_contribution:${type}`).sort(),
    );
    const dropped: Record<string, number> = {};
    const rows: NcRow[] = [];
    for (const name of EXPORT_FIXTURES) {
      const parsed = parseNcExport(fixtureBytes(name));
      rows.push(...parsed.rows);
      for (const [reason, count] of Object.entries(parsed.dropped)) {
        dropped[reason] = (dropped[reason] ?? 0) + count;
      }
    }
    for (const [reason, count] of Object.entries(expected)) {
      expect(dropped[reason]).toBe(count);
    }
    expect(rows.some((row) => notContribution.includes(row.contributorClass))).toBe(false);
    // The one row with an impossible date is dropped as invalid.
    expect(dropped['row_invalid']).toBe(1);
  });

  it("an original report's rows are dropped when an amendment of the same period exists, and both are kept when none does", () => {
    const raw = rawRows('zz-export-house.csv');
    const amendment = raw.find((row) => (row[REPORT] ?? '').endsWith(' (Amendment)'));
    if (amendment === undefined) throw new Error('the house fixture has no amendment');
    const amendedId = amendment[COMMITTEE] ?? '';
    const base = (amendment[REPORT] ?? '').replace(/ \(Amendment\)$/u, '');
    const originals = raw.filter((row) => row[COMMITTEE] === amendedId && row[REPORT] === base);
    expect(originals.length).toBeGreaterThan(0);
    // Another committee filed the same period with no amendment.
    const unamended = raw.find((row) => row[COMMITTEE] !== amendedId && row[REPORT] === base);
    if (unamended === undefined) throw new Error('the house fixture has no unamended report');

    const parsed = parseNcExport(fixtureBytes('zz-export-house.csv')).rows;
    const { kept, dropped } = dropSupersededOriginals(parsed);
    const originalParsed = parsed.filter((r) => r.filerId === amendedId && r.reportName === base);
    expect(originalParsed.length).toBeGreaterThan(0);
    expect(dropped).toBe(originalParsed.length);
    expect(kept.some((r) => r.filerId === amendedId && r.reportName === base)).toBe(false);
    expect(
      kept.some((r) => r.filerId === amendedId && r.reportName === `${base} (Amendment)`),
    ).toBe(true);
    const otherId = unamended[COMMITTEE] ?? '';
    expect(kept.filter((r) => r.filerId === otherId && r.reportName === base)).toEqual(
      parsed.filter((r) => r.filerId === otherId && r.reportName === base),
    );
  });

  it('parseCommitteeLookup reads the embedded data with a brace and an escaped quote inside a string', () => {
    const html = fixtureText('zz-lookup-page.html');
    // The test's own reading of the page's data: the object assigned in its script.
    const script = /var \w+ = (\{.*\});/u.exec(html)?.[1];
    if (script === undefined) throw new Error('the page fixture has no script object');
    const entries = (JSON.parse(script) as { data: { Data: Record<string, unknown>[] } }).data.Data;
    expect(entries).toHaveLength(3);
    const third = entries[2];
    expect(String(third?.['CandName'])).toContain('}');
    expect(String(third?.['CandName'])).toContain('"');
    for (const entry of entries) {
      const id = String(entry['SBoEID']);
      const cand = String(entry['CandName']).trim();
      const group = entry['OrgGroupID'];
      expect(parseCommitteeLookup(html, id)).toEqual({
        candName: cand === '' ? null : cand,
        orgGroupId: typeof group === 'number' ? group : null,
      });
    }
    expect(parseCommitteeLookup(html, 'STA-ABSENT-C-001')).toBeNull();
    expect(parseCommitteeLookup('<html></html>', String(entries[0]?.['SBoEID']))).toBeNull();
    expect(parseCommitteeLookup('<script>{"data":{"Data":[{"SBoEID":</script>', 'X')).toBeNull();
  });

  it('amounts and dates are read in the forms the export uses', () => {
    expect(cleanAmount(' $1,200.00 ')).toBe('1200.00');
    expect(cleanAmount('$12,345,678.9')).toBe('12345678.9');
    expect(parseSourceDate('03/01/2025')).toBe('2025-03-01');
    expect(parseSourceDate('2/3/2025')).toBe('2025-02-03');
    expect(parseSourceDate('05/01/2025 12:00:00 AM')).toBe('2025-05-01');
    expect(parseSourceDate('2026-03-01T00:00:00')).toBe('2026-03-01');
    expect(parseSourceDate('13/45/2025')).toBeNull();
    expect(parseSourceDate('02/30/2025')).toBeNull();
    expect(parseSourceDate('March 1, 2025')).toBeNull();
    expect(ncReportId(9001, 'R')).toBe('9001|R');
    expect(ncReportId(null, 'R')).toBe('0|R');
  });

  it('a header without one of the columns read throws NcFieldsChanged naming it', () => {
    const text = fixtureText('zz-export-house.csv').replace('Transction Type', 'Kind');
    expect(() => parseNcExport(new TextEncoder().encode(text))).toThrow(NcFieldsChanged);
    // The other spelling of the type column is read as well.
    const respelled = fixtureText('zz-export-house.csv').replace(
      'Transction Type',
      'Transaction Type',
    );
    expect(parseNcExport(new TextEncoder().encode(respelled)).rows.length).toBe(
      parseNcExport(fixtureBytes('zz-export-house.csv')).rows.length,
    );
  });
});

describe('the nc-sbe-cf form steps and exports', () => {
  it("the form steps check all receipts, candidate committees, all parties and the chamber's office, and fill the window's dates as MM/DD/YYYY with the end no later than today", () => {
    const house = formStepsFor(WINDOW, 'house', TODAY);
    expect(house).toEqual([
      { kind: 'check', selector: '#chkReceiptAll' },
      { kind: 'check', selector: '#chkCommittee_CNC' },
      { kind: 'check', selector: '#chkPartyAll' },
      { kind: 'check', selector: NC_OFFICE_CHECKBOX.house },
      { kind: 'fill', selector: '#Filter_StartDate', value: '01/01/2025' },
      { kind: 'fill', selector: '#Filter_EndDate', value: '12/14/2026' },
      { kind: 'click', selector: '#btnSearch', waitForUrl: /\/CFTxnLkup\/Results/u },
    ]);
    const senate = formStepsFor({ from: '2023-01-01', to: '2024-12-31' }, 'senate', TODAY);
    expect(senate[3]).toEqual({ kind: 'check', selector: NC_OFFICE_CHECKBOX.senate });
    expect(senate[5]).toEqual({ kind: 'fill', selector: '#Filter_EndDate', value: '12/31/2024' });
    const click = senate[6];
    expect(
      click?.kind === 'click' && click.waitForUrl?.test('https://cf.ncsbe.gov/CFTxnLkup/Results/'),
    ).toBe(true);
  });

  it('one export is made per window and office, house, senate, then each Council of State office, and contributions for the same window make no new export', async () => {
    const h = harness();
    const filers = await collect(h.adapter.filers(h.ctx));
    // The filer list reads every two-year period since 2018, oldest first, in one session.
    const periods = CYCLES_SINCE_2018.map((cycle) => ({
      from: `${String(cycle - 1)}-01-01`,
      to: `${String(cycle)}-12-31`,
    }));
    expect(NC_EXPORT_OFFICES).toHaveLength(12);
    expect(h.calls.exports).toEqual(
      periods.flatMap((period) =>
        NC_EXPORT_OFFICES.map((office) => formStepsFor(period, office, TODAY)),
      ),
    );
    expect(h.calls.exports.at(-1)).toEqual(
      formStepsFor(WINDOW, NC_EXPORT_OFFICES.at(-1) ?? 'senate', TODAY),
    );
    expect(h.calls.closed).toBe(1);
    const exported = h.calls.exports.length;
    const rows = await collect(
      h.adapter.contributions(h.ctx, windowOf(filers.map((f) => f.filerId))),
    );
    expect(rows.length).toBeGreaterThan(0);
    // An older period the filer list exported makes no new export either.
    await collect(
      h.adapter.contributions(h.ctx, {
        ...windowOf(filers.map((f) => f.filerId)),
        cycle: 2024,
        from: '2023-01-01',
        to: '2024-12-31',
      }),
    );
    expect(h.calls.exports).toHaveLength(exported);
    expect(h.opened).toBe(1);
    // A window no filer list exported needs its own exports, one per office.
    await collect(
      h.adapter.contributions(h.ctx, {
        ...windowOf(filers.map((f) => f.filerId)),
        cycle: 2016,
        from: '2015-01-01',
        to: '2016-12-31',
      }),
    );
    expect(h.calls.exports).toHaveLength(exported + NC_EXPORT_OFFICES.length);
    expect(h.calls.exports[exported]).toEqual(
      formStepsFor({ from: '2015-01-01', to: '2016-12-31' }, 'house', TODAY),
    );
    const report = h.adapter.report();
    expect(report.datasets).toEqual({
      'nc-sbe-cf': { edition: TODAY, downloaded_on: TODAY, source_url: NC_EXPORT_URL },
    });
    expect(report.requests).toBeGreaterThan(0);
  });

  it('each committee is one filer of the office of its export, with no district or election year', async () => {
    const h = harness();
    const filers = await collect(h.adapter.filers(h.ctx));
    const officeOf = new Map<string, string>();
    for (const office of NC_EXPORT_OFFICES) {
      const name = exportFixture(office);
      for (const row of name === null ? [] : rawRows(name)) {
        officeOf.set(row[COMMITTEE] ?? '', ncOfficeText(office));
      }
    }
    expect(filers.map((f) => f.filerId)).toEqual([...officeOf.keys()].sort());
    for (const filer of filers) {
      expect(filer.officeText).toBe(officeOf.get(filer.filerId));
      expect(filer.district).toBeNull();
      expect(filer.electionYear).toBeNull();
    }
    const houseIds = new Set(rawRows('zz-export-house.csv').map((row) => row[COMMITTEE] ?? ''));
    for (const filer of filers.filter((f) => ncSbeCfProfile.chamberOf(f.officeText) !== null)) {
      expect(ncSbeCfProfile.chamberOf(filer.officeText)).toBe(
        houseIds.has(filer.filerId) ? 'house' : 'senate',
      );
      expect(filer.officeText).toBe(
        houseIds.has(filer.filerId) ? NC_OFFICE_TEXT.house : NC_OFFICE_TEXT.senate,
      );
    }
    expect(ncSbeCfProfile.chamberOf(' n.c. senate ')).toBe('senate');
    expect(ncSbeCfProfile.chamberOf('Council Member')).toBeNull();
  });
});

describe('the nc-sbe-cf committee lookup', () => {
  it("a committee's candidate name comes from the lookup page, and a committee missing from the page keeps its own name", async () => {
    const h = harness();
    const filers = await collect(h.adapter.filers(h.ctx));
    const lookups = lookupFixtures();
    const names = new Map(
      allRawRows().map((row) => [row[COMMITTEE] ?? '', row[COMMITTEE_NAME] ?? '']),
    );
    expect(h.calls.lookups.sort()).toEqual([...names.values()].sort());
    let missing = 0;
    for (const filer of filers) {
      const found = lookups.get(filer.filerId);
      if (found === undefined) {
        missing += 1;
        expect(filer.candidateName).toBe(names.get(filer.filerId));
      } else {
        expect(filer.candidateName).toBe(found.CandName);
      }
    }
    expect(missing).toBeGreaterThan(0);
    const dropped = Object.fromEntries(
      h.adapter.report().rowsDropped.map((r) => [r.reason, r.count]),
    );
    expect(dropped['lookup_miss']).toBe(missing);
    expect(dropped['candidate_name_from_committee']).toBe(missing);
  });

  it('the lookup cache is read first, written once, and a fresh entry is not looked up again; an entry checked 90 days before today is, and one checked 89 days before is not', async () => {
    const lookups = [...lookupFixtures().values()];
    const [stale, nearlyStale, fresh] = lookups;
    if (stale === undefined || nearlyStale === undefined || fresh === undefined) {
      throw new Error('three lookup fixtures are needed');
    }
    const events: string[] = [];
    const inner = createMemoryBucket();
    await inner.putJson(
      NC_COMMITTEE_CACHE_KEY,
      {
        [stale.SBoEID]: {
          cand_name: 'OLD NAME',
          org_group_id: 1,
          checked_on: daysBefore(TODAY, NC_COMMITTEE_REFRESH_DAYS),
        },
        [nearlyStale.SBoEID]: {
          cand_name: nearlyStale.CandName,
          org_group_id: nearlyStale.OrgGroupID,
          checked_on: daysBefore(TODAY, NC_COMMITTEE_REFRESH_DAYS - 1),
        },
        [fresh.SBoEID]: {
          cand_name: fresh.CandName,
          org_group_id: fresh.OrgGroupID,
          checked_on: TODAY,
        },
      },
      NcCommitteeCacheSchema,
    );
    const bucket: MemoryBucket = {
      ...inner,
      getJson(key, schema) {
        events.push(`get:${key}`);
        return inner.getJson(key, schema);
      },
      putJson(key, value, schema) {
        events.push(`put:${key}`);
        return inner.putJson(key, value, schema);
      },
    };
    const h = harness({ bucket, events });
    const filers = await collect(h.adapter.filers(h.ctx));
    const looked = new Set(h.calls.lookups);
    expect(looked.has(stale.OrgName)).toBe(true);
    expect(looked.has(nearlyStale.OrgName)).toBe(false);
    expect(looked.has(fresh.OrgName)).toBe(false);
    // Every committee not in the cache is looked up, the one with no lookup fixture among them.
    const cached = new Set([stale.SBoEID, nearlyStale.SBoEID, fresh.SBoEID]);
    const uncached = filers.filter((f) => !cached.has(f.filerId));
    expect(uncached.some((f) => !lookups.some((l) => l.SBoEID === f.filerId))).toBe(true);
    expect(h.calls.lookups).toHaveLength(1 + uncached.length);
    const firstLookup = events.indexOf('lookup');
    expect(events.indexOf(`get:${NC_COMMITTEE_CACHE_KEY}`)).toBeLessThan(firstLookup);
    expect(events.filter((e) => e === `put:${NC_COMMITTEE_CACHE_KEY}`)).toHaveLength(1);
    expect(events.lastIndexOf('lookup')).toBeLessThan(
      events.indexOf(`put:${NC_COMMITTEE_CACHE_KEY}`),
    );
    const cache = await inner.getJson(NC_COMMITTEE_CACHE_KEY, NcCommitteeCacheSchema);
    expect(Object.keys(cache ?? {})).toEqual(Object.keys(cache ?? {}).sort());
    expect(cache?.[stale.SBoEID]).toEqual({
      cand_name: stale.CandName,
      org_group_id: stale.OrgGroupID,
      checked_on: TODAY,
    });
    expect(cache?.[nearlyStale.SBoEID]?.checked_on).toBe(
      daysBefore(TODAY, NC_COMMITTEE_REFRESH_DAYS - 1),
    );
    expect(filers.find((f) => f.filerId === stale.SBoEID)?.candidateName).toBe(stale.CandName);

    // A second run on the written cache looks nothing up and writes nothing.
    const again = harness({ bucket: inner });
    await collect(again.adapter.filers(again.ctx));
    expect(again.calls.lookups).toEqual([]);
  });
});

describe('the nc-sbe-cf contributions', () => {
  it("an individual's rows leave the adapter only as one total per filer and class, with no name; General rows are counted with individuals", async () => {
    const h = harness();
    const filers = await collect(h.adapter.filers(h.ctx));
    const rows = await collect(
      h.adapter.contributions(h.ctx, windowOf(filers.map((f) => f.filerId))),
    );
    const individualTypes = Object.entries(ncSbeCfProfile.classes)
      .filter(([, category]) => category === 'individual')
      .map(([type]) => type);
    expect(individualTypes).toContain('General');
    expect(individualTypes).toContain('Contrib to Reimburse');
    const totals = rows.filter((row) => individualTypes.includes(row.contributorClass));
    expect(totals.length).toBeGreaterThan(0);
    const keys = totals.map((row) => `${row.filerId}|${row.contributorClass}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(totals.every((row) => row.organisationName === null)).toBe(true);
    expect(totals.some((row) => row.contributorClass === 'General')).toBe(true);
    // Each total is the window's sum of that filer's kept rows of the class.
    const kept = keptRows().filter((row) => row.date >= WINDOW.from && row.date <= WINDOW.to);
    for (const total of totals) {
      const own = kept.filter(
        (r) => r.filerId === total.filerId && r.contributorClass === total.contributorClass,
      );
      expect(total.amountCents).toBe(own.reduce((sum, r) => sum + r.amountCents, 0));
      expect(total.date).toBe(
        own
          .map((r) => r.date)
          .sort()
          .at(-1),
      );
    }
    // A row dated before the window is left out.
    const outside = keptRows().filter((row) => row.date < WINDOW.from);
    expect(outside.length).toBeGreaterThan(0);
    for (const row of outside) {
      const total = totals.find(
        (t) => t.filerId === row.filerId && t.contributorClass === row.contributorClass,
      );
      expect(total?.date ?? '9999').not.toBe(row.date);
    }
    // Organisation rows are yielded one by one, with their names as filed.
    const raw = allRawRows();
    const named = rows.filter((row) => row.organisationName !== null);
    expect(named.length).toBeGreaterThan(0);
    for (const row of named) {
      expect(ORG_TYPES.has(row.contributorClass)).toBe(true);
      expect(
        raw.some((r) => r[NAME] === row.organisationName && r[COMMITTEE] === row.filerId),
      ).toBe(true);
    }
  });

  it('a window of another rule is refused', async () => {
    const h = harness();
    await expect(
      collect(
        h.adapter.contributions(h.ctx, {
          ...windowOf(['STA-FIXH01-C-001']),
          rule: 'latest_campaign',
        }),
      ),
    ).rejects.toThrow(/window_rule_unsupported/u);
  });
});

describe('the nc-sbe-cf join and receipts', () => {
  async function filersAndRows(): Promise<{ filers: StateFiler[]; rows: StateContributionRow[] }> {
    const h = harness();
    const filers = await collect(h.adapter.filers(h.ctx));
    const rows = await collect(
      h.adapter.contributions(h.ctx, windowOf(filers.map((f) => f.filerId))),
    );
    return { filers, rows };
  }

  it("the report link is the filer's document page with its group id, and without a group id the row links to the state_site_url", async () => {
    const { filers, rows } = await filersAndRows();
    const classified = classify(rows, ncSbeCfProfile);
    expect(classified.unknownClasses).toEqual([]);
    const spellings = [
      ...new Set(
        rows.flatMap((r) => (r.organisationName === null ? [] : [spellingKey(r.organisationName)])),
      ),
    ];
    const donors = donorIndex({
      state: 'NC',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: spellings.map((spelling, i) => ({
        key: `state:NC:fixture-donor-${String(i + 1)}`,
        name: `Fixture Donor ${String(i + 1)}`,
        spellings: [spelling],
        decidedOn: '2026-12-01',
      })),
    });
    const links: UsedLink[] = filers.map((filer, i) => ({
      personKey: `openstates:fixture-${String(i + 1)}`,
      filerId: filer.filerId,
      cycle: CYCLE,
      method: 'state_rule',
      reviewedOn: '2026-12-01',
      committeeName: 'Fixture Campaign',
    }));
    const built = buildStateReceipts({
      state: 'NC',
      scopeEntry: testScope,
      profile: ncSbeCfProfile,
      links,
      windows: [windowOf(filers.map((f) => f.filerId))],
      rows: classified.rows,
      spending: [],
      donors,
      today: TODAY,
      now: NOW.toISOString(),
    });
    const direct = built.receipts.filter((r) => r.channel === 'state_direct');
    expect(direct.length).toBeGreaterThan(0);
    const lookups = lookupFixtures();
    let withGroup = 0;
    let withoutGroup = 0;
    for (const receipt of direct) {
      const filerId = receipt.state_filer_id ?? '';
      const found = lookups.get(filerId);
      if (found === undefined) {
        withoutGroup += 1;
        expect(receipt.source_url).toBe(testScope.state_site_url);
      } else {
        withGroup += 1;
        expect(receipt.source_url).toBe(ncFilerPageUrl(filerId, found.OrgGroupID));
      }
    }
    expect(withGroup).toBeGreaterThan(0);
    expect(withoutGroup).toBeGreaterThan(0);
    // The receipt's total is the filed sum of the spelling's rows for that filer.
    const raw = allRawRows();
    for (const receipt of direct) {
      const spelling = [...donors.entries()].find(([, key]) => key === receipt.entity_key)?.[0];
      const own = rows.filter(
        (r) =>
          r.filerId === receipt.state_filer_id &&
          r.organisationName !== null &&
          spellingKey(r.organisationName) === spelling,
      );
      expect(receipt.gross_cents).toBe(own.reduce((sum, r) => sum + r.amountCents, 0));
      expect(
        raw.some(
          (r) => r[COMMITTEE] === receipt.state_filer_id && spellingKey(r[NAME] ?? '') === spelling,
        ),
      ).toBe(true);
      expect(receipt.matched_by_name).toBe(false);
    }
    expect(ncSbeCfProfile.reportUrl('0|R', 'STA-FIXH03-C-001')).toBeNull();
    expect(ncSbeCfProfile.reportUrl('9001|R', 'STA-FIXH01-C-001')).toBe(
      ncFilerPageUrl('STA-FIXH01-C-001', 9001),
    );
    expect(ncFilerPageUrl('STA-FIXH01-C-001', 9001)).toBe(
      'https://cf.ncsbe.gov/CFOrgLkup/DocumentGeneralResult/?SID=STA-FIXH01-C-001&OGID=9001',
    );
  });

  it('a filer whose family name matches and whose given name does not is queued, not linked', async () => {
    const { filers } = await filersAndRows();
    const lookups = [...lookupFixtures().values()];
    // A candidate whose lookup name has a middle name: a person named by that middle name.
    const withMiddle = lookups.find((l) => l.CandName.split(' ').length === 3);
    if (withMiddle === undefined) throw new Error('no lookup fixture has three name parts');
    const [, middle, family] = withMiddle.CandName.split(' ');
    const filer = filers.find((f) => f.filerId === withMiddle.SBoEID);
    if (filer === undefined || middle === undefined || family === undefined)
      throw new Error('fixture');
    const chamber = ncSbeCfProfile.chamberOf(filer.officeText) ?? 'house';
    const someone = person(1, `${middle} ${family}`, chamber);
    const { proposals, noFiler } = proposeLinks({
      persons: [someone],
      filers,
      profile: ncSbeCfProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(noFiler).toEqual([]);
    expect(proposals).toEqual(
      CYCLES_SINCE_2018.map((cycle) =>
        expect.objectContaining({
          personKey: someone.personKey,
          filerId: filer.filerId,
          cycle,
          tier: 'chamber_full_name',
          outcome: 'given_name_disagrees',
        }),
      ),
    );
    const used = usedLinks({
      state: 'NC',
      rule: 'two_year_dated',
      proposals,
      noFiler,
      entries: [],
      filers: new Map(filers.map((f) => [f.filerId, f])),
    });
    expect(used.links).toEqual([]);
    expect(used.queue).toEqual(
      CYCLES_SINCE_2018.map((cycle) =>
        expect.objectContaining({
          kind: 'state_given_name_disagrees',
          personKey: someone.personKey,
          cycle,
        }),
      ),
    );
  });

  it("a member is matched by chamber and the candidate name from the lookup, though the committee's name lacks the family name", async () => {
    const { filers } = await filersAndRows();
    const names = new Map(
      rawRows('zz-export-house.csv').map((row) => [
        row[COMMITTEE] ?? '',
        row[COMMITTEE_NAME] ?? '',
      ]),
    );
    const lookup = [...lookupFixtures().values()].find((l) => {
      const family = l.CandName.split(' ').at(-1) ?? '';
      return names.has(l.SBoEID) && !(names.get(l.SBoEID) ?? '').includes(family);
    });
    if (lookup === undefined)
      throw new Error("no committee name lacks its candidate's family name");
    const parts = lookup.CandName.split(' ');
    const member = person(2, `${parts[0] ?? ''} ${parts.at(-1) ?? ''}`, 'house');
    const { proposals } = proposeLinks({
      persons: [member],
      filers,
      profile: ncSbeCfProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(proposals).toEqual(
      CYCLES_SINCE_2018.map((cycle) =>
        expect.objectContaining({
          filerId: lookup.SBoEID,
          tier: 'chamber_full_name',
          outcome: 'proposed',
          cycle,
        }),
      ),
    );
    // With the committee's own name, the same member has no filer.
    const byCommittee = filers.map((f) =>
      f.filerId === lookup.SBoEID ? { ...f, candidateName: names.get(f.filerId) ?? '' } : f,
    );
    const without = proposeLinks({
      persons: [member],
      filers: byCommittee,
      profile: ncSbeCfProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(without.proposals).toEqual([]);
    expect(without.noFiler).toEqual([member.personKey]);
    // The other chamber is never matched.
    const senator = { ...member, chamber: 'senate' as const };
    expect(
      proposeLinks({
        persons: [senator],
        filers,
        profile: ncSbeCfProfile,
        rule: 'two_year_dated',
        pairs: NO_PAIRS,
        today: TODAY,
      }).proposals,
    ).toEqual([]);
  });

  it('an unreviewed spelling produces no named row', async () => {
    const { filers, rows } = await filersAndRows();
    const classified = classify(rows, ncSbeCfProfile);
    const centsBySpelling = new Map<string, number>();
    for (const row of rows) {
      if (row.organisationName !== null) {
        const spelling = spellingKey(row.organisationName);
        centsBySpelling.set(spelling, (centsBySpelling.get(spelling) ?? 0) + row.amountCents);
      }
    }
    const [omitted, omittedCents] = [...centsBySpelling.entries()].sort(
      (a, b) => b[1] - a[1],
    )[0] ?? ['', 0];
    const listed = [...centsBySpelling.keys()].filter((spelling) => spelling !== omitted);
    const donors = donorIndex({
      state: 'NC',
      reviewedOn: '2026-12-01',
      sha256: 'b'.repeat(64),
      donors: listed.map((spelling, i) => ({
        key: `state:NC:fixture-donor-${String(i + 1)}`,
        name: `Fixture Donor ${String(i + 1)}`,
        spellings: [spelling],
        decidedOn: '2026-12-01',
      })),
    });
    const links: UsedLink[] = filers.map((filer, i) => ({
      personKey: `openstates:fixture-${String(i + 1)}`,
      filerId: filer.filerId,
      cycle: CYCLE,
      method: 'state_rule',
      reviewedOn: '2026-12-01',
      committeeName: 'Fixture Campaign',
    }));
    const built = buildStateReceipts({
      state: 'NC',
      scopeEntry: testScope,
      profile: ncSbeCfProfile,
      links,
      windows: [windowOf(filers.map((f) => f.filerId))],
      rows: classified.rows,
      spending: [],
      donors,
      today: TODAY,
      now: NOW.toISOString(),
    });
    expect(omittedCents).toBeGreaterThan(0);
    expect(built.unnamedOrgCents).toBe(omittedCents);
    expect(built.receipts.length).toBeGreaterThan(0);
    const entities = new Set(donors.values());
    expect(built.receipts.every((receipt) => entities.has(receipt.entity_key))).toBe(true);
    expect(JSON.stringify(built.receipts).toUpperCase()).not.toContain(omitted);
  });
});

describe('the nc-sbe-cf clearance and refusals', () => {
  it('a source entry without terms_read_on, with forbidden true or with a terms conflict is refused before the session opens', async () => {
    const cases: [SourceEntry, string][] = [
      [sourceEntry({ terms_read_on: null }), 'terms_not_recorded'],
      [sourceEntry({ robots_checked_on: null }), 'terms_not_recorded'],
      [sourceEntry({ forbidden: true }), 'forbidden'],
      [sourceEntry({ link_only: true }), 'forbidden'],
      [
        sourceEntry({ notes: 'terms conflict: fixture clause; not used until a decision.' }),
        'terms_conflict',
      ],
      [
        sourceEntry({ notes: 'Fixture note: robots disallows the export path.' }),
        'robots_disallowed',
      ],
    ];
    for (const [entry, reason] of cases) {
      const h = harness({ entry });
      await expect(collect(h.adapter.filers(h.ctx))).rejects.toThrow(NcSourceNotCleared);
      await expect(collect(h.adapter.filers(h.ctx))).rejects.toMatchObject({ reason });
      await expect(
        collect(h.adapter.contributions(h.ctx, windowOf(['STA-FIXH01-C-001']))),
      ).rejects.toMatchObject({ reason });
      expect(h.opened).toBe(0);
      expect(h.calls.exports).toEqual([]);
      expect(h.fetcher.robotsUrls).toEqual([]);
    }
    // With no register entry for the source, nothing is cleared.
    const missing = harness({ entry: sourceEntry({ id: 'nc-sbe-cf-other' }) });
    await expect(collect(missing.adapter.filers(missing.ctx))).rejects.toMatchObject({
      reason: 'terms_not_recorded',
    });
    expect(missing.opened).toBe(0);
  });

  it('a robots challenge is refused before the form opens and a robots disallow of the export path is recorded, not refused (D-982); a challenge during an export throws NcSourceRefused and writes no cache', async () => {
    const challenged = harness({
      robots: () => ({
        verdict: { status: 403, kind: 'challenge', rules: null },
        decision: 'disallowed',
      }),
    });
    await expect(collect(challenged.adapter.filers(challenged.ctx))).rejects.toThrow(
      NcSourceRefused,
    );
    expect(challenged.opened).toBe(0);

    const disallowed = harness({
      robots: (url) =>
        url.endsWith('/CFTxnLkup/Export')
          ? {
              verdict: { status: 200, kind: 'rules', rules: { groups: [] } },
              decision: 'disallowed',
            }
          : ABSENT,
    });
    await collect(disallowed.adapter.filers(disallowed.ctx));
    expect(disallowed.opened).toBe(1);
    const policy = disallowed.lines.find((line) => line.includes('"nc_sbe_cf.policy"')) ?? '';
    expect(JSON.parse(policy)).toMatchObject({
      robots: {
        '/CFTxnLkup/AdvancedSearch': 'absent',
        '/CFTxnLkup/Results': 'absent',
        '/CFTxnLkup/Export': 'disallowed',
        '/CFOrgLkup/CommitteeGeneralResult': 'absent',
      },
    });

    for (const reason of ['challenge', 'disallowed'] as const) {
      const h = harness({ exportError: new FormExportError(reason, 403) });
      await expect(collect(h.adapter.filers(h.ctx))).rejects.toMatchObject({
        name: 'NcSourceRefused',
        reason,
        datasetId: 'nc-sbe-cf',
      });
      expect(h.bucket.keys()).toEqual([]);
      expect(h.calls.closed).toBe(1);
    }
    const lookupRefused = harness({ lookupError: new FormExportError('challenge', 403) });
    await expect(collect(lookupRefused.adapter.filers(lookupRefused.ctx))).rejects.toThrow(
      NcSourceRefused,
    );
    expect(lookupRefused.calls.lookups).toHaveLength(1);
    expect(lookupRefused.bucket.keys()).toEqual([]);

    const missingControl = harness({
      exportError: new FormExportError('control_missing', null, '#chkPartyAll'),
    });
    await expect(collect(missingControl.adapter.filers(missingControl.ctx))).rejects.toMatchObject({
      name: 'NcFieldsChanged',
      column: '#chkPartyAll',
    });
    const slow = harness({ exportError: new FormExportError('timeout', null) });
    await expect(collect(slow.adapter.filers(slow.ctx))).rejects.toMatchObject({
      name: 'NcExportFailed',
      reason: 'timeout',
    });
  });

  it('a recorded header must hold every column read, and without one the header is logged by name', async () => {
    const header = parseNcExport(fixtureBytes('zz-export-house.csv')).header;
    const recorded = harness({ entry: sourceEntry({ fields: header }) });
    await collect(recorded.adapter.filers(recorded.ctx));
    expect(recorded.lines.some((line) => line.includes('nc_sbe_cf.fields_unrecorded'))).toBe(false);

    const short = harness({
      entry: sourceEntry({ fields: header.filter((name) => name !== NC_COLUMNS.amount[0]) }),
    });
    await expect(collect(short.adapter.filers(short.ctx))).rejects.toMatchObject({
      name: 'NcFieldsChanged',
      column: 'Amount',
    });

    const none = harness();
    await collect(none.adapter.filers(none.ctx));
    expect(
      none.lines.filter((line) => line.includes('"nc_sbe_cf.fields_unrecorded"')),
    ).toHaveLength(1);
    const logged = none.lines.find((line) => line.includes('"nc_sbe_cf.header"')) ?? '{}';
    expect((JSON.parse(logged) as { columns?: unknown }).columns).toEqual(header);
  });

  it('the pacing and policy log lines carry hosts, paths, decisions and counts only', async () => {
    const h = harness();
    const filers = await collect(h.adapter.filers(h.ctx));
    await collect(h.adapter.contributions(h.ctx, windowOf(filers.map((f) => f.filerId))));
    const pacingLine = h.lines.find((line) => line.includes('"nc_sbe_cf.pacing"'));
    const policyLine = h.lines.find((line) => line.includes('"nc_sbe_cf.policy"'));
    expect(pacingLine).toBeDefined();
    expect(policyLine).toBeDefined();
    expect(JSON.parse(pacingLine ?? '{}')).toMatchObject({
      hosts: { 'cf.ncsbe.gov': { requests: expect.any(Number) as number, minGapMs: 2_000 } },
    });
    expect(JSON.parse(policyLine ?? '{}')).toMatchObject({
      terms_url: 'https://fixture.example/terms',
      terms_read_on: '2026-12-01',
      robots_checked_on: '2026-12-01',
    });
    const spellings = allRawRows()
      .filter((row) => ORG_TYPES.has(row[TYPE] ?? ''))
      .map((row) => row[NAME] ?? '');
    expect(spellings.length).toBeGreaterThan(0);
    for (const line of h.lines) {
      expect(line).not.toContain('?');
      for (const value of [...CONTACT_VALUES, 'Fixture Person', ...spellings]) {
        expect(line).not.toContain(value);
      }
    }
  });

  it('the only bucket key written is the committee cache, and fetch() and download() are never called', async () => {
    const h = harness();
    const filers = await collect(h.adapter.filers(h.ctx));
    await collect(h.adapter.contributions(h.ctx, windowOf(filers.map((f) => f.filerId))));
    expect(h.bucket.keys()).toEqual([NC_COMMITTEE_CACHE_KEY]);
    expect(h.fetcher.fetchCalls).toBe(0);
    expect(h.fetcher.downloadCalls).toBe(0);
    expect(h.fetcher.streamCalls).toBe(0);
    const cache = await h.bucket.getJson(NC_COMMITTEE_CACHE_KEY, NcCommitteeCacheSchema);
    expect(
      Object.values(cache ?? {}).every(
        (entry) => Object.keys(entry).sort().join() === 'cand_name,checked_on,org_group_id',
      ),
    ).toBe(true);
  });
});

describe('the nc-sbe-cf entry and fixtures', () => {
  it('the entry names the adapter, its state and profile, and creates a fresh adapter each time', () => {
    expect(ncSbeCfEntry.id).toBe('nc-sbe-cf');
    expect(ncSbeCfEntry.state).toBe(testScope.scope);
    expect(ncSbeCfEntry.profile).toBe(ncSbeCfProfile);
    expect(ncSbeCfProfile.datasets).toEqual(['nc-sbe-cf']);
    expect(ncSbeCfProfile.tiers).toEqual(['chamber_full_name', 'office_full_name']);
    expect(ncSbeCfProfile.duplicateRule).toBe('superseded_original');
    expect(ncSbeCfEntry.create(unclassifiedStateClassifier())).not.toBe(
      ncSbeCfEntry.create(unclassifiedStateClassifier()),
    );
    expect(ncLookupUrl('KIM FOR HOUSE')).toBe(
      'https://cf.ncsbe.gov/CFOrgLkup/CommitteeGeneralResult?name=KIM%20FOR%20HOUSE&useOrgName=True&useCandName=False&useInHouseName=False&useAcronym=False',
    );
    expect(NC_SEARCH_PAGE).toBe('https://cf.ncsbe.gov/CFTxnLkup/AdvancedSearch');
  });

  it("every committed fixture under __fixtures__/nc is either named zz- with no sidecar, or has a sidecar holding only url, fetchedAt, sha256, contentType and, together or not at all, originalSha256 and transformations; each export's sidecar holds an originalSha256 of 64 lower-case hex characters different from its sha256 and transformations entries beginning `cut to ` and `redacted: `; zz-lookup-page.html has no sidecar", async () => {
    const names = readdirSync(FIXTURE_DIR).sort();
    expect(names).toContain('zz-lookup-page.html');
    expect(names).not.toContain('zz-lookup-page.html.meta.json');
    const allowed = new Set([
      'url',
      'fetchedAt',
      'sha256',
      'contentType',
      'originalSha256',
      'transformations',
    ]);
    const files = names.filter((name) => !name.endsWith('.meta.json'));
    for (const name of names.filter((n) => n.endsWith('.meta.json'))) {
      expect(files).toContain(name.slice(0, -'.meta.json'.length));
    }
    for (const name of files) {
      const sidecar = `${name}.meta.json`;
      if (name.startsWith('zz-')) {
        expect(names).not.toContain(sidecar);
        continue;
      }
      expect(names).toContain(sidecar);
      const raw = JSON.parse(fixtureText(sidecar)) as Record<string, unknown>;
      expect(Object.keys(raw).filter((key) => !allowed.has(key))).toEqual([]);
      expect(SidecarSchema.safeParse(raw).success).toBe(true);
      const { meta } = await readSavedSample(fixtureFile(FIXTURE_DIR, name));
      expect(meta.originalSha256 === undefined).toBe(meta.transformations === undefined);
      const transformations = meta.transformations ?? [];
      const redacted = transformations.filter((entry) => entry.startsWith('redacted: '));
      if (/^export-[a-z0-9-]+\.csv$/u.test(name)) {
        expect(meta.originalSha256).toMatch(/^[0-9a-f]{64}$/u);
        expect(meta.originalSha256).not.toBe(meta.sha256);
        expect(transformations.some((entry) => entry.startsWith('cut to '))).toBe(true);
        expect(redacted).toHaveLength(1);
      } else {
        expect(redacted).toEqual([]);
      }
    }
  });
});

describe('the nc-sbe-cf Council of State', () => {
  function statewidePerson(n: number, fullName: string, officeTypeId: string): StatePerson {
    const tokens = fullName.split(/\s+/u);
    return {
      personKey: `wikidata:Q${String(900_000 + n)}`,
      role: 'officeholder',
      name: fullName,
      firstName: tokens[0] ?? null,
      lastName: tokens.at(-1) ?? null,
      officeKey: `nc-${officeTypeId}-fixture`,
      chamber: null,
      officeTypeId,
      district: null,
      raceKey: null,
      electionKey: null,
      electionYear: null,
    };
  }

  const statewideOfficeOf = (text: string | null): string | null =>
    ncSbeCfProfile.statewideOfficeOf?.(text) ?? null;

  /** The filer list, and the filer of the one Council of State office given, with its name. */
  async function statewideFiler(officeTypeId: string): Promise<{
    filers: StateFiler[];
    filer: StateFiler;
    first: string;
    last: string;
  }> {
    const h = harness();
    const filers = await collect(h.adapter.filers(h.ctx));
    const filer = filers.find((f) => statewideOfficeOf(f.officeText) === officeTypeId);
    const parts = filer?.candidateName.split(/\s+/u) ?? [];
    const first = parts[0];
    const last = parts.at(-1);
    if (filer === undefined || first === undefined || last === undefined || parts.length < 2) {
      throw new Error(`no fixture filer of ${officeTypeId} with a given and a family name`);
    }
    return { filers, filer, first, last };
  }

  it("a Council of State office's form steps check its own box, by its id as the page writes it, and are otherwise the chamber's", () => {
    expect(NC_STATEWIDE_OFFICES.map((office) => office.text)).toEqual([
      'Governor',
      'Lieutenant Governor',
      'Secretary of State',
      'State Auditor',
      'State Treasurer',
      'Superintendent of Public Instruction',
      'Attorney General',
      'Commissioner of Agriculture',
      'Commissioner of Labor',
      'Commissioner of Insurance',
    ]);
    const house = formStepsFor(WINDOW, 'house', TODAY);
    for (const office of NC_STATEWIDE_OFFICES) {
      const steps = formStepsFor(WINDOW, office, TODAY);
      expect(steps[3]).toEqual({ kind: 'check', selector: `[id="chkOffice_${office.code}"]` });
      expect(steps.filter((_, i) => i !== 3)).toEqual(house.filter((_, i) => i !== 3));
    }
    const governor = NC_STATEWIDE_OFFICES.find((office) => office.officeTypeId === 'governor');
    expect(governor === undefined ? null : ncStatewideCheckbox(governor)).toBe(
      '[id="chkOffice_GOV "]',
    );
  });

  it('a statewide filer is resolved to its office type and a legislative one is not', async () => {
    expect(STATEWIDE_WITH_FIXTURE.length).toBeGreaterThan(0);
    const h = harness();
    const filers = await collect(h.adapter.filers(h.ctx));
    const statewideIds = new Set(
      STATEWIDE_WITH_FIXTURE.flatMap((office) =>
        rawRows(statewideFixture(office) ?? '').map((row) => row[COMMITTEE] ?? ''),
      ),
    );
    expect(statewideIds.size).toBeGreaterThan(0);
    for (const filer of filers) {
      const office = NC_STATEWIDE_OFFICES.find((found) => found.text === filer.officeText);
      expect(office !== undefined).toBe(statewideIds.has(filer.filerId));
      expect(statewideOfficeOf(filer.officeText)).toBe(office?.officeTypeId ?? null);
      expect(ncSbeCfProfile.chamberOf(filer.officeText) === null).toBe(office !== undefined);
    }
    for (const office of NC_STATEWIDE_OFFICES) {
      expect(STATE_SCOPE_STATEWIDE_TYPES).toContain(office.officeTypeId);
      expect(statewideOfficeOf(` ${office.text.toLowerCase()} `)).toBe(office.officeTypeId);
      expect(ncSbeCfProfile.chamberOf(office.text)).toBeNull();
    }
    for (const text of [
      NC_OFFICE_TEXT.house,
      NC_OFFICE_TEXT.senate,
      'Supreme Court Associate Justice',
      'Council Member',
      null,
    ]) {
      expect(statewideOfficeOf(text)).toBeNull();
    }
  });

  it("a statewide person is linked only through office_full_name, to its own office's filer and not another office's of the same name", async () => {
    const { filers, filer, first, last } = await statewideFiler('governor');
    const sameName = filers.filter(
      (f) => f.filerId !== filer.filerId && f.candidateName === filer.candidateName,
    );
    expect(sameName.map((f) => statewideOfficeOf(f.officeText))).toEqual(['attorney-general']);
    const governor = statewidePerson(1, `${first} ${last}`, 'governor');
    const { proposals, noFiler } = proposeLinks({
      persons: [governor],
      filers,
      profile: ncSbeCfProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(noFiler).toEqual([]);
    expect(proposals).toEqual(
      CYCLES_SINCE_2018.map((cycle) =>
        expect.objectContaining({
          personKey: governor.personKey,
          filerId: filer.filerId,
          cycle,
          tier: 'office_full_name',
          outcome: 'proposed',
        }),
      ),
    );
    // A legislator of the same name is matched to neither office's filer.
    const legislator = person(3, `${first} ${last}`, 'house');
    const asLegislator = proposeLinks({
      persons: [legislator],
      filers,
      profile: ncSbeCfProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(asLegislator.proposals).toEqual([]);
    expect(asLegislator.noFiler).toEqual([legislator.personKey]);
    // A statewide person named as a House member's candidate is never matched through a chamber tier.
    const houseLookup = [...lookupFixtures().values()].find((l) =>
      rawRows('zz-export-house.csv').some((row) => row[COMMITTEE] === l.SBoEID),
    );
    const houseParts = houseLookup?.CandName.split(' ') ?? [];
    const named = statewidePerson(
      2,
      `${houseParts[0] ?? ''} ${houseParts.at(-1) ?? ''}`,
      'governor',
    );
    const asStatewide = proposeLinks({
      persons: [named],
      filers,
      profile: ncSbeCfProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(asStatewide.proposals).toEqual([]);
    expect(asStatewide.noFiler).toEqual([named.personKey]);
  });

  it("a statewide filer's contributions are read from its office's export", async () => {
    const h = harness();
    const filers = await collect(h.adapter.filers(h.ctx));
    const governor = filers.find((f) => statewideOfficeOf(f.officeText) === 'governor');
    if (governor === undefined) throw new Error('no governor filer');
    const rows = await collect(h.adapter.contributions(h.ctx, windowOf([governor.filerId])));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.filerId === governor.filerId)).toBe(true);
    const own = keptRows().filter(
      (row) => row.filerId === governor.filerId && row.date >= WINDOW.from && row.date <= WINDOW.to,
    );
    expect(rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(
      own.reduce((sum, row) => sum + row.amountCents, 0),
    );
  });

  it("a committee in a chamber's and a Council of State office's exports is one filer of the office with more rows, counted committee_two_offices", async () => {
    const { filer } = await statewideFiler('governor');
    const governorFixture = statewideFixture(
      NC_STATEWIDE_OFFICES.find((office) => office.officeTypeId === 'governor') ??
        NC_STATEWIDE_OFFICES[0] ?? { code: '', text: '', officeTypeId: '' },
    );
    if (governorFixture === null) throw new Error('no governor fixture');
    const [, firstRow] = fixtureText(governorFixture)
      .replace(/^\uFEFF/u, '')
      .split(/\r?\n/u);
    const house = `${fixtureText('zz-export-house.csv').replace(/\r?\n?$/u, '')}\n${firstRow ?? ''}\n`;
    const h = harness({
      exportBytes: (office) =>
        office === NC_OFFICE_TEXT.house ? new TextEncoder().encode(house) : undefined,
    });
    const filers = await collect(h.adapter.filers(h.ctx));
    expect(filers.find((f) => f.filerId === filer.filerId)?.officeText).toBe('Governor');
    const dropped = Object.fromEntries(
      h.adapter.report().rowsDropped.map((r) => [r.reason, r.count]),
    );
    expect(dropped['committee_two_offices']).toBe(1);
    expect(dropped['committee_two_chambers']).toBeUndefined();
    // Contributions keep only the chosen office's rows and do not double-count the duplicate row.
    const rows = await collect(h.adapter.contributions(h.ctx, windowOf([filer.filerId])));
    const own = keptRows().filter(
      (row) => row.filerId === filer.filerId && row.date >= WINDOW.from && row.date <= WINDOW.to,
    );
    expect(rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(
      own.reduce((sum, row) => sum + row.amountCents, 0),
    );
    const after = Object.fromEntries(
      h.adapter.report().rowsDropped.map((r) => [r.reason, r.count]),
    );
    expect(after['duplicate_office_export']).toBe(1);
  });
});

describe('the nc-sbe-cf contributor classifier', () => {
  const EMPLOYER = "Employer's Name/Specific Field";
  const PROFESSION = 'Profession/Job Title';

  /** The house export's header with seven made-up individuals of its first committee. */
  function madeUpExport(): { bytes: Uint8Array; header: string[]; committee: string } {
    const rows = rawRows('zz-export-house.csv');
    const template = rows.find((row) => row[TYPE] === 'Individual');
    if (template === undefined) throw new Error('export-house.csv holds no Individual row');
    const header = Object.keys(template);
    const made = [1, 2, 3, 4, 5, 6, 7].map((n): Record<string, string> => ({
      ...template,
      [NAME]: `Fixture Person ${String(n)}`,
      'Zip Code': '00000',
      [EMPLOYER]: n <= 6 ? 'FIXTURE EMPLOYER MARKER 1' : 'FIXTURE EMPLOYER 2',
      [PROFESSION]: 'FIXTURE OCCUPATION MARKER 1',
      Amount: '$100.00',
    }));
    const quote = (value: string): string =>
      /[",\n]/u.test(value) ? `"${value.replace(/"/gu, '""')}"` : value;
    const lines = [header, ...made.map((row) => header.map((column) => row[column] ?? ''))].map(
      (cells) => cells.map(quote).join(','),
    );
    return {
      bytes: Buffer.from(`${lines.join('\n')}\n`, 'utf8'),
      header,
      committee: template[COMMITTEE] ?? '',
    };
  }

  it('employer and occupation reach the classifier and not the row', () => {
    const { bytes, header } = madeUpExport();
    const classifier = recordingClassifier({ 'FIXTURE EMPLOYER MARKER 1': 'naics-54' });
    const parsed = parseNcExport(bytes, { classifier, recorded: header });
    expect(classifier.texts).toContainEqual({
      kind: 'individual',
      employer: 'FIXTURE EMPLOYER MARKER 1',
      occupation: 'FIXTURE OCCUPATION MARKER 1',
    });
    expect(parsed.rows).toHaveLength(7);
    const text = JSON.stringify(parsed.rows);
    for (const marker of ['MARKER', 'FIXTURE EMPLOYER', 'Fixture Person']) {
      expect(text).not.toContain(marker);
    }
    expect(parsed.rows.every((row) => row.organisationName === null)).toBe(true);
    expect(parsed.rows.filter((row) => row.category.code === 'naics-54')).toHaveLength(6);
  });

  it('contributorsCapped counts distinct contributors up to five', () => {
    const { bytes, header } = madeUpExport();
    const parsed = parseNcExport(bytes, {
      classifier: recordingClassifier({ 'FIXTURE EMPLOYER MARKER 1': 'naics-54' }),
      recorded: header,
    });
    const sums = new IndividualSums(new CategoryCentsTally());
    for (const row of parsed.rows) {
      sums.add({
        filerId: row.filerId,
        contributorClass: row.contributorClass,
        reportId: row.reportName,
        date: row.date,
        amountCents: row.amountCents,
        category: row.category,
        classified: true,
        contributor: row.contributor,
        counted: row.counted,
      });
    }
    expect(sums.rows().map((row) => [row.industryKey, row.contributorsCapped])).toEqual([
      [null, 1],
      ['naics-54', 5],
    ]);
  });

  it('with no recorded header the profession and employer are not read', () => {
    const { bytes } = madeUpExport();
    const classifier = recordingClassifier({ 'FIXTURE EMPLOYER MARKER 1': 'naics-54' });
    const parsed = parseNcExport(bytes, { classifier, recorded: null });
    expect(
      classifier.texts.every(
        (text) => text.kind === 'individual' && text.employer === null && text.occupation === null,
      ),
    ).toBe(true);
    // The name and ZIP code still count contributors.
    expect(new Set(parsed.rows.map((row) => row.contributor)).size).toBe(7);
  });
});

// ---------------------------------------------------------------------------------------------
// The expenditure side (PIPE-money-state step 4b)

const SPEND_FILERS = ['STA-FIXH01-C-001', 'STA-FIXH02-C-001', 'STA-FIXS01-C-001'];

function readExpenditures(h: Harness, window: StateWindow): AsyncIterable<StateExpenditureRow> {
  if (h.adapter.expenditures === undefined) throw new Error('nc-sbe-cf has no expenditures');
  return h.adapter.expenditures(h.ctx, window);
}

/** The fixture expenditures of the 2025-2026 window's three filers, through one adapter. */
async function expenditureRows(): Promise<{ h: Harness; rows: StateExpenditureRow[] }> {
  const h = harness();
  return { h, rows: await collect(readExpenditures(h, windowOf(SPEND_FILERS))) };
}

function ncSpending(
  rows: readonly StateExpenditureRow[],
  purposeMap: PurposeMapLookup,
): ReturnType<typeof buildStateSpendingLines> {
  return buildStateSpendingLines({
    scope: testScope.scope,
    profile: ncSbeCfProfile,
    stateSiteUrl: testScope.state_site_url,
    reads: [{ window: windowOf(SPEND_FILERS), rows, totals: [] }],
    purposeMap,
    now: NOW.toISOString(),
  });
}

describe('the nc-sbe-cf expenditures', () => {
  it('the expenditure export reads no address, profession, employer or committee address column, and no row carries a payee entity code', async () => {
    const parsed = parseNcExpenditures(fixtureBytes('zz-expenditures-house.csv'));
    expect(parsed.rows.length).toBeGreaterThan(0);
    for (const row of parsed.rows) {
      expect(Object.keys(row).sort()).toEqual([
        'amountCents',
        'date',
        'filerId',
        'payeeName',
        'payeeZip',
        'purposeText',
        'reportName',
      ]);
    }
    expect(parsed.dropped).toEqual({ row_invalid: 1 });
    const { rows } = await expenditureRows();
    const text = stringsOf(rows);
    for (const value of ['123 Fixture St', 'Testville', 'Check', 'Operating Exp']) {
      expect(text).not.toContain(value);
    }
    expect(rows.every((row) => row.payeeEntityCode === null && row.purposeCode === null)).toBe(
      true,
    );
    // The export files no payee entity and no expenditure code, so the profile lists neither.
    expect(ncSbeCfProfile.payeeEntityClasses).toBeUndefined();
    expect(ncSbeCfProfile.purposeClasses).toBeUndefined();
  });

  it('the form steps check all expenditures in place of all receipts; one window makes two exports, house then senate, in one session', async () => {
    expect(formStepsFor(WINDOW, 'house', TODAY)[0]).toEqual({
      kind: 'check',
      selector: NC_SIDE_CHECKBOX.receipts,
    });
    expect(formStepsFor(WINDOW, 'senate', TODAY, 'expenditures')).toEqual([
      { kind: 'check', selector: NC_SIDE_CHECKBOX.expenditures },
      ...formStepsFor(WINDOW, 'senate', TODAY).slice(1),
    ]);
    const { h } = await expenditureRows();
    expect(h.calls.exports).toEqual([
      formStepsFor(WINDOW, 'house', TODAY, 'expenditures'),
      formStepsFor(WINDOW, 'senate', TODAY, 'expenditures'),
    ]);
    expect(h.opened).toBe(1);
    expect(h.calls.closed).toBe(1);
    expect(h.calls.lookups).toEqual([]);
    expect(h.lines.some((line) => line.includes('"side":"expenditures"'))).toBe(true);
    expect(h.bucket.keys()).toEqual([]);
  });

  it("an amended report's original rows are dropped, rows outside the window or of other filers are not yielded, and a date that does not parse yields an unreadable row", async () => {
    const { h, rows } = await expenditureRows();
    expect(rows.map((row) => [row.filerId, row.reportId, row.date, row.amountCents])).toEqual([
      ['STA-FIXH01-C-001', '0|2025 Mid Year Semi-Annual (Amendment)', '2025-04-02', 100_000],
      ['STA-FIXH01-C-001', '0|2025 Mid Year Semi-Annual (Amendment)', '2025-03-05', 25_000],
      ['STA-FIXH02-C-001', '0|2025 Mid Year Semi-Annual', '2025-05-01', 4_000],
      ['STA-FIXH02-C-001', '0|2025 Mid Year Semi-Annual', '', 0],
      ['STA-FIXS01-C-001', '0|2025 Mid Year Semi-Annual', '2025-06-01', 50_000],
    ]);
    const report = h.adapter.report();
    expect(report.duplicatesRemoved).toBe(2);
    expect(report.rowsDropped).toContainEqual({ reason: 'expenditure_row_invalid', count: 1 });
    expect(report.rowsDropped).toContainEqual({ reason: 'row_invalid', count: 1 });
  });

  it('North Carolina files no expenditure code: an uncoded row is not_categorised, a reviewed purpose text places it, and every payee is an individual', async () => {
    const { rows } = await expenditureRows();
    const none = ncSpending(rows, NO_PURPOSE_MAP);
    expect(
      none.lines.map((line) => [line.state_filer_id, line.purpose, line.basis, line.amount_cents]),
    ).toEqual([
      ['STA-FIXH01-C-001', 'not_categorised', 'none', 125_000],
      ['STA-FIXH02-C-001', 'not_categorised', 'none', 4_000],
      ['STA-FIXS01-C-001', 'not_categorised', 'none', 50_000],
    ]);
    expect(none.payees).toEqual([]);
    expect(none.report.rows.unknown_code).toBe(0);
    expect(none.report.payees.organisation_rows).toBe(0);
    const mapped = ncSpending(rows, (text) =>
      text !== null && normaliseSpendingText(text) === 'YARD SIGNS' ? 'materials' : null,
    );
    const first = mapped.lines.filter((line) => line.state_filer_id === 'STA-FIXH01-C-001');
    expect(first.map((line) => [line.purpose, line.basis, line.amount_cents, line.count])).toEqual([
      ['materials', 'purpose_map', 100_000, 1],
      ['not_categorised', 'none', 25_000, 1],
    ]);
    // No payee entity field: payees are unclassified, so individual totals are null and not few.
    expect(first.every((line) => line.individual_payees_cents === null)).toBe(true);
    expect(first.every((line) => !line.individual_payees_few)).toBe(true);
    for (const line of mapped.lines) {
      expect(BMoneySpendingLineSchema.safeParse(line).success).toBe(true);
    }
    const text = stringsOf([mapped.lines, mapped.payees, mapped.queue, mapped.report]);
    for (const value of ['Fixture Printing Company', 'Fixture Person', 'Yard signs', '00000']) {
      expect(text).not.toContain(value);
    }
  });

  it('with no report totals every line is no_second_source and an unreadable row is counted', async () => {
    const { h, rows } = await expenditureRows();
    expect('expenditureTotals' in h.adapter).toBe(false);
    const out = ncSpending(rows, NO_PURPOSE_MAP);
    expect(out.lines.every((line) => line.totals_agreement === 'no_second_source')).toBe(true);
    expect(out.lines.every((line) => line.second_source_cents === null)).toBe(true);
    expect(out.queue).toEqual([]);
    expect(out.report.rows.unreadable).toBe(1);
    // A report id without the board's group id links to the scope's site.
    expect(out.lines.every((line) => line.source_url === testScope.state_site_url)).toBe(true);
  });

  it('a committee appearing in both chamber expenditure exports keeps only one chamber and does not double-count', async () => {
    const lines = fixtureText('zz-expenditures-house.csv')
      .replace(/^\uFEFF/u, '')
      .split(/\r?\n/u);
    // Row 4 is the amended in-window row of STA-FIXH01-C-001 (2 kept rows in House vs 1 in Senate).
    const houseKeptRow = lines[3] ?? '';
    const duplicatedSenate = `${fixtureText('zz-expenditures-senate.csv').replace(/\r?\n?$/u, '')}\n${houseKeptRow}\n`;
    const baseline = await expenditureRows();
    const h = harness({
      exportBytes: (office, side) =>
        side === 'expenditures' && office === NC_OFFICE_TEXT.senate
          ? new TextEncoder().encode(duplicatedSenate)
          : undefined,
    });
    const rows = await collect(readExpenditures(h, windowOf(SPEND_FILERS)));
    expect(rows.map((row) => [row.filerId, row.reportId, row.date, row.amountCents])).toEqual(
      baseline.rows.map((row) => [row.filerId, row.reportId, row.date, row.amountCents]),
    );
    expect(h.adapter.report().rowsDropped).toContainEqual({
      reason: 'duplicate_office_export',
      count: 1,
    });
  });

  it('expenditures are refused before the session opens when the source is not cleared, and for a window of another rule', async () => {
    const h = harness({
      entry: sourceEntry({ notes: 'terms conflict: fixture clause; not used until a decision.' }),
    });
    await expect(collect(readExpenditures(h, windowOf(SPEND_FILERS)))).rejects.toMatchObject({
      reason: 'terms_conflict',
    });
    expect(h.opened).toBe(0);
    expect(h.calls.exports).toEqual([]);
    const other = harness();
    await expect(
      collect(readExpenditures(other, { ...windowOf(SPEND_FILERS), rule: 'latest_campaign' })),
    ).rejects.toThrow(/window_rule_unsupported/u);
    expect(other.opened).toBe(0);
  });
});
