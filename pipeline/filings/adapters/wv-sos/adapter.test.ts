import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema, CandidacyStatusFromFilingSchema } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import type { ExportResult, TablePage } from '../../../lib/fetch/browser.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { filingKey } from '../../filing-key.ts';
import { nameFormatOf } from '../../name-parts.ts';
import { FilingSidecarSchema } from '../../raw-snapshot.ts';
import { FilingFormatError } from '../../types.ts';
import { wvParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  WV_COMBINED_COLUMNS,
  WV_EXPORT_BUTTON_TEXT,
  WV_FILTER_GROUP,
  WV_HOSTS,
  WV_LISTS,
  WV_LIST_URL,
  WV_SOS_COLUMNS,
  WV_SOS_CONTACT_COLUMNS,
  WV_SOS_NAME_FORMAT,
  combineWvLists,
  createWvSos,
  parseWvLists,
  resolveWvElection,
  wvDistrictText,
  wvElectionOfFilters,
  wvFiledOn,
  wvFilters,
  wvSos,
} from './adapter.ts';
import type { WvSosSession } from './adapter.ts';
import { WV_SOS_PRESENCE_STATUS, wvParty } from './status-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'wv-sos-2026-12-08.csv'));
const ELECTION = {
  year: '2026',
  type: 'GENERAL',
  officeTypes: 'FEDERAL/STATEWIDE/STATE RACE',
} as const;

function fixtureRecords(): string[][] {
  const records: string[][] = parseCsv(LIST.toString('utf8'));
  return records.slice(1);
}

function field(record: readonly string[], column: string): string {
  return record[WV_COMBINED_COLUMNS.indexOf(column)] ?? '';
}

function withField(record: readonly string[], column: string, value: string): string[] {
  const copy = [...record];
  copy[WV_COMBINED_COLUMNS.indexOf(column)] = value;
  return copy;
}

function line(fields: readonly string[]): string {
  return fields.map((value) => `"${value.replaceAll('"', '""')}"`).join(',');
}

/** A combined body of the header and the given records, as `combineWvLists` writes it. */
function body(records: readonly (readonly string[])[]): Uint8Array {
  return new TextEncoder().encode(
    [WV_COMBINED_COLUMNS, ...records].map((r) => `${line(r)}\r\n`).join(''),
  );
}

/** One tab's export as the page writes it: the export columns of the tab's fixture records. */
function exportCsv(records: readonly (readonly string[])[]): Uint8Array {
  return new TextEncoder().encode(
    [WV_SOS_COLUMNS, ...records.map((r) => r.slice(4))].map((r) => `${line(r)}\n`).join(''),
  );
}

function recordOf(name: string): string[] {
  const found = fixtureRecords().find((record) => field(record, 'Name') === name);
  if (found === undefined) {
    throw new Error('the fixture has no such row');
  }
  return found;
}

/** The page's filter bar as the listing draws it: one button per filter, chosen values as chips. */
function filterBar(filters: Readonly<Record<string, readonly string[]>>): string {
  const buttons = Object.entries(filters)
    .map(
      ([name, chips]) =>
        `<button type="button"><span class="MuiTypography-root">${name}</span><div class="MuiStack-root">${chips
          .map(
            (chip) =>
              `<div role="button" class="MuiChip-root"><span class="MuiChip-label">${chip}</span></div>`,
          )
          .join('')}</div></button>`,
    )
    .join('');
  return `<div role="group" aria-label="Basic button group">${buttons}</div>`;
}

const BAR = filterBar({
  'Election Year': ['2026'],
  'Election Type': ['GENERAL'],
  'Office Type': ['FEDERAL/STATEWIDE/STATE RACE'],
  Office: [],
  County: [],
});

const parsed = parseWvLists(LIST, wvParseContext);

