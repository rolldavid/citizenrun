import { describe, expect, it } from 'vitest';
import type { TFunction } from '../i18n/format/t-function.ts';
import { createI18n } from '../i18n/index.ts';
import { PublicPageMetaSchema } from '../schemas/web.ts';
import {
  committeePageMeta,
  measurePageMeta,
  methodPageMeta,
  personRecordLine,
  recordPageMeta,
  topicRecordLine,
} from './page-meta.ts';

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

  it('recordPageMeta on a record page: the record line as the description', () => {
    const one = recordPageMeta(
      {
        name: 'Fixture Person',
        path: '/c/fixture-person/record',
        line: personRecordLine({ count: 1 }, t),
      },
      t,
      ORIGIN,
    );
    expect(one.title).toBe('Fixture Person: Record | Fixture App');
    expect(one.description).toBe('1 recorded vote.');
    expect(one.canonicalUrl).toBe('https://example.org/c/fixture-person/record');
    expect(personRecordLine({ count: 1200 }, t)).toBe('1200 recorded votes.');
    const topic = recordPageMeta(
      {
        name: 'Fixture Person',
        path: '/c/fixture-person/record/housing',
        line: topicRecordLine({ count: 7, topic: 'Fixture housing topic' }, t),
      },
      t,
      ORIGIN,
    );
    expect(topic.description).toBe('7 recorded votes on Fixture housing topic.');
    expect(topicRecordLine({ count: 1, topic: 'Fixture topic' }, t)).toBe(
      '1 recorded vote on Fixture topic.',
    );
    const plain = recordPageMeta(
      { name: 'Fixture Person', path: '/c/fixture-person/record', line: null },
      t,
      ORIGIN,
    );
    expect(plain.description).toBe('Record');
    for (const meta of [one, topic, plain]) {
      expect(meta.robots).toBe('index');
      expect(meta.image).toBeNull();
      expect(PublicPageMetaSchema.parse(meta)).toEqual(meta);
    }
  });

  it('measurePageMeta: the identifier, the measure line or the plain word, indexed, no image', () => {
    const meta = measurePageMeta(
      {
        identifier: 'H.R. 6500',
        path: '/measures/hr-6500-119',
        title: 'Fixture Housing Act',
        votedOn: '2025-03-10',
      },
      t,
      ORIGIN,
    );
    expect(meta).toEqual({
      title: 'H.R. 6500: Measure | Fixture App',
      description: 'H.R. 6500: Fixture Housing Act. Voted March 10, 2025.',
      canonicalUrl: 'https://example.org/measures/hr-6500-119',
      robots: 'index',
      ogType: 'website',
      image: null,
      twitterCard: 'summary',
      appleItunesApp: null,
      locale: 'en_US',
    });
    expect(PublicPageMetaSchema.parse(meta)).toEqual(meta);
    // No vote date or no title: the plain word.
    const plain = measurePageMeta(
      { identifier: 'H.R. 6500', path: '/measures/hr-6500-119', title: 'Fixture', votedOn: null },
      t,
      ORIGIN,
    );
    expect(plain.description).toBe('Measure');
    expect(
      measurePageMeta({ identifier: 'S. 1', path: '/measures/s-1' }, t, ORIGIN).description,
    ).toBe('Measure');
    expect(plain.robots).not.toBe('noindex');
    expect(plain.image).toBeNull();
  });

  it('an identifier and a title are taken as text', () => {
    const meta = measurePageMeta(
      {
        identifier: '<i>{{appName}}</i>',
        path: '/measures/x',
        title: '{{name}}',
        votedOn: '2025-01-02',
      },
      t,
      ORIGIN,
    );
    expect(meta.title).toBe('<i>{{appName}}</i>: Measure | Fixture App');
    expect(meta.description).toBe('<i>{{appName}}</i>: {{name}}. Voted January 2, 2025.');
  });
});
