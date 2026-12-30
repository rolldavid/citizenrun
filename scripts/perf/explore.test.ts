import { describe, expect, it } from 'vitest';
import { ExploreArgsError, exploreMarkdown, middle, parseExploreArgs } from './explore.ts';
import type { Load } from './explore.ts';

const BASE = 'https://staging.example.test';

describe('the arguments', () => {
  it('measure a visitor with five loads by default', () => {
    expect(parseExploreArgs(['--base-url', `${BASE}/`])).toEqual({
      baseUrl: BASE,
      loads: 5,
      email: null,
      out: null,
    });
  });

  it.each([
    [[]],
    [['--base-url', 'http://staging.example.test']],
    [['--base-url', BASE, '--loads', '0']],
    [['--base-url', BASE, '--loads']],
    [['--base-url', BASE, '--email', 'somebody@example.test']],
    [['--base-url', BASE, '--more', '1']],
  ])('are refused when they are wrong or name an account of anybody: %j', (argv) => {
    expect(() => parseExploreArgs(argv)).toThrow(ExploreArgsError);
  });
});

it('takes the middle one, and none where a load never got there', () => {
  expect(middle([900, 100, 300, 200, 400])).toBe(300);
  expect(middle([100, 200])).toBe(150);
  expect(middle([100, null, 200])).toBeNull();
  expect(middle([])).toBeNull();
});

it('writes the middle of each number, the span of the times and every failed request', () => {
  const load = (n: number): Load => ({
    requests: 40 + n,
    apiRequests: 9,
    failed: n === 1 ? 2 : 0,
    scriptBytes: 500_000,
    listMs: n * 1_000,
    appMs: n * 2_000,
    mapMs: null,
  });
  const loads = [load(3), load(1), load(2)];
  const table = exploreMarkdown([
    { who: 'visitor', device: 'phone', page: 'list', loads },
    { who: 'visitor', device: 'phone', page: 'map', loads },
  ]).split('\n');
  expect(table[2]).toBe('| visitor, phone | list | 42 (9) | 500 | 2.0 | 1.0 to 3.0 | 4.0 | 2 |');
  expect(table[3]).toBe('| visitor, phone | map | 42 (9) | 500 | - | - | - | 2 |');
});
