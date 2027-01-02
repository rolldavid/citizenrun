// Temporary disk spill store for large per-state geometry and fact tables during bundle assembly.
// Keeps at most one state's uncompressed WKB geometry and fact arrays in the V8 heap at a time,
// while preserving byte-for-byte deterministic geometry encoding and exact manifest planning.
import { createReadStream, createWriteStream, mkdtempSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import { createGunzip, createGzip } from 'node:zlib';
import { BGeometrySchema, BZipCentroidSchema } from '@citizenrun/shared';
import type { BGeometry, BZipCentroid, BundleManifest } from '@citizenrun/shared';
import type { Fact } from '../lib/facts.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { encodeFileAsync, sha256Hex } from './files.ts';
import { geometryPath } from './geometry.ts';

const ZIP_PATH = 'zip_centroids.ndjson.gz';
const FACT_BATCH_CHARS = 256 * 1024;
const CANONICAL_GZIP_OS_BYTE = 0x03;

function hasHighCodeUnit(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) >= 0xd800) return true;
  }
  return false;
}

function byteOrder(a: string, b: string): number {
  if (a === b) return 0;
  if (!hasHighCodeUnit(a) && !hasHighCodeUnit(b)) {
    return a < b ? -1 : 1;
  }
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function hasCanonicalGzipHeader(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 10 &&
    bytes[0] === 0x1f &&
    bytes[1] === 0x8b &&
    bytes[2] === 0x08 &&
    bytes[3] === 0x00 &&
    bytes[4] === 0 &&
    bytes[5] === 0 &&
    bytes[6] === 0 &&
    bytes[7] === 0 &&
    bytes[9] === CANONICAL_GZIP_OS_BYTE
  );
}

function holderPath(current: BundleManifest, path: string): string {
  return path.startsWith('../') ? path : `../${current.version}/${path}`;
}

/**
 * Lightweight geometry summary retaining only the fields read by precinct map checks and
 * `integrityCheck` (`source_key`, `geom_hash`, and presence of `lookup_wkb`/`display_wkb`),
 * dropping multi-megabyte WKB hex strings and SVG outlines from the V8 heap.
 */
export function geometrySummaryRow(row: BGeometry): BGeometry {
  return {
    source_key: row.source_key,
    lookup_wkb: row.lookup_wkb === null ? null : '0',
    display_wkb: row.display_wkb === null ? null : '0',
    label_point: null,
    outline_svg: null,
    outline_bbox: null,
    geom_hash: row.geom_hash,
  };
}

export type SpilledGeometryMeta = {
  readonly state: string;
  readonly path: string;
  readonly filePath: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly rows: number;
};

export type SpilledGeometryFilePlan = {
  readonly name: 'geometry' | 'zip_centroids';
  readonly state: string | null;
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly rows: number;
  /** Inline bytes for small files (`zip_centroids`) when changed; null otherwise. */
  readonly data: Uint8Array | null;
  /** Disk path of the already-encoded gzipped file when changed; null when unchanged or inline. */
  readonly filePath: string | null;
};

function safeScopeFileName(scope: string): string {
  return scope.replace(/[^A-Za-z0-9_-]/g, '_');
}

async function writeGzippedJsonLines(filePath: string, items: readonly unknown[]): Promise<void> {
  const gzip = createGzip({ level: 1 });
  const out = createWriteStream(filePath);
  const done = new Promise<void>((resolve, reject) => {
    out.on('finish', resolve);
    out.on('error', reject);
    gzip.on('error', reject);
  });
  gzip.pipe(out);
  let batch = '';
  for (const item of items) {
    batch += `${JSON.stringify(item)}\n`;
    if (batch.length >= FACT_BATCH_CHARS) {
      const ok = gzip.write(Buffer.from(batch, 'utf8'));
      batch = '';
      if (!ok) await once(gzip, 'drain');
    }
  }
  if (batch.length > 0) {
    gzip.write(Buffer.from(batch, 'utf8'));
  }
  gzip.end();
  await done;
}

async function readGzippedJsonLines<T>(filePath: string): Promise<T[]> {
  const body = createReadStream(filePath);
  const gunzip = createGunzip();
  const onError = (error: Error): void => {
    if (!gunzip.destroyed) gunzip.destroy(error);
  };
  body.on('error', onError);
  body.pipe(gunzip);
  const decoder = new StringDecoder('utf8');
  let rest = '';
  const rows: T[] = [];
  try {
    for await (const chunk of gunzip as AsyncIterable<Buffer>) {
      rest += decoder.write(chunk);
      let start = 0;
      let newline = rest.indexOf('\n', start);
      while (newline !== -1) {
        if (newline > start) {
          rows.push(JSON.parse(rest.slice(start, newline)) as T);
        }
        start = newline + 1;
        newline = rest.indexOf('\n', start);
      }
      rest = rest.slice(start);
    }
    rest += decoder.end();
    if (rest !== '') {
      rows.push(JSON.parse(rest) as T);
    }
  } finally {
    body.off('error', onError);
    body.unpipe(gunzip);
    if (!body.destroyed) body.destroy();
    if (!gunzip.destroyed) gunzip.destroy();
  }
  return rows;
}

