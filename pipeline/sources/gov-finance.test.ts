import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { PIPELINE_STATES } from '../lib/states.ts';
import { writeXlsx } from '../lib/xlsx.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import { toTempFile } from '../lib/zip.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import {
  GovFinanceLayoutError,
  SCHOOL_FINANCE_2022,
  SUMMARY_2022,
  SummaryLayoutError,
  UNIT_FILES,
  isImputedFlag,
  isUnitImputed,
  localDirectThousands,
  mergeUnitFunctionSpending,
  readGovFinance,
  readItemLines,
  readSchoolTotals2022,
  readStateLevelLocalDirect,
  readStateLevelZip,
  readSummaryLocalDirect,
  readUnitList,
  schoolKey,
  sumFunctionSpending,
  sumUnitFile,
  sumUnitFileZip,
  totalThousands,
} from './gov-finance.ts';
import { SCHOOL_FINANCE_HEADER } from './school-finance.ts';

const FIXTURE = join(
  import.meta.dirname,
  '__fixtures__',
  'gov-finance',
  '2022-individual-unit-file-de.zip',
);
const STATE_LEVEL_FIXTURE = join(
  import.meta.dirname,
  '__fixtures__',
  'gov-finance',
  '22statetypepu-de.txt',
);
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** A state by level line: FIPS, level, item code, the amount right-aligned in 13, CV and year. */
const levelLine = (fips: string, level: number, item: string, amount: number) =>
  `${fips}${String(level)} ${item}${String(amount).padStart(13)}${'0.00'.padStart(12)} 22`;

/** A 2022 zip with one data line of Kent County and, when given, a state by level file. */
const censusZip = (stateLevel: string | null) =>
  storedZip([
    {
      name: '2022_Individual_Unit_files/2022FinEstDAT_07152026modp.txt',
      data: Buffer.from(`${record('101001124143', 'E89', 1000)}\r\n`),
    },
    ...(stateLevel === null
      ? []
      : [{ name: '2022_Individual_Unit_files/22statetypepu.txt', data: Buffer.from(stateLevel) }]),
  ]);

async function fixtureBytes(): Promise<Uint8Array> {
  return (await readSavedSample(FIXTURE)).bytes;
}

const body = (text: string) => Readable.from([Buffer.from(text)]);

/** A one-line data record: ID, item code, the amount right-aligned in 12, the year and a flag. */
const record = (id: string, item: string, amount: number, year = 2022, flag = 'R') =>
  `${id}${item}${String(amount).padStart(12)}${String(year)}${flag}`;

type Cell = string | number | null;

/**
 * A summary sheet in the layout of the 2022 table: the area names, the level, the amount kind,
 * and line 56 with each state's local amount 1000 + its alphabetical index.
 */
function summaryRows(change?: (rows: Cell[][]) => void): Cell[][] {
  const names = [...PIPELINE_STATES.map((state) => state.name)].sort();
  const areas = ['United States Total', ...names];
  const nameRow: Cell[] = [null, 'Description'];
  const levelRow: Cell[] = [null, null];
  const kindRow: Cell[] = [null, null];
  const header: Cell[] = ['Line', 'Description'];
  const line: Cell[] = [56, '     Direct expenditure'];
  areas.forEach((area, k) => {
    nameRow.push(area, null, null, null, null);
    levelRow.push('State & local', 'State & local', ' State', ' Local', ' Local');
    kindRow.push('amount1', 'CV', 'amount', 'amount1', 'CV');
    header.push(...[1, 2, 3, 4, 5].map((n) => `C${String(5 * k + n)}`));
    line.push(9_000_000, 0, 8_000_000, k === 0 ? 999_999 : 1000 + k - 1, 0);
  });
  const rows: Cell[][] = [
    [
      null,
      'Table 1.  State and Local Government Finances by Level of Government and by State: 2022',
    ],
    nameRow,
    levelRow,
    kindRow,
    header,
    [54, '           Expenditure1', 1, 2, 3, 4, 5],
    line,
  ];
  change?.(rows);
  return rows;
}

const summaryWorkbook = (change?: (rows: Cell[][]) => void) =>
  writeXlsx([{ name: SUMMARY_2022.sheet, rows: summaryRows(change) }]);

function schoolRow(values: Partial<Record<(typeof SCHOOL_FINANCE_HEADER)[number], Cell>>): Cell[] {
  return SCHOOL_FINANCE_HEADER.map((name) => values[name] ?? null);
}

