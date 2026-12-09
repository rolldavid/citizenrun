// The Public Education Commission's 2022 filing days from the Secretary of State's 2022 Primary
// Election Candidate Guide (web.archive.org capture 20221110033247; the live link answers 404): the
// filing day of NMSA 1978, § 1-8-26(B), the primary write-in day of § 1-8-36.1(C) and the
// independent and general write-in day of §§ 1-8-52(A), 1-8-66(A). The guide lists districts 2, 3,
// 5, 6 and 7 among the offices of 2022.
import type { RulesFixture } from '../../../types.ts';
import { PEC_DISTRICT_2 } from './offices.ts';

const PRIMARY = { date: '2022-06-07', kind: 'primary' } as const;
const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title:
      'Secretary of State 2022 Primary Election Candidate Guide (web.archive.org capture 20221110033247)',
    url: 'https://www.sos.state.nm.us/wp-content/uploads/2022/01/2022-Primary-Candidate-Guide.pdf',
    retrievedOn: '2026-12-08',
    sha256: '9d4c7e03cf4c970b5fe9b4e683814d2a2cc0aa39544cce71e8f70c7170183361',
  },
  contests: [],
  cases: [
    {
      id: 'nm-2022-pec-district-2-filing-day',
      office: PEC_DISTRICT_2,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2022-03-08',
          closesOn: '2022-03-08',
          closesTime: '17:00',
          petitionDue: '2022-03-08',
        },
      ],
      quote:
        'March 8, 2022: FILING DAY FOR ALL OTHER OFFICES (NON-PREPRIMARY DESIGNATION CANDIDATES) – AND FIRST FILING OPPORTUNITY FOR CANDIDATES THAT FAILED TO RECEIVE PARTY DESIGNATION • Declarations of Candidacy for any other office to be nominated in the primary election shall be filed with the county clerk in which the candidate resides (except for federal and statewide offices), between the hours of 9:00 a.m. and 5:00 p.m.',
    },
    {
      id: 'nm-2022-pec-district-2-primary-write-in',
      office: PEC_DISTRICT_2,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [
        { track: 'write_in', opensOn: '2022-03-15', closesOn: '2022-03-15', closesTime: '17:00' },
      ],
      quote:
        'March 15, 2022: FILING DAY FOR WRITE-IN CANDIDATES AND FINAL FILING OPPORTUNITY FOR PREPRIMARY CONVENTION CANDIDATES THAT RECEIVED PARTY DESIGNATION • Write-in candidates are permitted in the primary election only for the offices of United States representative, members of the legislature, district judges, district attorneys, public education commission, magistrates and any office voted upon by all voters of the state.',
    },
    {
      id: 'nm-2022-pec-district-2-independent',
      office: PEC_DISTRICT_2,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2022-06-30',
          closesOn: '2022-06-30',
          closesTime: '17:00',
          petitionDue: '2022-06-30',
        },
        { track: 'write_in', opensOn: '2022-06-30', closesOn: '2022-06-30', closesTime: '17:00' },
      ],
      quote:
        'June 30, 2022: INDEPENDENT CANDIDATE, MINOR PARTY CANDIDATE, JUDICIAL RETENTION CANDIDATE AND GENERAL ELECTION WRITE-IN CANDIDATE • Independent candidates shall file declarations of candidacy and nominating petitions, if required, with the proper filing officer between 9:00 a.m. and 5:00 p.m. on the twenty-third (23) day following the primary election of each even-numbered year.',
    },
  ],
};
