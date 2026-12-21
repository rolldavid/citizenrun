export const CLAIM_RULE_VERSION = 'r2'; // L-claim-rule
export const DIRECTION_LINE_MIN = 3; // L-claim-rule
export const CATEGORY_MIN = 5; // L-claim-rule
export const CONTESTED_MIN_SHARE_BP = 1000; // L-claim-rule
export const COMPLETENESS_MIN_BP = 9500; // L-claim-rule
export const WILSON_Z = 1.959963984540054; // L-wilson
export const SUMMARY_MAX_TOPIC_LINES = 3; // L-record-summary
export const RUBRIC_PHRASE_MAX = 120; // L-never-used

/**
 * L-record-visibility: the record state of an office type that no body covers, keyed by office
 * type id, every type of the reference list once. `null` gives no Record section unless a body
 * covers the seat. A body that covers an office always wins over this constant.
 */
export const FIXED_STATE_BY_OFFICE_TYPE: Readonly<
  Record<string, 'no_recorded_votes' | 'documents_only' | null>
> = {
  governor: 'no_recorded_votes',
  'statewide-executive-other': 'no_recorded_votes',
  'attorney-general': 'no_recorded_votes',
  'secretary-of-state': 'no_recorded_votes',
  'state-treasurer': 'no_recorded_votes',
  'insurance-commissioner': 'no_recorded_votes',
  'labor-commissioner': 'no_recorded_votes',
  'state-appellate-judge': 'no_recorded_votes',
  sheriff: 'no_recorded_votes',
  'district-attorney': 'no_recorded_votes',
  'county-clerk': 'no_recorded_votes',
  'county-treasurer': 'no_recorded_votes',
  'county-assessor': 'no_recorded_votes',
  'trial-judge': 'no_recorded_votes',
  'county-row-other': 'no_recorded_votes',
  'city-officer': 'no_recorded_votes',
  'coop-board': 'no_recorded_votes',
  'party-precinct-committee': 'no_recorded_votes',
  'party-committee': 'no_recorded_votes',
  'utility-commission': 'documents_only',
  'county-commission': 'documents_only',
  'board-of-review': 'documents_only',
  'city-council': 'documents_only',
  'township-board': 'documents_only',
  'school-board': 'documents_only',
  'community-college-board': 'documents_only',
  'water-district-board': 'documents_only',
  'soil-water-conservation-board': 'documents_only',
  'hospital-district-board': 'documents_only',
  'transit-board': 'documents_only',
  'public-power-board': 'documents_only',
  'fire-district-board': 'documents_only',
  'special-district-other': 'documents_only',
  'pension-board': 'documents_only',
  'us-house': null,
  'us-senate': null,
  'state-house': null,
  'state-senate': null,
  mayor: null,
  'county-executive': null,
  'oil-gas-land-commission': null,
  'state-education-board': null,
  // Types the reference list gained after the fixed states were classed: no one statement is
  // settled as true for every holder, so none prints until a body covers the seat.
  'us-president': null,
  'us-vice-president': null,
  'university-regent': null,
  'justice-of-the-peace': null,
  'school-superintendent': null,
  'township-officer': null,
};
