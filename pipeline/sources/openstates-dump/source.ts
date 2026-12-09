// The tables of PIPE-records-openstates, read either by byte range from the monthly dump or from the tables the owner restored by hand (`--from-restore`, OI-local-fetches). Both
// decode with the same row decoder; neither holds a table in memory or writes one to disk.
import { createReadStream } from 'node:fs';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import type { RunContext } from '../../lib/runner.ts';
import type { LocatedDump } from './locate.ts';
import { streamRange } from './range.ts';
import {
  DUMP_TABLES,
  decodeRestoredTable,
  decodeTable,
  dumpTableColumns,
  requireColumns,
} from './tables.ts';
import type { DumpRow, DumpTableName } from './tables.ts';
import {
  DumpTableMissing,
  DumpTruncated,
  copyColumns,
  dataRange,
  parseToc,
  tableDataEntries,
} from './toc.ts';
import type { DumpToc } from './toc.ts';

/** How the tables reached the run (the report's `transport`). */
export type DumpTransport = 'fetch' | 'restore';

export type TableRead = {
  /** Rows decoded from the table, kept or not. */
  readonly rows: number;
  /** Compressed bytes read (fetch) or 0 (restore). */
  readonly bytes: number;
  /** SHA-256 of the compressed byte range (fetch); null for a restored file. */
  readonly sha256: string | null;
};

export interface DumpTables {
  readonly transport: DumpTransport;
  /** Streams `table`, handing every row `keep` accepts to `onRow`. */
  read(
    table: DumpTableName,
    keep: (row: DumpRow) => boolean,
    onRow: (row: DumpRow) => void,
  ): Promise<TableRead>;
}

/** The first read of the header; the table of contents of the 2026 dumps ends well inside it. */
export const TOC_FIRST_BYTES = 65_536;
/** A header that has not ended here is not read further. */
const TOC_MAX_BYTES = 1_048_576;

/**
 * Reads and parses the dump's header: the first 65,536 bytes, then 65,536 more at a time while
 * the table of contents runs on, up to 1 MiB. Throws DumpFormatChanged for any archive version but
 * 1.14 and DumpRangeRefused for a server that ignores `Range`.
 */
export async function readDumpToc(
  ctx: RunContext,
  url: string,
  size: number,
): Promise<{ toc: DumpToc; bytes: Uint8Array }> {
  let bytes = Buffer.alloc(0);
  for (;;) {
    const start = bytes.byteLength;
    const end = Math.min(start + TOC_FIRST_BYTES, size, TOC_MAX_BYTES);
    if (end <= start) {
      throw new DumpTruncated(1);
    }
    const chunks: Buffer[] = [];
    await streamRange(ctx, url, start, end, async (body) => {
      for await (const chunk of body) {
        chunks.push(Buffer.from(chunk as Uint8Array));
      }
    });
    bytes = Buffer.concat([bytes, ...chunks]);
    try {
      return { toc: parseToc(bytes), bytes: new Uint8Array(bytes) };
    } catch (error) {
      if (!(error instanceof DumpTruncated)) {
        throw error;
      }
    }
  }
}

/**
 * Checks that every table of DUMP_TABLES has a `TABLE DATA` entry with a data offset and a COPY
 * statement listing the columns read; throws DumpTableMissing naming the table, or
 * `<table>.<column>`.
 */
export function verifyTocTables(toc: DumpToc): void {
  const entries = tableDataEntries(toc);
  for (const spec of DUMP_TABLES) {
    const entry = entries.get(spec.table);
    if (entry?.dataState !== 'set' || entry.dataOffset === null || entry.copyStmt === null) {
      throw new DumpTableMissing(spec.table);
    }
    requireColumns(spec.table, copyColumns(entry.copyStmt), spec.columns);
  }
}

/** The dump's tables by byte range: reads and checks the table of contents first. */
export async function openDumpTables(ctx: RunContext, dump: LocatedDump): Promise<DumpTables> {
  const { toc } = await readDumpToc(ctx, dump.url, dump.bytes);
  verifyTocTables(toc);
  const entries = tableDataEntries(toc);
  return {
    transport: 'fetch',
    async read(table, keep, onRow) {
      const entry = entries.get(table);
      if (entry?.copyStmt === null || entry?.copyStmt === undefined) {
        throw new DumpTableMissing(table);
      }
      const columns = copyColumns(entry.copyStmt);
      const range = dataRange(toc, table, dump.bytes);
      let rows = 0;
      const counted = (row: DumpRow): boolean => {
        rows += 1;
        return keep(row);
      };
      const read = await streamRange(
        ctx,
        dump.url,
        range.start,
        range.endExclusive,
        async (body) => {
          for await (const row of decodeTable(body, columns, counted, {
            table,
            dumpId: entry.dumpId,
            intSize: toc.intSize,
          })) {
            onRow(row);
          }
        },
      );
      return { rows, bytes: read.bytes, sha256: read.sha256 };
    },
  };
}

/** `<dir>/<table>.copy`, the file `pg_restore --data-only --table <table> --file` writes. */
export function restoredTablePath(dir: string, table: DumpTableName): string {
  return join(dir, `${table}.copy`);
}

/** Reads a restored file up to its COPY line and checks the columns read. */
async function checkRestoredTable(dir: string, table: DumpTableName): Promise<void> {
  const path = restoredTablePath(dir, table);
  try {
    await access(path);
  } catch {
    throw new DumpTableMissing(table);
  }
  const stream = createReadStream(path);
  try {
    let pending = '';
    for await (const chunk of stream) {
      pending += Buffer.from(chunk as Uint8Array).toString('utf8');
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        if (line.startsWith('COPY ')) {
          requireColumns(table, copyColumns(line), dumpTableColumns(table));
          return;
        }
      }
    }
    if (pending.startsWith('COPY ')) {
      requireColumns(table, copyColumns(pending), dumpTableColumns(table));
      return;
    }
    throw new DumpTableMissing(table);
  } finally {
    stream.destroy();
  }
}

/**
 * The tables the owner restored into `dir`: every table of DUMP_TABLES must have its `.copy` file
 * with a COPY line listing the columns read, or DumpTableMissing is thrown before any row is read.
 */
export async function openRestoredTables(dir: string): Promise<DumpTables> {
  for (const spec of DUMP_TABLES) {
    await checkRestoredTable(dir, spec.table);
  }
  return {
    transport: 'restore',
    async read(table, keep, onRow) {
      let rows = 0;
      const counted = (row: DumpRow): boolean => {
        rows += 1;
        return keep(row);
      };
      const stream = createReadStream(restoredTablePath(dir, table));
      try {
        for await (const row of decodeRestoredTable(stream, table, counted)) {
          onRow(row);
        }
      } finally {
        stream.destroy();
      }
      return { rows, bytes: 0, sha256: null };
    },
  };
}
