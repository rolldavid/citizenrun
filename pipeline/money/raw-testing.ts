// Test harness of the raw-filing stage: the redacted fixture filings read from disk, made-up
// filings built in code (every name `Fixture`, fixture committee ids), and a fake fetch layer that
// serves posted files. Test code only; no command imports it.
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import type { PipelineEnv } from '../env.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { TestClock, makeFetcher, robotsAnswer } from '../lib/fetch/test-fakes.ts';
import type { Scripted } from '../lib/fetch/test-fakes.ts';
import { repoRoot } from '../lib/paths.ts';
import { createRunContext } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  FIXTURE_FILER,
  FIXTURE_RECIPIENT,
  f3xLine,
  fecLine,
  filingBytes,
  hdrLine,
  sb23Line,
} from '../sources/fec-raw/__fixtures__/zz-build-filing.ts';
import { loadFecMapping } from '../sources/fec-raw/mapping.ts';
import { readFiling } from '../sources/fec-raw/reader.ts';
import type { FecLineType } from '../sources/fec-raw/reader.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import type { RawRead, RawReadInputs } from './raw.ts';

export { FIXTURE_FILER, FIXTURE_RECIPIENT };

export const MAPPING = loadFecMapping(repoRoot());
export const RAW_FIXTURES = join(import.meta.dirname, '__fixtures__', 'raw');
const READER_FIXTURES = join(import.meta.dirname, '..', 'sources', 'fec-raw', '__fixtures__');

/** The raw reader's fixtures reused by path. */
const IN_READER_FOLDER: ReadonlySet<string> = new Set(['C00797670_2032495', 'C00247403_1918206']);

export const JOSH_FOR_JERSEY = 'C00573949';
export const AIPAC_PAC = 'C00797670';
export const NORPAC = 'C00247403';

/** AIPAC PAC's 22 latest F3X filings of 2025-26; all but 2032495 and 2037312 are cut files. */
export const AIPAC_2026 = [
  1881622, 1890842, 1896661, 1903077, 1905049, 1912269, 1915983, 1916469, 1929590, 1955609, 1956674,
  1956675, 1962214, 1970275, 1974626, 1978158, 1985701, 2000144, 2009101, 2014018, 2032495, 2037312,
] as const;

/** NORPAC's 2025-26 F3X filings that the keyless list finds, each held whole. */
export const NORPAC_2026 = [
  1875407, 1879730, 1884008, 1892012, 1899203, 1918206, 1924268, 1931447, 2047530, 2047531, 2047532,
  2047533, 2049388,
] as const;

/** A redacted fixture filing's bytes, checked against its sidecar. */
export async function fixtureFiling(committeeId: string, fileNumber: number): Promise<Uint8Array> {
  const base = `${committeeId}_${String(fileNumber)}`;
  const dir = IN_READER_FOLDER.has(base) ? READER_FIXTURES : RAW_FIXTURES;
  return (await readSavedSample(join(dir, `${base}.redacted.fec`))).bytes;
}

/** A fixture filing read whole, as `readRawForCommittees` reads it. */
export function rawRead(
  committeeId: string,
  cycle: number,
  fileNumber: number,
  bytes: Uint8Array,
  lines: readonly FecLineType[] = ['SB23', 'SA16'],
): RawRead | { error: string } {
  const read = readFiling(bytes, MAPPING, { fileNumber, lines });
  if (read.kind === 'error') {
    return { error: read.reason };
  }
  return { committeeId, cycle, fileNumber, bytes, read };
}

export type BuiltRow = {
  amount: string;
  date: string;
  recipient?: string;
  earmark?: boolean;
  memo?: boolean;
  tx?: string;
};

/** A made-up F3XN filing of `committee` with its line 23 and SB23 rows; dates `YYYYMMDD`. */
export function builtFiling(opts: {
  committee?: string;
  from: string;
  through: string;
  line23: string;
  rows: readonly BuiltRow[];
  line11ai?: string;
  sa11ai?: readonly { amount: string; memo: string }[];
}): Uint8Array {
  const committee = opts.committee ?? FIXTURE_FILER;
  const lines = [
    hdrLine(),
    f3xLine(MAPPING, {
      filer_committee_id_number: committee,
      coverage_from_date: opts.from,
      coverage_through_date: opts.through,
      col_a_contributions_to_candidates: opts.line23,
      ...(opts.line11ai === undefined ? {} : { col_a_individuals_itemized: opts.line11ai }),
    }),
    ...opts.rows.map((row, index) =>
      sb23Line(MAPPING, {
        filer_committee_id_number: committee,
        expenditure_amount: row.amount,
        expenditure_date: row.date,
        beneficiary_committee_fec_id: row.recipient ?? FIXTURE_RECIPIENT,
        memo_code: row.memo === true ? 'X' : '',
        memo_text_description: row.earmark === true ? 'EARMARK OF FIXTURE PERSON' : '',
        transaction_id_number: row.tx ?? `FIXTURE-B${String(index + 1)}`,
      }),
    ),
    ...(opts.sa11ai ?? []).map((row) =>
      fecLine(MAPPING, 'SA11AI', {
        filer_committee_id_number: committee,
        entity_type: 'IND',
        contributor_last_name: 'Fixture',
        contributor_first_name: 'Person',
        contribution_date: '20250115',
        contribution_amount: row.amount,
        memo_text_description: row.memo,
      }),
    ),
  ];
  return filingBytes(lines);
}

