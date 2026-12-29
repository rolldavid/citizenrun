import { expect, it } from 'vitest';

import { createI18n, loadCalendarWords } from './index.app.ts';

it("joins the words of the phone's calendar to the instances made before they load and after", async () => {
  const before = createI18n();
  expect(before.exists('common:device.calendar.stays')).toBe(false);
  // The button stands before anything was added.
  expect(before.t('common:device.calendar.add')).toBe('Add to calendar');
  await loadCalendarWords();
  for (const { t } of [before, createI18n()]) {
    expect(t('common:device.calendar.stays')).toBe(
      'Dates you added stay in your calendar. Delete them there.',
    );
    expect(t('common:device.calendar.add')).toBe('Add to calendar');
  }
});
