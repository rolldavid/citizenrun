import { readFileSync } from 'node:fs';
import path from 'node:path';

import { BRAND, SOURCE_CREDITS, brandVariant } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { STORE_SHOTS } from './shots.ts';
import {
  STORE_LIMITS,
  govSourceDomain,
  govSourceUrls,
  loadStoreCopy,
  renderStoreCopy,
} from './src/copy.ts';
import type { StoreCopy } from './src/copy.ts';

const APP_NAME = brandVariant('production').displayName;
const VARIANT_NAMES = Object.values(BRAND.variants).map((variant) => variant.displayName);
const GOV_SOURCES = govSourceUrls(SOURCE_CREDITS);
const NOT_AFFILIATED =
  'This app is not affiliated with and does not represent any government or political entity.';

const RAW_TEXT = readFileSync(path.join(import.meta.dirname, 'copy.en.json'), 'utf8');
const RAW = loadStoreCopy('en');
const RENDERED = renderStoreCopy(RAW, { appName: APP_NAME, govSources: GOV_SOURCES });

/** Every value of a copy, each with the field it came from. */
function valuesOf(copy: StoreCopy): { field: string; text: string }[] {
  return Object.entries(copy).flatMap(([group, fields]) =>
    Object.entries(fields).map(([key, text]) => ({ field: `${group}.${key}`, text })),
  );
}

const EVERY_VALUE = [...valuesOf(RAW), ...valuesOf(RENDERED)];

/** A word or phrase standing on its own, in any case: no letter touches either end. */
function wholeWord(word: string): RegExp {
  const escaped = word.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
  return new RegExp(`(?<![A-Za-z])${escaped}(?![A-Za-z])`, 'i');
}

// The interface's words to avoid.
const WORDS_TO_AVOID = [
  'oops',
  'whoops',
  'uh-oh',
  'simply',
  'just',
  'easily',
  'unlock',
  'supercharge',
  'empower',
  'journey',
  'seamless',
  'leverage',
  'utilize',
  'approximately',
  'est.',
  'circa',
  'N/A',
  'TBD',
  'submit',
  'click here',
];

