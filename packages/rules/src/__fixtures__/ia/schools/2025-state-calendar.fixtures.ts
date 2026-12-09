// The State of Iowa Election Calendar for 2025 to 2027, as Story County publishes it: the regular
// city/school elections of November 4, 2025 and November 2, 2027 with their candidate filing
// periods, and the 2026 elections, which hold no regular school election.
import type { RulesFixture } from '../../../types.ts';
import { COLLEGE_BOARD, SCHOOL_BOARD } from './offices.ts';

const Y2025 = 'Regular City/School November 4 August 25 – September 18';
const Y2027 = 'Regular City/School November 2 August 23 – September 16';
const Y2026 = '2026 Election Election Date Candidate Filing Period Voter Pre-Registration Deadline Primary June 2';
const GENERAL_2026 = 'General November 3';

export const fixture: RulesFixture = {
  state: 'IA',
  source: {
    title: 'State of Iowa Election Calendar 2025, 2026, 2027 (Story County)',
    url: 'https://www.storycountyiowa.gov/DocumentCenter/View/16494/3yr-Election-Calendar-25_27',
    retrievedOn: '2026-12-08',
    sha256: '4e37c8342feda9d5f274b5568fb0f5ee44fad7ef95e788085fbac4f125a15bd7',
  },
  contests: [
    {
      id: 'ia-2025-school-regular',
      office: SCHOOL_BOARD,
      year: 2025,
      expect: [{ date: '2025-11-04', kind: 'general', party: null }],
      quote: `2025 … ${Y2025}`,
    },
    {
      id: 'ia-2025-college-regular',
      office: COLLEGE_BOARD,
      year: 2025,
      expect: [{ date: '2025-11-04', kind: 'general', party: null }],
      quote: `2025 … ${Y2025}`,
    },
    {
      id: 'ia-2026-school-calendar',
      office: SCHOOL_BOARD,
      year: 2026,
      expect: [],
      quote: `${Y2026} … ${GENERAL_2026}`,
    },
    {
      id: 'ia-2027-school-regular',
      office: SCHOOL_BOARD,
      year: 2027,
      expect: [{ date: '2027-11-02', kind: 'general', party: null }],
      quote: `2027 … ${Y2027}`,
    },
  ],
  cases: [
    {
      id: 'ia-2025-school-board',
      office: SCHOOL_BOARD,
      contest: { date: '2025-11-04', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2025-08-25', closesOn: '2025-09-18' }],
      quote: `2025 … ${Y2025}`,
    },
    {
      id: 'ia-2025-college-board',
      office: COLLEGE_BOARD,
      contest: { date: '2025-11-04', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2025-08-25', closesOn: '2025-09-18' }],
      quote: `2025 … ${Y2025}`,
    },
    {
      id: 'ia-2027-school-board',
      office: SCHOOL_BOARD,
      contest: { date: '2027-11-02', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2027-08-23', closesOn: '2027-09-16' }],
      quote: `2027 … ${Y2027}`,
    },
    {
      id: 'ia-2027-college-board',
      office: COLLEGE_BOARD,
      contest: { date: '2027-11-02', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2027-08-23', closesOn: '2027-09-16' }],
      quote: `2027 … ${Y2027}`,
    },
  ],
};
