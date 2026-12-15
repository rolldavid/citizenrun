import type { CardType } from './card-types.ts';

/** Where a card type is placed by the pacing rules (L-feed-card-kinds). */
export type PlacementKind = 'post' | 'card' | 'carousel' | 'module' | 'notice';

/** Each card type's placement kind and whether the O and U terms apply to it (L-feed-card-kinds). */
export const CARD_KINDS = {
  post: { placement: 'post', officeTerms: false },
  repost: { placement: 'post', officeTerms: false },
  office_share: { placement: 'post', officeTerms: false },
  run_against: { placement: 'card', officeTerms: true },
  sleeper_win: { placement: 'card', officeTerms: true },
  deadline: { placement: 'card', officeTerms: true },
  new_filing: { placement: 'card', officeTerms: true },
  results: { placement: 'card', officeTerms: true },
  nationwide_story: { placement: 'card', officeTerms: false },
  issue_spotlight: { placement: 'carousel', officeTerms: false },
  paid_offices: { placement: 'carousel', officeTerms: false },
  suggested_follows: { placement: 'module', officeTerms: false },
  set_location: { placement: 'notice', officeTerms: false },
  confirm_districts: { placement: 'notice', officeTerms: false },
} as const satisfies Record<CardType, { placement: PlacementKind; officeTerms: boolean }>;

/** The placement kind of a card type. */
export function placementOf(type: CardType): PlacementKind {
  return CARD_KINDS[type].placement;
}

/** Every kind except post is a generated card (L-feed-card-kinds). */
export function isGenerated(type: CardType): boolean {
  return placementOf(type) !== 'post';
}

/** The five single-office card types, for which O and U apply. */
export function hasOfficeTerms(type: CardType): boolean {
  return CARD_KINDS[type].officeTerms;
}
