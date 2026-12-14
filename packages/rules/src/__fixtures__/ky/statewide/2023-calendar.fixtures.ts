import type { RulesFixture } from '../../../types.ts';
import {
  LIEUTENANT_GOVERNOR,
  NOMINATED_OFFICERS,
  REPRESENTATIVE,
  filerCases,
  isFederal,
  officeLabel,
  partisanContests,
} from './offices.ts';

// The State Board of Elections' 2023 election calendar.
const DATES =
  'Tuesday 5/16 • Primary Election Day (first Tuesday after third Monday in May) … Tuesday 11/7 • General Election Day (first Tuesday after first Monday in November).';
const OPENS =
  'Wednesday 11/9/22 Earliest date for the affixing of signatures on candidate filing forms for an office on the ballot in 2023 (not prior to the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot).';
const PARTY =
  'Friday 1/6 4:00 PM Candidate filing deadline: last day to file nomination papers for candidates who must run in primary.';
const STATEMENT =
  'Monday 4/3 4:00 PM** Last day for independent, political organization and political group candidates, except candidates for federal office and candidates for mayor or legislative body in cities of the home rule class participating in partisan elections, to file a statement –of-candidacy form with the same office at which nomination papers are filed (not later than April 1 preceding the day fixed by law for holding of regular elections for the offices sought). … **If the office in which the statement-of-candidacy form is to be filed is closed on April 1, the form may be filed on the next business day.';
const PETITION =
  'Tuesday 6/6 4:00 PM Candidate filing deadline: last day to file any petition, certificate, statement, or nomination papers that must be filed by the first Tuesday after the first Monday in June preceding the election for the office sought.';

const CONTESTS = partisanContests('2023-05-16', '2023-11-07');
const OFFICES = NOMINATED_OFFICERS;

export const fixture: RulesFixture = {
  state: 'KY',
  source: {
    title: '2023 Kentucky Election Calendar (Final Revision), State Board of Elections',
    url: 'https://elect.ky.gov/calendar/Documents/2023%20Election%20Calendar%20(Final%20Revision).pdf',
    retrievedOn: '2026-12-14',
    sha256: '33ac33587c7f0e40464d49e373d6e9b7b169a0bcbeb403f17961be38511ebe81',
  },
  contests: [
    ...OFFICES.map((office) => ({
      id: `ky-2023-${officeLabel(office)}-contests`,
      office,
      year: 2023,
      expect: CONTESTS,
      quote: DATES,
    })),
    // The Lieutenant Governor is elected with the Governor at the general, with no primary of his
    // or her own (KRS 118.126); the General Assembly is not elected in an odd year.
    {
      id: 'ky-2023-lieutenant-governor-contests',
      office: LIEUTENANT_GOVERNOR,
      year: 2023,
      expect: [{ date: '2023-11-07', kind: 'general', party: null }],
      quote: DATES,
    },
    { id: 'ky-2023-state-house-contests', office: REPRESENTATIVE, year: 2023, expect: [], quote: DATES },
  ],
  cases: filerCases({
    year: 2023,
    offices: OFFICES,
    primary: { date: '2023-05-16', kind: 'primary', party: 'republican' },
    general: { date: '2023-11-07', kind: 'general', party: null },
    party: {
      track: 'party_primary',
      opensOn: '2022-11-09',
      closesOn: '2023-01-06',
      closesTime: '16:00',
    },
    // A candidate for federal office files no statement-of-candidacy form: the June petition
    // closes the track.
    independent: (office) => ({
      track: 'independent',
      opensOn: '2022-11-09',
      closesOn: isFederal(office) ? '2023-06-06' : '2023-04-03',
      closesTime: '16:00',
      petitionOpens: '2022-11-09',
      petitionDue: '2023-06-06',
    }),
    partyQuote: `${OPENS} … ${PARTY}`,
    independentQuote: (office) =>
      isFederal(office) ? `${OPENS} … ${PETITION}` : `${OPENS} … ${STATEMENT} … ${PETITION}`,
  }),
};
