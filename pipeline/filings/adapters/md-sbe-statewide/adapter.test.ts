import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema, CandidacyStatusFromFilingSchema } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, FetchResult, Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { filingKey } from '../../filing-key.ts';
import { nameFormatOf } from '../../name-parts.ts';
import { FilingFormatError } from '../../types.ts';
import type { AdapterContext } from '../../types.ts';
import {
  MD_SBE_COLUMNS,
  MD_SBE_CONTACT_COLUMNS,
  MD_SBE_NAME_FORMAT,
} from '../md-sbe-common/layout.ts';
import { MD_SBE_STATUS, mdParty } from '../md-sbe-common/status-map.ts';
import { mdStatewideParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  MD_STATEWIDE_LIST,
  createMdSbeStatewide,
  mdSbeStatewide,
  parseMdStatewide,
} from './adapter.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'md-sbe-statewide-2026-11-29.csv'));
const ctx = mdStatewideParseContext;

function fixtureRecords(): string[][] {
  const records: string[][] = parseCsv(
    LIST.toString('utf8').replace(new RegExp(`^${String.fromCharCode(0xfeff)}`, 'u'), ''),
    {
      relax_column_count: true,
      relax_quotes: true,
    },
  );
  return records.slice(1);
}

function field(record: readonly string[], column: string): string {
  return record[MD_SBE_COLUMNS.indexOf(column)] ?? '';
}

function withField(record: readonly string[], column: string, value: string): string[] {
  const copy = [...record];
  copy[MD_SBE_COLUMNS.indexOf(column)] = value;
  return copy;
}

function line(fields: readonly string[]): string {
  return fields.map((value) => `"${value.replaceAll('"', '""')}"`).join(',');
}

/** A body of the file's header (with its trailing empty column) and the given records. */
function body(records: readonly (readonly string[])[]): Uint8Array {
  return new TextEncoder().encode(
    [`${line(MD_SBE_COLUMNS)},`, ...records.map(line)].map((l) => `${l}\r\n`).join(''),
  );
}

function recordOf(last: string): string[] {
  const found = fixtureRecords().find(
    (record) => field(record, 'Candidate Ballot Last Name and Suffix') === last,
  );
  if (found === undefined) {
    throw new Error('the fixture has no such row');
  }
  return found;
}

const parsed = parseMdStatewide(LIST, ctx);

function rowOf(name: string) {
  return parsed.rows.find((filing) => filing.row.name === name);
}

