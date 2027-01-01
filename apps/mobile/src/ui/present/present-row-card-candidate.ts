import type { CandidacyView, OfficeSummary, TFunction } from '@citizenrun/shared';
import { candidateCardLines } from '@citizenrun/shared/pages/candidacy-line';
import type { CardContext } from '@citizenrun/cards';
import { createElement } from 'react';

import { Avatar } from '@/ui/components/avatar';
import type { SharedItemCardProps } from '@/ui/components/shared-item-card';

// The candidate form of the row card. It stands beside `presentRowCard` in a file of its own, and
// is imported from here and not through the presenters' index: it names C-Avatar, and the office
// form, which every screen's presenters reach through the index, names none.

/**
 * A candidate as a row card (D-521): the person's picture, or the initials, the name, the office
 * the filing is for and where the candidacy stands. It never shows a day count. The test id is the
 * caller's.
 */
export function presentCandidateRowCard(
  item: { candidacy: CandidacyView; office: OfficeSummary },
  t: TFunction,
  ctx: CardContext,
): Omit<SharedItemCardProps, 'testID'> {
  const { candidacy } = item;
  const { person } = candidacy;
  return {
    kind: 'person',
    // The name is printed beside it.
    leading: createElement(Avatar, {
      size: 'md',
      image: person.photo === null ? null : { key: person.photo.key, url: person.photo.url },
      name: person.name,
      handle: null,
      decorative: true,
    }),
    title: person.name,
    lines: candidateCardLines(candidacy, t, ctx),
    href: `/c/${person.slug}`,
  };
}
