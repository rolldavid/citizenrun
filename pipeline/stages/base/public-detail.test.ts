import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import type { PipelineEnv } from '../../env.ts';
import { readNdjsonGz } from '../../lib/ndjson.ts';
import { NO_FETCHER, createRunContext } from '../../lib/runner.ts';
import {
  mergeEmploymentYears,
  readEmploymentLines,
  sumEmploymentFile,
} from '../../sources/gov-employment.ts';
import type { GovEmploymentInputs } from '../../sources/gov-employment.ts';
import { EMPLOYMENT_FILES } from '../../sources/gov-employment.ts';
import { readDetailedItemLines, sumUnitFinanceDetail } from '../../sources/gov-finance-detail.ts';
import type { GovFinanceDetailInputs } from '../../sources/gov-finance-detail.ts';
import { UNIT_FILES, readItemLines, sumUnitFile } from '../../sources/gov-finance.ts';
import type { GovFinanceInputs } from '../../sources/gov-finance.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import {
  PublicEmploymentDetailRowSchema,
  PublicFinanceDetailRowSchema,
  buildPublicEmploymentDetailRows,
  buildPublicFinanceDetailRows,
  collectAndWritePublicDetail,
} from './public-detail.ts';

const unitLine = (id: string, item: string, thousands: number, year: number, flag = 'R'): string =>
  `${id}${item}${String(thousands).padStart(12)}${String(year)}${flag}`;

function empLine(
  stateCode: string,
  type: number,
  fnCode: string,
  fullTime: number,
  partTime: number,
  pid6: string,
  flag = 'R',
): string {
  const buf = Array<string>(80).fill(' ');
  const write = (start: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) buf[start + i] = text[i] ?? ' ';
  };
  write(0, stateCode);
  write(2, String(type));
  write(17, fnCode);
  write(20, String(fullTime).padStart(10));
  write(31, flag);
  write(46, String(partTime).padStart(10));
  write(57, flag);
  write(74, pid6);
  return buf.join('');
}

