import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { storedZip } from '../lib/zip.fixtures.ts';
import { toTempFile } from '../lib/zip.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import {
  EMPLOYMENT_FILES,
  EMPLOYMENT_SERVICE_FUNCTIONS,
  GOV_ADMIN_FUNCTION,
  GovEmploymentLayoutError,
  LINE_029_REPORTED_FLAGS,
  REPORTED_STAFF_FLAGS,
  TOTAL_STAFF_FUNCTION,
  mergeEmploymentYears,
  readEmploymentLines,
  readGovEmployment,
  sumEmploymentFile,
  sumEmploymentZip,
} from './gov-employment.ts';

const body = (text: string) => Readable.from([Buffer.from(text)]);

/**
 * Builds an 80-character Census Public Employment & Payroll fixed-width record:
 * cols 1-2 state, col 3 type, cols 18-20 function, cols 21-30 full-time, col 32 full flag,
 * cols 47-56 part-time, col 58 part flag, cols 75-80 PID6.
 */
function empLine(opts: {
  state?: string;
  type?: number;
  fn?: string;
  full?: number;
  fullFlag?: string;
  part?: number;
  partFlag?: string;
  pid6?: string;
}): string {
  const chars = Array<string>(80).fill(' ');
  const put = (start: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      chars[start + i] = text[i] ?? ' ';
    }
  };
  put(0, opts.state ?? '10');
  put(2, String(opts.type ?? 2));
  put(17, opts.fn ?? TOTAL_STAFF_FUNCTION);
  put(20, String(opts.full ?? 0).padStart(10));
  put(31, opts.fullFlag ?? 'R');
  put(46, String(opts.part ?? 0).padStart(10));
  put(57, opts.partFlag ?? 'R');
  put(74, opts.pid6 ?? '161529');
  return chars.join('');
}

const empZip = (entryName: string, content: string) =>
  storedZip([{ name: entryName, data: Buffer.from(content) }]);

describe('gov-employment: fixed-width parsing', () => {
  it('streams fixed-width records and marks reported vs imputed flags accurately', async () => {
    const lines = [
      empLine({
        state: '10',
        type: 1,
        fn: '000',
        full: 420,
        fullFlag: 'R',
        part: 35,
        partFlag: 'C',
        pid6: '124143',
      }),
      '',
      empLine({
        state: '10',
        type: 2,
        fn: '062',
        full: 12,
        fullFlag: 'A',
        part: 3,
        partFlag: 'R',
        pid6: '161529',
      }),
      empLine({
        state: '10',
        type: 2,
        fn: '024',
        full: 8,
        fullFlag: 'R',
        part: 14,
        partFlag: 'X',
        pid6: '161529',
      }),
    ];
    const parsed = [];
    for await (const row of readEmploymentLines(body(lines.join('\r\n')))) {
      parsed.push(row);
    }
    expect(parsed).toEqual([
      {
        stateCode: '10',
        type: 1,
        pid6: '124143',
        functionCode: '000',
        fullTime: 420,
        fullTimeFlag: 'R',
        partTime: 35,
        partTimeFlag: 'C',
        reported: true,
      },
      {
        stateCode: '10',
        type: 2,
        pid6: '161529',
        functionCode: '062',
        fullTime: 12,
        fullTimeFlag: 'A',
        partTime: 3,
        partTimeFlag: 'R',
        reported: false,
      },
      {
        stateCode: '10',
        type: 2,
        pid6: '161529',
        functionCode: '024',
        fullTime: 8,
        fullTimeFlag: 'R',
        partTime: 14,
        partTimeFlag: 'X',
        reported: false,
      },
    ]);
    for (const flag of ['C', 'K', 'R', 'T', 'U', 'V', 'Z']) {
      expect(REPORTED_STAFF_FLAGS.has(flag)).toBe(true);
    }
    for (const flag of ['A', 'B', 'D', 'G', 'J', 'P', 'Q', 'X']) {
      expect(REPORTED_STAFF_FLAGS.has(flag)).toBe(false);
    }
  });

  it('rejects short or malformed lines with their 1-based line number', async () => {
    const readAll = async (text: string) => {
      const out = [];
      for await (const row of readEmploymentLines(body(text))) out.push(row);
      return out;
    };
    await expect(readAll(`${empLine({})}\nshort line`)).rejects.toThrow(/line 2/);
    await expect(readAll(empLine({ pid6: '12AB56' }))).rejects.toBeInstanceOf(
      GovEmploymentLayoutError,
    );
    await expect(readAll(empLine({ fn: 'ABC' }))).rejects.toBeInstanceOf(GovEmploymentLayoutError);
  });
});

