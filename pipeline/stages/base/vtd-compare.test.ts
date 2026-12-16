// The VEST comparison's pure parts: the 95% rule both ways, the report rows, the SQL's input and
// output, and the report file. Shapes and ids are invented for the fixture state ZZ.
import { gunzipSync } from 'node:zlib';
import { createLogger } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import { createRunContext } from '../../lib/runner.ts';
import { scriptedFetcher } from '../../sources/dataset.fixtures.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  AGREE_SHARE,
  VtdCompareOutputError,
  agrees,
  classifyDistrict,
  compareInput,
  compareStateWithVest,
  parseCompareOutput,
  precinctReportKey,
  writePrecinctReport,
} from './vtd-compare.ts';
import type { PairShare } from './vtd-compare.ts';

function pair(pid: string, area: number, ofVtd: number, ofVest: number): PairShare {
  return { pid, area, ofVtd, ofVest };
}

async function text(readable: NodeJS.ReadableStream): Promise<string> {
  let out = '';
  for await (const chunk of readable) out += String(chunk);
  return out;
}

describe('the 95 percent rule', () => {
  it('the 95 percent rule both ways', () => {
    expect(AGREE_SHARE).toBe(0.95);
    expect(agrees({ ofVtd: 1, ofVest: 1 })).toBe(true);
    expect(agrees({ ofVtd: 0.95, ofVest: 0.95 })).toBe(true);
    // The precinct covers the district, but the district is a small part of the precinct.
    expect(agrees({ ofVtd: 0.99, ofVest: 0.5 })).toBe(false);
    // The district covers the precinct, but the precinct is a small part of the district.
    expect(agrees({ ofVtd: 0.5, ofVest: 0.99 })).toBe(false);
    expect(agrees({ ofVtd: 0.9499, ofVest: 0.99 })).toBe(false);
    expect(agrees({ ofVtd: 0.99, ofVest: 0.9499 })).toBe(false);
  });

  it('one agreeing precinct is enough, whatever the slivers beside it', () => {
    expect(
      classifyDistrict('99001000001', [
        pair('p000002', 10, 0.001, 0.002),
        pair('p000001', 9_000, 0.97, 0.96),
      ]),
    ).toBeNull();
  });

  it('a district split in two lists both halves, the largest first', () => {
    expect(
      classifyDistrict('99001000002', [pair('p000003', 400, 0.4, 1), pair('p000004', 600, 0.6, 1)]),
    ).toEqual({
      geoid20: '99001000002',
      vest_ids: ['p000004', 'p000003'],
      shares: [
        { vtd: 0.6, vest: 1 },
        { vtd: 0.4, vest: 1 },
      ],
    });
  });

  it('keeps the three largest overlaps, ties in id order, shares rounded and clamped', () => {
    const row = classifyDistrict('99001000003', [
      pair('p000009', 5, 0.05, 0.1),
      pair('p000008', 30, 0.3, 0.123456),
      pair('p000007', 30, 0.3, 1.0000000002),
      pair('p000006', 35, 0.35, 0.2),
    ]);
    expect(row).toEqual({
      geoid20: '99001000003',
      vest_ids: ['p000006', 'p000007', 'p000008'],
      shares: [
        { vtd: 0.35, vest: 0.2 },
        { vtd: 0.3, vest: 1 },
        { vtd: 0.3, vest: 0.1235 },
      ],
    });
  });

  it('a district that meets no precinct is a row with no ids', () => {
    expect(classifyDistrict('99001000004', [])).toEqual({
      geoid20: '99001000004',
      vest_ids: [],
      shares: [],
    });
  });
});