describe('the West Virginia adapter', () => {
  it('parses the saved list', () => {
    expect(parsed.rows).toHaveLength(19);
    expect(parsed.errors).toBe(0);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.election_date).toBe('2026-11-03');
      expect(filing.electionKind).toBe('general');
      expect(filing.row.source_url).toBe(WV_LIST_URL);
    }
  });

  it('reads the row fields from their columns', () => {
    const judge = parsed.rows.find((filing) => filing.row.name === 'RYANNE A. BALL')?.row;
    expect(judge).toMatchObject({
      office_text: 'CIRCUIT COURT JUDGE - UNEXPIRED - DISTRICT 7',
      district_text: 'District 7, Division 2',
      jurisdiction_text: null,
      party: null,
      filed_on: '2026-08-14',
      status: 'filed',
    });
    const senator = parsed.rows.find((filing) => filing.row.name === 'SHELLEY MOORE CAPITO')?.row;
    expect(senator).toMatchObject({
      office_text: 'U.S. SENATE',
      district_text: null,
      party: 'republican',
      filed_on: '2026-01-20',
    });
  });

  it('the filing date, the district text and the election come from their cells', () => {
    expect(wvFiledOn('08/03/2026')).toBe('2026-08-03');
    expect(wvFiledOn('02/30/2026')).toBeNull();
    expect(wvFiledOn('2026-08-03')).toBeNull();
    expect(wvDistrictText('7', '2', '')).toBe('District 7, Division 2');
    expect(wvDistrictText('', '', 'A')).toBe('Magisterial District A');
    expect(wvDistrictText('', '', '')).toBeNull();
    // Offices elected without a party on primary day have a May general; the list's general is November's.
    expect(resolveWvElection('2026', 'GENERAL', wvParseContext)).toEqual({
      date: '2026-11-03',
      kind: 'general',
    });
    expect(resolveWvElection('2026', 'Primary', wvParseContext)).toEqual({
      date: '2026-05-12',
      kind: 'primary',
    });
    expect(resolveWvElection('2027', 'GENERAL', wvParseContext)).toBeNull();
    expect(resolveWvElection('2026', 'SPECIAL', wvParseContext)).toBeNull();
    expect(resolveWvElection('26', 'GENERAL', wvParseContext)).toBeNull();
  });

  it('refuses a changed header', () => {
    const malformed = readFileSync(join(FIXTURES, 'wv-sos-malformed.csv'));
    expect(() => parseWvLists(malformed, wvParseContext)).toThrow(FilingFormatError);
    expect(() => parseWvLists(body([]).slice(0, 20), wvParseContext)).toThrow(FilingFormatError);
  });

  it('refuses an HTML error page', () => {
    expect(() =>
      parseWvLists(
        new TextEncoder().encode('<html><body>502 Bad Gateway</body></html>'),
        wvParseContext,
      ),
    ).toThrow(FilingFormatError);
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(parsed.rows);
    expect(WV_SOS_CONTACT_COLUMNS).toEqual([
      'City',
      'State',
      'Residence County',
      'MailingAddress',
      'CampaignPhoneNumber',
      'Email',
    ]);
    const fixture = LIST.toString('utf8');
    expect(fixture).toContain('fixture@example.test');
    const text = JSON.stringify(parsed);
    for (const value of ['123 Fixture St', '555-0100', 'fixture@example.test', 'Testville']) {
      expect(text).not.toContain(value);
    }
    // A one-row body with a phone the personal-data check matches, proving the column is dropped.
    const marked = withField(
      withField(
        withField(recordOf('CAROL MILLER'), 'CampaignPhoneNumber', '919-555-0100'),
        'MailingAddress',
        '123 Fixture St, Testville, ZZ 00000',
      ),
      'City',
      'Testville',
    );
    const result = wvSos.parse(body([marked]), wvParseContext);
    expect(result.rows).toHaveLength(1);
    expectNoPersonalData(result.rows);
    const one = JSON.stringify(result);
    for (const value of ['919-555-0100', '123 Fixture St', 'Testville']) {
      expect(one).not.toContain(value);
    }
  });

  it('name parts of five rows', () => {
    const row = (name: string) => parsed.rows.find((filing) => filing.row.name === name)?.row;
    expect(row('SHELLEY MOORE CAPITO')).toMatchObject({
      first_name: 'SHELLEY',
      middle_name: 'MOORE',
      last_name: 'CAPITO',
      suffix: null,
    });
    expect(row('ERIC J. TARR')).toMatchObject({
      first_name: 'ERIC',
      middle_name: 'J.',
      last_name: 'TARR',
      suffix: null,
    });
    expect(row('CHARLES R. SHEEDY SR')).toMatchObject({
      first_name: 'CHARLES',
      middle_name: 'R.',
      last_name: 'SHEEDY',
    });
    expect(row('CHARLES R. SHEEDY SR')?.suffix).not.toBeNull();
    expect(row('KATHRYN "KAT" WEILAND')).toMatchObject({
      first_name: 'KATHRYN',
      last_name: 'WEILAND',
    });
    expect(row('ELENI KONTOS-MILLER')).toMatchObject({
      first_name: 'ELENI',
      middle_name: null,
      last_name: 'KONTOS-MILLER',
    });
    expect(nameFormatOf(parsed.rows.map((filing) => filing.row.name))).toBe(WV_SOS_NAME_FORMAT);
  });

  it('every status label is mapped', () => {
    // The listing has no status column: presence on either tab is the status.
    expect(parsed.statusLabels).toEqual([]);
    expect(CandidacyStatusFromFilingSchema.parse(WV_SOS_PRESENCE_STATUS)).toBe('filed');
    expect(new Set(parsed.rows.map((filing) => filing.row.status))).toEqual(new Set(['filed']));
    const writeIn = parsed.rows.find((filing) => filing.row.name === 'KEN REED');
    expect(writeIn?.row.status).toBe('filed');
  });

  it('an unknown status label fails: an election type the list adds is counted, never defaulted', () => {
    const special = withField(recordOf('PAT MCGEEHAN'), 'ElectionType', 'SPECIAL');
    const twoYears = withField(recordOf('PAT MCGEEHAN'), 'ElectionYear', '2026; 2028');
    const result = wvSos.parse(body([special, twoYears]), wvParseContext);
    expect([result.rows.length, result.errors]).toEqual([0, 2]);
  });

  it('every party label is listed', () => {
    expect(parsed.partyLabels).toEqual([
      'CONSTITUTION',
      'DEMOCRAT',
      'INDEPENDENT',
      'LIBERTARIAN',
      'MOUNTAIN',
      'NO PARTY AFFILIATION',
      'NON-PARTISAN',
      'REPUBLICAN',
    ]);
    expect(parsed.partyLabels.map((label) => wvParty(label))).toEqual([
      'constitution',
      'democratic',
      'independent',
      'libertarian',
      // Not an alias: the label's own words in snake case, the key of the Mountain Party.
      'mountain',
      'independent',
      null,
      'republican',
    ]);
    expect(wvParty('')).toBeNull();
    expect(parsed.rows.find((filing) => filing.row.name === 'RIO PHILLIPS')?.row.party).toBeNull();
  });

  it('a row outside the rules keeps a null hint', () => {
    const county = withField(
      recordOf('PAT MCGEEHAN'),
      'Race',
      'COUNTY COMMISSION - MAGISTERIAL DISTRICT A',
    );
    const result = wvSos.parse(body([county]), wvParseContext);
    expect(result.rows[0]?.officeHint).toBeNull();
    const hint = (name: string) =>
      parsed.rows.find((filing) => filing.row.name === name)?.officeHint ?? null;
    expect(hint('PAT MCGEEHAN')).toBe('wv-west-virginia-delegate-district-1');
    expect(hint('TRENTON CARL BARNHART')).toBe('wv-west-virginia-state-senate-district-3');
    expect(hint('KRIS RAYNES')).toBe(
      'wv-west-virginia-judge-of-the-circuit-court-seventh-judicial-circuit',
    );
    // Two Senate seats, neither elected on the row's date in the context: the matcher takes it.
    expect(hint('SHELLEY MOORE CAPITO')).toBeNull();
    expect(parsed.rows.filter((filing) => filing.officeHint !== null)).toHaveLength(15);
  });

  it('filing key of one row', () => {
    const row = parsed.rows.find((filing) => filing.row.name === 'PAT MCGEEHAN')?.row;
    expect(
      filingKey({
        state: 'WV',
        source: 'wv-sos',
        electionDate: row?.election_date ?? '',
        officeText: row?.office_text ?? '',
        rawName: row?.name ?? '',
      }),
    ).toBe('WV|wv-sos|2026-11-03|house of delegates - district 1|PAT MCGEEHAN');
  });

  it('a short row or an empty name is counted, not kept', () => {
    const short = recordOf('PAT MCGEEHAN').slice(0, 6);
    const unnamed = withField(recordOf('PAT MCGEEHAN'), 'Name', ' ');
    const result = wvSos.parse(body([short, unnamed]), wvParseContext);
    expect([result.rows.length, result.errors]).toEqual([0, 2]);
  });

  it('the election is read from the filter bar', () => {
    const filters = wvFilters(BAR);
    expect(filters['Election Year']).toEqual(['2026']);
    expect(filters.Office).toEqual([]);
    expect(wvElectionOfFilters(filters)).toEqual(ELECTION);
    expect(
      wvElectionOfFilters(
        wvFilters(filterBar({ 'Election Year': ['2026', '2024'], 'Election Type': ['GENERAL'] })),
      ),
    ).toBeNull();
    expect(wvElectionOfFilters(wvFilters(filterBar({ 'Election Year': ['2026'] })))).toBeNull();
  });

  describe('combineWvLists', () => {
    it('writes each tab after its name and the election, every export column kept', () => {
      const regular = fixtureRecords().filter((r) => field(r, 'List') === 'Regular Candidates');
      const writeIn = fixtureRecords().filter((r) => field(r, 'List') === 'Write-In Candidates');
      const combined = combineWvLists(ELECTION, [
        { list: 'Regular Candidates', body: exportCsv(regular) },
        { list: 'Write-In Candidates', body: exportCsv(writeIn) },
      ]);
      expect(Buffer.from(combined).equals(Buffer.from(body(fixtureRecords())))).toBe(true);
      expect(parseWvLists(combined, wvParseContext)).toEqual(parsed);
    });

    it('reads an empty export as a tab with no rows', () => {
      const combined = combineWvLists(ELECTION, [
        { list: 'Regular Candidates', body: exportCsv([recordOf('PAT MCGEEHAN')]) },
        { list: 'Write-In Candidates', body: new Uint8Array() },
      ]);
      expect(parseWvLists(combined, wvParseContext).rows).toHaveLength(1);
    });

    it('refuses a page, another header or nothing to combine', () => {
      const page = new TextEncoder().encode('<!doctype html><title>Candidates</title>');
      expect(() => combineWvLists(ELECTION, [{ list: 'Regular Candidates', body: page }])).toThrow(
        FilingFormatError,
      );
      const other = new TextEncoder().encode(
        'Name,Party,Address\nFixture Person,,123 Fixture St\n',
      );
      expect(() => combineWvLists(ELECTION, [{ list: 'Regular Candidates', body: other }])).toThrow(
        FilingFormatError,
      );
      expect(() => combineWvLists(ELECTION, [])).toThrow(FilingFormatError);
    });
  });

  describe('fetch', () => {
    const NOW = '2026-12-08T02:04:00.000Z';

    function setup(opts: { fail?: Error; bar?: string }) {
      const bucket = memoryBucket();
      const calls: string[] = [];
      let closed = 0;
      const session: WvSosSession = {
        readTablePages(o) {
          calls.push(`read ${o.pageUrl} ${o.table} ${(o.presses ?? []).join('+')}`);
          const page: TablePage = { url: o.pageUrl, html: opts.bar ?? BAR };
          return Promise.resolve([page]);
        },
        exportAfterChoices(o) {
          const tab = (o.presses ?? []).join('+');
          calls.push(`export ${o.pageUrl} ${tab} ${o.buttonText}`);
          if (opts.fail !== undefined) {
            return Promise.reject(opts.fail);
          }
          const result: ExportResult = {
            bytes: exportCsv(fixtureRecords().filter((r) => field(r, 'List') === tab)),
            suggestedName: `${tab.replaceAll(' ', '_')}.csv`,
            finalUrl: 'blob:https://candidates.wvsos.gov/fixture',
            status: 200,
          };
          return Promise.resolve(result);
        },
        close() {
          closed += 1;
          return Promise.resolve();
        },
      };
      const adapter = createWvSos({ openSession: () => Promise.resolve(session) });
      const ctx = {
        run: filingsRunContext({ bucket, now: NOW }),
        parse: wvParseContext,
        previous: null,
      };
      return { bucket, calls, adapter, ctx, closed: () => closed };
    }

    it("fetch maps the fetch layer's refusals and closes the session", async () => {
      const challenge = setup({ fail: new BrowserExportError('challenge', 'http_403') });
      await expect(challenge.adapter.fetch(challenge.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'challenge',
      });
      expect(challenge.closed()).toBe(1);
      const refused = setup({ fail: new BrowserExportError('disallowed', 'refused_path') });
      await expect(refused.adapter.fetch(refused.ctx)).rejects.toMatchObject({
        reason: 'disallowed',
      });
      const failed = setup({ fail: new BrowserExportError('error', 'no_download') });
      await expect(failed.adapter.fetch(failed.ctx)).rejects.toMatchObject({
        reason: 'fetch_failed',
      });
      const noElection = setup({ bar: filterBar({ 'Election Type': ['GENERAL'] }) });
      await expect(noElection.adapter.fetch(noElection.ctx)).rejects.toMatchObject({
        reason: 'fetch_failed',
      });
      expect(noElection.calls).toHaveLength(1);
      expect(noElection.closed()).toBe(1);
      const noSession = createWvSos({ openSession: () => Promise.reject(new Error('launch')) });
      await expect(noSession.fetch(failed.ctx)).rejects.toMatchObject({ reason: 'fetch_failed' });
    });

    it('stores one combined body of both tabs', async () => {
      const { bucket, calls, adapter, ctx, closed } = setup({});
      const snapshot = await adapter.fetch(ctx);
      expect(calls).toEqual([
        `read ${WV_LIST_URL} ${WV_FILTER_GROUP} Regular Candidates`,
        `export ${WV_LIST_URL} Regular Candidates ${WV_EXPORT_BUTTON_TEXT}`,
        `export ${WV_LIST_URL} Write-In Candidates ${WV_EXPORT_BUTTON_TEXT}`,
      ]);
      expect(closed()).toBe(1);
      expect(snapshot?.bodyKey).toBe('raw/filings/WV/2026-12-08/wv-sos/020400Z.csv');
      const sidecar = FilingSidecarSchema.parse(
        JSON.parse(
          Buffer.from(
            (await bucket.getBytes('raw/filings/WV/2026-12-08/wv-sos/020400Z.json')) ?? [],
          ).toString('utf8'),
        ),
      );
      expect(sidecar.url).toBe(WV_LIST_URL);
      const combined = await bucket.getBytes(snapshot?.bodyKey ?? '');
      expect(Buffer.from(combined ?? []).equals(Buffer.from(body(fixtureRecords())))).toBe(true);
    });
  });

  it('declares the source', () => {
    expect(wvSos).toMatchObject({
      id: 'wv-sos',
      state: 'WV',
      class: 'form_driven',
      conditional: false,
      coversLocalOffices: false,
    });
    expect(WV_LISTS).toEqual(['Regular Candidates', 'Write-In Candidates']);
    expect(WV_HOSTS).toEqual(['candidates.wvsos.gov', 'wv-ems-candidate-cms-prd.tgstg.net']);
  });
});
