// The Maryland State Board of Elections' statewide candidate list (PIPE-filings): the "Statewide
// Offices" part of the State Board's list of each election, with its "Download (CSV)" file:
// Governor and Lieutenant Governor, Comptroller, Attorney General, the U.S. House, the General
// Assembly and the judicial seats. The local offices are the other part, md-sbe-local. The layout,
// the status map and the parse are shared by both parts (md-sbe-common).
import type { Fetcher } from '../../../lib/fetch/types.ts';
import type { FilingAdapter, ParseContext, ParseResult } from '../../types.ts';
import { fetchMdList } from '../md-sbe-common/fetch.ts';
import { parseMdSbeList } from '../md-sbe-common/layout.ts';
import type { MdList } from '../md-sbe-common/layout.ts';
import { resolveOffice } from './contest-map.ts';

/** The 2026 Gubernatorial General's statewide part: the file the snapshot entry archives, and its page. */
export const MD_STATEWIDE_LIST: MdList = {
  source: 'md-sbe-statewide',
  part: 'statewide',
  csvUrl:
    'https://elections.maryland.gov/elections/2026/general_candidates/2026_GG_statewide_candidatelist.csv',
  pageUrl:
    'https://elections.maryland.gov/elections/2026/general_candidates/2026_GG_statewide_candidatelist.html',
};

/** Pure: the statewide part's CSV to allow-listed rows. */
export function parseMdStatewide(raw: Uint8Array, parse: ParseContext): ParseResult {
  return parseMdSbeList(MD_STATEWIDE_LIST, resolveOffice, raw, parse);
}

/** The adapter with its own fetcher, or the run's when `fetcher` is null. */
export function createMdSbeStatewide(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: MD_STATEWIDE_LIST.source,
    state: 'MD',
    class: 'single_file',
    conditional: true,
    coversLocalOffices: false,
    fetch: (ctx) => fetchMdList(MD_STATEWIDE_LIST, ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseMdStatewide,
  };
}

/** The Maryland statewide adapter; its fetch uses the run's fetcher. */
export const mdSbeStatewide: FilingAdapter = createMdSbeStatewide({ fetcher: null });
