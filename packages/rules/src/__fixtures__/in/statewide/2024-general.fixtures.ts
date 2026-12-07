import type { RulesFixture } from '../../../types.ts';
import { ATTORNEY_GENERAL, GOVERNOR, LIEUTENANT_GOVERNOR, REPRESENTATIVE } from './offices.ts';

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;
const ELECTION_DAY = 'GENERAL ELECTION DAY TUESDAY, NOVEMBER 5, 2024 (IC 3-10-2-1)';
// June 30, 2024 was a Sunday.
const TO_COUNTY =
  "CAN DEADLINE, by noon, to file a petition of nomination to place an independent candidate or minor party candidate (other than a Libertarian Party candidate) on the 2024 ballot for election to federal, statewide, state legislative, or a judicial office with the appropriate county voter registration office for verification of the signatures on the petition. These candidates will file their certified petitions with the Indiana Election Division for placement on the general election ballot which must be accompanied by the candidate's written consent to be placed on the ballot and statement of economic interests (for other than federal candidates). (Transferred from Sunday, June 30, 2024)";
const TO_DIVISION =
  'CAN DEADLINE, by noon, for an independent or minor party candidate (other than a Libertarian Party candidate) nominated by petition for a federal, statewide, state legislative, or judicial office to file the petition of nomination with the Indiana Election Division following verification of petition signatures.';
const WRITE_IN_CLOSES =
  'CAN DEADLINE, by noon, for a person to file a declaration of intent to be a write-in candidate for a federal office, state office, state legislative office, or a judicial office with the Indiana Election Division. The name of a write-in candidate may not be placed on the general election ballot. (IC 3-8-2-2.5; IC 3-8-2-4; IC 3-8-2-5)';
const WRITE_IN_OPENS =
  'CAN First day for a person to file a declaration of intent to be a write-in candidate with the Indiana Election Division or a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration.';

const OFFICES = [
  ['governor', GOVERNOR],
  ['house', REPRESENTATIVE],
  ['attorney-general', ATTORNEY_GENERAL],
] as const;

export const fixture: RulesFixture = {
  state: 'IN',
  source: {
    title: '2024 Indiana Election Calendar, Election Administrator’s Edition',
    url: 'https://www.in.gov/sos/elections/files/2024-Election-Calendar-Election-Administrators-Edition.FINAL.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'fbcf5da31c243e945d38bd7d7b65d8fe01d8dbb0aea8c18d517c285cc50c3245',
  },
  contests: [
    {
      id: 'in-2024-attorney-general-contests',
      office: ATTORNEY_GENERAL,
      year: 2024,
      expect: [GENERAL],
      quote: ELECTION_DAY,
    },
    {
      id: 'in-2024-lieutenant-governor-contests',
      office: LIEUTENANT_GOVERNOR,
      year: 2024,
      expect: [GENERAL],
      quote: ELECTION_DAY,
    },
  ],
  cases: OFFICES.flatMap(([name, office]) => [
    {
      id: `in-2024-general-${name}-independent-county`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent', petitionDue: '2024-07-01' }],
      quote: TO_COUNTY,
    } as const,
    {
      id: `in-2024-general-${name}-independent`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent', closesOn: '2024-07-15', closesTime: '12:00' }],
      quote: TO_DIVISION,
    } as const,
    {
      id: `in-2024-general-${name}-write-in`,
      office,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2024-07-03', closesTime: '12:00' }],
      quote: WRITE_IN_CLOSES,
    } as const,
    {
      id: `in-2024-general-${name}-write-in-opens`,
      office,
      contest: GENERAL,
      expect: [{ track: 'write_in', opensOn: '2024-01-10' }],
      quote: WRITE_IN_OPENS,
    } as const,
  ]),
};
