import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { revealRowLevel, revealSummaryProps } from './present-reveal';

// The typed t accepts catalog keys only; the presenters pass each key as a plain string.
const t = createI18n().t as unknown as TFunction;

/** The closing line as a person reads it: the sentence without the tags around its figures. */
function sentence(exactDistrictCount: number, officeCount: number): string {
  const { i18nKey, values } = revealSummaryProps({ exactDistrictCount, officeCount }, 'en');
  return t(i18nKey, values).replaceAll(/<\/?n>/g, '');
}

describe('revealSummaryProps', () => {
  it("the summary's four forms", () => {
    expect(sentence(14, 38)).toBe('You live in 14 districts with 38\u00a0elected\u00a0offices.');
    expect(sentence(1, 1)).toBe('You live in 1 district with 1\u00a0elected\u00a0office.');
    expect(sentence(1, 38)).toBe('You live in 1 district with 38\u00a0elected\u00a0offices.');
    expect(sentence(14, 1)).toBe('You live in 14 districts with 1\u00a0elected\u00a0office.');
  });

  it('counts the districts and takes its sentence from the offices', () => {
    expect(revealSummaryProps({ exactDistrictCount: 14, officeCount: 1 }, 'en')).toEqual({
      i18nKey: 'onboarding:reveal.summaryOneOffice',
      values: { count: 14, offices: 1 },
    });
    expect(revealSummaryProps({ exactDistrictCount: 1, officeCount: 38 }, 'en')).toEqual({
      i18nKey: 'onboarding:reveal.summaryManyOffices',
      values: { count: 1, offices: 38 },
    });
    // No office is many offices in English.
    expect(revealSummaryProps({ exactDistrictCount: 3, officeCount: 0 }, 'en').i18nKey).toBe(
      'onboarding:reveal.summaryManyOffices',
    );
  });

  it('keeps the tags around both figures', () => {
    const { i18nKey, values } = revealSummaryProps(
      { exactDistrictCount: 14, officeCount: 38 },
      'en',
    );
    expect(t(i18nKey, values)).toBe(
      'You live in <n>14</n> districts with <n>38</n>\u00a0elected\u00a0offices.',
    );
  });
});

describe('revealRowLevel', () => {
  it('level names', () => {
    expect(revealRowLevel('special', t)).toBe('Special district');
    expect(revealRowLevel('federal', t)).toBe('Federal');
    expect(revealRowLevel('local', t)).toBe('Local');
    expect(revealRowLevel('county', t)).toBe('County');
    expect(revealRowLevel('state', t)).toBe('State');
  });
});
