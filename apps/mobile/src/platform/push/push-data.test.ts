import { describe, expect, it } from 'vitest';

import { parsePushData } from './push-data';

const NID = '0b6f2a52-7c1d-4e8a-9f3b-2d4c6e8a1b3c';

function withUrl(url: unknown): unknown {
  return { url, nid: null, t: 'like' };
}

describe('parsePushData', () => {
  it('accepts a path with no notification id', () => {
    expect(parsePushData({ url: '/activity', nid: null, t: 'account_notice' })).toEqual({
      url: '/activity',
      nid: null,
      t: 'account_notice',
    });
  });

  it('accepts a notification id that is a UUID', () => {
    expect(parsePushData({ url: '/activity', nid: NID, t: 'like' })).toEqual({
      url: '/activity',
      nid: NID,
      t: 'like',
    });
  });

  it('accepts a 300-character path and refuses 301', () => {
    const path300 = `/${'a'.repeat(299)}`;
    expect(parsePushData(withUrl(path300))?.url).toBe(path300);
    expect(parsePushData(withUrl(`${path300}a`))).toBeNull();
  });

  it.each(['', 'office/x', '//x', 'https://evil.test/x'])('refuses the url %j', (url) => {
    expect(parsePushData(withUrl(url))).toBeNull();
  });

  it('refuses a url that is not a string', () => {
    expect(parsePushData(withUrl(42))).toBeNull();
    expect(parsePushData({ nid: null, t: 'like' })).toBeNull();
  });

  it('refuses a notification id that is not a UUID', () => {
    expect(parsePushData({ url: '/x', nid: '123', t: 'like' })).toBeNull();
    expect(parsePushData({ url: '/x', t: 'like' })).toBeNull();
  });

  it.each(['Like', 'like-1', 'a'.repeat(41), ''])('refuses the type %j', (t) => {
    expect(parsePushData({ url: '/x', nid: null, t })).toBeNull();
  });

  it('accepts a 40-character type', () => {
    const t = 'a'.repeat(40);
    expect(parsePushData({ url: '/x', nid: null, t })?.t).toBe(t);
  });

  it('drops an extra key and keeps the rest', () => {
    expect(parsePushData({ url: '/x', nid: null, t: 'like', title: 'Fixture' })).toEqual({
      url: '/x',
      nid: null,
      t: 'like',
    });
  });

  it('answers null for data that is not an object', () => {
    expect(parsePushData(undefined)).toBeNull();
    expect(parsePushData('x')).toBeNull();
    expect(parsePushData(null)).toBeNull();
  });
});
