// The 2024 elections of Saline County's officers and commissioners, as the county election officer's
// 2024 election information publishes them (PIPE-rules-fixtures). June 1, 2024 was a Saturday, so
// the noon deadline moved to Monday, June 3 (25-205(a)).
import type { RulesFixture } from '../../../types.ts';
import { SALINE_2024, electedYear } from './calendars.ts';
import { SALINE_2024_OFFICERS } from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const DATES =
  'PRIMARY ELECTION– Tuesday, August 6 Party Change Deadline for the Primary – June 3rd at Noon GENERAL ELECTION – Tuesday, November 5';
const DEADLINES =
  'Local Candidate Filing Deadlines Noon, Monday, June 3 (also deadline to withdraw) Independent Nominations: Noon, Monday August 5';

function cases(office: FixtureOffice): RulesFixture['cases'] {
  const id = `ks-2024-${office.officeTypeId}`;
  return [
    {
      id: `${id}-primary`,
      office,
      contest: { date: '2024-08-06', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2024-06-03',
          closesTime: '12:00',
          petitionDue: '2024-06-03',
          withdrawalDeadline: '2024-06-03',
        },
      ],
      quote: DEADLINES,
    },
    {
      id: `${id}-general`,
      office,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2024-08-05',
          closesTime: '12:00',
          petitionDue: '2024-08-05',
        },
      ],
      quote: DEADLINES,
    },
  ];
}

export const fixture: RulesFixture = {
  state: 'KS',
  source: SALINE_2024,
  contests: SALINE_2024_OFFICERS.map((office) => ({
    id: `ks-2024-${office.officeTypeId}-contests`,
    office,
    year: 2024,
    expect: electedYear('2024-08-06', '2024-11-05'),
    quote: DATES,
  })),
  cases: SALINE_2024_OFFICERS.flatMap(cases),
};
