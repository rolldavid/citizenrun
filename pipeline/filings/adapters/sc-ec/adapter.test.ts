import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema, CandidacyStatusFromFilingSchema } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { afterEach, describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../../env.ts';
import { loadSpecialElections } from '../../../lib/data-files.ts';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../../../lib/fetch/test-fakes.ts';
import type { Scripted } from '../../../lib/fetch/test-fakes.ts';
import type { TransportRequest } from '../../../lib/fetch/transport.ts';
import type { Fetcher, StreamResult } from '../../../lib/fetch/types.ts';
import { createRunContext } from '../../../lib/runner.ts';
import { captureLogger } from '../../../testing/capture-log.ts';
import { expectNoPersonalData, memoryBucket } from '../../../testing/filings.ts';
import { filingKey } from '../../filing-key.ts';
import { FilingSidecarSchema } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext } from '../../types.ts';
import { scParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  SC_EC_COMBINED_COLUMNS,
  SC_EC_HOSTS,
  SC_EC_LIST_URL,
  SC_EC_TABLE_COLUMNS,
  combineScList,
  parseScList,
  reconcileScSpecialElections,
  scCountyOf,
  scDistrictText,
  scEc,
  scElectionKind,
  scElections,
  scOfficeText,
  scRunningMate,
  scSearchRecords,
} from './adapter.ts';
import type { ScElection } from './adapter.ts';
import {
  SC_EC_GENERAL_STATUS_MAP,
  SC_EC_PRIMARY_STATUS_MAP,
  scParty,
  scStatus,
} from './status-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'sc-ec-2026-12-14.csv'));
const MALFORMED = readFileSync(join(FIXTURES, 'sc-ec-malformed.csv'));
const SEARCH_URL = 'https://vrems.scvotes.sc.gov/Candidate/CandidateSearch/';

function fixtureRecords(): string[][] {
  const records: string[][] = parseCsv(LIST.toString('utf8'));
  return records.slice(1);
}

function field(record: readonly string[], column: string): string {
  return record[SC_EC_COMBINED_COLUMNS.indexOf(column)] ?? '';
}

function withField(record: readonly string[], column: string, value: string): string[] {
  const copy = [...record];
  copy[SC_EC_COMBINED_COLUMNS.indexOf(column)] = value;
  return copy;
}

function line(fields: readonly string[]): string {
  return fields.map((value) => `"${value.replaceAll('"', '""')}"`).join(',');
}

/** A stored body of the header and the given records, as `combineScList` writes it. */
function body(records: readonly (readonly string[])[]): Uint8Array {
  return new TextEncoder().encode(
    [SC_EC_COMBINED_COLUMNS, ...records].map((r) => `${line(r)}\r\n`).join(''),
  );
}

function recordOf(name: string): string[] {
  const found = fixtureRecords().find((record) => field(record, 'Name on Ballot') === name);
  if (found === undefined) {
    throw new Error('the fixture has no such row');
  }
  return found;
}

