import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema, CandidacyStatusFromFilingSchema } from '@citizenrun/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../../../lib/fetch/test-fakes.ts';
import type { Scripted } from '../../../lib/fetch/test-fakes.ts';
import type { TransportRequest } from '../../../lib/fetch/transport.ts';
import { loadEnv } from '../../../env.ts';
import { createRunContext } from '../../../lib/runner.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { captureLogger } from '../../../testing/capture-log.ts';
import { filingKey } from '../../filing-key.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext } from '../../types.ts';
import { flParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  FL_ELECTIONS_COLUMNS,
  FL_ELECTIONS_PERSONAL_COLUMNS,
  FL_EXTRACT_URL,
  FL_LIST_URL,
  combineFlParts,
  fetchFlList,
  flDistrictText,
  flDownloadFormBody,
  flElection,
  flElections,
  flLastName,
  flOfficeText,
  parseFlDownloadActionUrl,
  parseFlElectionOptions,
  parseFlList,
} from './adapter.ts';
import { FL_ELECTIONS_STATUS, flParty } from './status-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'fl-elections-2026-12-09.txt'));

function fixtureRecords(): string[][] {
  return LIST.toString('utf8')
    .split(/\r?\n/u)
    .filter((line) => line !== '')
    .slice(1)
    .map((line) => line.split('\t'));
}

function field(record: readonly string[], column: string): string {
  return record[FL_ELECTIONS_COLUMNS.indexOf(column)] ?? '';
}

function withField(record: readonly string[], column: string, value: string): string[] {
  const copy = [...record];
  copy[FL_ELECTIONS_COLUMNS.indexOf(column)] = value;
  return copy;
}

/** A body of the header and the given records, as the download writes it. */
function body(records: readonly (readonly string[])[]): Uint8Array {
  return new TextEncoder().encode(
    [FL_ELECTIONS_COLUMNS, ...records].map((r) => `${r.join('\t')}\r\n`).join(''),
  );
}

function recordOf(last: string): string[] {
  const found = fixtureRecords().find((record) => field(record, 'NameLast') === last);
  if (found === undefined) {
    throw new Error('the fixture has no such row');
  }
  return found;
}

const parsed = parseFlList(LIST, flParseContext);

function rowNamed(name: string) {
  return parsed.rows.find((filing) => filing.row.name === name);
}

