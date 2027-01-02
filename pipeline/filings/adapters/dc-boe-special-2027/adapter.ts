// District of Columbia Board of Elections special election candidate list adapter
// (`dc-boe-special-2027`). Discovers the latest dated Special Election Candidate List PDF linked
// from the Board's special-election page and reuses the `dc-boe-general` positioned-column table
// parser so Contact Person, Street Address, Zip Code, Phone Number, and Email Address columns are
// never read into any output field.
//
// Because the special-election candidate list names individuals who picked up nominating petitions
// (not ballot-certified candidates), rows emit `status: 'filed'` (never `on_ballot`).
import { decodeHtml } from '../../../crawlers/text-decode.ts';
import { chooseListLink } from '../../../lib/reachability.ts';
import { FilingFetchError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  MultiPartSource,
  ParseContext,
  ParseResult,
  RawSnapshot,
} from '../../types.ts';
import { parseDcBoeGeneralList } from '../dc-boe-general/adapter.ts';
import {
  DC_BOE_STATE,
  combineDcBoeRawParts,
  dcBoeFetchError,
  fetchDcBoeList,
} from '../dc-boe-general/layout.ts';
import type { DcBoeDeps } from '../dc-boe-general/layout.ts';

export const DC_BOE_SPECIAL_2027_SOURCE_ID = 'dc-boe-special-2027';
export const DC_BOE_SPECIAL_2027_PAGE_URL =
  'https://www.dcboe.org/elections/at-large_member_of_the_council_special_election';
export const DC_BOE_SPECIAL_2027_LINK_PATTERN =
  '/getContentAsset/[^?]+Special-Election-CANDIDATE-LIST[^?]*\\.pdf(?:\\?.*)?$';
export const DC_BOE_SPECIAL_2027_ELECTION_DATE = '2027-04-06';

/** Discovers the newest Special Election Candidate List PDF URL on the DC BOE page. */
async function discoverSpecialListUrl(ctx: AdapterContext, deps: DcBoeDeps): Promise<string> {
  const fetcher = deps.fetcher ?? ctx.run.fetcher;
  const page = await fetcher.fetch({
    url: DC_BOE_SPECIAL_2027_PAGE_URL,
    class: 'adapter',
    state: DC_BOE_STATE,
    purpose: `index:${DC_BOE_SPECIAL_2027_SOURCE_ID}`,
  });
  if (page.kind !== 'ok') {
    throw dcBoeFetchError(page.kind);
  }
  const html = await ctx.run.bucket.getBytes(page.cacheKey);
  if (html === null) {
    throw new FilingFetchError('fetch_failed', 'special election page is not in the cache');
  }
  const link = chooseListLink(
    decodeHtml(html, page.contentType),
    page.finalUrl,
    DC_BOE_SPECIAL_2027_LINK_PATTERN,
  );
  if (link === null || !link.startsWith('https://')) {
    throw new FilingFetchError('fetch_failed', 'special election page links no candidate list PDF');
  }
  return link;
}

/** Pure: parses the combined DC special-election candidate list text layer into allow-listed rows. */
export function parseDcBoeSpecial2027(raw: Uint8Array, parse: ParseContext): ParseResult {
  return parseDcBoeGeneralList(raw, parse, {
    sourceId: DC_BOE_SPECIAL_2027_SOURCE_ID,
    presenceStatus: 'filed',
    defaultElection: {
      electionDate: DC_BOE_SPECIAL_2027_ELECTION_DATE,
      kind: 'special',
    },
  });
}

/** Fetches the discovered DC special-election candidate PDF and stores its positioned text layer. */
async function fetchDcBoeSpecial2027(
  ctx: AdapterContext,
  deps: DcBoeDeps,
): Promise<RawSnapshot | null> {
  const pdfUrl = await discoverSpecialListUrl(ctx, deps);
  return fetchDcBoeList(ctx, deps, {
    source: DC_BOE_SPECIAL_2027_SOURCE_ID,
    url: pdfUrl,
    label: 'At-Large and Ward 4 Member of the Council Special Election Candidate List',
  });
}

/** The DC special-election adapter with an injectable fetcher (uses the run's fetcher when null). */
export function createDcBoeSpecial2027(deps: DcBoeDeps): FilingAdapter & MultiPartSource {
  return {
    id: DC_BOE_SPECIAL_2027_SOURCE_ID,
    state: DC_BOE_STATE,
    class: 'single_file',
    conditional: true,
    coversLocalOffices: true,
    fetch: (ctx) => fetchDcBoeSpecial2027(ctx, deps),
    parse: parseDcBoeSpecial2027,
    combineParts: combineDcBoeRawParts,
  };
}

/** Registered DC April 6, 2027 Council Special Election candidate list adapter. */
export const dcBoeSpecial2027: FilingAdapter & MultiPartSource = createDcBoeSpecial2027({
  fetcher: null,
});
