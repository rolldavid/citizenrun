import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, FetchResult, Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { filingKey } from '../../filing-key.ts';
import { FilingFormatError } from '../../types.ts';
import type { AdapterContext } from '../../types.ts';
import { MD_SBE_COLUMNS } from '../md-sbe-common/layout.ts';
import { MD_SBE_STATUS, mdParty } from '../md-sbe-common/status-map.ts';
import { mdLocalParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { MD_LOCAL_LIST, createMdSbeLocal, mdSbeLocal, parseMdLocal } from './adapter.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'md-sbe-local-2026-11-29.csv'));
const ctx = mdLocalParseContext;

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

const parsed = parseMdLocal(LIST, ctx);

function rowOf(name: string) {
  return parsed.rows.find((filing) => filing.row.name === name);
}

describe('the Maryland local adapter', () => {
  it('parses the saved list', () => {
    expect(parsed.rows).toHaveLength(19);
    expect(parsed.errors).toBe(0);
    // One candidate's failed petition and write-in for one office are one filing.
    expect(parsed.withheld).toBe(1);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.election_date).toBe('2026-11-03');
      expect(filing.electionKind).toBe('general');
      expect(filing.row.source_url).toBe(MD_LOCAL_LIST.pageUrl);
      expect(filing.row.jurisdiction_text).not.toBeNull();
    }
  });

  it('reads the row fields from their columns', () => {
    // A county contest: the county from the contest cell.
    expect(rowOf('Christy Kelly')?.row).toMatchObject({
      office_text: "Treasurer, Saint Mary's County",
      district_text: null,
      jurisdiction_text: "Saint Mary's County",
      party: 'republican',
      filed_on: '2025-09-18',
      status: 'filed',
    });
    // A district contest: the district from the contest cell, the county the candidate's.
    expect(rowOf('Artiium Arbyummi')?.row).toMatchObject({
      office_text: 'County Commissioner, Commissioner District 4, Charles County',
      district_text: 'Commissioner District 4',
      jurisdiction_text: 'Charles County',
      party: 'green',
      filed_on: '2026-07-06',
    });
    expect(rowOf('Ashley Ash Esposito')?.row).toMatchObject({
      office_text: 'Board of Education At Large, Baltimore City',
      jurisdiction_text: 'Baltimore City',
      party: null,
    });
  });

  it('refuses a changed header', () => {
    const malformed = readFileSync(join(FIXTURES, 'md-sbe-local-malformed.csv'));
    expect(() => parseMdLocal(malformed, ctx)).toThrow(FilingFormatError);
    expect(() => parseMdLocal(body([]).slice(0, 40), ctx)).toThrow(FilingFormatError);
  });

  it('refuses an HTML error page', () => {
    expect(() =>
      parseMdLocal(new TextEncoder().encode('<!DOCTYPE html><html><body>Error</body></html>'), ctx),
    ).toThrow(FilingFormatError);
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(parsed.rows);
    const text = JSON.stringify(parsed);
    for (const value of ['123 Fixture St', '555-0100', 'fixture@example.test', 'Testville']) {
      expect(text).not.toContain(value);
    }
    let marked = withField(recordOf('Kelly'), 'Public Phone', '919-555-0100');
    marked = withField(marked, 'Campaign Mailing Address', '123 Fixture St, Testville, ZZ 00000');
    marked = withField(marked, 'Email', 'fixture@example.test');
    const result = mdSbeLocal.parse(body([marked]), ctx);
    expect(result.rows).toHaveLength(1);
    expectNoPersonalData(result.rows);
    const one = JSON.stringify(result);
    for (const value of ['919-555-0100', '123 Fixture St', 'Testville', 'fixture@example.test']) {
      expect(one).not.toContain(value);
    }
  });

  it('name parts of five rows', () => {
    expect(rowOf('James Leo Furstenberg, III')?.row).toMatchObject({
      first_name: 'James',
      middle_name: 'Leo',
      last_name: 'Furstenberg',
    });
    expect(rowOf('James Leo Furstenberg, III')?.row.suffix).not.toBeNull();
    expect(rowOf('Charles M. Coles, Jr.')?.row).toMatchObject({
      first_name: 'Charles',
      middle_name: 'M.',
      last_name: 'Coles',
    });
    expect(rowOf('Lisa A. Mack')?.row).toMatchObject({
      first_name: 'Lisa',
      middle_name: 'A.',
      last_name: 'Mack',
      suffix: null,
    });
    expect(rowOf('Shadé D. Bowman')?.row).toMatchObject({
      first_name: 'Shadé',
      last_name: 'Bowman',
    });
    expect(rowOf('Tom Jarboe')?.row).toMatchObject({
      first_name: 'Tom',
      middle_name: null,
      last_name: 'Jarboe',
      suffix: null,
    });
  });

  it('every status label is mapped', () => {
    expect(parsed.statusLabels).toEqual([
      'Active',
      'Deceased',
      'Declined',
      'Disqualified',
      'Failed to Submit Required Number of Signatures',
      'Withdrawn',
    ]);
    for (const label of parsed.statusLabels) {
      expect(MD_SBE_STATUS.has(label.toLowerCase())).toBe(true);
    }
    expect(rowOf('Tom Jarboe')?.row.status).toBe('withdrawn');
    expect(rowOf('Krystal R. Smith')?.row.status).toBe('disqualified');
    expect(rowOf('Charles M. Coles, Jr.')?.row.status).toBe('withdrawn');
    expect(rowOf('Alorah D. Vantassell')?.row.status).toBe('withdrawn');
  });

  it('an unknown status label fails', () => {
    const removed = withField(recordOf('Kelly'), 'Candidate Status', 'Removed - 09/30/2026');
    const result = mdSbeLocal.parse(body([removed]), ctx);
    expect([result.rows.length, result.errors]).toEqual([0, 1]);
  });

  it('every party label is listed', () => {
    expect(parsed.partyLabels).toEqual([
      'Democratic',
      'Green',
      'Non-Partisan',
      'Other Candidates',
      'Republican',
      'Unaffiliated',
    ]);
    expect(parsed.partyLabels.map((label) => mdParty(label))).toEqual([
      'democratic',
      'green',
      null,
      null,
      'republican',
      'independent',
    ]);
  });

  it('a row outside the rules keeps a null hint', () => {
    const outside = withField(recordOf('Kelly'), 'Office Name', 'Surveyor');
    expect(mdSbeLocal.parse(body([outside]), ctx).rows[0]?.officeHint).toBeNull();
    // Cumberland's mayor has no office in the context, and its council is a placeholder.
    expect(rowOf('Raymond Morriss')?.officeHint).toBeNull();
    expect(rowOf('James Leo Furstenberg, III')?.officeHint).toBeNull();
    expect(rowOf('Christy Kelly')?.officeHint).toBe('md-st-mary-s-county-treasurer');
    expect(parsed.rows.filter((filing) => filing.officeHint !== null)).toHaveLength(17);
  });

  it('filing key of one row', () => {
    const row = rowOf('Artiium Arbyummi')?.row;
    expect(
      filingKey({
        state: 'MD',
        source: 'md-sbe-local',
        electionDate: row?.election_date ?? '',
        officeText: row?.office_text ?? '',
        rawName: row?.name ?? '',
      }),
    ).toBe(
      'MD|md-sbe-local|2026-11-03|county commissioner, commissioner district 4, charles county|Artiium Arbyummi',
    );
  });

  it("an active write-in stands over the same candidate's failed petition", () => {
    const daniels = parsed.rows.filter((filing) => filing.row.name === 'Rob Daniels');
    expect(daniels).toHaveLength(1);
    expect(daniels[0]?.row.status).toBe('filed');
  });

  describe('fetch', () => {
    function fakeFetcher(answer: FetchResult): {
      fetcher: Fetcher;
      calls: FetchRequest[];
      bucket: ReturnType<typeof memoryBucket>;
    } {
      const bucket = memoryBucket();
      const calls: FetchRequest[] = [];
      const fetcher: Fetcher = {
        fetch() {
          return Promise.reject(new Error('the list is never fetched through the cache'));
        },
        async download(req, key) {
          calls.push(req);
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
        // A previous copy of another file: no validators are sent.
        previous: {
          url: 'https://elections.maryland.gov/elections/2026/Primary_candidates/2026_GP_all_counties_candidatelist.csv',
          rawKey: 'raw/filings/MD/2026-06-01/md-sbe-local/120000Z.csv',
          sha256: 'c'.repeat(64),
          etag: '"fixture-etag-1"',
          lastModified: null,
          fetchedAt: '2026-06-01T12:00:00.000Z',
        },
      };
    }

    it("downloads a new election's file whole and stores it", async () => {
      const { fetcher, calls, bucket } = fakeFetcher({
        kind: 'ok',
        finalUrl: MD_LOCAL_LIST.csvUrl,
        status: 200,
        contentType: 'text/csv',
        etag: null,
        lastModified: null,
        sha256: 'b'.repeat(64),
        bytes: LIST.length,
        cacheKey: 'unused',
      });
      const snapshot = await createMdSbeLocal({ fetcher }).fetch(adapterContext(bucket));
      expect(calls[0]).toMatchObject({
        url: MD_LOCAL_LIST.csvUrl,
        purpose: 'snapshot:md-sbe-local',
      });
      expect(calls[0]?.conditional).toBeUndefined();
      expect(snapshot?.bodyKey).toBe('raw/filings/MD/2026-12-01/md-sbe-local/102900Z.csv');
    });

    it("fetch maps the fetch layer's refusals", async () => {
      const answers: [FetchResult, string][] = [
        [{ kind: 'disallowed', reason: 'daily_cap' }, 'disallowed'],
        [{ kind: 'challenge', status: 503 }, 'challenge'],
        [{ kind: 'error', status: null, reason: 'network' }, 'fetch_failed'],
      ];
      for (const [answer, reason] of answers) {
        const { fetcher, bucket } = fakeFetcher(answer);
        await expect(
          createMdSbeLocal({ fetcher }).fetch(adapterContext(bucket)),
        ).rejects.toMatchObject({ name: 'FilingFetchError', reason });
      }
    });
  });

  it('declares the source', () => {
    expect(mdSbeLocal).toMatchObject({
      id: 'md-sbe-local',
      state: 'MD',
      class: 'single_file',
      conditional: true,
      coversLocalOffices: true,
    });
    expect(MD_LOCAL_LIST.csvUrl).toBe(
      'https://elections.maryland.gov/elections/2026/general_candidates/2026_GG_all_counties_candidatelist.csv',
    );
  });
});
