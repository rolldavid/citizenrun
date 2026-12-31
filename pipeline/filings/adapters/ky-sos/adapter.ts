// The Kentucky county clerk filings adapter (`ky-sos`): the Secretary of State's "Candidate Filings
// with the County Clerk" list, every filing made with a county clerk for the county, city, school
// board and conservation district offices (and magistrates, constables and the other county
// officers), read through its "Excel spreadsheet of All Candidates" export (ky-common/lists.ts). The
// page has no election selector and the export names no election, so a row's election follows from
// its party and filing date (ky-common/election-label.ts). The page says the list lags the clerks'
// own records; a row that appears late is a new row, and a row's absence is never read as a
// withdrawal (D-328). A row placed on an office whose candidates file with the Secretary of State
// (KRS 118.165(1)) is left to `ky-sos-statewide`, so one candidacy has one source.
import type { KyListPage, KySosDeps } from '../ky-common/lists.ts';
import {
  KY_EXPORT_CONTROL,
  KY_SOS_LIVE_DEPS,
  KY_STATE,
  combineKyParts,
  fetchKyList,
} from '../ky-common/lists.ts';
import { kyFiledWithSecretaryOfState, parseKyList } from '../ky-common/parse.ts';
import type { KyListSpec } from '../ky-common/parse.ts';
import type { FilingAdapter, MultiPartSource } from '../../types.ts';
import { resolveOffice } from './contest-map.ts';
import { KY_SOS_PRESENCE, KY_SOS_STATUS_MAP } from './status-map.ts';

export const KY_SOS_SOURCE_ID = 'ky-sos';
/** The list page: no election selector. */
export const KY_SOS_LIST_URL = 'https://web.sos.ky.gov/CandidateFilings/countyfilings.aspx';
export const KY_SOS_PAGE: KyListPage = {
  url: KY_SOS_LIST_URL,
  electionSelect: null,
  exportControl: KY_EXPORT_CONTROL,
};

/** The export's header, in order, as the page wrote it (read from the copy of 2026-11-29). */
export const KY_SOS_COLUMNS: readonly string[] = [
  'County',
  'Last Name',
  'First Name',
  'Middle Name',
  'Suffix',
  'Party',
  'Office',
  'Office Description',
  'District',
  'Date filed',
  'PO Address',
  'PO City',
  'PO State',
  'PO Zip',
  'EMail',
  'Unexpired',
  'Withdrawn',
  'Disqualified',
  'Deceased',
];

/** The export's mailing address and email columns: never read (D-084). */
export const KY_SOS_CONTACT_COLUMNS: readonly string[] = [
  'PO Address',
  'PO City',
  'PO State',
  'PO Zip',
  'EMail',
];

export const KY_SOS_SPEC: KyListSpec = {
  sourceId: KY_SOS_SOURCE_ID,
  listUrl: KY_SOS_LIST_URL,
  columns: KY_SOS_COLUMNS,
  read: {
    last: 'Last Name',
    first: 'First Name',
    middle: 'Middle Name',
    suffix: 'Suffix',
    party: 'Party',
    office: 'Office',
    description: 'Office Description',
    district: 'District',
    division: null,
    county: 'County',
    filed: 'Date filed',
    unexpired: 'Unexpired',
    flags: ['Withdrawn', 'Disqualified', 'Deceased'],
  },
  statusMap: KY_SOS_STATUS_MAP,
  presence: KY_SOS_PRESENCE,
  resolveOffice,
  withhold: kyFiledWithSecretaryOfState,
};

/** The adapter with its own session dependency. */
export function createKySos(deps: KySosDeps): FilingAdapter & MultiPartSource {
  return {
    id: KY_SOS_SOURCE_ID,
    state: KY_STATE,
    class: 'form_driven',
    conditional: false,
    // The county clerks take the filings of every county, city, school and district office.
    coversLocalOffices: true,
    fetch: (ctx) =>
      fetchKyList(ctx, deps, {
        page: KY_SOS_PAGE,
        sourceId: KY_SOS_SOURCE_ID,
        columns: KY_SOS_COLUMNS,
      }),
    parse: (raw, parse) => parseKyList(raw, parse, KY_SOS_SPEC),
    combineParts: (parts) => combineKyParts(parts, KY_SOS_COLUMNS),
  };
}

/** The Kentucky county clerk filings adapter; its fetch uses the run's fetcher and the fetch layer's browser. */
export const kySos: FilingAdapter & MultiPartSource = createKySos(KY_SOS_LIVE_DEPS);

export {
  KY_EMEETING_BASE_URL,
  KY_EMEETING_FORBIDDEN_PATHS,
  KY_EMEETING_GRID_PATH,
  KY_HELD_CROSSWALK_UNIT_KEYS,
  aggregateKyWatchCoverage,
  buildKyAgencyGridUrl,
  classifyKyAgencyFirstPage,
  classifyKySampleBallotStatus,
  evaluateKyTurnoverCheck,
  isAllowedKyEmeetingUrl,
  validateKyAgencyCrosswalk,
} from './school-fallback.ts';
export type {
  KyAgencyFirstPageClassification,
  KyAgencyFirstPageSignal,
  KyAgencyGridRow,
  KyCrosswalkRow,
  KyCrosswalkValidation,
  KyFallbackRoute,
  KyTurnoverInput,
  KyTurnoverStatus,
  KyTurnoverVerdict,
  KyWatchCoverageSummary,
  KyWatchOfficeEntry,
} from './school-fallback.ts';
