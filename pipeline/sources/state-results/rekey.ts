// One-time move of the stored exports of the results sources that serve several states
// (`clarity-enr`, `enhanced-voting`) from the dataset ids of their first release, which named no
// state (`datasets/<source id>-<YYYYMMDD>/...`), to the dataset id of each export's own state
// (storeIdOf: `datasets/<st>-<source id>-<YYYYMMDD>/...`). The state is the one the export's own
// URL names; an export whose URL names none stays where it is and is counted. The cached tallies
// those keys left in any state's file under pipeline-state/results/ are dropped, so the next read
// parses each export again under its new key. A second run finds nothing to move.
import { gunzipSync, gzipSync } from 'node:zlib';
import type { Logger, StateCode } from '@citizenrun/shared';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { clarityExportState, enhancedVotingAnswerSite, enhancedVotingFileName } from './clarity.ts';
import { ExportSidecarSchema, TalliesFileSchema, exportKey, exportKeyParts } from './store.ts';
import type { ResultsSourceId } from './types.ts';

/** Where one stored export goes: its state and its file name there; null when its URL names no state. */
type Placement = { readonly state: StateCode; readonly file: string } | null;

type RekeyedSource = {
  readonly id: ResultsSourceId;
  /** The export's place from its stored file name and its sidecar's URL. */
  readonly place: (file: string, url: string) => Placement;
};

/** The sources once stored under a dataset id that named no state, and how each export's state is read. */
export const REKEYED_SOURCES: readonly RekeyedSource[] = [
  {
    // A county site's file (`<county fips>-<election id>-detailxml.zip`) keeps its name.
    id: 'clarity-enr',
    place(file, url) {
      const state = clarityExportState(url);
      return state === null ? null : { state, file };
    },
  },
  {
    // `<county fips | state>-<election>-data.json` gains the site's client (enhancedVotingFileName).
    id: 'enhanced-voting',
    place(file, url) {
      const site = enhancedVotingAnswerSite(url);
      const county = /^(\d{5}|state)-/u.exec(file)?.[1];
      if (
        site === null ||
        county === undefined ||
        file !== `${county}-${site.election}-data.json`
      ) {
        return null;
      }
      return {
        state: site.state,
        file: enhancedVotingFileName(county === 'state' ? null : county, site),
      };
    },
  },
];

export type RekeySourceCounts = {
  /** Stored exports (an export with its sidecar) under the source's old dataset ids. */
  listed: number;
  /** Copied under the state's key, checked against the sidecar's SHA-256, and the old key deleted. */
  moved: number;
  /** Already under the state's key from the same URL: only the old key is deleted. */
  already: number;
  /**
   * Left where they are: the URL names no state, the export is missing or differs from its
   * sidecar's SHA-256, or the state's key holds another URL's export.
   */
  left: number;
  /** Exports moved, per state. */
  states: Record<string, number>;
};

export type RekeyCounts = {
  readonly sources: Readonly<Record<string, RekeySourceCounts>>;
  /** Cache files read, rewritten (deleted when no entry is left), and entries dropped. */
  readonly cache: { files: number; rewritten: number; dropped: number };
  /** Exports left in place, over every source. */
  readonly left: number;
};

const RESULTS_CACHE_PREFIX = 'pipeline-state/results/';
const RESULTS_CACHE_KEY = /^pipeline-state\/results\/[A-Z]{2}\/\d{4}-\d{2}-\d{2}\.json\.gz$/u;

/** The sidecars of the source's exports under its old ids: each with its export beside it. */
async function oldSidecarKeys(bucket: DataBucket, id: string): Promise<readonly string[]> {
  const keys = new Set<string>();
  for await (const object of bucket.list(`${bucketKeys.datasetsRoot()}${id}-`)) {
    keys.add(object.key);
  }
  // The prefix also lists a longer id that begins with this one; only the source's own is moved.
  return [...keys]
    .filter((key) => {
      if (!key.endsWith('.json')) return false;
      const exported = key.slice(0, -'.json'.length);
      return keys.has(exported) && exportKeyParts(exported)?.storeId === id;
    })
    .sort();
}

