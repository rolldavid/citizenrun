import type { CardContext } from '@citizenrun/cards';
import {
  formatDate,
  formatNumber,
  outcomeOnFile,
  sentOrNull,
  wereOnBallot,
} from '@citizenrun/shared';
import type { OfficeDetail, TFunction } from '@citizenrun/shared';

import { partyFactsOf } from '@/lib/view-models/depth';
import type { PersonRowProps } from '@/ui/components/person-row';
import { partyWords } from '@/ui/present';

import { OFFICE_TEST_IDS } from './office-test-ids';

type LastBallot = NonNullable<OfficeDetail['lastBallot']>;

/** The rows drawn at first; the rest are one tap away. */
const FIRST_ROWS = 5;

export type LastBallotProps = {
  title: string;
  /** The day of the vote, and that its result, or only its count, is not known yet. */
  line: string;
  rows: PersonRowProps[];
  /** The way to the rest; null where every row is drawn. */
  showAll: string | null;
  /** How many people the answer holds back, once every row is drawn; null for none. */
  more: string | null;
};

/**
 * The people of the last ballot while its result is not known: a person row each, by name, with the
 * party the ballot read and no status, so nobody is said to have won or lost. They are said to have
 * been on the ballot only where each is on file as on it; else they filed. Null for none.
 */
export function presentLastBallot(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  all: boolean,
): LastBallotProps | null {
  const ballot = sentOrNull(office.lastBallot);
  if (ballot === null) {
    return null;
  }
  const { people, peopleCount, electionDate } = ballot;
  const title = wereOnBallot(ballot)
    ? t('office:lastBallot.onBallot')
    : t('office:lastBallot.filed');
  const date = formatDate(electionDate, ctx.locale, 'long');
  const shown = all ? people : people.slice(0, FIRST_ROWS);
  return {
    title,
    line: outcomeOnFile(ballot)
      ? t('office:lastBallot.lineNoCount', { date })
      : t('office:lastBallot.line', { date }),
    rows: shown.map(({ person, partyLabel }) => ({
      image: person.photo === null ? null : { key: person.photo.key, url: person.photo.url },
      name: person.name,
      handle: null,
      line: partyWords(partyFactsOf(person, office.partisan, partyLabel), t),
      tag: null,
      action: null,
      href: `/c/${person.slug}`,
      testID: OFFICE_TEST_IDS.lastBallotRow,
    })),
    showAll:
      shown.length < people.length
        ? t('office:running.showAll', { count: formatNumber(people.length, ctx.locale) })
        : null,
    more:
      shown.length === people.length && peopleCount > people.length
        ? t('office:lastBallot.more', {
            count: peopleCount - people.length,
            number: formatNumber(peopleCount - people.length, ctx.locale),
          })
        : null,
  };
}
