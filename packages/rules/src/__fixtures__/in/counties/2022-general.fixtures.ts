// The Election Division's 2022 calendar: the November 8, 2022 general election, the independent and
// minor-party petition of nomination for a local office (first day January 5, to the county voter
// registration office by noon June 30, to the county election board by noon July 15) and the
// write-in declaration, whose noon July 3 deadline fell on a Sunday before the July 4 holiday and
// was transferred to Tuesday, July 5. One case per track per county office type.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { COUNTY_BOARD_OFFICES } from './offices.ts';

const PETITION =
  'WEDNESDAY, JANUARY 5, 2022 CAN First day a minor party candidate (other than a Libertarian Party candidate) or an independent candidate wishing to be placed on the 2022 general election ballot may file a petition of nomination with a county voter registration office for certification of signatures. THURSDAY, JUNE 30, 2022 CAN DEADLINE, by noon, to file a petition of nomination to place an independent candidate or a minor party candidate (other than a Libertarian Party candidate) on the 2022 ballot for election to a local office (other than judicial office) with the appropriate county voter registration office for verification of the signatures on the petition. FRIDAY, JULY 15, 2022 CAN DEADLINE, by noon, for an independent or minor party candidate nominated by petition for a local office (other than judicial office) to file the petition of nomination following verification of petition signatures.';
const WRITE_IN =
  'WEDNESDAY, JANUARY 5, 2022 CAN First day for a person to file a declaration of intent to be a write-in candidate with the Indiana Election Division or a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration. TUESDAY, JULY 5, 2022 CAN DEADLINE, by noon, for a person to file a declaration of intent to be a write-in candidate for a local office (other than a candidate for judicial office or school board) elected in the general election with a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration.';

const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'IN',
  source: CALENDAR_2022,
  contests: [],
  cases: COUNTY_BOARD_OFFICES.flatMap((office) => [
    {
      id: `in-2022-county-independent-${office.templateKey}`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          petitionOpens: '2022-01-05',
          petitionDue: '2022-06-30',
          closesOn: '2022-07-15',
          closesTime: '12:00',
        },
      ],
      quote: PETITION,
    },
    {
      id: `in-2022-county-write-in-${office.templateKey}`,
      office,
      contest: GENERAL,
      expect: [{ track: 'write_in', opensOn: '2022-01-05', closesOn: '2022-07-05', closesTime: '12:00' }],
      quote: WRITE_IN,
    },
  ]),
};
