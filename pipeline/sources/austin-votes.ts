// The City of Austin's council voting record (dataset 3c89-i35a): one row per member per item. The
// columns are those of the saved row set under __fixtures__/socrata-votes/.
import type { SocrataVoteSet } from './socrata-votes.ts';

export const SOURCE_IDS = ['austin-council-votes'] as const;

export const AUSTIN_VOTES: SocrataVoteSet = Object.freeze({
  source: 'austin-council-votes',
  resourceUrl: 'https://datahub.austintexas.gov/resource/3c89-i35a.json',
  columns: Object.freeze({
    date: 'meeting_date',
    item: 'item_id',
    meeting: null,
    member: 'voter_name',
    value: 'vote_cast',
    action: 'action_taken',
    result: null,
    title: 'item_description',
    text: null,
    matter: null,
  }),
});
