// Colorado's statewide results (`co-sos-results`): the Secretary of State's Clarity election sites
// listed in data/clarity-elections.yaml, and the general elections before 2022 listed here, resolved
// through the contest inventory (PIPE-results-state). Each history site was found in the host's
// statewide election list and its detail export read on the date given; the election date is the
// one the export's own `ElectionDate` prints.
import { ClarityElectionsSchema, claritySource, loadClarityElections } from './clarity.ts';
import type { ClarityElection } from './clarity.ts';
import type { StateResultsSource } from './types.ts';

export const SOURCE_IDS = ['co-sos-results'] as const;

const ELECTIONS_LIST = 'https://results.enr.clarityelections.com/CO/elections.json';

/** The statewide general election sites of 2018 and 2020 (PIPE-results-state rule 7: history). */
export const CO_HISTORY_ELECTIONS: readonly ClarityElection[] = ClarityElectionsSchema.parse([
  {
    state: 'CO',
    county_fips: null,
    election_date: '2018-11-06',
    site_url: 'https://results.enr.clarityelections.com/CO/91808/',
    found_on: ELECTIONS_LIST,
    found_on_read: '2026-12-14',
  },
  {
    state: 'CO',
    county_fips: null,
    election_date: '2020-11-03',
    site_url: 'https://results.enr.clarityelections.com/CO/105975/',
    found_on: ELECTIONS_LIST,
    found_on_read: '2026-12-14',
  },
]);

/** data/clarity-elections.yaml's sites and the history sites, each site once (the YAML's entry wins). */
export async function coElections(
  listed: () => Promise<readonly ClarityElection[]> = loadClarityElections,
): Promise<readonly ClarityElection[]> {
  const yaml = await listed();
  const seen = new Set(yaml.map((entry) => entry.site_url));
  return [...yaml, ...CO_HISTORY_ELECTIONS.filter((entry) => !seen.has(entry.site_url))];
}

export const SOURCE: StateResultsSource = claritySource('CO', 'statewide', () => coElections());
