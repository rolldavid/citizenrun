// The 2022 general primary on its one-time date of June 28, 2022, as the State Board of Elections' calendar gives it.
import type { RulesFixture } from '../../types.ts';
import { COUNTY_OFFICES, JUDICIAL_OFFICES, STATE_BOARD_OFFICES, casesFor } from './offices.ts';

const ELECTIONS =
  "GENERAL PRIMARY ELECTION (June 28, 2022) … GENERAL ELECTION (November 8, 2022)";
const FILING =
  "MONDAY, MARCH 7, 2022 ESTABLISHED PARTY FILING First day for candidates of established political parties to file original nomination papers. … MONDAY, MARCH 14, 2022 ESTABLISHED PARTY FILING Last day for candidates of established political parties to file original nomination papers.";
const WRITE_IN =
  "THURSDAY, APRIL 28, 2022 WRITE-IN CANDIDATES Last day a person may file a notarized Declaration of Intent to be a write-in candidate with the proper election authority or authorities";

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: "State of Illinois 2022 Election & Campaign Finance Calendar (Menard County copy)",
    url: "https://menardcountyil.gov/files/7616/4208/7064/2022ElectionCalendar_637752429002330261.pdf",
    retrievedOn: '2026-12-01',
    sha256: 'a3978eb522fb9b03ec705cfc999320bba293dd83228fe03bbe580ca66bcfac07',
  },
  contests: [
    {
      id: 'il-2022-state-house-contests',
      office: STATE_BOARD_OFFICES.stateHouse,
      year: 2022,
      expect: [
        { date: '2022-06-28', kind: 'primary', party: 'democratic' },
        { date: '2022-06-28', kind: 'primary', party: 'republican' },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: ELECTIONS,
    },
  ],
  cases: [
    ...casesFor('il-2022-primary', STATE_BOARD_OFFICES, { date: '2022-06-28', kind: 'primary', party: 'democratic' }, [{ track: 'party_primary', opensOn: '2022-03-07', closesOn: '2022-03-14' }, { track: 'write_in', closesOn: '2022-04-28' }], `${FILING} … ${WRITE_IN}`),
    ...casesFor('il-2022-primary', COUNTY_OFFICES, { date: '2022-06-28', kind: 'primary', party: 'democratic' }, [{ track: 'party_primary', opensOn: '2022-03-07', closesOn: '2022-03-14' }, { track: 'write_in', closesOn: '2022-04-28' }], `${FILING} … ${WRITE_IN}`),
    ...casesFor('il-2022-primary', JUDICIAL_OFFICES, { date: '2022-06-28', kind: 'primary', party: 'democratic' }, [{ track: 'party_primary', opensOn: '2022-03-07', closesOn: '2022-03-14' }, { track: 'write_in', closesOn: '2022-04-28' }], `${FILING} … ${WRITE_IN}`),
  ],
};
