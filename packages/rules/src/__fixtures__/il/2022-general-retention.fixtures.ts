// Judicial retention at the November 8, 2022 general election, with no primary.
import type { RulesFixture } from '../../types.ts';
import { RETAINED_CIRCUIT_JUDGE } from './offices.ts';

const RETENTION =
  'GENERAL ELECTION NOVEMBER 8, 2022 … SUNDAY, MAY 8, 2022 JUDICIAL RETENTION Last day for judges seeking retention in office to file a Declaration of Judicial Candidacy with the Secretary of State. (Illinois Constitution, Article VI, Section 12(d))';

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
      id: 'il-2022-retention-contests',
      office: RETAINED_CIRCUIT_JUDGE,
      year: 2022,
      expect: [{ date: '2022-11-08', kind: 'retention', party: null }],
      quote: RETENTION,
    },
  ],
  cases: [],
};