describe('gov-employment: summing totals and service counts', () => {
  it('sums reported totals (preserving zero totals) and combines split police/fire codes only when all present lines are reported', async () => {
    const lines = [
      // National and state rows are skipped.
      empLine({ state: '00', type: 1, fn: '000', full: 9999, part: 999, pid6: '000001' }),
      empLine({ state: '10', type: 0, fn: '000', full: 5000, part: 500, pid6: '227523' }),
      // City with reported total, both police codes (062+162), both fire codes (024+124), and roads.
      empLine({ state: '10', type: 2, fn: '000', full: 100, part: 20, pid6: '161529' }),
      empLine({ state: '10', type: 2, fn: '062', full: 30, part: 2, pid6: '161529' }),
      empLine({ state: '10', type: 2, fn: '162', full: 5, part: 3, pid6: '161529' }),
      empLine({ state: '10', type: 2, fn: '024', full: 25, part: 0, pid6: '161529' }),
      empLine({ state: '10', type: 2, fn: '124', full: 2, part: 1, pid6: '161529' }),
      empLine({ state: '10', type: 2, fn: '044', full: 10, part: 4, pid6: '161529' }),
      // Small town with a valid reported zero total.
      empLine({ state: '10', type: 2, fn: '000', full: 0, part: 0, pid6: '101812' }),
      // County where police officers (062) are reported but civilian police (162) are imputed -> police omitted!
      empLine({ state: '10', type: 1, fn: '000', full: 80, part: 10, pid6: '124143' }),
      empLine({
        state: '10',
        type: 1,
        fn: '062',
        full: 40,
        part: 0,
        fullFlag: 'R',
        partFlag: 'R',
        pid6: '124143',
      }),
      empLine({
        state: '10',
        type: 1,
        fn: '162',
        full: 6,
        part: 1,
        fullFlag: 'I',
        partFlag: 'R',
        pid6: '124143',
      }),
      // Same county has reported library (052) -> kept.
      empLine({
        state: '10',
        type: 1,
        fn: '052',
        full: 12,
        part: 8,
        fullFlag: 'T',
        partFlag: 'V',
        pid6: '124143',
      }),
    ];

    const sums = await sumEmploymentFile(readEmploymentLines(body(lines.join('\n'))), 2022);
    expect(sums.lines).toBe(13);
    expect(sums.skippedNonLocal).toBe(2);
    expect(sums.skippedImputed).toBe(1);
    expect(sums.units.has('000001')).toBe(false);
    expect(sums.units.has('227523')).toBe(false);

    const city = sums.units.get('161529');
    expect(city?.total).toEqual({ fullTime: 100, partTime: 20, total: 120 });
    expect(city?.services.get('police')).toEqual({
      service: 'police',
      fullTime: 35,
      partTime: 5,
      total: 40,
      functionCodes: ['062', '162'],
    });
    expect(city?.services.get('fire')).toEqual({
      service: 'fire',
      fullTime: 27,
      partTime: 1,
      total: 28,
      functionCodes: ['024', '124'],
    });
    expect(city?.services.get('roads')).toEqual({
      service: 'roads',
      fullTime: 10,
      partTime: 4,
      total: 14,
      functionCodes: ['044'],
    });

    // Small town zero total is kept as a real reported answer.
    expect(sums.units.get('101812')?.total).toEqual({ fullTime: 0, partTime: 0, total: 0 });
    expect(sums.units.get('101812')?.services.size).toBe(0);

    // County with partially imputed police omits police, keeps total and library.
    const county = sums.units.get('124143');
    expect(county?.total).toEqual({ fullTime: 80, partTime: 10, total: 90 });
    expect(county?.services.has('police')).toBe(false);
    expect(county?.services.get('library')).toEqual({
      service: 'library',
      fullTime: 12,
      partTime: 8,
      total: 20,
      functionCodes: ['052'],
    });

    expect(EMPLOYMENT_SERVICE_FUNCTIONS['062']).toBe('police');
    expect(EMPLOYMENT_SERVICE_FUNCTIONS['162']).toBe('police');
    expect(EMPLOYMENT_SERVICE_FUNCTIONS['024']).toBe('fire');
    expect(EMPLOYMENT_SERVICE_FUNCTIONS['124']).toBe('fire');
  });

  it('reads an employment zip and merges 2025 survey with 2022 census (newest wins, census preserved)', async () => {
    const zip2022 = empZip(
      '2022_COG-E/22empst.txt',
      [
        empLine({ state: '10', type: 1, fn: '000', full: 200, part: 30, pid6: '124143' }),
        empLine({ state: '10', type: 1, fn: '062', full: 50, part: 2, pid6: '124143' }),
        empLine({ state: '10', type: 2, fn: '000', full: 4, part: 2, pid6: '101812' }),
      ].join('\r\n'),
    );
    const zip2025 = empZip(
      '2025_individual_unit_files/25empst.txt',
      [
        empLine({ state: '10', type: 1, fn: '000', full: 225, part: 25, pid6: '124143' }),
        empLine({ state: '10', type: 1, fn: '062', full: 58, part: 4, pid6: '124143' }),
      ].join('\r\n'),
    );

    const temp22 = await toTempFile(Readable.from([zip2022]), '.zip');
    const temp25 = await toTempFile(Readable.from([zip2025]), '.zip');
    try {
      const sums22 = await sumEmploymentZip(temp22.path, 2022);
      const sums25 = await sumEmploymentZip(temp25.path, 2025);
      const spec22 = EMPLOYMENT_FILES.find((f) => f.year === 2022);
      const spec25 = EMPLOYMENT_FILES.find((f) => f.year === 2025);
      if (spec22 === undefined || spec25 === undefined) throw new Error('missing specs');

      const merged = mergeEmploymentYears([
        { spec: spec22, sums: sums22, checkedAt: '2026-11-01T00:00:00.000Z' },
        { spec: spec25, sums: sums25, checkedAt: '2026-12-01T00:00:00.000Z' },
      ]);

      // County: 2025 wins, 2022 kept in history
      const county = merged.get('124143');
      expect(county?.total).toMatchObject({ year: 2025, fullTime: 225, partTime: 25, total: 250 });
      expect(county?.totalHistory.map((h) => [h.year, h.total])).toEqual([
        [2025, 250],
        [2022, 230],
      ]);
      expect(county?.services.get('police')).toMatchObject({ year: 2025, total: 62 });
      expect(county?.serviceHistory.get('police')?.map((h) => [h.year, h.total])).toEqual([
        [2025, 62],
        [2022, 52],
      ]);

      // Small town absent in 2025 survey keeps its 2022 census count
      expect(merged.get('101812')?.total).toMatchObject({ year: 2022, total: 6 });
    } finally {
      await temp22.remove();
      await temp25.remove();
    }
  });

  it('refuses a zip missing the employment data file', async () => {
    const empty = await toTempFile(
      Readable.from([storedZip([{ name: 'readme.txt', data: Buffer.from('hi') }])]),
      '.zip',
    );
    try {
      await expect(sumEmploymentZip(empty.path, 2022)).rejects.toBeInstanceOf(
        GovEmploymentLayoutError,
      );
    } finally {
      await empty.remove();
    }
  });
});

