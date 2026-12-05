import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { findTermsLink, screenTerms } from './terms-screen.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'change');
const fixture = (file: string): string => readFileSync(join(FIXTURES, file), 'utf8');
const HOME = 'https://www.zz-fixture.example.test/';

describe('screenTerms', () => {
  it('a prohibition holds the host', () => {
    expect(screenTerms('Automated scraping of this site is prohibited.')).toEqual({
      held: true,
      sentence: 'Automated scraping of this site is prohibited.',
    });
  });

  it('a mention without prohibition does not', () => {
    expect(screenTerms('Our site uses automated tools to improve service.')).toEqual({
      held: false,
      sentence: null,
    });
  });

  it('gives the sentence that holds the words, not the whole page', () => {
    const text = extractHtmlText(fixture('zz-terms-prohibits.html'));
    expect(screenTerms(text)).toEqual({
      held: true,
      sentence: 'Automated scraping of this site is prohibited.',
    });
  });

  it('holds for each prohibition phrase and for plural automation words', () => {
    for (const sentence of [
      'You may not use a crawler on these pages.',
      'Robots and spiders must not be used.',
      'Harvesting addresses is not permitted.',
      'Use of scrapers or crawl tools is forbidden.',
      'The town prohibits automated access.',
    ]) {
      expect(screenTerms(sentence).held).toBe(true);
    }
  });

  it('a prohibition more than 120 characters from an automation word does not hold', () => {
    const far = `Automated alerts are offered. ${'x'.repeat(120)} Smoking is prohibited.`;
    expect(screenTerms(far).held).toBe(false);
    const near = `Automated alerts are offered. ${'x'.repeat(60)} Smoking is prohibited.`;
    expect(screenTerms(near).held).toBe(true);
  });

  it('a word inside another word does not count', () => {
    expect(screenTerms('Microbots and robotics are prohibitive topics.').held).toBe(false);
  });

  it('an empty text does not hold', () => {
    expect(screenTerms('')).toEqual({ held: false, sentence: null });
  });
});

describe('findTermsLink', () => {
  it('prefers the terms link among the site links, on the same domain only', () => {
    expect(findTermsLink(fixture('zz-home-terms.html'), HOME)).toBe(
      'https://www.zz-fixture.example.test/zz-site/terms-of-use',
    );
  });

  it('falls back to the other policy pages by anchor or path', () => {
    const html = '<main><a href="/zz-a">Privacy</a> <a href="/zz-legal-notices">Notices</a></main>';
    expect(findTermsLink(html, HOME)).toBe('https://www.zz-fixture.example.test/zz-legal-notices');
    expect(findTermsLink('<a href="/zz-p">Site Privacy</a>', HOME)).toBe(
      'https://www.zz-fixture.example.test/zz-p',
    );
  });

  it('gives null when the page has no terms link', () => {
    const html = '<main><a href="/zz-contact">Contact</a></main>';
    expect(findTermsLink(html, HOME)).toBeNull();
  });
});
