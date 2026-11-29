import { z } from 'zod';
import { ceilDiv } from '../num/rounding.ts';
import {
  EFFORT_CENTS_PER_VOTE,
  EFFORT_CONVERSATIONS_PER_HOUR,
  EFFORT_CONVERSATIONS_PER_VOTE,
  EFFORT_FLOOR_CENTS,
  EFFORT_PAPERWORK_HOURS,
} from './effort-constants.ts';

export type EffortAssumptionKey =
  | 'conversations_per_vote'
  | 'conversations_per_hour'
  | 'paperwork_hours'
  | 'dollars_per_vote'
  | 'dollars_floor'
  | 'filing_fee'
  | 'notarization_cents'
  | 'required_ads_cents';

export type EffortAssumption = {
  key: EffortAssumptionKey;
  value: number | null;
  unit: 'conversations' | 'conversations_per_hour' | 'hours' | 'cents';
};

/** offices.effort: whole hours, and integer cents under the key `dollars`. */
export type Effort = { hours: number; dollars: number; assumptions: EffortAssumption[] };

/** The stored shape of offices.effort. */
export const EffortSchema: z.ZodType<Effort> = z
  .object({
    hours: z.number().int().nonnegative(),
    dollars: z.number().int().nonnegative(),
    assumptions: z.array(
      z
        .object({
          key: z.enum([
            'conversations_per_vote',
            'conversations_per_hour',
            'paperwork_hours',
            'dollars_per_vote',
            'dollars_floor',
            'filing_fee',
            'notarization_cents',
            'required_ads_cents',
          ]),
          value: z.number().nullable(),
          unit: z.enum(['conversations', 'conversations_per_hour', 'hours', 'cents']),
        })
        .strict(),
    ),
  })
  .strict();

/** Effort in whole hours and integer cents, with the assumptions behind it; null when votes to win is null. A null fee, notarization or ads cost adds nothing. */
export function effort(
  votesToWin: number | null,
  filingFeeCents: number | null,
  notarizationCents: number | null,
  requiredAdsCents: number | null,
): Effort | null {
  if (votesToWin === null) {
    return null;
  }
  const hours =
    ceilDiv(votesToWin * EFFORT_CONVERSATIONS_PER_VOTE, EFFORT_CONVERSATIONS_PER_HOUR) +
    EFFORT_PAPERWORK_HOURS;
  // A null cost is no term of the sum; its assumption row says it is not known.
  const dollars = Math.max(
    EFFORT_FLOOR_CENTS,
    (filingFeeCents ?? 0) +
      EFFORT_CENTS_PER_VOTE * votesToWin +
      (notarizationCents ?? 0) +
      (requiredAdsCents ?? 0),
  );
  const assumptions: EffortAssumption[] = [
    {
      key: 'conversations_per_vote',
      value: EFFORT_CONVERSATIONS_PER_VOTE,
      unit: 'conversations',
    },
    {
      key: 'conversations_per_hour',
      value: EFFORT_CONVERSATIONS_PER_HOUR,
      unit: 'conversations_per_hour',
    },
    { key: 'paperwork_hours', value: EFFORT_PAPERWORK_HOURS, unit: 'hours' },
    { key: 'dollars_per_vote', value: EFFORT_CENTS_PER_VOTE, unit: 'cents' },
    { key: 'dollars_floor', value: EFFORT_FLOOR_CENTS, unit: 'cents' },
    { key: 'filing_fee', value: filingFeeCents, unit: 'cents' },
  ];
  if (notarizationCents !== null) {
    assumptions.push({ key: 'notarization_cents', value: notarizationCents, unit: 'cents' });
  }
  if (requiredAdsCents !== null) {
    assumptions.push({ key: 'required_ads_cents', value: requiredAdsCents, unit: 'cents' });
  }
  return { hours, dollars, assumptions };
}
