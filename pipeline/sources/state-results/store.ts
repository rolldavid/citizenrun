// The export store of PIPE-results-state: one dataset id per state and election date, so
// PIPE-housekeeping's two editions per dataset keep every election's export and the previous
// download of a re-fetched one, and a source that serves several states stores each state's
// exports apart; the parsed tallies of a date's exports under pipeline-state/results/<ST>/, each
// with whether the export itself states it is certified (A1).
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { Hex64Schema, IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { exceedsSkippedItemLimit } from '../../crawl/change.ts';
import { BucketKeyError, bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  canReadStored,
  fromOwnerSave,
  matchesHash,
  reviewedFor,
  withVerifiedSaves,
} from './verified-saves.ts';
import { ForbiddenHostError } from '../../lib/fetch/errors.ts';
import { decodeText, fetchPage, withZip } from './read.ts';
import {
  clearParkedFailure,
  evaluateParserParking,
  parkParserFailure,
  parkingSlotKey,
  readParkedFailures,
  writeParkedFailures,
} from './parser-parking.ts';
import type { ParkedParserFailure } from './parser-parking.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsState, StateResultsSource, StoredExport } from './types.ts';

/** The largest export the store takes (results exports stream to the bucket, PIPE-fetch). */
export const EXPORT_MAX_BYTES = 200_000_000;

/** Maximum accepted contest name length; longer incoming contest names are held individually. */
export const CONTEST_NAME_MAX = 500;
/** Maximum accepted candidate name length; longer names (e.g. merged columns or ballot question wording) are held whole per contest. */
export const CANDIDATE_NAME_MAX = 300;

/** `<same key>.json` beside each stored export. */
export const ExportSidecarSchema = z.strictObject({
  url: z.string().min(1).max(2048),
  fetched_at: IsoInstantSchema,
  verified_at: IsoInstantSchema.optional(),
  sha256: Hex64Schema,
  etag: z.string().max(500).nullable(),
  last_modified: z.string().max(100).nullable(),
  bytes: z.int().min(0),
});
export type ExportSidecar = z.infer<typeof ExportSidecarSchema>;

/** The latest timestamp proving a stored export was current on the host (download or 304 check). */
export function verifiedAtOf(stored: Pick<StoredExport, 'fetchedAt' | 'verifiedAt'>): string {
  return stored.verifiedAt !== undefined && stored.verifiedAt > stored.fetchedAt
    ? stored.verifiedAt
    : stored.fetchedAt;
}

const ContestTallySchema = z.strictObject({
  contestName: z.string().min(1).max(CONTEST_NAME_MAX),
  jurisdictionText: z.string().min(1).max(200).nullable(),
  districtText: z.string().min(1).max(300).nullable(),
  partyText: z.string().min(1).max(100).nullable(),
  electionLabel: z.string().min(1).max(200).nullable(),
  magnitude: z.int().min(1).max(500).nullable(),
  candidates: z.array(
    z.strictObject({
      name: z.string().min(1).max(CANDIDATE_NAME_MAX),
      partyText: z.string().min(1).max(100).nullable(),
      votes: z.int().min(0),
      writeIn: z.boolean(),
      isWinner: z.boolean().optional(),
      ballotLines: z
        .array(
          z.strictObject({
            candidateId: z.string().min(1).max(100),
            partyCode: z.string().min(1).max(40).nullable(),
            partyName: z.string().min(1).max(120).nullable(),
            votes: z.int().min(0),
            writeIn: z.boolean(),
          }),
        )
        .optional(),
    }),
  ),
  writeInTotal: z.int().min(0),
  totalsDisagree: z.boolean().optional(),
  disagreement: z
    .strictObject({
      row: z.string().min(1).max(300),
      column: z.string().min(1).max(40),
      printed: z.int().min(0),
      added: z.int().min(0),
    })
    .optional(),
  countyVotes: z
    .array(
      z.strictObject({
        county: z.string().min(1).max(200),
        candidates: z.array(
          z.strictObject({ name: z.string().min(1).max(300), votes: z.int().min(0) }),
        ),
      }),
    )
    .optional(),
  retentionCandidate: z.string().min(1).max(300).nullable().optional(),
  unopposedNoVotes: z.boolean().optional(),
  noVote: z
    .strictObject({
      seats: z.int().min(1).max(200),
      law: z.string().min(1).max(300),
      law_url: z.string().min(1).nullable(),
    })
    .nullable()
    .optional(),
  jointContestKey: z.string().min(1).max(1000).nullable().optional(),
  certifiedWinners: z.array(z.string().min(1).max(300)).optional(),
  holdWinner: z.boolean().optional(),
  noBallotCandidate: z.boolean().optional(),
  unitCode: z.string().min(1).max(30).nullable().optional(),
  certificationNote: z.string().min(1).max(300).optional(),
  vacancyAnnotation: z
    .strictObject({
      status: z.literal('not_known_yet'),
      vacantSeats: z.int().min(1).max(500),
      appointingAuthority: z.string().min(1).max(200),
      citation: z.string().min(1).max(120),
      note: z.string().min(1).max(400),
    })
    .optional(),
});

/** One stored export's tallies with its hash, the parser version and what it states about certification. */
const CachedExportSchema = z.strictObject({
  source_id: z.string().regex(/^[a-z][a-z0-9-]{0,59}$/u),
  object_key: z.string().min(1).max(1024),
  source_sha256: Hex64Schema,
  parser_version: z.int().min(1),
  /** True when the export itself states its results are certified or official (amendment A1). */
  certified_stated: z.boolean(),
  tallies: z.array(ContestTallySchema),
});

/**
 * `pipeline-state/results/<ST>/<YYYY-MM-DD>.json.gz`: the tallies of every stored export of the
 * date, of every source of the state (a county source stores one export per county site).
 */
export const TalliesFileSchema = z.strictObject({
  exports: z.array(CachedExportSchema).max(5000),
});
type TalliesFile = z.infer<typeof TalliesFileSchema>;
type CachedExport = z.infer<typeof CachedExportSchema>;

/** `pipeline-state/results/<ST>/listing.json`: the newest date listing of a source that has one. */
export const ListingFileSchema = z.strictObject({
  listed_at: IsoInstantSchema,
  dates: z.array(IsoDateSchema),
});
export type ListingFile = z.infer<typeof ListingFileSchema>;

const STATE = /^[A-Z]{2}$/;
/** `datasets/<store id>-<YYYYMMDD>/<YYYY-MM-DD>/<file>`: a stored export, or its `.json` sidecar. */
const DATASET_KEY = /^datasets\/([a-z0-9-]+)-(\d{8})\/(\d{4}-\d{2}-\d{2})\/([^/]+)$/;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compactDate(date: string): string {
  return IsoDateSchema.parse(date).replaceAll('-', '');
}

function isoOfCompact(compact: string): string {
  return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
}

/** The listing's key; bucket.ts has no builder for it, so the state code is checked here. */
function listingKey(state: ResultsState): string {
  if (!STATE.test(state)) {
    throw new BucketKeyError('not a valid state code');
  }
  return `pipeline-state/results/${state}/listing.json`;
}

/** A file name the bucket keys accept: every character outside `A-Za-z0-9._-` becomes `_`. */
export function storedFileName(original: string): string {
  const cleaned = original.replace(/[^A-Za-z0-9._-]/gu, '_').replace(/^\./u, '_');
  return cleaned.slice(0, 200);
}

/**
 * The dataset id of a source's exports, less the election date: the source id when it begins with
 * the code of the state it reads (`wa-results`, `ca-county-results`), else `<st>-<source id>`. A
 * source that serves several states (`clarity-enr`, `enhanced-voting`) so stores each state's
 * exports under that state's own id, and a state's run lists and reads only its own.
 */
export function storeIdOf(source: Pick<StateResultsSource, 'id' | 'state'>): string {
  if (!STATE.test(source.state)) {
    throw new BucketKeyError('not a valid state code');
  }
  const prefix = `${source.state.toLowerCase()}-`;
  return source.id.startsWith(prefix) ? source.id : `${prefix}${source.id}`;
}

/** `datasets/<store id>-<YYYYMMDD of the election>/<YYYY-MM-DD of the download>/<file>`. */
export function exportKey(
  source: Pick<StateResultsSource, 'id' | 'state'>,
  electionDate: string,
  downloadDate: string,
  fileName: string,
): string {
  return bucketKeys.dataset(
    `${storeIdOf(source)}-${compactDate(electionDate)}`,
    downloadDate,
    fileName,
  );
}

/** The parts of a key of the store (an export, or a sidecar whose file ends in `.json`); null for any other key. */
export function exportKeyParts(key: string): {
  readonly storeId: string;
  readonly date: string;
  readonly download: string;
  readonly file: string;
} | null {
  const match = DATASET_KEY.exec(key);
  if (match === null) return null;
  return {
    storeId: match[1] ?? '',
    date: isoOfCompact(match[2] ?? ''),
    download: match[3] ?? '',
    file: match[4] ?? '',
  };
}

export async function readListing(
  ctx: RunContext,
  state: ResultsState,
): Promise<{ readonly listed_at: string; readonly dates: readonly string[] } | null> {
  return ctx.bucket.getJson(listingKey(state), ListingFileSchema);
}

/** listed_at = ctx.now as an ISO instant. */
export async function writeListing(
  ctx: RunContext,
  state: ResultsState,
  dates: readonly string[],
): Promise<void> {
  await ctx.bucket.putJson(
    listingKey(state),
    { listed_at: ctx.now.toISOString(), dates: [...dates] },
    ListingFileSchema,
  );
}

/**
 * Downloads one election date's export into the store (an `adapter`-class request, so the fetch
 * layer's election-night refusal applies), conditional on the stored copy of the same URL. Null
 * when not modified or not published (404, or a status `notPublished` names); ResultsFetchError when the fetch layer refused or failed.
 */
export async function downloadExport(
  ctx: RunContext,
  source: Pick<StateResultsSource, 'id' | 'state'>,
  input: {
    readonly date: string;
    readonly url: string;
    readonly fileName: string;
    readonly previous: StoredExport | null;
    /** Statuses that mean the host has no export for the date (default 404; S3 answers 403 for a missing key). */
    readonly notPublished?: readonly number[];
    readonly maxBytes?: number;
  },
): Promise<StoredExport | null> {
  const key = exportKey(source, input.date, ctx.today, storedFileName(input.fileName));
  const previous =
    input.previous !== null && input.previous.url === input.url ? input.previous : null;
  const result = await ctx.fetcher.download(
    {
      url: input.url,
      class: 'adapter',
      state: source.state,
      maxBytes: input.maxBytes ?? EXPORT_MAX_BYTES,
      ...(previous === null
        ? {}
        : { conditional: { etag: previous.etag, lastModified: previous.lastModified } }),
    },
    key,
  );
  switch (result.kind) {
    case 'ok': {
      const fetchedAt = ctx.now.toISOString();
      await ctx.bucket.putJson(
        `${key}.json`,
        {
          url: input.url,
          fetched_at: fetchedAt,
          sha256: result.sha256,
          etag: result.etag,
          last_modified: result.lastModified,
          bytes: result.bytes,
        },
        ExportSidecarSchema,
      );
      return {
        date: input.date,
        objectKey: key,
        url: input.url,
        sha256: result.sha256,
        etag: result.etag,
        lastModified: result.lastModified,
        fetchedAt,
      };
    }
    case 'not_modified': {
      if (previous !== null) {
        const verifiedAt = ctx.now.toISOString();
        const sidecarKey = `${previous.objectKey}.json`;
        const existingSidecar = await ctx.bucket.getJson(sidecarKey, ExportSidecarSchema);
        if (existingSidecar !== null) {
          await ctx.bucket.putJson(
            sidecarKey,
            { ...existingSidecar, verified_at: verifiedAt },
            ExportSidecarSchema,
          );
        }
      }
      return null;
    }
    case 'error':
      if (result.status !== null && (input.notPublished ?? [404]).includes(result.status)) {
        return null;
      }
      throw new ResultsFetchError(source.id, result.reason, hostOfUrl(input.url));
    case 'disallowed':
      throw new ResultsFetchError(source.id, result.reason, hostOfUrl(input.url));
    case 'challenge':
      throw new ResultsFetchError(source.id, 'challenge', hostOfUrl(input.url));
  }
}

function hostOfUrl(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * The newest download per election date of the source's own state (its store id, storeIdOf); for
 * a source that stores one export per site of a date (`severalPerDate`), the newest download of
 * each stored file of the date, so a site that answered "not modified" on a later download keeps
 * its earlier copy.
 */
export async function listStoredExports(
  ctx: RunContext,
  source: Pick<StateResultsSource, 'id' | 'state'> & { readonly severalPerDate?: boolean },
): Promise<readonly StoredExport[]> {
  const several = source.severalPerDate === true;
  const storeId = storeIdOf(source);
  const newest = new Map<string, { date: string; download: string; sidecarKey: string }>();
  const keys = new Set<string>();
  for await (const object of ctx.bucket.list(`${bucketKeys.datasetsRoot()}${storeId}-`)) {
    keys.add(object.key);
  }
  for (const key of [...keys].sort()) {
    // A sidecar is `<export>.json` beside its export; an export that is itself JSON is not one.
    if (!key.endsWith('.json')) continue;
    const parts = exportKeyParts(key.slice(0, -'.json'.length));
    // The prefix also lists a longer id that begins with this one (`md-sbe-results-dem`).
    if (parts === null || parts.storeId !== storeId || !keys.has(key.slice(0, -'.json'.length))) {
      continue;
    }
    const { date, download } = parts;
    const slot = several ? `${date}/${parts.file}` : date;
    const known = newest.get(slot);
    if (known === undefined || download > known.download) {
      newest.set(slot, { date, download, sidecarKey: key });
    }
  }
  const stored: StoredExport[] = [];
  for (const [, { date, sidecarKey }] of [...newest].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const sidecar = await ctx.bucket.getJson(sidecarKey, ExportSidecarSchema);
    if (sidecar === null) continue;
    stored.push({
      date,
      objectKey: sidecarKey.slice(0, -'.json'.length),
      url: sidecar.url,
      sha256: sidecar.sha256,
      etag: sidecar.etag,
      lastModified: sidecar.last_modified,
      fetchedAt: sidecar.fetched_at,
      ...(sidecar.verified_at === undefined ? {} : { verifiedAt: sidecar.verified_at }),
    });
  }
  return stored;
}

/** Exports the reader can use, including reviewed saves for dates missing from the native store. */
export async function listReadableExports(
  ctx: RunContext,
  source: StateResultsSource,
): Promise<readonly StoredExport[]> {
  if (!canReadStored(source)) return [];
  return withVerifiedSaves(ctx, source, await listStoredExports(ctx, source), EXPORT_MAX_BYTES);
}

async function readCachedTallies(ctx: RunContext, key: string): Promise<TalliesFile | null> {
  const bytes = await ctx.bucket.getBytes(key);
  if (bytes === null) return null;
  try {
    return TalliesFileSchema.parse(JSON.parse(gunzipSync(bytes).toString('utf8')));
  } catch {
    // A cache that cannot be read (or one of the earlier one-export shape) is parsed again and rewritten.
    return null;
  }
}

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04] as const;

/** True when the bytes, or a file of the archive they are, carry `label` as written. */
export async function carriesLabel(
  sourceId: string,
  raw: Uint8Array,
  label: string,
): Promise<boolean> {
  if (!ZIP_MAGIC.every((byte, index) => raw[index] === byte)) {
    return decodeText(raw).includes(label);
  }
  try {
    return await withZip(sourceId, raw, async (archive) => {
      for (const name of archive.names) {
        if (decodeText(await archive.read(name)).includes(label)) return true;
      }
      return false;
    });
  } catch (error) {
    if (error instanceof ResultsFormatError) return false;
    throw error;
  }
}

/** HTML entities a heading or link text carries, as text. */
const LABEL_ENTITIES: Readonly<Record<string, string>> = {
  '&nbsp;': ' ',
  '&#160;': ' ',
  '&amp;': '&',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
};

/** The words of a page, a JSON settings file or an export: tags dropped, entities read, spaces collapsed. */
function visibleLabelText(raw: Uint8Array): string {
  let bytes = raw;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    try {
      bytes = new Uint8Array(gunzipSync(bytes));
    } catch {
      return '';
    }
  }
  return decodeText(bytes)
    .replace(/<[^>]*>/gu, ' ')
    .replace(/&(?:nbsp|amp|quot|apos|#160|#39);/gu, (entity) => LABEL_ENTITIES[entity] ?? entity)
    .replace(/\s+/gu, ' ');
}

/**
 * True when the text carries `label` as written, case and all, as whole words: `Official Results`
 * is not found in `Unofficial Results`. Never without a label.
 */
export function carriesCertifiedLabel(raw: Uint8Array, label: string | null | undefined): boolean {
  const wanted = (label ?? '').replace(/\s+/gu, ' ').trim();
  if (wanted === '') return false;
  const escaped = wanted.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?:$|[^\\p{L}\\p{N}])`, 'u').test(
    visibleLabelText(raw),
  );
}

/** The expected certified label for a stored export: export-specific override when provided, else static label. */
export function certifiedLabelOf(
  source: Pick<StateResultsSource, 'certifiedLabel' | 'certifiedLabelFor'>,
  stored: StoredExport,
): string | null {
  return source.certifiedLabelFor?.(stored) ?? source.certifiedLabel ?? null;
}

/** Whether the authority's separate label page carries the expected certified label for `stored`. */
export async function certifiedPageSeen(
  ctx: RunContext,
  source: StateResultsSource,
  stored: StoredExport,
): Promise<boolean> {
  const label = certifiedLabelOf(source, stored);
  if (label === null || label.trim() === '') return false;
  const url = source.certifiedLabelUrl?.(stored) ?? null;
  if (url === null) return false;
  try {
    const page = await fetchPage(ctx, source, url);
    return page !== null && carriesCertifiedLabel(page.bytes, label);
  } catch (error) {
    if (error instanceof ForbiddenHostError) {
      ctx.log.warn('results_export.label_refused', { source: source.id, host: error.host });
      return false;
    }
    if (!(error instanceof ResultsFetchError)) throw error;
    ctx.log.warn('results_export.label_unread', { source: source.id, reason: error.reason });
    return false;
  }
}

/**
 * True when the stored export states its results are certified or official (amendment A1): the
 * source's own reading of it (an Enhanced Voting answer's official flag, a county adapter's label),
 * else the source's recorded certified label found in it. False with neither.
 */
export async function statesCertified(
  source: StateResultsSource,
  stored: StoredExport,
  raw: Uint8Array,
): Promise<boolean> {
  if (source.uncertifiedCopy === true) return false;
  if (source.certifiedStored !== undefined) return source.certifiedStored(stored, raw);
  const label = certifiedLabelOf(source, stored);
  if (label === null || label === '') return false;
  return carriesLabel(source.id, raw, label);
}

/** One stored export read: its tallies and whether it states its results are certified. */
export type ReadExport = {
  readonly stored: StoredExport;
  readonly tallies: readonly ContestTally[];
  readonly certifiedStated: boolean;
};

function cacheHit(
  entry: CachedExport | undefined,
  source: StateResultsSource,
  stored: StoredExport,
): entry is CachedExport {
  return (
    entry !== undefined &&
    entry.source_sha256 === stored.sha256 &&
    entry.parser_version === source.parserVersion
  );
}

/** The tallies to publish: a contest whose printed numbers contradict each other is left out. */
function agreeing(
  ctx: RunContext,
  source: StateResultsSource,
  stored: StoredExport,
  tallies: readonly ContestTally[],
): readonly ContestTally[] {
  const leftOut = tallies.filter((tally) => tally.totalsDisagree === true);
  if (leftOut.length === 0) return tallies;
  const first = leftOut.find((tally) => tally.disagreement !== undefined);
  ctx.log.warn('results_export.totals_disagree', {
    source: source.id,
    date: stored.date,
    file: stored.objectKey,
    left_out: leftOut.length,
    contests: leftOut.slice(0, 20).map((tally) => tally.contestName),
    ...(first === undefined
      ? {}
      : { first: { contest: first.contestName, ...first.disagreement } }),
  });
  return tallies.filter((tally) => tally.totalsDisagree !== true);
}

/**
 * The tallies of the stored exports of one date of one source: the cache entry of each export
 * whose hash and parser version match, else a fresh parse; the date's cache file is rewritten once
 * when any export was parsed, keeping the other sources' entries. With `complete` the exports are
 * every stored export of the source's date, so the source's entries of other files are dropped.
 * An export that is not of its format is listed in `failed` with its error, and the others are read.
 */
export async function readDateTallies(
  ctx: RunContext,
  source: StateResultsSource,
  date: string,
  exports: readonly StoredExport[],
  complete = true,
  checkLabelUrl = false,
  options?: {
    /** When true, unchanged broken (sha256, parserVersion) inputs are parked in bucket state and skipped until input or parserVersion changes. */
    readonly useParking?: boolean;
  },
): Promise<{
  readonly read: readonly ReadExport[];
  readonly failed: readonly { readonly stored: StoredExport; readonly error: ResultsFormatError }[];
  readonly parked?: readonly ParkedParserFailure[];
}> {
  const key = bucketKeys.resultsState(source.state, date);
  const cached = await readCachedTallies(ctx, key);
  const byObject = new Map(
    (cached?.exports ?? [])
      .filter((entry) => entry.source_id === source.id)
      .map((entry) => [entry.object_key, entry] as const),
  );
  const useParking = options?.useParking === true;
  let parkedList: readonly ParkedParserFailure[] = useParking
    ? await readParkedFailures(ctx, source.state)
    : [];
  const parkedBySlot = new Map(
    parkedList.map((entry) => [
      parkingSlotKey({
        sourceId: entry.source_id,
        date: entry.date,
        objectKey: entry.object_key,
      }),
      entry,
    ]),
  );
  let parkedDirty = false;
  const read: ReadExport[] = [];
  const failed: { stored: StoredExport; error: ResultsFormatError }[] = [];
  const skippedParked: ParkedParserFailure[] = [];
  const entries: CachedExport[] = [];
  let parsed = false;
  for (const stored of exports) {
    if (fromOwnerSave(stored) && !reviewedFor(source, date, stored)) {
      failed.push({
        stored,
        error: new ResultsFormatError(
          source.id,
          'the hand save is not reviewed for this election and source',
        ),
      });
      continue;
    }
    const slotKey = parkingSlotKey({
      sourceId: source.id,
      date: stored.date,
      objectKey: stored.objectKey,
    });
    if (useParking) {
      const decision = evaluateParserParking({
        inputDigest: stored.sha256,
        readerRevision: source.parserVersion,
        parked: parkedBySlot.get(slotKey) ?? null,
      });
      if (decision.action === 'skip_parked') {
        skippedParked.push(decision.parked);
        ctx.log.info('results_export.parser_parked_skipped', {
          state: source.state,
          source: source.id,
          date: stored.date,
          objectKey: stored.objectKey,
          inputDigest: stored.sha256,
          readerRevision: source.parserVersion,
        });
        continue;
      }
    }
    const hit = byObject.get(stored.objectKey);
    if (cacheHit(hit, source, stored)) {
      read.push({
        stored,
        tallies: agreeing(ctx, source, stored, hit.tallies),
        certifiedStated: hit.certified_stated,
      });
      entries.push(hit);
      if (useParking && parkedBySlot.has(slotKey)) {
        parkedList = clearParkedFailure(parkedList, {
          sourceId: source.id,
          date: stored.date,
          objectKey: stored.objectKey,
        });
        parkedBySlot.delete(slotKey);
        parkedDirty = true;
      }
      continue;
    }
    let entry: CachedExport;
    try {
      const raw = await ctx.bucket.getBytes(stored.objectKey);
      if (raw === null) {
        throw new ResultsFormatError(source.id, 'the stored export is missing');
      }
      // A private object may have changed since listing. Never parse different bytes as a reviewed capture.
      if (fromOwnerSave(stored) && !matchesHash(raw, stored.sha256)) {
        throw new ResultsFormatError(source.id, 'the reviewed results file has changed');
      }
      const parsedTallies =
        source.parseStored === undefined
          ? await source.parse(raw, stored.date)
          : await source.parseStored(stored, raw);
      const tallies: ContestTally[] = [];
      const oversizedContestNames: ContestTally[] = [];
      const skippedContests: {
        readonly hash: string;
        readonly reason: string;
        readonly contestName: string;
        readonly issuePath: string;
        readonly issueCode: string;
      }[] = [];
      for (const tally of parsedTallies) {
        if (tally.contestName.length > CONTEST_NAME_MAX) {
          oversizedContestNames.push(tally);
          continue;
        }
        const validated = ContestTallySchema.safeParse(tally);
        if (!validated.success) {
          const hash = createHash('sha256')
            .update(JSON.stringify(tally), 'utf8')
            .digest('hex')
            .slice(0, 16);
          const issue = validated.error.issues[0];
          const issuePath = issue?.path.map((segment) => String(segment)).join('.') ?? '';
          const issueCode = issue?.code ?? 'invalid';
          const reason = `${issuePath || 'contest'}:${issueCode}`;
          skippedContests.push({
            hash,
            reason,
            contestName: tally.contestName,
            issuePath,
            issueCode,
          });
          ctx.log.warn('results_export.contest_skipped', {
            state: source.state,
            source: source.id,
            date: stored.date,
            file: stored.objectKey,
            item_hash: hash,
            reason,
          });
          continue;
        }
        tallies.push(validated.data);
      }
      if (oversizedContestNames.length > 0) {
        ctx.log.warn('results_export.contest_name_too_long', {
          state: source.state,
          source: source.id,
          date: stored.date,
          file: stored.objectKey,
          held: oversizedContestNames.length,
          max_length: CONTEST_NAME_MAX,
          longest: Math.max(...oversizedContestNames.map((tally) => tally.contestName.length)),
        });
      }
      if (skippedContests.length > 0) {
        const first = skippedContests[0];
        ctx.log.warn('results_export.contests_skipped_summary', {
          state: source.state,
          source: source.id,
          date: stored.date,
          file: stored.objectKey,
          skipped: skippedContests.length,
          total: parsedTallies.length,
          item_hashes: skippedContests.slice(0, 20).map((item) => item.hash),
        });
        ctx.log.warn('results_export.contest_quarantined', {
          state: source.state,
          source: source.id,
          date: stored.date,
          file: stored.objectKey,
          quarantined: skippedContests.length,
          ...(first === undefined
            ? {}
            : {
                first_contest: first.contestName,
                first_issue_path: first.issuePath,
                first_issue_code: first.issueCode,
              }),
        });
        if (exceedsSkippedItemLimit(skippedContests.length, parsedTallies.length)) {
          throw new ResultsFormatError(
            source.id,
            `skipped ${String(skippedContests.length)} of ${String(parsedTallies.length)} contests (>2% limit)`,
          );
        }
      }
      let certifiedStated = await statesCertified(source, stored, raw);
      if (
        !certifiedStated &&
        checkLabelUrl &&
        !fromOwnerSave(stored) &&
        source.certifiedLabelUrl !== undefined
      ) {
        certifiedStated = await certifiedPageSeen(ctx, source, stored);
      }
      entry = CachedExportSchema.parse({
        source_id: source.id,
        object_key: stored.objectKey,
        source_sha256: stored.sha256,
        parser_version: source.parserVersion,
        certified_stated: certifiedStated,
        tallies,
      });
    } catch (error) {
      if (!(error instanceof ResultsFormatError)) throw error;
      failed.push({ stored, error });
      if (useParking) {
        parkedList = parkParserFailure(parkedList, {
          sourceId: source.id,
          state: source.state,
          date: stored.date,
          objectKey: stored.objectKey,
          inputDigest: stored.sha256,
          readerRevision: source.parserVersion,
          errorDetail: error.message,
          parkedAt: ctx.now.toISOString(),
        });
        const updated = parkedList.find(
          (item) =>
            parkingSlotKey({
              sourceId: item.source_id,
              date: item.date,
              objectKey: item.object_key,
            }) === slotKey,
        );
        if (updated !== undefined) parkedBySlot.set(slotKey, updated);
        parkedDirty = true;
      }
      continue;
    }
    parsed = true;
    if (useParking && parkedBySlot.has(slotKey)) {
      parkedList = clearParkedFailure(parkedList, {
        sourceId: source.id,
        date: stored.date,
        objectKey: stored.objectKey,
      });
      parkedBySlot.delete(slotKey);
      parkedDirty = true;
    }
    read.push({
      stored,
      tallies: agreeing(ctx, source, stored, entry.tallies),
      certifiedStated: entry.certified_stated,
    });
    entries.push(entry);
  }
  if (useParking && parkedDirty) {
    await writeParkedFailures(ctx, source.state, parkedList);
  }
  const kept = new Set(entries.map((entry) => entry.object_key));
  // A hand save is a fallback, never authority to prune a native cache entry.
  const replace = complete && !exports.some(fromOwnerSave);
  const stale = replace && [...byObject.keys()].some((objectKey) => !kept.has(objectKey));
  if (parsed || stale) {
    const others = (cached?.exports ?? []).filter(
      (entry) => entry.source_id !== source.id || (!replace && !kept.has(entry.object_key)),
    );
    const file = TalliesFileSchema.parse({
      exports: [...others, ...entries].sort(
        (a, b) => byteOrder(a.source_id, b.source_id) || byteOrder(a.object_key, b.object_key),
      ),
    });
    await ctx.bucket.putBytes(
      key,
      new Uint8Array(gzipSync(Buffer.from(JSON.stringify(file), 'utf8'))),
      'application/gzip',
    );
  }
  return useParking ? { read, failed, parked: skippedParked } : { read, failed };
}

/**
 * The tallies of one stored export (readDateTallies over that export alone, the date's other
 * entries kept); rejects with ResultsFormatError when it is not of its format.
 */
export async function readTallies(
  ctx: RunContext,
  source: StateResultsSource,
  stored: StoredExport,
): Promise<readonly ContestTally[]> {
  const { read, failed } = await readDateTallies(ctx, source, stored.date, [stored], false);
  const [problem] = failed;
  if (problem !== undefined) throw problem.error;
  return read[0]?.tallies ?? [];
}

/** The stored exports by election date, ascending. */
export function exportsByDate(
  stored: readonly StoredExport[],
): ReadonlyMap<string, readonly StoredExport[]> {
  const byDate = new Map<string, StoredExport[]>();
  for (const item of [...stored].sort(
    (a, b) => byteOrder(a.date, b.date) || byteOrder(a.objectKey, b.objectKey),
  )) {
    const list = byDate.get(item.date) ?? [];
    list.push(item);
    byDate.set(item.date, list);
  }
  return byDate;
}