const schoolWorkbook = (rows: Cell[][], header: Cell[] = [...SCHOOL_FINANCE_HEADER]) =>
  writeXlsx([{ name: SCHOOL_FINANCE_2022.sheet, rows: [header, ...rows] }]);

describe('gov-finance: the unit file', () => {
  it('the saved Delaware cut of the 2022 file parses to the sums worked out by hand', async () => {
    const temp = await toTempFile(Readable.from([Buffer.from(await fixtureBytes())]), '.zip');
    let sums;
    try {
      sums = await sumUnitFileZip(temp.path);
    } finally {
      await temp.remove();
    }
    expect(sums.lines).toBe(55);
    expect(sums.unlisted).toBe(0);
    expect(sums.unknownCodes).toEqual([]);
    const units = sums.units.get('10');
    // Kent County: E23 2913, E29 4819, E31 214, E32 7437, E44 1128, E50 872, E52 1799, E59 276,
    // E61 2570, E62 12401, E66 2408, E80 14671, E81 5210, E89 3628, F80 18186, F89 10632 and
    // I89 1856 thousand dollars; its other 17 lines are debt and revenue.
    const kent = units?.get('124143');
    expect(kent).toMatchObject({
      id: '101001124143',
      type: 1,
      year: 2022,
      directThousands: 91_020,
      intergovernmentalThousands: 0,
      expenditureItems: 17,
    });
    // Caesar Rodney School District: E12 135903, F12 8769, I89 716 direct; Q12 4239
    // intergovernmental.
    const caesar = units?.get('101855');
    expect(caesar).toMatchObject({
      type: 5,
      directThousands: 145_388,
      intergovernmentalThousands: 4239,
    });
    expect(caesar === undefined ? null : totalThousands(caesar)).toBe(149_627);
    // Farmington Town: E89 2; T99 7 is a tax.
    expect(units?.get('101812')).toMatchObject({ directThousands: 2, expenditureItems: 1 });
    // Hartly Tax Ditch has only its property tax line: no expenditure stated.
    expect(units?.get('101829')).toMatchObject({ directThousands: 0, expenditureItems: 0 });
    // The state government (E27 42682; M21 2309 and M27 60) is not a local unit.
    expect(units?.get('227523')).toMatchObject({
      type: 0,
      directThousands: 42_682,
      intergovernmentalThousands: 2369,
    });
    expect(localDirectThousands(units)).toBe(91_020 + 145_388 + 2);
    // Character 32 distinguishes reported ('R') from Census-imputed ('I') units while keeping all
    // units in the state local direct total.
    expect(kent).toBeDefined();
    expect(caesar).toBeDefined();
    if (kent !== undefined && caesar !== undefined) {
      expect(kent.imputedThousands).toBe(91_020);
      expect(kent.imputedItems).toBe(17);
      expect(isUnitImputed(kent)).toBe(true);
      expect(caesar.imputedThousands).toBe(0);
      expect(caesar.imputedItems).toBe(0);
      expect(isUnitImputed(caesar)).toBe(false);
    }
  });

  it('reads character 32 reported vs imputed flags and handles two-character flags', async () => {
    const lines = [
      record('101001111111', 'E89', 500, 2024, 'R'),
      record('101001111111', 'F89', 100, 2024, 'RR'),
      record('101001222222', 'E89', 700, 2024, 'I'),
      record('101001222222', 'F89', 300, 2024, 'IM'),
      record('101001333333', 'E89', 600, 2024, 'I'),
      record('101001333333', 'F89', 400, 2024, 'R'),
      record('101001444444', 'E89', 400, 2024, 'I'),
      record('101001444444', 'F89', 600, 2024, 'R'),
      record('101001555555', 'E89', 250, 2024, 'A'),
    ];
    const parsed = [];
    for await (const line of readItemLines(body(lines.join('\r\n')))) parsed.push(line);
    expect(parsed.map((line) => line.flag)).toEqual([
      'R',
      'RR',
      'I',
      'IM',
      'I',
      'R',
      'I',
      'R',
      'A',
    ]);
    expect(isImputedFlag('R')).toBe(false);
    expect(isImputedFlag('A')).toBe(false);
    expect(isImputedFlag('I')).toBe(true);
    expect(isImputedFlag('IM')).toBe(true);

    const sums = await sumUnitFile(readItemLines(body(lines.join('\n'))), null);
    const de = sums.units.get('10');
    const reported = de?.get('111111');
    const allImputed = de?.get('222222');
    const mostlyImputed = de?.get('333333');
    const mostlyReported = de?.get('444444');
    const analyst = de?.get('555555');
    expect(reported !== undefined && isUnitImputed(reported)).toBe(false);
    expect(allImputed !== undefined && isUnitImputed(allImputed)).toBe(true);
    expect(mostlyImputed !== undefined && isUnitImputed(mostlyImputed)).toBe(true);
    expect(mostlyReported !== undefined && isUnitImputed(mostlyReported)).toBe(false);
    expect(analyst !== undefined && isUnitImputed(analyst)).toBe(false);
    // State local direct sum still includes all units for the aggregate check.
    expect(localDirectThousands(de)).toBe(600 + 1000 + 1000 + 1000 + 250);
  });

  it('amounts are signed thousands of dollars, and a blank line is passed over', async () => {
    const lines = [
      record('102003161529', 'E03', -17),
      '',
      record('102003161529', 'E89', 1027008),
      `${record('102003161529', 'F89', 5)}R`,
    ];
    const read = [];
    for await (const line of readItemLines(body(lines.join('\r\n')))) read.push(line);
    expect(read.map((line) => [line.item, line.amountThousands, line.amountCents])).toEqual([
      ['E03', -17, -1_700_000],
      ['E89', 1_027_008, 102_700_800_000],
      ['F89', 5, 500_000],
    ]);
    expect(read[0]).toMatchObject({ fips: '10', type: 2, pid6: '161529', year: 2022 });
    const sums = await sumUnitFile(readItemLines(body(lines.join('\n'))), null);
    expect(sums.units.get('10')?.get('161529')?.directThousands).toBe(1_027_008 - 17 + 5);
  });

  it('a line off the layout fails with its line number', async () => {
    const read = async (text: string) => {
      const lines = [];
      for await (const line of readItemLines(body(text))) lines.push(line);
      return lines;
    };
    await expect(read(`${record('102003161529', 'E03', 1)}\n1020031615E031`)).rejects.toThrow(
      /line 2/,
    );
    await expect(read(record('10200316152X', 'E03', 1))).rejects.toBeInstanceOf(
      GovFinanceLayoutError,
    );
    await expect(read('102003161529E03       1.5002022R')).rejects.toBeInstanceOf(
      GovFinanceLayoutError,
    );
  });

  it('a line whose ID the unit list lacks is counted and not summed', async () => {
    const listed = await readUnitList(body('102003161529WILMINGTON CITY\r\n\r\n'));
    expect([...listed]).toEqual(['102003161529']);
    const sums = await sumUnitFile(
      readItemLines(
        body([record('102003161529', 'E03', 4), record('102003161530', 'E03', 9)].join('\n')),
      ),
      listed,
    );
    expect(sums.unlisted).toBe(1);
    expect(sums.units.get('10')?.has('161530')).toBe(false);
    await expect(readUnitList(body('ABC'))).rejects.toBeInstanceOf(GovFinanceLayoutError);
  });

  it('the unit files are the 2022 census and the annual surveys after it, newest first', () => {
    expect(UNIT_FILES.map((file) => [file.dataset, file.year])).toEqual([
      ['gov-finance-2024', 2024],
      ['gov-finance-2023', 2023],
      ['gov-finance', 2022],
    ]);
  });

  it('keeps the 2-digit function code and sums E, F and G spending per unit with imputed flags', async () => {
    const temp = await toTempFile(Readable.from([Buffer.from(await fixtureBytes())]), '.zip');
    let sums;
    try {
      sums = await sumUnitFileZip(temp.path);
    } finally {
      await temp.remove();
    }
    const kent = sums.units.get('10')?.get('124143');
    // Kent County (all 2022 fixture lines carry flag I): E80 14671 + F80 18186 = 32857 sewerage; E62 12401 police.
    expect(kent?.functions?.get('80')).toEqual({
      functionCode: '80',
      amountThousands: 32_857,
      amountCents: 3_285_700_000,
      imputed: true,
    });
    expect(kent?.functions?.get('62')).toEqual({
      functionCode: '62',
      amountThousands: 12_401,
      amountCents: 1_240_100_000,
      imputed: true,
    });
    // General NEC (E89/F89) and interest (I89) are not tracked office functions.
    expect(kent?.functions?.has('89')).toBe(false);

    // Direct E + F + G summation via sumFunctionSpending, including imputed propagation.
    const rawLines = [
      record('101001124143', 'E62', 100, 2022, 'R'),
      record('101001124143', 'F62', 25, 2022, 'R'),
      record('101001124143', 'G62', 15, 2022, 'R'),
      record('101001124143', 'E24', 50, 2022, 'R'),
      record('101001124143', 'F24', 10, 2022, 'I'),
      record('101001124143', 'M62', 999, 2022, 'R'),
      record('101001124143', 'E44', -5, 2022, 'R'),
    ];
    const parsed = [];
    for await (const line of readItemLines(body(rawLines.join('\n')))) parsed.push(line);
    expect(parsed[0]).toMatchObject({ functionCode: '62', flag: 'R', imputed: false });
    expect(parsed[4]).toMatchObject({ functionCode: '24', flag: 'I', imputed: true });

    const fnSums = await sumFunctionSpending(readItemLines(body(rawLines.join('\n'))), null);
    const countyFns = fnSums.get('10124143');
    expect(countyFns?.get('62')).toEqual({
      functionCode: '62',
      amountThousands: 140,
      amountCents: 14_000_000,
      imputed: false,
    });
    expect(countyFns?.get('24')).toEqual({
      functionCode: '24',
      amountThousands: 60,
      amountCents: 6_000_000,
      imputed: true,
    });
    expect(countyFns?.has('44')).toBe(false);
  });

  it('merges FY2022 and FY2024 function spending so newest reported year wins while keeping trend history', async () => {
    const spec2024 = UNIT_FILES.find((f) => f.year === 2024);
    const spec2022 = UNIT_FILES.find((f) => f.year === 2022);
    if (spec2024 === undefined || spec2022 === undefined) throw new Error('missing specs');

    const fy2022 = await sumUnitFile(
      readItemLines(
        body(
          [
            // County reported in both 2022 and 2024
            record('101001124143', 'E62', 12_000, 2022, 'R'),
            record('101001124143', 'F62', 400, 2022, 'R'),
            // County fire: reported in 2022, imputed in 2024 -> 2022 must win
            record('101001124143', 'E24', 3_000, 2022, 'R'),
            // Small town: present only in 2022 census (absent in 2024 survey) -> preserved
            record('102001101812', 'E44', 250, 2022, 'R'),
            // State government (type 0): skipped by localOnly default
            record('100000227523', 'E62', 99_000, 2022, 'R'),
          ].join('\n'),
        ),
      ),
      null,
    );
    const fy2024 = await sumUnitFile(
      readItemLines(
        body(
          [
            record('101001124143', 'E62', 14_500, 2024, 'R'),
            record('101001124143', 'E24', 3_200, 2024, 'I'),
          ].join('\n'),
        ),
      ),
      null,
    );

    const merged = mergeUnitFunctionSpending([
      { spec: spec2022, sums: fy2022, checkedAt: '2026-11-01T00:00:00.000Z' },
      { spec: spec2024, sums: fy2024, checkedAt: '2026-12-01T00:00:00.000Z' },
    ]);

    // State government excluded by default
    expect(merged.has('10227523')).toBe(false);

    // County police: FY2024 wins, both FY2024 and FY2022 kept in history
    const police = merged.get('10124143')?.get('62');
    expect(police?.current).toMatchObject({
      year: 2024,
      amountThousands: 14_500,
      amountCents: 1_450_000_000,
      imputed: false,
      dataset: 'gov-finance-2024',
    });
    expect(police?.history.map((h) => [h.year, h.amountThousands])).toEqual([
      [2024, 14_500],
      [2022, 12_400],
    ]);

    // County fire: imputed 2024 skipped, reported 2022 wins
    const fire = merged.get('10124143')?.get('24');
    expect(fire?.current).toMatchObject({ year: 2022, amountThousands: 3_000, imputed: false });
    expect(fire?.history.map((h) => h.year)).toEqual([2022]);

    // Small town absent from FY2024 survey keeps FY2022 census figure
    const townRoads = merged.get('10101812')?.get('44');
    expect(townRoads?.current).toMatchObject({ year: 2022, amountThousands: 250, imputed: false });

    // With includeImputed: true, history includes 2024 imputed while current still prefers reported 2022
    const withImputed = mergeUnitFunctionSpending(
      [
        { spec: spec2022, sums: fy2022, checkedAt: '2026-11-01T00:00:00.000Z' },
        { spec: spec2024, sums: fy2024, checkedAt: '2026-12-01T00:00:00.000Z' },
      ],
      { includeImputed: true },
    );
    const fireAll = withImputed.get('10124143')?.get('24');
    expect(fireAll?.current.year).toBe(2022);
    expect(fireAll?.history.map((h) => [h.year, h.imputed])).toEqual([
      [2024, true],
      [2022, false],
    ]);
  });
});

