// The Secretary of State's 2020 Primary Election Candidate Information Guide, as the Santa Fe County
// Clerk publishes it (the Secretary of State no longer does): the 2020 filing days and election
// days. 2020 is not a year in which the governor is elected, so no magistrate or probate judge is
// elected in it.
import type { RulesFixture } from '../../../types.ts';
import { COURT_OF_APPEALS, DISTRICT_COURT_FIRST } from './offices.ts';

const DAYS =
  'June 2, 2020 - Primary Election Day … November 3, 2020 - General Election Day … The three major political parties are the New Mexico Democratic Party, the New Mexico Republican Party and the Libertarian Party of New Mexico. … SUPREME COURT FOR RETENTION (GENERAL BALLOT ONLY)';
const STATEWIDE_FILING =
  'February 4, 2020 – FILING DAY FOR PREPRIMARY CONVENTION DESIGNATION CANDIDATES: Declarations of candidacy by preprimary convention designation for any statewide office or for the office of United States Representative shall be filed with the proper filing officer on the first Tuesday in February of each even-numbered year between the hours of 9:00 a.m. and 5:00 p.m.';
const OTHER_FILING =
  'March 10, 2020 - FILING DAY FOR ALL OTHER OFFICES (non-preprimary designation candidates) • Declarations of Candidacy for any other office to be nominated in the primary election shall be filed with the proper filing officer between the hours of 9:00 a.m. and 5:00 p.m.';
const WRITE_IN =
  'March 17, 2020 - FILING DAY FOR WRITE-IN CANDIDATES • Write-in candidates are permitted in the primary election only for the offices of United States representative, members of the legislature, district judges, district attorneys, public regulation commission, public education commission, magistrates and any office voted upon by all voters of the state.';
const JUNE_25 =
  'June 25, 2020 - INDEPENDENT CANDIDATE, MINOR PARTY CANDIDATE, JUDICIAL RETENTION CANDIDATE AND GENERAL ELECTION WRITE-IN CANDIDATE • Independent candidates for office shall file declarations of candidacy and nominating petitions, if required, with the proper filing officer between 9:00 a.m. and ending at 5:00 p.m.';

const ELECTIONS = [
  { date: '2020-06-02', kind: 'primary', party: 'democratic' },
  { date: '2020-06-02', kind: 'primary', party: 'libertarian' },
  { date: '2020-06-02', kind: 'primary', party: 'republican' },
  { date: '2020-11-03', kind: 'general', party: null },
  { date: '2020-11-03', kind: 'retention', party: null },
] as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'Secretary of State, 2020 Primary Election Candidate Information Guide',
    url: 'https://www.santafecountynm.gov/media/files/2020%20Candidate%20Information%20Guide_Jan30th.pdf',
    retrievedOn: '2026-12-07',
    sha256: '96cd04f7fcfa908dd14248f1c5e59272b1f24e936ef8c3050e767e2f30fa834e',
  },
  contests: [
    {
      id: 'nm-2020-court-of-appeals-elections',
      office: COURT_OF_APPEALS,
      year: 2020,
      expect: ELECTIONS,
      quote: DAYS,
    },
    {
      id: 'nm-2020-district-court-1-elections',
      office: DISTRICT_COURT_FIRST,
      year: 2020,
      expect: ELECTIONS,
      quote: DAYS,
    },
  ],
  cases: [
    {
      id: 'nm-2020-court-of-appeals-primary',
      office: COURT_OF_APPEALS,
      contest: { date: '2020-06-02', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2020-02-04',
          closesOn: '2020-02-04',
          closesTime: '17:00',
          petitionDue: '2020-02-04',
        },
        { track: 'write_in', opensOn: '2020-03-17', closesOn: '2020-03-17' },
      ],
      quote: `${STATEWIDE_FILING} … ${WRITE_IN}`,
    },
    {
      id: 'nm-2020-district-court-1-primary',
      office: DISTRICT_COURT_FIRST,
      contest: { date: '2020-06-02', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2020-03-10',
          closesOn: '2020-03-10',
          closesTime: '17:00',
          petitionDue: '2020-03-10',
        },
        { track: 'write_in', opensOn: '2020-03-17', closesOn: '2020-03-17' },
      ],
      quote: `${OTHER_FILING} … ${WRITE_IN}`,
    },
    {
      id: 'nm-2020-district-court-1-general',
      office: DISTRICT_COURT_FIRST,
      contest: { date: '2020-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2020-06-25',
          closesOn: '2020-06-25',
          closesTime: '17:00',
          petitionDue: '2020-06-25',
        },
        { track: 'write_in', opensOn: '2020-06-25', closesOn: '2020-06-25', closesTime: '17:00' },
      ],
      quote: JUNE_25,
    },
    {
      id: 'nm-2020-district-court-1-retention',
      office: DISTRICT_COURT_FIRST,
      contest: { date: '2020-11-03', kind: 'retention', party: null },
      expect: [
        { track: 'incumbent', opensOn: '2020-06-25', closesOn: '2020-06-25', closesTime: '17:00' },
      ],
      quote:
        'June 25, 2020 - INDEPENDENT CANDIDATE, MINOR PARTY CANDIDATE, JUDICIAL RETENTION CANDIDATE AND GENERAL ELECTION WRITE-IN CANDIDATE … Declarations of candidacy for nonpartisan judicial retention for the Supreme Court, Court of Appeals, District Court or Metropolitan Court shall be filed with the proper filing officer between 9:00 a.m. and 5:00 p.m.',
    },
  ],
};
