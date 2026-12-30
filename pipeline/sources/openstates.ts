// The Open States people CSV of one state (D-313). Only ten columns are read; every other column,
// the address, phone and email columns included, is dropped as each record is parsed (D-084).
import { Readable } from 'node:stream';
import { IsoDateSchema, SOURCE_URL_MAX, parseSafeUrl } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { readDelimited } from '../lib/csv.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  DatasetFileMissingError,
  DatasetUnavailableError,
  EDITION_FILES_DIR,
  EDITION_RECORD_FILE,
  ensureDatasetFile,
  readEditionRecord,
  rememberEditionRecord,
} from './dataset.ts';

export const SOURCE_IDS = ['openstates'] as const;

export const OPENSTATES_DATASET = 'openstates';

/** Maximum age (days) for a stored Open States CSV fallback before emitting a stale-age alarm. */
export const OPENSTATES_FALLBACK_MAX_AGE_DAYS = 3;

/** Bucket key recording a same-day host refusal from `data.openstates.org` so the host is asked at most once per day. */
export const OPENSTATES_HOST_STATUS_KEY = 'pipeline-state/openstates-host-status.json';

const OpenStatesHostStatusSchema = z.strictObject({
  refused_on: IsoDateSchema,
  reason: z.string().min(1).max(200),
  status: z.int().nullable(),
});

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const FALLBACK_OPENSTATES_SOURCE_URL = 'https://data.openstates.org/people/current/';
const runHostRefusals = new WeakMap<RunContext, { reason: string; status: number | null }>();

/** The header of the current-legislators file (PIPE-known-bodies). */
export const OPENSTATES_HEADER = [
  'id',
  'name',
  'current_party',
  'current_district',
  'current_chamber',
  'given_name',
  'family_name',
  'gender',
  'email',
  'biography',
  'birth_date',
  'death_date',
  'image',
  'links',
  'sources',
  'capitol_address',
  'capitol_voice',
  'capitol_fax',
  'district_address',
  'district_voice',
  'district_fax',
  'twitter',
  'youtube',
  'instagram',
  'facebook',
  'wikidata',
] as const;

/** The only columns the parser reads. */
export const OPENSTATES_READ = [
  'id',
  'name',
  'current_party',
  'current_district',
  'current_chamber',
  'given_name',
  'family_name',
  'image',
  'links',
  'sources',
  'wikidata',
] as const;

type ReadColumn = (typeof OPENSTATES_READ)[number];

export type OpenStatesChamber = 'upper' | 'lower' | 'legislature';

export type OpenStatesPerson = {
  readonly id: string;
  readonly name: string;
  readonly currentParty: string | null;
  readonly currentDistrict: string;
  readonly currentChamber: OpenStatesChamber;
  readonly givenName: string | null;
  readonly familyName: string | null;
  readonly links: readonly string[];
  readonly sources: readonly string[];
  readonly wikidata?: string | null;
};

const CHAMBERS: ReadonlySet<string> = new Set(['upper', 'lower', 'legislature']);

function isChamber(value: string): value is OpenStatesChamber {
  return CHAMBERS.has(value);
}

function orNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

const WIKIDATA_QID = /^Q[1-9]\d{0,15}$/;

function wikidataOrNull(value: string): string | null {
  const trimmed = value.trim();
  return WIKIDATA_QID.test(trimmed) ? trimmed : null;
}

/** A `links` or `sources` cell: URLs separated by `;` (and whitespace), empties removed. */
function splitUrls(value: string): readonly string[] {
  return value
    .split(/[;\s]+/)
    .map((token) => token.trim())
    .filter((token) => token !== '');
}

/**
 * The file's people. The header must hold every name of OPENSTATES_HEADER, in any order and with
 * any extra columns; otherwise the missing names. A row whose `current_chamber` is not `upper`,
 * `lower` or `legislature`, or that has no `id` or `name`, is dropped and counted in `dropped`.
 * The `image` column is read and discarded here: it points at the legislature's own server and
 * never leaves this function (D-313).
 */
export async function parseOpenStatesCsv(
  text: string,
): Promise<
  | { ok: true; rows: readonly OpenStatesPerson[]; dropped: number }
  | { ok: false; missing: readonly string[] }
