import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, FetchResult, Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { filingParty } from '../../status-map.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, PreviousSnapshot } from '../../types.ts';
import { waFinanceParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  WA_FINANCE_COLUMNS,
  WA_FINANCE_CONTACT_COLUMNS,
  WA_FINANCE_DATASET_PAGE,
  createWaFinance,
  fetchWaFinance,
  parseWaFinance,
  parseWaFinanceCampaignCsv,
  waFinance,
  waFinanceFirstYear,
  waFinanceNameFormat,
  waFinanceUrl,
} from './adapter.ts';

const FIXTURE = readFileSync(
  join(import.meta.dirname, '__fixtures__', 'wa-finance-2026-12-27.csv'),
);
const LEGACY_FIXTURE = readFileSync(
  join(import.meta.dirname, '__fixtures__', 'wa-finance-2026-12-07.csv'),
);

/** The fixture's data records, each a full row of the requested columns. */
function fixtureRecords(): string[][] {
  const records: string[][] = parseCsv(FIXTURE.toString('utf8'));
  return records.slice(1);
}

function field(record: readonly string[], column: string): string {
  return record[WA_FINANCE_COLUMNS.indexOf(column)] ?? '';
}

function withField(record: readonly string[], column: string, value: string): string[] {
  const copy = [...record];
  copy[WA_FINANCE_COLUMNS.indexOf(column)] = value;
  return copy;
}

/** A CSV body of the requested header and the given records, every field quoted as the endpoint writes it. */
function body(records: readonly (readonly string[])[]): Uint8Array {
  const line = (fields: readonly string[]): string =>
    fields.map((value) => `"${value.replaceAll('"', '""')}"`).join(',');
  return new TextEncoder().encode(`${[WA_FINANCE_COLUMNS, ...records].map(line).join('\n')}\n`);
}

function recordOf(office: string, jurisdiction: string): string[] {
  const found = fixtureRecords().find(
    (record) =>
      field(record, 'office') === office && field(record, 'jurisdiction') === jurisdiction,
  );
  if (found === undefined) {
    throw new Error('the fixture has no such record');
  }
  return found;
}

const parsed = parseWaFinance(FIXTURE, waFinanceParseContext);

