import type { RulesFixture } from '../../../types.ts';
import {
  SECRETARY_OF_STATE,
  SENATOR_2022_DISTRICT,
  STATE_COMPTROLLER,
  TREASURER_OF_STATE,
} from './offices.ts';

const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
const ELECTION_DAY = 'GENERAL ELECTION DAY TUESDAY, NOVEMBER 3, 2026 (IC 3-10-2-1)';
const TO_COUNTY =
  'CAN DEADLINE, by noon, to file a petition of nomination to place an independent candidate or minor party candidate (other than a Libertarian Party candidate) on the 2026 ballot for election to federal, statewide, state legislative, or a judicial office with the appropriate county voter registration office for verification of the signatures on the petition.';
const TO_DIVISION =
  'CAN DEADLINE, by noon, for an independent or minor party candidate (other than a Libertarian Party candidate) nominated by petition for a federal, statewide, state legislative, or judicial office to file the petition of nomination with the Indiana Election Division following verification of petition signatures.';
// July 3, 2026, a Friday, was the observed Independence Day holiday.
const WRITE_IN_CLOSES =
  'CAN DEADLINE, by noon, for a person to file a declaration of intent to be a write-in candidate for a federal office, state office, state legislative office, or a judicial office with the Indiana Election Division. The name of a write-in candidate may not be placed on the general election ballot. (IC 3-8-2-2.5; IC 3-8-2-4; IC 3-8-2-5) (Transferred from Friday, July 3, 2026, because of a state observed holiday.)';
const WRITE_IN_OPENS =
  'CAN First day for a person to file a declaration of intent to be a write-in candidate with the Indiana Election Division or a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration.';

const OFFICES = [
  ['senate', SENATOR_2022_DISTRICT],
  ['secretary-of-state', SECRETARY_OF_STATE],
] as const;

export const fixture: RulesFixture = {
  state: 'IN',
  source: {
    title:
      '2026 Indiana Election Calendar, Election Administrator’s Edition (Rev. 1, March 16, 2026)',
    url: 'https://www.in.gov/sos/elections/files/2026-Election-Calendar-Election-Administrators-Edition-Revised-March-2026.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'a506611a7081586a836034f5578ed58cb0226a0a4c043390138cc16ab1ef882b',
  },
  contests: [
    {
      id: 'in-2026-secretary-of-state-contests',
      office: SECRETARY_OF_STATE,
      year: 2026,
      expect: [GENERAL],
      quote: ELECTION_DAY,
    },
    {
      id: 'in-2026-comptroller-contests',
      office: STATE_COMPTROLLER,
      year: 2026,
      expect: [GENERAL],
      quote: ELECTION_DAY,
    },
    {
      id: 'in-2026-treasurer-contests',
      office: TREASURER_OF_STATE,
      year: 2026,
      expect: [GENERAL],
      quote: ELECTION_DAY,
    },
  ],
  cases: OFFICES.flatMap(([name, office]) => [
    {
      id: `in-2026-general-${name}-independent-county`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent', petitionDue: '2026-06-30' }],
      quote: TO_COUNTY,
    } as const,
    {
      id: `in-2026-general-${name}-independent`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent', closesOn: '2026-07-15', closesTime: '12:00' }],
      quote: TO_DIVISION,
    } as const,
    {
      id: `in-2026-general-${name}-write-in`,
      office,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2026-07-06', closesTime: '12:00' }],
      quote: WRITE_IN_CLOSES,
    } as const,
    {
      id: `in-2026-general-${name}-write-in-opens`,
      office,
      contest: GENERAL,
      expect: [{ track: 'write_in', opensOn: '2026-01-07' }],
      quote: WRITE_IN_OPENS,
    } as const,
  ]),
};
