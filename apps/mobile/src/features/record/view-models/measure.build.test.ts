import { describe, expect, it, vi } from 'vitest';

import { isMeasureSlug, measureFocus, measurePath } from './measure.build';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

describe('isMeasureSlug', () => {
  it('takes a slug E-REC-03 would look up', () => {
    expect(isMeasureSlug('zz-2025-zz-101-0a1b2c3d')).toBe(true);
    expect(isMeasureSlug('hr6500')).toBe(true);
    expect(isMeasureSlug('a'.repeat(160))).toBe(true);
  });

  it('refuses a 161-character slug, upper case and a trailing hyphen', () => {
    expect(isMeasureSlug('a'.repeat(161))).toBe(false);
    expect(isMeasureSlug('ZZ-2025-zz-101')).toBe(false);
    expect(isMeasureSlug('zz-2025-zz-101-')).toBe(false);
    expect(isMeasureSlug('-zz')).toBe(false);
    expect(isMeasureSlug('zz--101')).toBe(false);
    expect(isMeasureSlug('')).toBe(false);
    expect(isMeasureSlug('zz 101')).toBe(false);
  });
});

describe('measureFocus', () => {
  it('lands on the labels only for label=1', () => {
    expect(measureFocus({ label: '1' })).toEqual({ param: 'label', value: '1' });
    expect(measureFocus({ label: ['1'] })).toEqual({ param: 'label', value: '1' });
    expect(measureFocus({ label: 'yes' })).toBeNull();
    expect(measureFocus({})).toBeNull();
  });
});

describe('measurePath', () => {
  it('is the page of the slug', () => {
    expect(measurePath('zz-2025-zz-101-0a1b2c3d')).toBe('/measures/zz-2025-zz-101-0a1b2c3d');
  });
});
