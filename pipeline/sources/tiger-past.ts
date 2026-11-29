// The TIGER congressional and state legislative layers of the vintages the 2018 to 2024 elections
// used (PIPE-results-money; `tiger-cd-past` and `tiger-sld-past`), found by listing each
// layer directory of the year and downloaded through the fetcher into `datasets/<id>/<year>/`.
import { multiPolygonToWkb, toHex } from '../lib/wkb.ts';
import type { RunContext } from '../lib/runner.ts';
import { readLayer } from '../stages/base/geometry.ts';
import { datasetTempFile, directoryLinks, ensureDatasetFile } from './dataset.ts';

export const SOURCE_IDS = ['tiger-cd-past', 'tiger-sld-past'] as const;

export type PastLayer = 'cd' | 'sldu' | 'sldl';

export type PastFeature = {
  readonly geoid: string;
  readonly code: string;
  readonly wkbHex: string;
};

export type PastLayerResult =
  | { status: 'ok'; features: readonly PastFeature[]; file: string }
  | { status: 'missing' | 'needs_seed' | 'failed'; detail: string };

const TIGER_BASE = 'https://www2.census.gov/geo/tiger/';
const LAYER_DIR: Readonly<Record<PastLayer, string>> = { cd: 'CD', sldu: 'SLDU', sldl: 'SLDL' };
const FIPS = /^\d{2}$/;
const ZIP_TYPES = /^application\/(zip|x-zip-compressed|octet-stream)\b/i;
/** A national CD file of a whole Congress is larger than the fetcher's default limit allows for some vintages. */
const PAST_MAX_BYTES = 2_000_000_000;

/** The Congress elected in November of an even year: (year - 1786) / 2 (116 for 2018, 119 for 2024). */
export function congressForElectionYear(year: number): number {
  return (year - 1786) / 2;
}

/** The dataset id of a past layer. */
export function pastDataset(layer: PastLayer): 'tiger-cd-past' | 'tiger-sld-past' {
  return layer === 'cd' ? 'tiger-cd-past' : 'tiger-sld-past';
}

/** The directory of a year's layer. */
export function pastLayerDir(year: number, layer: PastLayer): string {
  return `${TIGER_BASE}TIGER${String(year)}/${LAYER_DIR[layer]}/`;
}

/**
 * The file of a TIGER<year> directory listing for the layer. CD: among `tl_<year>_<state
 * fips>_cd<NNN>.zip` and `tl_<year>_us_cd<NNN>.zip`, the largest NNN not above
 * congressForElectionYear(year), the state file before the national file at equal NNN. SLDU,
 * SLDL: `tl_<year>_<state fips>_<layer>.zip`. Null when the listing has none.
 */
export function pickPastFile(
  listingHtml: string,
  year: number,
  layer: PastLayer,
  stateFips: string,
): string | null {
  if (!FIPS.test(stateFips) || !/^\d{4}$/.test(String(year))) {
    throw new TypeError('a past layer is picked by a four-digit year and a two-digit FIPS code');
  }
  const names = directoryLinks(listingHtml);
  if (layer !== 'cd') {
    const wanted = `tl_${String(year)}_${stateFips}_${layer}.zip`;
    return names.includes(wanted) ? wanted : null;
  }
  const limit = congressForElectionYear(year);
  const pattern = new RegExp(`^tl_${String(year)}_(\\d{2}|us)_cd(\\d{3})\\.zip$`);
  let best: { name: string; congress: number; state: boolean } | null = null;
  for (const name of names) {
    const match = pattern.exec(name);
    const scope = match?.[1];
    const congress = Number(match?.[2]);
    if (scope === undefined || (scope !== 'us' && scope !== stateFips) || congress > limit) {
      continue;
    }
    const state = scope === stateFips;
    if (
      best === null ||
      congress > best.congress ||
      (congress === best.congress && state && !best.state)
    ) {
      best = { name, congress, state };
    }
  }
  return best?.name ?? null;
}

/** The property that holds a feature's district code in the layer's file. */
function codeField(file: string, layer: PastLayer): string {
  if (layer === 'cd') {
    const congress = /_cd(\d{3})\.zip$/.exec(file)?.[1] ?? '';
    return `CD${congress}FP`;
  }
  return layer === 'sldu' ? 'SLDUST' : 'SLDLST';
}

/** The listing page of a year's layer, as text; throws the fetch result's reason. */
async function listing(ctx: RunContext, url: string): Promise<string> {
  const result = await ctx.fetcher.fetch({ url, class: 'dataset' });
  if (result.kind !== 'ok') {
    throw new PastLayerError(
      result.kind === 'disallowed' || result.kind === 'error' ? result.reason : result.kind,
    );
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    throw new PastLayerError('not_cached');
  }
  return Buffer.from(bytes).toString('latin1');
}

class PastLayerError extends Error {
  override readonly name = 'PastLayerError';
  readonly reason: string;

  constructor(reason: string) {
    super(`a past TIGER layer could not be read: ${reason}`);
    this.reason = reason;
  }
}

/**
 * The state's features of one past layer: GEOID, district code and the lookup shape as hex WKB,
 * unsimplified. A state with no file in the listing (Nebraska's SLDL; DC has no legislature) is
 * `missing`, which is not an error.
 */
export async function loadPastLayer(
  ctx: RunContext,
  year: number,
  layer: PastLayer,
  stateFips: string,
): Promise<PastLayerResult> {
  const dir = pastLayerDir(year, layer);
  let file: string | null;
  try {
    file = pickPastFile(await listing(ctx, dir), year, layer, stateFips);
  } catch (error) {
    if (error instanceof PastLayerError) {
      return { status: 'failed', detail: `listing:${error.reason}` };
    }
    throw error;
  }
  if (file === null) {
    return { status: 'missing', detail: 'no_file' };
  }
  const got = await ensureDatasetFile(ctx, {
    dataset: pastDataset(layer),
    edition: String(year),
    url: `${dir}${file}`,
    file,
    sourceUrl: dir,
    expectContentType: ZIP_TYPES,
    maxBytes: PAST_MAX_BYTES,
  });
  if (!('key' in got)) {
    return 'needsSeed' in got
      ? { status: 'needs_seed', detail: file }
      : { status: 'failed', detail: `${got.failed}:${file}` };
  }
  const national = file.includes('_us_');
  const temp = await datasetTempFile(ctx, got.key, '.zip');
  try {
    const { features } = await readLayer(temp.path, layer, {
      stateFips: national ? stateFips : null,
    });
    const field = codeField(file, layer);
    return {
      status: 'ok',
      file,
      features: features.map((feature) => ({
        geoid: feature.geoid,
        code: String(feature.properties[field] ?? ''),
        wkbHex: toHex(multiPolygonToWkb(feature.coords)),
      })),
    };
  } finally {
    await temp.remove();
  }
}
