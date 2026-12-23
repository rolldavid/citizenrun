// Iowa's results sources (PIPE-results-state):
// 1. `ia-sos-results`: the Secretary of State publishes each election's official canvass on
//    sos.iowa.gov. The host answered the pipeline's user agent with a challenge page (D-087), so
//    this source stays `robots`: it makes no request, and its files wait for a hand save
//    (OI-local-fetches).
// 2. `ia-clarity-results`: Iowa's statewide Clarity election-night reporting portal on
//    results.enr.clarityelections.com/IA/, resolved through the contest inventory. Each verified
//    statewide election site's `current_ver.txt` and `reports/detailxml.zip` are read directly
//    without touching sos.iowa.gov.
import { ClarityElectionsSchema, claritySource, loadClarityElections } from './clarity.ts';
import type { ClarityElection } from './clarity.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['ia-sos-results', 'ia-clarity-results'] as const;

const SOURCE_ID = 'ia-sos-results';
const IA_CLARITY_PORTAL = 'https://results.enr.clarityelections.com/IA/';

const IA_CLARITY_LIST = 'https://results.enr.clarityelections.com/IA/elections.json';

/** Verified statewide Iowa Clarity ENR sites (`detailxml.zip` or `json/en/summary.json`). */
export const IA_CLARITY_ELECTIONS: readonly ClarityElection[] = ClarityElectionsSchema.parse([
  {
    state: 'IA',
    county_fips: null,
    election_date: '2024-11-05',
    kind: 'General Election',
    site_url: 'https://results.enr.clarityelections.com/IA/122322/',
    found_on: IA_CLARITY_PORTAL,
    found_on_read: '2026-12-21',
  },
  {
    state: 'IA',
    county_fips: null,
    election_date: '2026-11-03',
    kind: '2026 General Election',
    site_url: 'https://results.enr.clarityelections.com/IA/127077/',
    found_on: IA_CLARITY_LIST,
    found_on_read: '2026-12-23',
  },
  {
    state: 'IA',
    county_fips: null,
    election_date: '2026-12-15',
    kind: '2026 Special - SD 11',
    site_url: 'https://results.enr.clarityelections.com/IA/127774/',
    found_on: IA_CLARITY_LIST,
    found_on_read: '2026-12-23',
  },
]);

/** data/clarity-elections.yaml's IA sites and the verified statewide sites (YAML wins on overlap). */
export async function iaClarityElections(
  listed: () => Promise<readonly ClarityElection[]> = loadClarityElections,
): Promise<readonly ClarityElection[]> {
  const yaml = await listed();
  const seen = new Set(yaml.map((entry) => entry.site_url));
  return [...yaml, ...IA_CLARITY_ELECTIONS.filter((entry) => !seen.has(entry.site_url))];
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'IA',
  // The host challenged the fetcher (D-087): no request is made.
  status: 'robots',
  resolver: 'inventory',
  certifiedLabel: null,
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(null);
  },

  fetchDate(): Promise<StoredExport | null> {
    return Promise.resolve(null);
  },

  parse(): Promise<readonly ContestTally[]> {
    return Promise.reject(
      new ResultsFormatError(SOURCE_ID, 'no layout of this source has been read yet'),
    );
  },
};

export const CLARITY_SOURCE: StateResultsSource = claritySource('IA', 'statewide', () =>
  iaClarityElections(),
);