describe('the Maryland statewide adapter', () => {
  it('parses the saved list', () => {
    expect(parsed.rows).toHaveLength(18);
    expect(parsed.errors).toBe(0);
    // One candidate's withdrawn write-in and failed petition for one seat are one filing.
    expect(parsed.withheld).toBe(1);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.election_date).toBe('2026-11-03');
      expect(filing.electionKind).toBe('general');
      expect(filing.row.source_url).toBe(MD_STATEWIDE_LIST.pageUrl);
    }
  });

  it('reads the row fields from their columns', () => {
    expect(rowOf('Ashley Nieves')?.row).toMatchObject({
      office_text: 'House of Delegates, Legislative District 3',
      district_text: 'Legislative District 3',
      jurisdiction_text: null,
      party: 'republican',
      filed_on: '2026-02-20',
      status: 'withdrawn',
    });
    expect(rowOf('Sonya Dunn')?.row).toMatchObject({
      office_text: 'Comptroller',
      district_text: null,
      jurisdiction_text: null,
      party: 'republican',
      filed_on: '2026-02-19',
      status: 'filed',
    });
    // A circuit court contest is named by its circuit; the row's county is the candidate's.
    expect(rowOf('Joseph C. Ruddy, III')?.row).toMatchObject({
      office_text: "Judge of the Circuit Court, Judicial Circuit 7, Prince George's County",
      district_text: 'Judicial Circuit 7',
      jurisdiction_text: "Prince George's County",
      party: null,
    });
  });

  it("a ticket's running mate is a row of the office cell's second office", () => {
    const mate = rowOf('Aruna Miller');
    expect(mate?.row).toMatchObject({
      office_text: 'Lt. Governor',
      party: 'democratic',
      status: 'filed',
      filed_on: '2026-02-22',
    });
    expect(mate?.officeHint).toBe('md-lieutenant-governor-of-maryland');
    expect(rowOf('Wes Moore')?.officeHint).toBe('md-governor-of-maryland');
    // A related candidate of an office cell that names one office is withheld, not invented.
    const related = withField(
      withField(recordOf('Dunn'), 'Has Related Candidate', 'Yes'),
      'Related Candidate Last Name and Suffix',
      'Fixture',
    );
    const result = parseMdStatewide(body([related]), ctx);
    expect([result.rows.length, result.errors, result.withheld]).toEqual([1, 0, 1]);
  });

  it('refuses a changed header', () => {
    const malformed = readFileSync(join(FIXTURES, 'md-sbe-statewide-malformed.csv'));
    expect(() => parseMdStatewide(malformed, ctx)).toThrow(FilingFormatError);
    expect(() => parseMdStatewide(body([]).slice(0, 40), ctx)).toThrow(FilingFormatError);
  });

  it('refuses an HTML error page', () => {
    expect(() =>
      parseMdStatewide(
        new TextEncoder().encode('<html><body>404: Page Not Found</body></html>'),
        ctx,
      ),
    ).toThrow(FilingFormatError);
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(parsed.rows);
    expect(MD_SBE_CONTACT_COLUMNS).toContain('Campaign Mailing Address');
    expect(MD_SBE_CONTACT_COLUMNS).toContain('Public Phone');
    expect(MD_SBE_CONTACT_COLUMNS).toContain('Related Candidate Email');
    const fixture = LIST.toString('utf8');
    expect(fixture).toContain('fixture@example.test');
    const text = JSON.stringify(parsed);
    for (const value of ['123 Fixture St', '555-0100', 'fixture@example.test', 'Testville']) {
      expect(text).not.toContain(value);
    }
    // A one-row body with a phone the personal-data check matches, proving the columns are dropped.
    let marked = withField(recordOf('Moore'), 'Public Phone', '919-555-0100');
    for (const column of [
      'Campaign Mailing Address',
      'Related Candidate Campaign Mailing Address',
    ]) {
      marked = withField(marked, column, '123 Fixture St, Testville, ZZ 00000');
    }
    for (const column of ['Email', 'Related Candidate Email']) {
      marked = withField(marked, column, 'fixture@example.test');
    }
    const result = mdSbeStatewide.parse(body([marked]), ctx);
    expect(result.rows).toHaveLength(2);
    expectNoPersonalData(result.rows);
    const one = JSON.stringify(result);
    for (const value of ['919-555-0100', '123 Fixture St', 'Testville', 'fixture@example.test']) {
      expect(one).not.toContain(value);
    }
  });

  it('name parts of five rows', () => {
    expect(rowOf('James B. Rutledge, III')?.row).toMatchObject({
      first_name: 'James',
      middle_name: 'B.',
      last_name: 'Rutledge',
    });
    expect(rowOf('James B. Rutledge, III')?.row.suffix).not.toBeNull();
    expect(rowOf('Mildred Marie Hall')?.row).toMatchObject({
      first_name: 'Mildred',
      middle_name: 'Marie',
      last_name: 'Hall',
      suffix: null,
    });
    expect(rowOf('Thomas R. Tompsett, Jr.')?.row).toMatchObject({
      first_name: 'Thomas',
      middle_name: 'R.',
      last_name: 'Tompsett',
    });
    expect(rowOf('John "Johnny O" Olszewski, Jr.')?.row).toMatchObject({
      first_name: 'John',
      last_name: 'Olszewski',
    });
    expect(rowOf('Wes Moore')?.row).toMatchObject({
      first_name: 'Wes',
      middle_name: null,
      last_name: 'Moore',
      suffix: null,
    });
    expect(nameFormatOf(parsed.rows.map((filing) => filing.row.name))).toBe(MD_SBE_NAME_FORMAT);
  });

  it('every status label is mapped', () => {
    expect(parsed.statusLabels).toEqual([
      'Active',
      'Declined',
      'Failed to Submit Required Number of Signatures',
      'Withdrawn',
    ]);
    for (const label of parsed.statusLabels) {
      expect(CandidacyStatusFromFilingSchema.parse(MD_SBE_STATUS.get(label.toLowerCase()))).toBe(
        MD_SBE_STATUS.get(label.toLowerCase()),
      );
    }
    expect(rowOf('Sean Flaherty')?.row.status).toBe('withdrawn');
    expect(rowOf('Brett Shepherd')?.row.status).toBe('disqualified');
    expect(rowOf('Timothy McGarrahan')?.row.status).toBe('withdrawn');
    expect(parsed.rows.some((filing) => ['won', 'lost'].includes(filing.row.status))).toBe(false);
  });

  it('an unknown status label fails', () => {
    const certified = withField(recordOf('Dunn'), 'Candidate Status', 'Certified - 08/30/2026');
    const result = mdSbeStatewide.parse(body([certified]), ctx);
    expect([result.rows.length, result.errors]).toEqual([0, 1]);
    expect(result.statusLabels).toEqual(['Certified']);
  });

  it('every party label is listed', () => {
    expect(parsed.partyLabels).toEqual([
      'Democratic',
      'Green',
      'Judicial',
      'Other Candidates',
      'Republican',
      'Unaffiliated',
      'Working Class Party',
    ]);
    expect(parsed.partyLabels.map((label) => mdParty(label))).toEqual([
      'democratic',
      'green',
      null,
      null,
      'republican',
      'independent',
      // Not an alias: the label's own words less "party", in snake case.
      'working_class',
    ]);
    expect(rowOf('Mildred Marie Hall')?.row.party).toBeNull();
  });

  it('a row outside the rules keeps a null hint', () => {
    const outside = withField(recordOf('Dunn'), 'Office Name', 'Clerk of the Court of Appeals');
    const result = mdSbeStatewide.parse(body([outside]), ctx);
    expect(result.rows[0]?.officeHint).toBeNull();
    expect(rowOf('Sean Flaherty')?.officeHint).toBe('md-maryland-state-legislative-subdistrict-2b');
    expect(rowOf('Ashley Nieves')?.officeHint).toBe('md-maryland-state-legislative-district-3');
    expect(parsed.rows.filter((filing) => filing.officeHint !== null)).toHaveLength(18);
  });

  it('filing key of one row', () => {
    const row = rowOf('Sean Flaherty')?.row;
    expect(
      filingKey({
        state: 'MD',
        source: 'md-sbe-statewide',
        electionDate: row?.election_date ?? '',
        officeText: row?.office_text ?? '',
        rawName: row?.name ?? '',
      }),
    ).toBe(
      'MD|md-sbe-statewide|2026-11-03|house of delegates, legislative district 2b|Sean Flaherty',
    );
  });

  it("one person's several candidacies for one office are one filing, the standing one kept", () => {
    const [withdrawn, failed] = fixtureRecords().filter(
      (record) => field(record, 'Candidate Ballot Last Name and Suffix') === 'Burruss',
    );
    expect(withdrawn).toBeDefined();
    expect(failed).toBeDefined();
    const kept = parsed.rows.filter((filing) => filing.row.name === 'Jonathan Burruss');
    expect(kept).toHaveLength(1);
    // Neither stands, so the later filing wins.
    expect(kept[0]?.row.status).toBe('disqualified');
    // An active write-in stands over a failed petition, in either order.
    const active = withField(failed ?? [], 'Candidate Status', 'Active');
    for (const order of [
      [failed ?? [], active],
      [active, failed ?? []],
    ]) {
      const result = mdSbeStatewide.parse(body(order), ctx);
      expect([result.rows.length, result.withheld, result.rows[0]?.row.status]).toEqual([
        1,
        1,
        'filed',
      ]);
    }
    // Two standing copies that disagree are counted, never chosen.
    const twice = mdSbeStatewide.parse(
      body([active, withField(active, 'Filing Type and Date', 'Write-In - 09/01/2026')]),
      ctx,
    );
    expect([twice.rows.length, twice.errors]).toEqual([1, 1]);
  });

  it('a short row or an empty name is counted, not kept', () => {
    const short = recordOf('Dunn').slice(0, 6);
    const unnamed = withField(recordOf('Dunn'), 'Candidate Ballot Last Name and Suffix', ' ');
    const result = mdSbeStatewide.parse(body([short, unnamed]), ctx);
    expect([result.rows.length, result.errors]).toEqual([0, 2]);
  });

  it('the election is the one the file name names, from the context', () => {
    // The context's 2026 generals are in May (municipal) and November; the list's is November's.
    expect(ctx.elections.some((election) => election.date === '2026-05-04')).toBe(true);
    const noElections = { ...ctx, elections: [] };
    const result = mdSbeStatewide.parse(body([recordOf('Dunn')]), noElections);
    expect([result.rows.length, result.errors]).toEqual([0, 1]);
  });

  describe('fetch', () => {
    type Call = { req: FetchRequest; key: string };

    function fakeFetcher(answer: FetchResult): {
      fetcher: Fetcher;
      calls: Call[];
      bucket: ReturnType<typeof memoryBucket>;
    } {
      const bucket = memoryBucket();
      const calls: Call[] = [];
      const fetcher: Fetcher = {
        fetch() {
          return Promise.reject(new Error('the list is never fetched through the cache'));
        },
        async download(req, key) {
          calls.push({ req, key });
          if (answer.kind === 'ok') {
            await bucket.putBytes(key, LIST, 'text/csv');
          }
          return answer;
        },
        stream() {
          return Promise.reject(new Error('stream is not used'));
        },
      };
      return { fetcher, calls, bucket };
    }

    function adapterContext(bucket: ReturnType<typeof memoryBucket>): AdapterContext {
      return {
        run: filingsRunContext({ bucket, now: '2026-12-01T10:29:00.000Z' }),
        parse: ctx,
        previous: {
          url: MD_STATEWIDE_LIST.csvUrl,
          rawKey: 'raw/filings/MD/2026-11-29/md-sbe-statewide/174429Z.csv',
          sha256: 'c'.repeat(64),
          etag: '"fixture-etag-1"',
          lastModified: 'Fri, 16 Oct 2026 22:00:16 GMT',
          fetchedAt: '2026-11-29T17:44:29.811Z',
        },
      };
    }

    it('downloads the file with the previous validators and stores it', async () => {
      const { fetcher, calls, bucket } = fakeFetcher({
        kind: 'ok',
        finalUrl: MD_STATEWIDE_LIST.csvUrl,
        status: 200,
        contentType: 'text/csv',
        etag: '"fixture-etag-2"',
        lastModified: 'Mon, 30 Nov 2026 12:00:00 GMT',
        sha256: 'b'.repeat(64),
        bytes: LIST.length,
        cacheKey: 'unused',
      });
      const snapshot = await createMdSbeStatewide({ fetcher }).fetch(adapterContext(bucket));
      expect(calls).toHaveLength(1);
      expect(calls[0]?.req).toMatchObject({
        url: MD_STATEWIDE_LIST.csvUrl,
        class: 'adapter',
        state: 'MD',
        purpose: 'snapshot:md-sbe-statewide',
        conditional: { etag: '"fixture-etag-1"', lastModified: 'Fri, 16 Oct 2026 22:00:16 GMT' },
      });
      expect(snapshot).toMatchObject({
        bodyKey: 'raw/filings/MD/2026-12-01/md-sbe-statewide/102900Z.csv',
        url: MD_STATEWIDE_LIST.csvUrl,
        etag: '"fixture-etag-2"',
      });
      expect(bucket.keys()).toContain('raw/filings/MD/2026-12-01/md-sbe-statewide/102900Z.json');
    });

    it('returns null when the file is not modified', async () => {
      const { fetcher, bucket } = fakeFetcher({
        kind: 'not_modified',
        finalUrl: MD_STATEWIDE_LIST.csvUrl,
      });
      expect(await createMdSbeStatewide({ fetcher }).fetch(adapterContext(bucket))).toBeNull();
      expect(bucket.keys().filter((key) => key.startsWith('raw/'))).toEqual([]);
    });

    it("fetch maps the fetch layer's refusals", async () => {
      const answers: [FetchResult, string][] = [
        [{ kind: 'disallowed', reason: 'blocked_host' }, 'disallowed'],
        [{ kind: 'challenge', status: 403 }, 'challenge'],
        [{ kind: 'error', status: 500, reason: 'http_status' }, 'fetch_failed'],
      ];
      for (const [answer, reason] of answers) {
        const { fetcher, bucket } = fakeFetcher(answer);
        await expect(
          createMdSbeStatewide({ fetcher }).fetch(adapterContext(bucket)),
        ).rejects.toMatchObject({ name: 'FilingFetchError', reason });
      }
    });

    it("the registered adapter uses the run's fetcher", async () => {
      const { fetcher, calls, bucket } = fakeFetcher({
        kind: 'not_modified',
        finalUrl: MD_STATEWIDE_LIST.csvUrl,
      });
      const base = adapterContext(bucket);
      expect(await mdSbeStatewide.fetch({ ...base, run: { ...base.run, fetcher } })).toBeNull();
      expect(calls).toHaveLength(1);
    });
  });

  it('declares the source', () => {
    expect(mdSbeStatewide).toMatchObject({
      id: 'md-sbe-statewide',
      state: 'MD',
      class: 'single_file',
      conditional: true,
      coversLocalOffices: false,
    });
    expect(MD_STATEWIDE_LIST.csvUrl).toBe(
      'https://elections.maryland.gov/elections/2026/general_candidates/2026_GG_statewide_candidatelist.csv',
    );
  });
});
