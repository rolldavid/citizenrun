import { join } from 'node:path';
import { Readable } from 'node:stream';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { waFinanceParseContext } from '../filings/adapters/wa-finance/__fixtures__/zz-parse-context.fixtures.ts';
import type { ContestOffice } from '../filings/types.ts';
import { FilingFormatError } from '../filings/types.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import type { Answer } from './dataset.fixtures.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from './dataset.ts';
import { balanceFacts } from './finance.ts';
import type { FinanceBalance } from './finance.ts';
import {
  SOURCE_IDS,
  WA_PDC_COLUMNS,
  WA_PDC_HEADERS_TIMEOUT_MS,
  WA_PDC_PAGE_ROWS,
  WA_PDC_SELECT,
  emptyWaPdcCounts,
  ensureWaPdcEdition,
  ensureWaPdcEditionWith,
  readWaPdcBalances,
  resolveWaPdcOffice,
  waPdcCents,
  waPdcElectionYearSlices,
  waPdcFilerName,
  waPdcFinance,
  waPdcOfficeText,
  waPdcPageFile,
  waPdcPageUrl,
  waPdcReportUrl,
  waPdcSeatNumber,
  waPdcSlicePageFile,
} from './wa-pdc.ts';
import type { WaPdcCounts } from './wa-pdc.ts';

// The fixture: 21 C-4 rows of the reporting history of 2026-12-20, as the adapter's query selects
// them, of eight candidate filers (three legislators of district 35, the governor, a county sheriff,
// a mayor, a port commissioner, and a challenger) and one political committee.
const FIXTURES = join(import.meta.dirname, '..', '__fixtures__', 'wa-pdc');

/** The day the fixture was read: every period end in it is on or before this day. */
const TODAY = '2026-12-20';

const { bytes: REPORT_BYTES } = await readSavedSample(join(FIXTURES, 'reports.json'));
const ROWS: readonly Record<string, unknown>[] = JSON.parse(
  Buffer.from(REPORT_BYTES).toString('utf8'),
) as Record<string, unknown>[];

/** The fixture's rows that `keep` accepts, each changed by `change` where it returns a row. */
function rows(
  keep: (row: Record<string, unknown>) => boolean = () => true,
  change: (row: Record<string, unknown>) => Record<string, unknown> = (row) => row,
): Record<string, unknown>[] {
  return ROWS.filter(keep).map((row) => change({ ...row }));
}

const byNumber =
  (...numbers: string[]) =>
  (row: Record<string, unknown>) =>
    numbers.includes(String(row['report_number']));

const exceptNumber =
  (...numbers: string[]) =>
  (row: Record<string, unknown>) =>
    !numbers.includes(String(row['report_number']));

/** A row's summary with the cash-on-hand amount written as `amount` (the text as JSON would carry it). */
function withCash(row: Record<string, unknown>, amount: string): Record<string, unknown> {
  const metadata = String(row['metadata']).replace(
    /("cash_on_hand":\{"line_item":18,"amount":)[^,]+/u,
    `$1${amount}`,
  );
  return { ...row, metadata };
}

/** A row less the named columns. */
function without(row: Record<string, unknown>, ...names: string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).filter(([name]) => !names.includes(name)));
}

function page(list: readonly unknown[]): string {
  return JSON.stringify(list);
}

async function balancesOf(
  input: { pages?: readonly string[]; today?: string; counts?: WaPdcCounts } = {},
): Promise<FinanceBalance[]> {
  const out: FinanceBalance[] = [];
  for await (const balance of readWaPdcBalances({
    pages: (input.pages ?? [page(ROWS)]).map(
      (text) => () => Promise.resolve(Readable.from([Buffer.from(text)])),
    ),
    today: input.today ?? TODAY,
    ...(input.counts === undefined ? {} : { counts: input.counts }),
  })) {
    out.push(balance);
  }
  return out;
}

function brief(balances: readonly FinanceBalance[]): (string | number)[][] {
  return balances.map((b) => [b.filerName, b.officeText, b.endingBalanceCents, b.reportDate]);
}

const HOUSE_35_2 = 'STATE REPRESENTATIVE|35, State Representative Pos. 2|LEG DISTRICT 35 - HOUSE';
const SENATE_35 = 'STATE SENATOR|35|LEG DISTRICT 35 - SENATE';

