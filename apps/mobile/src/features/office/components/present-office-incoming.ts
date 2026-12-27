import type { CardContext } from '@citizenrun/cards';
import { formatDate, sentOrNull, termHasRun } from '@citizenrun/shared';
import type { OfficeDetail, TFunction } from '@citizenrun/shared';

import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import type { PersonRowProps } from '@/ui/components/person-row';
import type { SourceLinkProps } from '@/ui/components/source-link';
import { sourceDomain, sourceLine } from '@/ui/present';

import { OFFICE_TEST_IDS } from './office-test-ids';
import { plainProof } from './present-office';
import type { OfficePageActions } from './present-office';

type IncomingDay = Omit<NonNullable<OfficeDetail['incomingWinners']>, 'earlier'>;

export type IncomingRows = {
  people: PersonRowProps[];
  /** The page of the election result; null where the result names none. */
  source: SourceLinkProps | null;
};

/**
 * The winners who do not hold the office yet (D-1134), each as the same row as a holder, with the
 * line that says when the term begins: the result proves no more. From the day after the first day the line says when the term
 * began and that nobody has confirmed the winner in office: no source says that they took the seat.
 * Null where the answer sends nobody.
 */
export function presentIncoming(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  page: Pick<OfficePageActions, 'openProof' | 'proofBind'>,
): IncomingRows | null {
  const incoming = sentOrNull(office.incomingWinners);
  if (incoming === null) {
    return null;
  }
  // The seats of a board can be won in the general and in a runoff after it: each day has its own page.
  const days: IncomingDay[] = [incoming, ...(sentOrNull(incoming.earlier) ?? [])];
  const names = days.flatMap((day) => day.names);
  const lineOf = ({ takesOfficeOn }: IncomingDay): string => {
    if (takesOfficeOn === null) {
      return t('office:incoming.notKnown');
    }
    const date = formatDate(takesOfficeOn, ctx.locale, 'medium');
    return termHasRun(takesOfficeOn, office.jurisdiction.timezone, ctx.now)
      ? t('office:incoming.began', { date })
      : t('office:incoming.termBegins', { date });
  };
  const paged = days.find((day) => sourceDomain(day.sourceUrl) !== null);
  const proofOfDay = ({ names: won, sourceUrl, checkedAt }: IncomingDay): FieldProofProps =>
    plainProof(
      {
        label: t('office:incoming.result'),
        value: won.join(', '),
        sourceUrl,
        quote: null,
        checkedAt,
        confidence: null,
      },
      t,
      ctx,
      page.proofBind(null),
    );
  return {
    people: days
      .flatMap((day) => day.names.map((name) => ({ name, line: lineOf(day) })))
      .map(({ name, line }, index) => ({
        image: null,
        name,
        handle: null,
        line,
        tag: null,
        action: null,
        // The name comes from the election result, which has no page of the person.
        href: null,
        testID: `${OFFICE_TEST_IDS.incoming}-${String(index + 1)}`,
      })),
    source:
      paged === undefined
        ? null
        : {
            confidence: null,
            text:
              paged.checkedAt === null
                ? (sourceDomain(paged.sourceUrl) ?? '')
                : sourceLine(
                    { sourceUrl: paged.sourceUrl, checkedAt: paged.checkedAt, ruleCitation: null },
                    t,
                    ctx,
                  ),
            onPress: () => {
              // The page stands behind the result, and not behind the first day.
              const proof = proofOfDay(incoming);
              page.openProof(
                days.length === 1
                  ? proof
                  : {
                      ...proof,
                      value: names.join(', '),
                      // Each page says whom it names.
                      sources: days.flatMap((day) =>
                        proofOfDay(day).sources.map((source) => ({
                          ...source,
                          value: day.names.join(', '),
                        })),
                      ),
                    },
              );
            },
            testID: OFFICE_TEST_IDS.incomingSource,
          },
  };
}