describe('public finance and employment detail collector', () => {
  it('builds sorted finance detail rows from Census detail, multi-year function spending, and F-33 detail', async () => {
    const spec2022 = UNIT_FILES.find((f) => f.year === 2022);
    if (spec2022 === undefined) throw new Error('missing 2022 spec');

    const rawLines = [
      unitLine('101001100001', 'E62', 1200, 2022, 'R'), // Police protection
      unitLine('101001100001', 'T01', 3500, 2022, 'R'), // Property tax
      unitLine('101001100001', '49U', 8000, 2022, 'R'), // Long-term debt
      unitLine('101001100001', 'E24', 500, 2022, 'I'), // Imputed fire — omitted
    ].join('\n');

    const sums = await sumUnitFile(readItemLines(Readable.from([rawLines])), null);
    const detail = await sumUnitFinanceDetail(
      readDetailedItemLines(Readable.from([rawLines])),
      null,
    );

    const finance: GovFinanceInputs = {
      unitFiles: [{ spec: spec2022, sums, checkedAt: '2026-12-25T00:00:00.000Z' }],
      unknownCodes: [],
      aggregate: null,
      summary: null,
      school2022: null,
      used: [],
    };
    const financeDetail: GovFinanceDetailInputs = {
      files: [{ spec: spec2022, detail, checkedAt: '2026-12-25T00:00:00.000Z' }],
    };

    const built = buildPublicFinanceDetailRows({
      fips: '10',
      pid6s: new Set(['100001']),
      finance,
      financeDetail,
      schoolDetail: null,
    });

    expect(built.financeDetailFacts).toBe(3);
    expect(built.functionSpendingRows).toBe(1);
    expect(built.rows.some((r) => r.code === '62' && r.amount_cents === 120_000_000)).toBe(true);
    expect(built.rows.some((r) => r.kind === 'tax' && r.code === 'property')).toBe(true);
    expect(built.rows.some((r) => r.kind === 'debt' && r.code === '49U')).toBe(true);
    // Imputed line (E24) is excluded from both detail facts and function spending.
    expect(built.rows.some((r) => r.code === '24')).toBe(false);
  });

  it('builds sorted employment detail rows for reported totals and service functions', async () => {
    const spec2022 = EMPLOYMENT_FILES.find((f) => f.year === 2022);
    if (spec2022 === undefined) throw new Error('missing 2022 employment spec');

    const text = [
      empLine('10', 1, '000', 400, 50, '100001'),
      empLine('10', 1, '062', 90, 5, '100001'),
      empLine('10', 1, '024', 60, 0, '100001', 'I'), // imputed — omitted
    ].join('\n');

    const sums = await sumEmploymentFile(readEmploymentLines(Readable.from([text])), 2022);
    const files = [{ spec: spec2022, sums, checkedAt: '2026-12-25T00:00:00.000Z' }];
    const employment: GovEmploymentInputs = {
      files,
      merged: mergeEmploymentYears(files),
      used: [['gov-employment', '2022']],
    };

    const built = buildPublicEmploymentDetailRows({
      pid6s: new Set(['100001']),
      employment,
    });

    expect(built.employmentUnits).toBe(1);
    expect(built.rows).toHaveLength(2);
    expect(built.rows.find((r) => r.service === 'total')).toMatchObject({
      full_time: 400,
      part_time: 50,
      total: 450,
    });
    expect(built.rows.find((r) => r.service === 'police')).toMatchObject({
      full_time: 90,
      part_time: 5,
      total: 95,
    });
    expect(built.rows.every((r) => PublicEmploymentDetailRowSchema.safeParse(r).success)).toBe(
      true,
    );
  });

  it('writes compressed finance detail NDJSON.gz to bucket when function spending rows exist', async () => {
    const spec2022 = UNIT_FILES.find((f) => f.year === 2022);
    if (spec2022 === undefined) throw new Error('missing 2022 spec');
    const rawLines = unitLine('101001100001', 'E62', 500, 2022, 'R');
    const sums = await sumUnitFile(readItemLines(Readable.from([rawLines])), null);
    const finance: GovFinanceInputs = {
      unitFiles: [{ spec: spec2022, sums, checkedAt: '2026-12-25T00:00:00.000Z' }],
      unknownCodes: [],
      aggregate: null,
      summary: null,
      school2022: null,
      used: [],
    };
    const bucket = createMemoryBucket();
    const captured = captureLogger();
    const env: PipelineEnv = Object.freeze({
      DATA_BUCKET: 'fixture',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture',
      DATA_SECRET_ACCESS_KEY: 'fixture',
      S3_FORCE_PATH_STYLE: true,
      LOG_LEVEL: 'error',
      PIPELINE_RUN_ID: 'public-detail-test',
      FEC_API_KEY: null,
      PIPELINE_SCRATCH_URL: null,
      ANTHROPIC_API_KEY: null,
      AI_BUDGET_USD: null,
      AI_LABELS_BUDGET_USD: null,
      isCi: false,
    });
    const ctx = createRunContext({
      env,
      now: new Date('2026-12-25T12:00:00Z'),
      bucket,
      fetcher: NO_FETCHER,
      log: captured.log,
    });

    const counts = await collectAndWritePublicDetail(ctx, {
      state: 'DE',
      fips: '10',
      pid6s: new Set(['100001']),
      finance,
    });
    expect(counts.functionSpendingRows).toBe(1);

    const stream = await bucket.getStream(bucketKeys.publicDetail('finance', 'DE'));
    expect(stream).not.toBeNull();
    if (stream === null) return;
    const rows = [];
    for await (const row of readNdjsonGz(stream.body, PublicFinanceDetailRowSchema)) {
      rows.push(row);
    }
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      jurisdiction_key: 'census:100001',
      source: 'census_function_trend',
      code: '62',
      amount_cents: 50_000_000,
    });
  });
});