> {
  const records = readDelimited(Readable.from([Buffer.from(text, 'utf8')]), {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  });
  let index: Readonly<Record<ReadColumn, number>> | null = null;
  const rows: OpenStatesPerson[] = [];
  let dropped = 0;
  for await (const { record } of records) {
    if (index === null) {
      const header = record.map((name) => name.trim());
      const missing = OPENSTATES_HEADER.filter((name) => !header.includes(name));
      if (missing.length > 0) {
        return { ok: false, missing };
      }
      const positions: Partial<Record<ReadColumn, number>> = {};
      for (const name of OPENSTATES_READ) {
        positions[name] = header.indexOf(name);
      }
      index = positions as Record<ReadColumn, number>; // every read column was found above
      continue;
    }
    const at = index;
    const cell = (name: ReadColumn): string => record[at[name]] ?? '';
    const chamber = cell('current_chamber').trim();
    if (!isChamber(chamber) || cell('id').trim() === '' || cell('name').trim() === '') {
      dropped += 1;
      continue;
    }
    // `image` is deliberately not copied into the row (D-313).
    rows.push({
      id: cell('id').trim(),
      name: cell('name').trim(),
      currentParty: orNull(cell('current_party')),
      currentDistrict: cell('current_district').trim(),
      currentChamber: chamber,
      givenName: orNull(cell('given_name')),
      familyName: orNull(cell('family_name')),
      links: splitUrls(cell('links')),
      sources: splitUrls(cell('sources')),
      wikidata: wikidataOrNull(cell('wikidata')),
    });
  }
  if (index === null) {
    return { ok: false, missing: [...OPENSTATES_HEADER] };
  }
  return { ok: true, rows, dropped };
}

const WIKIPEDIA_PREFIX = 'https://en.wikipedia.org/wiki/';
const WIKIPEDIA_MAX = 10;

/**
 * The English Wikipedia pages among the person's `links` then `sources`: https URLs that pass the
 * safe-URL check, whose host is en.wikipedia.org and whose path starts `/wiki/`; de-duplicated in
 * order, at most ten.
 */
export function wikipediaUrls(person: OpenStatesPerson): readonly string[] {
  const urls: string[] = [];
  for (const token of [...person.links, ...person.sources]) {
    const parsed = parseSafeUrl(token, SOURCE_URL_MAX);
    if (parsed === null || !parsed.url.startsWith(WIKIPEDIA_PREFIX)) {
      continue;
    }
    if (parsed.url.length === WIKIPEDIA_PREFIX.length || urls.includes(parsed.url)) {
      continue;
    }
    urls.push(parsed.url);
    if (urls.length === WIKIPEDIA_MAX) {
      break;
    }
  }
  return urls;
}

const NON_OFFICIAL_HOSTS = new Set([
  'en.wikipedia.org',
  'wikipedia.org',
  'ballotpedia.org',
  'justfacts.votesmart.org',
  'votesmart.org',
  'linkedin.com',
  'www.linkedin.com',
  'facebook.com',
  'www.facebook.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'www.instagram.com',
  'youtube.com',
  'www.youtube.com',
  'tiktok.com',
  'www.tiktok.com',
  'bsky.app',
]);

function isGovHost(host: string): boolean {
  return (
    host.endsWith('.gov') ||
    host.endsWith('.us') ||
    host.includes('.leg.') ||
    host.includes('legislature.')
  );
}

/**
 * The best safe https website from a person's `links`: prefers official government/legislative
 * hosts, ignores wiki/reference/social hosts, and falls back to the first remaining https link.
 */
export function officialWebsite(links: readonly string[]): string | null {
  let fallback: string | null = null;
  for (const raw of links) {
    const parsed = parseSafeUrl(raw, SOURCE_URL_MAX);
    if (parsed === null || !parsed.url.startsWith('https://')) {
      continue;
    }
    const host = new URL(parsed.url).hostname.toLowerCase();
    if (NON_OFFICIAL_HOSTS.has(host)) {
      continue;
    }
    if (isGovHost(host)) {
      return parsed.url;
    }
    if (fallback === null) {
      fallback = parsed.url;
    }
  }
  return fallback;
}

