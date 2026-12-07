// The Election Division's 2024 calendar: the November 5, 2024 general election, the independent and
// minor-party petition of nomination for a local office, whose noon June 30 deadline at the county
// voter registration office fell on a Sunday and was transferred to Monday, July 1, the noon July 15
// filing with the county election board and withdrawal deadline, and the noon July 3 write-in
// declaration. One case per track per county office type.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { COUNTY_BOARD_OFFICES } from './offices.ts';

const PETITION =
  "WEDNESDAY, JANUARY 10, 2024 CAN First day a minor party candidate (other than a Libertarian Party candidate) or an independent candidate wishing to be placed on the 2024 general election ballot may file a petition of nomination with a county voter registration office for certification of signatures. MONDAY, JULY 1, 2024 CAN DEADLINE, by noon, to file a petition of nomination to place an independent candidate or a minor party candidate (other than a Libertarian Party candidate) on the 2024 ballot for election to a local office (other than judicial office) with the appropriate county voter registration office for verification of the signatures on the petition. These candidates will file their certified petitions with a county election board or a county board of elections and registration for placement on the general election ballot. The certified petitions must be accompanied by each petition candidate's written consent to be placed on the ballot and a statement of economic interests (only if the county voter registration official is the circuit court clerk). (Transferred from Sunday, June 30, 2024) MONDAY, JULY 15, 2024 CAN DEADLINE, by noon, for an independent or minor party candidate nominated by petition for a local office (other than judicial office) to file the petition of nomination following verification of petition signatures. CAN DEADLINE, by noon, for a candidate nominated at the primary election, a party convention, or by petition of nomination to withdraw from the general election ballot for any reason.";
const WRITE_IN =
  'WEDNESDAY, JANUARY 10, 2024 CAN First day for a person to file a declaration of intent to be a write-in candidate with the Indiana Election Division or a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration. WEDNESDAY, JULY 3, 2024 CAN DEADLINE, by noon, for a person to file a declaration of intent to be a write-in candidate for a local office (other than a candidate for judicial office or school board) elected in the general election with a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration.';

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'IN',
  source: CALENDAR_2024,
  contests: [],
  cases: COUNTY_BOARD_OFFICES.flatMap((office) => [
    {
      id: `in-2024-county-independent-${office.templateKey}`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          petitionOpens: '2024-01-10',
          petitionDue: '2024-07-01',
          closesOn: '2024-07-15',
          closesTime: '12:00',
          withdrawalDeadline: '2024-07-15',
        },
      ],
      quote: PETITION,
    },
    {
      id: `in-2024-county-write-in-${office.templateKey}`,
      office,
      contest: GENERAL,
      expect: [{ track: 'write_in', opensOn: '2024-01-10', closesOn: '2024-07-03', closesTime: '12:00' }],
      quote: WRITE_IN,
    },
  ]),
};