describe('the Washington finance-registration adapter', () => {
  it('parses the saved list', () => {
    expect(fixtureRecords()).toHaveLength(41);
    // One candidate record has neither dates nor a status label: not a registration.
    expect(parsed.rows).toHaveLength(40);
    expect(parsed.errors).toBe(0);
    expect(parsed.counts).toEqual({
      noOffice: 0,
      notCandidate: 0,
      notRegistered: 1,
      pastElection: 0,
    });
    expect(parsed.withheld).toBe(1);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.safeParse(filing.row).success).toBe(true);
    }
    expect(waFinance.id).toBe('wa-finance');
    expect(waFinance.class).toBe('single_file');
    expect(waFinance.conditional).toBe(false);
    for (const column of [
      'candidacy_id',
      'jurisdiction_county',
      'declared',
      'withdrew',
      'discontinued',
      'updated_at',
    ]) {
      expect(WA_FINANCE_COLUMNS).toContain(column);
    }
  });

  it('a registration naming an office gives one row with the expected office key', () => {
    const sheriff = parseWaFinance(
      body([recordOf('COUNTY SHERIFF', 'FRANKLIN CO')]),
      waFinanceParseContext,
    );
    expect(sheriff.rows).toHaveLength(1);
    expect(sheriff.rows[0]).toEqual({
      row: {
        name: 'Monty Huber',
        first_name: 'Monty',
        middle_name: null,
        last_name: 'Huber',
        suffix: null,
        office_text: 'COUNTY SHERIFF, FRANKLIN CO',
        district_text: null,
        jurisdiction_text: 'FRANKLIN CO',
        party: 'republican',
        filed_on: '2023-07-14',
        status: 'committee_registered',
        election_date: '2026-08-04',
        source_url: expect.stringMatching(
          /^https:\/\/my\.pdc\.wa\.gov\/registration\//u,
        ) as unknown,
      },
      electionKind: 'primary',
      officeHint: 'wa-franklin-county-sheriff',
      facts: [],
    });
  });

  it('a committee with no office gives no row and counts one', () => {
    const lynnwood = recordOf('CITY COUNCIL MEMBER', 'CITY OF LYNNWOOD');
    const noOffice = parseWaFinance(
      body([withField(lynnwood, 'office', '')]),
      waFinanceParseContext,
    );
    expect(noOffice.rows).toHaveLength(0);
    expect(noOffice.errors).toBe(0);
    expect(noOffice.counts.noOffice).toBe(1);
    const committee = parseWaFinance(
      body([withField(lynnwood, 'filer_type', 'CO')]),
      waFinanceParseContext,
    );
    expect(committee.rows).toHaveLength(0);
    expect(committee.counts.notCandidate).toBe(1);
  });

  it('a candidacy whose election has passed is counted and not written', () => {
    const after = parseWaFinance(FIXTURE, { ...waFinanceParseContext, today: '2026-12-07' });
    expect(after.counts.pastElection).toBe(17);
    expect(after.rows).toHaveLength(23);
    expect(after.rows.every((filing) => filing.row.election_date >= '2026-12-07')).toBe(true);
  });

  it('maps the status labels and counts an unmapped one', () => {
    expect(parsed.statusLabels).toEqual([
      'Candidate declared',
      'Candidate discontinued campaign',
      'Candidate registered',
      'Candidate withdrew',
    ]);
    const statuses = new Map(
      parsed.rows.map((filing) => [
        `${filing.row.name}|${filing.row.office_text}`,
        filing.row.status,
      ]),
    );
    expect(
      statuses.get(
        'Renee Hernandez Greenfield|STATE SENATOR, LEG DISTRICT 26 - SENATE, DISTRICT 26',
      ),
    ).toBe('withdrawn');
    expect(
      statuses.get(
        'Renee Hernandez Greenfield|STATE REPRESENTATIVE, LEG DISTRICT 26 - HOUSE, DISTRICT 26 POSITION 2',
      ),
    ).toBe('committee_registered');
    expect(
      statuses.get(
        'Quita N. J. St. John (Quita St. John)|DISTRICT COURT JUDGE, KING CO DIST CT-SOUTHWEST, POSITION 5',
      ),
    ).toBe('withdrawn');
    expect(statuses.get('Monty Huber|COUNTY SHERIFF, FRANKLIN CO')).toBe('committee_registered');
    const record = recordOf('COUNTY SHERIFF', 'FRANKLIN CO');
    const unmapped = parseWaFinance(
      body([withField(record, 'candidate_committee_status', 'Candidate elected')]),
      waFinanceParseContext,
    );
    expect(unmapped.rows).toHaveLength(0);
    expect(unmapped.errors).toBe(1);

    // A row with no status label and only a withdrawal date must not be kept as registered.
    const withdrewOnly = withField(
      withField(
        withField(
          withField(withField(record, 'candidate_committee_status', ''), 'registered', ''),
          'declared',
          '',
        ),
        'withdrew',
        '2026-05-20',
      ),
      'discontinued',
      '',
    );
    const parsedWithdrewOnly = parseWaFinance(body([withdrewOnly]), waFinanceParseContext);
    expect(parsedWithdrewOnly.rows).toHaveLength(0);
    expect(parsedWithdrewOnly.counts.notRegistered).toBe(1);
  });

  it('dates registrations independently without inventing filed_on from declaration or updated_at', () => {
    const withRegistration = parsed.rows.filter((filing) => filing.row.filed_on !== null);
    const withoutRegistration = parsed.rows.filter((filing) => filing.row.filed_on === null);
    expect(withRegistration).toHaveLength(37);
    expect(withoutRegistration).toHaveLength(3);
    for (const filing of withRegistration) {
      expect(filing.row.filed_on).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    }
    for (const filing of parsed.rows) {
      expect(
        filing.row.source_url.startsWith('https://my.pdc.wa.gov/') ||
          filing.row.source_url === WA_FINANCE_DATASET_PAGE,
      ).toBe(true);
    }
    const record = recordOf('COUNTY SHERIFF', 'FRANKLIN CO');
    const foreign = parseWaFinance(
      body([withField(record, 'url', 'https://example.test/registration/1')]),
      waFinanceParseContext,
    );
    expect(foreign.rows[0]?.row.source_url).toBe(WA_FINANCE_DATASET_PAGE);
  });

  it('extracts independent campaign dates via parseWaFinanceCampaignCsv without dropping missing-date rows', () => {
    const csv = parseWaFinanceCampaignCsv(FIXTURE);
    expect(csv.records).toHaveLength(41);
    expect(csv.notCandidate).toBe(0);
    expect(csv.personalDataRejected).toBe(0);
    expect(csv.errors).toBe(0);
    const declaredOnly = csv.records.filter(
      (record) => record.dates.declared !== null && record.dates.registered === null,
    );
    expect(declaredOnly).toHaveLength(3);
    const neitherDate = csv.records.filter(
      (record) => record.dates.registered === null && record.dates.declared === null,
    );
    expect(neitherDate).toHaveLength(1);
    const undatedDiscontinued = csv.records.filter(
      (record) =>
        record.statusLabel === 'Candidate discontinued campaign' &&
        record.dates.discontinued === null,
    );
    expect(undatedDiscontinued).toHaveLength(2);
    expect(() => parseWaFinance(LEGACY_FIXTURE, waFinanceParseContext)).toThrow(FilingFormatError);
  });

  it('no personal data in any row, and none is requested', () => {
    expectNoPersonalData(parsed.rows);
    const url = waFinanceUrl(2027);
    for (const column of WA_FINANCE_CONTACT_COLUMNS) {
      expect(WA_FINANCE_COLUMNS).not.toContain(column);
      expect(decodeURIComponent(url)).not.toContain(column);
    }
    const record = recordOf('COUNTY SHERIFF', 'FRANKLIN CO');
    const phone = parseWaFinance(
      body([withField(record, 'filer_name', 'Monty Huber 919-555-0100')]),
      waFinanceParseContext,
    );
    expect(phone.rows).toHaveLength(0);
    expect(phone.errors).toBe(1);
    const address = parseWaFinance(
      body([withField(record, 'jurisdiction', '123 Fixture St, Testville, ZZ 00000')]),
      waFinanceParseContext,
    );
    expect(address.rows).toHaveLength(0);
    expect(JSON.stringify(address)).not.toContain('123 Fixture St');
  });

  it('name parts of five rows', () => {
    const expected = [
      {
        name: 'Philip D Fortunato (Phil Fortunato)',
        first: 'Philip',
        middle: 'D',
        last: 'Fortunato',
        suffix: null,
      },
      {
        name: 'MERKEL, ALBERT W. (Al Merkel)',
        first: 'ALBERT',
        middle: 'W.',
        last: 'MERKEL',
        suffix: null,
      },
      {
        name: 'Robert H. Wotton, Jr. (Rob Wotton)',
        first: 'Robert',
        middle: 'H.',
        last: 'Wotton',
        suffix: 'jr',
      },
      { name: 'Sam H. Cho (Sam Cho)', first: 'Sam', middle: 'H.', last: 'Cho', suffix: null },
      { name: 'Jared Pocock', first: 'Jared', middle: null, last: 'Pocock', suffix: null },
    ];
    for (const e of expected) {
      const row = parsed.rows.find((filing) => filing.row.name === e.name)?.row;
      expect({
        first: row?.first_name,
        middle: row?.middle_name,
        last: row?.last_name,
        suffix: row?.suffix,
      }).toEqual({ first: e.first, middle: e.middle, last: e.last, suffix: e.suffix });
    }
    expect(waFinanceNameFormat('MERKEL, ALBERT W. (Al Merkel)')).toBe('last_first');
    expect(waFinanceNameFormat('Robert H. Wotton, Jr. (Rob Wotton)')).toBe('first_last');
    expect(waFinanceNameFormat('Kitty (Melanie) Klitzke')).toBe('first_last');
  });

  it('party labels normalise', () => {
    expect(parsed.partyLabels).toEqual(['DEMOCRATIC', 'REPUBLICAN']);
    expect(parsed.partyLabels.map((label) => filingParty(label))).toEqual([
      'democratic',
      'republican',
    ]);
  });

  it('rejects a changed header and a body that is not the CSV', () => {
    const header = [...WA_FINANCE_COLUMNS];
    header[2] = 'candidate_name';
    const changed = new TextEncoder().encode(`${header.map((c) => `"${c}"`).join(',')}\n`);
    expect(() => parseWaFinance(changed, waFinanceParseContext)).toThrow(FilingFormatError);
    expect(() =>
      parseWaFinance(new TextEncoder().encode('<html>Fixture error</html>'), waFinanceParseContext),
    ).toThrow(FilingFormatError);
    expect(() =>
      parseWaFinance(new TextEncoder().encode('{"error":true}'), waFinanceParseContext),
    ).toThrow(FilingFormatError);
  });

  it('asks for the coming elections only', () => {
    expect(waFinanceFirstYear('2026-11-03')).toBe(2026);
    expect(waFinanceFirstYear('2026-11-04')).toBe(2027);
    expect(waFinanceFirstYear('2027-01-01')).toBe(2027);
    const query = new URL(waFinanceUrl(2027)).searchParams;
    expect(query.get('$where')).toBe("filer_type='CA' AND election_year>=2027");
    expect(query.get('$select')).toBe(WA_FINANCE_COLUMNS.join(','));
  });
});

