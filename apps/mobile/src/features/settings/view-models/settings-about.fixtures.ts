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

/** The nine server pages in the footer order (L-legal-docs) and the notices, as the web builds them (origin ''). */
export const aboutM9 = {
  ...aboutM1,
  sources: SOURCE_CREDITS,
  links: [
    { id: 'privacy', url: '/privacy' },
    { id: 'terms', url: '/terms' },
    { id: 'contentPolicy', url: '/content-policy' },
    { id: 'childSafety', url: '/child-safety' },
    { id: 'deleteAccount', url: '/delete-account' },
    { id: 'dmca', url: '/dmca' },
    { id: 'support', url: '/support' },
    { id: 'reportIntimateImage', url: '/report-intimate-image' },
    { id: 'credits', url: '/credits' },
    { id: 'notices', url: '/notices.txt' },
  ],
} satisfies SettingsAboutViewModel;
