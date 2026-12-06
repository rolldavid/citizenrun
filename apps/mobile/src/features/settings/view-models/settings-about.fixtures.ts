import { SOURCE_CREDITS } from '@citizenrun/shared';

import { noop } from '@/lib/view-models/__fixtures__/common';

import type { SettingsAboutViewModel } from './settings-about.types';

export const aboutM1 = {
  appVersion: '1.0.0',
  sources: [],
  links: [
    { id: 'privacy', url: 'https://example.test/privacy' },
    { id: 'terms', url: 'https://example.test/terms' },
    { id: 'contentPolicy', url: 'https://example.test/content-policy' },
  ],
  onOpen: noop,
} satisfies SettingsAboutViewModel;

export const aboutSources = {
  ...aboutM1,
  sources: SOURCE_CREDITS,
} satisfies SettingsAboutViewModel;

export const aboutMethodRows = {
  ...aboutSources,
  links: [
    ...aboutSources.links,
    { id: 'howWeCount', url: '/how-we-count' },
    { id: 'corrections', url: '/corrections' },
  ],
} satisfies SettingsAboutViewModel;