/**
 * Per-run temporary spill store for encoded per-state geometry files and per-state fact lists.
 * Always release with `await store.cleanup()` in a `finally` block.
 */
export class BundleSpillStore {
  private readonly dir: string;
  private readonly geometry = new Map<string, SpilledGeometryMeta>();
  private readonly facts = new Map<string, { readonly filePath: string; readonly count: number }>();

  constructor(prefix = 'openseats-bundle-') {
    this.dir = mkdtempSync(join(tmpdir(), prefix));
  }

  /**
   * Encodes `rows` with `encodeFileAsync` (canonical level-9 gzipped NDJSON), writes the bytes to
   * disk, records its digest/size/count, and returns lightweight summaries for in-memory checks.
   */
  async spillGeometry(state: string, rows: readonly BGeometry[]): Promise<BGeometry[]> {
    const summary = rows.map(geometrySummaryRow);
    const encoded = await encodeFileAsync(rows, BGeometrySchema, 'geometry');
    const filePath = join(this.dir, `geom-${safeScopeFileName(state)}.ndjson.gz`);
    await writeFile(filePath, encoded.bytes);
    this.geometry.set(state, {
      state,
      path: geometryPath(state),
      filePath,
      sha256: encoded.sha256,
      bytes: encoded.bytes.byteLength,
      rows: encoded.rows,
    });
    return summary;
  }

  /**
   * Verifies SHA-256 and streams every row of an already-gzipped geometry file through
   * `BGeometrySchema`, keeping only lightweight `geometrySummaryRow` entries in the V8 heap.
   * When `bytes` already has the canonical `encodeFileAsync` gzip header and sorted keys (all
   * production bundles), writes `bytes` straight to disk with O(1) WKB heap and zero re-gzipping;
   * otherwise falls back to canonical single-state re-encoding via `spillGeometry`.
   * Returns `null` if the digest or any geometry row fails verification.
   */
  async spillVerifiedGeometryBytes(
    state: string,
    bytes: Uint8Array,
    expectedSha256: string,
  ): Promise<BGeometry[] | null> {
    if (sha256Hex(bytes) !== expectedSha256) {
      return null;
    }
    const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const summary: BGeometry[] = [];
    let prevKey: string | null = null;
    let sorted = true;
    try {
      for await (const row of readNdjsonGz(Readable.from([buf]), BGeometrySchema)) {
        if (prevKey !== null && byteOrder(prevKey, row.source_key) > 0) {
          sorted = false;
        }
        prevKey = row.source_key;
        summary.push(geometrySummaryRow(row));
      }
    } catch {
      return null;
    }
    if (hasCanonicalGzipHeader(bytes) && sorted) {
      const filePath = join(this.dir, `geom-${safeScopeFileName(state)}.ndjson.gz`);
      await writeFile(filePath, bytes);
      this.geometry.set(state, {
        state,
        path: geometryPath(state),
        filePath,
        sha256: expectedSha256,
        bytes: bytes.byteLength,
        rows: summary.length,
      });
      return summary;
    }
    const rows: BGeometry[] = [];
    try {
      for await (const row of readNdjsonGz(Readable.from([buf]), BGeometrySchema)) {
        rows.push(row);
      }
    } catch {
      return null;
    }
    return this.spillGeometry(state, rows);
  }

  /** Metadata for a spilled state geometry file, or undefined if none was stored. */
  geometryMeta(state: string): SpilledGeometryMeta | undefined {
    return this.geometry.get(state);
  }

  /** Sorted state codes currently stored in the geometry spill map. */
  geometryStates(): string[] {
    return [...this.geometry.keys()].sort(byteOrder);
  }

  /** Reads a single state's full `BGeometry` rows back from its spilled `.ndjson.gz` file. */
  async readGeometry(state: string): Promise<BGeometry[]> {
    const meta = this.geometry.get(state);
    if (meta === undefined || meta.rows === 0) return [];
    const rows: BGeometry[] = [];
    for await (const row of readNdjsonGz(createReadStream(meta.filePath), BGeometrySchema)) {
      rows.push(row);
    }
    return rows;
  }

