// Illinois 2027 county consolidated-election candidate filing adapter (`il-county-2027`).
// Downloads Pike County's official Platinum VRMS HTML candidate listing into `raw/filings/IL/`
// and also parses structured JSON snapshots for Kankakee, Peoria, LaSalle (regular + write-in
// tracks), and Ogle rotated-column school filing lists through the shared `parse.ts` guards.
import { decodeHtml } from '../../../crawlers/text-decode.ts';
import type { Fetcher, FetchResult } from '../../../lib/fetch/types.ts';
import { rawSnapshotKey, recordRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, FilingAdapter, ParseResult, RawSnapshot } from '../../types.ts';
import {
  PIKE_VRMS_URL,
  mergeLaSalleFilingTracks,
  parseKankakeeSchoolFilings,
  parseLaSalleFilingTrack,
  parseOgleRotatedSchoolFilings,
  parsePeoriaSchoolFilings,
  parsePikePlatinumVrmsHtml,
} from './parse.ts';
import type {
  KankakeeFilingRowInput,
  LaSalleContestEntry,
  OgleRotatedPage,
  PeoriaSchoolFilingInput,
} from './parse.ts';

export const IL_COUNTY_2027_SOURCE_ID = 'il-county-2027';
export const IL_COUNTY_2027_STATE = 'IL';

export type IlCounty2027Envelope =
  | {
      readonly kind: 'kankakee';
      readonly sourceUrl?: string;
      readonly rows: readonly KankakeeFilingRowInput[];
    }
  | {
      readonly kind: 'peoria';
      readonly sourceUrl?: string;
      readonly filingYear?: number;
      readonly entries: readonly PeoriaSchoolFilingInput[];
    }
  | {
      readonly kind: 'lasalle';
      readonly regularUrl?: string;
      readonly writeInUrl?: string;
      readonly regular: readonly LaSalleContestEntry[];
      readonly writeIn: readonly LaSalleContestEntry[];
    }
  | {
      readonly kind: 'ogle';
      readonly sourceUrl?: string;
      readonly pages: readonly OgleRotatedPage[];
    };

function isEnvelope(value: unknown): value is IlCounty2027Envelope {
  if (typeof value !== 'object' || value === null || !('kind' in value)) return false;
  const kind = (value as { kind?: unknown }).kind;
  return kind === 'kankakee' || kind === 'peoria' || kind === 'lasalle' || kind === 'ogle';
}

/** Pure parser for `il-county-2027` raw snapshots (Pike VRMS HTML or structured county JSON). */
export function parseIlCounty2027(raw: Uint8Array): ParseResult {
  const text = decodeHtml(raw, null);
  const trimmed = text.trimStart();
  if (trimmed.startsWith('{')) {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      throw new FilingFormatError('il-county-2027 snapshot is invalid JSON');
    }
    if (!isEnvelope(parsedJson)) {
      throw new FilingFormatError('il-county-2027 JSON snapshot has an unrecognized kind');
    }
    switch (parsedJson.kind) {
      case 'kankakee':
        return parseKankakeeSchoolFilings(
          parsedJson.rows,
          parsedJson.sourceUrl !== undefined ? { sourceUrl: parsedJson.sourceUrl } : undefined,
        );
      case 'peoria':
        return parsePeoriaSchoolFilings(parsedJson.entries, {
          ...(parsedJson.sourceUrl !== undefined ? { sourceUrl: parsedJson.sourceUrl } : {}),
          ...(parsedJson.filingYear !== undefined ? { filingYear: parsedJson.filingYear } : {}),
        });
      case 'lasalle': {
        const reg = parseLaSalleFilingTrack(parsedJson.regular, 'regular', parsedJson.regularUrl);
        const wi = parseLaSalleFilingTrack(parsedJson.writeIn, 'write_in', parsedJson.writeInUrl);
        const merged = mergeLaSalleFilingTracks(reg.records, wi.records);
        const rows = merged.flatMap((contest) => [
          ...contest.regularFilings,
          ...contest.writeInFilings,
        ]);
        return {
          rows,
          errors: reg.errors + wi.errors,
          partyLabels: [],
          statusLabels: rows.length > 0 ? ['filed'] : [],
          ...(rows.length === 0 && merged.length > 0 ? { listedEmpty: true } : {}),
        };
      }
      case 'ogle':
        return parseOgleRotatedSchoolFilings(
          parsedJson.pages,
          parsedJson.sourceUrl !== undefined ? { sourceUrl: parsedJson.sourceUrl } : undefined,
        );
    }
  }
  return parsePikePlatinumVrmsHtml(text);
}

function fetchError(
  result: Exclude<FetchResult, { kind: 'ok' | 'not_modified' }>,
): FilingFetchError {
  switch (result.kind) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'error':
      return new FilingFetchError('fetch_failed');
  }
}

/** Downloads Pike County's official April 6, 2027 Platinum VRMS candidate HTML into raw/filings/IL/. */
export async function fetchIlCounty2027(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const previous =
    ctx.previous !== null && ctx.previous.url === PIKE_VRMS_URL ? ctx.previous : null;
  const bodyKey = rawSnapshotKey(
    IL_COUNTY_2027_STATE,
    IL_COUNTY_2027_SOURCE_ID,
    ctx.run.now,
    'html',
  );
  const result = await fetcher.download(
    {
      url: PIKE_VRMS_URL,
      class: 'adapter',
      state: IL_COUNTY_2027_STATE,
      purpose: `snapshot:${IL_COUNTY_2027_SOURCE_ID}`,
      ...(previous !== null
        ? { conditional: { etag: previous.etag, lastModified: previous.lastModified } }
        : {}),
    },
    bodyKey,
  );
  if (result.kind === 'not_modified') return null;
  if (result.kind !== 'ok') throw fetchError(result);
  if (previous !== null && result.sha256 === previous.sha256) {
    await ctx.run.bucket.delete([bodyKey]);
    return null;
  }
  return recordRawSnapshot(ctx.run.bucket, {
    bodyKey,
    url: PIKE_VRMS_URL,
    fetchedAt: ctx.run.now.toISOString(),
    status: result.status,
    etag: result.etag,
    lastModified: result.lastModified,
    sha256: result.sha256,
    bytes: result.bytes,
  });
}

export function createIlCounty2027(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: IL_COUNTY_2027_SOURCE_ID,
    state: IL_COUNTY_2027_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchIlCounty2027(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: (raw) => parseIlCounty2027(raw),
  };
}

/** Registered Illinois 2027 county consolidated-election candidate filing adapter. */
export const ilCounty2027: FilingAdapter = createIlCounty2027({ fetcher: null });
