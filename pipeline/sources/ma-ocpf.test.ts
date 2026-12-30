import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { ContestOffice } from '../filings/types.ts';
import { FilingFormatError } from '../filings/types.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import type { Answer } from './dataset.fixtures.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from './dataset.ts';
import { balanceFacts } from './finance.ts';
import type { FinanceBalance } from './finance.ts';
import {
  MA_OCPF_REPORTS_MEMBER,
  MA_OCPF_REPORT_COLUMNS,
  MA_OCPF_SOURCE_PAGE,
  SOURCE_IDS,
  emptyMaOcpfCounts,
  ensureMaOcpfEdition,
  maOcpfCents,
  maOcpfDistrictLabel,
  maOcpfFinance,
  maOcpfGovernorsCouncilDistrict,
  maOcpfYears,
  readMaOcpfBalances,
  resolveMaOcpfOffice,
} from './ma-ocpf.ts';
import type { MaOcpfCounts } from './ma-ocpf.ts';

// The fixture: the header and 16 lines of the reports file of the 2026 zip of 2026-12-09, the
// reimbursee, vendor, account and check columns overwritten, its CRLF line ends written as LF.
const FIXTURES = join(import.meta.dirname, '..', '__fixtures__', 'ma-ocpf');

/** The day the fixture was read: every period end in it is on or before this day. */
const TODAY = '2026-12-09';

const { bytes: REPORT_BYTES } = await readSavedSample(join(FIXTURES, 'reports.txt'));
const REPORTS = Buffer.from(REPORT_BYTES).toString('utf8');
const [HEADER = '', ...LINES] = REPORTS.replace(/\n$/u, '').split('\n');

const column = (name: string) => MA_OCPF_REPORT_COLUMNS.indexOf(name);

/** The fixture with only the lines whose report id `keep` accepts. */
function only(keep: (reportId: string) => boolean): string {
  return `${[HEADER, ...LINES.filter((line) => keep(line.split('\t')[0] ?? ''))].join('\n')}\n`;
}

/** A fixture line with named columns changed (values written as the file writes them). */
function line(reportId: string, changes: Readonly<Record<string, string>>): string {
  const found = LINES.find((candidate) => candidate.startsWith(`${reportId}\t`)) ?? '';
  const cells = found.split('\t');
  for (const [name, value] of Object.entries(changes)) {
    cells[column(name)] = value;
  }
  return cells.join('\t');
}

function withLines(text: string, extra: readonly string[]): string {
  return `${text.replace(/\n$/u, '')}\n${extra.join('\n')}\n`;
}

