// City of Wildwood, Missouri April 6, 2027 municipal candidate filing adapter (`mo-wildwood-2027`).
// Reuses `parseWildwoodMunicipalFilingsHtml` from `pipeline/filings/watched.ts`, drops any
// incidental contact PII before emitting allow-listed rows, and preserves ward assignments across
// Wards One through Eight.
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow } from '@citizenrun/shared';
import type { Fetcher, StreamResult } from '../../../lib/fetch/types.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';
import { parseWildwoodMunicipalFilingsHtml } from '../../watched.ts';

export const MO_WILDWOOD_2027_SOURCE_ID = 'mo-wildwood-2027';
export const MO_WILDWOOD_2027_STATE = 'MO';
export const MO_WILDWOOD_2027_ELECTION_DATE = '2027-04-06';
export const MO_WILDWOOD_2027_URL =
  'https://cityofwildwood.com/2245/Municipal-Elections-and-Voting';

const MAX_HTML_BYTES = 5_000_000;

function streamError(
  result: Exclude<StreamResult, { kind: 'streamed' | 'not_modified' }>,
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

/** Pure synchronous parser for the Wildwood April 6, 2027 municipal candidate HTML page. */
export function parseMoWildwood2027(
  raw: Uint8Array,
  sourceUrl: string = MO_WILDWOOD_2027_URL,
): ParseResult {
  const html = new TextDecoder('utf-8').decode(raw);
  const parsed = parseWildwoodMunicipalFilingsHtml(html, sourceUrl);
  const rows: ParsedFiling[] = [];
  const seen = new Set<string>();

  for (const entry of parsed.candidates) {
    if (looksPersonal(entry.candidateName) || looksPersonal(entry.officeText)) continue;
    const key = filingKey({
      state: MO_WILDWOOD_2027_STATE,
      source: MO_WILDWOOD_2027_SOURCE_ID,
      electionDate: MO_WILDWOOD_2027_ELECTION_DATE,
      officeText: entry.officeText,
      rawName: entry.candidateName,
    });
    if (seen.has(key)) continue;
    seen.add(key);

    const parts = nameParts(entry.candidateName, 'first_last');
    const row: AllowedFilingRow = {
      name: entry.candidateName,
      first_name: parts.first_name,
      middle_name: parts.middle_name,
      last_name: parts.last_name,
      suffix: parts.suffix,
      office_text: entry.officeText,
      district_text: `Ward ${String(entry.ward)}`,
      jurisdiction_text: 'Wildwood',
      party: null,
      status: 'filed',
      filed_on: null,
      election_date: MO_WILDWOOD_2027_ELECTION_DATE,
      source_url: sourceUrl,
    };
    rows.push({
      row,
      officeHint: null,
      electionKind: 'general',
      facts: [],
    });
  }

  return {
    rows,
    errors: 0,
    partyLabels: [],
    statusLabels: rows.length > 0 ? ['filed'] : [],
  };
}

async function fetchMoWildwood2027(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const chunks: Uint8Array[] = [];
  const res = await fetcher.stream(
    {
      url: MO_WILDWOOD_2027_URL,
      class: 'adapter',
      state: MO_WILDWOOD_2027_STATE,
      purpose: `snapshot:${MO_WILDWOOD_2027_SOURCE_ID}`,
      maxBytes: MAX_HTML_BYTES,
      transientStream: true,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind === 'not_modified') return null;
  if (res.kind !== 'streamed') throw streamError(res);
  if (res.aborted || res.status !== 200) throw new FilingFetchError('fetch_failed');

  return putRawSnapshot(ctx.run.bucket, {
    state: MO_WILDWOOD_2027_STATE,
    source: MO_WILDWOOD_2027_SOURCE_ID,
    now: ctx.run.now,
    ext: 'html',
    body: new Uint8Array(Buffer.concat(chunks)),
    url: res.finalUrl,
    status: res.status,
  });
}

export function createMoWildwood2027(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: MO_WILDWOOD_2027_SOURCE_ID,
    state: MO_WILDWOOD_2027_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchMoWildwood2027(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: (raw) => parseMoWildwood2027(raw),
  };
}

/** Registered City of Wildwood, Missouri April 6, 2027 municipal filing adapter. */
export const moWildwood2027: FilingAdapter = createMoWildwood2027({ fetcher: null });