export type OpenStatesStalenessInput = {
  readonly csvLastModified: string | null;
  readonly archiveCommitDate: string | null;
  readonly archiveOnlyCurrent: number;
  readonly seatMismatches: number;
};

export type OpenStatesStalenessReport = {
  readonly stale: boolean;
  readonly reasons: readonly string[];
  readonly csvLastModified: string | null;
  readonly archiveCommitDate: string | null;
  readonly archiveOnlyCurrent: number;
  readonly seatMismatches: number;
};

/**
 * Evaluates whether a state's generated Open States CSV is lagging behind the YAML archive,
 * catching publisher writer failures (stale Last-Modified timestamp, current archive legislators
 * missing from the CSV, or CSV rows whose chamber/district disagree with the archive).
 */
export function evaluateOpenStatesStaleness(
  input: OpenStatesStalenessInput,
): OpenStatesStalenessReport {
  const reasons: string[] = [];
  if (input.csvLastModified !== null && input.archiveCommitDate !== null) {
    const csvMs = Date.parse(input.csvLastModified);
    const archiveMs = Date.parse(input.archiveCommitDate);
    if (Number.isFinite(csvMs) && Number.isFinite(archiveMs) && csvMs < archiveMs) {
      reasons.push('csv_older_than_archive');
    }
  }
  if (input.archiveOnlyCurrent > 0) {
    reasons.push('archive_members_missing_from_csv');
  }
  if (input.seatMismatches > 0) {
    reasons.push('csv_seat_mismatch');
  }
  return {
    stale: reasons.length > 0,
    reasons,
    csvLastModified: input.csvLastModified,
    archiveCommitDate: input.archiveCommitDate,
    archiveOnlyCurrent: input.archiveOnlyCurrent,
    seatMismatches: input.seatMismatches,
  };
}

export type LoadedOpenStatesFile = {
  readonly key: string;
  readonly text: string;
  readonly lastModified: string | null;
  readonly edition: string;
  readonly fromStoredFallback: boolean;
  readonly ageDays: number;
};

