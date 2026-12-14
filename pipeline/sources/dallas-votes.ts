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
});
