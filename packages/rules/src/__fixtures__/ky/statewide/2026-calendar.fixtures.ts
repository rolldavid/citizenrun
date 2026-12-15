import type { RulesFixture } from '../../../types.ts';
import {
  ATTORNEY_GENERAL,
  REPRESENTATIVE,
  SENATOR_EVEN,
  SENATOR_ODD,
  US_REPRESENTATIVE,
  US_SENATOR,
  filerCases,
  isFederal,
  officeLabel,
  partisanContests,
} from './offices.ts';

// The State Board of Elections' 2026 election calendar.
const DATES =
  'Tuesday 5/19 • Primary Election Day (first Tuesday after third Monday in May) … Tuesday 11/3 • General Election Day (first Tuesday after first Monday in November).';
const OPENS =
  'Wednesday 11/5/25 Earliest date for the affixing of signatures on candidate filing forms for an office on the ballot in 2026 (not prior to the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot).';
const PARTY =
  'Friday 1/9 4:00 PM Candidate filing deadline: last day to file nomination papers for candidates who must run in primary to file a statement of candidacy form with the same office at which nomination papers are filed (first Friday following the first Monday in January).';
const STATEMENT =
  'Wednesday 4/1 4:00 PM** Last day for independent, political organization and political group candidates, except candidates for federal office and candidates for mayor or legislative body in cities of the home rule class participating in partisan elections, to file a statement –of-candidacy form with the same office at which nomination papers are filed (not later than April 1 preceding the day fixed by law for holding of regular elections for the offices sought). … **If the office in which the statement of candidacy form is to be filed is closed on April 1, the form may be filed on the next business day.';
const PETITION =
  'Tuesday 6/2 4:00 PM Candidate filing deadline: last day to file any petition, certificate, statement, or nomination papers that must be filed by the first Tuesday after the first Monday in June preceding the election for the office sought.';

const CONTESTS = partisanContests('2026-05-19', '2026-11-03');
const OFFICES = [SENATOR_EVEN, REPRESENTATIVE, US_REPRESENTATIVE, US_SENATOR];

export const fixture: RulesFixture = {
  state: 'KY',
  source: {
    title: '2026 Kentucky Election Calendar (Final Version, 10/6/2025), State Board of Elections',
    url: 'https://elect.ky.gov/Resources/Documents/2026%20Election%20Calendar%20Final%20Version%2010_6_2025.pdf',
    retrievedOn: '2026-12-14',
    sha256: '432176ac6ded760f208596e34e360d173bbcd67e74ecdba33ee0e1155165b5ac',
  },
  contests: [
    ...OFFICES.map((office) => ({
      id: `ky-2026-${officeLabel(office)}-contests`,
      office,
      year: 2026,
      expect: CONTESTS,
      quote: DATES,
    })),
    // The odd-numbered Senate districts and the constitutional officers are not on the ballot.
    {
      id: 'ky-2026-state-senate-odd-contests',
      office: SENATOR_ODD,
      year: 2026,
      expect: [],
      quote: DATES,
    },
    {
      id: 'ky-2026-attorney-general-contests',
      office: ATTORNEY_GENERAL,
      year: 2026,
      expect: [],
      quote: DATES,
    },
  ],
  cases: filerCases({
    year: 2026,
    offices: OFFICES,
    primary: { date: '2026-05-19', kind: 'primary', party: 'republican' },
    general: { date: '2026-11-03', kind: 'general', party: null },
    party: {
      track: 'party_primary',
      opensOn: '2025-11-05',
      closesOn: '2026-01-09',
      closesTime: '16:00',
    },
    // A candidate for federal office files no statement-of-candidacy form: the June petition
    // closes the track.
    independent: (office) => ({
      track: 'independent',
      opensOn: '2025-11-05',
      closesOn: isFederal(office) ? '2026-06-02' : '2026-04-01',
      closesTime: '16:00',
      petitionOpens: '2025-11-05',
      petitionDue: '2026-06-02',
    }),
    partyQuote: `${OPENS} … ${PARTY}`,
    independentQuote: (office) =>
      isFederal(office) ? `${OPENS} … ${PETITION}` : `${OPENS} … ${STATEMENT} … ${PETITION}`,
  }),
};
