// The November 3, 2026 general election as Clark County Election Department's 2026 dates publish an
// independent candidate's filings: the declaration in the March period (NRS 293.200(11)), and the
// petition of candidacy from Monday, March 2 to 5 p.m. on June 22. The third Friday in June
// (NRS 293.200(4)) is June 19, Juneteenth Day (NRS 236.015), so the last day moved to Monday,
// June 22 (NRS 293.1275(2)).
import type { RulesFixture } from '../../../types.ts';
import { WINDOW_2026 } from './2026-primary.fixtures.ts';
import { CLARK_2026 } from './calendars.ts';
import { EXECUTIVES, legislatorsOf } from './offices.ts';

const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
const PETITION =
  "3/2/26 Mon First Day for Independent Candidate Petition Filing: First day for filing independent candidates' petitions containing signatures. Last day is June 22, 2026, 5pm.";

const OFFICES = [...EXECUTIVES, ...legislatorsOf(2026)];

export const fixture: RulesFixture = {
  state: 'NV',
  source: CLARK_2026,
  contests: [],
  cases: [
    ...OFFICES.map(([name, office]) => ({
      id: `nv-2026-general-${name}-independent`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent' as const,
          opensOn: '2026-03-02',
          closesOn: '2026-03-13',
          closesTime: '17:00',
        },
      ],
      quote: WINDOW_2026,
    })),
    ...OFFICES.map(([name, office]) => ({
      id: `nv-2026-general-${name}-independent-petition`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent' as const,
          petitionOpens: '2026-03-02',
          petitionDue: '2026-06-22',
        },
      ],
      quote: PETITION,
    })),
  ],
};
