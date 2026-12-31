import { describe, expect, it } from 'vitest';
import { BRAND } from '../brand.ts';
import { ERROR_STATUSES } from '../errors.ts';
import type { ErrorCode } from '../errors.ts';
import { NAMESPACES, RESOURCES, createI18n, formatDate, formatShare } from './index.ts';
import { RESOURCES as APP_RESOURCES } from './index.app.ts';
import type { TFunction } from './index.ts';

// Held in constants so the catalog check does not read them as catalog keys.
const PLURAL_NAMESPACE = 'pluralFixture';
const PLURAL_KEY = 'item';
const NOT_RESOLVED = 'fixture key not resolved';

describe('the words only the server writes', () => {
  it('join the catalogs of the full root, beside the words of the same group', () => {
    const { t } = createI18n();
    expect(t('notifications:resultCertified.single', { date: 'Nov 3' })).toBe(
      'The results of the Nov 3 election are certified.',
    );
    expect(t('notifications:holderChanged.row', { person: 'A. Person' })).toBe(
      'A. Person is new in office.',
    );
    expect(t('common:legalPages.footerPrivacy')).toBe('Privacy policy');
  });

  it('stay out of the app, which holds every other word of the four catalogs', () => {
    expect(Object.keys(APP_RESOURCES.en.notifications)).not.toContain('opsAlert');
    expect(Object.keys(APP_RESOURCES.en.notifications.resultCertified)).not.toContain('single');
    expect(Object.keys(APP_RESOURCES.en.common)).not.toContain('legalPages');
    for (const namespace of ['common', 'notifications', 'office', 'profile'] as const) {
      expect(RESOURCES.en[namespace]).toMatchObject(APP_RESOURCES.en[namespace]);
    }
  });
});

describe('createI18n', () => {
  it('resolves the fixed phrases', () => {
    const { t } = createI18n();
    expect(t('notKnownYet')).toBe('not known yet');
    expect(t('about')).toBe('about');
    expect(t('aboutValue', { value: '12' })).toBe('about 12');
  });

  it('has a key for every error code', () => {
    const { t } = createI18n();
    const codes = Object.keys(ERROR_STATUSES) as ErrorCode[]; // the keys of an as-const object
    for (const code of codes) {
      const key = `errors:${code}` as const;
      // `errors:handle_change_too_soon` interpolates a date, so the typed `t` needs it for this union of keys.
      const text = t(key, { date: '2027-01-15' });
      expect(typeof text).toBe('string');
      expect(text).not.toBe(key);
      expect(text).not.toBe(code);
      expect(text.length).toBeGreaterThan(0);
    }
  });

  it('has the text of a failure that has no code', () => {
    const { t } = createI18n();
    expect(t('errors:generic')).toBe('Something went wrong. Try again.');
    // It blames no side: a failed request may never have reached the server.
    expect(t('errors:generic')).not.toBe(t('errors:internal'));
    expect(Object.keys(ERROR_STATUSES)).not.toContain('generic');
  });

  it('says of nobody that they withdrew', () => {
    // A list tells who is no longer on it, not why.
    expect(JSON.stringify(RESOURCES)).not.toMatch(/withdrew/iu);
    const { t } = createI18n();
    expect([
      t('common:candidacy.withdrawn'),
      t('profile:status.withdrawn'),
      t('profile:timeline.status.withdrawn'),
    ]).toEqual(Array(3).fill('No longer running'));
  });

  it("defaults appName to the brand's display name", () => {
    expect(createI18n().services.interpolator.interpolate('{{appName}}', {}, 'en', {})).toBe(
      BRAND.displayName,
    );
    expect(
      createI18n({ appName: 'Fixture App' }).services.interpolator.interpolate(
        '{{appName}}',
        {},
        'en',
        {},
      ),
    ).toBe('Fixture App');
  });

  it('plural keys resolve the same everywhere', () => {
    const instance = createI18n();
    instance.addResourceBundle('en', PLURAL_NAMESPACE, {
      [`${PLURAL_KEY}_one`]: '{{count}} item',
      [`${PLURAL_KEY}_other`]: '{{count}} items',
    });
    // A key outside the typed catalogs is accepted only with a default value, which shows if the
    // fixture key failed to resolve.
    const key: string = `${PLURAL_NAMESPACE}:${PLURAL_KEY}`;
    const results = [0, 1, 2].map((count) => instance.t(key, NOT_RESOLVED, { count }));
    expect(results).toEqual(['0 items', '1 item', '2 items']);
  });

  it('is ready on the line after it is created, in English', () => {
    const instance = createI18n();
    expect(instance.isInitialized).toBe(true);
    expect(instance.language).toBe('en');
    expect([...NAMESPACES]).toEqual(Object.keys(RESOURCES.en));
  });
});

