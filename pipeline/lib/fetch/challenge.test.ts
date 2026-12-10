import { describe, expect, it } from 'vitest';
import {
  CHALLENGE_MARKERS,
  classifyChallenge,
  isChallenge,
  isRateLimitAnswer,
  isStrikeMarker,
} from './challenge.ts';

describe('isChallenge', () => {
  it('each marker with 403, 429 and 503', () => {
    for (const marker of CHALLENGE_MARKERS) {
      for (const status of [403, 429, 503]) {
        expect(isChallenge(status, `<html><body>${marker}</body></html>`)).toBe(true);
      }
    }
  });

  it('Access Denied with Reference #', () => {
    expect(isChallenge(403, 'Access Denied ... Reference #18.abc')).toBe(true);
    expect(isChallenge(403, 'Access Denied')).toBe(false);
    expect(isChallenge(403, 'Reference #18.abc')).toBe(false);
  });

  it('a 200 with a marker is not a challenge', () => {
    expect(isChallenge(200, 'Just a moment...')).toBe(false);
  });

  it('a 404 is not', () => {
    expect(isChallenge(404, 'cf-chl')).toBe(false);
  });

  it('a marker after the first 64 KiB is not seen', () => {
    expect(isChallenge(403, `${' '.repeat(65_536)}cf-chl`)).toBe(false);
  });

  it('an Incapsula marker is a challenge at any status', () => {
    expect(isChallenge(200, '<iframe src="/_Incapsula_Resource?x=1"></iframe>')).toBe(true);
    expect(isChallenge(200, 'Request unsuccessful. Incapsula incident ID: 0-1')).toBe(true);
  });

  it('a 403 alone is not a challenge without the first-request flag', () => {
    expect(isChallenge(403, 'Forbidden')).toBe(false);
  });
});