describe('the store listing copy', () => {
  it('Apple fields fit their limits', () => {
    const { appStore } = RENDERED;
    const limits = STORE_LIMITS.appStore;
    expect(appStore.name.length).toBeGreaterThanOrEqual(2);
    expect(appStore.name.length).toBeLessThanOrEqual(limits.name);
    expect(appStore.subtitle.length).toBeLessThanOrEqual(limits.subtitle);
    expect(appStore.promotionalText.length).toBeLessThanOrEqual(limits.promotionalText);
    expect(appStore.description.length).toBeLessThanOrEqual(limits.description);
    expect(Buffer.byteLength(appStore.keywords, 'utf8')).toBeLessThanOrEqual(limits.keywordsBytes);
  });

  it('Google Play fields fit their limits', () => {
    const { googlePlay } = RENDERED;
    const limits = STORE_LIMITS.googlePlay;
    expect(googlePlay.title.length).toBeLessThanOrEqual(limits.title);
    expect(googlePlay.shortDescription.length).toBeLessThanOrEqual(limits.shortDescription);
    expect(googlePlay.fullDescription.length).toBeLessThanOrEqual(limits.fullDescription);
  });

  it('the name comes from the brand module', () => {
    for (const name of VARIANT_NAMES) {
      expect(RAW_TEXT.toLowerCase(), name).not.toContain(name.toLowerCase());
    }
    expect(RAW.appStore.name).toBe('{{appName}}');
    expect(RAW.googlePlay.title).toBe('{{appName}}');
    expect(RENDERED.appStore.name).toBe(APP_NAME);
    expect(RENDERED.googlePlay.title).toBe(APP_NAME);
    // One word, in exactly this case, wherever it is written.
    const anyCase = new RegExp(APP_NAME, 'gi');
    let mentions = 0;
    for (const { field, text } of valuesOf(RENDERED)) {
      for (const match of text.matchAll(anyCase)) {
        mentions += 1;
        expect(match[0], field).toBe(APP_NAME);
      }
    }
    expect(mentions).toBeGreaterThan(2);
  });

  it('no express-advocacy word', () => {
    for (const { field, text } of EVERY_VALUE) {
      expect(text, field).not.toMatch(/\b(vote for|vote against|elect|defeat)\b/i);
    }
  });

  it('the Play description lists every .gov source and the non-affiliation sentence', () => {
    const lines = RENDERED.googlePlay.fullDescription.split('\n');
    const heading = lines.indexOf('Sources');
    expect(heading).toBeGreaterThan(0);
    expect(GOV_SOURCES.length).toBeGreaterThan(0);
    expect(lines.slice(heading + 1, heading + 1 + GOV_SOURCES.length)).toEqual(
      GOV_SOURCES.map((url) => `- ${url}`),
    );
    // Every credit with a .gov address has its registrable .gov domain among them.
    for (const { url } of SOURCE_CREDITS) {
      const domain = url === null ? null : govSourceDomain(url);
      if (domain !== null) {
        expect(lines, url ?? '').toContain(`- ${domain}`);
      }
    }
    const after = lines.slice(heading + 1 + GOV_SOURCES.length).filter((line) => line !== '');
    expect(after).toEqual([NOT_AFFILIATED]);
    // The raw file holds the list as its placeholder alone, under the heading.
    const rawLines = RAW.googlePlay.fullDescription.split('\n');
    expect(rawLines[rawLines.indexOf('Sources') + 1]).toBe('{{govSources}}');
  });

  it('the voice of the interface', () => {
    for (const { field, text } of EVERY_VALUE) {
      expect(text, field).not.toContain('!');
      for (const word of WORDS_TO_AVOID) {
        expect(text, `${field}: ${word}`).not.toMatch(wholeWord(word));
      }
    }
  });

  it('no ranking claim in a title or short description', () => {
    const fields = [
      RENDERED.appStore.name,
      RENDERED.appStore.subtitle,
      RENDERED.googlePlay.title,
      RENDERED.googlePlay.shortDescription,
    ];
    for (const text of fields) {
      expect(text).not.toMatch(/(?<![A-Za-z])(best|#1|top|number one|free|download)(?![A-Za-z])/i);
    }
  });

  // Funding and Record start switched off, and the listing says only what a new person finds.
  it('nothing promises votes, campaign money or written summaries', () => {
    for (const { field, text } of EVERY_VALUE) {
      expect(text, field).not.toMatch(/recorded votes|campaign money|donor|funding|\bAI\b/i);
    }
  });

  it('no endorsement words', () => {
    for (const { field, text } of EVERY_VALUE) {
      expect(text, field).not.toMatch(/\b(endorse|best candidate|vote for|vote against)\b/i);
    }
  });

  it('keywords are well formed', () => {
    const { keywords } = RENDERED.appStore;
    expect(keywords).not.toMatch(/,\s/);
    expect(keywords).not.toMatch(/\s,|^\s|\s$/);
    const each = keywords.split(',');
    expect(new Set(each).size).toBe(each.length);
    const nameWords = APP_NAME.toLowerCase().split(/\s+/);
    for (const keyword of each) {
      // The App Store takes no keyword of one or two characters.
      expect(keyword.length, keyword).toBeGreaterThan(2);
      expect(keyword.toLowerCase(), keyword).not.toContain(APP_NAME.toLowerCase());
      for (const word of keyword.toLowerCase().split(/\s+/)) {
        expect(nameWords, keyword).not.toContain(word);
      }
    }
  });

  it('one title line per shot', () => {
    expect(Object.keys(RAW.shots).map((key) => `shots.${key}`)).toEqual(
      STORE_SHOTS.map((shot) => shot.titleKey),
    );
    for (const shot of STORE_SHOTS) {
      // One sentence: its only full stop is its last character.
      expect(RENDERED.shots[shot.id], shot.id).toMatch(/^[A-Z][^.!?\n]*\.$/);
    }
  });

  it('only known placeholders', () => {
    const values = { appName: APP_NAME, govSources: GOV_SOURCES };
    const withOther: StoreCopy = {
      ...RAW,
      appStore: { ...RAW.appStore, subtitle: 'A line with {{other}} in it' },
    };
    expect(() => renderStoreCopy(withOther, values)).toThrow(/\{\{other\}\}/);
    const unclosed: StoreCopy = { ...RAW, shots: { ...RAW.shots, home: 'A line with {{appName' } };
    expect(() => renderStoreCopy(unclosed, values)).toThrow(/not closed/);
    for (const { field, text } of valuesOf(RENDERED)) {
      expect(text, field).not.toMatch(/\{\{|\}\}/);
    }
  });

  it('a government source is listed once per .gov domain, in the order of the credits', () => {
    const urls = govSourceUrls([
      { url: 'https://first.alpha.gov/' },
      { url: 'https://not-government.example/' },
      { url: null },
      { url: 'https://second.beta.gov/' },
      { url: 'https://api.alpha.gov/' },
    ]);
    expect(urls).toEqual(['https://alpha.gov/', 'https://beta.gov/']);
  });

  it('the file holds exactly the listing fields', () => {
    expect(Object.keys(RAW.appStore)).toEqual([
      'name',
      'subtitle',
      'promotionalText',
      'description',
      'keywords',
    ]);
    expect(Object.keys(RAW.googlePlay)).toEqual(['title', 'shortDescription', 'fullDescription']);
  });
});
