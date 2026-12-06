import { describe, expect, it } from 'vitest';
import type { TFunction } from '../i18n/format/t-function.ts';
import { createI18n } from '../i18n/index.ts';
import { PublicPageMetaSchema } from '../schemas/web.ts';
import { committeePageMeta, methodPageMeta, recordPageMeta } from './page-meta.ts';

const ORIGIN = 'https://example.org';
const t = createI18n({ lng: 'en', appName: 'Fixture App' }).getFixedT('en') as unknown as TFunction;

describe('the record page heads', () => {
  it('recordPageMeta: the person name, the plain description, indexed, no image', () => {
    const meta = recordPageMeta(
      { name: 'Fixture Person', path: '/c/fixture-person/funding' },
      t,
      ORIGIN,
    );
    expect(meta).toEqual({
      title: 'Fixture Person: Record | Fixture App',
      description: 'Record',
      canonicalUrl: 'https://example.org/c/fixture-person/funding',
      robots: 'index',
      ogType: 'website',
      image: null,
      twitterCard: 'summary',
      appleItunesApp: null,
      locale: 'en_US',
    });
    expect(PublicPageMetaSchema.parse(meta)).toEqual(meta);
  });

  it('committeePageMeta: the committee name and the plain description', () => {
    const meta = committeePageMeta(
      { name: 'Fixture PAC', path: '/committees/C99999901' },
      t,
      ORIGIN,
    );
    expect(meta.title).toBe('Fixture PAC: Committee | Fixture App');
    expect(meta.description).toBe('Committee');
    expect(meta.canonicalUrl).toBe('https://example.org/committees/C99999901');
    expect(meta.robots).toBe('index');
    expect(meta.image).toBeNull();
    expect(meta.twitterCard).toBe('summary');
    expect(meta.appleItunesApp).toBeNull();
  });

  it('methodPageMeta: how we count and corrections', () => {
    const count = methodPageMeta({ page: 'how_we_count', path: '/how-we-count' }, t, ORIGIN);
    expect(count.title).toBe('How we count | Fixture App');
    expect(count.description).toBe(
      'How votes and committee money are shown, and what is not shown.',
    );
    expect(count.canonicalUrl).toBe('https://example.org/how-we-count');
    const corrections = methodPageMeta({ page: 'corrections', path: '/corrections' }, t, ORIGIN);
    expect(corrections.title).toBe('Corrections | Fixture App');
    expect(corrections.description).toBe('Label changes and corrections in force.');
    expect(corrections.canonicalUrl).toBe('https://example.org/corrections');
    for (const meta of [count, corrections]) {
      expect(meta.robots).toBe('index');
      expect(meta.image).toBeNull();
      expect(meta.twitterCard).toBe('summary');
    }
  });

  it('a name is taken as text, never as markup or a key', () => {
    const meta = recordPageMeta({ name: '<b>{{appName}}</b>', path: '/c/x/funding' }, t, ORIGIN);
    expect(meta.title).toBe('<b>{{appName}}</b>: Record | Fixture App');
  });
});