describe('the Florida adapter', () => {
  it('parses the saved list', () => {
    expect(parsed.rows).toHaveLength(20);
    expect(parsed.errors).toBe(0);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.election_date).toBe('2026-11-03');
      expect(filing.row.source_url).toBe(FL_LIST_URL);
      expect(filing.row.filed_on).toBeNull();
      expect(filing.row.jurisdiction_text).toBeNull();
      expect(filing.facts).toEqual([]);
    }
  });

  it('reads the row fields from their columns', () => {
    expect(rowNamed('Fixture, Avery J.')?.row).toMatchObject({
      office_text: 'State Representative, District 53',
      district_text: 'District 53',
      party: 'constitution',
      status: 'qualified',
    });
    expect(rowNamed('Testcase, Finley')?.row).toMatchObject({
      office_text: 'Circuit Judge, Circuit 20, Group 20',
      district_text: 'Circuit 20, Group 20',
      party: null,
      status: 'withdrawn',
    });
    expect(rowNamed('Placeholt, Indigo T.')?.row).toMatchObject({
      office_text: 'Chipola River Soil & Water Conservation District, Group/Seat 5',
      district_text: 'Group/Seat 5',
    });
    expect(rowNamed('Exampleby, Dana')?.row).toMatchObject({
      office_text: 'United States Senator',
      district_text: null,
      party: 'democratic',
      status: 'disqualified',
    });
  });

  it('the election comes from the election id, and a retention office is a retention', () => {
    expect(flElection('20261103-GEN')).toEqual({ date: '2026-11-03', kind: 'general' });
    expect(flElection('20270406-S01')).toEqual({ date: '2027-04-06', kind: 'special' });
    expect(flElection('20270406-S02')).toEqual({ date: '2027-04-06', kind: 'special' });
    expect(flElection('20261131-GEN')).toBeNull();
    expect(flElection('20260818-PRI')).toBeNull();
    expect(flElection('2026-GEN')).toBeNull();
    expect(rowNamed('Sampleton, Blair')?.electionKind).toBe('retention');
    expect(rowNamed('Proofer, Parker')?.electionKind).toBe('retention');
    expect(rowNamed('Fixture, Avery J.')?.electionKind).toBe('general');
    // Special election rows parse cleanly with kind 'special'.
    const specialOk = withField(recordOf('Fixture'), 'ElectionID', '20270406-S01');
    const parsedSpecial = flElections.parse(body([specialOk]), flParseContext);
    expect([parsedSpecial.rows.length, parsedSpecial.errors]).toEqual([1, 0]);
    expect(parsedSpecial.rows[0]?.electionKind).toBe('special');
    expect(parsedSpecial.rows[0]?.row.election_date).toBe('2027-04-06');
    // An election id of a type the list is not known to use is counted, never guessed.
    const unknown = withField(recordOf('Fixture'), 'ElectionID', '20270615-SPE');
    const result = flElections.parse(body([unknown]), flParseContext);
    expect([result.rows.length, result.errors]).toEqual([0, 1]);
  });

  it('the office text names the district or circuit and the group or seat', () => {
    expect(flDistrictText('STR', '053', '')).toBe('District 53');
    expect(flDistrictText('CTJ', '004', '010')).toBe('Circuit 4, Group 10');
    expect(flDistrictText('STA', '020', '')).toBe('Circuit 20');
    expect(flDistrictText('EWC', '', '004')).toBe('Group/Seat 4');
    expect(flDistrictText('GOV', '', '')).toBeNull();
    expect(flOfficeText('GOV', 'Governor', '', '')).toBe('Governor');
    expect(flOfficeText('USR', 'United States Representative', '004', '')).toBe(
      'United States Representative, District 4',
    );
  });

  it('refuses a changed header', () => {
    const malformed = readFileSync(join(FIXTURES, 'fl-elections-malformed.txt'));
    expect(() => parseFlList(malformed, flParseContext)).toThrow(FilingFormatError);
    expect(() => parseFlList(body([]).slice(0, 30), flParseContext)).toThrow(FilingFormatError);
    expect(() => parseFlList(new Uint8Array(), flParseContext)).toThrow(FilingFormatError);
  });

  it('refuses an HTML error page', () => {
    expect(() =>
      parseFlList(
        new TextEncoder().encode('<html><body>Service Unavailable</body></html>'),
        flParseContext,
      ),
    ).toThrow(FilingFormatError);
  });

  it('a list with its header and no row is a listed empty list', () => {
    const result = parseFlList(body([]), flParseContext);
    expect(result).toMatchObject({ rows: [], errors: 0, listedEmpty: true });
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(parsed.rows);
    expect(FL_ELECTIONS_PERSONAL_COLUMNS.every((c) => FL_ELECTIONS_COLUMNS.includes(c))).toBe(true);
    const fixture = LIST.toString('utf8');
    expect(fixture).toContain('fixture@example.test');
    expect(fixture).toContain('123 Fixture St, Testville, ZZ 00000');
    const text = JSON.stringify(parsed);
    for (const value of ['123 Fixture St', '555-0100', 'fixture@example.test', 'Testville']) {
      expect(text).not.toContain(value);
    }
    // A one-row body with values the personal-data check matches, proving each column is dropped.
    let marked = recordOf('Fixture');
    for (const column of ['Addr1', 'Addr2', 'City', 'State', 'Zip', 'County']) {
      marked = withField(marked, column, '123 Fixture St, Testville, ZZ 00000');
    }
    marked = withField(marked, 'Phone', '919-555-0100');
    marked = withField(marked, 'Email', 'fixture@example.test');
    marked = withField(marked, 'VoterID', '123456789');
    marked = withField(marked, 'TrsNameLast', 'Treasurerton');
    const result = flElections.parse(body([marked]), flParseContext);
    expect(result.rows).toHaveLength(1);
    expectNoPersonalData(result.rows);
    const one = JSON.stringify(result);
    for (const value of [
      '919-555-0100',
      '123 Fixture St',
      'fixture@example.test',
      '123456789',
      'Treasurerton',
    ]) {
      expect(one).not.toContain(value);
    }
  });

  it('name parts of five rows', () => {
    expect(rowNamed('Fixture, Avery J.')?.row).toMatchObject({
      first_name: 'Avery',
      middle_name: 'J.',
      last_name: 'Fixture',
      suffix: null,
    });
    expect(rowNamed('Testrow, Casey Lee Jr.')?.row).toMatchObject({
      first_name: 'Casey',
      middle_name: 'Lee',
      last_name: 'Testrow',
    });
    expect(rowNamed('Testrow, Casey Lee Jr.')?.row.suffix).not.toBeNull();
    expect(rowNamed('Stubbins, Harper III')?.row).toMatchObject({
      first_name: 'Harper',
      middle_name: null,
      last_name: 'Stubbins',
    });
    expect(rowNamed('Stubbins, Harper III')?.row.suffix).not.toBeNull();
    expect(rowNamed('Van Sample, Oakley P')?.row).toMatchObject({
      first_name: 'Oakley',
      middle_name: 'P',
      last_name: 'Van Sample',
      suffix: null,
    });
    expect(rowNamed('Fakely, Logan "Lo"')?.row).toMatchObject({
      first_name: 'Logan',
      last_name: 'Fakely',
    });
    expect(flLastName('Draftwood Sr.')).toEqual({ last: 'Draftwood', suffix: 'Sr.' });
    expect(flLastName('Van Sample')).toEqual({ last: 'Van Sample', suffix: null });
  });

  it('every status label is mapped', () => {
    expect(parsed.statusLabels).toEqual([
      'Deceased',
      'Defeated',
      'Did Not Qualify',
      'Elected',
      'Removed',
      'Retained',
      'Transferred to Local',
      'Withdrew',
    ]);
    for (const label of parsed.statusLabels) {
      expect(FL_ELECTIONS_STATUS.has(label.toLowerCase())).toBe(true);
    }
    for (const status of FL_ELECTIONS_STATUS.values()) {
      expect(CandidacyStatusFromFilingSchema.parse(status)).toBe(status);
    }
    expect(rowNamed('Testcase, Finley')?.row.status).toBe('withdrawn'); // Deceased
    expect(rowNamed('Specimen, Jordan')?.row.status).toBe('disqualified'); // Removed
    expect(rowNamed('Dummett, Kendall M')?.row.status).toBe('withdrawn'); // Transferred to Local
    expect(rowNamed('Sampleton, Blair')?.row.status).toBe('qualified'); // Retained
    expect(rowNamed('Fixturedale, Taylor')?.row.status).toBe('qualified'); // Defeated
  });

  it('an unknown status label fails', () => {
    const pending = withField(recordOf('Fixture'), 'StatusDesc', 'Pending Review');
    const result = flElections.parse(body([pending]), flParseContext);
    expect([result.rows.length, result.errors]).toEqual([0, 1]);
    expect(result.statusLabels).toEqual(['Pending Review']);
  });

  it('every party label is listed', () => {
    expect(parsed.partyLabels).toEqual([
      'American Solidarity Party of Florida',
      'Constitution Party of Florida',
      'Florida Democratic Party',
      'Florida Forward Party',
      'Independent Party of Florida',
      'Libertarian Party of Florida',
      'No Party Affiliation (Partisan)',
      'No Party Affiliation (nonpartisan offices)',
      'Republican Party of Florida',
      'Write-In',
    ]);
    expect(parsed.partyLabels.map((label) => flParty(label))).toEqual([
      // Not aliases: the label's own words in snake case.
      'american_solidarity_party_of_florida',
      'constitution',
      'democratic',
      'florida_forward',
      'independent_party_of_florida',
      'libertarian',
      null,
      null,
      'republican',
      null,
    ]);
    expect(flParty('')).toBeNull();
    // A party code with no description: no party is read.
    expect(rowNamed('Van Sample, Oakley P')?.row.party).toBeNull();
  });

  it('a row outside the rules keeps a null hint', () => {
    expect(rowNamed('Boilerby, Sage K')?.officeHint).toBeNull();
    const school = withField(
      withField(recordOf('Fixture'), 'OfficeDesc', 'School Board Member'),
      'OfficeCode',
      'SBM',
    );
    const result = flElections.parse(body([school]), flParseContext);
    expect(result.rows[0]?.officeHint).toBeNull();
    expect(parsed.rows.filter((filing) => filing.officeHint !== null)).toHaveLength(18);
  });

  it('a multicounty office resolves to its office', () => {
    expect(rowNamed('Placeholt, Indigo T.')?.officeHint).toBe(
      'fl-chipola-river-soil-and-water-conservation-district-supervisor',
    );
    expect(rowNamed('Testcase, Finley')?.officeHint).toBe(
      'fl-florida-circuit-judge-judicial-circuit-20',
    );
    expect(rowNamed('Fakely, Logan "Lo"')?.officeHint).toBe(
      'fl-florida-state-attorney-judicial-circuit-20',
    );
  });

  it('a local office keeps a null hint', () => {
    // The list holds no county office; a county commission row built in the test is not placed.
    const county = withField(
      withField(
        withField(recordOf('Fixture'), 'OfficeDesc', 'County Commissioner'),
        'OfficeCode',
        'CCM',
      ),
      'Juris1num',
      '002',
    );
    const result = flElections.parse(body([county]), flParseContext);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.officeHint).toBeNull();
  });

  it('filing key of one row', () => {
    const row = rowNamed('Fixture, Avery J.')?.row;
    expect(
      filingKey({
        state: 'FL',
        source: 'fl-elections',
        electionDate: row?.election_date ?? '',
        officeText: row?.office_text ?? '',
        rawName: row?.name ?? '',
      }),
    ).toBe('FL|fl-elections|2026-11-03|state representative, district 53|Fixture, Avery J.');
  });

  it('the same filing twice is one row, and a copy that disagrees is counted', () => {
    const record = recordOf('Fixture');
    const same = flElections.parse(body([record, record]), flParseContext);
    expect([same.rows.length, same.errors]).toEqual([1, 0]);
    const other = withField(record, 'StatusDesc', 'Withdrew');
    const differ = flElections.parse(body([record, other]), flParseContext);
    expect([differ.rows.length, differ.errors]).toEqual([1, 1]);
  });

  it('a short row or an empty name is counted, not kept', () => {
    const short = recordOf('Fixture').slice(0, 9);
    let unnamed = withField(recordOf('Fixture'), 'NameLast', ' ');
    unnamed = withField(unnamed, 'NameFirst', '');
    unnamed = withField(unnamed, 'NameMiddle', '');
    const result = flElections.parse(body([short, unnamed]), flParseContext);
    expect([result.rows.length, result.errors]).toEqual([0, 2]);
  });

  describe('live form discovery, part combination and fetch', () => {
    const FORM_HTML = `
      <html><body><form name="CanDownload" method="post" action="extractCanList.asp">
        <select name="elecID">
          <option value="20261103-GEN">2026 General Election</option>
          <option value="20270406-S01">2027 Special Election 1</option>
          <option value="20270406-S02">2027 Special Election 2</option>
          <option value="20281107-GEN">2028 General Election</option>
          <option value="20280822-PRI">2028 Primary</option>
        </select>
      </form></body></html>`;

    afterEach(async () => {
      await removeStateDirs();
    });

    it('discovers open general and special election ids and resolves the extract form action', () => {
      expect(parseFlElectionOptions(FORM_HTML, '2026-12-25')).toEqual([
        '20270406-S01',
        '20270406-S02',
        '20281107-GEN',
      ]);
      expect(parseFlElectionOptions(FORM_HTML, '2029-01-01')).toEqual([]);
      expect(parseFlDownloadActionUrl(FORM_HTML, FL_LIST_URL)).toBe(FL_EXTRACT_URL);
      expect(parseFlDownloadActionUrl('<html><body></body></html>', FL_LIST_URL)).toBe(
        FL_EXTRACT_URL,
      );
      expect(
        parseFlDownloadActionUrl(
          '<form name="CanDownload" action="https://evil.example/steal"></form>',
          FL_LIST_URL,
        ),
      ).toBe(FL_EXTRACT_URL);
      expect(Object.fromEntries(new URLSearchParams(flDownloadFormBody('20281107-GEN')))).toEqual({
        elecID: '20281107-GEN',
        office: 'All',
        status: 'All',
        cantype: 'STA',
        FormSubmit: 'Download Candidate List',
      });
    });

    it('combines election parts and strips personal columns before storing', () => {
      const first = withField(recordOf('Fixture'), 'ElectionID', '20270406-S01');
      const second = withField(recordOf('Testcase'), 'ElectionID', '20281107-GEN');
      const combined = combineFlParts([
        {
          url: `${FL_LIST_URL}?elecID=20281107-GEN`,
          label: '20281107-GEN',
          fetchedAt: '2026-12-25T09:29:00.000Z',
          body: body([second]),
        },
        {
          url: `${FL_LIST_URL}?elecID=20270406-S01`,
          label: '20270406-S01',
          fetchedAt: '2026-12-25T09:29:00.000Z',
          body: body([first]),
        },
      ]);
      const text = new TextDecoder('utf-8').decode(combined);
      expect(text).not.toContain('fixture@example.test');
      expect(text).not.toContain('123 Fixture St');
      const result = parseFlList(combined, flParseContext);
      expect(result.errors).toBe(0);
      expect(result.rows).toHaveLength(2);
      expect(result.rows.map((r) => [r.row.election_date, r.electionKind])).toEqual([
        ['2027-04-06', 'special'],
        ['2028-11-07', 'general'],
      ]);
    });

    it('fetches open elections via POST to extractCanList.asp and stores one combined raw snapshot', async () => {
      const requested: { method: string; path: string; body: string }[] = [];
      const specialRow = withField(recordOf('Fixture'), 'ElectionID', '20270406-S01');
      const generalRow = withField(recordOf('Exampleby'), 'ElectionID', '20281107-GEN');
      const handler = (req: TransportRequest, url: URL): Scripted => {
        if (url.pathname === '/robots.txt') {
          return robotsAnswer(url);
        }
        const sent = Buffer.from(req.body ?? new Uint8Array()).toString('utf8');
        requested.push({ method: req.method, path: url.pathname, body: sent });
        if (req.method === 'GET' && url.pathname === '/candidates/downloadcanlist.asp') {
          return {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
            body: FORM_HTML,
          };
        }
        if (req.method === 'POST' && url.pathname === '/candidates/extractCanList.asp') {
          const elecId = new URLSearchParams(sent).get('elecID');
          const rows =
            elecId === '20270406-S01'
              ? [specialRow]
              : elecId === '20281107-GEN'
                ? [generalRow]
                : [];
          return {
            status: 200,
            headers: { 'content-type': 'application/tab-separated-values; charset=utf-8' },
            body: new TextDecoder('utf-8').decode(body(rows)),
          };
        }
        return { status: 404, body: 'not found' };
      };
      const bucket = createMemoryBucket();
      const { fetcher } = await makeFetcher({ handler, bucket });
      const run = createRunContext({
        env: loadEnv({
          DATA_BUCKET: 'test',
          DATA_ENDPOINT: 'https://test.invalid',
          DATA_REGION: 'us-east-1',
          DATA_ACCESS_KEY_ID: 'test',
          DATA_SECRET_ACCESS_KEY: 'test',
        }),
        now: new Date('2026-12-25T09:29:00.000Z'),
        bucket,
        fetcher,
        log: captureLogger().log,
      });
      const ctx: AdapterContext = { run, parse: flParseContext, previous: null };
      const snapshot = await fetchFlList(ctx);
      expect(snapshot.bodyKey).toBe('raw/filings/FL/2026-12-25/fl-elections/092900Z.txt');
      expect(requested.map((r) => `${r.method} ${r.path}`)).toEqual([
        'GET /candidates/downloadcanlist.asp',
        'POST /candidates/extractCanList.asp',
        'POST /candidates/extractCanList.asp',
        'POST /candidates/extractCanList.asp',
      ]);
      const stored = await bucket.getBytes(snapshot.bodyKey);
      expect(stored).not.toBeNull();
      const parsedLive = flElections.parse(stored ?? new Uint8Array(), flParseContext);
      expect(parsedLive.errors).toBe(0);
      expect(parsedLive.rows).toHaveLength(2);
      expectNoPersonalData(parsedLive.rows);
      expect(flElections).toMatchObject({
        id: 'fl-elections',
        state: 'FL',
        class: 'fragmented',
        conditional: false,
        coversLocalOffices: false,
      });
      expect(typeof flElections.combineParts).toBe('function');
    });

    it('skips an individual unpublished future election returning HTML while preserving active elections, and fails loudly if all return HTML', async () => {
      const specialRow = withField(recordOf('Fixture'), 'ElectionID', '20270406-S01');
      const capture = captureLogger();
      const bucket = createMemoryBucket();
      const { fetcher } = await makeFetcher({
        bucket,
        handler: (req, url) => {
          if (url.pathname === '/robots.txt') return robotsAnswer(url);
          if (req.method === 'GET') {
            return {
              status: 200,
              headers: { 'content-type': 'text/html; charset=utf-8' },
              body: FORM_HTML,
            };
          }
          const elecId = new URLSearchParams(
            Buffer.from(req.body ?? new Uint8Array()).toString('utf8'),
          ).get('elecID');
          if (elecId === '20270406-S01') {
            return {
              status: 200,
              headers: { 'content-type': 'application/tab-separated-values' },
              body: new TextDecoder('utf-8').decode(body([specialRow])),
            };
          }
          return {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
            body: '<html><body>No candidate list available yet</body></html>',
          };
        },
      });
      const run = createRunContext({
        env: loadEnv({
          DATA_BUCKET: 'test',
          DATA_ENDPOINT: 'https://test.invalid',
          DATA_REGION: 'us-east-1',
          DATA_ACCESS_KEY_ID: 'test',
          DATA_SECRET_ACCESS_KEY: 'test',
        }),
        now: new Date('2026-12-25T09:29:00.000Z'),
        bucket,
        fetcher,
        log: capture.log,
      });
      const snapshot = await fetchFlList({ run, parse: flParseContext, previous: null });
      const stored = await bucket.getBytes(snapshot.bodyKey);
      const parsedPartial = flElections.parse(stored ?? new Uint8Array(), flParseContext);
      expect(parsedPartial.rows).toHaveLength(1);
      expect(
        capture.lines.filter((line) => line.parsed['event'] === 'fl_elections.election_skipped'),
      ).toHaveLength(2);

      // When every election returns HTML, fail loudly.
      const brokenBucket = createMemoryBucket();
      const { fetcher: brokenFetcher } = await makeFetcher({
        bucket: brokenBucket,
        handler: (req, url) =>
          url.pathname === '/robots.txt'
            ? robotsAnswer(url)
            : {
                status: 200,
                headers: { 'content-type': 'text/html; charset=utf-8' },
                body: req.method === 'GET' ? FORM_HTML : '<html><body>Error</body></html>',
              },
      });
      const brokenRun = createRunContext({
        env: loadEnv({
          DATA_BUCKET: 'test',
          DATA_ENDPOINT: 'https://test.invalid',
          DATA_REGION: 'us-east-1',
          DATA_ACCESS_KEY_ID: 'test',
          DATA_SECRET_ACCESS_KEY: 'test',
        }),
        now: new Date('2026-12-25T09:29:00.000Z'),
        bucket: brokenBucket,
        fetcher: brokenFetcher,
        log: captureLogger().log,
      });
      await expect(
        fetchFlList({ run: brokenRun, parse: flParseContext, previous: null }),
      ).rejects.toThrow(FilingFetchError);
    });

    it('fails cleanly when the form lists no open election or returns a challenge', async () => {
      const bucket = createMemoryBucket();
      const { fetcher } = await makeFetcher({
        bucket,
        handler: (_req, url) =>
          url.pathname === '/robots.txt'
            ? robotsAnswer(url)
            : {
                status: 200,
                headers: { 'content-type': 'text/html; charset=utf-8' },
                body: '<html><select name="elecID"><option value="20241105-GEN">Past</option></select></html>',
              },
      });
      const run = createRunContext({
        env: loadEnv({
          DATA_BUCKET: 'test',
          DATA_ENDPOINT: 'https://test.invalid',
          DATA_REGION: 'us-east-1',
          DATA_ACCESS_KEY_ID: 'test',
          DATA_SECRET_ACCESS_KEY: 'test',
        }),
        now: new Date('2026-12-25T09:29:00.000Z'),
        bucket,
        fetcher,
        log: captureLogger().log,
      });
      await expect(fetchFlList({ run, parse: flParseContext, previous: null })).rejects.toThrow(
        FilingFetchError,
      );
    });
  });
});
