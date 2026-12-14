// The City of Dallas's council voting record (dataset ts5d-gdq6): one row per member per agenda
// item. The columns are those of the saved row set under __fixtures__/socrata-votes/.
import type { SocrataVoteSet } from './socrata-votes.ts';

export const SOURCE_IDS = ['dallas-council-votes'] as const;

export const DALLAS_VOTES: SocrataVoteSet = Object.freeze({
  source: 'dallas-council-votes',
  resourceUrl: 'https://www.dallasopendata.com/resource/ts5d-gdq6.json',
  columns: Object.freeze({
    date: 'date',
    item: 'agenda_id',
    meeting: null,
    member: 'voter_name',
    value: 'vote',
    action: 'final_action_taken',
    result: null,
    title: 'agenda_item_description',
    text: null,
    matter: null,
  }),
  // The values of final_action_taken that say the item carried or did not, as passKey writes them, from
  // the set's distinct values read on 2026-12-14; any other value (a postponement, a denial, a
  // withdrawal, a hearing) gives no pass flag.
  passFlags: Object.freeze({
    passed: Object.freeze([
      'approved',
      'approved corected',
      'approved corrected',
      'approved corrected on addendum',
      'approved corrected on the addendum',
      'approved corredted',
      'approved cotrrected',
      'approved cpc decision affirmed',
      'approved cpc decision reversed',
      'approved cpc recommendation followed',
      'approved with a correction',
      'approved with correction',
      'approved with corrections',
      'other adopted as requested by the applicant subject to deed restrictions',
      'other corrected on addendum; approved',
      'other corrected on the addendum; approved as amended',
      'other floor reconsideration; approved',
    ]),
    failed: Object.freeze([
      'other did not pass',
      'other failed; item required a favorable vote of 3/4 for adoption',
      'other motion failed; did not pass',
      'other not approved',
      'other not passed',
      'other not passed (required three-fourths vote)',
      'other rejected',
    ]),
  }),
});
