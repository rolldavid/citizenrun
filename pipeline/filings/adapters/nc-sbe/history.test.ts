import { AllowedFilingRowSchema, nameKey } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, FetchResult, Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext } from '../../types.ts';
import { ncParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { NC_COLUMNS, NC_COLUMNS_BEFORE_2022, NC_CONTACT_COLUMNS } from './adapter.ts';
import {
  NC_HISTORY_SOURCE_ID,
  NC_HISTORY_YEARS,
  NC_TERM_HISTORY_YEARS,
  combineNcHistoryParts,
  createNcSbeHistory,
  extractNcContestTerms,
  ncListUrl,
  parseNcHistory,
} from './history.ts';

const URL_2018 = ncListUrl(2018);
const URL_2020 = ncListUrl(2020);
const URL_2022 = ncListUrl(2022);

/** Made-up rows, contact cells filled with fixture values, in the given layout. */
function csv(layout: readonly string[], rows: readonly Readonly<Record<string, string>>[]): string {
  const contact: Readonly<Record<string, string>> = {
    street_address: '123 Fixture St',
    city: 'Testville',
    state: 'ZZ',
    zip_code: '00000',
    phone: '555-0100',
    office_phone: '555-0100',
    business_phone: '555-0100',
    email: 'fixture@example.test',
  };
  const line = (values: readonly string[]): string =>
    values.map((value) => `"${value.replaceAll('"', '""')}"`).join(',');
  return [
    line(layout),
    ...rows.map((row) => line(layout.map((column) => row[column] ?? contact[column] ?? ''))),
  ].join('\r\n');
}

const ROWS_2020: readonly Readonly<Record<string, string>>[] = [
  {
    election_dt: '03/03/2020',
    county_name: 'DURHAM',
    contest_name: 'US HOUSE OF REPRESENTATIVES DISTRICT 04',
    name_on_ballot: 'Alpha B. Fixture',
    candidacy_dt: '12/04/2019',
    party_contest: 'DEM',
    party_candidate: 'DEM',
    is_partisan: 'TRUE',
    vote_for: '1',
    term: '2',
  },
  {
    election_dt: '11/03/2020',
    county_name: 'DURHAM',
    contest_name: 'DURHAM COUNTY SHERIFF',
    name_on_ballot: 'Charlie D. Fixture, Jr.',
    candidacy_dt: '12/20/2019',
    party_contest: '',
    party_candidate: 'REP',
    is_partisan: 'TRUE',
    vote_for: '1',
    term: '4',
  },
  {
    election_dt: '11/03/2020',
    county_name: 'WAKE',
    contest_name: 'NC STATE SENATE DISTRICT 23',
    name_on_ballot: 'Echo Fixture',
    candidacy_dt: '12/02/2019',
    party_contest: '',
    party_candidate: 'UNA',
    is_partisan: 'TRUE',
    vote_for: '1',
    term: '2',
  },
];

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function body(parts: readonly { url: string; text: string }[]): Uint8Array {
  return combineNcHistoryParts(
    parts.map((part) => ({
      url: part.url,
      label: null,
      fetchedAt: '2026-12-14T00:00:00.000Z',
      body: bytes(part.text),
    })),
  );
}

describe('North Carolina’s past candidate files', () => {
  const list2020 = csv(NC_COLUMNS_BEFORE_2022, ROWS_2020);
  const parsed = parseNcHistory(body([{ url: URL_2020, text: list2020 }]), ncParseContext);

  it('the 2020 list gives one candidacy per row, with the file as its source', () => {
    expect(NC_COLUMNS_BEFORE_2022).not.toContain('email');
    expect(NC_COLUMNS_BEFORE_2022).toHaveLength(NC_COLUMNS.length - 1);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(ROWS_2020.length);
    expect(parsed.rows.map((row) => row.row.election_date)).toEqual([
      '2020-03-03',
      '2020-11-03',
      '2020-11-03',
    ]);
    for (const row of parsed.rows) {
      expect(AllowedFilingRowSchema.parse(row.row)).toEqual(row.row);
      expect(row.row.source_url).toBe(URL_2020);
    }
    expect(parsed.partyLabels).toEqual(['DEM', 'REP', 'UNA']);
  });

  it('its names go through the name key', () => {
    const keys = parsed.rows.map((row) => nameKey(row.row.first_name, row.row.last_name));
    expect(keys).toEqual([
      nameKey('Alpha', 'Fixture'),
      nameKey('Charlie', 'Fixture'),
      nameKey('Echo', 'Fixture'),
    ]);
    expect(keys.every((key) => key !== null)).toBe(true);
    expect(parsed.rows[1]?.row).toMatchObject({ middle_name: 'D.', suffix: 'jr' });
  });

  it('keeps no contact cell', () => {
    expectNoPersonalData(parsed.rows);
    const text = JSON.stringify(parsed.rows);
    for (const value of ['123 Fixture St', 'Testville', '555-0100']) {
      expect(text).not.toContain(value);
    }
    expect(NC_CONTACT_COLUMNS).toContain('email');
  });

  it('reads the 2018 layout and the 2022 one in one body', () => {
    const result = parseNcHistory(
      body([
        {
          url: URL_2018,
          text: csv(NC_COLUMNS_BEFORE_2022, [{ ...ROWS_2020[2], election_dt: '11/06/2018' }]),
        },
        { url: URL_2022, text: csv(NC_COLUMNS, [{ ...ROWS_2020[2], election_dt: '11/08/2022' }]) },
      ]),
      ncParseContext,
    );
    expect(result.rows.map((row) => [row.row.election_date, row.row.source_url])).toEqual([
      ['2018-11-06', URL_2018],
      ['2022-11-08', URL_2022],
    ]);
  });

  it('a file whose header is neither layout fails the body', () => {
    expect(() =>
      parseNcHistory(body([{ url: URL_2020, text: 'a,b\r\n1,2' }]), ncParseContext),
    ).toThrow(FilingFormatError);
    expect(() => parseNcHistory(bytes(list2020), ncParseContext)).toThrow(FilingFormatError);
  });

  it('refuses a part that is not a candidate file of the State Board', () => {
    expect(() => body([{ url: 'https://example.test/list.csv', text: list2020 }])).toThrow(
      FilingFormatError,
    );
  });

  it('extracts deduplicated contest term metadata without reading names or contact columns', () => {
    const raw = body([
      {
        url: URL_2020,
        text: csv(NC_COLUMNS_BEFORE_2022, [
          {
            election_dt: '11/03/2020',
            county_name: 'WAKE',
            contest_name: 'TOWN OF CARY TOWN COUNCIL AT-LARGE',
            name_on_ballot: 'Alpha Fixture',
            is_unexpired: 'FALSE',
            has_primary: 'FALSE',
            is_partisan: 'FALSE',
            vote_for: '1',
            term: '4',
          },
          {
            election_dt: '11/03/2020',
            county_name: 'WAKE',
            contest_name: 'TOWN OF CARY TOWN COUNCIL AT-LARGE',
            name_on_ballot: 'Beta Fixture',
            is_unexpired: 'FALSE',
            has_primary: 'FALSE',
            is_partisan: 'FALSE',
            vote_for: '1',
            term: '4',
          },
        ]),
      },
      {
        url: URL_2022,
        text: csv(NC_COLUMNS, [
          {
            election_dt: '11/08/2022',
            county_name: 'WAKE',
            contest_name: 'TOWN OF CARY TOWN COUNCIL DISTRICT A (UNEXPIRED)',
            name_on_ballot: 'Gamma Fixture',
            is_unexpired: 'FALSE',
            has_primary: 'FALSE',
            is_partisan: 'FALSE',
            vote_for: '1',
            term: '2',
          },
        ]),
      },
    ]);
    const extracted = extractNcContestTerms(raw);
    expect(NC_TERM_HISTORY_YEARS).toEqual([2020, 2021, 2022, 2023, 2024, 2025, 2026]);
    expect(extracted).toEqual([
      {
        year: 2020,
        electionDate: '2020-11-03',
        countyName: 'WAKE',
        contestName: 'TOWN OF CARY TOWN COUNCIL AT-LARGE',
        isUnexpired: false,
        hasPrimary: false,
        isPartisan: false,
        voteFor: 1,
        termYears: 4,
        sourceUrl: URL_2020,
      },
      {
        year: 2022,
        electionDate: '2022-11-08',
        countyName: 'WAKE',
        contestName: 'TOWN OF CARY TOWN COUNCIL DISTRICT A (UNEXPIRED)',
        isUnexpired: true,
        hasPrimary: false,
        isPartisan: false,
        voteFor: 1,
        termYears: 2,
        sourceUrl: URL_2022,
      },
    ]);
    const serialized = JSON.stringify(extracted);
    for (const forbidden of ['Alpha Fixture', 'Beta Fixture', '123 Fixture St', '555-0100']) {
      expect(serialized).not.toContain(forbidden);
    }
  });
});

describe('the past candidate files fetch', () => {
  function fetcherFor(missing: ReadonlySet<number>): {
    fetcher: Fetcher;
    requests: FetchRequest[];
  } {
    const requests: FetchRequest[] = [];
    const fetcher: Fetcher = {
      fetch() {
        return Promise.reject(new Error('the history fetch reads no page'));
      },
      stream() {
        return Promise.reject(new Error('the history fetch streams nothing'));
      },
      async download(req, key) {
        requests.push(req);
        const year = Number(/Elections\/(\d{4})\//u.exec(req.url)?.[1]);
        if (missing.has(year)) {
          return {
            kind: 'error',
            status: 404,
            reason: 'http_status',
            finalUrl: req.url,
          } as FetchResult;
        }
        const layout = year < 2022 ? NC_COLUMNS_BEFORE_2022 : NC_COLUMNS;
        const text = bytes(
          csv(layout, [{ ...ROWS_2020[2], election_dt: `11/01/${String(year)}` }]),
        );
        await bucket.putBytes(key, text, 'text/csv');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'text/csv',
          etag: null,
          lastModified: null,
          sha256: 'c'.repeat(64),
          bytes: text.length,
          cacheKey: 'unused',
        };
      },
    };
    return { fetcher, requests };
  }

  const bucket = memoryBucket();

  function context(): AdapterContext {
    return {
      run: filingsRunContext({ bucket, now: '2026-12-14T08:00:00.000Z' }),
      parse: ncParseContext,
      previous: null,
    };
  }

  it('downloads each past year into raw/filings/ and combines them, a missing year left out', async () => {
    const { fetcher, requests } = fetcherFor(new Set([2024]));
    const adapter = createNcSbeHistory({ fetcher });
    const snapshot = await adapter.fetch(context());
    expect(requests.map((req) => req.url)).toEqual(NC_HISTORY_YEARS.map(ncListUrl));
    expect(requests.every((req) => req.purpose === `snapshot:${NC_HISTORY_SOURCE_ID}`)).toBe(true);
    expect(snapshot?.bodyKey.startsWith(`raw/filings/NC/2026-12-14/${NC_HISTORY_SOURCE_ID}/`)).toBe(
      true,
    );
    const stored = await bucket.getBytes(snapshot?.bodyKey ?? '');
    const rows = adapter.parse(stored ?? new Uint8Array(), ncParseContext).rows;
    expect(rows.map((row) => row.row.election_date)).toEqual([
      '2018-11-01',
      '2019-11-01',
      '2020-11-01',
      '2021-11-01',
      '2022-11-01',
      '2023-11-01',
      '2025-11-01',
    ]);
  });

  it('fails the source when no year can be read', async () => {
    const { fetcher } = fetcherFor(new Set(NC_HISTORY_YEARS));
    await expect(createNcSbeHistory({ fetcher }).fetch(context())).rejects.toBeInstanceOf(
      FilingFetchError,
    );
  });
});