describe('the comparison SQL input and output', () => {
  it('sends shaped districts, then shaped precincts, each block ended', async () => {
    const input = compareInput(
      [
        { geoid20: '99001000001', wkbHex: 'ABCD' },
        { geoid20: '99001000002', wkbHex: '' },
      ],
      [{ pid: 'p000001', wkbHex: '0102' }],
    );
    expect(await text(input)).toBe('"99001000001",abcd\n\\.\n"p000001",0102\n\\.\n');
  });

  it('refuses a shape that is not hex WKB', () => {
    expect(() => compareInput([{ geoid20: '99001000001', wkbHex: 'POLYGON' }], [])).toThrow(
      TypeError,
    );
  });

  it('reads the pairs and refuses a line it does not define', () => {
    const geoids = new Set(['99001000001']);
    const pids = new Set(['p000001', 'p000002']);
    const out = parseCompareOutput(
      '99001000001,p000001,900.5,0.9,0.95\n99001000001,p000002,1,0.001,0.5\n',
      geoids,
      pids,
    );
    expect(out.get('99001000001')).toEqual([
      pair('p000001', 900.5, 0.9, 0.95),
      pair('p000002', 1, 0.001, 0.5),
    ]);
    expect(() => parseCompareOutput('99001000009,p000001,1,1,1\n', geoids, pids)).toThrow(
      VtdCompareOutputError,
    );
    expect(() => parseCompareOutput('99001000001,p000001,1,1\n', geoids, pids)).toThrow(
      VtdCompareOutputError,
    );
    expect(() => parseCompareOutput('99001000001,p000001,x,1,1\n', geoids, pids)).toThrow(
      VtdCompareOutputError,
    );
  });
});

describe('the precinct report', () => {
  it('writes the rows as gzip NDJSON under reports/precincts, in GEOID order', async () => {
    const bucket = createMemoryBucket();
    const written = await writePrecinctReport({ bucket }, 'ZZ', [
      { geoid20: '99001000002', vest_ids: [], shares: [] },
      { geoid20: '99001000001', vest_ids: ['p000001'], shares: [{ vtd: 0.9, vest: 0.9 }] },
    ]);
    expect(written).toEqual({ key: 'reports/precincts/ZZ.ndjson.gz', rows: 2 });
    const bytes = await bucket.getBytes('reports/precincts/ZZ.ndjson.gz');
    expect(bytes).not.toBeNull();
    const lines = gunzipSync(bytes ?? new Uint8Array())
      .toString('utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as unknown);
    expect(lines).toEqual([
      { geoid20: '99001000001', vest_ids: ['p000001'], shares: [{ vtd: 0.9, vest: 0.9 }] },
      { geoid20: '99001000002', vest_ids: [], shares: [] },
    ]);
  });

  it('writes an empty report when every district agrees', async () => {
    const bucket = createMemoryBucket();
    expect(await writePrecinctReport({ bucket }, 'ZZ', [])).toEqual({
      key: 'reports/precincts/ZZ.ndjson.gz',
      rows: 0,
    });
    expect(
      gunzipSync((await bucket.getBytes(precinctReportKey('ZZ'))) ?? new Uint8Array()),
    ).toEqual(Buffer.alloc(0));
  });

  it('refuses a row whose ids and shares do not pair up, and a bad state', async () => {
    const bucket = createMemoryBucket();
    await expect(
      writePrecinctReport({ bucket }, 'ZZ', [
        { geoid20: '99001000001', vest_ids: ['p000001'], shares: [] },
      ]),
    ).rejects.toThrow();
    expect(() => precinctReportKey('zz')).toThrow(RangeError);
    expect(bucket.keys()).toEqual([]);
  });
});

describe('one state', () => {
  it('compares nothing and writes nothing when VEST cannot be read', async () => {
    const bucket = createMemoryBucket();
    const env: PipelineEnv = Object.freeze({
      DATA_BUCKET: 'fixture',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture',
      DATA_SECRET_ACCESS_KEY: 'fixture',
      S3_FORCE_PATH_STYLE: true,
      LOG_LEVEL: 'error',
      PIPELINE_RUN_ID: 'unit-vest-missing',
      FEC_API_KEY: null,
      PIPELINE_SCRATCH_URL: null,
      ANTHROPIC_API_KEY: null,
      AI_BUDGET_USD: null,
      AI_LABELS_BUDGET_USD: null,
      isCi: false,
    });
    const fetcher = scriptedFetcher(bucket, () => undefined);
    const ctx = createRunContext({
      env,
      now: new Date('2026-12-15T00:00:00.000Z'),
      bucket,
      fetcher,
      log: createLogger({ service: 'pipeline', level: 'error', sink: () => undefined }),
    });
    const result = await compareStateWithVest(ctx, 'ZZ', [{ geoid20: '99001000001', wkbHex: '' }], {
      loadVest: () => Promise.resolve({ status: 'needs_seed', detail: 'guestbook' }),
    });
    expect(result).toEqual({ status: 'no_vest', reason: 'needs_seed:guestbook' });
    expect(bucket.keys()).toEqual([]);
    expect(fetcher.requests).toEqual([]);
  });
});
