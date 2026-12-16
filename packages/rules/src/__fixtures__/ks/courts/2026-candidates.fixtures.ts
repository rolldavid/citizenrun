// The Secretary of State's Candidate Information page for 2026: the primary deadline of noon,
// Monday, June 1 and the independent deadline of noon, Monday, August 3, with "District Court
// Judges (45 retained, 29 elected)" and "District Magistrate Judges (15 retained, 5 elected)" among
// the offices to be elected or retained.
import type { RulesFixture } from '../../../types.ts';
import { CANDIDATES_2026 } from './calendars.ts';
import { PARTISAN_FILERS } from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const PRIMARY = 'Primary Election: 12:00 p.m. Monday, June 1, 2026';
const INDEPENDENT = 'Independent Nominations: 12:00 p.m. Monday, August 3, 2026';

function cases(office: FixtureOffice): RulesFixture['cases'] {
  const id = `ks-2026-${office.templateKey}`;
  return [
    {
      id: `${id}-primary`,
      office,
      contest: { date: '2026-08-04', kind: 'primary', party: 'republican' },
      expect: [
        { track: 'party_primary', closesOn: '2026-06-01', closesTime: '12:00', petitionDue: '2026-06-01' },
      ],
      quote: PRIMARY,
    },
    {
      id: `${id}-general`,
      office,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        { track: 'independent', closesOn: '2026-08-03', closesTime: '12:00', petitionDue: '2026-08-03' },
      ],
      quote: INDEPENDENT,
    },
  ];
}

export const fixture: RulesFixture = {
  state: 'KS',
  source: CANDIDATES_2026,
  contests: [],
  cases: PARTISAN_FILERS.flatMap(cases),
};
