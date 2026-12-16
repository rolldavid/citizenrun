// The Conservation Commission's notice of a year's conservation district director election, as one
// fixture: the June election and the May filing period, quoted from the Commission's event page.
import type { RulesFixture } from '../../../types.ts';
import { conservationDirector } from './offices.ts';

export type ConservationNotice = {
  readonly year: number;
  /** The position the notice puts on the ballot. */
  readonly position: 1 | 2 | 3;
  readonly url: string;
  readonly sha256: string;
  readonly election: string;
  readonly opensOn: string;
  readonly closesOn: string;
  /** The notice's sentence naming the election day. */
  readonly electionQuote: string;
  /** The notice's sentence giving the filing period. */
  readonly filingQuote: string;
};

export function conservationFixture(notice: ConservationNotice): RulesFixture {
  const year = String(notice.year);
  const office = conservationDirector(notice.position);
  return {
    state: 'OK',
    source: {
      title: `District Director Election Candidate Filing Period, ${year} (Oklahoma Conservation Commission)`,
      url: notice.url,
      retrievedOn: '2026-12-14',
      sha256: notice.sha256,
    },
    contests: [
      {
        id: `ok-${year}-conservation-contests`,
        office,
        year: notice.year,
        expect: [{ date: notice.election, kind: 'general', party: null }],
        quote: notice.electionQuote,
      },
    ],
    cases: [
      {
        id: `ok-${year}-conservation`,
        office,
        contest: { date: notice.election, kind: 'general', party: null },
        expect: [
          {
            track: 'nonpartisan',
            opensOn: notice.opensOn,
            closesOn: notice.closesOn,
            closesTime: null,
          },
        ],
        quote: notice.filingQuote,
      },
    ],
  };
}
