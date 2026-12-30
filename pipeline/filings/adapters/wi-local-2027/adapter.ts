// Wisconsin 2027 municipal spring election candidate filing adapter (`wi-local-2027`).
// Downloads Neenah's official Common Council page into `raw/filings/WI/` and parses both
// structured municipal filing envelopes (Neenah candidate listing & Eau Claire candidate tracker)
// and live Neenah Common Council roster HTML through `parse.ts`.
import { decodeHtml } from '../../../crawlers/text-decode.ts';
import type { Fetcher, FetchResult } from '../../../lib/fetch/types.ts';
import { rawSnapshotKey, recordRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, FilingAdapter, ParseResult, RawSnapshot } from '../../types.ts';
import {
  NEENAH_ROSTER_URL,
  applyNoncandidacyGuard,
  parseEauClaireCandidateTracker,
  parseNeenahCandidateFilings,
  parseNeenahCouncilRoster,
} from './parse.ts';
import type {
  EauClaireTrackerRowInput,
  NeenahCandidateRowInput,
  NeenahRosterSeat,
} from './parse.ts';

export const WI_LOCAL_2027_SOURCE_ID = 'wi-local-2027';
export const WI_LOCAL_2027_STATE = 'WI';

export type WiLocal2027Envelope =
  | {
      readonly kind: 'neenah';
      readonly sourceUrl?: string;
      readonly rosterSeats?: readonly NeenahRosterSeat[];
      readonly entries: readonly NeenahCandidateRowInput[];
    }
  | {
      readonly kind: 'eau_claire';
      readonly sourceUrl?: string;
      readonly entries: readonly EauClaireTrackerRowInput[];
    };

function isEnvelope(value: unknown): value is WiLocal2027Envelope {
  if (typeof value !== 'object' || value === null || !('kind' in value)) return false;
  const kind = (value as { kind?: unknown }).kind;
  return kind === 'neenah' || kind === 'eau_claire';
}

/** Pure parser for `wi-local-2027` raw snapshots (structured Neenah/Eau Claire JSON or Neenah roster HTML). */
export function parseWiLocal2027(raw: Uint8Array): ParseResult {
  const text = decodeHtml(raw, null);
  const trimmed = text.trimStart();
  if (trimmed.startsWith('{')) {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      throw new FilingFormatError('wi-local-2027 snapshot is invalid JSON');
    }
    if (!isEnvelope(parsedJson)) {
      throw new FilingFormatError('wi-local-2027 JSON snapshot has an unrecognized kind');
    }
    if (parsedJson.kind === 'neenah') {
      const out = parseNeenahCandidateFilings(parsedJson.entries, {
        ...(parsedJson.rosterSeats !== undefined ? { rosterSeats: parsedJson.rosterSeats } : {}),
        ...(parsedJson.sourceUrl !== undefined ? { sourceUrl: parsedJson.sourceUrl } : {}),
      });
      return {
        rows: out.rows,
        errors: out.errors,
        partyLabels: out.partyLabels,
        statusLabels: out.statusLabels,
        ...(out.rows.length === 0 && out.noncandidacyNotices.length > 0
          ? { withheld: out.noncandidacyNotices.length }
          : {}),
      };
    }
    const out = parseEauClaireCandidateTracker(parsedJson.entries, parsedJson.sourceUrl);
    return {
      rows: out.rows,
      errors: out.errors,
      partyLabels: out.partyLabels,
      statusLabels: out.statusLabels,
      ...(out.rows.length === 0 && out.incumbents.length > 0
        ? { withheld: out.incumbents.length }
        : {}),
    };
  }

  // Live HTML roster check: verify structure via `parseNeenahCouncilRoster` without inventing filings.
  const roster = parseNeenahCouncilRoster(text, NEENAH_ROSTER_URL);
  return {
    rows: [],
    errors: 0,
    partyLabels: [],
    statusLabels: [],
    withheld: roster.seatCount,
    listedEmpty: true,
  };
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

/** Downloads Neenah's official Common Council page into raw/filings/WI/. */
export async function fetchWiLocal2027(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const previous =
    ctx.previous !== null && ctx.previous.url === NEENAH_ROSTER_URL ? ctx.previous : null;
  const bodyKey = rawSnapshotKey(WI_LOCAL_2027_STATE, WI_LOCAL_2027_SOURCE_ID, ctx.run.now, 'html');
  const result = await fetcher.download(
    {
      url: NEENAH_ROSTER_URL,
      class: 'adapter',
      state: WI_LOCAL_2027_STATE,
      purpose: `snapshot:${WI_LOCAL_2027_SOURCE_ID}`,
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
    url: NEENAH_ROSTER_URL,
    fetchedAt: ctx.run.now.toISOString(),
    status: result.status,
    etag: result.etag,
    lastModified: result.lastModified,
    sha256: result.sha256,
    bytes: result.bytes,
  });
}

export function createWiLocal2027(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: WI_LOCAL_2027_SOURCE_ID,
    state: WI_LOCAL_2027_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchWiLocal2027(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: (raw) => parseWiLocal2027(raw),
  };
}

/** Registered Wisconsin 2027 municipal spring election candidate filing adapter. */
export const wiLocal2027: FilingAdapter = createWiLocal2027({ fetcher: null });

export { applyNoncandidacyGuard };
