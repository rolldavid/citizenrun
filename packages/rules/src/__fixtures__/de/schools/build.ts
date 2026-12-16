// Builds one election calendar's fixture for the school board election: the May contest and, for
// each office, the notice of candidacy's last day and hour as the calendar publishes them.
import type { IsoDate, RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD, SCHOOL_OFFICES } from './offices.ts';

export type SchoolCalendar = {
  readonly id: string; // 'de-schools-2024'
  readonly source: RulesFixture['source'];
  readonly year: number;
  readonly election: IsoDate;
  readonly filingCloses: IsoDate;
  readonly electionQuote: string;
  readonly filingQuote: string;
};

export function schoolFixture(c: SchoolCalendar): RulesFixture {
  return {
    state: 'DE',
    source: c.source,
    contests: [
      {
        id: `${c.id}-contests`,
        office: SCHOOL_BOARD,
        year: c.year,
        expect: [{ date: c.election, kind: 'general', party: null }],
        quote: c.electionQuote,
      },
    ],
    cases: SCHOOL_OFFICES.map((office) => ({
      id: `${c.id}-${office.templateKey}`,
      office,
      contest: { date: c.election, kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', closesOn: c.filingCloses, closesTime: '16:30' }],
      quote: c.filingQuote,
    })),
  };
}