describe('gov-finance: the state by level file', () => {
  it('the saved Delaware cut sums its level 3 direct expenditure codes', async () => {
    const read = await readStateLevelLocalDirect(
      Readable.from([Buffer.from((await readSavedSample(STATE_LEVEL_FIXTURE)).bytes)]),
    );
    // E 3,761,678 + F 482,016 + I 80,454 thousand dollars at level 3. The X codes (35,078, local
    // retirement systems the unit file does not carry), revenue and debt codes, the level 1 lines
    // and the United States line are not summed.
    expect([...read]).toEqual([['DE', 4_324_148]]);
  });

  it('only level 3 and only direct expenditure codes count, by FIPS state', async () => {
    const text = [
      levelLine('10', 3, 'E89', 700),
      levelLine('10', 3, 'F12', -50),
      levelLine('10', 3, 'M21', 9000),
      levelLine('10', 3, 'X01', 9000),
      levelLine('10', 1, 'E89', 9000),
      levelLine('51', 3, 'I89', 25),
      levelLine('00', 3, 'E89', 9000),
      '',
    ].join('\r\n');
    const read = await readStateLevelLocalDirect(body(text));
    expect([...read]).toEqual([
      ['DE', 650],
      ['VA', 25],
    ]);
  });

  it('a line not of the layout is refused with its number', async () => {
    const good = levelLine('10', 3, 'E89', 1);
    await expect(readStateLevelLocalDirect(body(`${good}\n${good.slice(0, 34)}`))).rejects.toThrow(
      /line 2/,
    );
    await expect(
      readStateLevelLocalDirect(body(levelLine('1A', 3, 'E89', 1))),
    ).rejects.toBeInstanceOf(GovFinanceLayoutError);
    await expect(
      readStateLevelLocalDirect(body(levelLine('10', 3, 'E89', 1).replace('    1', '  1.5'))),
    ).rejects.toBeInstanceOf(GovFinanceLayoutError);
  });

  it('a zip without the file reads as none; a zip with it is read', async () => {
    const without = await toTempFile(Readable.from([censusZip(null)]), '.zip');
    const withFile = await toTempFile(
      Readable.from([censusZip(levelLine('10', 3, 'E89', 1000))]),
      '.zip',
    );
    try {
      expect(await readStateLevelZip(without.path)).toBeNull();
      expect([...((await readStateLevelZip(withFile.path)) ?? [])]).toEqual([['DE', 1000]]);
    } finally {
      await without.remove();
      await withFile.remove();
    }
  });
});

