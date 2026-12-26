import { describe, expect, it } from 'vitest';
import { oklahomaBillSourceUrl } from './openstates-oklahoma.ts';

const host = 'www.oklegislature.gov';
const prefix = 'http://' + host + '/BillInfo.aspx?Bill=';
const sample = prefix + 'SB1210&session=2400';
const bill = { state: 'OK', session: '2024', identifier: 'SB 1210' };

describe('Oklahoma bill source', () => {
  it.each([
    ['2024', 'SB 1210', 'SB1210&session=2400'],
    ['2025', 'SB 250', 'SB250&session=2500'],
    ['2026', 'SB 890', 'SB890&session=2600'],
    ['2026', 'HB 3591', 'HB3591&session=2600'],
    ['2027', 'SB 101', 'SB101&session=2700'],
    ['2027', 'HB 1001', 'HB1001&session=2700'],
  ])('preserves the supplied %s %s link except for the scheme', (session, identifier, query) => {
    const raw = prefix + query;
    const sources = Object.freeze(['http://example.test/bill', raw, raw]);
    expect(oklahomaBillSourceUrl(sources, [host], { state: 'OK', session, identifier })).toBe(
      raw.replace('http:', 'https:'),
    );
    expect(sources[1]).toBe(raw);
  });

  it('does not infer an absent URL or resolve conflicting annual identities', () => {
    expect(oklahomaBillSourceUrl([], [host], bill)).toBeNull();
    for (const alternative of [
      'SB1210&session=2300',
      'SB1210&session=2500',
      'HB1210&session=2400',
      'SB1211&session=2400',
    ]) {
      expect(oklahomaBillSourceUrl([prefix + alternative, sample], [host], bill)).toBeNull();
      expect(oklahomaBillSourceUrl([sample, prefix + alternative], [host], bill)).toBeNull();
    }
    for (const change of [
      { state: 'MD' },
      { session: undefined },
      { session: '2025' },
      { session: '2024S3' },
      { identifier: 'SB 1211' },
      { identifier: 'HB 1210' },
    ]) {
      expect(oklahomaBillSourceUrl([sample], [host], { ...bill, ...change })).toBeNull();
    }
  });

  it('requires a supported regular session, bill type and canonical number', () => {
    for (const [session, code] of [
      ['2023', '2300'],
      ['2024S4', '2404'],
      ['2025S1', '2501'],
    ] as const) {
      expect(
        oklahomaBillSourceUrl([prefix + 'SB1210&session=' + code], [host], { ...bill, session }),
      ).toBeNull();
    }
    for (const identifier of [
      'HR 1010',
      'HJR 1001',
      'SJR 2',
      'SCR 1',
      'SB 0',
      'SB 0001',
      'SB 12345',
      'HB 0001',
      'HB 1',
      'SB 1210X',
      'SB  1210',
      'SB 1210\n',
    ]) {
      const raw = prefix + identifier.replace(' ', '') + '&session=2400';
      expect(oklahomaBillSourceUrl([raw], [host], { ...bill, identifier })).toBeNull();
    }
  });

  it('refuses changes to the authorized host, URL or query shape', () => {
    for (const hosts of [[], ['oklegislature.gov'], ['*.oklegislature.gov'], ['www.okhouse.gov']]) {
      expect(oklahomaBillSourceUrl([sample], hosts, bill)).toBeNull();
    }
    for (const source of [
      sample.replace(host, 'user@' + host),
      sample.replace(host, host + '.example.test'),
      sample.replace(host, host + ':80'),
      sample.replace('http:', 'https:'),
      sample.replace('BillInfo', 'BillVotes'),
      sample.replace('session=', 'Session='),
      sample.replace('SB1210', 'sb1210'),
      sample + '#section',
      sample + '&session=2300',
      sample + ' ',
      sample.replace('Bill=SB1210&session=2400', 'session=2400&Bill=SB1210'),
    ])
      expect(oklahomaBillSourceUrl([source], [host], bill)).toBeNull();
  });
});
