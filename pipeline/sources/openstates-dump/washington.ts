// Washington's rows of the Open States monthly dump, the record inputs D-578 needs from it: each
// table read by its byte range, filtered in memory, and written
// as `datasets/openstates-dump/<month>/<table>.wa.ndjson.gz`. The dump is never stored.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../../lib/ndjson.ts';
import type { RunContext } from '../../lib/runner.ts';
import { headDump, streamRange } from './range.ts';
import { decodeTableData } from './tables.ts';
import type { DumpRow } from './tables.ts';
import {
  DumpTableMissing,
  DumpTruncated,
  copyColumns,
  dataRange,
  parseToc,
  tableDataEntries,
} from './toc.ts';
import type { DumpToc } from './toc.ts';

export const SOURCE_IDS = ['openstates-dump'] as const;
export const WA_JURISDICTION_ID = 'ocd-jurisdiction/country:us/state:wa/government';
export const SPIKE_SESSION_YEARS = { from: 2023, to: 2026 } as const;

export type SpikeDumpTable =
  | 'opencivicdata_jurisdiction'
  | 'opencivicdata_legislativesession'
  | 'opencivicdata_organization'
  | 'opencivicdata_bill'
  | 'opencivicdata_billabstract'
  | 'opencivicdata_billversion'
  | 'opencivicdata_voteevent'
  | 'opencivicdata_votecount'
  | 'opencivicdata_searchablebill';

/** The columns kept from each table, checked against its COPY statement. */
export const DUMP_TABLE_COLUMNS: Readonly<Record<SpikeDumpTable, readonly string[]>> = {
  opencivicdata_jurisdiction: ['id', 'name'],
  opencivicdata_legislativesession: [
    'id',
    'identifier',
    'name',
    'start_date',
    'end_date',
    'jurisdiction_id',
  ],
  opencivicdata_organization: ['id', 'name', 'classification', 'jurisdiction_id'],
  opencivicdata_bill: [
    'id',
    'identifier',
    'title',
    'classification',
    'subject',
    'legislative_session_id',
    'from_organization_id',
    'first_action_date',
    'latest_action_date',
  ],
  opencivicdata_billabstract: ['id', 'abstract', 'bill_id'],
  opencivicdata_billversion: ['id', 'note', 'date', 'bill_id'],
  opencivicdata_voteevent: [
    'id',
    'motion_text',
    'motion_classification',
    'start_date',
    'result',
    'organization_id',
    'legislative_session_id',
    'bill_id',
  ],
  opencivicdata_votecount: ['id', 'option', 'value', 'vote_event_id'],
  opencivicdata_searchablebill: ['id', 'bill_id', 'raw_text'],
};

/** The order the tables are read in, so each filter has the ids it needs. */
export const SPIKE_DUMP_TABLES: readonly SpikeDumpTable[] = [
  'opencivicdata_jurisdiction',
  'opencivicdata_legislativesession',
  'opencivicdata_organization',
  'opencivicdata_bill',
  'opencivicdata_billabstract',
  'opencivicdata_billversion',
  'opencivicdata_voteevent',
  'opencivicdata_votecount',
  'opencivicdata_searchablebill',
];

/** The `fields` lines of the `openstates-dump` entry: `<table>: <c1>, <c2>, …`. */
export function dumpFieldLines(): readonly string[] {
  return SPIKE_DUMP_TABLES.map((table) => `${table}: ${DUMP_TABLE_COLUMNS[table].join(', ')}`);
}

export type WashingtonExtract = {
  month: string;
  tocSha256: string;
  tables: Readonly<Record<SpikeDumpTable, readonly DumpRow[]>>;
  rangeSha256: Readonly<Record<SpikeDumpTable, string>>;
};

/** The month's dump is not published (404); the caller tries the previous month once. */
export class DumpUnavailable extends Error {
  override readonly name = 'DumpUnavailable';
  readonly code = 'dump_unavailable';
  readonly month: string;

  constructor(month: string) {
    super(`dump_unavailable: ${month}`);
    this.month = month;
  }
}

/** The table of contents did not end within the first 1,048,576 bytes. */
export class DumpTocTooLarge extends Error {
  override readonly name = 'DumpTocTooLarge';
  readonly code = 'dump_toc_too_large';

  constructor() {
    super('dump_toc_too_large');
  }
}

const TOC_STEP = 65_536;
const TOC_MAX = 1_048_576;
const DATASET = 'openstates-dump';
const EXTRACT_FILE = '_extract.json';

/** `lower` is the House and `upper` the Senate. */
export function chamberBodyKey(orgClassification: string): 'wa-house' | 'wa-senate' | null {
  switch (orgClassification) {
    case 'lower':
      return 'wa-house';
    case 'upper':
      return 'wa-senate';
    default:
      return null;
  }
}

