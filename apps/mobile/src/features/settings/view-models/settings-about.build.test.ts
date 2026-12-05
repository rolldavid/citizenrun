import { describe, expect, it } from 'vitest';

import { aboutLinks } from './settings-about.build';
import type { SettingsAboutViewModel } from './settings-about.types';

const BASE: SettingsAboutViewModel['links'] = [
  { id: 'privacy', url: 'https://example.test/privacy' },
  { id: 'terms', url: 'https://example.test/terms' },
  { id: 'contentPolicy', url: 'https://example.test/content-policy' },
];

describe('aboutLinks', () => {
  it('rows only on 200', () => {
    expect(aboutLinks(BASE, 'success')).toEqual([
      ...BASE,
      { id: 'howWeCount', url: '/how-we-count' },
      { id: 'corrections', url: '/corrections' },
    ]);
    // A 404 (both switches off) and a network failure are both a failed probe; loading is pending.
    expect(aboutLinks(BASE, 'error')).toEqual(BASE);
    expect(aboutLinks(BASE, 'pending')).toEqual(BASE);
  });
});
