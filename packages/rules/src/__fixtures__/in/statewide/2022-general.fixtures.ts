import type { RulesFixture } from '../../../types.ts';
import { SECRETARY_OF_STATE, SENATOR_2022_DISTRICT, STATE_COMPTROLLER } from './offices.ts';

const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;
const ELECTION_DAY = 'TUESDAY, NOVEMBER 8, 2022 GENERAL ELECTION DAY (IC 3-10-2-1)';
const TO_COUNTY =
  'CAN DEADLINE, by noon, to file a petition of nomination to place an independent candidate or minor party candidate (other than a Libertarian Party candidate) on the 2022 ballot for election to federal, statewide, state legislative, or a judicial office with the appropriate county voter registration office for verification of the signatures on the petition.';
const TO_DIVISION =
  'CAN DEADLINE, by noon, for an independent or minor party candidate (other than a Libertarian Party candidate) nominated by petition for a federal, statewide, state legislative, or judicial office to file the petition of nomination with the Indiana Election Division following verification of petition signatures.';
// July 3, 2022 was a Sunday and July 4 Independence Day.
const WRITE_IN_CLOSES =
  'CAN DEADLINE, by noon, for a person to file a declaration of intent to be a write-in candidate for a federal office, state office, state legislative office, or a judicial office with the Indiana Election Division. The name of a write-in candidate may not be placed on the general election ballot. (Transferred from Sunday July 3, 2022; IC 3-8-2-2.5; IC 3-8-2-4; IC 3-8-2-5)';
const WRITE_IN_OPENS =
  'CAN First day for a person to file a declaration of intent to be a write-in candidate with the Indiana Election Division or a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration.';

const OFFICES = [
  ['senate', SENATOR_2022_DISTRICT],
  ['secretary-of-state', SECRETARY_OF_STATE],
] as const;

export const fixture: RulesFixture = {
  state: 'IN',
  source: {
    title: '2022 Indiana Election Calendar, Election Administrator’s Edition',
    url: 'https://www.in.gov/sos/elections/files/2022-Election-Calendar-Election-Administrators-Edition.FINAL.pdf',
    retrievedOn: '2026-12-07',
    sha256: '5c433a536b5330ddbddb1b5ac2e83b810b760c229db030cccf66504e9be0788e',
  },
  contests: [
    {
      id: 'in-2022-secretary-of-state-contests',
      office: SECRETARY_OF_STATE,
      year: 2022,
      expect: [GENERAL],
      quote: ELECTION_DAY,
    },
    {
      id: 'in-2022-comptroller-contests',
      office: STATE_COMPTROLLER,
      year: 2022,
      expect: [GENERAL],
      quote: ELECTION_DAY,
    },
  ],
  cases: OFFICES.flatMap(([name, office]) => [
    {
      id: `in-2022-general-${name}-independent-county`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent', petitionDue: '2022-06-30' }],
      quote: TO_COUNTY,
    } as const,
    {
      id: `in-2022-general-${name}-independent`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent', closesOn: '2022-07-15', closesTime: '12:00' }],
      quote: TO_DIVISION,
    } as const,
    {
      id: `in-2022-general-${name}-write-in`,
      office,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2022-07-05', closesTime: '12:00' }],
      quote: WRITE_IN_CLOSES,
    } as const,
    {
      id: `in-2022-general-${name}-write-in-opens`,
      office,
      contest: GENERAL,
      expect: [{ track: 'write_in', opensOn: '2022-01-05' }],
      quote: WRITE_IN_OPENS,
    } as const,
  ]),
};
