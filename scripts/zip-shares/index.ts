// D-1233: how much of the land of each ZIP code's area lies in each district.
//   make <file>   works it out from the published geometry edition and the Census ZIP areas that the
//                 yearly base load stored, in a scratch database, and writes the file
//   put <file>    checks the file and stores it in the bucket of the environment, for the worker
//   get <file>    fetches the stored one
// The bucket is the one the DATA_* variables name.
import { createReadStream, realpathSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { posix } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import {
  BGeometrySchema,
  BundleManifestSchema,
  BundlePointerSchema,
  ZIP_OUTLINE_CHARS,
  ZIP_SHARES_KEY,
  ZipShareSchema,
  createLogger,
} from '@citizenrun/shared';
import type { Logger, ZipShare } from '@citizenrun/shared';
import { loadEnv } from '../../pipeline/env.ts';
import { bucketKeys, createDataBucket, dataBucketConfig } from '../../pipeline/lib/bucket.ts';
import type { DataBucket } from '../../pipeline/lib/bucket.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../../pipeline/lib/ndjson.ts';
import { scratchServerUrl, withScratchDb } from '../../pipeline/lib/scratch-db.ts';
import { openZipEntry, toTempFile } from '../../pipeline/lib/zip.ts';
import { TIGER_DATASET, TIGER_EDITION, readDbfBytes } from '../../pipeline/sources/tiger.ts';
import { readPolygons } from './shapefile.ts';

const SHARES_SQL = fileURLToPath(new URL('shares.sql', import.meta.url));
const ZCTA_NAME = `tl_${TIGER_EDITION}_us_zcta520`;
/** The country has about 33,000 ZIP codes with an area: a file with far fewer is not the whole country. */
const LEAST_ZIPS = 30_000;

async function must(bucket: DataBucket, key: string): Promise<Readable> {
  const found = await bucket.getStream(key);
  if (found === null) {
    throw new Error(`${key} is not in the bucket`);
  }
  return found.body;
}

async function readAll(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** One line for each ZIP code's area, from the stored Census archive. */
async function* zipLines(bucket: DataBucket): AsyncIterable<string> {
  const key = bucketKeys.dataset(TIGER_DATASET, TIGER_EDITION, `${ZCTA_NAME}.zip`);
  const archive = await toTempFile(await must(bucket, key), '.zip');
  try {
    const table = await readDbfBytes(
      await readAll(await openZipEntry(archive.path, `${ZCTA_NAME}.dbf`)),
      ['ZCTA5CE20'],
    );
    let row = 0;
    for await (const shape of readPolygons(await openZipEntry(archive.path, `${ZCTA_NAME}.shp`))) {
      const zip = table[row]?.['ZCTA5CE20'];
      row += 1;
      if (typeof zip !== 'string' || !/^[0-9]{5}$/.test(zip)) {
        throw new Error('the table of the ZIP areas does not fit their shapes');
      }
      if (shape !== null) {
        yield `zip\t${zip}\t\\N\t${shape}\n`;
      }
    }
    if (row !== table.length) {
      throw new Error('the table of the ZIP areas does not fit their shapes');
    }
  } finally {
    await archive.remove();
  }
}

/** One line for each district with an outline of its own, from the published geometry edition. */
async function* districtLines(bucket: DataBucket): AsyncIterable<string> {
  const pointer = await bucket.getJson(bucketKeys.pointer('geometry'), BundlePointerSchema);
  const manifest =
    pointer === null ? null : await bucket.getJson(pointer.manifest, BundleManifestSchema);
  if (pointer === null || manifest === null) {
    throw new Error('no geometry edition is published in the bucket');
  }
  for (const file of manifest.files.filter(({ name }) => name === 'geometry')) {
    const key = posix.join(posix.dirname(pointer.manifest), file.path);
    for await (const row of readNdjsonGz(await must(bucket, key), BGeometrySchema)) {
      // The nation's outline is no district anyone could be outside of.
      if (row.lookup_wkb !== null && !row.source_key.startsWith('nation:')) {
        const outline = row.geom_hash.slice(0, ZIP_OUTLINE_CHARS);
        yield `district\t${row.source_key}\t${outline}\t${row.lookup_wkb}\n`;
      }
    }
  }
}

async function* bothLines(bucket: DataBucket): AsyncIterable<string> {
  yield* zipLines(bucket);
  yield* districtLines(bucket);
}

/** Reads a file of shares, each line checked. */
export async function readShares(body: Readable): Promise<ZipShare[]> {
  const rows: ZipShare[] = [];
  for await (const row of readNdjsonGz(body, ZipShareSchema)) {
    rows.push(row);
  }
  return rows;
}

function zipCount(rows: readonly ZipShare[]): number {
  return new Set(rows.map((row) => row.zip)).size;
}

/** Works the shares out. The database is thrown away again. */
export async function makeShares(
  bucket: DataBucket,
  opts: { server: string; runId: string; log: Logger },
): Promise<ZipShare[]> {
  // The purpose and the state are only parts of the scratch database's name.
  const out = await withScratchDb(
    'lean',
    'US',
    opts.runId,
    (db) => db.run(SHARES_SQL, Readable.from(bothLines(bucket))),
    { server: opts.server, log: opts.log },
  );
  return out
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => ZipShareSchema.parse(JSON.parse(line)));
}

async function main(argv: readonly string[]): Promise<void> {
  const [command, file] = argv;
  if (file === undefined || !['make', 'put', 'get'].includes(command ?? '')) {
    throw new Error('usage: zip-shares make|put|get <file>');
  }
  const log = createLogger({ service: 'pipeline', level: 'info' });
  const env = loadEnv();
  const bucket = createDataBucket(dataBucketConfig(env), { dryRun: false, log });
  if (command === 'get') {
    await writeFile(file, await readAll(await must(bucket, ZIP_SHARES_KEY)));
    return;
  }
  const rows =
    command === 'make'
      ? await makeShares(bucket, {
          server: scratchServerUrl(env),
          runId: env.PIPELINE_RUN_ID ?? `zip-${String(Date.now())}`,
          log,
        })
      : await readShares(createReadStream(file));
  const zips = zipCount(rows);
  if (zips < LEAST_ZIPS) {
    throw new Error(`only ${String(zips)} ZIP codes: not the whole country`);
  }
  if (command === 'make') {
    await writeFile(file, encodeNdjsonGz(rows));
    log.info('zip_shares.made', { rows: rows.length, zips });
  } else {
    await bucket.putBytes(ZIP_SHARES_KEY, await readFile(file), 'application/gzip');
    log.info('zip_shares.stored', { rows: rows.length, zips });
  }
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2));
}
