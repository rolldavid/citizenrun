// Kentucky's county candidate filings (`ky-sos`): the ASP.NET search page's "Excel spreadsheet of
// All Candidates" export, which a visitor presses without choosing anything, read through the
// shared browser path into the list's raw/filings key (PIPE-collect, 7.1 rule 8).
import { browserListRecipe } from './browser-list.ts';

export const kySosRecipe = browserListRecipe({
  id: 'ky-sos',
  sourceId: 'ky-sos',
  state: 'KY',
  kind: 'postback',
  pageUrl: 'https://web.sos.ky.gov/CandidateFilings/countyfilings.aspx',
  control: 'Excel spreadsheet of All Candidates',
  extension: 'bin',
});