type Call = { req: FetchRequest; key: string };

function fakeFetcher(result: FetchResult): {
  fetcher: Fetcher;
  calls: Call[];
  bucket: ReturnType<typeof memoryBucket>;
} {
  const bucket = memoryBucket();
  const calls: Call[] = [];
  const fetcher: Fetcher = {
    fetch() {
      return Promise.reject(new Error('fetch is not used: the list goes only to raw/filings/'));
    },
    async download(req, key) {
      calls.push({ req, key });
      if (result.kind === 'ok') {
        await bucket.putBytes(key, FIXTURE, 'text/csv');
      }
      return result;
    },
    stream() {
      return Promise.reject(new Error('stream is not used'));
    },
  };
  return { fetcher, calls, bucket };
}

const OK: FetchResult = {
  kind: 'ok',
  finalUrl: waFinanceUrl(2027),
  status: 200,
  contentType: 'text/csv',
  etag: '"fixture-etag"',
  lastModified: 'Mon, 07 Dec 2026 03:32:49 GMT',
  sha256: 'c'.repeat(64),
  bytes: FIXTURE.length,
  cacheKey: 'unused',
};

function adapterContext(
  bucket: ReturnType<typeof memoryBucket>,
  previous: PreviousSnapshot | null,
): AdapterContext {
  return {
    run: filingsRunContext({ bucket, now: '2026-12-07T10:29:00.000Z' }),
    parse: { ...waFinanceParseContext, today: '2026-12-07' },
    previous,
  };
}

