import { expect, it } from 'vitest';

import { createI18n, loadOfficePageWords } from './index.app.ts';

it("joins the words of the office page's parts to the instances made before they load and after", async () => {
  const before = createI18n();
  expect(before.exists('office:noDate.town.line')).toBe(false);
  expect(before.exists('office:actionCard.lastDay')).toBe(false);
  // What a card, a row or the page's frame says is there from the start.
  expect(before.exists('office:run.nextStep')).toBe(true);
  expect(before.exists('office:section.holders')).toBe(true);
  await loadOfficePageWords();
  for (const { t, exists } of [before, createI18n()]) {
    expect(t('office:noDate.town.line')).toBe('The town sets its own election day');
    expect(t('office:actionCard.lastDay')).toBe('Last day');
    expect(exists('office:section.holders')).toBe(true);
  }
});
