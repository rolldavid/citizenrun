// The Election Division's 2026 calendar: the November 3, 2026 general election, the independent and
// minor-party petition of nomination (first day January 7, to the county voter registration office
// by noon June 30, filed by noon July 15, withdrawal by noon July 15) and the write-in declaration,
// whose noon July 3 deadline fell on the observed Independence Day holiday and was transferred to
// Monday, July 6. One case per track per county office type, and the prosecuting attorney's
// petition, filed with the Election Division.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { COUNTY_BOARD_OFFICES, PROSECUTING_ATTORNEY } from './offices.ts';

const PETITION_FIRST_DAY =
  'WEDNESDAY, JANUARY 7, 2026 CAN First day a minor party candidate (other than a Libertarian Party candidate) or an independent candidate wishing to be placed on the 2026 general election ballot may file a petition of nomination with a county voter registration office for certification of signatures.';
const PETITION =
  `${PETITION_FIRST_DAY} TUESDAY, JUNE 30, 2026 CAN DEADLINE, by noon, to file a petition of nomination to place an independent candidate or a minor party candidate (other than a Libertarian Party candidate) on the 2026 ballot for election to a local office (other than judicial office) with the appropriate county voter registration office for verification of the signatures on the petition. WEDNESDAY, JULY 15, 2026 CAN DEADLINE, by noon, for a candidate nominated at the primary election, a party convention, or by petition of nomination to withdraw from the general election ballot for any reason. CAN DEADLINE, by noon, for an independent or minor party candidate nominated by petition for a local office (other than judicial office) to file the petition of nomination following verification of petition signatures.`;
const DIVISION_PETITION =
  `${PETITION_FIRST_DAY} TUESDAY, JUNE 30, 2026 CAN DEADLINE, by noon, to file a petition of nomination to place an independent candidate or minor party candidate (other than a Libertarian Party candidate) on the 2026 ballot for election to federal, statewide, state legislative, or a judicial office with the appropriate county voter registration office for verification of the signatures on the petition. WEDNESDAY, JULY 15, 2026 CAN DEADLINE, by noon, for an independent or minor party candidate (other than a Libertarian Party candidate) nominated by petition for a federal, statewide, state legislative, or judicial office to file the petition of nomination with the Indiana Election Division following verification of petition signatures.`;
const WRITE_IN =
  'WEDNESDAY, JANUARY 7, 2026 CAN First day for a person to file a declaration of intent to be a write-in candidate with the Indiana Election Division or a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration. MONDAY, JULY 6, 2026 CAN DEADLINE, by noon, for a person to file a declaration of intent to be a write-in candidate for a local office (other than a candidate for judicial office or school board) elected in the general election with a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration. The declaration must be accompanied by a Statement of Economic Interests. The name of a write-in candidate may not be placed on the general election ballot. (IC 3-8-2-2.5; IC 3-8-2-4; IC 3-8-9-5) (Transferred from Friday, July 3, 2026, because of a state observed holiday.)';

const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'IN',
  source: CALENDAR_2026,
  contests: [],
  cases: [
    ...COUNTY_BOARD_OFFICES.flatMap((office) => [
      {
        id: `in-2026-county-independent-${office.templateKey}`,
        office,
        contest: GENERAL,
        expect: [
          {
            track: 'independent' as const,
            petitionOpens: '2026-01-07',
            petitionDue: '2026-06-30',
            closesOn: '2026-07-15',
            closesTime: '12:00',
            withdrawalDeadline: '2026-07-15',
          },
        ],
        quote: PETITION,
      },
      {
        id: `in-2026-county-write-in-${office.templateKey}`,
        office,
        contest: GENERAL,
        expect: [
          {
            track: 'write_in' as const,
            opensOn: '2026-01-07',
            closesOn: '2026-07-06',
            closesTime: '12:00',
          },
        ],
        quote: WRITE_IN,
      },
    ]),
    {
      id: 'in-2026-county-independent-prosecuting-attorney',
      office: PROSECUTING_ATTORNEY,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          petitionOpens: '2026-01-07',
          petitionDue: '2026-06-30',
          closesOn: '2026-07-15',
          closesTime: null,
        },
      ],
      quote: DIVISION_PETITION,
    },
  ],
};