async function balancesOf(
  input: { files?: readonly string[]; today?: string; counts?: MaOcpfCounts } = {},
): Promise<FinanceBalance[]> {
  const out: FinanceBalance[] = [];
  for await (const balance of readMaOcpfBalances({
    reports: (input.files ?? [REPORTS]).map(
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

function office(
  slug: string,
  title: string,
  officeTypeId: string,
  districtKey: string,
  jurisdictionKey = 'state:MA',
): ContestOffice {
  return { slug, title, jurisdictionKey, districtKey, officeTypeId, seats: 1, placeholder: false };
}

const OFFICES: readonly ContestOffice[] = [
  office('ma-governor', 'Governor of Massachusetts', 'governor', 'tiger:state:25'),
  office(
    'ma-treasurer',
    'Treasurer and Receiver-General of Massachusetts',
    'state-treasurer',
    'tiger:state:25',
  ),
  office(
    'ma-secretary',
    'Secretary of the Commonwealth of Massachusetts',
    'secretary-of-state',
    'tiger:state:25',
  ),
  office(
    'ma-auditor',
    'State Auditor of Massachusetts',
    'statewide-executive-other',
    'tiger:state:25',
  ),
  office(
    'ma-state-senator-first-bristol-and-plymouth',
    'State Senator, First Bristol and Plymouth',
    'state-senate',
    'tiger:sldu:25D37',
  ),
  office(
    'ma-state-senator-middlesex-and-suffolk',
    'State Senator, Middlesex and Suffolk',
    'state-senate',
    'tiger:sldu:25D26',
  ),
  office(
    'ma-state-representative-8th-suffolk',
    'State Representative, 8th Suffolk',
    'state-house',
    'tiger:sldl:25130',
  ),
  office(
    'ma-state-representative-barnstable-dukes-and-nantucket',
    'State Representative, Barnstable, Dukes and Nantucket',
    'state-house',
    'tiger:sldl:25006',
  ),
  office('ma-nantucket-sheriff', 'Nantucket County Sheriff', 'sheriff', 'tiger:county:25019'),
];

describe('OCPF balances', () => {
  it('one balance per candidate and office from the saved reports', async () => {
    const counts = emptyMaOcpfCounts();
    expect(brief(await balancesOf({ counts }))).toEqual([
      ['Dempsey, Chris', 'Statewide|Auditor', 3563650, '2026-11-30'],
      ['Goldberg, Deborah', 'Statewide|Treasurer of the Commonwealth', 3974774, '2026-11-30'],
      ['Healey, Maura T.', 'Statewide|Governor', 50359377, '2026-11-30'],
      ['Livingstone, Jay', 'House|8th Suffolk', 4787306, '2026-11-30'],
      ['Moakley, Thomas', 'House|Barnstable, Dukes & Nantucket', 7261236, '2026-11-30'],
      ['Nakash, Alice', 'Senate|Middlesex & Suffolk', 10000, '2026-11-30'],
      ['Rodrigues, Michael J.', 'Senate|1st Bristol & Plymouth', 53444877, '2026-11-30'],
      ['Zullas, Michael', 'Senate|Norfolk, Plymouth and Bristol', 249369, '2026-11-30'],
    ]);
    // Ten bank reports of a state office: the two of the Governor's committee, the negative
    // one, and the seven other candidates'.
    expect(counts).toEqual({
      malformedLines: 0,
      reports: 10,
      noBalance: 0,
      negativeBalance: 1,
      badPeriodEnd: 0,
      ambiguous: 0,
      balances: 8,
    });
  });

  it('reads the file with the CRLF line ends it is published with', async () => {
    const crlf = REPORTS.replaceAll('\n', '\r\n');
    expect(await balancesOf({ files: [crlf] })).toEqual(await balancesOf());
  });

  it('every balance links the downloads page', async () => {
    for (const balance of await balancesOf()) {
      expect(balance.sourceUrl).toBe(MA_OCPF_SOURCE_PAGE);
    }
  });

  it('newest report wins', async () => {
    const governor = (b: FinanceBalance) => b.officeText === 'Statewide|Governor';
    expect(brief((await balancesOf()).filter(governor))).toEqual([
      ['Healey, Maura T.', 'Statewide|Governor', 50359377, '2026-11-30'],
    ]);
    // Without the November report, the October one is the newest.
    const october = only((id) => id !== '1056148');
    expect(brief((await balancesOf({ files: [october] })).filter(governor))).toEqual([
      ['Healey, Maura T.', 'Statewide|Governor', 60020450, '2026-10-31'],
    ]);
    // The newest report wins across the two years' files, whichever is read first.
    const oldYear = only((id) => id === '1052569');
    const newYear = only((id) => id === '1056148');
    for (const files of [
      [oldYear, newYear],
      [newYear, oldYear],
    ]) {
      expect(brief(await balancesOf({ files }))).toEqual([
        ['Healey, Maura T.', 'Statewide|Governor', 50359377, '2026-11-30'],
      ]);
    }
  });

  it('on one period end the later filing wins', async () => {
    const refiled = line('1052569', {
      Report_ID: '1059999',
      End_Date: '11/30/2026',
      Filing_Date: '12/5/2026',
      End_Balance: '1.0000',
    });
    const balances = await balancesOf({ files: [withLines(REPORTS, [refiled])] });
    expect(brief(balances.filter((b) => b.officeText === 'Statewide|Governor'))).toEqual([
      ['Healey, Maura T.', 'Statewide|Governor', 100, '2026-11-30'],
    ]);
  });

  it('never sums transactions', async () => {
    // The reported totals of the newest report changed: the balance is still the one stated.
    const changed = only((id) => id !== '1056148');
    const newest = line('1056148', {
      Start_Balance: '1.0000',
      Receipts_Total: '1000000.0000',
      Expenditures_Total: '7.0000',
    });
    const balances = await balancesOf({ files: [withLines(changed, [newest])] });
    expect(
      brief(balances.filter((b) => b.officeText === 'Statewide|Governor')).map((b) => b[2]),
    ).toEqual([50359377]);
  });

  it('dollars become cents without rounding drift', () => {
    expect(maOcpfCents('503593.7700')).toBe(50359377);
    expect(maOcpfCents('0.1000')).toBe(10);
    expect(maOcpfCents('0.0000')).toBe(0);
    expect(maOcpfCents('19.99')).toBe(1999);
    expect(maOcpfCents('19.9')).toBe(1990);
    expect(maOcpfCents('7')).toBe(700);
    expect(maOcpfCents('-292.5300')).toBe(-29253);
    expect(maOcpfCents('1.0050')).toBeNull();
    expect(maOcpfCents('1,000.00')).toBeNull();
    expect(maOcpfCents('')).toBeNull();
    expect(maOcpfCents('9007199254740993.0000')).toBeNull();
  });

  it('a negative balance is skipped', async () => {
    const counts = emptyMaOcpfCounts();
    const balances = await balancesOf({ files: [only((id) => id === '1055364')], counts });
    expect(balances).toEqual([]);
    expect(counts).toMatchObject({ reports: 1, negativeBalance: 1, balances: 0 });
  });

  it('a local office has no balance', async () => {
    // A city councillor's and a sheriff's bank reports, and a committee with no office.
    const counts = emptyMaOcpfCounts();
    const balances = await balancesOf({
      files: [only((id) => ['1056416', '1056269', '1056429'].includes(id))],
      counts,
    });
    expect(balances).toEqual([]);
    expect(counts.reports).toBe(0);
  });

  it('only reports that state the account balance are read', async () => {
    // A deposit report, a credit card report and a reimbursement report of state offices.
    const counts = emptyMaOcpfCounts();
    const files = [only((id) => ['1056495', '1054270', '1056464'].includes(id))];
    expect(await balancesOf({ files, counts })).toEqual([]);
    expect(counts.reports).toBe(0);
    // The same lines written as a pre-primary report are read.
    const preprimary = line('1054270', { Report_Type_Description: '"Pre-primary Report"' });
    expect(
      brief(
        await balancesOf({
          files: [
            withLines(
              only(() => false),
              [preprimary],
            ),
          ],
        }),
      ),
    ).toEqual([['Fernandes, Dylan', 'Senate|Plymouth & Barnstable', 0, '2026-10-23']]);
  });

  it('a report without a balance gives way to the older one', async () => {
    const counts = emptyMaOcpfCounts();
    const newest = line('1056148', { End_Balance: '' });
    const files = [
      withLines(
        only((id) => id === '1052569'),
        [newest],
      ),
    ];
    expect(brief(await balancesOf({ files, counts }))).toEqual([
      ['Healey, Maura T.', 'Statewide|Governor', 60020450, '2026-10-31'],
    ]);
    expect(counts.noBalance).toBe(1);
  });

  it('a period end after today is skipped', async () => {
    const counts = emptyMaOcpfCounts();
    const balances = await balancesOf({ today: '2026-11-15', counts });
    expect(brief(balances)).toEqual([
      ['Healey, Maura T.', 'Statewide|Governor', 60020450, '2026-10-31'],
    ]);
    expect(counts.badPeriodEnd).toBe(9);
  });

  it('two committees with the same newest period and different balances give none', async () => {
    const second = line('1056148', {
      Report_ID: '1060000',
      CPF_ID: '99999',
      End_Balance: '5.0000',
    });
    const counts = emptyMaOcpfCounts();
    const balances = await balancesOf({ files: [withLines(REPORTS, [second])], counts });
    expect(balances.some((b) => b.officeText === 'Statewide|Governor')).toBe(false);
    expect(counts.ambiguous).toBe(1);
    // The same balance in both is one balance.
    const same = line('1056148', { Report_ID: '1060000', CPF_ID: '99999' });
    const once = await balancesOf({ files: [withLines(REPORTS, [same])] });
    expect(once.filter((b) => b.officeText === 'Statewide|Governor')).toHaveLength(1);
  });

  it('a changed header fails', async () => {
    const renamed = REPORTS.replace('End_Balance', 'Ending_Balance');
    await expect(balancesOf({ files: [renamed] })).rejects.toBeInstanceOf(FilingFormatError);
    await expect(balancesOf({ files: [''] })).rejects.toBeInstanceOf(FilingFormatError);
  });

  it('refuses an HTML error page', async () => {
    const page = '<!DOCTYPE html>\n<html><body>Service unavailable</body></html>\n';
    await expect(balancesOf({ files: [page] })).rejects.toBeInstanceOf(FilingFormatError);
  });

  it('a line with a field missing is counted and skipped', async () => {
    const cells = (LINES.find((l) => l.startsWith('1056148\t')) ?? '').split('\t');
    const short = cells.slice(0, -2).join('\t');
    const counts = emptyMaOcpfCounts();
    const files = [
      withLines(
        only((id) => id === '1052569'),
        [short],
      ),
    ];
    expect(brief(await balancesOf({ files, counts }))).toEqual([
      ['Healey, Maura T.', 'Statewide|Governor', 60020450, '2026-10-31'],
    ]);
    expect(counts.malformedLines).toBe(1);
  });

  it('no address, phone or email reaches a balance', async () => {
    const personal = line('1056148', {
      Reimbursee: '"123 Fixture St, Testville, ZZ 00000"',
      Vendor_Name: '"fixture@example.test"',
      Account_Name: '"919-555-0100"',
      Check_Number: '"919-555-0100"',
      OCPF_Comm_Name: '"123 Fixture St, Testville, ZZ 00000"',
    });
    const balances = await balancesOf({
      files: [
        withLines(
          only(() => false),
          [personal],
        ),
      ],
    });
    expect(balances).toHaveLength(1);
    const text = JSON.stringify(balances);
    expect(text).not.toContain('Fixture St');
    expect(text).not.toContain('fixture@example.test');
    expect(text).not.toContain('555-0100');
  });
});

describe('OCPF offices', () => {
  it('a district is written as Open States labels it', () => {
    expect(maOcpfDistrictLabel('upper', '1st Bristol & Plymouth')).toBe(
      'First Bristol and Plymouth',
    );
    expect(maOcpfDistrictLabel('upper', 'Cape & Islands')).toBe('Cape and Islands');
    expect(maOcpfDistrictLabel('upper', 'Hampshire, Franklin & Worcester')).toBe(
      'Hampshire, Franklin and Worcester',
    );
    expect(maOcpfDistrictLabel('upper', '5th Middlesex')).toBe('Fifth Middlesex');
    expect(maOcpfDistrictLabel('lower', '8th Suffolk')).toBe('8th Suffolk');
    expect(maOcpfDistrictLabel('lower', 'Barnstable, Dukes & Nantucket')).toBe(
      'Barnstable, Dukes and Nantucket',
    );
  });

  it('office texts map to offices', () => {
    expect(resolveMaOcpfOffice('Statewide|Governor', OFFICES)).toBe('ma-governor');
    expect(resolveMaOcpfOffice('Statewide|Treasurer of the Commonwealth', OFFICES)).toBe(
      'ma-treasurer',
    );
    expect(resolveMaOcpfOffice('Statewide|Secretary of State', OFFICES)).toBe('ma-secretary');
    expect(resolveMaOcpfOffice('Statewide|Auditor', OFFICES)).toBe('ma-auditor');
    expect(resolveMaOcpfOffice('Senate|1st Bristol & Plymouth', OFFICES)).toBe(
      'ma-state-senator-first-bristol-and-plymouth',
    );
    expect(resolveMaOcpfOffice('Senate|Middlesex & Suffolk', OFFICES)).toBe(
      'ma-state-senator-middlesex-and-suffolk',
    );
    expect(resolveMaOcpfOffice('House|8th Suffolk', OFFICES)).toBe(
      'ma-state-representative-8th-suffolk',
    );
    expect(resolveMaOcpfOffice('House|Barnstable, Dukes & Nantucket', OFFICES)).toBe(
      'ma-state-representative-barnstable-dukes-and-nantucket',
    );
  });

  it('a district of an older plan, a local office or an unknown title gives none', () => {
    expect(resolveMaOcpfOffice('Senate|Norfolk, Bristol & Middlesex', OFFICES)).toBeNull();
    expect(resolveMaOcpfOffice('Senate|1st Suffolk & Middlesex', OFFICES)).toBeNull();
    expect(resolveMaOcpfOffice('House|8th Suffolk District', OFFICES)).toBeNull();
    expect(resolveMaOcpfOffice('Sheriff|Nantucket County', OFFICES)).toBeNull();
    expect(resolveMaOcpfOffice('City Councilor|Quincy', OFFICES)).toBeNull();
    expect(resolveMaOcpfOffice('Statewide|Comptroller', OFFICES)).toBeNull();
    expect(resolveMaOcpfOffice("Governor's Council|1st District", OFFICES)).toBeNull();
    // A district the mapper knows with no office of it in the list.
    expect(resolveMaOcpfOffice('House|9th Suffolk', OFFICES)).toBeNull();
  });

  it('routes Governor’s Council districts 1st–8th and codes 1101–1108 cleanly without colliding with Governor or municipal council', () => {
    expect(maOcpfGovernorsCouncilDistrict('1st District')).toBe('District 1');
    expect(maOcpfGovernorsCouncilDistrict('5th District')).toBe('District 5');
    expect(maOcpfGovernorsCouncilDistrict('8th District')).toBe('District 8');
    expect(maOcpfGovernorsCouncilDistrict('1105')).toBe('District 5');
    expect(maOcpfGovernorsCouncilDistrict('1109')).toBeNull();
    expect(maOcpfGovernorsCouncilDistrict('9th District')).toBeNull();

    const withCouncil: readonly ContestOffice[] = [
      ...OFFICES,
      office(
        'ma-massachusetts-governor-s-councillor-district-1',
        "Governor's Councillor, District 1",
        'statewide-executive-other',
        'state:MA',
      ),
      office(
        'ma-massachusetts-governor-s-councillor-district-5',
        "Governor's Councillor, District 5",
        'statewide-executive-other',
        'state:MA',
      ),
      office(
        'ma-massachusetts-governor-s-councillor-district-8',
        "Governor's Councillor, District 8",
        'statewide-executive-other',
        'state:MA',
      ),
      office(
        'ma-boston-city-council-district-5',
        'Boston City Council, District 5',
        'city-council',
        'boston:district:5',
        'tiger:place:2507000',
      ),
    ];

    expect(resolveMaOcpfOffice("Governor's Council|1st District", withCouncil)).toBe(
      'ma-massachusetts-governor-s-councillor-district-1',
    );
    expect(resolveMaOcpfOffice("Governor's Council|5th District", withCouncil)).toBe(
      'ma-massachusetts-governor-s-councillor-district-5',
    );
    expect(resolveMaOcpfOffice("Governor's Council||1105", withCouncil)).toBe(
      'ma-massachusetts-governor-s-councillor-district-5',
    );
    expect(resolveMaOcpfOffice("Governor's Council|8th District|1108", withCouncil)).toBe(
      'ma-massachusetts-governor-s-councillor-district-8',
    );
    // Governor and municipal council remain strictly separate.
    expect(resolveMaOcpfOffice('Statewide|Governor', withCouncil)).toBe('ma-governor');
    expect(resolveMaOcpfOffice('City Councilor|District 5', withCouncil)).toBeNull();
    expect(resolveMaOcpfOffice("Governor's Council|9th District", withCouncil)).toBeNull();
  });

  it('two offices of one title give none', () => {
    const twice = [
      ...OFFICES,
      office('ma-governor-2', 'Governor of Massachusetts', 'governor', 'tiger:state:25'),
    ];
    expect(resolveMaOcpfOffice('Statewide|Governor', twice)).toBeNull();
  });

  it('a balance becomes cash facts on the officeholder it names', async () => {
    const result = balanceFacts({
      balances: await balancesOf(),
      officeholders: [
        {
          sourceKey: 'fixture:holder-house-8th-suffolk',
          officeSlug: 'ma-state-representative-8th-suffolk',
          firstName: 'Jay',
          lastName: 'Livingstone',
          current: true,
        },
      ],
      resolveOffice: (text) => resolveMaOcpfOffice(text, OFFICES),
      checkedAt: '2026-12-09T12:00:00.000Z',
    });
    // Seven offices resolve and only one has its holder listed; the Norfolk, Plymouth and Bristol
    // district has no office in the list.
    expect(result).toMatchObject({
      matched: 1,
      unmatchedOffice: 1,
      unmatchedName: 6,
      ambiguous: 0,
    });
    expect(result.facts.map((fact) => [fact.key, fact.field, fact.value])).toEqual([
      ['fixture:holder-house-8th-suffolk', 'cash_on_hand_cents', 4787306],
      ['fixture:holder-house-8th-suffolk', 'cash_as_of', '2026-11-30'],
      ['fixture:holder-house-8th-suffolk', 'cash_source_url', MA_OCPF_SOURCE_PAGE],
    ]);
  });
});

const zipUrl = (year: number) =>
  `https://ocpf2.blob.core.windows.net/downloads/data2/ocpf-${String(year)}-reports.zip`;
const zipKey = (edition: string, year: number) =>
  bucketKeys.dataset('ma-ocpf', edition, `ocpf-${String(year)}-reports.zip`);

function fixtureZip(text = REPORTS): Buffer {
  return storedZip([{ name: MA_OCPF_REPORTS_MEMBER, data: Buffer.from(text) }]);
}

/** A memory bucket holding one edition of the 2025 and 2026 zips, dated `edition`, and a run at `now`. */
async function runWithEdition(
  edition: string,
  zips: { readonly 2025: Buffer; readonly 2026: Buffer },
  now: string,
  script: (url: string) => Answer | undefined = () => undefined,
) {
  const run = scriptedRun(script, new Date(now));
  for (const year of [2025, 2026] as const) {
    await run.bucket.putBytes(zipKey(edition, year), zips[year], 'application/zip');
  }
  await run.bucket.putJson(
    bucketKeys.dataset('ma-ocpf', edition, EDITION_RECORD_FILE),
    {
      dataset: 'ma-ocpf',
      edition,
      downloaded_on: edition,
      source_url: zipUrl(2026),
      seeded: false,
      files: [2025, 2026].map((year) => ({
        name: `ocpf-${String(year)}-reports.zip`,
        url: zipUrl(year),
        sha256: '0'.repeat(64),
        bytes: 1,
        etag: `"old-${String(year)}"`,
        last_modified: null,
      })),
    },
    EditionRecordSchema,
  );
  return run;
}

const OLD_YEAR_ZIP = fixtureZip(only((id) => id === '1052569'));
const ZIPS = { 2025: OLD_YEAR_ZIP, 2026: fixtureZip() } as const;

async function editionKeys(bucket: { list(prefix: string): AsyncIterable<{ key: string }> }) {
  const keys: string[] = [];
  for await (const info of bucket.list('datasets/ma-ocpf/2026-12-09/')) {
    keys.push(info.key);
  }
  return keys.sort();
}

describe('OCPF editions and the adapter', () => {
  it('declares its source and is Massachusetts’s', () => {
    expect(SOURCE_IDS).toEqual(['ma-ocpf']);
    expect(maOcpfFinance).toMatchObject({ id: 'ma-ocpf', state: 'MA' });
    expect(MA_OCPF_REPORT_COLUMNS).toHaveLength(47);
    expect(maOcpfYears('2026-12-09')).toEqual([2025, 2026]);
    expect(maOcpfYears('2027-01-02')).toEqual([2026, 2027]);
  });

  it('revalidates recent and same-day editions conditionally and keeps stored copies when not modified', async () => {
    const { ctx, fetcher } = await runWithEdition(
      '2026-12-09',
      ZIPS,
      '2026-12-09T18:00:00Z',
      (url) => ({ kind: 'not_modified', finalUrl: url }),
    );
    expect(await ensureMaOcpfEdition(ctx)).toEqual({
      edition: '2026-12-09',
      objectKey: zipKey('2026-12-09', 2026),
      sourceUrl: zipUrl(2026),
    });
    expect(fetcher.requests.map((r) => [r.mode, r.req.url])).toEqual([
      ['download', zipUrl(2025)],
      ['download', zipUrl(2026)],
    ]);
    expect(fetcher.requests[1]?.req).toMatchObject({
      conditional: { etag: '"old-2026"', lastModified: null },
    });

    // When a new filing posts later the same day, the modified zip updates while the unchanged zip is kept.
    const updatedZip = fixtureZip();
    const sameDay = await runWithEdition('2026-12-09', ZIPS, '2026-12-09T20:00:00Z', (url) =>
      url === zipUrl(2025)
        ? { kind: 'not_modified', finalUrl: url }
        : { kind: 'body', contentType: 'application/zip', body: updatedZip, etag: '"evening"' },
    );
    expect(await ensureMaOcpfEdition(sameDay.ctx)).toEqual({
      edition: '2026-12-09',
      objectKey: zipKey('2026-12-09', 2026),
      sourceUrl: zipUrl(2026),
    });
    const record = await sameDay.bucket.readIndexFile(
      bucketKeys.dataset('ma-ocpf', '2026-12-09', EDITION_RECORD_FILE),
      EditionRecordSchema,
    );
    expect(record?.files.map((f) => [f.name, f.etag])).toEqual([
      ['ocpf-2025-reports.zip', '"old-2025"'],
      ['ocpf-2026-reports.zip', '"evening"'],
    ]);
  });

  it("an old edition is downloaded conditionally to today's keys", async () => {
    const zip = fixtureZip();
    const { ctx, fetcher, bucket } = await runWithEdition(
      '2026-11-20',
      ZIPS,
      '2026-12-09T12:00:00Z',
      (url) =>
        url === zipUrl(2025) || url === zipUrl(2026)
          ? { kind: 'body', contentType: 'application/octet-stream', body: zip, etag: '"new"' }
          : undefined,
    );
    expect(await ensureMaOcpfEdition(ctx)).toEqual({
      edition: '2026-12-09',
      objectKey: zipKey('2026-12-09', 2026),
      sourceUrl: zipUrl(2026),
    });
    expect(fetcher.requests.map((r) => [r.mode, r.req.url])).toEqual([
      ['download', zipUrl(2025)],
      ['download', zipUrl(2026)],
    ]);
    expect(fetcher.requests[1]?.req).toMatchObject({
      class: 'dataset',
      maxBytes: 500_000_000,
      conditional: { etag: '"old-2026"', lastModified: null },
    });
    const record = await bucket.readIndexFile(
      bucketKeys.dataset('ma-ocpf', '2026-12-09', EDITION_RECORD_FILE),
      EditionRecordSchema,
    );
    expect(record?.files.map((f) => [f.name, f.bytes, f.etag])).toEqual([
      ['ocpf-2025-reports.zip', zip.byteLength, '"new"'],
      ['ocpf-2026-reports.zip', zip.byteLength, '"new"'],
    ]);
    expect(await editionKeys(bucket)).toEqual([
      bucketKeys.dataset('ma-ocpf', '2026-12-09', EDITION_RECORD_FILE),
      zipKey('2026-12-09', 2025),
      zipKey('2026-12-09', 2026),
    ]);
  });

  it('a zip not modified is copied from the newest edition', async () => {
    const zip = fixtureZip();
    const { ctx, bucket } = await runWithEdition(
      '2026-11-20',
      ZIPS,
      '2026-12-09T12:00:00Z',
      (url) =>
        url === zipUrl(2025)
          ? { kind: 'not_modified', finalUrl: url }
          : { kind: 'body', contentType: 'application/zip', body: zip, etag: '"new"' },
    );
    expect((await ensureMaOcpfEdition(ctx))?.edition).toBe('2026-12-09');
    const copied = await bucket.getBytes(zipKey('2026-12-09', 2025));
    expect(Buffer.from(copied ?? new Uint8Array()).equals(OLD_YEAR_ZIP)).toBe(true);
    const record = await bucket.readIndexFile(
      bucketKeys.dataset('ma-ocpf', '2026-12-09', EDITION_RECORD_FILE),
      EditionRecordSchema,
    );
    expect(record?.files.map((f) => f.etag)).toEqual(['"old-2025"', '"new"']);
  });

  it('not modified, a refusal or an error page keeps the newest edition', async () => {
    const answers: Answer[] = [
      { kind: 'not_modified', finalUrl: zipUrl(2026) },
      { kind: 'disallowed', reason: 'blocked_host' },
      { kind: 'challenge', status: 403 },
      { kind: 'body', contentType: 'text/html', body: '<html>maintenance</html>' },
    ];
    for (const answer of answers) {
      const { ctx, bucket } = await runWithEdition(
        '2026-11-20',
        ZIPS,
        '2026-12-09T12:00:00Z',
        () => answer,
      );
      expect((await ensureMaOcpfEdition(ctx))?.edition).toBe('2026-11-20');
      expect(await editionKeys(bucket)).toEqual([]);
    }
    // A refusal of the second zip after the first was downloaded leaves nothing of today's.
    const { ctx, bucket } = await runWithEdition(
      '2026-11-20',
      ZIPS,
      '2026-12-09T12:00:00Z',
      (url) =>
        url === zipUrl(2025)
          ? { kind: 'body', contentType: 'application/zip', body: fixtureZip() }
          : { kind: 'challenge', status: 403 },
    );
    expect((await ensureMaOcpfEdition(ctx))?.edition).toBe('2026-11-20');
    expect(await editionKeys(bucket)).toEqual([]);
  });

  it('with no edition and a refusal there is nothing to read', async () => {
    const { ctx } = scriptedRun(
      () => ({ kind: 'disallowed', reason: 'blocked_host' }),
      new Date('2026-12-09T12:00:00Z'),
    );
    expect(await ensureMaOcpfEdition(ctx)).toBeNull();
    const out: FinanceBalance[] = [];
    for await (const balance of maOcpfFinance.balances(ctx)) {
      out.push(balance);
    }
    expect(out).toEqual([]);
  });

  it('the adapter reads both stored zips and logs counts only', async () => {
    const { ctx } = await runWithEdition(
      '2026-12-08',
      {
        2025: fixtureZip(only((id) => id === '1052569')),
        2026: fixtureZip(only((id) => id !== '1052569')),
      },
      '2026-12-09T12:00:00Z',
    );
    const captured = captureLogger();
    const run = { ...ctx, log: captured.log };
    const out: FinanceBalance[] = [];
    for await (const balance of maOcpfFinance.balances(run)) {
      out.push(balance);
    }
    expect(out).toEqual(await balancesOf());
    const done = captured.lines.find((l) => l.parsed['event'] === 'ma_ocpf.balances');
    expect(done?.parsed).toMatchObject({ edition: '2026-12-08', balances: 8, reports: 10 });
    const logged = captured.lines.map((l) => l.raw).join('\n');
    expect(logged).not.toContain('Healey');
    expect(logged).not.toContain('50359377');
  });

  it('a zip without the reports file fails as a format error', async () => {
    const empty = storedZip([{ name: 'readme.txt', data: Buffer.from('CURRENT REPORT DATA\n') }]);
    const { ctx } = await runWithEdition(
      '2026-12-08',
      { 2025: empty, 2026: empty },
      '2026-12-09T12:00:00Z',
    );
    const read = async () => {
      for await (const balance of maOcpfFinance.balances(ctx)) {
        expect(balance).toBeUndefined();
      }
    };
    await expect(read()).rejects.toBeInstanceOf(FilingFormatError);
  });

  it('gives no registrations', async () => {
    const { ctx } = await runWithEdition('2026-12-08', ZIPS, '2026-12-09T12:00:00Z');
    const rows: unknown[] = [];
    for await (const row of maOcpfFinance.registrations(ctx)) {
      rows.push(row);
    }
    expect(rows).toEqual([]);
  });
});
