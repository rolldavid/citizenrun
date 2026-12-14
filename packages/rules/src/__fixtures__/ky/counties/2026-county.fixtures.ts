// The State Board of Elections' 2026 calendar: the May 19, 2026 primary and the November 3 general
// election of the county officers; party candidates' nomination papers from November 5, 2025 to 4:00
// pm Friday January 9, 2026; the independent candidate's statement of candidacy by 4:00 pm Wednesday
// April 1 and petition by 4:00 pm June 2, 2026. One party and one independent case for each county
// office type the 2022 and 2024 fixtures do not hold, in a county whose fiscal court has magistrates
// (Adair) and one whose fiscal court has commissioners (Boone).
import type { RulesFixture } from '../../../types.ts';
import {
  CALENDAR_2026,
  electedYear,
  electionDaysLine,
  openingLine,
  petitionLine,
  statementLine,
} from './calendars.ts';
import {
  ADAIR_COUNTY_ATTORNEY,
  ADAIR_JAILER,
  ADAIR_MAGISTRATES,
  ADAIR_PROPERTY_VALUATION_ADMINISTRATOR,
  ADAIR_SHERIFF,
  BOONE_COMMISSIONER,
  BOONE_JUDGE_EXECUTIVE,
  JEFFERSON_COUNTY_CLERK,
} from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const OPENING = openingLine('Wednesday 11/5/25', 2026);
const PARTY_DEADLINE =
  'Friday 1/9 4:00 PM Candidate filing deadline: last day to file nomination papers for candidates who must run in primary to file a statement of candidacy form with the same office at which nomination papers are filed (first Friday following the first Monday in January). KRS 118.165';
const STATEMENT = statementLine('Wednesday');
const PRIMARY = { date: '2026-05-19', kind: 'primary', party: 'democratic' } as const;
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

type Case = RulesFixture['cases'][number];

function partyCase(id: string, office: FixtureOffice): Case {
  return {
    id: `ky-2026-primary-${id}`,
    office,
    contest: PRIMARY,
    expect: [
      {
        track: 'party_primary',
        opensOn: '2025-11-05',
        closesOn: '2026-01-09',
        closesTime: '16:00',
      },
    ],
    quote: `${OPENING} ${PARTY_DEADLINE}`,
  };
}

function independentCase(id: string, office: FixtureOffice): Case {
  return {
    id: `ky-2026-general-${id}-independent`,
    office,
    contest: GENERAL,
    expect: [
      {
        track: 'independent',
        opensOn: '2025-11-05',
        closesOn: '2026-04-01',
        closesTime: '16:00',
        petitionOpens: '2025-11-05',
        petitionDue: '2026-06-02',
      },
    ],
    quote: `${OPENING} ${STATEMENT} ${petitionLine('6/2')}`,
  };
}

const OFFICES: readonly (readonly [string, FixtureOffice])[] = [
  ['adair-sheriff', ADAIR_SHERIFF],
  ['adair-county-attorney', ADAIR_COUNTY_ATTORNEY],
  ['adair-jailer', ADAIR_JAILER],
  ['adair-property-valuation-administrator', ADAIR_PROPERTY_VALUATION_ADMINISTRATOR],
  ['adair-magistrates', ADAIR_MAGISTRATES],
  ['boone-judge-executive', BOONE_JUDGE_EXECUTIVE],
  ['boone-commissioner', BOONE_COMMISSIONER],
  ['jefferson-county-clerk', JEFFERSON_COUNTY_CLERK],
];

export const fixture: RulesFixture = {
  state: 'KY',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'ky-2026-sheriff-contests',
      office: ADAIR_SHERIFF,
      year: 2026,
      expect: electedYear('2026-05-19', '2026-11-03'),
      quote: electionDaysLine('5/19', '11/3'),
    },
    {
      id: 'ky-2026-commissioner-contests',
      office: BOONE_COMMISSIONER,
      year: 2026,
      expect: electedYear('2026-05-19', '2026-11-03'),
      quote: electionDaysLine('5/19', '11/3'),
    },
  ],
  cases: OFFICES.flatMap(([id, office]) => [partyCase(id, office), independentCase(id, office)]),
};