function escape(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** A search answer as the Commission writes it: the help text, then the results table. */
function searchHtml(
  rows: readonly (readonly string[])[],
  header: readonly string[] = SC_EC_TABLE_COLUMNS,
): string {
  const head = header.map((c) => `<th class="desktop">${escape(c)}</th>`).join('');
  const body =
    rows.length === 0
      ? '<tr class="odd"><td valign="top" colspan="7" class="dataTables_empty">No data available in table</td></tr>'
      : rows
          .map(
            (r, i) =>
              `<tr data-index="${String(i)}"><td class="all">${escape(r[0] ?? '')}</td>${r
                .slice(1)
                .map((c) => `<td class="desktop">${escape(c)}</td>`)
                .join('')}</tr>`,
          )
          .join('');
  return `<hr class="styled-hr" />\n<div><a href="/Candidate/PrintSearchResults">Print</a><a href="/Candidate/ExportSearchResults">Export</a></div>\n<div class="pt-2 pb-4"><input type="hidden" id="ElectionId" name="ElectionId" value="22760" /><table class="display" id="gridCandidateSearch"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

const parsed = parseScList(LIST, scParseContext);

function rowsOf(name: string) {
  return parsed.rows.filter((filing) => filing.row.name === name);
}

function rowOf(name: string) {
  return rowsOf(name)[0];
}

describe('the South Carolina adapter', () => {
  it('parses the saved list', () => {
    // Twenty records; two joint tickets name a running mate, who gets a Lieutenant Governor row.
    expect(fixtureRecords()).toHaveLength(20);
    expect([parsed.rows.length, parsed.errors]).toEqual([22, 0]);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.facts).toEqual([]);
    }
  });

  it('reads the row fields from their columns', () => {
    expect(rowOf('James Freeman')).toEqual({
      row: {
        name: 'James Freeman',
        first_name: 'James',
        middle_name: null,
        last_name: 'Freeman',
        suffix: null,
        office_text: 'Sheriff, Allendale County',
        district_text: null,
        jurisdiction_text: 'Allendale County',
        party: 'democratic',
        filed_on: null,
        status: 'on_ballot',
        election_date: '2026-11-03',
        source_url: SC_EC_LIST_URL,
      },
      electionKind: 'general',
      officeHint: 'sc-allendale-county-sheriff',
      facts: [],
    });
    // A multi-county district names no county.
    expect(rowOf('Adrian Coard')?.row).toMatchObject({
      office_text: 'State House of Representatives, District 64',
      district_text: 'District 64',
      jurisdiction_text: null,
    });
    // The primary list's row: its election, date and kind come from the elections list.
    expect(rowOf('Jacqueline Hicks DuBose')).toMatchObject({
      row: { office_text: 'Governor', election_date: '2026-06-09', status: 'disqualified' },
      electionKind: 'primary',
    });
  });

  it('a joint ticket gives the running mate a Lieutenant Governor row with the ticket status', () => {
    expect(rowOf('Candace Brewer')).toMatchObject({
      row: {
        office_text: 'Lieutenant Governor',
        party: 'united_citizens',
        status: 'on_ballot',
        election_date: '2026-11-03',
      },
      electionKind: 'general',
      officeHint: 'sc-lieutenant-governor-of-south-carolina',
    });
    expect(rowOf('Michael Addison')?.officeHint).toBe('sc-governor-of-south-carolina');
    // `Not Designated` names no mate.
    expect(field(recordOf('Gary Votour'), 'Running Mate')).toBe('Not Designated');
    expect(parsed.rows.filter((f) => f.row.office_text === 'Lieutenant Governor')).toHaveLength(2);
    expect(scRunningMate('Candace Brewer (Active)')).toBe('Candace Brewer');
    expect(scRunningMate('Not Designated')).toBeNull();
    expect(scRunningMate('')).toBeNull();
    // A running mate on any other office is not read.
    const mate = withField(recordOf('Bruce K Cole'), 'Running Mate', 'Jane Fixture (Active)');
    expect(scEc.parse(body([mate]), scParseContext).rows).toHaveLength(1);
  });

  it('refuses a changed header', () => {
    expect(() => scEc.parse(MALFORMED, scParseContext)).toThrow(FilingFormatError);
  });

  it('refuses an HTML error page', () => {
    const page = new TextEncoder().encode('<!DOCTYPE html><html><body>Server Error</body></html>');
    expect(() => scEc.parse(page, scParseContext)).toThrow(FilingFormatError);
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(parsed.rows);
    // The table has no contact column; a contact value in a column parse never reads stays out.
    const marked = withField(
      withField(recordOf('James Freeman'), 'Location of Filing', '919-555-0100'),
      'Election ID',
      '123 Fixture St, Testville, ZZ 00000 fixture@example.test 555-0100',
    );
    const result = scEc.parse(body([marked]), scParseContext);
    expect(result.rows).toHaveLength(1);
    expectNoPersonalData(result.rows);
    const one = JSON.stringify(result);
    for (const value of [
      '919-555-0100',
      '555-0100',
      '123 Fixture St',
      'Testville',
      'fixture@example.test',
    ]) {
      expect(one).not.toContain(value);
    }
  });

  it('name parts of five rows', () => {
    expect(rowOf('Harry N Charles II')?.row).toMatchObject({
      first_name: 'Harry',
      middle_name: 'N',
      last_name: 'Charles',
    });
    expect(rowOf('Harry N Charles II')?.row.suffix).not.toBeNull();
    expect(rowOf('Jason Elliot Brenkus')?.row).toMatchObject({
      first_name: 'Jason',
      middle_name: 'Elliot',
      last_name: 'Brenkus',
      suffix: null,
    });
    expect(rowOf('Bruce K Cole')?.row).toMatchObject({
      first_name: 'Bruce',
      middle_name: 'K',
      last_name: 'Cole',
    });
    expect(rowOf('Jacqueline Hicks DuBose')?.row).toMatchObject({
      first_name: 'Jacqueline',
      middle_name: 'Hicks',
      last_name: 'DuBose',
    });
    expect(rowOf('Cindy Crick')?.row).toMatchObject({
      first_name: 'Cindy',
      middle_name: null,
      last_name: 'Crick',
      suffix: null,
    });
  });

  it('every status label is mapped', () => {
    expect(parsed.statusLabels).toEqual([
      'Active',
      'Deceased After Primary',
      'Deceased Before Election',
      'Decertified before Primary',
      'Defeated At Convention',
      'Defeated In Primary',
      'Defeated in Election',
      'Disqualified before Primary',
      'Elected',
      'Not Certified for General',
      'Not Certified for Primary',
      'Petition Failed',
      'Withdrew',
      'Withdrew After Primary',
      'Withdrew Before Primary',
    ]);
    for (const label of parsed.statusLabels) {
      for (const map of [SC_EC_PRIMARY_STATUS_MAP, SC_EC_GENERAL_STATUS_MAP]) {
        const status = map.get(label.toLowerCase());
        expect(CandidacyStatusFromFilingSchema.parse(status)).toBe(status);
      }
    }
    // A label reads for the election it is listed under; never won or lost.
    expect(scStatus('Elected', 'primary')).toBe('advanced');
    expect(scStatus('Defeated in Election', 'primary')).toBe('advanced');
    expect(scStatus('Defeated In Primary', 'primary')).toBe('on_ballot');
    expect(scStatus('Elected', 'general')).toBe('on_ballot');
    expect(scStatus('Defeated in Election', 'general')).toBe('on_ballot');
    expect(scStatus('Defeated In Primary', 'general')).toBe('filed');
    expect(rowOf('Cindy Crick')?.row.status).toBe('on_ballot');
    expect(rowOf('Dan Brown')?.row.status).toBe('filed');
    expect(rowOf('Lindsey Graham')?.row.status).toBe('withdrawn');
    expect(rowOf('Tony Patel')?.row.status).toBe('disqualified');
    expect(rowOf('Darline Graham')?.row.status).toBe('filed');
  });

  it('an unknown status label fails', () => {
    const won = withField(recordOf('Cindy Crick'), 'Candidate Status', 'Won');
    const empty = withField(recordOf('Cindy Crick'), 'Candidate Status', '');
    const result = scEc.parse(body([won, empty]), scParseContext);
    expect([result.rows.length, result.errors]).toEqual([0, 2]);
    expect(result.statusLabels).toEqual(['Won']);
  });

  it('every party label is listed', () => {
    expect(parsed.partyLabels).toEqual([
      'Alliance',
      'Constitution',
      'Democratic',
      'Forward Party',
      'Green',
      'Libertarian',
      'Nonpartisan',
      'Other Party/Party Not Specified',
      'Petition',
      'Republican',
      'United Citizens',
      'Workers',
    ]);
    expect(parsed.partyLabels.map((label) => scParty(label))).toEqual([
      // Not an alias: the label in snake case.
      'alliance',
      'constitution',
      'democratic',
      // Not an alias: the Forward Party's name in snake case.
      'forward',
      'green',
      'libertarian',
      null,
      null,
      'independent',
      'republican',
      // Not an alias: the United Citizens Party's name in snake case.
      'united_citizens',
      // Not an alias: the Workers Party's name in snake case.
      'workers',
    ]);
    expect(scParty('')).toBeNull();
  });

  it('a row outside the rules keeps a null hint', () => {
    // A soil and water commission and a county the context lacks: no rule places them.
    expect(rowOf('Luke H Inabinett')?.officeHint).toBeNull();
    expect(rowOf('Nadia Primakov')?.officeHint).toBeNull();
    // Two Senate seats, neither elected on the special primary's date in the context.
    expect(rowOf('Darline Graham')?.officeHint).toBeNull();
    const hint = (name: string) => rowOf(name)?.officeHint ?? null;
    expect(hint('Dan Brown')).toBe('sc-south-carolina-u-s-representative-congressional-district-1');
    expect(hint('Tony Patel')).toBe('sc-south-carolina-state-house-district-37');
    expect(hint('Cindy Crick')).toBe('sc-south-carolina-solicitor-13th-judicial-circuit');
    expect(hint('Dylan Thompson')).toBe('sc-horry-county-council-district-11');
    expect(hint('Cass V Cibelli')).toBe(
      'sc-charleston-county-school-district-board-of-trustees-district-1',
    );
    expect(parsed.rows.filter((filing) => filing.officeHint !== null)).toHaveLength(19);
  });

  it('filing key of one row', () => {
    const row = rowOf('Dylan Thompson')?.row;
    expect(
      filingKey({
        state: 'SC',
        source: 'sc-ec',
        electionDate: row?.election_date ?? '',
        officeText: row?.office_text ?? '',
        rawName: row?.name ?? '',
      }),
    ).toBe('SC|sc-ec|2026-11-03|county council, district 11, horry county|Dylan Thompson');
  });

  it('a short row, an empty name, a bad date or an unknown election is counted, not kept', () => {
    const short = recordOf('Cindy Crick').slice(0, 6);
    const unnamed = withField(recordOf('Cindy Crick'), 'Name on Ballot', ' ');
    const badDate = withField(recordOf('Cindy Crick'), 'Election Date', '11/3/2026');
    const unknown = withField(recordOf('Cindy Crick'), 'Election Name', 'Municipal Referendum');
    const result = scEc.parse(body([short, unnamed, badDate, unknown]), scParseContext);
    expect([result.rows.length, result.errors]).toEqual([0, 4]);
  });

  it('a repeated row is one filing; a copy that disagrees is counted', () => {
    const row = recordOf('Cindy Crick');
    const other = withField(row, 'Candidate Status', 'Withdrew');
    const result = scEc.parse(body([row, row, other]), scParseContext);
    expect([result.rows.length, result.errors]).toEqual([1, 1]);
  });

  it('reads the election kind, the county, the office text and the district from their cells', () => {
    expect(scElectionKind('Statewide General Election')).toBe('general');
    expect(scElectionKind('Statewide Primary')).toBe('primary');
    expect(scElectionKind('Statewide Primary Runoff')).toBe('primary_runoff');
    expect(scElectionKind('US Senate Special Republican Primary')).toBe('primary');
    expect(scElectionKind('State House District 98 Special Election')).toBe('special');
    expect(scElectionKind('Republican PPP')).toBe('primary');
    expect(scElectionKind('Municipal Referendum')).toBeNull();
    expect(scCountyOf('GREENVILLE')).toBe('Greenville County');
    expect(scCountyOf('MCCORMICK')).toBe('Mccormick County');
    expect(scCountyOf('GREENVILLE, PICKENS')).toBeNull();
    expect(scCountyOf('')).toBeNull();
    expect(scOfficeText('Sheriff', 'Horry County')).toBe('Sheriff, Horry County');
    expect(scOfficeText('U.S. Senate', null)).toBe('U.S. Senate');
    expect(scDistrictText('State House of Representatives, District 12')).toBe('District 12');
    expect(scDistrictText('Solicitor Circuit 9')).toBe('Circuit 9');
    expect(scDistrictText('Sheriff')).toBeNull();
  });

  describe('the elections list and the results table', () => {
    it('reads each election id, date and name', () => {
      const json: unknown = [
        {
          electionId: '22598',
          electionName: 'Statewide Primary',
          electionDate: '2026-06-09T00:00:00',
        },
        {
          electionId: 22596,
          electionName: 'Statewide General Election',
          electionDate: '2026-11-03T00:00:00',
        },
      ];
      expect(scElections(json)).toEqual([
        { id: '22596', date: '2026-11-03', name: 'Statewide General Election' },
        { id: '22598', date: '2026-06-09', name: 'Statewide Primary' },
      ]);
      expect(scElections([{ electionId: 'x' }])).toBeNull();
      expect(scElections({})).toBeNull();
    });

    it('writes each table row after its election, every table column kept', () => {
      const election: ScElection = {
        id: '22596',
        date: '2026-11-03',
        name: 'Statewide General Election',
      };
      const row = ['Sheriff', 'HORRY', 'Jane Fixture', '', 'Republican', 'HORRY', 'Elected'];
      const out = new TextDecoder().decode(combineScList([{ election, html: searchHtml([row]) }]));
      expect(out).toBe(
        `${line(SC_EC_COMBINED_COLUMNS)}\r\n${line(['22596', '2026-11-03', 'Statewide General Election', ...row])}\r\n`,
      );
      expect(parseScList(new TextEncoder().encode(out), scParseContext).rows).toHaveLength(1);
    });

    it('reads the grid’s empty message as no rows', () => {
      expect(scSearchRecords(searchHtml([]))).toEqual([]);
    });

    it('refuses a page without the table, another header or a voter-file column', () => {
      expect(() => scSearchRecords('<html><body>Search</body></html>')).toThrow(FilingFormatError);
      const renamed = SC_EC_TABLE_COLUMNS.map((c) => (c === 'Party' ? 'Political Party' : c));
      expect(() => scSearchRecords(searchHtml([], renamed))).toThrow(FilingFormatError);
      const voter = SC_EC_TABLE_COLUMNS.map((c) => (c === 'Running Mate' ? 'Voter ID' : c));
      expect(() => scSearchRecords(searchHtml([], voter))).toThrow(FilingFormatError);
    });
  });

  describe('fetch', () => {
    const ENV: PipelineEnv = Object.freeze({
      DATA_BUCKET: 'fixture',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture',
      DATA_SECRET_ACCESS_KEY: 'fixture',
      S3_FORCE_PATH_STYLE: true,
      LOG_LEVEL: 'debug',
      PIPELINE_RUN_ID: null,
      FEC_API_KEY: null,
      PIPELINE_SCRATCH_URL: null,
      ANTHROPIC_API_KEY: null,
      AI_BUDGET_USD: null,
      AI_LABELS_BUDGET_USD: null,
      isCi: false,
    });
    const NOW = '2026-12-14T04:11:00.000Z';
    const YEARS = JSON.stringify([{ electionYear: 2024 }, { electionYear: 2026 }]);
    const ELECTIONS = JSON.stringify([
      {
        electionId: '22598',
        electionName: 'Statewide Primary',
        displayName: '6/9/2026 Statewide Primary',
        electionDate: '2026-06-09T00:00:00',
      },
      {
        electionId: '22596',
        electionName: 'Statewide General Election',
        displayName: '11/3/2026 Statewide General Election',
        electionDate: '2026-11-03T00:00:00',
      },
    ]);
    const ROW = ['Sheriff', 'HORRY', 'Jane Fixture', '', 'Republican', 'HORRY', 'Elected'];

    afterEach(async () => {
      await removeStateDirs();
    });

    type Posted = { readonly method: string; readonly path: string; readonly body: string };

    async function setup(search: (electionId: string) => Scripted) {
      const requested: Posted[] = [];
      const handler = (req: TransportRequest, url: URL): Scripted => {
        if (url.pathname === '/robots.txt') {
          return robotsAnswer(url);
        }
        const sent = Buffer.from(req.body ?? new Uint8Array()).toString('utf8');
        requested.push({ method: req.method, path: `${url.pathname}${url.search}`, body: sent });
        const json = { 'content-type': 'application/json; charset=utf-8' };
        if (url.pathname === '/Candidate/GetYearsByElectionType') {
          return { status: 200, headers: json, body: YEARS };
        }
        if (url.pathname === '/Candidate/GetElections') {
          return { status: 200, headers: json, body: ELECTIONS };
        }
        if (url.pathname === '/Candidate/CandidateSearch/' && req.method === 'POST') {
          return search(new URLSearchParams(sent).get('ElectionId') ?? '');
        }
        return { status: 404, body: 'not found' };
      };
      const bucket = memoryBucket();
      const { fetcher } = await makeFetcher({ handler, bucket });
      const run = createRunContext({
        env: ENV,
        now: new Date(NOW),
        bucket,
        fetcher,
        log: captureLogger().log,
      });
      const ctx: AdapterContext = { run, parse: scParseContext, previous: null };
      return { ctx, bucket, requested };
    }

    const html = (text: string): Scripted => ({
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
      body: text,
    });

    it('stores one body: each election of the newest year, then its table', async () => {
      const { ctx, bucket, requested } = await setup((id) =>
        html(searchHtml(id === '22596' ? [ROW] : [])),
      );
      const snapshot = await scEc.fetch(ctx);
      const key = 'raw/filings/SC/2026-12-14/sc-ec/041100Z.csv';
      expect(snapshot).toMatchObject({ bodyKey: key, url: SEARCH_URL, etag: null });
      // The page's own calls, in order: the years, the newest year's elections, one search per election.
      expect(requested.map((r) => `${r.method} ${r.path}`)).toEqual([
        'GET /Candidate/GetYearsByElectionType?electionType=General',
        'GET /Candidate/GetElections?electionType=General&year=2026',
        'POST /Candidate/CandidateSearch/',
        'POST /Candidate/CandidateSearch/',
      ]);
      expect(Object.fromEntries(new URLSearchParams(requested[2]?.body ?? ''))).toEqual({
        ElectionId: '22596',
        SelectedOffice: '-1',
        SelectedCandidateStatus: 'All',
        CandidateFirstName: '',
        CandidateLastName: '',
        SelectedPoliticalParty: 'All',
        SelectedFilingLocation: 'All',
      });
      const stored = await bucket.getBytes(key);
      expect(new TextDecoder().decode(stored ?? new Uint8Array())).toBe(
        `${line(SC_EC_COMBINED_COLUMNS)}\r\n${line(['22596', '2026-11-03', 'Statewide General Election', ...ROW])}\r\n`,
      );
      const sidecar = await bucket.getJson(
        'raw/filings/SC/2026-12-14/sc-ec/041100Z.json',
        FilingSidecarSchema,
      );
      expect(sidecar).toMatchObject({
        url: SEARCH_URL,
        parts: [
          'https://vrems.scvotes.sc.gov/Candidate/GetYearsByElectionType?electionType=General',
          'https://vrems.scvotes.sc.gov/Candidate/GetElections?electionType=General&year=2026',
          SEARCH_URL,
        ],
      });
      // A candidate list never enters the raw cache.
      expect(bucket.keys().filter((k) => k.startsWith('cache/raw/'))).toEqual([]);
      expect(bucket.keys().filter((k) => k.startsWith('raw/filings/'))).toHaveLength(2);
    });

    it('the print and export controls are never requested', async () => {
      const { ctx, requested } = await setup(() => html(searchHtml([ROW])));
      await scEc.fetch(ctx);
      expect(requested.some((r) => /Print|Export/u.test(r.path))).toBe(false);
      expect(SC_EC_HOSTS).toEqual(['vrems.scvotes.sc.gov']);
    });

    it('a challenge or an answer that is not the table stores nothing', async () => {
      const challenge = await setup(() => ({
        status: 403,
        headers: { 'content-type': 'text/html' },
        // A test body standing for a challenge page; not a real answer of this host.
        body: '<html><head><title>Just a moment...</title></head><body>cf-chl</body></html>',
      }));
      await expect(scEc.fetch(challenge.ctx)).rejects.toMatchObject({ reason: 'challenge' });
      expect(challenge.bucket.keys().filter((k) => k.startsWith('raw/filings/'))).toEqual([]);
      const page = await setup(() => html('<html><body>Search</body></html>'));
      await expect(scEc.fetch(page.ctx)).rejects.toMatchObject({ reason: 'fetch_failed' });
      expect(page.bucket.keys().filter((k) => k.startsWith('raw/filings/'))).toEqual([]);
    });

    it("fetch maps the fetch layer's refusals", async () => {
      const refusing = (result: StreamResult): AdapterContext => {
        const fetcher: Fetcher = {
          fetch: () => Promise.reject(new Error('not used')),
          download: () => Promise.reject(new Error('not used')),
          stream: () => Promise.resolve(result),
        };
        const run = createRunContext({
          env: ENV,
          now: new Date(NOW),
          bucket: memoryBucket(),
          fetcher,
          log: captureLogger().log,
        });
        return { run, parse: scParseContext, previous: null };
      };
      const cases: [StreamResult, string][] = [
        [{ kind: 'disallowed', reason: 'local_only' }, 'disallowed'],
        [{ kind: 'challenge', status: 403 }, 'challenge'],
        [{ kind: 'error', status: null, reason: 'network' }, 'fetch_failed'],
      ];
      for (const [result, reason] of cases) {
        const error: unknown = await scEc.fetch(refusing(result)).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(FilingFetchError);
        expect((error as FilingFetchError).reason).toBe(reason);
      }
    });
  });

  it('declares the source', () => {
    expect(scEc).toMatchObject({
      id: 'sc-ec',
      state: 'SC',
      class: 'fragmented',
      conditional: false,
      coversLocalOffices: false,
    });
  });

  it('reconciles the four SC 2027 special primaries and Pageland District 1 against data/special-elections.yaml and flags an unrecorded Primary', async () => {
    const entries = await loadSpecialElections();
    const feed = [
      { id: '22787', date: '2027-01-26', name: 'Berkeley Co Council Dist 2 Primary' },
      { id: '22781', date: '2027-01-26', name: 'Saluda County Council Dist 2 Primary' },
      { id: '22791', date: '2027-01-26', name: 'State Senate District 31 Primary' },
      { id: '22808', date: '2027-02-02', name: 'State Senate District 10 Primary' },
      { id: '22917', date: '2027-04-06', name: 'Pageland Town Council Dist 1 Spec Elect' },
      { id: '22789', date: '2027-01-26', name: 'Belton Precinct Zoning Referendum' },
    ];
    const clean = reconcileScSpecialElections(feed, entries);
    expect(clean.missingElectionIds).toEqual([]);
    expect(clean.missingPrimaryDates).toEqual([]);

    // Adding a feed Primary election that is absent from data/special-elections.yaml must fail reconciliation.
    const withUnrecorded = reconcileScSpecialElections(
      [
        ...feed,
        { id: '22999', date: '2027-02-16', name: 'Synthetic County Council Dist 4 Primary' },
      ],
      entries,
    );
    expect(withUnrecorded.missingElectionIds.map((e) => e.id)).toEqual(['22999']);
    expect(withUnrecorded.missingPrimaryDates.map((e) => e.election.id)).toEqual(['22999']);
  });
});