const ExtractRecordSchema = z.strictObject({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  toc_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  tables: z.record(
    z.string(),
    z.strictObject({ rows: z.int().min(0), range_sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  ),
  text_for: z.int().min(0),
});
type ExtractRecord = z.infer<typeof ExtractRecordSchema>;

const StoredRowSchema = z.record(z.string(), z.string().nullable());

function yearIn(value: string | null | undefined): boolean {
  const match = value === null || value === undefined ? null : /^(\d{4})/.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  return year >= SPIKE_SESSION_YEARS.from && year <= SPIKE_SESSION_YEARS.to;
}

function byId(a: DumpRow, b: DumpRow): number {
  const x = a['id'] ?? '';
  const y = b['id'] ?? '';
  return x < y ? -1 : x > y ? 1 : 0;
}

function tableKey(month: string, table: SpikeDumpTable): string {
  return bucketKeys.dataset(DATASET, month, `${table}.wa.ndjson.gz`);
}

function emptyTables(): Record<SpikeDumpTable, DumpRow[]> {
  return Object.fromEntries(SPIKE_DUMP_TABLES.map((table) => [table, []])) as unknown as Record<
    SpikeDumpTable,
    DumpRow[]
  >;
}

async function readStored(
  ctx: RunContext,
  month: string,
): Promise<{ record: ExtractRecord; tables: Record<SpikeDumpTable, DumpRow[]> } | null> {
  const record = await ctx.bucket.getJson(
    bucketKeys.dataset(DATASET, month, EXTRACT_FILE),
    ExtractRecordSchema,
  );
  if (record === null) return null;
  const tables = emptyTables();
  for (const table of SPIKE_DUMP_TABLES) {
    const found = await ctx.bucket.getStream(tableKey(month, table));
    if (found === null) return null;
    for await (const row of readNdjsonGz(found.body, StoredRowSchema)) {
      tables[table].push(row);
    }
  }
  return { record, tables };
}

/** Reads the table of contents 64 KiB at a time until it parses, up to 1 MiB. */
async function readToc(
  ctx: RunContext,
  url: string,
  size: number,
): Promise<{ toc: DumpToc; sha256: string }> {
  let bytes = Buffer.alloc(0);
  for (;;) {
    const start = bytes.byteLength;
    const end = Math.min(start + TOC_STEP, size, TOC_MAX);
    if (end <= start) {
      throw new DumpTocTooLarge();
    }
    const chunks: Buffer[] = [];
    await streamRange(ctx, url, start, end, async (body) => {
      for await (const chunk of body) {
        chunks.push(Buffer.from(chunk as Uint8Array));
      }
    });
    bytes = Buffer.concat([bytes, ...chunks]);
    try {
      const toc = parseToc(bytes);
      const sha256 = createHash('sha256').update(bytes.subarray(0, toc.headerBytes)).digest('hex');
      return { toc, sha256 };
    } catch (error) {
      if (!(error instanceof DumpTruncated)) throw error;
      if (bytes.byteLength >= TOC_MAX || bytes.byteLength >= size) {
        throw new DumpTocTooLarge();
      }
    }
  }
}

/**
 * Washington's rows of the spike's tables for `month`. The month's stored extract is read back
 * when it holds every `textFor` bill; otherwise each table is read by its byte range (the
 * 6.4 GB `opencivicdata_searchablebill` only when `textFor` is not empty) and written.
 */
export async function extractWashington(
  ctx: RunContext,
  opts: { month: string; textFor: ReadonlySet<string> | null },
): Promise<WashingtonExtract> {
  const { month } = opts;
  const textFor = opts.textFor ?? new Set<string>();
  const stored = await readStored(ctx, month);
  const storedText = new Set(
    (stored?.tables.opencivicdata_searchablebill ?? []).map((row) => row['bill_id'] ?? ''),
  );
  if (stored !== null && [...textFor].every((id) => storedText.has(id))) {
    return {
      month,
      tocSha256: stored.record.toc_sha256,
      tables: stored.tables,
      rangeSha256: Object.fromEntries(
        SPIKE_DUMP_TABLES.map((table) => [table, stored.record.tables[table]?.range_sha256 ?? '']),
      ) as Record<SpikeDumpTable, string>,
    };
  }

  const head = await headDump(ctx, month);
  if (head === null) {
    throw new DumpUnavailable(month);
  }
  const { toc, sha256: tocSha256 } = await readToc(ctx, head.url, head.size);
  const entries = tableDataEntries(toc);
  for (const table of SPIKE_DUMP_TABLES) {
    const entry = entries.get(table);
    if (entry?.dataState !== 'set' || entry.copyStmt === null) {
      throw new DumpTableMissing(table);
    }
  }

  // A stored extract of the same dump keeps its tables; only the bill text is read again.
  const reuse = stored !== null && stored.record.toc_sha256 === tocSha256 ? stored : null;
  const tables = emptyTables();
  const rangeSha256 = {} as Record<SpikeDumpTable, string>;
  const streamed: Record<string, number> = {};
  const textIds = new Set([...textFor, ...(reuse === null ? [] : storedText)]);

  const sessions = new Set<string>();
  const chambers = new Set<string>();
  const bills = new Set<string>();
  const votes = new Set<string>();
  const keep: Record<SpikeDumpTable, (row: DumpRow) => boolean> = {
    opencivicdata_jurisdiction: (row) => row['id'] === WA_JURISDICTION_ID,
    opencivicdata_legislativesession: (row) =>
      row['jurisdiction_id'] === WA_JURISDICTION_ID &&
      (yearIn(row['start_date']) || yearIn(row['end_date'])),
    opencivicdata_organization: (row) =>
      row['jurisdiction_id'] === WA_JURISDICTION_ID &&
      chamberBodyKey(row['classification'] ?? '') !== null,
    opencivicdata_bill: (row) => sessions.has(row['legislative_session_id'] ?? ''),
    opencivicdata_billabstract: (row) => bills.has(row['bill_id'] ?? ''),
    opencivicdata_billversion: (row) => bills.has(row['bill_id'] ?? ''),
    opencivicdata_voteevent: (row) =>
      sessions.has(row['legislative_session_id'] ?? '') &&
      chambers.has(row['organization_id'] ?? ''),
    opencivicdata_votecount: (row) => votes.has(row['vote_event_id'] ?? ''),
    opencivicdata_searchablebill: (row) => textIds.has(row['bill_id'] ?? ''),
  };
  const remember = (table: SpikeDumpTable, row: DumpRow): void => {
    const id = row['id'] ?? '';
    if (table === 'opencivicdata_legislativesession') sessions.add(id);
    if (table === 'opencivicdata_organization') chambers.add(id);
    if (table === 'opencivicdata_bill') bills.add(id);
    if (table === 'opencivicdata_voteevent') votes.add(id);
  };

  for (const table of SPIKE_DUMP_TABLES) {
    const entry = entries.get(table);
    if (entry === undefined || entry.copyStmt === null) {
      throw new DumpTableMissing(table);
    }
    const isText = table === 'opencivicdata_searchablebill';
    const reused = reuse !== null && !isText ? reuse.tables[table] : null;
    if (reused !== null) {
      tables[table] = reused;
      reused.forEach((row) => {
        remember(table, row);
      });
      rangeSha256[table] = reuse?.record.tables[table]?.range_sha256 ?? '';
      streamed[table] = 0;
      continue;
    }
    if (isText && textIds.size === 0) {
      // Never requested: no bill's text was asked for.
      rangeSha256[table] = createHash('sha256').digest('hex');
      streamed[table] = 0;
      continue;
    }
    const columns = copyColumns(entry.copyStmt);
    const range = dataRange(toc, table, head.size);
    const kept: DumpRow[] = [];
    const read = await streamRange(ctx, head.url, range.start, range.endExclusive, async (body) => {
      await decodeTableData(
        body,
        entry.dumpId,
        columns,
        DUMP_TABLE_COLUMNS[table],
        (row) => {
          if (keep[table](row)) {
            kept.push(row);
            remember(table, row);
          }
        },
        toc.intSize,
      );
    });
    kept.sort(byId);
    tables[table] = kept;
    rangeSha256[table] = read.sha256;
    streamed[table] = read.bytes;
  }

  for (const table of SPIKE_DUMP_TABLES) {
    await ctx.bucket.putBytes(
      tableKey(month, table),
      encodeNdjsonGz(tables[table]),
      'application/gzip',
    );
  }
  const record: ExtractRecord = {
    month,
    toc_sha256: tocSha256,
    tables: Object.fromEntries(
      SPIKE_DUMP_TABLES.map((table) => [
        table,
        { rows: tables[table].length, range_sha256: rangeSha256[table] },
      ]),
    ),
    text_for: textIds.size,
  };
  await ctx.bucket.putJson(
    bucketKeys.dataset(DATASET, month, EXTRACT_FILE),
    record,
    ExtractRecordSchema,
  );
  ctx.log.info('openstates_dump.done', {
    month,
    tables: Object.fromEntries(
      SPIKE_DUMP_TABLES.map((table) => [
        table,
        { rows: tables[table].length, bytes: streamed[table] ?? 0 },
      ]),
    ),
  });
  return { month, tocSha256, tables, rangeSha256 };
}
