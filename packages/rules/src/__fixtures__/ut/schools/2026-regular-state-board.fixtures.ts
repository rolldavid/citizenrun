// The 2026 regular primary and general: the declaration period opened on Friday, January 2,
// because New Year's Day was the first day of January and not a business day.
import type { RulesFixture } from '../../../types.ts';
import { STATE_BOARD_DISTRICT_1 } from './offices.ts';

const PERIOD =
  'Most candidates must declare candidacy between 8:00 a.m. on Friday, January 2, 2026 and 5:00 p.m. on Thursday, January 8, 2026.';

export const fixture: RulesFixture = {
  state: 'UT',
  source: {
    title: 'State of Utah 2026 Candidate Manual',
    url: 'https://vote.utah.gov/wp-content/uploads/2025/12/2026-Candidate-Manual.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'eb7ebf91f9bb441c8728ffeb305bf33a2cffc03846f132942f1aa04d9346f30b',
  },
  contests: [
    {
      id: 'ut-2026-regular-stateBoardDistrict1-contests',
      office: STATE_BOARD_DISTRICT_1,
      year: 2026,
      expect: [
        { date: '2026-06-23', kind: 'primary', party: 'democratic' },
        { date: '2026-06-23', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: 'June 23, 2026PRIMARY ELECTION DAY … November 3, 2026GENERAL ELECTION DAY',
    },
  ],
  cases: [
    {
      id: 'ut-2026-regular-stateBoardDistrict1-democratic',
      office: STATE_BOARD_DISTRICT_1,
      contest: { date: '2026-06-23', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-01-02',
          closesOn: '2026-01-08',
          closesTime: '17:00',
          petitionOpens: '2026-01-02',
        },
      ],
      quote: PERIOD,
    },
    {
      id: 'ut-2026-regular-stateBoardDistrict1-general',
      office: STATE_BOARD_DISTRICT_1,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2026-08-28', closesTime: '17:00' }],
      quote:
        'The deadline to declare write-in candidacy is 5:00 p.m. on August 28, 2026. Late declarations cannot be accepted.',
    },
  ],
};
