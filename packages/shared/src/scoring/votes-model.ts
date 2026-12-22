import { STATE_CODES } from '../constants/geo.ts';
import type { TurnoutClass } from './turnout-class.ts';

/** L-votes-model: the five inputs, in order. */
export const VOTES_MODEL_FEATURES = [
  'office_type',
  'state',
  'turnout_class',
  'log10_electorate',
  'contested_last',
] as const;
export type VotesModelFeature = (typeof VOTES_MODEL_FEATURES)[number];

/**
 * L-votes-model: the office type ids of the office types data file, in byte order. A value's index
 * is its code, so a new office type shifts the codes and needs a retrain.
 */
const OFFICE_TYPE_CODES: readonly string[] = Object.freeze([
  'attorney-general',
  'board-of-review',
  'city-council',
  'city-officer',
  'community-college-board',
  'coop-board',
  'county-assessor',
  'county-clerk',
  'county-commission',
  'county-executive',
  'county-row-other',
  'county-treasurer',
  'district-attorney',
  'fire-district-board',
  'governor',
  'hospital-district-board',
  'insurance-commissioner',
  'justice-of-the-peace',
  'labor-commissioner',
  'mayor',
  'oil-gas-land-commission',
  'party-committee',
  'party-precinct-committee',
  'pension-board',
  'public-power-board',
  'school-board',
  'school-superintendent',
  'secretary-of-state',
  'sheriff',
  'soil-water-conservation-board',
  'special-district-other',
  'state-appellate-judge',
  'state-education-board',
  'state-house',
  'state-senate',
  'state-treasurer',
  'statewide-executive-other',
  'township-board',
  'township-officer',
  'transit-board',
  'trial-judge',
  'university-regent',
  'us-house',
  'us-president',
  'us-senate',
  'us-vice-president',
  'utility-commission',
  'water-district-board',
]);

/** L-votes-model: the nine turnout classes, in the order of the TurnoutClass union. */
const TURNOUT_CLASS_CODES = Object.freeze([
  'presidential_general',
  'midterm_general',
  'odd_year_general',
  'primary',
  'standalone_local',
  'odd_year_statewide',
  'spring_local',
  'spring_with_presidential_primary',
  'runoff',
] as const satisfies readonly TurnoutClass[]);

/** L-votes-model: the categories of the three categorical inputs; a value's index is its code. */
export const VOTES_MODEL_CODES: {
  readonly office_type: readonly string[];
  readonly state: readonly string[];
  readonly turnout_class: readonly TurnoutClass[];
} = Object.freeze({
  office_type: OFFICE_TYPE_CODES,
  // A sorted copy: STATE_CODES keeps the migration's order.
  state: Object.freeze([...STATE_CODES].sort()),
  turnout_class: TURNOUT_CLASS_CODES,
});
