// Fixtures of the resource-plan tests: dispatch requests, runs, live windows and a small workflow
// file. Every host is under example.gov and every instant is made up; nothing here is a real run.
import type {
  ActiveRun,
  AdmissionInput,
  DispatchRequest,
  LiveWindow,
} from '../admission.ts';
import type { RunGroup } from '../workflow-facts.ts';

/** A Tuesday afternoon, away from the Monday run. */
export const NOW = '2027-01-05T15:00:00.000Z';

/** The 50 states and the District of Columbia. */
export const KNOWN_STATES: readonly string[] = [
  'AK', 'AL', 'AR', 'AZ', 'CA', 'CO', 'CT', 'DC', 'DE', 'FL', 'GA', 'HI', 'IA', 'ID', 'IL', 'IN',
  'KS', 'KY', 'LA', 'MA', 'MD', 'ME', 'MI', 'MN', 'MO', 'MS', 'MT', 'NC', 'ND', 'NE', 'NH', 'NJ',
  'NM', 'NV', 'NY', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VA', 'VT', 'WA',
  'WI', 'WV', 'WY',
];

export const RESULTS = 'pipeline-results.yml';
export const MONEY = 'pipeline-money.yml';
export const LOCAL = 'pipeline-local.yml';
export const CRAWL = 'pipeline-crawl.yml';
export const STATE_STORE = 'pipeline-results-state';
/** A results host several states share. */
export const SHARED_HOST = 'results.example.gov';

/** A request with the plainest values for every field not given. */
export function request(fields: Partial<DispatchRequest> & { id: string }): DispatchRequest {
  return {
    workflow: RESULTS,
    command: 'results',
    states: 'WA',
    lane: 'current',
    requestedAt: '2027-01-05T14:00:00.000Z',
    minutes: 375,
    resources: [],
    stateResource: STATE_STORE,
    hosts: [],
    ...fields,
  };
}

/** A results or history run for named states, in its own list's group. */
export function stateRun(id: string, states: string, endsBy = '2027-01-05T18:00:00.000Z'): ActiveRun {
  return {
    id,
    workflow: RESULTS,
    runGroup: `pipeline-results-${states}`,
    states: states.split(','),
    stateResource: STATE_STORE,
    resources: [],
    endsBy,
  };
}

/** Election night in one state, from 00:00 to 06:00 local the next day (D-945). */
export const WA_ELECTION_NIGHT: LiveWindow = {
  workflow: RESULTS,
  state: 'WA',
  from: '2027-01-05T08:00:00.000Z',
  to: '2027-01-06T14:00:00.000Z',
};

/** The Monday run: every state's weekly read and the FEC file, 11:37 UTC and its time limits. */
export const MONDAY_RUN: LiveWindow = {
  workflow: RESULTS,
  state: '*',
  from: '2027-01-11T11:37:00.000Z',
  to: '2027-01-11T17:52:00.000Z',
};

/** An admission input with nothing running, no windows and no cooldowns. */
export function input(
  runGroups: Readonly<Record<string, RunGroup>>,
  fields: Partial<AdmissionInput>,
): AdmissionInput {
  return {
    now: NOW,
    knownStates: KNOWN_STATES,
    runGroups,
    requests: [],
    active: [],
    liveWindows: [],
    cooldowns: [],
    coordinated: new Set(['ai-ledger', 'publish-full']),
    ...fields,
  };
}

/** A workflow file in the shape of the pipeline's, for the facts reader. */
export const SAMPLE_WORKFLOW = `name: pipeline-sample
on:
  schedule:
    - cron: '7 1 * * *'
    - cron: '9 2 * * 0'
  workflow_dispatch:
    inputs:
      command: { type: choice, options: [all, read, publish], default: all }
      states: { type: string, default: all }
permissions:
  contents: read
concurrency:
  group: \${{ (github.event_name == 'workflow_dispatch' && (inputs.command == 'read') && inputs.states != 'all' && inputs.states != '') && format('pipeline-sample-{0}', inputs.states) || 'pipeline-sample' }}
  cancel-in-progress: false
jobs:
  plan:
    if: vars.RAILWAY_STAGING_READY == 'true' && (github.event.schedule == '7 1 * * *' || (github.event_name == 'workflow_dispatch' && inputs.command == 'read'))
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    outputs:
      states: \${{ steps.plan.outputs.states }}
      parallel: \${{ steps.plan.outputs.parallel }}
    steps:
      - id: plan
        run: pnpm run pipeline read --state all --plan-out "$RUNNER_TEMP/plan.json"
  read:
    needs: plan
    if: vars.RAILWAY_STAGING_READY == 'true' && needs.plan.outputs.states != '[]'
    runs-on: ubuntu-24.04
    timeout-minutes: 120
    strategy:
      matrix:
        state: \${{ fromJSON(needs.plan.outputs.states) }}
      max-parallel: \${{ fromJSON(needs.plan.outputs.parallel) }}
    concurrency:
      group: pipeline-sample-state-\${{ matrix.state }}
      cancel-in-progress: false
      queue: max
    env:
      FEC_API_KEY: \${{ secrets.FEC_API_KEY }}
    steps:
      - run: pnpm run pipeline read --state "$STATE"
  publish:
    needs: read
    if: \${{ !cancelled() && vars.RAILWAY_STAGING_READY == 'true' && github.event.schedule == '9 2 * * 0' }}
    runs-on: ubuntu-24.04
    timeout-minutes: 30
    steps:
      - run: |
          pnpm run pipeline bundle --kind full --plan-out "$RUNNER_TEMP/p.json"
          pnpm run pipeline bundle --kind full
  promote:
    if: \${{ vars.RAILWAY_PRODUCTION_READY == 'true' }}
    runs-on: ubuntu-24.04
    timeout-minutes: 30
    steps:
      - run: pnpm run pipeline promote --version "$VERSION"
`;