describe('PDC balances', () => {
  it('one balance per candidate filer from the saved reports', async () => {
    const counts = emptyWaPdcCounts();
    expect(brief(await balancesOf({ counts }))).toEqual([
      ['BROWN, LISA J. (Lisa Brown)', 'MAYOR||CITY OF SPOKANE', 128089, '2026-10-31'],
      [
        'Cho, Sam H. (Sam Cho)',
        'PORT COMMISSIONER|Port Commissioner Position 2|PORT OF SEATTLE',
        142494,
        '2026-07-31',
      ],
      ['Couture, Travis S. (Travis Couture)', HOUSE_35_2, 10413757, '2026-11-30'],
      [
        'Ferguson, Robert W. (Bob Ferguson)',
        'GOVERNOR||State of Washington',
        137904000,
        '2026-11-30',
      ],
      [
        'Griffey, Daniel G (Dan Griffey)',
        'STATE REPRESENTATIVE|35, State Representative Pos. 1|LEG DISTRICT 35 - HOUSE',
        3031710,
        '2026-11-30',
      ],
      ['Huber, Monty', 'COUNTY SHERIFF||FRANKLIN CO', 865650, '2026-11-30'],
      ['MacEwen, Drew C. (Drew C MacEwen)', SENATE_35, 3230745, '2026-11-30'],
      ['Mejia, Carolina', SENATE_35, 14129388, '2026-11-30'],
    ]);
    // The political committee's report is another filer type; three of Couture's reports are
    // replaced by their amendments.
    expect(counts).toEqual({
      rows: 21,
      otherRows: 1,
      incomplete: 0,
      reports: 20,
      superseded: 2,
      noBalance: 0,
      negativeBalance: 0,
      badPeriodEnd: 0,
      balances: 8,
    });
  });

  it('every balance links the report it was read from', async () => {
    const urls = (await balancesOf()).map((b) => b.sourceUrl);
    expect(urls).toContain(waPdcReportUrl('110408154'));
    expect(urls).toContain(waPdcReportUrl('110406626'));
    expect(waPdcReportUrl('110408154')).toBe(
      'https://my.pdc.wa.gov/public/registrations/campaign-finance-report/110408154',
    );
  });

  it('the newest report wins', async () => {
    const macewen = (b: FinanceBalance) => b.filerName.startsWith('MacEwen');
    expect(brief((await balancesOf()).filter(macewen))).toEqual([
      ['MacEwen, Drew C. (Drew C MacEwen)', SENATE_35, 3230745, '2026-11-30'],
    ]);
    // Without the November report, the October one is the newest.
    const october = page(rows(exceptNumber('110405924')));
    expect(brief((await balancesOf({ pages: [october] })).filter(macewen))).toEqual([
      ['MacEwen, Drew C. (Drew C MacEwen)', SENATE_35, 3946759, '2026-10-26'],
    ]);
    // The newest report wins across pages, whichever is read first.
    const older = page(rows(byNumber('110400048')));
    const newer = page(rows(byNumber('110405924')));
    for (const pages of [
      [older, newer],
      [newer, older],
    ]) {
      expect(brief(await balancesOf({ pages }))).toEqual([
        ['MacEwen, Drew C. (Drew C MacEwen)', SENATE_35, 3230745, '2026-11-30'],
      ]);
    }
    // The governor's 2024 campaign's last report is older than the 2028 campaign's.
    const ferguson = (b: FinanceBalance) => b.filerName.startsWith('Ferguson');
    expect(brief((await balancesOf()).filter(ferguson)).map((b) => [b[2], b[3]])).toEqual([
      [137904000, '2026-11-30'],
    ]);
  });

  it('an amendment replaces its report', async () => {
    const couture = (b: FinanceBalance) => b.filerName.startsWith('Couture');
    // Without the November report, the newest period ends 2026-10-26: the original report
    // (110400723) was amended by 110408150, which 110408151 amended in turn.
    const amended = page(
      rows(exceptNumber('110408154'), (row) =>
        row['report_number'] === '110408151' ? withCash(row, '1.25') : row,
      ),
    );
    const counts = emptyWaPdcCounts();
    expect(brief((await balancesOf({ pages: [amended], counts })).filter(couture))).toEqual([
      ['Couture, Travis S. (Travis Couture)', HOUSE_35_2, 125, '2026-10-26'],
    ]);
    expect(counts.superseded).toBe(2);
    // With no amendment link, the same period's later receipt wins.
    const unlinked = page(
      rows(byNumber('110400723', '110408151'), (row) => {
        const rest = without(row, 'amends_report', 'amended_by_report');
        return row['report_number'] === '110408151' ? withCash(rest, '2.50') : rest;
      }),
    );
    expect(brief(await balancesOf({ pages: [unlinked] }))).toEqual([
      ['Couture, Travis S. (Travis Couture)', HOUSE_35_2, 250, '2026-10-26'],
    ]);
  });

  it('never sums transactions', async () => {
    // Every other line of every summary changed: each balance is still the one line 18 states.
    const changed = page(
      rows(undefined, (row) => ({
        ...row,
        metadata: String(row['metadata']).replace(
          /("(?!cash_on_hand)[a-z_]+":\{"line_item":(?!18\b)[^,]+,"amount":)[^,]+/gu,
          '$1999999.99',
        ),
      })),
    );
    expect(changed).not.toBe(page(ROWS));
    expect(await balancesOf({ pages: [changed] })).toEqual(await balancesOf());
  });

  it('cents without floats', async () => {
    expect(waPdcCents('1234.5')).toBe(123450);
    expect(waPdcCents('0.29')).toBe(29);
    expect(waPdcCents('162410')).toBe(16241000);
    expect(waPdcCents('0')).toBe(0);
    expect(waPdcCents('-3.00')).toBe(-300);
    expect(waPdcCents('1.005')).toBeNull();
    expect(waPdcCents('1e5')).toBeNull();
    expect(waPdcCents('1,000.00')).toBeNull();
    expect(waPdcCents('')).toBeNull();
    // Read from the summary's own text: 1234.5 and 0.29 as JSON numbers.
    const one = (amount: string) =>
      page(rows(byNumber('110405924'), (row) => withCash(row, amount)));
    expect((await balancesOf({ pages: [one('1234.5')] })).map((b) => b.endingBalanceCents)).toEqual(
      [123450],
    );
    expect((await balancesOf({ pages: [one('0.29')] })).map((b) => b.endingBalanceCents)).toEqual([
      29,
    ]);
    // A negative cash on hand skips the row; the older report is then the newest.
    const counts = emptyWaPdcCounts();
    const negative = page(
      rows(byNumber('110405924', '110400048'), (row) =>
        row['report_number'] === '110405924' ? withCash(row, '-3.00') : row,
      ),
    );
    expect(brief(await balancesOf({ pages: [negative], counts }))).toEqual([
      ['MacEwen, Drew C. (Drew C MacEwen)', SENATE_35, 3946759, '2026-10-26'],
    ]);
    expect(counts.negativeBalance).toBe(1);
  });

  it('a summary without a line-18 cash on hand gives way to the older report', async () => {
    const counts = emptyWaPdcCounts();
    const noLine = page(
      rows(byNumber('110405924', '110400048'), (row) =>
        row['report_number'] === '110405924'
          ? {
              ...row,
              metadata: String(row['metadata']).replace('"line_item":18', '"line_item":19'),
            }
          : row,
      ),
    );
    expect(brief(await balancesOf({ pages: [noLine], counts })).map((b) => b[2])).toEqual([
      3946759,
    ]);
    expect(counts.noBalance).toBe(1);
    const noMetadata = page(rows(byNumber('110405924'), (row) => without(row, 'metadata')));
    expect(await balancesOf({ pages: [noMetadata] })).toEqual([]);
  });

  it('a period end after today is skipped', async () => {
    const counts = emptyWaPdcCounts();
    const balances = await balancesOf({ today: '2026-11-15', counts });
    expect(balances.find((b) => b.filerName.startsWith('MacEwen'))?.reportDate).toBe('2026-10-26');
    // The six reports of periods ending 2026-11-30.
    expect(counts.badPeriodEnd).toBe(6);
  });

  it('a filer of another type has no balance', async () => {
    const counts = emptyWaPdcCounts();
    expect(await balancesOf({ pages: [page(rows(byNumber('110374002')))], counts })).toEqual([]);
    expect(counts).toMatchObject({ rows: 1, otherRows: 1, reports: 0 });
  });

  it('a header change fails', async () => {
    const renamed = page(
      rows(undefined, (row) => ({ ...without(row, 'metadata'), meta_data: row['metadata'] })),
    );
    await expect(balancesOf({ pages: [renamed] })).rejects.toBeInstanceOf(FilingFormatError);
    await expect(balancesOf({ pages: ['{"error":true}'] })).rejects.toBeInstanceOf(
      FilingFormatError,
    );
    await expect(balancesOf({ pages: ['[1]'] })).rejects.toBeInstanceOf(FilingFormatError);
    await expect(
      balancesOf({ pages: ['<!DOCTYPE html>\n<html><body>Service unavailable</body></html>\n'] }),
    ).rejects.toBeInstanceOf(FilingFormatError);
    // A column of the dataset the request does not select is allowed and never read.
    expect(WA_PDC_SELECT.every((column) => WA_PDC_COLUMNS.includes(column))).toBe(true);
    const fuller = page(rows(undefined, (row) => ({ ...row, party: 'DEMOCRAT' })));
    expect(await balancesOf({ pages: [fuller] })).toEqual(await balancesOf());
  });

  it('no personal data leaves the reader', async () => {
    // TC-17's values in every text column the reader reads but does not yield, and in the
    // columns of the dataset it never reads.
    const personal = page(
      rows(undefined, (row) => ({
        ...row,
        jurisdiction_county: '123 Fixture St, Testville, ZZ 00000',
        committee_id: 'fixture@example.test',
        report_from: '919-555-0100',
        user_data: '{"treasurer":"Fixture Treasurer","phone":"919-555-0100"}',
        attachments: '123 Fixture St, Testville, ZZ 00000',
      })),
    );
    const balances = await balancesOf({ pages: [personal] });
    expect(balances).toHaveLength(8);
    const values = balances.flatMap((b) => Object.values(b).map(String));
    expect(values.filter((value) => looksPersonal(value))).toEqual([]);
    const text = JSON.stringify(balances);
    expect(text).not.toContain('Fixture');
    expect(text).not.toContain('fixture@example.test');
    expect(text).not.toContain('555-0100');
    // The saved rows themselves carry none of the patterns.
    expect(looksPersonal(Buffer.from(REPORT_BYTES).toString('utf8'))).toBe(false);
  });
});

describe('PDC names and seats', () => {
  it('a filer name is written last name first with its ballot name', () => {
    expect(waPdcFilerName('Robert W. Ferguson (Bob Ferguson)')).toBe(
      'Ferguson, Robert W. (Bob Ferguson)',
    );
    expect(waPdcFilerName('Carolina Mejia')).toBe('Mejia, Carolina');
    expect(waPdcFilerName('MERKEL, ALBERT W.')).toBe('MERKEL, ALBERT W.');
    // Parentheses inside the ballot name: the ballot name is left out.
    expect(waPdcFilerName('KITTY KLITZKE (Kitty (Melanie) Klitzke)')).toBe('KLITZKE, KITTY');
    expect(waPdcFilerName('')).toBeNull();
  });

  it('a seat is a number once the office words are taken off', () => {
    expect(waPdcSeatNumber('STATE REPRESENTATIVE', 'State Representative Pos. 1')).toBe('1');
    expect(waPdcSeatNumber('COUNTY COMMISSIONER', 'Commissioner District No. 3')).toBe('3');
    expect(waPdcSeatNumber('COUNTY COMMISSIONER', 'County Commissioner Position 2')).toBe('2');
    expect(waPdcSeatNumber('DISTRICT COURT JUDGE', 'DISTRICT COURT JUDGE #02')).toBe('2');
    expect(waPdcSeatNumber('PORT COMMISSIONER', '4')).toBe('4');
    expect(
      waPdcSeatNumber('CITY COUNCIL MEMBER', 'City Council Member District 3, Position 2'),
    ).toBe(null);
    expect(waPdcSeatNumber('CITY COUNCIL MEMBER', 'City Council Member At-Large Position')).toBe(
      null,
    );
  });

  it('the office text keeps what the file states', () => {
    expect(
      waPdcOfficeText({
        office: 'STATE REPRESENTATIVE',
        legislativeDistrict: '35',
        position: 'State Representative Pos. 2',
        jurisdiction: 'LEG DISTRICT 35 - HOUSE',
      }),
    ).toBe(HOUSE_35_2);
    expect(
      waPdcOfficeText({
        office: 'CITY COUNCIL MEMBER',
        legislativeDistrict: '',
        position: 'Position | 3',
        jurisdiction: 'CITY  OF SPOKANE',
      }),
    ).toBe('CITY COUNCIL MEMBER|Position / 3|CITY OF SPOKANE');
  });
});

function fixtureOffice(slug: string, type: string, title: string, key: string): ContestOffice {
  return {
    slug,
    title,
    jurisdictionKey: 'state:WA',
    districtKey: key,
    officeTypeId: type,
    seats: 1,
    placeholder: false,
  };
}

/** The fixture context's offices with the three seats of legislative district 35. */
const OFFICES: readonly ContestOffice[] = [
  ...waFinanceParseContext.offices,
  fixtureOffice(
    'fixture-senate-35',
    'state-senate',
    'State Senator, District 35',
    'tiger:sldu:53035',
  ),
  fixtureOffice(
    'fixture-house-35-1',
    'state-house',
    'State Representative, District 35, Position 1',
    'tiger:sldl:53035',
  ),
  fixtureOffice(
    'fixture-house-35-2',
    'state-house',
    'State Representative, District 35, Position 2',
    'tiger:sldl:53035',
  ),
];
const UNITS = waFinanceParseContext.jurisdictions;

describe('PDC offices', () => {
  it('a state office resolves', () => {
    expect(resolveWaPdcOffice(SENATE_35, OFFICES)).toBe('fixture-senate-35');
    expect(resolveWaPdcOffice(HOUSE_35_2, OFFICES)).toBe('fixture-house-35-2');
    expect(
      resolveWaPdcOffice(
        'STATE REPRESENTATIVE|35, State Representative Pos. 1|LEG DISTRICT 35 - HOUSE',
        OFFICES,
      ),
    ).toBe('fixture-house-35-1');
    // A statewide office by its title, with or without the run's units.
    expect(resolveWaPdcOffice('GOVERNOR||State of Washington', OFFICES)).toBe(
      'wa-washington-governor',
    );
    expect(resolveWaPdcOffice('GOVERNOR||State of Washington', OFFICES, UNITS)).toBe(
      'wa-washington-governor',
    );
    // A House seat without its position is either seat: none.
    expect(
      resolveWaPdcOffice('STATE REPRESENTATIVE|35|LEG DISTRICT 35 - HOUSE', OFFICES),
    ).toBeNull();
    // A district with no office in the list.
    expect(resolveWaPdcOffice('STATE SENATOR|36|LEG DISTRICT 36 - SENATE', OFFICES)).toBeNull();
  });

  it('a local office resolves', () => {
    expect(resolveWaPdcOffice('COUNTY SHERIFF||FRANKLIN CO', OFFICES, UNITS)).toBe(
      'wa-franklin-county-sheriff',
    );
    expect(resolveWaPdcOffice('MAYOR||CITY OF SPOKANE', OFFICES, UNITS)).toBe(
      'wa-spokane-city-mayor',
    );
    expect(
      resolveWaPdcOffice(
        'PORT COMMISSIONER|Port Commissioner Position 2|PORT OF SEATTLE',
        OFFICES,
        UNITS,
      ),
    ).toBe('wa-port-of-seattle-commissioner-district-2');
    expect(
      resolveWaPdcOffice(
        'COUNTY COMMISSIONER|Commissioner District No. 1|KITSAP CO',
        OFFICES,
        UNITS,
      ),
    ).toBe('wa-kitsap-county-commissioner-district-1');
    expect(
      resolveWaPdcOffice(
        'CITY COUNCIL MEMBER|City Council Member District 3, Position 2|CITY OF SPOKANE',
        OFFICES,
        UNITS,
      ),
    ).toBe('wa-spokane-city-council-member-district-3-position-2');
    // An unknown jurisdiction, no units to resolve it in, or a text no rule places.
    expect(resolveWaPdcOffice('COUNTY SHERIFF||NOWHERE CO', OFFICES, UNITS)).toBeNull();
    expect(resolveWaPdcOffice('COUNTY SHERIFF||FRANKLIN CO', OFFICES)).toBeNull();
    expect(
      resolveWaPdcOffice(
        'SCHOOL DIRECTOR|School Director Position 5|SEATTLE SCHOOL DIST 001',
        OFFICES,
        UNITS,
      ),
    ).toBeNull();
    expect(resolveWaPdcOffice('COUNTY SHERIFF|FRANKLIN CO', OFFICES, UNITS)).toBeNull();
  });

  it('a balance becomes cash facts on the officeholder it names', async () => {
    const result = balanceFacts({
      balances: await balancesOf(),
      officeholders: [
        {
          sourceKey: 'fixture:holder-senate-35',
          officeSlug: 'fixture-senate-35',
          firstName: 'Drew',
          lastName: 'MacEwen',
          current: true,
        },
        {
          sourceKey: 'fixture:holder-franklin-sheriff',
          officeSlug: 'wa-franklin-county-sheriff',
          firstName: 'Monty',
          lastName: 'Huber',
          current: true,
        },
      ],
      resolveOffice: (text) => resolveWaPdcOffice(text, OFFICES, UNITS),
      checkedAt: '2026-12-20T12:00:00.000Z',
    });
    expect(result).toMatchObject({
      matched: 2,
      unmatchedOffice: 0,
      unmatchedName: 6,
      ambiguous: 0,
    });
    expect(result.facts.map((fact) => [fact.key, fact.field, fact.value])).toEqual([
      ['fixture:holder-franklin-sheriff', 'cash_on_hand_cents', 865650],
      ['fixture:holder-franklin-sheriff', 'cash_as_of', '2026-11-30'],
      ['fixture:holder-franklin-sheriff', 'cash_source_url', waPdcReportUrl('110404760')],
      ['fixture:holder-senate-35', 'cash_on_hand_cents', 3230745],
      ['fixture:holder-senate-35', 'cash_as_of', '2026-11-30'],
      ['fixture:holder-senate-35', 'cash_source_url', waPdcReportUrl('110405924')],
    ]);
  });
});

/** Pages of the fixture split `size` rows each, for paging tests. */
function pagesOf(size: number): string[] {
  const out: string[] = [];
  for (let start = 0; start < ROWS.length; start = start + size) {
    out.push(page(ROWS.slice(start, start + size)));
  }
  return out;
}

const JSON_TYPE = 'application/json;charset=utf-8';

/** A memory bucket holding one edition of the fixture's pages, dated `edition`, and a run at `now`. */
async function runWithEdition(
  edition: string,
  now: string,
  script: (url: string) => Answer | undefined = () => undefined,
  pageRows = 5000,
) {
  const run = scriptedRun(script, new Date(now));
  const pages = pagesOf(pageRows);
  for (const [index, text] of pages.entries()) {
    await run.bucket.putBytes(
      bucketKeys.dataset('wa-pdc', edition, waPdcPageFile(index)),
      Buffer.from(text),
      'application/json',
    );
  }
  await run.bucket.putJson(
    bucketKeys.dataset('wa-pdc', edition, EDITION_RECORD_FILE),
    {
      dataset: 'wa-pdc',
      edition,
      downloaded_on: edition,
      source_url: 'https://data.wa.gov/resource/7qr9-q2c9.json',
      seeded: false,
      files: pages.map((_, index) => ({
        name: waPdcPageFile(index),
        url: waPdcPageUrl(now.slice(0, 10), index, pageRows),
        sha256: '0'.repeat(64),
        bytes: 1,
        etag: `"old-${String(index)}"`,
        last_modified: null,
      })),
    },
    EditionRecordSchema,
  );
  return run;
}

async function editionKeys(
  bucket: { list(prefix: string): AsyncIterable<{ key: string }> },
  edition: string,
) {
  const keys: string[] = [];
  for await (const info of bucket.list(`datasets/wa-pdc/${edition}/`)) {
    keys.push(info.key);
  }
  return keys.sort();
}

describe('PDC editions and the adapter', () => {
  it('declares its source and is Washington’s', () => {
    expect(SOURCE_IDS).toEqual(['wa-pdc']);
    expect(waPdcFinance).toMatchObject({ id: 'wa-pdc', state: 'WA' });
  });

  it('a page is SoQL paged with $limit, $offset, unamended filter, and no token', () => {
    expect(WA_PDC_PAGE_ROWS).toBe(2500);
    expect(WA_PDC_HEADERS_TIMEOUT_MS).toBe(60_000);
    const url = new URL(waPdcPageUrl('2026-12-20', 2, WA_PDC_PAGE_ROWS, { electionYear: 2026 }));
    expect(url.origin + url.pathname).toBe('https://data.wa.gov/resource/7qr9-q2c9.json');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      $select: WA_PDC_SELECT.join(','),
      $where:
        "origin='C4' AND type='Candidate' AND amended_by_report IS NULL AND election_year = 2026",
      $order: 'report_number',
      $limit: '2500',
      $offset: '5000',
    });
    expect(url.searchParams.has('$$app_token')).toBe(false);
    expect(WA_PDC_SELECT).not.toContain('user_data');
    expect(WA_PDC_SELECT).not.toContain('attachments');

    const inc = new URL(
      waPdcPageUrl('2026-12-20', 0, WA_PDC_PAGE_ROWS, { sinceReceiptDate: '2026-12-10' }),
    );
    expect(inc.searchParams.get('$where')).toBe(
      "origin='C4' AND type='Candidate' AND amended_by_report IS NULL AND election_year >= 2020 AND receipt_date >= '2026-12-10T00:00:00.000'",
    );

    const future = new URL(
      waPdcPageUrl('2026-12-20', 0, WA_PDC_PAGE_ROWS, { electionYear: 'future' }),
    );
    expect(future.searchParams.get('$where')).toBe(
      "origin='C4' AND type='Candidate' AND amended_by_report IS NULL AND election_year > 2026",
    );
    expect(waPdcElectionYearSlices('2026-12-20')).toEqual([
      2020,
      2021,
      2022,
      2023,
      2024,
      2025,
      2026,
      'future',
    ]);
  });

  it('a fresh edition is read without a request', async () => {
    const { ctx, fetcher } = await runWithEdition('2026-12-19', '2026-12-20T12:00:00Z');
    expect(await ensureWaPdcEdition(ctx)).toEqual({
      edition: '2026-12-19',
      objectKey: bucketKeys.dataset('wa-pdc', '2026-12-19', 'page-0000.json'),
      sourceUrl: 'https://data.wa.gov/resource/7qr9-q2c9.json',
    });
    expect(fetcher.requests).toEqual([]);
  });

  it('with no prior edition downloads unamended reports by election year with year-named page files and 60s timeout', async () => {
    const { ctx, fetcher, bucket } = scriptedRun((url) => {
      const where = new URL(url).searchParams.get('$where') ?? '';
      const offset = Number(new URL(url).searchParams.get('$offset'));
      if (where.includes('election_year = 2026') && offset === 0) {
        return { kind: 'body', contentType: JSON_TYPE, body: page(ROWS.slice(0, 8)) };
      }
      if (where.includes('election_year = 2026') && offset === 8) {
        return { kind: 'body', contentType: JSON_TYPE, body: page(ROWS.slice(8, 12)) };
      }
      return { kind: 'body', contentType: JSON_TYPE, body: '[]' };
    }, new Date('2026-12-20T12:00:00Z'));

    const edition = await ensureWaPdcEditionWith(ctx, 8);
    expect(edition).toEqual({
      edition: '2026-12-20',
      objectKey: bucketKeys.dataset('wa-pdc', '2026-12-20', waPdcSlicePageFile('year-2020', 0)),
      sourceUrl: 'https://data.wa.gov/resource/7qr9-q2c9.json',
    });
    expect(fetcher.requests.every((r) => r.req.headersTimeoutMs === 60_000)).toBe(true);
    expect(
      fetcher.requests.every((r) =>
        (new URL(r.url).searchParams.get('$where') ?? '').includes('amended_by_report IS NULL'),
      ),
    ).toBe(true);
    const keys = await editionKeys(bucket, '2026-12-20');
    expect(keys).toContain(bucketKeys.dataset('wa-pdc', '2026-12-20', 'year-2026-page-0000.json'));
    expect(keys).toContain(bucketKeys.dataset('wa-pdc', '2026-12-20', 'year-2026-page-0001.json'));
    expect(keys).toContain(
      bucketKeys.dataset('wa-pdc', '2026-12-20', 'year-future-page-0000.json'),
    );
  });

  it('an old edition in the same year runs an incremental receipt_date query and carries prior pages', async () => {
    const pages = pagesOf(8);
    const { ctx, fetcher, bucket } = await runWithEdition(
      '2026-12-10',
      '2026-12-20T12:00:00Z',
      (url) => {
        const offset = Number(new URL(url).searchParams.get('$offset'));
        const text = pages[offset / 8] ?? '[]';
        return {
          kind: 'body',
          contentType: JSON_TYPE,
          body: text,
          etag: `"new-${String(offset)}"`,
        };
      },
      8,
    );
    expect(await ensureWaPdcEditionWith(ctx, 8)).toEqual({
      edition: '2026-12-20',
      objectKey: bucketKeys.dataset('wa-pdc', '2026-12-20', 'page-0000.json'),
      sourceUrl: 'https://data.wa.gov/resource/7qr9-q2c9.json',
    });
    expect(fetcher.requests.map((r) => new URL(r.url).searchParams.get('$offset'))).toEqual([
      '0',
      '8',
      '16',
    ]);
    expect(
      fetcher.requests.every((r) =>
        (new URL(r.url).searchParams.get('$where') ?? '').includes(
          "receipt_date >= '2026-12-10T00:00:00.000'",
        ),
      ),
    ).toBe(true);
    expect(fetcher.requests.every((r) => r.req.headersTimeoutMs === 60_000)).toBe(true);
    expect(await editionKeys(bucket, '2026-12-20')).toEqual([
      bucketKeys.dataset('wa-pdc', '2026-12-20', EDITION_RECORD_FILE),
      bucketKeys.dataset('wa-pdc', '2026-12-20', 'inc-page-0000.json'),
      bucketKeys.dataset('wa-pdc', '2026-12-20', 'inc-page-0001.json'),
      bucketKeys.dataset('wa-pdc', '2026-12-20', 'inc-page-0002.json'),
      bucketKeys.dataset('wa-pdc', '2026-12-20', 'page-0000.json'),
      bucketKeys.dataset('wa-pdc', '2026-12-20', 'page-0001.json'),
      bucketKeys.dataset('wa-pdc', '2026-12-20', 'page-0002.json'),
    ]);
  });

  it('zero new incremental reports keeps the newest edition and records the day it was confirmed', async () => {
    const { ctx, bucket } = await runWithEdition('2026-12-10', '2026-12-20T12:00:00Z', () => ({
      kind: 'body',
      contentType: JSON_TYPE,
      body: '[]',
    }));
    expect((await ensureWaPdcEdition(ctx))?.edition).toBe('2026-12-10');
    expect(await editionKeys(bucket, '2026-12-20')).toEqual([]);
    const record = await bucket.readIndexFile(
      bucketKeys.dataset('wa-pdc', '2026-12-10', EDITION_RECORD_FILE),
      EditionRecordSchema,
    );
    expect(record?.confirmed_on).toBe('2026-12-20');
  });

  it('a refusal, an error or a page that is not the dataset keeps the newest edition', async () => {
    const answers: Answer[] = [
      { kind: 'disallowed', reason: 'blocked_host' },
      { kind: 'challenge', status: 403 },
      { kind: 'error', status: 400, reason: 'http_status' },
      { kind: 'body', contentType: 'text/html', body: '<html>maintenance</html>' },
      { kind: 'body', contentType: JSON_TYPE, body: '{"error":true}' },
    ];
    for (const answer of answers) {
      const { ctx, bucket } = await runWithEdition(
        '2026-12-10',
        '2026-12-20T12:00:00Z',
        () => answer,
      );
      expect((await ensureWaPdcEdition(ctx))?.edition).toBe('2026-12-10');
      expect(await editionKeys(bucket, '2026-12-20')).toEqual([]);
    }
    // A refusal of the second page after the first was stored leaves nothing of today's.
    const { ctx, bucket } = await runWithEdition(
      '2026-12-10',
      '2026-12-20T12:00:00Z',
      (url) =>
        new URL(url).searchParams.get('$offset') === '0'
          ? { kind: 'body', contentType: JSON_TYPE, body: pagesOf(8)[0] ?? '[]' }
          : { kind: 'challenge', status: 403 },
      8,
    );
    expect((await ensureWaPdcEditionWith(ctx, 8))?.edition).toBe('2026-12-10');
    expect(await editionKeys(bucket, '2026-12-20')).toEqual([]);
  });

  it('with no edition and a refusal there is nothing to read', async () => {
    const { ctx } = scriptedRun(
      () => ({ kind: 'disallowed', reason: 'blocked_host' }),
      new Date('2026-12-20T12:00:00Z'),
    );
    expect(await ensureWaPdcEdition(ctx)).toBeNull();
    const out: FinanceBalance[] = [];
    for await (const balance of waPdcFinance.balances(ctx)) {
      out.push(balance);
    }
    expect(out).toEqual([]);
  });

  it('the adapter reads every stored page and logs counts only', async () => {
    const { ctx } = await runWithEdition('2026-12-20', '2026-12-20T12:00:00Z', () => undefined, 8);
    const captured = captureLogger();
    const run = { ...ctx, log: captured.log };
    const out: FinanceBalance[] = [];
    for await (const balance of waPdcFinance.balances(run)) {
      out.push(balance);
    }
    expect(out).toEqual(await balancesOf());
    const done = captured.lines.find((l) => l.parsed['event'] === 'wa_pdc.balances');
    expect(done?.parsed).toMatchObject({ edition: '2026-12-20', balances: 8, reports: 20 });
    const logged = captured.lines.map((l) => l.raw).join('\n');
    expect(logged).not.toContain('Ferguson');
    expect(logged).not.toContain('137904000');
    expect(logged).not.toContain('FRANKLIN');
  });

  it('gives no registrations', async () => {
    const { ctx } = await runWithEdition('2026-12-20', '2026-12-20T12:00:00Z');
    const rowsOut: unknown[] = [];
    for await (const row of waPdcFinance.registrations(ctx)) {
      rowsOut.push(row);
    }
    expect(rowsOut).toEqual([]);
  });
});