/** The inputs of `readRawForCommittees`, every recipient a campaign with two elections unless given. */
export function rawInputs(partial: Partial<RawReadInputs> = {}): RawReadInputs {
  return {
    selection: [],
    loadedCycles: [2024, 2026],
    bulkFileNumbers: new Map(),
    filingsLog: [],
    recipientNames: new Map(),
    recipientLinks: () => ({ recipientKind: 'campaign' }),
    electionsInCycle: () => 2,
    tolerances: [],
    ...partial,
  };
}

export const RAW_NOW = '2026-12-04T12:00:00.000Z';

export const RAW_ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'debug',
  PIPELINE_RUN_ID: null,
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

/** A zip of `<name>` entries as the FEC's daily e-filing zips hold them (deflate, data descriptors). */
export function efilingZip(entries: Readonly<Record<string, Uint8Array>>): Uint8Array {
  const parts: Buffer[] = [];
  const u16 = (n: number) => {
    const b = Buffer.alloc(2);
    b.writeUInt16LE(n);
    return b;
  };
  const u32 = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n >>> 0);
    return b;
  };
  for (const [name, data] of Object.entries(entries)) {
    const body = deflateRawSync(data);
    const nameBytes = Buffer.from(name);
    parts.push(
      u32(0x04034b50),
      u16(20),
      u16(0x0008),
      u16(8),
      u16(0),
      u16(0),
      u32(0),
      u32(0),
      u32(0),
      u16(nameBytes.length),
      u16(0),
      nameBytes,
      body,
      u32(0x08074b50),
      u32(crc32(data)),
      u32(body.length),
      u32(data.length),
    );
  }
  parts.push(u32(0x02014b50), Buffer.alloc(42));
  return new Uint8Array(Buffer.concat(parts));
}

const POSTED = /^\/dcdev\/posted\/(\d+)\.fec$/;

/**
 * A run context whose fetcher serves `posted` as docquery's posted files; a file number in
 * `refused` answers 403, `other` answers any other URL, and the rest are 404.
 */
export async function rawContext(
  bucket: DataBucket,
  posted: ReadonlyMap<number, Uint8Array>,
  opts: {
    refused?: ReadonlySet<number>;
    other?: (url: URL) => Scripted | null;
    runId?: string;
    /** An OpenFEC key, so the filing lists come from `other`'s answers for api.open.fec.gov. */
    fecApiKey?: string;
  } = {},
): Promise<{
  ctx: RunContext;
  requests: () => string[];
  events: () => Record<string, unknown>[];
}> {
  const { log, lines } = captureLogger();
  const made = await makeFetcher({
    bucket,
    log,
    clock: new TestClock(RAW_NOW),
    handler: (_req, url) => {
      if (url.pathname === '/robots.txt') {
        return robotsAnswer(url);
      }
      const n = POSTED.exec(url.pathname)?.[1];
      if (url.hostname === 'docquery.fec.gov' && n !== undefined) {
        if (opts.refused?.has(Number(n)) === true) {
          return { status: 403, body: '<html><title>Just a moment...</title></html>' };
        }
        const body = posted.get(Number(n));
        return body === undefined
          ? { status: 404, body: 'not found' }
          : { status: 200, headers: { 'content-type': 'text/plain' }, body };
      }
      return opts.other?.(url) ?? { status: 404, body: 'not found' };
    },
  });
  const ctx = createRunContext({
    env: { ...RAW_ENV, PIPELINE_RUN_ID: opts.runId ?? null, FEC_API_KEY: opts.fecApiKey ?? null },
    now: new Date(RAW_NOW),
    bucket,
    fetcher: made.fetcher,
    log,
  });
  return {
    ctx,
    requests: () => made.transport.pages().map((req) => req.url),
    events: () => lines.map((line) => line.parsed),
  };
}
