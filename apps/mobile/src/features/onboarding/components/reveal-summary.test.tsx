import { createI18n } from '@citizenrun/shared';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { REVEAL_SUMMARY_TEST_ID, RevealSummary } from './reveal-summary';

/** The closing line as it is read on a device of `language`. */
async function lineIn(language: string, officeCount: number): Promise<string | null> {
  const i18n = createI18n();
  await i18n.changeLanguage(language);
  renderWithProviders(
    <RevealSummary districtCount={3} officeCount={officeCount} hidden={false} />,
    { i18n },
  );
  return screen.getByTestId(REVEAL_SUMMARY_TEST_ID).textContent;
}

describe('RevealSummary', () => {
  // Japanese has no singular and French counts none as one; the English sentence follows neither.
  it.each(['en', 'ja', 'fr'])('one office on a device in %s', async (language) => {
    expect(await lineIn(language, 1)).toBe(
      'You live in 3 districts with 1\u00a0elected\u00a0office.',
    );
  });

  it.each(['en', 'ja', 'fr'])('no office on a device in %s', async (language) => {
    expect(await lineIn(language, 0)).toBe(
      'You live in 3 districts with 0\u00a0elected\u00a0offices.',
    );
  });
});
