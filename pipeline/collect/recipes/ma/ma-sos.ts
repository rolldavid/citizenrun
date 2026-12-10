// Massachusetts' state election candidate list (`ma-sos`): an HTML page of candidate entries with
// street addresses, on a host that answers the plain client with an Incapsula challenge. The
// honest browser reads the page into the list's raw/filings key only, never the raw cache
// (PIPE-collect, 7.1 rule 8); a challenge to the browser ends it as one (D-1005 item 2).
import { browserListRecipe } from '../ky/browser-list.ts';

export const maSosRecipe = browserListRecipe({
  id: 'ma-sos',
  sourceId: 'ma-sos',
  state: 'MA',
  kind: 'download',
  pageUrl:
    'https://www.sec.state.ma.us/divisions/elections/research-and-statistics/2026-state-election-candidates.htm',
  control: null,
  extension: 'html',
});
