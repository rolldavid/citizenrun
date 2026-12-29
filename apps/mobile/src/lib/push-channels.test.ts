import { describe, expect, it, vi } from 'vitest';

import { getI18n } from './i18n';
import { pushChannelNames } from './push-channels';

// The app's own i18n instance, with the device libraries it reads at start answered by fixtures.
vi.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'en' }] }));
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

describe('pushChannelNames', () => {
  it("the five names are the catalog's", () => {
    const names = pushChannelNames(getI18n().t);
    expect(names).toEqual({
      social: 'Followers and offers of help',
      messages: 'Chats and groups',
      civic: 'Offices and candidates',
      deadlines: 'Filing deadlines',
      account: 'Your account',
    });
    expect(Object.keys(names)).not.toContain('admin');
  });
});
