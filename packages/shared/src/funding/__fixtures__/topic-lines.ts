// Test fixtures: the two worked topic-line examples, with no individual named. Every FEC committee
// id (C999999nn), committee name of the form "Fixture Topic Committee nn" and coverage date below
// is a fixture value, not a real one. The two committees of the first example keep their real names
// and the order of their real FEC ids.
import type { FilerStatus } from '../../schemas/funding.ts';
import type { topicMoneyLine } from '../topic-line.ts';

export type TopicLineInput = Parameters<typeof topicMoneyLine>[0];
type ListedInput = TopicLineInput['listed'][number];

const WINDOW = [2026];

/** A listed committee with one status and coverage end for the 2025-26 period. */
export function listedCommittee(
  fecId: string,
  name: string,
  status: FilerStatus,
  coverageEnd: string | null,
  over: Partial<ListedInput> = {},
): ListedInput {
  return {
    entityKey: `fec:${fecId}`,
    fecId,
    name,
    placementHeld: false,
    statusByCycle: new Map([[2026, status]]),
    coverageEndByCycle: new Map([[2026, coverageEnd]]),
    terminated: false,
    ...over,
  };
}

/** Every condition met, with no committee and no row: the base each case changes. */
export function topicLineInput(over: Partial<TopicLineInput> = {}): TopicLineInput {
  return {
    shown: true,
    topicLineHeld: false,
    financeLinkHeld: false,
    topicLineOverride: false,
    racePending: false,
    noReport: false,
    window: WINDOW,
    loadedCycles: [2024, 2026],
    campaignLinkEveryCycle: true,
    idsCheckedThisBuild: true,
    listed: [],
    rows: [],
    fallbackThrough: '2026-10-15',
    ...over,
  };
}

export const NORPAC = listedCommittee('C99999901', 'NORPAC', 'reconciled', '2026-09-30');
export const AIPAC_PAC = listedCommittee('C99999902', 'AIPAC PAC', 'reconciled', '2026-09-30');

/** Two listed committees with qualifying rows: one passed on earmarked contributions, one gave. */
export const NAMES_EXAMPLE: TopicLineInput = topicLineInput({
  listed: [AIPAC_PAC, NORPAC],
  rows: [
    {
      entityKey: NORPAC.entityKey,
      channel: 'earmarked_through',
      recipientKind: 'campaign',
      cycle: 2026,
      amountNetCents: 2_824_000,
      smallGroup: false,
      held: false,
    },
    {
      entityKey: AIPAC_PAC.entityKey,
      channel: 'direct',
      recipientKind: 'campaign',
      cycle: 2026,
      amountNetCents: 1_000_000,
      smallGroup: false,
      held: false,
    },
  ],
});

function topicCommittee(n: number): string {
  return `C999999${String(10 + n)}`;
}

function topicName(n: number): string {
  return `Fixture Topic Committee ${String(n).padStart(2, '0')}`;
}

/**
 * Eighteen listed committees and no qualifying row: 14 reconciled or complete (number 1
 * terminated with coverage to 2025-12-31, number 2 through 2026-09-30, the rest later) and 4
 * lagging (numbers 15 to 18).
 */
export const NONE_EXAMPLE_LISTED: readonly ListedInput[] = Array.from({ length: 18 }, (_, index) => {
  const n = index + 1;
  if (n === 1) {
    return listedCommittee(topicCommittee(n), topicName(n), 'reconciled', '2025-12-31', {
      terminated: true,
    });
  }
  if (n === 2) {
    return listedCommittee(topicCommittee(n), topicName(n), 'complete', '2026-09-30');
  }
  if (n <= 14) {
    return listedCommittee(
      topicCommittee(n),
      topicName(n),
      n % 2 === 0 ? 'complete' : 'reconciled',
      '2026-10-15',
    );
  }
  return listedCommittee(topicCommittee(n), topicName(n), 'lagging', '2026-06-30');
});

export const NONE_EXAMPLE: TopicLineInput = topicLineInput({
  // Listed out of id order: the result orders them.
  listed: [...NONE_EXAMPLE_LISTED].reverse(),
  fallbackThrough: null,
});
