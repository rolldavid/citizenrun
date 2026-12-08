// The Public Education Commission's 2026 contests and filing days from the Secretary of State's 2026
// Primary Election Candidate Guide (the April 2026 edition; the December 2025 edition printed the
// independent and general write-in day as 27 June). It lists districts 2, 3, 5, 6 and 7 among the
// offices of 2026; the 2026 primary is the Democratic and Republican parties' (the statewide
// family's 2026 proclamation).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { PEC_DISTRICT_2 } from './offices.ts';

const PRIMARY = { date: '2026-06-02', kind: 'primary' } as const;
const GENERAL: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'Secretary of State 2026 Primary Election Candidate Guide',
    url: 'https://www.sos.nm.gov/wp-content/uploads/2026/04/2026-Primary-Candidate-Guide_Final-.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'a2930bb60f45fe7cc5422d898bf9fcf3b1d81f30c4c9f682ff6d8649448b3787',
  },
  contests: [
    {
      id: 'nm-2026-pec-district-2-contests',
      office: PEC_DISTRICT_2,
      year: 2026,
      expect: [{ ...PRIMARY, party: 'democratic' }, { ...PRIMARY, party: 'republican' }, GENERAL],
      quote: 'Public Education Commission District 2 4 years',
    },
  ],
  cases: [
    {
      id: 'nm-2026-pec-district-2-filing-day',
      office: PEC_DISTRICT_2,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-03-10',
          closesOn: '2026-03-10',
          closesTime: '17:00',
          petitionDue: '2026-03-10',
        },
      ],
      quote:
        'March 10, 2026: FILING DAY FOR ALL OTHER OFFICES (NON-PRE-PRIMARY DESIGNATION CANDIDATES) – AND FIRST FILING OPPORTUNITY FOR CANDIDATES WHO FAILED TO RECEIVE PARTY DESIGNATION • Declarations of Candidacy for any other office to be nominated in the primary election shall be filed with the county clerk in which the candidate resides (except for federal and statewide offices), between the hours of 9:00 a.m. and 5:00 p.m.',
    },
    {
      id: 'nm-2026-pec-district-2-primary-write-in',
      office: PEC_DISTRICT_2,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [
        { track: 'write_in', opensOn: '2026-03-17', closesOn: '2026-03-17', closesTime: '17:00' },
      ],
      quote:
        'March 17, 2026: FILING DAY FOR WRITE-IN CANDIDATES AND FINAL FILING OPPORTUNITY FOR PRE-PRIMARY CONVENTION CANDIDATES WHO FAILED TO RECEIVE PARTY DESIGNATION • Write-in candidates are permitted in the primary election only for the offices of United States representative, members of the legislature, district judges, district attorneys, public education commission, magistrates and any office voted upon by all voters of the state.',
    },
    {
      id: 'nm-2026-pec-district-2-independent',
      office: PEC_DISTRICT_2,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2026-06-25',
          closesOn: '2026-06-25',
          closesTime: '17:00',
          petitionDue: '2026-06-25',
        },
        { track: 'write_in', opensOn: '2026-06-25', closesOn: '2026-06-25', closesTime: '17:00' },
      ],
      quote:
        'June 25, 2026: INDEPENDENT CANDIDATE, MINOR PARTY CANDIDATE, JUDICIAL RETENTION CANDIDATE AND GENERAL ELECTION WRITE-IN CANDIDATE • Independent candidates shall file declarations of candidacy and nominating petitions, if required, with the proper filing officer between 9:00 a.m. and 5:00 p.m. on the twenty-third (23) day following the primary election of each even-numbered year.',
    },
  ],
};
