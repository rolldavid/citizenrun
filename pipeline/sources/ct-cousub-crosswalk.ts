// The Census Bureau's 2022 Connecticut crosswalk (PIPE-registration step 2): each county
// subdivision's code under the former counties, which EAVS reports Connecticut's towns by, and its
// code under the planning regions, which stage 1's county subdivisions carry. Read by code only.
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  DatasetUnavailableError,
  datasetEntry,
  openDatasetFile,
  readEditionRecord,
  requireDatasetFile,
} from './dataset.ts';
import type { DatasetUse } from './dataset.ts';

export const SOURCE_IDS = ['census-ct-cousub-crosswalk'] as const;

export const CT_CROSSWALK = Object.freeze({
  dataset: 'census-ct-cousub-crosswalk',
  edition: '2022',
  url: 'https://www2.census.gov/geo/docs/reference/ct_change/ct_cou_to_cousub_crosswalk.txt',
  file: 'ct_cou_to_cousub_crosswalk.txt',
  state: 'CT',
} as const);

/**
 * The header's names, each the first line of its (quoted, sometimes two-line) cell; the file is
 * pipe-delimited with one row per county subdivision.
 */
export const CT_CROSSWALK_FIELDS = [
  'STATEFP',
  'OLD_COUNTYFP',
  'OLD_COUNTY_NAMELSAD',
  'NEW_COUNTYFP',
  'NEW_COUNTY_NAMELSAD',
  'COUSUBFP',
  'OLD_COUSUB_GEOID',
  'NEW_COUSUB_GEOID',
  'COUSUB_NAMELSAD',
  'COUSUBNS',
  'COUSUB_LSAD',
  'COUSUB_FUNCSTAT',
  'COUSUB_CLASSFP',
] as const;

const COUSUBFP = CT_CROSSWALK_FIELDS.indexOf('COUSUBFP');
const OLD_GEOID = CT_CROSSWALK_FIELDS.indexOf('OLD_COUSUB_GEOID');
const NEW_GEOID = CT_CROSSWALK_FIELDS.indexOf('NEW_COUSUB_GEOID');
const GEOID = /^09\d{8}$/;
/** A data row starts with the state's code; the notes under the table do not. */
const DATA_ROW = /^\d{2}\|/;
/** The "County subdivisions not defined" rows: no county subdivision to map. */
const UNDEFINED_COUSUB = '00000';

/** A crosswalk file whose header or rows are not as recorded. */
export class CtCrosswalkLayoutError extends Error {
  override readonly name = 'CtCrosswalkLayoutError';
}

const cellName = (cell: string): string =>
  (
    cell
      .replace(/^\uFEFF/, '')
      .replace(/^"/, '')
      .split('\n')[0] ?? ''
  ).trim();

/**
 * The crosswalk's county subdivision codes, former-county GEOID to planning-region GEOID. The
 * header's names are checked in order; a data row whose cells or codes are not of their form
 * throws CtCrosswalkLayoutError with its line number.
 */
export async function readCtCrosswalk(body: Readable): Promise<ReadonlyMap<string, string>> {
  const header: string[] = [];
  const out = new Map<string, string>();
  let lineNumber = 0;
  let headed = false;
  for await (const raw of createInterface({ input: body, crlfDelay: Infinity })) {
    lineNumber += 1;
    if (!headed) {
      header.push(raw);
      const cells = header.join('\n').split('|');
      if (cells.length < CT_CROSSWALK_FIELDS.length) continue;
      const last = cells[CT_CROSSWALK_FIELDS.length - 1] ?? '';
      if (last.startsWith('"') && !last.slice(1).includes('"')) continue;
      const names = cells.map(cellName);
      if (
        names.length !== CT_CROSSWALK_FIELDS.length ||
        CT_CROSSWALK_FIELDS.some((name, i) => names[i] !== name)
      ) {
        throw new CtCrosswalkLayoutError(
          `the crosswalk header is not ${CT_CROSSWALK_FIELDS.join('|')}`,
        );
      }
      headed = true;
      continue;
    }
    if (!DATA_ROW.test(raw)) continue;
    const cells = raw.split('|');
    const oldGeoid = cells[OLD_GEOID] ?? '';
    const newGeoid = cells[NEW_GEOID] ?? '';
    const cousub = cells[COUSUBFP] ?? '';
    if (
      cells.length !== CT_CROSSWALK_FIELDS.length ||
      !GEOID.test(oldGeoid) ||
      !GEOID.test(newGeoid) ||
      !oldGeoid.endsWith(cousub) ||
      !newGeoid.endsWith(cousub)
    ) {
      throw new CtCrosswalkLayoutError(`crosswalk line ${String(lineNumber)} is not of the layout`);
    }
    if (cousub === UNDEFINED_COUSUB) continue;
    out.set(oldGeoid, newGeoid);
  }
  if (!headed) throw new CtCrosswalkLayoutError('the crosswalk has no header');
  return out;
}

/** The crosswalk read for the run, with its use for `_meta.json`. */
export type CtCrosswalk = {
  readonly codes: ReadonlyMap<string, string>;
  readonly dataset: DatasetUse;
};

async function crosswalkFile(
  ctx: RunContext,
  fetch: boolean,
): Promise<{ key: string } | { reason: string }> {
  const { dataset, edition, url, file } = CT_CROSSWALK;
  if (fetch) {
    try {
      return {
        key: await requireDatasetFile(ctx, {
          dataset,
          edition,
          url,
          file,
          expectContentType: /^text\/plain\b/i,
        }),
      };
    } catch (error) {
      if (error instanceof DatasetUnavailableError) return { reason: error.reason };
      throw error;
    }
  }
  const record = await readEditionRecord(ctx, dataset, edition);
  const key = bucketKeys.dataset(dataset, edition, file);
  if (
    record?.files.some((entry) => entry.name === file) !== true ||
    (await ctx.bucket.head(key)) === null
  ) {
    return { reason: 'not_fetched' };
  }
  return { key };
}

async function readCrosswalk(
  ctx: RunContext,
  fetch: boolean,
): Promise<CtCrosswalk | { reason: string }> {
  const found = await crosswalkFile(ctx, fetch);
  if ('reason' in found) {
    ctx.log.warn('ct_crosswalk.unavailable', { reason: found.reason });
    return found;
  }
  const codes = await readCtCrosswalk(await openDatasetFile(ctx, found.key));
  ctx.log.info('ct_crosswalk.read', { codes: codes.size });
  return {
    codes,
    dataset: datasetEntry(ctx, CT_CROSSWALK.dataset, CT_CROSSWALK.edition),
  };
}

const runCrosswalks = new WeakMap<RunContext, Promise<CtCrosswalk | { reason: string }>>();

/**
 * The crosswalk, read once per run: with `fetch`, after a conditional request (falling back to
 * the stored copy); without it, the stored copy only. A reason when there is none.
 */
export function loadCtCrosswalk(
  ctx: RunContext,
  fetch: boolean,
): Promise<CtCrosswalk | { reason: string }> {
  let read = runCrosswalks.get(ctx);
  if (read === undefined) {
    read = readCrosswalk(ctx, fetch);
    runCrosswalks.set(ctx, read);
  }
  return read;
}