describe('gov-employment: run inputs', () => {
  it('reads available employment zips once per run and falls back gracefully when one is absent', async () => {
    const zip22 = empZip(
      '2022_COG-E/22empst.txt',
      `${empLine({ state: '10', type: 1, fn: '000', full: 90, part: 10, pid6: '124143' })}\r\n`,
    );
    const spec22 = EMPLOYMENT_FILES.find((f) => f.year === 2022);
    const { ctx } = scriptedRun((url) =>
      url === spec22?.url
        ? { kind: 'body', contentType: 'application/zip', body: zip22 }
        : undefined,
    );
    const first = readGovEmployment(ctx);
    expect(readGovEmployment(ctx)).toBe(first);
    const inputs = await first;
    expect(inputs.used).toEqual([['gov-employment', '2022']]);
    expect(inputs.merged.get('124143')?.total).toMatchObject({ year: 2022, total: 100 });
  });

  it('keeps function 029 (Other Government Administration) with strict flags excluding T and preserves zero counts across years', async () => {
    expect(GOV_ADMIN_FUNCTION).toBe('029');
    expect(LINE_029_REPORTED_FLAGS.has('T')).toBe(false);
    for (const flag of ['C', 'K', 'R', 'U', 'V', 'Z']) {
      expect(LINE_029_REPORTED_FLAGS.has(flag)).toBe(true);
    }

    const lines2022 = [
      // City with reported 000 total (1 full-time) and line 029 (0 full-time, 5 part-time, flag R)
      empLine({ state: '24', type: 2, fn: '000', full: 1, part: 25, pid6: '167613' }),
      empLine({
        state: '24',
        type: 2,
        fn: '029',
        full: 0,
        part: 5,
        fullFlag: 'R',
        partFlag: 'R',
        pid6: '167613',
      }),
      // Town with line 029 flag T -> excluded from govAdmin while total 000 with T is kept
      empLine({
        state: '24',
        type: 3,
        fn: '000',
        full: 0,
        part: 6,
        fullFlag: 'T',
        partFlag: 'T',
        pid6: '168528',
      }),
      empLine({
        state: '24',
        type: 3,
        fn: '029',
        full: 0,
        part: 4,
        fullFlag: 'T',
        partFlag: 'R',
        pid6: '168528',
      }),
      // County with zero-zero line 029 -> preserved as a valid reported count
      empLine({
        state: '24',
        type: 1,
        fn: '029',
        full: 0,
        part: 0,
        fullFlag: 'Z',
        partFlag: 'Z',
        pid6: '171339',
      }),
    ];
    const lines2025 = [
      // Newer 2025 survey updates city line 029 to 2 full-time, 1 part-time
      empLine({
        state: '24',
        type: 2,
        fn: '029',
        full: 2,
        part: 1,
        fullFlag: 'C',
        partFlag: 'V',
        pid6: '167613',
      }),
    ];

    const sums22 = await sumEmploymentFile(readEmploymentLines(body(lines2022.join('\n'))), 2022);
    const sums25 = await sumEmploymentFile(readEmploymentLines(body(lines2025.join('\n'))), 2025);

    expect(sums22.units.get('167613')?.govAdmin).toEqual({ fullTime: 0, partTime: 5, total: 5 });
    expect(sums22.units.get('168528')?.total).toEqual({ fullTime: 0, partTime: 6, total: 6 });
    expect(sums22.units.get('168528')?.govAdmin).toBeNull();
    expect(sums22.units.get('171339')?.govAdmin).toEqual({ fullTime: 0, partTime: 0, total: 0 });

    const spec22 = EMPLOYMENT_FILES.find((f) => f.year === 2022);
    const spec25 = EMPLOYMENT_FILES.find((f) => f.year === 2025);
    if (spec22 === undefined || spec25 === undefined) throw new Error('missing specs');
    const merged = mergeEmploymentYears([
      { spec: spec22, sums: sums22, checkedAt: '2026-11-01T00:00:00.000Z' },
      { spec: spec25, sums: sums25, checkedAt: '2026-12-01T00:00:00.000Z' },
    ]);
    expect(merged.get('167613')?.govAdmin).toMatchObject({
      year: 2025,
      fullTime: 2,
      partTime: 1,
      total: 3,
    });
    expect(merged.get('167613')?.govAdminHistory?.map((h) => [h.year, h.fullTime])).toEqual([
      [2025, 2],
      [2022, 0],
    ]);
    expect(merged.get('171339')?.govAdmin).toMatchObject({
      year: 2022,
      fullTime: 0,
      partTime: 0,
      total: 0,
    });
  });
});