describe('gov-finance: the summary table', () => {
  it('reads each state local direct expenditure from line 56 by the area names', async () => {
    const read = await readSummaryLocalDirect(
      Readable.from([Buffer.from(await summaryWorkbook())]),
    );
    expect(read.size).toBe(51);
    // Alabama is the first state, Delaware the eighth, the District of Columbia the ninth.
    expect(read.get('AL')).toBe(1000);
    expect(read.get('DE')).toBe(1007);
    expect(read.get('DC')).toBe(1008);
    expect(read.get('WY')).toBe(1050);
  });

  it('a moved column or a missing state is refused', async () => {
    const moved = await summaryWorkbook((rows) => {
      const names = rows[1];
      if (names === undefined) throw new Error('the sheet has a names row');
      names.splice(2, 0, null);
    });
    await expect(
      readSummaryLocalDirect(Readable.from([Buffer.from(moved)])),
    ).rejects.toBeInstanceOf(SummaryLayoutError);
    const missing = await summaryWorkbook((rows) => {
      const names = rows[1];
      if (names === undefined) throw new Error('the sheet has a names row');
      names[names.indexOf('Wyoming')] = 'Wyoming Territory';
    });
    await expect(readSummaryLocalDirect(Readable.from([Buffer.from(missing)]))).rejects.toThrow(
      /50 of 51/,
    );
    const noLine = await summaryWorkbook((rows) => {
      rows.pop();
    });
    await expect(
      readSummaryLocalDirect(Readable.from([Buffer.from(noLine)])),
    ).rejects.toBeInstanceOf(SummaryLayoutError);
  });
});

