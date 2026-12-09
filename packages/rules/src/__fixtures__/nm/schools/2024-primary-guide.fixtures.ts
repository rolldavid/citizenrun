// The Public Education Commission's 2024 contests and filing days from the Secretary of State's 2024
// Primary Election Candidate Guide (web.archive.org capture 20240127212711; the live link answers
// 404), which lists districts 1, 4, 8, 9 and 10 among the offices of 2024 and the Democratic,
// Libertarian and Republican parties as the major parties.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { PEC_DISTRICT_1 } from './offices.ts';

const PRIMARY = { date: '2024-06-04', kind: 'primary' } as const;
const GENERAL: ContestRef = { date: '2024-11-05', kind: 'general', party: null };

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title:
      'Secretary of State 2024 Primary Election Candidate Guide (web.archive.org capture 20240127212711)',
    url: 'https://www.sos.nm.gov/wp-content/uploads/2023/12/2024-Primary-Candidate-Guide.pdf',
    retrievedOn: '2026-12-08',
    sha256: '11f6c9f9f87d234e979ca9f88c5484271b52858cd4ea4c9159a563508c5de4f3',
  },
  contests: [
    {
      id: 'nm-2024-pec-district-1-contests',
      office: PEC_DISTRICT_1,
      year: 2024,
      expect: [
        { ...PRIMARY, party: 'democratic' },
        { ...PRIMARY, party: 'libertarian' },
        { ...PRIMARY, party: 'republican' },
        GENERAL,
      ],
      quote:
        'MAJOR PARTY CONVENTION INFORMATION • Democratic Party of New Mexico – https://nmdemocrats.org/ • Libertarian Party of New Mexico – https://lpnm.us/ • Republican Party of New Mexico – https://newmexico.gop/',
    },
  ],
  cases: [
    {
      id: 'nm-2024-pec-district-1-filing-day',
      office: PEC_DISTRICT_1,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2024-03-12',
          closesOn: '2024-03-12',
          closesTime: '17:00',
          petitionDue: '2024-03-12',
        },
      ],
      quote:
        'March 12, 2024: FILING DAY FOR ALL OTHER OFFICES (NON-PREPRIMARY DESIGNATION CANDIDATES) – AND FIRST FILING OPPORTUNITY FOR CANDIDATES THAT FAILED TO RECEIVE PARTY DESIGNATION • Declarations of Candidacy for any other office to be nominated in the primary election shall be filed with the county clerk in which the candidate resides (except for federal and statewide offices), between the hours of 9:00 a.m. and 5:00 p.m.',
    },
    {
      id: 'nm-2024-pec-district-1-primary-write-in',
      office: PEC_DISTRICT_1,
      contest: { ...PRIMARY, party: 'libertarian' },
      expect: [
        { track: 'write_in', opensOn: '2024-03-19', closesOn: '2024-03-19', closesTime: '17:00' },
      ],
      quote:
        'March 19, 2024: FILING DAY FOR WRITE-IN CANDIDATES AND FINAL FILING OPPORTUNITY FOR PREPRIMARY CONVENTION CANDIDATES THAT FAILED TO RECEIVE PARTY DESIGNATION • Write-in candidates are permitted in the primary election only for the offices of United States representative, members of the legislature, district judges, district attorneys, public education commission, magistrates and any office voted upon by all voters of the state.',
    },
    {
      id: 'nm-2024-pec-district-1-independent',
      office: PEC_DISTRICT_1,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2024-06-27',
          closesOn: '2024-06-27',
          closesTime: '17:00',
          petitionDue: '2024-06-27',
        },
        { track: 'write_in', opensOn: '2024-06-27', closesOn: '2024-06-27', closesTime: '17:00' },
      ],
      quote:
        'June 27, 2024: INDEPENDENT CANDIDATE, MINOR PARTY CANDIDATE, JUDICIAL RETENTION CANDIDATE AND GENERAL ELECTION WRITE-IN CANDIDATE • Independent candidates shall file declarations of candidacy and nominating petitions, if required, with the proper filing officer between 9:00 a.m. and 5:00 p.m. on the twenty-third (23) day following the primary election of each even-numbered year.',
    },
  ],
};