async function moveSource(
  bucket: DataBucket,
  log: Logger,
  source: RekeyedSource,
): Promise<RekeySourceCounts> {
  const { id } = source;
  const counts: RekeySourceCounts = { listed: 0, moved: 0, already: 0, left: 0, states: {} };
  for (const sidecarKey of await oldSidecarKeys(bucket, id)) {
    counts.listed += 1;
    const oldKey = sidecarKey.slice(0, -'.json'.length);
    const parts = exportKeyParts(oldKey);
    const sidecar = await bucket.getJson(sidecarKey, ExportSidecarSchema);
    const placement =
      parts === null || sidecar === null ? null : source.place(parts.file, sidecar.url);
    if (parts === null || sidecar === null || placement === null) {
      counts.left += 1;
      log.warn('results_rekey.no_state', { source: id });
      continue;
    }
    const { state } = placement;
    const newKey = exportKey({ id, state }, parts.date, parts.download, placement.file);
    const there = await bucket.getJson(`${newKey}.json`, ExportSidecarSchema);
    if (there !== null && (await bucket.head(newKey)) !== null) {
      if (there.url !== sidecar.url) {
        counts.left += 1;
        log.warn('results_rekey.other_url', { source: id, state });
        continue;
      }
      counts.already += 1;
    } else {
      const body = await bucket.getStream(oldKey);
      if (body === null) {
        counts.left += 1;
        log.warn('results_rekey.missing', { source: id, state });
        continue;
      }
      const written = await bucket.putStream(
        newKey,
        body.body,
        body.contentType ?? 'application/octet-stream',
      );
      if (written.sha256 !== sidecar.sha256) {
        // Not the export its sidecar describes: the old key stays for a look by hand.
        await bucket.delete([newKey]);
        counts.left += 1;
        log.warn('results_rekey.sha_mismatch', { source: id, state });
        continue;
      }
      // The sidecar last: an export is listed only once its sidecar is beside it.
      await bucket.putJson(`${newKey}.json`, sidecar, ExportSidecarSchema);
      counts.moved += 1;
      counts.states[state] = (counts.states[state] ?? 0) + 1;
    }
    await bucket.delete([oldKey, sidecarKey]);
  }
  return counts;
}

/** A cache file's entries, or null when it cannot be read (the next read parses it again). */
async function readCacheFile(
  bucket: DataBucket,
  key: string,
): Promise<ReturnType<typeof TalliesFileSchema.parse> | null> {
  const bytes = await bucket.getBytes(key);
  if (bytes === null) return null;
  try {
    return TalliesFileSchema.parse(JSON.parse(gunzipSync(bytes).toString('utf8')));
  } catch {
    return null;
  }
}

/** Drops, from every state's cache files, the entries of the rekeyed sources' old keys. */
async function dropOldCacheEntries(
  bucket: DataBucket,
  ids: ReadonlySet<string>,
): Promise<RekeyCounts['cache']> {
  const cache = { files: 0, rewritten: 0, dropped: 0 };
  const keys: string[] = [];
  for await (const object of bucket.list(RESULTS_CACHE_PREFIX)) {
    if (RESULTS_CACHE_KEY.test(object.key)) keys.push(object.key);
  }
  for (const key of keys.sort()) {
    const file = await readCacheFile(bucket, key);
    if (file === null) continue;
    cache.files += 1;
    const kept = file.exports.filter(
      (entry) =>
        !ids.has(entry.source_id) || exportKeyParts(entry.object_key)?.storeId !== entry.source_id,
    );
    if (kept.length === file.exports.length) continue;
    cache.dropped += file.exports.length - kept.length;
    cache.rewritten += 1;
    if (kept.length === 0) {
      await bucket.delete([key]);
      continue;
    }
    const json = JSON.stringify(TalliesFileSchema.parse({ exports: kept }));
    await bucket.putBytes(
      key,
      new Uint8Array(gzipSync(Buffer.from(json, 'utf8'))),
      'application/gzip',
    );
  }
  return cache;
}

/**
 * `pnpm pipeline results-rekey`: moves every stored export of REKEYED_SOURCES under its state's
 * key, then drops the old keys' cached tallies. Logs counts only. On a dry-run bucket it reads and
 * counts, and writes and deletes nothing.
 */
export async function rekeySharedExports(bucket: DataBucket, log: Logger): Promise<RekeyCounts> {
  const sources: Record<string, RekeySourceCounts> = {};
  let left = 0;
  for (const source of REKEYED_SOURCES) {
    const counts = await moveSource(bucket, log, source);
    sources[source.id] = counts;
    left += counts.left;
    log.info('results_rekey.source', {
      source: source.id,
      listed: counts.listed,
      moved: counts.moved,
      already: counts.already,
      left: counts.left,
    });
    for (const [state, moved] of Object.entries(counts.states).sort(([a], [b]) =>
      a < b ? -1 : 1,
    )) {
      log.info('results_rekey.state', { source: source.id, state, moved });
    }
  }
  const cache = await dropOldCacheEntries(bucket, new Set(REKEYED_SOURCES.map((s) => s.id)));
  log.info('results_rekey.cache', { ...cache, dryRun: bucket.dryRun });
  return { sources, cache, left };
}
