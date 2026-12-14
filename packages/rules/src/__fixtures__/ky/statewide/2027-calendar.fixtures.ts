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

// The State Board of Elections' 2027 election calendar.
const DATES =
  'Tuesday 5/18/27 • Primary Election Day (first Tuesday after third Monday in May) … Tuesday 11/2/27 • General Election Day (first Tuesday after first Monday in November).';
const OPENS =
  'Wednesday 11/4/26 Earliest date for the affixing of signatures on candidate filing forms for an office on the ballot in 2027 (not prior to the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot).';
const PARTY =
  'Friday 1/8/27 4:00 PM Candidate filing deadline: last day to file nomination papers for candidates who must run in primary to file a statement of candidacy form with the same office at which nomination papers are filed (first Friday following the first Monday in January).';
const STATEMENT =
  'Thursday 4/1/27 4:00 PM Last day for independent, political organization and political group candidates, except candidates for federal office and candidates for mayor or legislative body in cities of the home rule class participating in partisan elections, to file a statement –of-candidacy form with the same office at which nomination papers are filed (not later than April 1 preceding the day fixed by law for holding of regular elections for the offices sought).';
const PETITION =
  'Tuesday 6/8/27 Candidate filing deadline: last day to file any petition, certificate, statement, or nomination papers that must be filed by the first Tuesday after the first Monday in June preceding the election for the office sought.';

const CONTESTS = partisanContests('2027-05-18', '2027-11-02');
const OFFICES = NOMINATED_OFFICERS;

export const fixture: RulesFixture = {
  state: 'KY',
  source: {
    title: '2027 Kentucky Election Calendar, State Board of Elections',
    url: 'https://elect.ky.gov/Resources/Documents/2027%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-14',
    sha256: '4b697811d67e79ecfe64c0ea1139b2886f9a83b72fb800049cc648a2bdd49045',
  },
  contests: [
    ...OFFICES.map((office) => ({
      id: `ky-2027-${officeLabel(office)}-contests`,
      office,
      year: 2027,
      expect: CONTESTS,
      quote: DATES,
    })),
    // The Lieutenant Governor is elected with the Governor at the general, with no primary of his
    // or her own (KRS 118.126); the General Assembly is not elected in an odd year.
    {
      id: 'ky-2027-lieutenant-governor-contests',
      office: LIEUTENANT_GOVERNOR,
      year: 2027,
      expect: [{ date: '2027-11-02', kind: 'general', party: null }],
      quote: DATES,
    },
    { id: 'ky-2027-state-house-contests', office: REPRESENTATIVE, year: 2027, expect: [], quote: DATES },
  ],
  cases: filerCases({
    year: 2027,
    offices: OFFICES,
    primary: { date: '2027-05-18', kind: 'primary', party: 'republican' },
    general: { date: '2027-11-02', kind: 'general', party: null },
    party: {
      track: 'party_primary',
      opensOn: '2026-11-04',
      closesOn: '2027-01-08',
      closesTime: '16:00',
    },
    // A candidate for federal office files no statement-of-candidacy form: the June petition
    // closes the track.
    independent: (office) => ({
      track: 'independent',
      opensOn: '2026-11-04',
      closesOn: isFederal(office) ? '2027-06-08' : '2027-04-01',
      closesTime: '16:00',
      petitionOpens: '2026-11-04',
      petitionDue: '2027-06-08',
    }),
    partyQuote: `${OPENS} … ${PARTY}`,
    independentQuote: (office) =>
      isFederal(office) ? `${OPENS} … ${PETITION}` : `${OPENS} … ${STATEMENT} … ${PETITION}`,
  }),
};