/** `[{{value, <format>}}]` interpolated with the instance's formatters; the catalogs are not touched. */
function formatted(format: string, value: unknown): string {
  return createI18n().services.interpolator.interpolate(
    `[{{value, ${format}}}]`,
    { value },
    'en',
    {},
  );
}

describe('the money, date, cycle, percent and share formatters', () => {
  it('money formats integer cents', () => {
    expect(formatted('money', 1_000_000)).toBe('[$10,000]');
    expect(formatted('money', 3750)).toBe('[$37.50]');
  });

  it('date formats a calendar date as formatDate does', () => {
    expect(formatted('date', '2026-11-27')).toBe(`[${formatDate('2026-11-27', 'en', 'weekday')}]`);
    expect(formatted('date', '2026-11-27')).toBe('[Friday, November 27, 2026]');
  });

  it('cycle formats the two-year period', () => {
    expect(formatted('cycle', 2026)).toBe('[2025-26]');
  });

  it('percent formats basis points with one decimal place', () => {
    expect(formatted('percent', 2660)).toBe('[26.6%]');
    expect(formatted('percent', 500)).toBe('[5.0%]');
    expect(formatted('percent', 2665)).toBe('[26.7%]');
    expect(formatted('percent', 1)).toBe('[0.0%]');
  });

  it('share formats basis points as percent does, without the decimal place of a whole one', () => {
    expect(formatted('share', 2500)).toBe('[25%]');
    expect(formatted('share', 2502)).toBe('[25%]');
    expect(formatted('share', 2660)).toBe('[26.6%]');
    expect(formatted('share', 0)).toBe('[0%]');
    expect(formatted('share', 10_000)).toBe('[100%]');
  });

  it('a share above none never reads 0%, and one below all never reads 100%', () => {
    for (const basisPoints of [1, 4]) {
      expect(formatted('share', basisPoints)).toBe('[under 0.1%]');
    }
    expect(formatted('share', 5)).toBe('[0.1%]');
    for (const basisPoints of [9_995, 9_999]) {
      expect(formatted('share', basisPoints)).toBe('[99.9%]');
    }
    const t = createI18n().getFixedT('en') as unknown as TFunction;
    expect(formatShare(4, 'en', t, 'start')).toBe('Under 0.1%');
    expect(formatShare(4, 'en', t)).toBe('under 0.1%');
    expect(formatShare(9_996, 'en', t, 'start')).toBe('99.9%');
  });

  it('each returns the empty string for null or a value of the wrong type', () => {
    for (const format of ['money', 'date', 'cycle', 'percent', 'share']) {
      expect(formatted(format, null)).toBe('[]');
      expect(formatted(format, { a: 1 })).toBe('[]');
    }
    expect(formatted('money', 12.5)).toBe('[]');
    expect(formatted('money', '1000')).toBe('[]');
    expect(formatted('date', '2026-02-30')).toBe('[]');
    expect(formatted('date', 20261127)).toBe('[]');
    expect(formatted('cycle', 2025)).toBe('[]');
    expect(formatted('percent', '2660')).toBe('[]');
    expect(formatted('share', '2660')).toBe('[]');
  });
});

describe('the record catalogs in a second language', () => {
  it('Spanish falls back to English for funding, method and record', () => {
    const instance = createI18n({ lng: 'es' });
    expect(instance.language).toBe('es');
    expect(instance.t('funding:ui.section.title')).toBe('Funding');
    expect(instance.t('method:title')).toBe('How we count');
    expect(instance.t('record:ui.section.title')).toBe('Record');
  });
});
