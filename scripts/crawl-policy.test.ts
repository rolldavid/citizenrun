import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BRAND } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './lib/repo-root.ts';

// The crawler's public policy (D-331, D-799): the page its user agent links to.
const POLICY = readFileSync(join(repoRoot(), 'docs/crawl-policy.md'), 'utf8');
const PUBLIC_POLICY = readFileSync(join(repoRoot(), 'apps/mobile/public/crawl-policy.txt'), 'utf8');

// The forms of the name D-016 forbids, built from the brand: the first letter alone in capitals,
// every letter in capitals, and two words.
function wrongSpellings(name: string): string[] {
  return [
    name.charAt(0) + name.slice(1).toLowerCase(),
    name.toUpperCase(),
    name.replace(/([a-z])([A-Z])/g, '$1 $2'),
  ].filter((spelling) => spelling !== name);
}

describe('docs/crawl-policy.md', () => {
  it('the crawl policy names the crawler', () => {
    const repository = BRAND.github.repository;
    expect(repository).not.toBeNull();
    expect(POLICY).toContain(
      `The product token we look for in robots.txt is \`${BRAND.displayName}Bot\`.`,
    );
    expect(POLICY).toContain('It never sends any other user agent.');
    expect(POLICY).toContain(`https://github.com/${repository}/issues`);
    // A way that needs no account anywhere, and the page's own address on the website.
    expect(POLICY).toContain(
      `The form on the Support page of ${BRAND.displayName}'s website, at \`/support\`.`,
    );
    expect(POLICY).toContain(
      `This page is also on ${BRAND.displayName}'s website, at \`/crawl-policy.txt\`.`,
    );
    expect(POLICY).toContain(
      `${BRAND.displayName}Bot/<version> (+https://github.com/${repository}/blob/main/docs/crawl-policy.md)`,
    );
  });

  it('the crawl policy holds no plan wording', () => {
    expect(POLICY).not.toContain('plans/');
    expect(POLICY).not.toContain('contracts/');
    expect(POLICY).not.toMatch(/D-\d{3}/);
    expect(POLICY).not.toMatch(/R-\d{3}/);
    expect(POLICY).not.toMatch(/M\d{2}-S\d/);
    expect(POLICY.toLowerCase()).not.toContain('milestone');
    const spellings = wrongSpellings(BRAND.displayName);
    expect(spellings).toHaveLength(3);
    for (const spelling of spellings) {
      expect(POLICY, spelling).not.toContain(spelling);
    }
  });

  it('the crawl policy states the pace the crawler keeps', () => {
    for (const rule of [
      'RFC 9309',
      '24 hours',
      'one request every two seconds',
      '2,000 requests',
      'Retry-After',
      '429',
      '503',
      '400 days',
      'On election nights we read results servers only where their terms allow it, and only after polls close.',
    ]) {
      expect(POLICY, rule).toContain(rule);
    }
    expect(PUBLIC_POLICY).toContain(
      'On election nights we read results servers only where their terms allow it, and only after polls close.',
    );
    expect(POLICY).not.toContain('No requests to election results servers on election nights.');
  });

  it('the crawl policy says robots.txt is read and recorded but does not limit requests', () => {
    expect(POLICY).toContain('robots.txt does not limit our requests.');
    expect(POLICY).toContain('we record each request that robots.txt disallows');
    // No line still tells a site that robots.txt stops the crawler.
    expect(POLICY).not.toContain('Disallow: /');
    expect(POLICY).not.toContain('Named exceptions');
    expect(POLICY.toLowerCase()).not.toContain('make no requests to that host');
  });

  it('the crawl policy keeps every limit that robots.txt no longer sets', () => {
    for (const rule of [
      'It never sends any other user agent.',
      'At most one request every two seconds to each host, over one connection.',
      'At most 2,000 requests to each host in a day.',
      'back off and retry less often when a host answers 429 or 503',
      'we stop',
      'never sign in',
      'solve or get around a CAPTCHA',
      'get past a paywall',
      'We do not copy the databases of private election-data companies.',
      'never follow links to sign-in, account or password pages',
      'home addresses, personal phone numbers and private email addresses',
    ]) {
      expect(POLICY, rule).toContain(rule);
    }
    expect(PUBLIC_POLICY).toContain(
      'We do not copy the databases of private election-data companies.',
    );
    expect(POLICY).not.toContain('## Sources we do not use');
  });

  it('the crawl policy sets no business-hours limit', () => {
    expect(POLICY).not.toContain('08:00 to 18:00');
    expect(POLICY).not.toContain('Website pages are read outside');
    expect(POLICY.toLowerCase()).not.toContain('business-hours');
    expect(POLICY.toLowerCase()).not.toContain('business hours');
  });
});
