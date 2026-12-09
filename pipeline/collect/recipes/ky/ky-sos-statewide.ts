// Kentucky's statewide candidate filings (`ky-sos-statewide`): the filings page's "Excel
// spreadsheet of All Candidates" export, read through the shared browser path into the list's
// raw/filings key (PIPE-collect, 7.1 rule 8).
import { browserListRecipe } from './browser-list.ts';

export const kySosStatewideRecipe = browserListRecipe({
  id: 'ky-sos-statewide',
  sourceId: 'ky-sos-statewide',
  state: 'KY',
  kind: 'postback',
  pageUrl: 'https://web.sos.ky.gov/CandidateFilings/Default.aspx',
  control: 'Excel spreadsheet of All Candidates',
  extension: 'bin',
});
