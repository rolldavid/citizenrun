import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { ContestOffice } from '../filings/types.ts';
import { FilingFormatError } from '../filings/types.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  CA_CALACCESS_COVER_COLUMNS,
  CA_CALACCESS_COVER_MEMBER,
  CA_CALACCESS_SOURCE_PAGE,
  CA_CALACCESS_SUMMARY_COLUMNS,
  CA_CALACCESS_SUMMARY_MEMBER,
  CA_CALACCESS_ZIP_URL,
  SOURCE_IDS,
  caCalaccessFinance,
  emptyCaCalaccessCounts,
  ensureCaCalaccessEdition,
  readCaCalaccessBalances,
  resolveCaCalaccessOffice,
} from './ca-calaccess.ts';
import type { CaCalaccessCounts } from './ca-calaccess.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import type { Answer } from './dataset.fixtures.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from './dataset.ts';
import { balanceFacts } from './finance.ts';
import type { FinanceBalance } from './finance.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'ca-calaccess');

/** The export's date: every period end of the fixture before it is a real one. */
const TODAY = '2026-12-04';

async function fixtureText(name: string): Promise<string> {
  const { bytes } = await readSavedSample(join(FIXTURES, name));
  return Buffer.from(bytes).toString('utf8');
}

const COVERS = await fixtureText('CVR_CAMPAIGN_DISCLOSURE_CD.TSV');
const SUMMARIES = await fixtureText('SMRY_CD.TSV');

/** The header and the data lines of a fixture file that `keep` accepts. */
function only(text: string, keep: (cells: readonly string[]) => boolean): string {
  const [header = '', ...lines] = text.trimEnd().split('\n');
  return `${[header, ...lines.filter((line) => keep(line.split('\t')))].join('\n')}\n`;
}

/** The fixture lines of the given filings only. */
function filings(text: string, ids: readonly string[]): string {
  return only(text, (cells) => ids.includes(cells[0] ?? ''));
}

/** A cover line of the fixture with named columns changed. */
function coverLine(filingId: string, changes: Readonly<Record<string, string>>): string {
  const line = COVERS.split('\n').find((candidate) => candidate.startsWith(`${filingId}\t`));
  const cells = (line ?? '').split('\t');
  for (const [name, value] of Object.entries(changes)) {
    cells[CA_CALACCESS_COVER_COLUMNS.indexOf(name)] = value;
  }
  return cells.join('\t');
}

