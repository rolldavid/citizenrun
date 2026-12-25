import type { CardContext } from '@citizenrun/cards';
import { formatDate, sentOrNull, termHasRun } from '@citizenrun/shared';
import type { OfficeDetail, TFunction } from '@citizenrun/shared';

import type { PersonRowProps } from '@/ui/components/person-row';
import type { SourceLinkProps } from '@/ui/components/source-link';
import { sourceDomain, sourceLine } from '@/ui/present';

import { OFFICE_TEST_IDS } from './office-test-ids';
import { plainProof } from './present-office';
import type { OfficePageActions } from './present-office';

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
  const { names, takesOfficeOn, sourceUrl, checkedAt } = incoming;
  let line: string;
  if (takesOfficeOn === null) {
    line = t('office:incoming.notKnown');
  } else {
    const date = formatDate(takesOfficeOn, ctx.locale, 'medium');
    line = termHasRun(takesOfficeOn, office.jurisdiction.timezone, ctx.now)
      ? t('office:incoming.began', { date })
      : t('office:incoming.termBegins', { date });
  }
  const host = sourceDomain(sourceUrl);
  return {
    people: names.map((name, index) => ({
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
      host === null
        ? null
        : {
            confidence: null,
            text:
              checkedAt === null
                ? host
                : sourceLine({ sourceUrl, checkedAt, ruleCitation: null }, t, ctx),
            onPress: () => {
              // The page stands behind the result, and not behind the first day.
              page.openProof(
                plainProof(
                  {
                    label: t('office:incoming.result'),
                    value: names.join(', '),
                    sourceUrl,
                    quote: null,
                    checkedAt,
                    confidence: null,
                  },
                  t,
                  ctx,
                  page.proofBind(null),
                ),
              );
            },
            testID: OFFICE_TEST_IDS.incomingSource,
          },
  };
}