describe('gov-finance: the 2022 school finance file', () => {
  it('reads TOTALEXP by FIPST and PID6, padding numeric codes', async () => {
    const bytes = await schoolWorkbook([
      schoolRow({
        STATE: '08',
        PID6: '101855',
        UNIT_TYPE: '5',
        FIPST: '10',
        YRDATA: 22,
        TOTALEXP: 149627,
      }),
      schoolRow({
        STATE: '01',
        PID6: 100191,
        UNIT_TYPE: 5,
        FIPST: 1,
        YRDATA: 22,
        TOTALEXP: 446541,
      }),
      schoolRow({ PID6: '100192', FIPST: '01', TOTALEXP: 'n/a' }),
      schoolRow({}),
    ]);
    const read = await readSchoolTotals2022(Readable.from([Buffer.from(bytes)]));
    expect(read.totals.get(schoolKey('10', '101855'))).toEqual({
      thousands: 149_627,
      printed: '149627',
    });
    expect(read.totals.get('01100191')?.thousands).toBe(446_541);
    expect(read.totals.size).toBe(2);
    expect(read.skipped).toBe(1);
  });

  it('a header other than the 2024 file first 32 columns is refused', async () => {
    const header = [...SCHOOL_FINANCE_HEADER] as Cell[];
    header[31] = 'TOTAL_EXP';
    await expect(
      readSchoolTotals2022(Readable.from([Buffer.from(await schoolWorkbook([], header))])),
    ).rejects.toBeInstanceOf(GovFinanceLayoutError);
  });
});

