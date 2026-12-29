import { illustrationFor } from '@citizenrun/cards';
import type { CardContext } from '@citizenrun/cards';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';

import type { SignUpSubject } from '@/lib/view-models/sign-up.types';
import { officeRowClosing, officeRowPlace } from '@/ui/present/office-row-parts';

import type { LandingCandidate } from './landing.types';

/** What the sign-up prompt shows of an office: its title, its place and its filing date. */
export function officeSubject(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
): SignUpSubject {
  return {
    kind: 'office',
    title: office.title,
    detail: [officeRowPlace(office, t), officeRowClosing(office, t, ctx, true).text].join(
      t('office:winPath.line.separator'),
    ),
    illustration: illustrationFor(office.officeTypeId),
  };
}

/**
 * What a candidate did, and for which office: "Filed for City Council, Ward 3 · Alder, ZZ". A
 * registered committee is not a filing, and is never worded as one.
 */
export function candidacyLine(
  item: Pick<LandingCandidate, 'candidacy' | 'office'>,
  t: TFunction,
): string {
  const { candidacy, office } = item;
  const said =
    candidacy.status === 'committee_registered'
      ? t('cards:preview.committee', { office: office.title })
      : t('cards:preview.filedFor', { office: office.title });
  // Where the line wraps, the separator stays with what it follows.
  return [said, officeRowPlace(office, t)].join(
    t('office:winPath.line.separator').replace(/^ /, '\u00a0'),
  );
}

/** What the sign-up prompt shows of a candidate: the name, the office and the photo. */
export function candidateSubject(item: LandingCandidate, t: TFunction): SignUpSubject {
  const { person } = item.candidacy;
  return {
    kind: 'person',
    title: person.name,
    detail: candidacyLine(item, t),
    image: person.photo === null ? null : { key: person.photo.key, url: person.photo.url },
  };
}
