import { createI18n } from '@citizenrun/shared';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import {
  FIXTURE_CTX,
  FIXTURE_OFFICE,
  NO_PHOTO_OPTIONS,
} from '../../__fixtures__/office.fixtures.ts';
import type { CanvasColors } from '../../colors.ts';
import { buildRunAgainstModel } from '../../model/run-against.ts';
import type { BigNumberModel } from '../../model/region-models.ts';
import type { RunAgainstData, RunAgainstModel } from '../../model/run-against.ts';

// What the tests of the regions and the models share.

// The typed t accepts catalog keys only; the code under test passes each key as a plain string.
export const t = createI18n().getFixedT('en') as unknown as TFunction;

/** Colors that name their own role, so a test reads which role an element took. */
export const COLORS: CanvasColors = {
  theme: 'light',
  bg: 'c-bg',
  surface: 'c-surface',
  text: 'c-text',
  textSecondary: 'c-text-secondary',
  rule: 'c-rule',
  ruleSoft: 'c-rule-soft',
  track: 'c-track',
  well: 'c-well',
  brand: 'c-brand',
  onBrand: 'c-on-brand',
  brandText: 'c-brand-text',
  accent: 'c-accent',
  highlight: 'c-highlight',
  onHighlight: 'c-on-highlight',
  tintBlue: 'c-tint-blue',
  onTintBlue: 'c-on-tint-blue',
  tintViolet: 'c-tint-violet',
  ringStart: 'c-ring-start',
  ringEnd: 'c-ring-end',
  artStart: 'c-art-start',
  artEnd: 'c-art-end',
  artTint: 'c-art-tint',
  placeTint: 'c-place-tint',
  plateTint: 'c-plate-tint',
  onHero: 'c-on-hero',
  onHeroSecondary: 'c-on-hero-secondary',
  heroInk: 'c-hero-ink',
  posterBg: 'c-poster-bg',
  posterStops: [
    ['c-poster-start', 0],
    ['c-poster-end', 1],
  ],
  posterText: 'c-poster-text',
  posterTextSecondary: 'c-poster-text-secondary',
  lightText: 'c-light-text',
  lightTextSecondary: 'c-light-text-secondary',
  issue: {
    'property-taxes': {
      color: 'c-issue-color',
      tint: 'c-issue-tint',
      colorLight: 'c-issue-color-light',
      tintLight: 'c-issue-tint-light',
    },
  },
  level: {
    federal: { color: 'c-federal', tint: 'c-federal-tint' },
    state: { color: 'c-state', tint: 'c-state-tint' },
    county: { color: 'c-county', tint: 'c-county-tint' },
    local: { color: 'c-local', tint: 'c-local-tint' },
    special: { color: 'c-special', tint: 'c-special-tint' },
  },
};

export const LABEL = { fontFamily: 'Plus Jakarta Sans', fontWeight: '700' };
export const REGULAR = { fontFamily: 'Plus Jakarta Sans', fontWeight: '400' };
export const MEDIUM = { fontFamily: 'Plus Jakarta Sans', fontWeight: '600' };
export const BOLD = { fontFamily: 'Plus Jakarta Sans', fontWeight: '800' };

/** The fixture office with some of its fields replaced. */
export function officeWith(overrides: Partial<OfficeSummary>): OfficeSummary {
  return { ...FIXTURE_OFFICE, ...overrides };
}

/** The data of a canvas for an office: its featured officeholder is the holder shown. */
export function dataOf(office: OfficeSummary): RunAgainstData {
  return { office, featuredPerson: office.featuredOfficeholder, lastResult: null };
}

/** The model of a canvas at the fixtures' instant, with the photo slot off. */
export function modelOf(data: RunAgainstData): RunAgainstModel {
  return buildRunAgainstModel(data, t, FIXTURE_CTX, NO_PHOTO_OPTIONS);
}

/** A filing deadline in the fixture county's zone. */
export function deadlineOn(date: string): NonNullable<OfficeSummary['filingDeadline']> {
  return { date, time: null, timezone: 'America/Los_Angeles' };
}

/** The figure tile of a card that has one. */
export function bigOf(model: { big: BigNumberModel | null }): BigNumberModel {
  if (model.big === null) {
    throw new Error('the card has no figure tile');
  }
  return model.big;
}
