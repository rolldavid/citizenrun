// Cook County's township committeepersons at the June 28, 2022 general primary, on the dates of
// 10 ILCS 5/2A-1.1b.
import type { RulesFixture } from '../../../types.ts';
import { WARD_OR_TOWNSHIP_COMMITTEEPERSON } from './offices.ts';

const ELECTED =
  'GENERAL PRIMARY ELECTION JUNE 28, 2022 … TO BE ELECTED: • Precinct committeepersons (all counties, excluding Cook) • Township committeepersons (Cook County)';
const FILING =
  'MONDAY, MARCH 7, 2022 ESTABLISHED PARTY FILING First day for candidates of established political parties to file original nomination papers. … Candidates for county offices, trustee of a sanitary district, township committeepersons (Cook County), and precinct committeepersons (in counties containing a population less than 2,000,000) file with the county clerk. … MONDAY, MARCH 14, 2022 ESTABLISHED PARTY FILING Last day for candidates of established political parties to file original nomination papers.';

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: 'State of Illinois 2022 Election & Campaign Finance Calendar (Menard County copy)',
    url: 'https://menardcountyil.gov/files/7616/4208/7064/2022ElectionCalendar_637752429002330261.pdf',
    retrievedOn: '2026-12-02',
    sha256: 'a3978eb522fb9b03ec705cfc999320bba293dd83228fe03bbe580ca66bcfac07',
  },
  contests: [
    {
      id: 'il-2022-cook-committee-contests',
      office: WARD_OR_TOWNSHIP_COMMITTEEPERSON,
      year: 2022,
      expect: [
        { date: '2022-06-28', kind: 'primary', party: 'democratic' },
        { date: '2022-06-28', kind: 'primary', party: 'republican' },
      ],
      quote: ELECTED,
    },
  ],
  cases: [
    {
      id: 'il-2022-primary-cookTownshipCommitteeperson',
      office: WARD_OR_TOWNSHIP_COMMITTEEPERSON,
      contest: { date: '2022-06-28', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', opensOn: '2022-03-07', closesOn: '2022-03-14' }],
      quote: `${ELECTED} … ${FILING}`,
    },
  ],
};