function openStatesAgeDays(edition: string, today: string): number {
  const fromMs = Date.parse(`${edition}T00:00:00.000Z`);
  const toMs = Date.parse(`${today}T00:00:00.000Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0;
  return Math.max(0, Math.round((toMs - fromMs) / DAY_MS));
}

function isOpenStatesHostRefusal(reason: string, status?: number): boolean {
  return (
    status === 403 ||
    reason === 'blocked_host' ||
    reason === 'forbidden_host' ||
    reason === 'challenge' ||
    reason === 'http_403' ||
    reason === 'needs_seed' ||
    reason === 'robots' ||
    reason === 'terms'
  );
}

async function readDailyHostRefusal(
  ctx: RunContext,
): Promise<{ reason: string; status: number | null } | null> {
  const inRun = runHostRefusals.get(ctx);
  if (inRun !== undefined) return inRun;
  try {
    const stored = await ctx.bucket.getJson(OPENSTATES_HOST_STATUS_KEY, OpenStatesHostStatusSchema);
    if (stored !== null && stored.refused_on === ctx.today) {
      const entry = { reason: stored.reason, status: stored.status };
      runHostRefusals.set(ctx, entry);
      return entry;
    }
  } catch {
    // Unreadable status file does not block fetching.
  }
  return null;
}

async function recordDailyHostRefusal(
  ctx: RunContext,
  reason: string,
  status: number | null,
): Promise<void> {
  runHostRefusals.set(ctx, { reason, status });
  if (ctx.bucket.dryRun) return;
  try {
    await ctx.bucket.putJson(
      OPENSTATES_HOST_STATUS_KEY,
      { refused_on: ctx.today, reason, status },
      OpenStatesHostStatusSchema,
    );
  } catch {
    // Non-fatal: in-memory refusal still prevents per-state retries in this run.
  }
}

/**
 * Falls back to the newest already-stored Open States CSV edition (`<= ctx.today`) for `state`
 * when `data.openstates.org` refuses requests, logging its age in days.
 */
async function loadStoredOpenStates(
  ctx: RunContext,
  state: string,
  fileName: string,
  reason: string,
): Promise<LoadedOpenStatesFile | null> {
  const prefix = `datasets/${OPENSTATES_DATASET}/`;
  const editions = new Set<string>();
  for await (const obj of ctx.bucket.list(prefix)) {
    const rest = obj.key.slice(prefix.length);
    const slash = rest.indexOf('/');
    if (slash <= 0) continue;
    const edition = rest.slice(0, slash);
    const rel = rest.slice(slash + 1);
    if (
      rel === fileName &&
      ISO_DATE.test(edition) &&
      edition <= ctx.today &&
      rel !== EDITION_RECORD_FILE &&
      !rel.startsWith(`${EDITION_FILES_DIR}/`)
    ) {
      editions.add(edition);
    }
  }
  const ordered = [...editions].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  for (const edition of ordered) {
    const key = bucketKeys.dataset(OPENSTATES_DATASET, edition, fileName);
    const bytes = await ctx.bucket.getBytes(key);
    if (bytes === null) continue;
    const record = await readEditionRecord(ctx, OPENSTATES_DATASET, edition).catch(() => null);
    if (record === null) {
      rememberEditionRecord(ctx, {
        dataset: OPENSTATES_DATASET,
        edition,
        downloaded_on: edition,
        source_url: `${FALLBACK_OPENSTATES_SOURCE_URL}${fileName}`,
        seeded: false,
        files: [],
      });
    }
    const lastModified =
      record?.files.find((file) => file.name === fileName)?.last_modified ?? null;
    const ageDays = openStatesAgeDays(edition, ctx.today);
    ctx.log.warn('openstates.stored_edition_fallback', {
      state,
      edition,
      ageDays,
      reason,
      stale: ageDays > OPENSTATES_FALLBACK_MAX_AGE_DAYS,
    });
    return {
      key,
      text: new TextDecoder('utf-8').decode(bytes),
      lastModified,
      edition,
      fromStoredFallback: true,
      ageDays,
    };
  }
  return null;
}

/**
 * The state's file for today's edition, downloaded through the fetcher, its text and last-modified
 * header. When `data.openstates.org` refuses (403 / blocked host), remembers the refusal for the
 * rest of the day so the host is asked at most once per day across all states, and falls back to
 * the newest stored edition with an age warning.
 */
export async function loadOpenStates(
  ctx: RunContext,
  state: string,
): Promise<LoadedOpenStatesFile> {
  const st = state.toLowerCase();
  const fileName = `${st}.csv`;
  const url = `https://data.openstates.org/people/current/${fileName}`;

  const refusedToday = await readDailyHostRefusal(ctx);
  if (refusedToday !== null) {
    const stored = await loadStoredOpenStates(ctx, state, fileName, refusedToday.reason);
    if (stored !== null) return stored;
    throw new DatasetUnavailableError(OPENSTATES_DATASET, refusedToday.reason);
  }

  const result = await ensureDatasetFile(ctx, {
    dataset: OPENSTATES_DATASET,
    edition: ctx.today,
    file: fileName,
    url,
  });

  if ('needsSeed' in result) {
    await recordDailyHostRefusal(ctx, 'needs_seed', null);
    const stored = await loadStoredOpenStates(ctx, state, fileName, 'needs_seed');
    if (stored !== null) return stored;
    throw new DatasetUnavailableError(OPENSTATES_DATASET, 'needs_seed');
  }
  if ('failed' in result) {
    const reason = result.status === 403 ? 'http_403' : result.failed;
    if (isOpenStatesHostRefusal(reason, result.status)) {
      await recordDailyHostRefusal(ctx, reason, result.status ?? null);
    }
    const stored = await loadStoredOpenStates(ctx, state, fileName, reason);
    if (stored !== null) return stored;
    throw new DatasetUnavailableError(OPENSTATES_DATASET, reason);
  }

  const bytes = await ctx.bucket.getBytes(result.key);
  if (bytes === null) {
    throw new DatasetFileMissingError(result.key);
  }
  const edition = await readEditionRecord(ctx, OPENSTATES_DATASET, ctx.today).catch(() => null);
  const lastModified = edition?.files.find((file) => file.name === fileName)?.last_modified ?? null;
  return {
    key: result.key,
    text: new TextDecoder('utf-8').decode(bytes),
    lastModified,
    edition: ctx.today,
    fromStoredFallback: false,
    ageDays: 0,
  };
}
