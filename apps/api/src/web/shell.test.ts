import type { PublicPageMeta } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { closeHeadToRobots, renderPageHead } from './shell.ts';

function meta(canonicalUrl: string, imageUrl: string | null = null): PublicPageMeta {
  return {
    title: 'How we count',
    description: 'The rubric.',
    canonicalUrl,
    robots: 'index',
    ogType: 'website',
    image: imageUrl === null ? null : { url: imageUrl, width: 1200, height: 630, alt: 'A card.' },
    twitterCard: 'summary',
    appleItunesApp: null,
    locale: 'en_US',
  };
}

describe('renderPageHead', () => {
  it('takes a canonical link under a public https origin', () => {
    const head = renderPageHead(
      meta('https://example.org/how-we-count'),
      'App',
      'https://example.org',
    );
    expect(head).toContain('<link rel="canonical" href="https://example.org/how-we-count">');
  });

  it('takes a canonical link and an image under the configured local origin', () => {
    const head = renderPageHead(
      meta('http://localhost:8080/how-we-count', 'http://localhost:8080/og/how-we-count.png'),
      'App',
      'http://localhost:8080',
    );
    expect(head).toContain('<link rel="canonical" href="http://localhost:8080/how-we-count">');
    expect(head).toContain('content="http://localhost:8080/og/how-we-count.png"');
  });

  it('refuses an http link outside the configured origin', () => {
    expect(() =>
      renderPageHead(meta('http://other.example/how-we-count'), 'App', 'http://localhost:8080'),
    ).toThrow('A head URL is not a safe link');
    expect(() =>
      renderPageHead(
        meta('http://localhost:8080/how-we-count', 'http://other.example/card.png'),
        'App',
        'http://localhost:8080',
      ),
    ).toThrow('A head URL is not a safe link');
  });

  it('refuses a link whose host only begins with the origin', () => {
    expect(() =>
      renderPageHead(meta('http://localhost:8080.evil.example/x'), 'App', 'http://localhost:8080'),
    ).toThrow('A head URL is not a safe link');
  });
});

describe('closeHeadToRobots', () => {
  const NOINDEX = '<meta name="robots" content="noindex">';
  const count = (text: string, part: string): number => text.split(part).length - 1;

  it('turns the index tag of a page into noindex', () => {
    const head = closeHeadToRobots('<title>A</title>\n<meta name="robots" content="index">');
    expect(head).not.toContain('content="index"');
    expect(count(head, NOINDEX)).toBe(1);
  });

  it('adds the tag to a head without one and keeps a noindex head as it is', () => {
    expect(count(closeHeadToRobots('<title>A</title>'), NOINDEX)).toBe(1);
    expect(closeHeadToRobots(`<title>A</title>${NOINDEX}`)).toBe(`<title>A</title>${NOINDEX}`);
  });
});
