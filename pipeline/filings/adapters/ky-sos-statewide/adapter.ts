// The Kentucky Secretary of State filings adapter (`ky-sos-statewide`): the "Candidate Filings with
// the Office of the Secretary of State" list, the filings the Secretary of State takes (statewide
// offices, members of Congress and of the General Assembly, Commonwealth's attorneys and judges,
// KRS 118.165), read through its "Excel spreadsheet of All Candidates" export (ky-common/lists.ts).
// The page's election selector names the election each export is for ("2027 Primary Election");
// each kept option is chosen in the selector's order and its export kept as one part, labelled
// with the option's text. County, city, school and district candidates file with the county clerks
// and are `ky-sos`'s, so this list covers no local office.
import type { KyListPage, KySosDeps } from '../ky-common/lists.ts';
import {
  KY_EXPORT_CONTROL,
  KY_SOS_LIVE_DEPS,
  KY_STATE,
  combineKyParts,
  fetchKyList,
} from '../ky-common/lists.ts';
import { parseKyList } from '../ky-common/parse.ts';
import type { KyListSpec } from '../ky-common/parse.ts';
import type { FilingAdapter, MultiPartSource } from '../../types.ts';
import { resolveOffice } from './contest-map.ts';
import { KY_SOS_STATEWIDE_PRESENCE, KY_SOS_STATEWIDE_STATUS_MAP } from './status-map.ts';

export const KY_SOS_STATEWIDE_SOURCE_ID = 'ky-sos-statewide';
export const KY_SOS_STATEWIDE_LIST_URL = 'https://web.sos.ky.gov/CandidateFilings/Default.aspx';
/** The page's election selector (read 2026-12-14: one option, "2027 Primary Election"). */
export const KY_SOS_STATEWIDE_ELECTION_SELECT = '#ctl00_MainContent_ddlElection';
export const KY_SOS_STATEWIDE_PAGE: KyListPage = {
  url: KY_SOS_STATEWIDE_LIST_URL,
  electionSelect: KY_SOS_STATEWIDE_ELECTION_SELECT,
  exportControl: KY_EXPORT_CONTROL,
};

/** The export's header, in order, as the page wrote it (read from the copies of 2026-11-29 to 2026-12-09). */
export const KY_SOS_STATEWIDE_COLUMNS: readonly string[] = [
  'Last Name',
  'First Name',
  'Middle Name',
  'Suffix',
  'Party',
  'Office',
  'District',
  'Division',
  'Running Mate',
  'POBox Addr.',
  'POBox City',
  'POBox State',
  'POBox Zip code',
  'Email',
  'Date filed',
  'Unexpired',
  'Withdrawn',
  'Disqualified',
];

/** The export's mailing address and email columns: never read (D-084). */
export const KY_SOS_STATEWIDE_CONTACT_COLUMNS: readonly string[] = [
  'POBox Addr.',
  'POBox City',
  'POBox State',
  'POBox Zip code',
  'Email',
];

export const KY_SOS_STATEWIDE_SPEC: KyListSpec = {
  sourceId: KY_SOS_STATEWIDE_SOURCE_ID,
  listUrl: KY_SOS_STATEWIDE_LIST_URL,
  columns: KY_SOS_STATEWIDE_COLUMNS,
  read: {
    last: 'Last Name',
    first: 'First Name',
    middle: 'Middle Name',
    suffix: 'Suffix',
    party: 'Party',
    office: 'Office',
    description: null,
    district: 'District',
    division: 'Division',
    county: null,
    filed: 'Date filed',
    unexpired: 'Unexpired',
    flags: ['Withdrawn', 'Disqualified'],
  },
  statusMap: KY_SOS_STATEWIDE_STATUS_MAP,
  presence: KY_SOS_STATEWIDE_PRESENCE,
  resolveOffice,
};

/** The adapter with its own session dependency. */
export function createKySosStatewide(deps: KySosDeps): FilingAdapter & MultiPartSource {
  return {
    id: KY_SOS_STATEWIDE_SOURCE_ID,
    state: KY_STATE,
    class: 'form_driven',
    conditional: false,
    coversLocalOffices: false,
    fetch: (ctx) =>
      fetchKyList(ctx, deps, {
        page: KY_SOS_STATEWIDE_PAGE,
        sourceId: KY_SOS_STATEWIDE_SOURCE_ID,
        columns: KY_SOS_STATEWIDE_COLUMNS,
      }),
    parse: (raw, parse) => parseKyList(raw, parse, KY_SOS_STATEWIDE_SPEC),
    combineParts: (parts) => combineKyParts(parts, KY_SOS_STATEWIDE_COLUMNS),
  };
}

/** The Kentucky Secretary of State filings adapter; its fetch uses the run's fetcher and the fetch layer's browser. */
export const kySosStatewide: FilingAdapter & MultiPartSource =
  createKySosStatewide(KY_SOS_LIVE_DEPS);
