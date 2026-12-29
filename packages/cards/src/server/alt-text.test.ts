import { assertNever } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEADLINE_FIXTURES } from '../__fixtures__/deadline.fixtures.ts';
import { HEADLINE_FIXTURES } from '../__fixtures__/headline.fixtures.ts';
import { FEED_RUN_AGAINST_FIXTURES, FIXTURE_CTX } from '../__fixtures__/office.fixtures.ts';
import { POSTER_FIXTURES } from '../__fixtures__/poster.fixtures.ts';
import { SHARE_FIXTURES } from '../__fixtures__/share.fixtures.ts';
import { altText as confirmDistrictsAltText } from '../model/confirm-districts.ts';
import { altText as deadlineAltText } from '../model/deadline.ts';
import { altText as issueSpotlightAltText } from '../model/issue-spotlight.ts';
import { altText as nationwideStoryAltText } from '../model/nationwide-story.ts';
import { altText as newFilingAltText } from '../model/new-filing.ts';
import { altText as paidOfficesAltText } from '../model/paid-offices.ts';
import { altText as resultsAltText } from '../model/results.ts';
import { altText as runAgainstAltText } from '../model/run-against.ts';
import { altText as setLocationAltText } from '../model/set-location.ts';
import { altText as sleeperWinAltText } from '../model/sleeper-win.ts';
import { cardT, expectAltGolden } from './testing/golden.ts';

// TEST-i18n `alt text in two locales` (D-277): the alt text of every feed and share fixture that has
// alt goldens, in English and in the pseudo-locale. A thumbnail carries its card's alt text and has
// no golden of its own.

const ctx = FIXTURE_CTX;

let tEn: TFunction;
let tPseudo: TFunction;

beforeAll(async () => {
  tEn = await cardT('en');
  tPseudo = await cardT('pseudo');
});

function headlineAlt(name: keyof typeof HEADLINE_FIXTURES, t: TFunction): string {
  const F = HEADLINE_FIXTURES;
  switch (name) {
    case 'spotlightTitle':
      return issueSpotlightAltText(F[name], t, ctx);
    case 'paidTitle':
      return paidOfficesAltText(F[name], t, ctx);
    case 'newFiling':
    case 'newFilingLongOffice':
      return newFilingAltText(F[name], t, ctx);
    case 'story':
    case 'storySeatsUp':
    case 'storyWithFacts':
      return nationwideStoryAltText(F[name], t, ctx);
    case 'setLocation':
      return setLocationAltText(F[name], t, ctx);
    case 'confirmDistricts':
      return confirmDistrictsAltText(F[name], t, ctx);
    default:
      return assertNever(name);
  }
}

/** Each fixture's golden name and its alt text in a locale. */
function altCases(t: TFunction): { name: string; alt: string }[] {
  const cases: { name: string; alt: string }[] = [];
  for (const [name, fixture] of Object.entries(FEED_RUN_AGAINST_FIXTURES)) {
    cases.push({ name: `run-against.${name}`, alt: runAgainstAltText(fixture.data, t, ctx) });
  }
  for (const [name, fixture] of Object.entries(POSTER_FIXTURES)) {
    const alt =
      fixture.kind === 'sleeper_win'
        ? sleeperWinAltText(fixture.data, t, ctx)
        : resultsAltText(fixture.data, t, ctx);
    cases.push({ name: `poster.${name}`, alt });
  }
  for (const [name, data] of Object.entries(DEADLINE_FIXTURES)) {
    cases.push({ name: `deadline.${name}`, alt: deadlineAltText(data, t, ctx) });
  }
  for (const name of Object.keys(HEADLINE_FIXTURES) as (keyof typeof HEADLINE_FIXTURES)[]) {
    cases.push({ name: `headline.${name}`, alt: headlineAlt(name, t) });
  }
  // The share image's alt text is its office's run-against alt text (07a section 10.2).
  cases.push({ name: 'share.share', alt: runAgainstAltText(SHARE_FIXTURES.share.data, t, ctx) });
  return cases;
}

describe('alt text in two locales', () => {
  it('alt text in two locales', () => {
    const english = altCases(tEn);
    const pseudo = altCases(tPseudo);
    // Fourteen feed canvases, seven posters, five deadlines, nine headline cards and the share image.
    expect(english).toHaveLength(38);
    expect(pseudo.map((entry) => entry.name)).toEqual(english.map((entry) => entry.name));
    english.forEach((entry, index) => {
      const other = pseudo[index];
      if (other === undefined) {
        throw new Error(`${entry.name} has no pseudo-locale alt text`);
      }
      expectAltGolden(entry.name, 'en', entry.alt);
      expectAltGolden(entry.name, 'pseudo', other.alt);
      // Every sentence is the catalog's: the pseudo-locale reads as English with its marks removed.
      expect(other.alt, entry.name).not.toBe(entry.alt);
      expect(other.alt.replace(/[[\]~]/g, ''), entry.name).toBe(entry.alt);
    });
  });
});
