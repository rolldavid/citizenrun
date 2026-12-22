import { formatDate } from '@citizenrun/shared';
import type { CandidacyView, OfficeSummary, TFunction } from '@citizenrun/shared';
import type { CardContext } from '@citizenrun/cards';
import { createElement } from 'react';

import { Avatar } from '@/ui/components/avatar';
import type { SharedItemCardProps } from '@/ui/components/shared-item-card';

// The candidate form of the row card. It stands beside `presentRowCard` in a file of its own, and
// is imported from here and not through the presenters' index: it names C-Avatar, and the office
// form, which every screen's presenters reach through the index, names none.

/**
 * The day a candidacy came to the status it has: the newest entry of its history with that status,
 * else the day it was filed for one that is filed. Null when neither is known.
 */
function statusDay(candidacy: CandidacyView): string | null {
  let newest: string | null = null;
  for (const entry of candidacy.statusHistory) {
    // Calendar dates in ISO form sort as text.
    if (entry.status === candidacy.status && (newest === null || entry.on >= newest)) {
      newest = entry.on;
    }
  }
  if (newest !== null) {
    return newest;
  }
  return candidacy.status === 'filed' ? candidacy.filedOn : null;
}

/**
 * Where a candidacy stands, as one sentence, with its date when that is known. Null for a status
 * the grid is never sent: the card then names the office alone.
 */
function statusLine(candidacy: CandidacyView, t: TFunction, ctx: CardContext): string | null {
  const day = statusDay(candidacy);
  const date = day === null ? null : formatDate(day, ctx.locale, 'short');
  switch (candidacy.status) {
    case 'committee_registered':
      return date === null
        ? t('explore:candidate.committee')
        : t('explore:candidate.committeeOn', { date });
    case 'filed':
      return date === null
        ? t('explore:candidate.filed')
        : t('explore:candidate.filedOn', { date });
    case 'qualified':
      return date === null
        ? t('explore:candidate.qualified')
        : t('explore:candidate.qualifiedOn', { date });
    case 'on_ballot':
      return date === null
        ? t('explore:candidate.onBallot')
        : t('explore:candidate.onBallotOn', { date });
    case 'advanced':
      return date === null
        ? t('explore:candidate.advanced')
        : t('explore:candidate.advancedOn', { date });
    case 'withdrawn':
    case 'disqualified':
    case 'won':
    case 'lost':
      return null;
    default:
      // A status this build does not know is stored data, and has no sentence here.
      return null;
  }
}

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
  const status = statusLine(candidacy, t, ctx);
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
    lines: status === null ? [candidacy.office.title] : [candidacy.office.title, status],
    href: `/c/${person.slug}`,
  };
}
