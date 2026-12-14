// The Maryland State Board of Elections' local candidate list (PIPE-filings): the "Local Offices"
// part of the State Board's list of each election, with its "Download (CSV)" file: the county
// offices of the 23 counties and Baltimore City, and the municipal offices on the State's ballot.
// A municipal election other than Baltimore City's is not an election of the Election Law Article,
// so other municipal candidates are not on it and stay with the crawler. The layout, the status map
// and the parse are shared with the statewide part (md-sbe-common).
import type { Fetcher } from '../../../lib/fetch/types.ts';
import type { FilingAdapter, ParseContext, ParseResult } from '../../types.ts';
import { fetchMdList } from '../md-sbe-common/fetch.ts';
import { parseMdSbeList } from '../md-sbe-common/layout.ts';
import type { MdList } from '../md-sbe-common/layout.ts';
import { resolveOffice } from './contest-map.ts';

/** The 2026 Gubernatorial General's local part: the file the snapshot entry archives, and its page. */
export const MD_LOCAL_LIST: MdList = {
  source: 'md-sbe-local',
  part: 'local',
  csvUrl:
    'https://elections.maryland.gov/elections/2026/general_candidates/2026_GG_all_counties_candidatelist.csv',
  pageUrl:
    'https://elections.maryland.gov/elections/2026/general_candidates/2026_GG_all_counties_candidatelist.html',
};

/** Pure: the local part's CSV to allow-listed rows. */
export function parseMdLocal(raw: Uint8Array, parse: ParseContext): ParseResult {
  return parseMdSbeList(MD_LOCAL_LIST, resolveOffice, raw, parse);
}

/** The adapter with its own fetcher, or the run's when `fetcher` is null. */
export function createMdSbeLocal(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: MD_LOCAL_LIST.source,
    state: 'MD',
    class: 'single_file',
    conditional: true,
    coversLocalOffices: true,
    fetch: (ctx) => fetchMdList(MD_LOCAL_LIST, ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseMdLocal,
  };
}

/** The Maryland local adapter; its fetch uses the run's fetcher. */
export const mdSbeLocal: FilingAdapter = createMdSbeLocal({ fetcher: null });
