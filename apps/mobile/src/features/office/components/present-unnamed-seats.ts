import { formatPartDay, unnamedSeatLines } from '@citizenrun/shared';
import type { OfficeDetail, TFunction, UnnamedSeatLine } from '@citizenrun/shared';

import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import type { ProofCtx } from '@/ui/present';

import { OFFICE_TEST_IDS } from './office-test-ids';
import { plainProof } from './present-office';
import type { Fact, OfficePageActions } from './present-office';

const SURE = { low: 0, medium: 1, high: 2 } as const;

/** What the sheet says over the quote of one answer: the seat, where it has a name, and its day. */
function saidOf(
  { seatLabel, asOf }: UnnamedSeatLine['answers'][number],
  t: TFunction,
  ctx: ProofCtx,
): string | null {
  if (asOf === null) {
    return seatLabel;
  }
  const date = formatPartDay(asOf, ctx.locale);
  return seatLabel === null
    ? t('office:unnamed.asOf', { date })
    : t('office:unnamed.seatAsOf', { seat: seatLabel, date });
}

/**
 * Why seats of the office have no name (`unnamedSeats`): for each reason a tile with the seats and one
 * plain line, which opens the words of the source and the day. Empty for an office without an answer.
 */
export function presentUnnamedSeats(
  office: OfficeDetail,
  t: TFunction,
  ctx: ProofCtx,
  page: Pick<OfficePageActions, 'openProof' | 'proofBind'>,
): Fact[] {
  return unnamedSeatLines(office, t, ctx.locale).map(({ seats, reason, answers }, index) => ({
    key: 'unnamedSeats',
    label: seats,
    value: { text: reason, about: false },
    onPress: () => {
      const [first] = answers;
      const least = answers.reduce(
        (low, { confidence }) => (SURE[confidence] < SURE[low] ? confidence : low),
        first.confidence,
      );
      const proofs = answers.map((answer): FieldProofProps => {
        const { sourceUrl, sourceWithheld, publisher, quote, checkedAt } = answer;
        return plainProof(
          {
            label: seats,
            value: reason,
            sourceUrl,
            sourceWithheld,
            publisher,
            quote,
            checkedAt,
            confidence: least,
          },
          t,
          ctx,
          page.proofBind(null),
        );
      });
      const [proof] = proofs;
      if (proof === undefined) {
        return;
      }
      page.openProof({
        ...proof,
        sources: proofs.flatMap(({ sources }, at) => {
          const answer = answers[at];
          const said = answer === undefined ? null : saidOf(answer, t, ctx);
          return sources.map((source) => ({ ...source, value: said }));
        }),
      });
    },
    testID: `${OFFICE_TEST_IDS.unnamedSeats}-${String(index + 1)}`,
  }));
}
