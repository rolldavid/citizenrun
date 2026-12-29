import { expect, it } from 'vitest';

import { createI18n, loadMessageCatalogs } from './index.app.ts';

it('joins the words of an open thread to the instances made before they load and after', async () => {
  const before = createI18n();
  expect(before.exists('messages:composer.placeholder')).toBe(false);
  expect(before.exists('messages:emoji.open')).toBe(false);
  expect(before.exists('messages:bubble.failed')).toBe(false);
  // What stands in the list of conversations is there from the start.
  const title = before.t('messages:title');
  expect(before.exists('messages:title')).toBe(true);
  await loadMessageCatalogs();
  for (const { t } of [before, createI18n()]) {
    expect(t('messages:composer.placeholder')).toBe('Message');
    expect(t('messages:emoji.open')).toBe('Emojis');
    expect(t('messages:attachment.send')).toBe('Send attachment');
    expect(t('messages:bubble.failed')).toBe('Not sent.');
    expect(t('messages:title')).toBe(title);
  }
});
