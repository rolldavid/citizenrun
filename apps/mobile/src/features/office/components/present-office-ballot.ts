import type { CardContext } from '@citizenrun/cards';
import type { OfficeDetail, TFunction } from '@citizenrun/shared';
import { lastBallotWords } from '@citizenrun/shared/pages/office-running';
import type { LastBallotWords } from '@citizenrun/shared/pages/office-running';

import type { PersonRowProps } from '@/ui/components/person-row';

import { OFFICE_TEST_IDS } from './office-test-ids';

export type LastBallotProps = Omit<LastBallotWords, 'people'> & { rows: PersonRowProps[] };

/** The people of the last ballot while its result is not known: a person row each. Null for none. */
export function presentLastBallot(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  all: boolean,
): LastBallotProps | null {
  const said = lastBallotWords(office, t, ctx, all);
  if (said === null) {
    return null;
  }
  const { people, ...words } = said;
  return {
    ...words,
    rows: people.map(({ person, party }) => ({
      image: person.photo === null ? null : { key: person.photo.key, url: person.photo.url },
      name: person.name,
      handle: null,
      line: party,
      tag: null,
      action: null,
      href: `/c/${person.slug}`,
      testID: OFFICE_TEST_IDS.lastBallotRow,
    })),
  };
}
