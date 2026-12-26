import type { ElectionView } from '../schemas/civic.ts';
import type { OpenSeatReason } from '../office/open-seat.ts';

/** What is on file of one office on one day, and why its seat is open then. */
export type OpenSeatCase = {
  name: string;
  /** The office's own calendar day, YYYY-MM-DD. */
  today: string;
  votes: readonly {
    electionDate: string;
    kind: ElectionView['kind'];
    /** The cited first day of the terms it filled, as its result says; null where that is not known. */
    takesOfficeOn?: string | null;
  }[];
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
    /** The term limit is a count of our own: what the law allows, and how long a term is. */
    counted?: { termYears: number; termLimitTerms: number };
  };
  reason: OpenSeatReason | null;
};

const VOTE = { electionDate: '2026-11-03', kind: 'general', takesOfficeOn: '2027-01-01' } as const;
/** The same vote, with no first day known. */
const UNCITED = { electionDate: '2026-11-03', kind: 'general', takesOfficeOn: null } as const;
/** An office whose terms begin on the second Monday of March: Ohio Rev. Code 319.01. */
const AUDITOR = { ...VOTE, takesOfficeOn: '2027-03-08' } as const;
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
    name: 'a county auditor resigned before the terms of the vote began',
    today: '2027-02-10',
    votes: [AUDITOR],
    vacant: true,
    leftOn: '2027-02-01',
    reason: null,
  },
  {
    name: 'a county auditor left at the turnover in March, the vacancy not read again',
    today: '2027-03-20',
    votes: [AUDITOR],
    vacant: true,
    leftOn: '2027-03-08',
    reason: null,
  },
  {
    name: 'a caretaker holds the seat until the county auditor voters chose takes office',
    today: '2027-02-10',
    votes: [AUDITOR],
    holder: { since: '2027-02-01', termEnd: null, says: 'notRunning' },
    reason: null,
  },
  {
    name: 'a county auditor left two weeks after the cited turnover',
    today: '2027-04-10',
    votes: [AUDITOR],
    vacant: true,
    leftOn: '2027-03-22',
    reason: null,
  },
  {
    name: 'a county auditor left the day after that',
    today: '2027-04-10',
    votes: [AUDITOR],
    vacant: true,
    leftOn: '2027-03-23',
    reason: 'vacant',
  },
  {
    name: 'left in spring, the first day of the terms not known',
    today: '2027-04-10',
    votes: [UNCITED, NEXT],
    vacant: true,
    leftOn: '2027-04-01',
    reason: null,
  },
  {
    name: 'left in spring, two contests on the day and the first day of one not known',
    today: '2027-04-10',
    votes: [VOTE, { ...UNCITED, kind: 'special' }],
    vacant: true,
    leftOn: '2027-04-01',
    reason: null,
  },
  {
    name: 'left a year after the vote, the first day of the terms not known',
    today: '2027-12-01',
    votes: [UNCITED, NEXT],
    vacant: true,
    leftOn: '2027-11-04',
    reason: null,
  },
  {
    name: 'left the day after that',
    today: '2027-12-01',
    votes: [UNCITED, NEXT],
    vacant: true,
    leftOn: '2027-11-05',
    reason: 'vacant',
  },
  {
    name: 'left after the last turnover, that of an earlier vote not known',
    today: DAY,
    votes: [{ ...UNCITED, electionDate: '2024-11-05' }, VOTE],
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
    name: 'limited, no vote on file, a term that ends in September may have been voted on',
    today: '2026-12-01',
    votes: [],
    holder: { since: '2019-01-07', termEnd: '2027-09-06', says: 'termLimited' },
    reason: null,
  },
  {
    name: 'limited, no vote on file, the last day one may have been held',
    today: DAY,
    votes: [],
    holder: { since: '2019-01-07', termEnd: '2028-03-15', says: 'termLimited' },
    reason: null,
  },
  {
    name: 'limited, no vote on file, the day before it',
    today: DAY,
    votes: [],
    holder: { since: '2019-01-07', termEnd: '2028-03-16', says: 'termLimited' },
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
    name: 'limited by our count, in the last term the law allows',
    today: DAY,
    votes: [VOTE, NEXT],
    holder: {
      since: '2019-01-07',
      termEnd: null,
      won: true,
      says: 'termLimited',
      counted: { termYears: 4, termLimitTerms: 2 },
    },
    reason: 'term_limited',
  },
  {
    name: 'limited by our count, part of it in another seat',
    today: DAY,
    votes: [VOTE, NEXT],
    holder: {
      since: '2023-01-09',
      termEnd: null,
      won: true,
      says: 'termLimited',
      counted: { termYears: 2, termLimitTerms: 4 },
    },
    reason: 'term_limited',
  },
  {
    name: 'limited by our count, longer in the seat than the law allows: the count is wrong',
    today: DAY,
    votes: [VOTE, NEXT],
    holder: {
      since: '2011-01-03',
      termEnd: '2028-12-31',
      won: true,
      says: 'termLimited',
      counted: { termYears: 2, termLimitTerms: 4 },
    },
    reason: null,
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
