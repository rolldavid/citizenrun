import { loadKeyRing, signToken } from '@citizenrun/shared/crypto';
import { describe, expect, it } from 'vitest';
import { testApiEnv } from '../../testing/env.ts';
import { SEARCH_ID_MAX, issueSearchId, readSearchId } from './search-token.ts';

// L-search-token over CTL-07's signed tokens, on the harness's fixed APP_SECRET.

const ring = loadKeyRing(testApiEnv().APP_SECRET, null);
const T0 = new Date('2027-03-05T12:00:00.000Z');
const FIXTURE_USER = '0195a7e0-0000-7000-8000-000000000001';

function plusSeconds(at: Date, seconds: number): Date {
  return new Date(at.getTime() + seconds * 1000);
}

/** The token with one character of `part` (0 the payload, 1 the MAC) changed. */
function altered(token: string, part: 0 | 1): string {
  const parts = token.split('.');
  const text = parts[part] ?? '';
  const first = text[0] === 'A' ? 'B' : 'A';
  parts[part] = `${first}${text.slice(1)}`;
  return parts.join('.');
}

describe('L-search-token', () => {
  it('issues and reads a token', () => {
    const token = issueSearchId(ring, '42', T0);
    expect(readSearchId(ring, token, T0)).toBe('42');
    // CTL-07: a token is valid while its expiry second is still ahead.
    expect(readSearchId(ring, token, plusSeconds(T0, 1799))).toBe('42');
  });

  it('expires after 30 minutes', () => {
    const token = issueSearchId(ring, '42', T0);
    expect(readSearchId(ring, token, plusSeconds(T0, 1800))).toBeNull();
    expect(readSearchId(ring, token, plusSeconds(T0, 1801))).toBeNull();
  });

  it('refuses another purpose', () => {
    const token = signToken(ring, 'unsubscribe', { u: FIXTURE_USER, t: 'all' }, 1800, T0);
    expect(readSearchId(ring, token, T0)).toBeNull();
  });

  it('refuses an altered token', () => {
    const token = issueSearchId(ring, '42', T0);
    expect(readSearchId(ring, altered(token, 0), T0)).toBeNull();
    expect(readSearchId(ring, altered(token, 1), T0)).toBeNull();
  });

  it('refuses the path form', () => {
    for (const path of [
      '42',
      'abc',
      'a.b.c',
      `${'a'.repeat(300)}.${'b'.repeat(SEARCH_ID_MAX - 300)}`,
    ]) {
      expect(readSearchId(ring, path, T0), path.slice(0, 12)).toBeNull();
    }
    const tooLong = `${'a'.repeat(300)}.${'b'.repeat(SEARCH_ID_MAX - 300)}`;
    expect(tooLong).toHaveLength(SEARCH_ID_MAX + 1);
    const unsigned = `${'a'.repeat(300)}.${'b'.repeat(SEARCH_ID_MAX - 301)}`;
    expect(unsigned).toHaveLength(SEARCH_ID_MAX);
    expect(readSearchId(ring, unsigned, T0)).toBeNull();
  });

  it('refuses a payload that is not a row id', () => {
    expect(readSearchId(ring, signToken(ring, 'search', { r: 'x' }, 1800, T0), T0)).toBeNull();
    expect(readSearchId(ring, signToken(ring, 'search', { r: '0' }, 1800, T0), T0)).toBeNull();
    expect(readSearchId(ring, signToken(ring, 'search', { r: 42 }, 1800, T0), T0)).toBeNull();
  });
});
