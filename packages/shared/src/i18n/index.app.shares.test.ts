import { expect, it } from 'vitest';

import { createI18n, loadShareCatalogs } from './index.app.ts';

it('joins the words of shared things to the instances made before they load and after', async () => {
  const before = createI18n();
  expect(before.exists('share:done')).toBe(false);
  expect(before.exists('cards:sharedCard.gone')).toBe(false);
  // What stands on a page before anything is shared is there from the start.
  expect(before.t('share:button')).toBe('Share');
  await loadShareCatalogs();
  for (const { t } of [before, createI18n()]) {
    expect(t('share:done')).toBe('Shared with your followers');
    expect(t('cards:sharedCard.gone')).toBe('No longer in the public record we hold.');
    expect(t('share:button')).toBe('Share');
    expect(t('cards:repost.one', { name: 'A. Person' })).toContain('A. Person');
  }
});