  /**
   * Filters a spilled state's geometry down to rows whose `source_key` is in `keptKeys`,
   * re-encoding and replacing its disk file in place.
   */
  async filterGeometry(state: string, keptKeys: ReadonlySet<string>): Promise<SpilledGeometryMeta> {
    const meta = this.geometry.get(state);
    if (meta === undefined) {
      throw new Error(`No spilled geometry for state ${state}`);
    }
    const kept: BGeometry[] = [];
    for await (const row of readNdjsonGz(createReadStream(meta.filePath), BGeometrySchema)) {
      if (keptKeys.has(row.source_key)) kept.push(row);
    }
    const encoded = await encodeFileAsync(kept, BGeometrySchema, 'geometry');
    await writeFile(meta.filePath, encoded.bytes);
    const updated: SpilledGeometryMeta = {
      state,
      path: meta.path,
      filePath: meta.filePath,
      sha256: encoded.sha256,
      bytes: encoded.bytes.byteLength,
      rows: encoded.rows,
    };
    this.geometry.set(state, updated);
    return updated;
  }

  /**
   * Plans the geometry bundle from spilled state files + `zipCentroids`, producing byte-identical
   * manifest decisions to `planGeometryAsync` without keeping state gzip buffers in RAM.
   */
  async planGeometry(
    zip: readonly BZipCentroid[],
    current: BundleManifest | null,
  ): Promise<{ changed: boolean; files: SpilledGeometryFilePlan[] }> {
    const files: SpilledGeometryFilePlan[] = [];
    let changed = current === null;
    const states = this.geometryStates();
    for (const state of states) {
      const meta = this.geometry.get(state);
      if (meta === undefined) continue;
      const before = current?.files.find(
        (file) => file.name === 'geometry' && file.state === state,
      );
      if (current !== null && before !== undefined && before.sha256 === meta.sha256) {
        files.push({
          name: 'geometry',
          state,
          path: holderPath(current, before.path),
          sha256: before.sha256,
          bytes: before.bytes,
          rows: before.rows,
          data: null,
          filePath: null,
        });
        continue;
      }
      changed = true;
      files.push({
        name: 'geometry',
        state,
        path: meta.path,
        sha256: meta.sha256,
        bytes: meta.bytes,
        rows: meta.rows,
        data: null,
        filePath: meta.filePath,
      });
    }
    const encodedZip = await encodeFileAsync(zip, BZipCentroidSchema, 'zip_centroids');
    const beforeZip = current?.files.find(
      (file) => file.name === 'zip_centroids' && file.state === null,
    );
    if (current !== null && beforeZip !== undefined && beforeZip.sha256 === encodedZip.sha256) {
      files.push({
        name: 'zip_centroids',
        state: null,
        path: holderPath(current, beforeZip.path),
        sha256: beforeZip.sha256,
        bytes: beforeZip.bytes,
        rows: beforeZip.rows,
        data: null,
        filePath: null,
      });
    } else {
      changed = true;
      files.push({
        name: 'zip_centroids',
        state: null,
        path: ZIP_PATH,
        sha256: encodedZip.sha256,
        bytes: encodedZip.bytes.byteLength,
        rows: encodedZip.rows,
        data: encodedZip.bytes,
        filePath: null,
      });
    }
    if (current !== null) {
      const before = current.files
        .filter((file) => file.name === 'geometry')
        .map((file) => file.state ?? '')
        .sort(byteOrder);
      if (before.join(',') !== states.join(',')) {
        changed = true;
      }
    }
    return { changed, files };
  }

  /** Reads the raw gzipped bytes of a spilled geometry file for streaming upload. */
  async readSpilledBytes(filePath: string): Promise<Uint8Array> {
    const buf = await readFile(filePath);
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }

  /** Spills one state's assembled `Fact[]` to disk so it is not held across all 52 states. */
  async spillFacts(state: string, stateFacts: readonly Fact[]): Promise<void> {
    if (stateFacts.length === 0) {
      this.facts.delete(state);
      return;
    }
    const filePath = join(this.dir, `facts-${safeScopeFileName(state)}.ndjson.gz`);
    await writeGzippedJsonLines(filePath, stateFacts);
    this.facts.set(state, { filePath, count: stateFacts.length });
  }

  /** Reads one state's spilled `Fact[]` back from disk and deletes its spill file immediately. */
  async takeFacts(state: string): Promise<Fact[]> {
    const entry = this.facts.get(state);
    if (entry === undefined) return [];
    this.facts.delete(state);
    const rows = await readGzippedJsonLines<Fact>(entry.filePath);
    await rm(entry.filePath, { force: true });
    return rows;
  }

  /** Removes the temporary spill directory and all files inside it. */
  async cleanup(): Promise<void> {
    this.geometry.clear();
    this.facts.clear();
    await rm(this.dir, { recursive: true, force: true });
  }
}
