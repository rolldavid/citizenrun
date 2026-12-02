// The 2022 general election: independent and new-party papers on the one-time dates of 2022.
import type { RulesFixture } from '../../types.ts';
import { COUNTY_OFFICES, JUDICIAL_OFFICES, STATE_BOARD_OFFICES, casesFor } from './offices.ts';

const FILING =
  "TUESDAY, JULY 5, 2022 NEW PARTY AND INDEPENDENT FILING – STATE BOARD OF ELECTIONS First day for independent and new party candidates to file original nomination papers in the office of the State Board of Elections. … MONDAY, JULY 11, 2022 NEW PARTY AND INDEPENDENT FILING – STATE BOARD OF ELECTIONS Last day (by 5:00 p.m.) for independent and new party candidates to file original nomination papers in the office of the State Board of Elections.";
const COUNTY_FILING =
  "NEW PARTY AND INDEPENDENT FILING – WITH ELECTION AUTHORITY First day for independent and new party candidates for county office to file original nomination papers in the office of the county clerk or county board of election commissioners. … MONDAY, JULY 11, 2022 … NEW PARTY AND INDEPENDENT FILING – WITH ELECTION AUTHORITY Last day (by 5:00 p.m.) for independent and new party candidates for county office to file original nomination papers in the office of the county clerk or county board of election commissioners.";
const WRITE_IN =
  "THURSDAY, SEPTEMBER 8, 2022 … WRITE-IN CANDIDATES Last day a person may file a notarized Declaration of Intent to be a write-in candidate with the proper election authority or authorities";

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: "State of Illinois 2022 Election & Campaign Finance Calendar (Menard County copy)",
    url: "https://menardcountyil.gov/files/7616/4208/7064/2022ElectionCalendar_637752429002330261.pdf",
    retrievedOn: '2026-12-01',
    sha256: 'a3978eb522fb9b03ec705cfc999320bba293dd83228fe03bbe580ca66bcfac07',
  },
  contests: [],
  cases: [
    ...casesFor('il-2022-general', STATE_BOARD_OFFICES, { date: '2022-11-08', kind: 'general', party: null }, [{ track: 'independent', opensOn: '2022-07-05', closesOn: '2022-07-11' }, { track: 'write_in', closesOn: '2022-09-08' }], `${FILING} … ${WRITE_IN}`),
    ...casesFor('il-2022-general', JUDICIAL_OFFICES, { date: '2022-11-08', kind: 'general', party: null }, [{ track: 'independent', opensOn: '2022-07-05', closesOn: '2022-07-11' }, { track: 'write_in', closesOn: '2022-09-08' }], `${FILING} … ${WRITE_IN}`),
    ...casesFor('il-2022-general', COUNTY_OFFICES, { date: '2022-11-08', kind: 'general', party: null }, [{ track: 'independent', opensOn: '2022-07-05', closesOn: '2022-07-11' }, { track: 'write_in', closesOn: '2022-09-08' }], `${COUNTY_FILING} … ${WRITE_IN}`),
  ],
};