describe('gov-finance: the run inputs', () => {
  it('reads each file once per run, and a file it cannot get is left out', async () => {
    const zip = await fixtureBytes();
    const summary = await summaryWorkbook();
    const school = await schoolWorkbook([
      schoolRow({ PID6: '101855', FIPST: '10', TOTALEXP: 149627 }),
    ]);
    const census = UNIT_FILES.find((file) => file.year === 2022);
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === census?.url) return { kind: 'body', contentType: 'application/zip', body: zip };
      if (url === SUMMARY_2022.url) return { kind: 'body', contentType: XLSX, body: summary };
      if (url === SCHOOL_FINANCE_2022.url) return { kind: 'body', contentType: XLSX, body: school };
      return undefined;
    });
    const first = readGovFinance(ctx);
    expect(readGovFinance(ctx)).toBe(first);
    const inputs = await first;
    expect(inputs.unitFiles.map((file) => file.spec.dataset)).toEqual(['gov-finance']);
    expect(inputs.unitFiles[0]?.checkedAt).toBe('2026-11-26T00:00:00.000Z');
    expect(inputs.unknownCodes).toEqual([]);
    // The saved cut holds no state by level file: the check has no reference.
    expect(inputs.aggregate).toBeNull();
    expect(inputs.summary?.localDirect.get('DE')).toBe(1007);
    expect(inputs.school2022?.totals.get('10101855')?.thousands).toBe(149_627);
    expect(inputs.used).toEqual([
      ['gov-finance', '2022'],
      ['gov-finance-summary-2022', '2022'],
      ['school-finance-2022', '2022'],
    ]);
    // Each of the five files was asked for once.
    expect(fetcher.requests.map((request) => request.url).sort()).toEqual(
      [...UNIT_FILES.map((file) => file.url), SUMMARY_2022.url, SCHOOL_FINANCE_2022.url].sort(),
    );
  });

  it('with no file at all, every part is absent', async () => {
    const { ctx } = scriptedRun(() => undefined);
    const inputs = await readGovFinance(ctx);
    expect(inputs).toEqual({
      unitFiles: [],
      unknownCodes: [],
      aggregate: null,
      summary: null,
      school2022: null,
      used: [],
    });
  });

  it("the census year's zip gives the aggregate reference, dated as the zip", async () => {
    const zip = censusZip(levelLine('10', 3, 'E89', 1000));
    const census = UNIT_FILES.find((file) => file.year === 2022);
    const { ctx } = scriptedRun((url) =>
      url === census?.url ? { kind: 'body', contentType: 'application/zip', body: zip } : undefined,
    );
    const inputs = await readGovFinance(ctx);
    expect(inputs.unitFiles.map((file) => file.spec.dataset)).toEqual(['gov-finance']);
    expect(inputs.aggregate).toEqual({
      localDirect: new Map([['DE', 1000]]),
      checkedAt: inputs.unitFiles[0]?.checkedAt,
    });
    expect(inputs.summary).toBeNull();
  });
});
