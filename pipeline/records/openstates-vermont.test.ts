import { describe, expect, it } from 'vitest';
import { measureSourceUrl } from './openstates-build.ts';

const host = 'legislature.vermont.gov';
const root = 'http://' + host + '/bill/';
const prefix = root + 'status/2026/';
const sample = prefix + 'H.70';
const bill = { state: 'VT', session: '2025-2026', identifier: 'H 70' };
const auxiliary = [
  root + 'loadBillsIntroduced/2026/',
  root + 'loadBillDetailedStatus/2026/395',
  root + 'loadBillRollCalls/2026/395',
];

describe('Vermont measure sources', () => {
  it.each([
    ['H 70', 'H.70'],
    ['S 28', 'S.28'],
    ['JRS 15', 'J.R.S.15'],
    ['SR 11', 'S.R.11'],
    ['HR 12', 'H.R.12'],
    ['PR 3', 'PR.3'],
  ])('upgrades only the supplied status URL for %s', (identifier, path) => {
    const raw = prefix + path;
    const sources = Object.freeze([...auxiliary, raw, raw]);
    const counts = {};
    expect(measureSourceUrl(sources, [host], { ...bill, identifier }, counts)).toBe(
      raw.replace('http:', 'https:'),
    );
    expect(counts).toEqual({ bill_source_url_upgraded: 1 });
  });

  it('computes the ending year for 2027-2028 regular biennium status URLs', () => {
    const raw2028 = root + 'status/2028/H.42';
    const counts = {};
    expect(
      measureSourceUrl(
        [raw2028],
        [host],
        { state: 'VT', session: '2027-2028', identifier: 'H 42' },
        counts,
      ),
    ).toBe(raw2028.replace('http:', 'https:'));
    expect(counts).toEqual({ bill_source_url_upgraded: 1 });
    // Mismatched year (2026 URL for 2027-2028 session) is still refused.
    expect(
      measureSourceUrl(
        [prefix + 'H.42'],
        [host],
        { state: 'VT', session: '2027-2028', identifier: 'H 42' },
        {},
      ),
    ).toBeNull();
  });

  it('preserves existing safe links and requires a unique status identity', () => {
    const counts = {};
    const secure = 'https://example.test/measure';
    expect(measureSourceUrl([sample, secure], [host], bill, counts)).toBe(secure);
    expect(measureSourceUrl(auxiliary, [host], bill, counts)).toBeNull();
    for (const conflict of [prefix + 'S.70', prefix + 'H.71', sample.replace('2026', '2024')]) {
      expect(measureSourceUrl([sample, conflict], [host], bill, counts)).toBeNull();
      expect(measureSourceUrl([conflict, sample], [host], bill, counts)).toBeNull();
    }
    expect(counts).toEqual({});
  });

  it('requires the exact official host, supplied URL, regular session and identifier', () => {
    for (const hosts of [[], ['*.vermont.gov'], ['vermont.gov']]) {
      expect(measureSourceUrl([sample], hosts, bill, {})).toBeNull();
    }
    for (const change of [
      { state: 'NH' },
      { session: undefined },
      { session: '2026' },
      { session: '2025-2026S1' },
      { identifier: 'S 70' },
      { identifier: 'H 071' },
      { identifier: 'H  70' },
      { identifier: 'H 70\n' },
    ]) {
      expect(measureSourceUrl([sample], [host], { ...bill, ...change }, {})).toBeNull();
    }
    for (const source of [
      sample.replace(host, 'user@' + host),
      sample.replace(host, host + '.example.test'),
      sample.replace(host, host + ':80'),
      sample + '?session=2024',
      sample + '#votes',
      sample + ' ',
      prefix + 'H.070',
      prefix + 'H.R.70',
    ]) {
      expect(measureSourceUrl([source], [host], bill, {})).toBeNull();
    }
  });
});