describe('classifyChallenge', () => {
  const page = (bytes: number, words: string): string =>
    `<html><body><p>${words}</p>${'x'.repeat(Math.max(0, bytes - words.length - 30))}</body></html>`;

  it('a 200 body with Incapsula incident ID is incapsula', () => {
    expect(
      classifyChallenge({
        status: 200,
        bodyHead: page(900, 'Request unsuccessful. Incapsula incident ID: 123-456'),
      }),
    ).toBe('incapsula');
  });

  it('a 212-byte 200 body with _Incapsula_Resource is incapsula', () => {
    const body = `<html><head><META NAME="robots" CONTENT="noindex"><script src="/_Incapsula_Resource?SWJIYLWA=abc"></script></head><body></body></html>`;
    const sized = body.padEnd(212, ' ');
    expect(Buffer.byteLength(sized)).toBe(212);
    expect(classifyChallenge({ status: 200, bodyHead: sized })).toBe('incapsula');
  });

  it('a 302 with incap_ses_ and a 900-byte Loading body is incapsula', () => {
    const body = page(900, 'Loading');
    expect(Buffer.byteLength(body)).toBeLessThan(4096);
    expect(
      classifyChallenge({
        status: 302,
        bodyHead: body,
        setCookies: ['incap_ses_1234_567=abcdef; path=/; Domain=.example.gov'],
      }),
    ).toBe('incapsula');
    expect(
      classifyChallenge({
        status: 302,
        bodyHead: body,
        setCookies: ['visid_incap_567=abcdef; expires=Thu, 01 Jan 2099 00:00:00 GMT; path=/'],
      }),
    ).toBe('incapsula');
  });

  it('an Incapsula cookie on a body of 4,096 bytes or more is not a challenge', () => {
    const body = page(5000, 'The full page');
    expect(Buffer.byteLength(body)).toBeGreaterThanOrEqual(4096);
    expect(
      classifyChallenge({ status: 200, bodyHead: body, setCookies: ['incap_ses_1_2=a; path=/'] }),
    ).toBeNull();
  });

  it('a 200 page of 30 KB that mentions Incapsula in prose and sets no cookie is null', () => {
    const body = page(30_000, 'This site is protected by Incapsula, a content delivery network.');
    expect(Buffer.byteLength(body)).toBeGreaterThanOrEqual(30_000);
    expect(classifyChallenge({ status: 200, bodyHead: body, setCookies: [] })).toBeNull();
  });

  it('a cookie whose value only contains incap_ses_ is not an Incapsula cookie', () => {
    expect(
      classifyChallenge({
        status: 200,
        bodyHead: 'ok',
        setCookies: ['session=incap_ses_1; path=/'],
      }),
    ).toBeNull();
  });

  it('the old Cloudflare and Akamai cases are unchanged', () => {
    for (const marker of [
      'cf-chl',
      'challenge-platform',
      'Just a moment...',
      'Attention Required! | Cloudflare',
    ]) {
      for (const status of [403, 429, 503]) {
        expect(classifyChallenge({ status, bodyHead: `<p>${marker}</p>` })).toBe('cloudflare');
      }
      expect(classifyChallenge({ status: 200, bodyHead: `<p>${marker}</p>` })).toBeNull();
      expect(classifyChallenge({ status: 404, bodyHead: `<p>${marker}</p>` })).toBeNull();
    }
    expect(classifyChallenge({ status: 403, bodyHead: 'Access Denied ... Reference #18.ab' })).toBe(
      'akamai',
    );
    expect(classifyChallenge({ status: 200, bodyHead: 'Access Denied ... Reference #18.ab' })).toBe(
      null,
    );
    expect(classifyChallenge({ status: 403, bodyHead: 'Access Denied' })).toBeNull();
    for (const status of [403, 429, 503]) {
      expect(classifyChallenge({ status, bodyHead: '_Incapsula_Resource' })).toBe('incapsula');
    }
  });

  it('one same-URL reload is reload_loop, none is not', () => {
    expect(classifyChallenge({ status: 200, bodyHead: '<p>page</p>', sameUrlReloads: 1 })).toBe(
      'reload_loop',
    );
    expect(classifyChallenge({ status: 200, bodyHead: '<p>page</p>', sameUrlReloads: 0 })).toBe(
      null,
    );
  });

  it('a 403 on the first request to a host is forbidden_first, a later 403 is not', () => {
    expect(
      classifyChallenge({ status: 403, bodyHead: 'Forbidden', firstRequestToHost: true }),
    ).toBe('forbidden_first');
    expect(
      classifyChallenge({ status: 403, bodyHead: 'Forbidden', firstRequestToHost: false }),
    ).toBeNull();
    expect(
      classifyChallenge({ status: 404, bodyHead: 'Not found', firstRequestToHost: true }),
    ).toBeNull();
  });

  it('a body marker names its vendor before the first-request rule', () => {
    expect(classifyChallenge({ status: 403, bodyHead: 'cf-chl', firstRequestToHost: true })).toBe(
      'cloudflare',
    );
  });
});

describe('strikes and rate limits (D-1005)', () => {
  it('only a challenge page or a reload loop strikes; a plain first 403 does not', () => {
    expect(isStrikeMarker('cloudflare')).toBe(true);
    expect(isStrikeMarker('akamai')).toBe(true);
    expect(isStrikeMarker('incapsula')).toBe(true);
    expect(isStrikeMarker('reload_loop')).toBe(true);
    expect(isStrikeMarker('forbidden_first')).toBe(false);
    expect(isStrikeMarker(null)).toBe(false);
    expect(isStrikeMarker(undefined)).toBe(false);
  });

  it("GitHub's rate-limit 403, a 403 with Retry-After and any 429 are rate limits", () => {
    const headers =
      (values: Record<string, string>) =>
      (name: string): string | null =>
        values[name] ?? null;
    expect(isRateLimitAnswer(403, headers({ 'x-ratelimit-remaining': '0' }))).toBe(true);
    expect(isRateLimitAnswer(403, headers({ 'retry-after': '60' }))).toBe(true);
    expect(isRateLimitAnswer(429, headers({}))).toBe(true);
    expect(isRateLimitAnswer(403, headers({ 'x-ratelimit-remaining': '12' }))).toBe(false);
    expect(isRateLimitAnswer(403, headers({}))).toBe(false);
    expect(isRateLimitAnswer(503, headers({ 'retry-after': '60' }))).toBe(false);
  });
});
