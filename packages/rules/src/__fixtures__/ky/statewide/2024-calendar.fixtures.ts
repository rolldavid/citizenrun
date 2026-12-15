import type { RulesFixture } from '../../../types.ts';
import {
  GOVERNOR,
  REPRESENTATIVE,
  SENATOR_EVEN,
  SENATOR_ODD,
  US_REPRESENTATIVE,
  filerCases,
  isFederal,
  officeLabel,
  partisanContests,
} from './offices.ts';

// The State Board of Elections' 2024 election calendar.
const DATES =
  'Tuesday 5/21 • Primary Election Day (first Tuesday after third Monday in May) … Tuesday 11/5 • General Election Day (first Tuesday after first Monday in November).';
const OPENS =
  'Wednesday 11/8/23 Earliest date for the affixing of signatures on candidate filing forms for an office on the ballot in 2024 (not prior to the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot).';
const PARTY =
  'Friday 1/5 4:00 PM Candidate filing deadline: last day to file nomination papers for candidates who must run in primary to file a statement –of- candidacy form with the same office at which nomination papers are filed (first Friday following the first Monday in January).';
const STATEMENT =
  'Monday 4/1 4:00 PM** Last day for independent, political organization and political group candidates, except candidates for federal office and candidates for mayor or legislative body in cities of the home rule class participating in partisan elections, to file a statement –of-candidacy form with the same office at which nomination papers are filed (not later than April 1 preceding the day fixed by law for holding of regular elections for the offices sought). … **If the office in which the statement-of-candidacy form is to be filed is closed on April 1, the form may be filed on the next business day.';
const PETITION =
  'Tuesday 6/4 4:00 PM Candidate filing deadline: last day to file any petition, certificate, statement, or nomination papers that must be filed by the first Tuesday after the first Monday in June preceding the election for the office sought.';

const CONTESTS = partisanContests('2024-05-21', '2024-11-05');
const OFFICES = [SENATOR_ODD, REPRESENTATIVE, US_REPRESENTATIVE];

export const fixture: RulesFixture = {
  state: 'KY',
  source: {
    title: '2024 Kentucky Election Calendar (Final Revision), State Board of Elections',
    url: 'https://elect.ky.gov/Resources/Documents/2024%20Election%20Calendar%20(Final%20Revision).pdf',
    retrievedOn: '2026-12-14',
    sha256: 'b5510e0c363263912173a63ca8bac3ab229aa49991449fda43ed8edd9f1e26be',
  },
  contests: [
    ...OFFICES.map((office) => ({
      id: `ky-2024-${officeLabel(office)}-contests`,
      office,
      year: 2024,
      expect: CONTESTS,
      quote: DATES,
    })),
    // The even-numbered Senate districts and the constitutional officers are not on the ballot.
    {
      id: 'ky-2024-state-senate-even-contests',
      office: SENATOR_EVEN,
      year: 2024,
      expect: [],
      quote: DATES,
    },
    { id: 'ky-2024-governor-contests', office: GOVERNOR, year: 2024, expect: [], quote: DATES },
  ],
  cases: filerCases({
    year: 2024,
    offices: OFFICES,
    primary: { date: '2024-05-21', kind: 'primary', party: 'republican' },
    general: { date: '2024-11-05', kind: 'general', party: null },
    party: {
      track: 'party_primary',
      opensOn: '2023-11-08',
      closesOn: '2024-01-05',
      closesTime: '16:00',
    },
    // A candidate for federal office files no statement-of-candidacy form: the June petition
    // closes the track.
    independent: (office) => ({
      track: 'independent',
      opensOn: '2023-11-08',
      closesOn: isFederal(office) ? '2024-06-04' : '2024-04-01',
      closesTime: '16:00',
      petitionOpens: '2023-11-08',
      petitionDue: '2024-06-04',
    }),
    partyQuote: `${OPENS} … ${PARTY}`,
    independentQuote: (office) =>
      isFederal(office) ? `${OPENS} … ${PETITION}` : `${OPENS} … ${STATEMENT} … ${PETITION}`,
  }),
};
