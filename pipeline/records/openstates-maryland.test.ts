import { describe, expect, it } from 'vitest';
import { marylandBillSourceUrl } from './openstates-maryland.ts';

const host = 'mgaleg.maryland.gov';
const prefix = 'http://' + host + '/mgawebsite/Legislation/Details/';
const example = prefix + 'sb0264?ys=2026RS';
const measure = { state: 'MD', session: '2026', identifier: 'SB 264' };

describe('Maryland bill history sources', () => {
  it.each([
    ['2024', 'HB 1258', 'hb1258'],
    ['2025', 'SB 264', 'sb0264'],
    ['2026', 'SB 264', 'sb0264'],
    ['2026', 'HB 1', 'hb0001'],
  ])('upgrades only the supplied %s %s source', (session, identifier, id) => {
    const raw = prefix + id + '?ys=' + session + 'RS';
    const sources = Object.freeze(['http://example.test/bill', raw]);
    expect(marylandBillSourceUrl(sources, [host], { state: 'MD', session, identifier })).toBe(
      raw.replace('http:', 'https:'),
    );
    expect(sources[1]).toBe(raw);
  });

  it('requires supplied evidence and a registered exact host, year and chamber', () => {
    expect(marylandBillSourceUrl([], [host], measure)).toBeNull();
    for (const hosts of [[], ['*.maryland.gov'], ['maryland.gov']]) {
      expect(marylandBillSourceUrl([example], hosts, measure)).toBeNull();
    }
    for (const change of [
      { state: 'CA' },
      { session: undefined },
      { session: '2025' },
      { identifier: 'HB 264' },
      { identifier: 'SB 0264' },
      { identifier: 'SB 265' },
      { identifier: 'SB 264\n' },
    ]) {
      expect(marylandBillSourceUrl([example], [host], { ...measure, ...change })).toBeNull();
    }
    for (const source of [
      example.replace(host, 'user@' + host),
      example.replace(host, host + '.example.test'),
      example.replace(host, host + ':80'),
      example.replace('http:', 'https:'),
      example.replace('Details', 'Documents'),
      example.replace('sb0264', 'sb264'),
      example + '#other',
      example + '&ys=2025RS',
      example + ' ',
      example.replace('RS', 's1'),
    ])
      expect(marylandBillSourceUrl([source], [host], measure)).toBeNull();
  });

  it('excludes special sessions and both bills duplicated under the regular session', () => {
    for (const number of ['2100', '2101'])
      for (const session of ['2026', '2026s1']) {
        for (const ys of ['2026RS', '2026S1']) {
          expect(
            marylandBillSourceUrl([prefix + 'hb' + number + '?ys=' + ys], [host], {
              state: 'MD',
              session,
              identifier: 'HB ' + number,
            }),
          ).toBeNull();
        }
      }
    for (const [session, identifier, id] of [
      ['2023', 'SB 264', 'sb0264'],
      ['2027', 'SB 264', 'sb0264'],
      ['2025', 'SJ 1', 'sj0001'],
      ['2026', 'SB 0', 'sb0000'],
      ['2026', 'SB 10000', 'sb10000'],
    ] as const) {
      expect(
        marylandBillSourceUrl([prefix + id + '?ys=' + session + 'RS'], [host], {
          state: 'MD',
          session,
          identifier,
        }),
      ).toBeNull();
    }
  });
});