async function balancesOf(
  input: { covers?: string; summaries?: string; today?: string; counts?: CaCalaccessCounts } = {},
): Promise<FinanceBalance[]> {
  const out: FinanceBalance[] = [];
  for await (const balance of readCaCalaccessBalances({
    covers: () => Promise.resolve(Readable.from([Buffer.from(input.covers ?? COVERS)])),
    summaries: () => Promise.resolve(Readable.from([Buffer.from(input.summaries ?? SUMMARIES)])),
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
  jurisdictionKey = 'state:CA',
): ContestOffice {
  return { slug, title, jurisdictionKey, districtKey, officeTypeId, seats: 1, placeholder: false };
}

const OFFICES: readonly ContestOffice[] = [
  office('ca-california-governor', 'Governor', 'governor', 'tiger:state:06'),
  office('ca-california-controller', 'Controller', 'state-treasurer', 'tiger:state:06'),
  office('ca-california-treasurer', 'Treasurer', 'state-treasurer', 'tiger:state:06'),
  office(
    'ca-california-member-state-board-of-equalization-district-1',
    'Member, State Board of Equalization, District 1',
    'statewide-executive-other',
    'tiger:state:06',
  ),
  office(
    'ca-state-senator-district-2',
    'State Senator, District 2',
    'state-senate',
    'tiger:sldu:06002',
  ),
  office(
    'ca-member-of-the-assembly-district-47',
    'Member of the Assembly, District 47',
    'state-house',
    'tiger:sldl:06047',
  ),
  office(
    'ca-los-angeles-treasurer',
    'Treasurer',
    'city-treasurer',
    'tiger:place:0644000',
    'census:161174',
  ),
];

describe('CAL-ACCESS balances', () => {
  it('one balance per candidate and office from the saved export', async () => {
    const counts = emptyCaCalaccessCounts();
    const balances = await balancesOf({ counts });
    expect(brief(balances)).toEqual([
      ['Daly, Tom', 'INS|', 0, '2026-10-31'],
      ['Galgiani, Cathleen', 'CON|', 1236279, '2025-06-30'],
      ['McGuire, Mike', 'SEN|2', 0, '2026-11-24'],
      ['Ting, Phil', 'TRE|', 328999042, '2026-06-30'],
      ['Wallis, Greg', 'ASM|47', 0, '2026-09-19'],
    ]);
    expect(balances.every((b) => b.sourceUrl === CA_CALACCESS_SOURCE_PAGE)).toBe(true);
    expect(counts).toEqual({
      malformedLines: 0,
      filings: 14,
      noBalance: 0,
      negativeBalance: 1,
      badPeriodEnd: 1,
      ambiguous: 1,
      balances: 5,
    });
  });

  it('the newest report wins', async () => {
    // Five filings of one committee: the termination statement of 2026-11-24 is the newest.
    const mcguire = ['3067763', '3138406', '3155760', '3177472', '3233134'];
    const all = await balancesOf({
      covers: filings(COVERS, mcguire),
      summaries: filings(SUMMARIES, mcguire),
    });
    expect(brief(all)).toEqual([['McGuire, Mike', 'SEN|2', 0, '2026-11-24']]);
    const before = await balancesOf({
      covers: filings(COVERS, ['3067763', '3138406', '3155760']),
      summaries: filings(SUMMARIES, ['3067763', '3138406', '3155760']),
    });
    expect(brief(before)).toEqual([['McGuire, Mike', 'SEN|2', 86044, '2026-05-16']]);
  });

  it('an amendment replaces its report', async () => {
    const one = {
      covers: filings(COVERS, ['3067763']),
      summaries: filings(SUMMARIES, ['3067763']),
    };
    // The original's line 16 is 84362.16; amendments 1 and 2 report 84420.67.
    expect(brief(await balancesOf(one))).toEqual([
      ['McGuire, Mike', 'SEN|2', 8442067, '2025-06-30'],
    ]);
    // With the second amendment's summary missing, the filing has no balance: no older amendment stands in.
    const counts = emptyCaCalaccessCounts();
    const withoutLatest = await balancesOf({
      covers: one.covers,
      summaries: only(one.summaries, (cells) => cells[1] !== '2'),
      counts,
    });
    expect(withoutLatest).toEqual([]);
    expect(counts.noBalance).toBe(1);
  });

  it('a report without line 16 gives way to the older one', async () => {
    const mcguire = ['3067763', '3138406', '3155760', '3177472', '3233134'];
    const balances = await balancesOf({
      covers: filings(COVERS, mcguire),
      summaries: only(
        filings(SUMMARIES, mcguire),
        (cells) => !(cells[0] === '3233134' && cells[2] === '16'),
      ),
    });
    expect(brief(balances)).toEqual([['McGuire, Mike', 'SEN|2', 86044, '2026-06-30']]);
  });

  it('dollars become cents without rounding drift', async () => {
    const balances = await balancesOf();
    expect(balances.find((b) => b.filerName === 'Ting, Phil')?.endingBalanceCents).toBe(328999042);
    expect(balances.find((b) => b.filerName === 'Galgiani, Cathleen')?.endingBalanceCents).toBe(
      1236279,
    );
    const cents = await balancesOf({
      summaries: SUMMARIES.replace(
        '3179333\t0\t16\tSMRY\tF460\t3289990.42',
        '3179333\t0\t16\tSMRY\tF460\t0.1',
      ),
    });
    expect(cents.find((b) => b.filerName === 'Ting, Phil')?.endingBalanceCents).toBe(10);
  });

  it('a negative balance is skipped', async () => {
    const balances = await balancesOf();
    expect(balances.map((b) => b.filerName)).not.toContain('Reyes English, Angie');
    const counts = emptyCaCalaccessCounts();
    await balancesOf({ counts });
    expect(counts.negativeBalance).toBe(1);
  });

  it('the newest committee of a candidate wins', async () => {
    // Two committees for Assembly District 47: the 2022 one ended 2025-02-26, the 2024 one 2026-09-19.
    const balances = await balancesOf({
      covers: filings(COVERS, ['3025238', '3199873']),
      summaries: filings(SUMMARIES, ['3025238', '3199873']),
    });
    expect(brief(balances)).toEqual([['Wallis, Greg', 'ASM|47', 0, '2026-09-19']]);
  });

  it('two committees with the same newest period and different balances give none', async () => {
    const counts = emptyCaCalaccessCounts();
    expect(
      await balancesOf({
        covers: filings(COVERS, ['3215371', '3215395']),
        summaries: filings(SUMMARIES, ['3215371', '3215395']),
        counts,
      }),
    ).toEqual([]);
    expect(counts.ambiguous).toBe(1);
    const alone = await balancesOf({
      covers: filings(COVERS, ['3215395']),
      summaries: filings(SUMMARIES, ['3215395']),
    });
    expect(brief(alone)).toEqual([['Fong, Mike', 'ASM|49', 159025165, '2026-10-17']]);
  });

  it('a period end after today is skipped', async () => {
    const names = (await balancesOf()).map((b) => b.filerName);
    expect(names).not.toContain('BAUGH, SCOTT');
    // The same cover read on a later day is a report like any other.
    const later = await balancesOf({
      covers: filings(COVERS, ['669724']),
      summaries: filings(SUMMARIES, ['669724']),
      today: '2999-12-31',
    });
    expect(brief(later)).toEqual([['BAUGH, SCOTT', 'ASM|67', 1295295, '2999-09-30']]);
  });

  it('only candidates and their controlled committees for a state office', async () => {
    const names = (await balancesOf()).map((b) => b.filerName);
    // A recipient committee naming an Assembly office, and a City Council committee.
    expect(names.some((name) => name.includes('Sonoma'))).toBe(false);
    expect(names).not.toContain('Krekorian, Paul');
    // A statewide office code under a city jurisdiction is not the state's office.
    const local = await balancesOf({
      covers:
        only(COVERS, (cells) => cells[0] !== '3179333') +
        `${coverLine('3179333', { JURIS_CD: 'CIT' })}\n`,
    });
    expect(local.map((b) => b.filerName)).not.toContain('Ting, Phil');
  });

  it('a candidate filing as the filer is named from the filer columns', async () => {
    const cao = coverLine('3199873', {
      CAND_NAML: '',
      CAND_NAMF: '',
      FILER_NAML: 'Wallis',
      FILER_NAMF: 'Greg',
    });
    const balances = await balancesOf({
      covers: `${CA_CALACCESS_COVER_COLUMNS.join('\t')}\n${cao}\n`,
      summaries: filings(SUMMARIES, ['3199873']),
    });
    expect(brief(balances)).toEqual([['Wallis, Greg', 'ASM|47', 0, '2026-09-19']]);
  });

  it('a changed header fails', async () => {
    const renamedCover = COVERS.replace('THRU_DATE', 'THRU_DT');
    await expect(balancesOf({ covers: renamedCover })).rejects.toBeInstanceOf(FilingFormatError);
    const renamedSummary = SUMMARIES.replace('AMOUNT_A', 'AMOUNT');
    await expect(balancesOf({ summaries: renamedSummary })).rejects.toBeInstanceOf(
      FilingFormatError,
    );
  });

  it('refuses an HTML error page', async () => {
    await expect(
      balancesOf({ covers: '<html><body>Service Unavailable</body></html>' }),
    ).rejects.toBeInstanceOf(FilingFormatError);
  });

  it('a line broken over two lines is counted and skipped', async () => {
    const counts = emptyCaCalaccessCounts();
    const broken = `${COVERS}9999999\t0\tCVR\tF460\n`;
    expect(brief(await balancesOf({ covers: broken, counts }))).toEqual(brief(await balancesOf()));
    expect(counts.malformedLines).toBe(1);
  });

  it('no address, phone or email reaches a balance', async () => {
    const carrier = coverLine('3179333', {
      CAND_CITY: '123 Fixture St, Testville, ZZ 00000',
      CAND_PHON: '919-555-0100',
      CAND_EMAIL: 'fixture@example.test',
      TRES_NAML: 'Fixture Treasurer',
      FILER_PHON: '919-555-0100',
    });
    const balances = await balancesOf({
      covers: `${only(COVERS, (cells) => cells[0] !== '3179333')}${carrier}\n`,
    });
    expect(balances.map((b) => b.filerName)).toContain('Ting, Phil');
    const text = JSON.stringify(balances);
    for (const value of [
      'Fixture St',
      'Testville',
      '555-0100',
      'fixture@example.test',
      'Fixture Treasurer',
    ]) {
      expect(text).not.toContain(value);
    }
  });

  it('never sums transactions', async () => {
    const read = async (amount: string) => {
      const summaries = SUMMARIES.split('\n')
        .map((line) => {
          const cells = line.split('\t');
          return cells[2] === '16' || cells[0] === 'FILING_ID' || line === ''
            ? line
            : [...cells.slice(0, 5), amount, ...cells.slice(6)].join('\t');
        })
        .join('\n');
      const zip = storedZip([
        { name: CA_CALACCESS_COVER_MEMBER, data: Buffer.from(COVERS) },
        { name: CA_CALACCESS_SUMMARY_MEMBER, data: Buffer.from(summaries) },
        {
          name: 'CalAccess/DATA/RCPT_CD.TSV',
          data: Buffer.from(`FILING_ID\tAMEND_ID\tAMOUNT\n3179333\t0\t${amount}\n`),
        },
      ]);
      const { ctx } = await runWithEdition('2026-12-03', zip, '2026-12-04T12:00:00Z');
      const out: FinanceBalance[] = [];
      for await (const balance of caCalaccessFinance.balances(ctx)) {
        out.push(balance);
      }
      return out;
    };
    const first = await read('100.00');
    expect(first).toHaveLength(5);
    expect(await read('987654.32')).toEqual(first);
  });
});

describe('CAL-ACCESS office codes', () => {
  it('office codes map to offices', () => {
    expect(resolveCaCalaccessOffice('GOV|', OFFICES)).toBe('ca-california-governor');
    expect(resolveCaCalaccessOffice('CON|', OFFICES)).toBe('ca-california-controller');
    expect(resolveCaCalaccessOffice('TRE|', OFFICES)).toBe('ca-california-treasurer');
    expect(resolveCaCalaccessOffice('BOE|1', OFFICES)).toBe(
      'ca-california-member-state-board-of-equalization-district-1',
    );
    expect(resolveCaCalaccessOffice('SEN|2', OFFICES)).toBe('ca-state-senator-district-2');
    expect(resolveCaCalaccessOffice('ASM|47', OFFICES)).toBe(
      'ca-member-of-the-assembly-district-47',
    );
  });

  it('a code or district with no office gives none', () => {
    expect(resolveCaCalaccessOffice('SEN|41', OFFICES)).toBeNull();
    expect(resolveCaCalaccessOffice('ASM|', OFFICES)).toBeNull();
    expect(resolveCaCalaccessOffice('INS|', OFFICES)).toBeNull();
    // A Supreme Court justice and a City Council member: codes without an entry.
    expect(resolveCaCalaccessOffice('SPM|', OFFICES)).toBeNull();
    expect(resolveCaCalaccessOffice('CCM|2', OFFICES)).toBeNull();
  });

  it('two offices of one title give none', () => {
    const twice = [
      ...OFFICES,
      office('ca-california-governor-2', 'Governor', 'governor', 'tiger:state:06'),
    ];
    expect(resolveCaCalaccessOffice('GOV|', twice)).toBeNull();
  });

  it('a balance becomes cash facts on the officeholder it names', async () => {
    const result = balanceFacts({
      balances: await balancesOf(),
      officeholders: [
        {
          sourceKey: 'fixture:holder-senate-2',
          officeSlug: 'ca-state-senator-district-2',
          firstName: 'Mike',
          lastName: 'McGuire',
          current: true,
        },
      ],
      resolveOffice: (text) => resolveCaCalaccessOffice(text, OFFICES),
      checkedAt: '2026-12-04T12:00:00.000Z',
    });
    expect(result).toMatchObject({
      matched: 1,
      unmatchedOffice: 1,
      unmatchedName: 3,
      ambiguous: 0,
    });
    expect(result.facts.map((fact) => [fact.key, fact.field, fact.value])).toEqual([
      ['fixture:holder-senate-2', 'cash_on_hand_cents', 0],
      ['fixture:holder-senate-2', 'cash_as_of', '2026-11-24'],
      ['fixture:holder-senate-2', 'cash_source_url', CA_CALACCESS_SOURCE_PAGE],
    ]);
  });
});

const ZIP_KEY = (edition: string) => bucketKeys.dataset('ca-calaccess', edition, 'dbwebexport.zip');

/** A memory bucket holding one edition of `zip`, dated `edition`, and a run at `now`. */
async function runWithEdition(
  edition: string,
  zip: Buffer,
  now: string,
  script: (url: string) => Answer | undefined = () => undefined,
  etag: string | null = null,
) {
  const run = scriptedRun(script, new Date(now));
  await run.bucket.putBytes(ZIP_KEY(edition), zip, 'application/zip');
  await run.bucket.putJson(
    bucketKeys.dataset('ca-calaccess', edition, EDITION_RECORD_FILE),
    {
      dataset: 'ca-calaccess',
      edition,
      downloaded_on: edition,
      source_url: CA_CALACCESS_ZIP_URL,
      seeded: false,
      files: [
        {
          name: 'dbwebexport.zip',
          url: CA_CALACCESS_ZIP_URL,
          sha256: '0'.repeat(64),
          bytes: zip.byteLength,
          etag,
          last_modified: null,
        },
      ],
    },
    EditionRecordSchema,
  );
  return run;
}

function fixtureZip(): Buffer {
  return storedZip([
    { name: CA_CALACCESS_COVER_MEMBER, data: Buffer.from(COVERS) },
    { name: CA_CALACCESS_SUMMARY_MEMBER, data: Buffer.from(SUMMARIES) },
  ]);
}

describe('CAL-ACCESS editions and the adapter', () => {
  it('declares its source and is California’s', () => {
    expect(SOURCE_IDS).toEqual(['ca-calaccess']);
    expect(caCalaccessFinance).toMatchObject({ id: 'ca-calaccess', state: 'CA' });
    expect(CA_CALACCESS_COVER_COLUMNS).toHaveLength(86);
    expect(CA_CALACCESS_SUMMARY_COLUMNS).toHaveLength(9);
  });

  it('a fresh edition is read without a request', async () => {
    const { ctx, fetcher } = await runWithEdition(
      '2026-11-30',
      fixtureZip(),
      '2026-12-04T12:00:00Z',
    );
    expect(await ensureCaCalaccessEdition(ctx)).toEqual({
      edition: '2026-11-30',
      objectKey: ZIP_KEY('2026-11-30'),
      sourceUrl: CA_CALACCESS_ZIP_URL,
    });
    expect(fetcher.requests).toEqual([]);
  });

  it("an old edition is downloaded conditionally to today's key", async () => {
    const zip = fixtureZip();
    const { ctx, fetcher, bucket } = await runWithEdition(
      '2026-11-20',
      zip,
      '2026-12-04T12:00:00Z',
      (url) =>
        url === CA_CALACCESS_ZIP_URL
          ? { kind: 'body', contentType: 'application/x-zip-compressed', body: zip, etag: '"new"' }
          : undefined,
      '"old"',
    );
    expect(await ensureCaCalaccessEdition(ctx)).toEqual({
      edition: '2026-12-04',
      objectKey: ZIP_KEY('2026-12-04'),
      sourceUrl: CA_CALACCESS_ZIP_URL,
    });
    expect(fetcher.requests).toHaveLength(1);
    expect(fetcher.requests[0]?.mode).toBe('download');
    expect(fetcher.requests[0]?.req).toMatchObject({
      url: CA_CALACCESS_ZIP_URL,
      class: 'dataset',
      maxBytes: 3_000_000_000,
      conditional: { etag: '"old"', lastModified: null },
    });
    const record = await bucket.readIndexFile(
      bucketKeys.dataset('ca-calaccess', '2026-12-04', EDITION_RECORD_FILE),
      EditionRecordSchema,
    );
    expect(record?.files[0]).toMatchObject({
      name: 'dbwebexport.zip',
      bytes: zip.byteLength,
      etag: '"new"',
    });
    const keys: string[] = [];
    for await (const info of bucket.list('datasets/ca-calaccess/2026-12-04/')) {
      keys.push(info.key);
    }
    expect(keys.sort()).toEqual([
      bucketKeys.dataset('ca-calaccess', '2026-12-04', EDITION_RECORD_FILE),
      ZIP_KEY('2026-12-04'),
    ]);
  });

  it('not modified, a refusal or an error page keeps the newest edition', async () => {
    const answers: Answer[] = [
      { kind: 'not_modified', finalUrl: CA_CALACCESS_ZIP_URL },
      { kind: 'disallowed', reason: 'blocked_host' },
      { kind: 'challenge', status: 403 },
      { kind: 'body', contentType: 'text/html', body: '<html>maintenance</html>' },
    ];
    for (const answer of answers) {
      const { ctx } = await runWithEdition(
        '2026-11-20',
        fixtureZip(),
        '2026-12-04T12:00:00Z',
        () => answer,
      );
      expect((await ensureCaCalaccessEdition(ctx))?.edition).toBe('2026-11-20');
    }
  });

  it('with no edition and a refusal there is nothing to read', async () => {
    const { ctx } = scriptedRun(
      () => ({ kind: 'disallowed', reason: 'blocked_host' }),
      new Date('2026-12-04T12:00:00Z'),
    );
    expect(await ensureCaCalaccessEdition(ctx)).toBeNull();
    const out: FinanceBalance[] = [];
    for await (const balance of caCalaccessFinance.balances(ctx)) {
      out.push(balance);
    }
    expect(out).toEqual([]);
  });

  it('the adapter reads the stored export and logs counts only', async () => {
    const { ctx } = await runWithEdition('2026-12-03', fixtureZip(), '2026-12-04T12:00:00Z');
    const captured = captureLogger();
    const run = { ...ctx, log: captured.log };
    const out: FinanceBalance[] = [];
    for await (const balance of caCalaccessFinance.balances(run)) {
      out.push(balance);
    }
    expect(out).toEqual(await balancesOf());
    const done = captured.lines.find((line) => line.parsed['event'] === 'ca_calaccess.balances');
    expect(done?.parsed).toMatchObject({ edition: '2026-12-03', balances: 5, ambiguous: 1 });
    const logged = captured.lines.map((line) => line.raw).join('\n');
    expect(logged).not.toContain('McGuire');
    expect(logged).not.toContain('3289990');
  });

  it('a zip without the cover file fails as a format error', async () => {
    const zip = storedZip([{ name: CA_CALACCESS_SUMMARY_MEMBER, data: Buffer.from(SUMMARIES) }]);
    const { ctx } = await runWithEdition('2026-12-03', zip, '2026-12-04T12:00:00Z');
    const read = async () => {
      for await (const balance of caCalaccessFinance.balances(ctx)) {
        expect(balance).toBeUndefined();
      }
    };
    await expect(read()).rejects.toBeInstanceOf(FilingFormatError);
  });

  it('gives no registrations', async () => {
    const { ctx } = await runWithEdition('2026-12-03', fixtureZip(), '2026-12-04T12:00:00Z');
    const rows: unknown[] = [];
    for await (const row of caCalaccessFinance.registrations(ctx)) {
      rows.push(row);
    }
    expect(rows).toEqual([]);
  });
});
