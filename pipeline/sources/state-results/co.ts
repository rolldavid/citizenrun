// Colorado's statewide results (`co-sos-results`): the Secretary of State's Clarity election sites
// listed in `elections.json`, data/clarity-elections.yaml, and the general elections before 2022
// listed here, together with participating county-child `summary.json` exports beneath each state
// site, resolved through the contest inventory (PIPE-results-state).
import type { RunContext } from '../../lib/runner.ts';
import {
  ClarityElectionsSchema,
  clarityElectionsJsonUrl,
  claritySource,
  loadClarityElections,
  parseClarityElectionsJson,
} from './clarity.ts';
import type { ClarityElection } from './clarity.ts';
import { coMultiCountyContestKey } from './contest-maps/co.ts';
import { fetchPage } from './read.ts';
import type { StateResultsSource } from './types.ts';

export const SOURCE_IDS = ['co-sos-results'] as const;

const ELECTIONS_LIST = clarityElectionsJsonUrl('CO');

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

const liveElectionsByRun = new WeakMap<RunContext, Promise<readonly ClarityElection[]>>();

function readLiveCoElections(ctx: RunContext | undefined): Promise<readonly ClarityElection[]> {
  const maybe = ctx as Partial<RunContext> | undefined;
  if (ctx === undefined || maybe?.fetcher === undefined) {
    return Promise.resolve([]);
  }
  let pending = liveElectionsByRun.get(ctx);
  if (pending === undefined) {
    pending = fetchPage(ctx, { id: SOURCE_IDS[0], state: 'CO' }, ELECTIONS_LIST)
      .then((page) =>
        page === null
          ? []
          : parseClarityElectionsJson(page.bytes, 'CO', ELECTIONS_LIST, ctx.today, 2018),
      )
      .catch(() => []);
    liveElectionsByRun.set(ctx, pending);
  }
  return pending;
}

/**
 * data/clarity-elections.yaml's sites, live `elections.json` statewide sites (when reachable),
 * and the history sites, each site once (YAML entries win on overlap).
 */
export async function coElections(
  listed: () => Promise<readonly ClarityElection[]> = loadClarityElections,
  ctx?: RunContext,
): Promise<readonly ClarityElection[]> {
  const yaml = await listed();
  const seen = new Set(yaml.map((entry) => entry.site_url));
  const out: ClarityElection[] = [...yaml];
  for (const entry of [...(await readLiveCoElections(ctx)), ...CO_HISTORY_ELECTIONS]) {
    if (seen.has(entry.site_url)) continue;
    seen.add(entry.site_url);
    out.push(entry);
  }
  return out;
}

export const SOURCE: StateResultsSource = claritySource(
  'CO',
  'statewide',
  (ctx) => coElections(loadClarityElections, ctx),
  null,
  {
    includeCountyChildren: true,
    mergeMultiCountyChildren: true,
    multiCountyContestKey: coMultiCountyContestKey,
  },
);
