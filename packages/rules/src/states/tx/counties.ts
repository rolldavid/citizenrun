// Texas's counties and county row offices (D-950, D-951). Every office of the family's fragment
// names an id the base module already exports: the county officers elected at the general election
// on tx_county_general, the district attorneys, whose election years no text read gives, on
// tx_no_public_election (D-923), and each of them on tx_partisan (Election Code § 172.001). So this
// part declares no schedule, no track set and no run plan of its own (the base's run-plan table
// answers every office type), and no countyPay: each commissioners court sets its county officers'
// pay (Local Gov't Code § 152.013), which the base already states (D-317).
import type { StateRulesPart } from '../../compose.ts';

const STATE = 'TX';

/** The base module's schedules the counties fragment names. */
export const TX_COUNTIES_BASE_SCHEDULES: readonly string[] = [
  'tx_county_general',
  'tx_no_public_election',
];

/** The base module's track sets the counties fragment names. */
export const TX_COUNTIES_BASE_TRACK_SETS: readonly string[] = ['tx_partisan', 'tx_local'];

function unknown(what: string, id: string): never {
  throw new RangeError(`${STATE} counties: unknown ${what} ${id}`);
}

/**
 * Texas's counties family: no id of its own, because the base answers every office the fragment
 * writes. A composed module never routes an office here; a direct call names an id the part does
 * not declare and throws.
 */
export const txCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: ({ office }) => unknown('schedule', office.schedule),
  filingTracks: ({ office }) => unknown('track set', office.trackSet),
  certificationDate: ({ office }) => unknown('schedule', office.schedule),
  runPlan: () => null,
};
