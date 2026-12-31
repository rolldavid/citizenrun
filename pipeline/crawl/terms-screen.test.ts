import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { findTermsLink, noteTermsProse, screenTerms } from './terms-screen.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'change');
const fixture = (file: string): string => readFileSync(join(FIXTURES, file), 'utf8');
const HOME = 'https://www.zz-fixture.example.test/';

describe('screenTerms', () => {
  it('a prohibition holds when hold is enabled (default) and records only a note when hold is false', () => {
    expect(screenTerms('Automated scraping of this site is prohibited.')).toEqual({
      held: true,
      sentence: 'Automated scraping of this site is prohibited.',
    });
    expect(screenTerms('Automated scraping of this site is prohibited.', { hold: false })).toEqual({
      held: false,
      sentence: 'Automated scraping of this site is prohibited.',
    });
    expect(noteTermsProse('Automated scraping of this site is prohibited.')).toEqual({
      held: false,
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

  it('prefers explicit legal anchor words over path-only matches and skips rate sheets, rule books, and /policies/ files', () => {
    const html = '<main><a href="/zz-a">Privacy</a> <a href="/zz-legal-notices">Notices</a></main>';
    expect(findTermsLink(html, HOME)).toBe('https://www.zz-fixture.example.test/zz-a');
    expect(findTermsLink('<a href="/zz-p">Site Privacy</a>', HOME)).toBe(
      'https://www.zz-fixture.example.test/zz-p',
    );
    expect(findTermsLink('<a href="/legal">Legal Notice</a>', HOME)).toBe(
      'https://www.zz-fixture.example.test/legal',
    );
    expect(findTermsLink('<a href="/copy">Copyright</a>', HOME)).toBe(
      'https://www.zz-fixture.example.test/copy',
    );
    expect(findTermsLink('<a href="/t">Terms and Conditions</a>', HOME)).toBe(
      'https://www.zz-fixture.example.test/t',
    );

    // Rate sheets, fee schedules, board rule books, and generic /policies/ links must never stop a unit.
    expect(
      findTermsLink(
        '<main><a href="/policies/amenity-rate-sheet.pdf">Amenity Rates</a><a href="/board-policies">Board Policies</a><a href="/documents/policies/rules.pdf">Rule Book</a><a href="/fees">Fee Schedule</a><a href="/council/terms-of-office">Council Terms of Office</a></main>',
        HOME,
      ),
    ).toBeNull();

    // Prefer a legal page on the same host over a subdomain when both exist.
    expect(
      findTermsLink(
        '<main><a href="https://legal.zz-fixture.example.test/terms">Terms of Use</a><a href="/terms-of-use">Terms of Use</a></main>',
        HOME,
      ),
    ).toBe('https://www.zz-fixture.example.test/terms-of-use');
  });

  it('gives null when the page has no terms link', () => {
    const html = '<main><a href="/zz-contact">Contact</a></main>';
    expect(findTermsLink(html, HOME)).toBeNull();
  });
});