describe('the Washington finance-registration fetch', () => {
  it('downloads the request into raw/filings/ with its sidecar', async () => {
    const { fetcher, calls, bucket } = fakeFetcher(OK);
    const snapshot = await fetchWaFinance(adapterContext(bucket, null), fetcher);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.req).toMatchObject({
      url: waFinanceUrl(2027),
      class: 'adapter',
      state: 'WA',
      purpose: 'snapshot:wa-finance',
    });
    expect(calls[0]?.req.conditional).toBeUndefined();
    expect(calls[0]?.key).toMatch(/^raw\/filings\/WA\/2026-12-07\/wa-finance\/102900Z\.csv$/u);
    expect(snapshot).toMatchObject({ url: waFinanceUrl(2027), etag: '"fixture-etag"' });
    expect(bucket.keys()).toContain('raw/filings/WA/2026-12-07/wa-finance/102900Z.json');
  });

  it('sends the previous validators for the same request and returns null when not modified', async () => {
    const { fetcher, calls, bucket } = fakeFetcher({
      kind: 'not_modified',
      finalUrl: waFinanceUrl(2027),
    });
    const previous: PreviousSnapshot = {
      url: waFinanceUrl(2027),
      rawKey: 'raw/filings/WA/2026-12-06/wa-finance/092900Z.csv',
      sha256: 'd'.repeat(64),
      etag: '"fixture-etag"',
      lastModified: 'Sun, 06 Dec 2026 03:32:49 GMT',
      fetchedAt: '2026-12-06T09:29:00.000Z',
    };
    expect(await fetchWaFinance(adapterContext(bucket, previous), fetcher)).toBeNull();
    expect(calls[0]?.req.conditional).toEqual({
      etag: '"fixture-etag"',
      lastModified: 'Sun, 06 Dec 2026 03:32:49 GMT',
    });
    const otherYear = fakeFetcher(OK);
    await fetchWaFinance(
      adapterContext(otherYear.bucket, { ...previous, url: waFinanceUrl(2026) }),
      otherYear.fetcher,
    );
    expect(otherYear.calls[0]?.req.conditional).toBeUndefined();
  });

  it('an unchanged body is not a new snapshot and its copy is dropped', async () => {
    const { fetcher, bucket } = fakeFetcher(OK);
    const previous: PreviousSnapshot = {
      url: waFinanceUrl(2027),
      rawKey: 'raw/filings/WA/2026-12-06/wa-finance/092900Z.csv',
      sha256: 'c'.repeat(64),
      etag: '"fixture-etag-0"',
      lastModified: 'Sun, 06 Dec 2026 03:32:49 GMT',
      fetchedAt: '2026-12-06T09:29:00.000Z',
    };
    expect(await fetchWaFinance(adapterContext(bucket, previous), fetcher)).toBeNull();
    expect(bucket.keys()).toEqual([]);
  });

  it('a refused or failed request is a fetch error, never an empty list', async () => {
    for (const result of [
      { kind: 'disallowed', reason: 'daily_cap' },
      { kind: 'challenge', status: 403 },
      { kind: 'error', status: 500, reason: 'http_status' },
    ] as const) {
      const { fetcher, bucket } = fakeFetcher(result);
      const adapter = createWaFinance({ fetcher });
      await expect(adapter.fetch(adapterContext(bucket, null))).rejects.toBeInstanceOf(
        FilingFetchError,
      );
    }
  });

  it('wires independent registration-event ledger projection into parseWaFinance', () => {
    const csv = [
      WA_FINANCE_COLUMNS.join(','),
      [
        'rec-1',
        'cand-100',
        'CA',
        'JORDAN SAMPLE',
        'MAYOR',
        'CITY OF OLYMPIA',
        'Municipality',
        'Thurston',
        '',
        '',
        'NONPARTISAN',
        '2026-12-10T00:00:00.000',
        '2026-12-15T00:00:00.000',
        '',
        '',
        '2027',
        '2027-11-02T00:00:00.000',
        'Candidate registered',
        'https://my.pdc.wa.gov/campaigns/100',
        '2026-12-16T08:00:00.000',
      ].join(','),
    ].join('\n');
    const parsed = parseWaFinance(new TextEncoder().encode(csv), waFinanceParseContext);
    expect(parsed.registrationEvents).toBeDefined();
    expect(parsed.registrationEvents?.counts.registered).toBe(1);
    expect(parsed.registrationEvents?.counts.declared).toBe(1);
    expect(parsed.registrationEvents?.newEvents.map((e) => e.event_kind)).toEqual([
      'registered',
      'declared',
    ]);
  });
});
