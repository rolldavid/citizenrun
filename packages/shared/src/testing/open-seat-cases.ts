import type { ElectionView } from '../schemas/civic.ts';
import type { OpenSeatReason } from '../office/open-seat.ts';

/** What is on file of one office on one day, and why its seat is open then. */
export type OpenSeatCase = {
  name: string;
  /** The office's own calendar day, YYYY-MM-DD. */
  today: string;
  votes: readonly { electionDate: string; kind: ElectionView['kind'] }[];
  /** The office has a stated vacancy. */
  vacant?: true;
  /** When a holder left the office. */
  leftOn?: string;
  /** The one who holds the seat. */
  holder?: {
    since: string | null;
    termEnd: string | null;
    /** The result of the last vote names them as a winner. */
    won?: true;
    says: 'termLimited' | 'notRunning';
  };
  reason: OpenSeatReason | null;
};

const VOTE = { electionDate: '2026-11-03', kind: 'general' } as const;
const NEXT = { electionDate: '2028-11-07', kind: 'general' } as const;
const SPECIAL = { electionDate: '2027-05-04', kind: 'special' } as const;
const DAY = '2027-03-15';

/** The open-seat rule case by case. The shared rule and the database's are both held to these. */
export const OPEN_SEAT_CASES: readonly OpenSeatCase[] = [
  {
    name: 'left between the vote and the turnover',
    today: '2026-12-01',
    votes: [VOTE, NEXT],
    vacant: true,
    leftOn: '2026-11-20',
    reason: null,
  },
  {
    name: 'left at the turnover, the vacancy not read again',
    today: DAY,
    votes: [VOTE, NEXT],
    vacant: true,
    leftOn: '2027-01-04',
    reason: null,
  },
  {
    name: 'left on the last day a term may begin',
    today: DAY,
    votes: [VOTE, NEXT],
    vacant: true,
    leftOn: '2027-01-17',
    reason: null,
  },
  {
    name: 'left the day after it',
    today: DAY,
    votes: [VOTE, NEXT],
    vacant: true,
    leftOn: '2027-01-18',
    reason: 'vacant',
  },
  {
    name: 'vacant, nobody knows since when',
    today: DAY,
    votes: [VOTE, NEXT],
    vacant: true,
    reason: null,
  },
  {
    name: 'vacant, no vote on file',
    today: DAY,
    votes: [],
    vacant: true,
    reason: null,
  },
  {
    name: 'vacant, only a vote to come on file',
    today: DAY,
    votes: [NEXT],
    vacant: true,
    leftOn: '2027-02-01',
    reason: null,
  },
  {
    name: 'left at the turnover, a special election to come',
    today: DAY,
    votes: [VOTE, SPECIAL, NEXT],
    vacant: true,
    leftOn: '2027-01-04',
    reason: 'vacant',
  },
  {
    name: 'vacant, only a special election on file',
    today: DAY,
    votes: [SPECIAL],
    vacant: true,
    reason: 'vacant',
  },
  {
    name: 'limited, no vote and no term end on file',
    today: DAY,
    votes: [],
    holder: { since: '2019-01-07', termEnd: null, says: 'termLimited' },
    reason: null,
  },
  {
    name: 'limited, only a vote to come on file',
    today: DAY,
    votes: [NEXT],
    holder: { since: '2019-01-07', termEnd: null, says: 'termLimited' },
    reason: null,
  },
  {
    name: 'limited, no vote on file, the term goes on',
    today: DAY,
    votes: [],
    holder: { since: '2019-01-07', termEnd: '2028-12-31', says: 'termLimited' },
    reason: 'term_limited',
  },
  {
    name: 'limited, no vote on file, the term ends too soon for one to come',
    today: '2026-12-01',
    votes: [],
    holder: { since: '2019-01-07', termEnd: '2027-01-04', says: 'termLimited' },
    reason: null,
  },
  {
    name: 'limited, no vote on file, the last day one may have been held',
    today: DAY,
    votes: [],
    holder: { since: '2019-01-07', termEnd: '2027-05-29', says: 'termLimited' },
    reason: null,
  },
  {
    name: 'limited, no vote on file, the day before it',
    today: DAY,
    votes: [],
    holder: { since: '2019-01-07', termEnd: '2027-05-30', says: 'termLimited' },
    reason: 'term_limited',
  },
  {
    name: 'limited, returned by the vote',
    today: DAY,
    votes: [VOTE, NEXT],
    holder: { since: '2019-01-07', termEnd: null, won: true, says: 'termLimited' },
    reason: 'term_limited',
  },
  {
    name: 'came for the rest of a term that the vote had already filled',
    today: '2026-12-01',
    votes: [VOTE, NEXT],
    holder: { since: '2026-11-25', termEnd: null, says: 'notRunning' },
    reason: null,
  },
  {
    name: 'came on the last day a term may begin',
    today: DAY,
    votes: [VOTE, NEXT],
    holder: { since: '2027-01-17', termEnd: null, says: 'notRunning' },
    reason: null,
  },
  {
    name: 'came the day after it',
    today: DAY,
    votes: [VOTE, NEXT],
    holder: { since: '2027-01-18', termEnd: null, says: 'notRunning' },
    reason: 'not_running',
  },
];
