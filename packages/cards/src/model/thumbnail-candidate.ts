import type { CandidacyView, OfficeSummary, TFunction } from '@citizenrun/shared';
import { foldForCanvas } from '../text/fold.ts';
import { filingTag } from './new-filing.ts';
import { officeTitleText } from './office-text.ts';
import type { ThumbModel } from './thumbnail.ts';

// CARD-thumbnail, the candidate's: the person, where their candidacy stands and the office they run
// for. Nothing else is said about a person (D-356).

export type CandidateThumbModel = Extract<ThumbModel, { kind: 'candidate' }>;

/** The first letters of the first and the last word of a name as it is drawn; '' for no name. */
export function initialsOf(name: string): string {
  const words = name.split(/\s+/u).filter((word) => word !== '');
  const last = words.length > 1 ? words.at(-1) : undefined;
  return [words[0], last]
    .map((word) => Array.from(word ?? '')[0] ?? '')
    .join('')
    .toLocaleUpperCase('en-US');
}

/** The tile of one candidate. Every candidate's is built the same way, whatever the photo or the status. */
export function buildCandidateThumb(
  data: { office: OfficeSummary; candidacy: CandidacyView },
  t: TFunction,
): CandidateThumbModel {
  const { office, candidacy } = data;
  const { person } = candidacy;
  const name = foldForCanvas(person.name, 'title');
  const title = officeTitleText(office, t);
  const place = foldForCanvas(office.jurisdiction.name, 'medium');
  return {
    kind: 'candidate',
    photoHref: person.photo?.url ?? null,
    initials: initialsOf(name),
    tag: filingTag(candidacy.status, t),
    name,
    line: place === '' ? title : t('cards:thumb.candidateLine', { office: title, place }),
    word: t('cards:thumb.candidate'),
  };
}
