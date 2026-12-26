import { describe, expect, it } from 'vitest';
import { measureSourceUrl } from './openstates-build.ts';

const ms = 'billstatus.ls.state.ms.us';
const nm = 'www.nmlegis.gov';
const ca = 'leginfo.legislature.ca.gov';
const md = 'mgaleg.maryland.gov';
const caPath = '/faces/billNavClient.xhtml?bill_id=202520260';
const nmPath = '/Legislation/Legislation?chamber=';
const mdPath = '/mgawebsite/Legislation/Details/';

const examples = [
  ['MS', ms, '2025', 'HB 624', '/2025/pdf/history/HB/HB0624.xml'],
  ['MS', ms, '2026', 'HB 624', '/2026/pdf/history/HB/HB0624.xml'],
  ['MS', ms, '2027', 'HB 624', '/2027/pdf/history/HB/HB0624.xml'],
  ['MS', ms, '20251E', 'SB 2051', '/20251E/pdf/history/SB/SB2051.xml'],
  ['NM', nm, '2025', 'HB 10', nmPath + 'H&legType=B&legNo=10&year=25'],
  ['NM', nm, '2026', 'HB 10', nmPath + 'H&legType=B&legNo=10&year=26'],
  ['NM', nm, '2027', 'HB 10', nmPath + 'H&legType=B&legNo=10&year=27'],
  ['NM', nm, '2025', 'SJM 1', nmPath + 'S&legType=JM&legNo=1&year=25'],
  ['CA', ca, '20252026', 'ACR 18', caPath + 'ACR18'],
  ['CA', ca, '20272028', 'ACR 18', '/faces/billNavClient.xhtml?bill_id=202720280ACR18'],
  ['MD', md, '2025', 'SB 423', mdPath + 'sb0423?ys=2025RS&search=True'],
] as const;

describe('state measure history links', () => {
  it.each(examples)(
    'requires one exact %s history on %s for %s %s',
    (state, host, session, identifier, path) => {
      const bill = { state, session, identifier };
      const raw = 'http://' + host + path;
      const counts = {};
      const resolve = (urls: readonly string[]) => measureSourceUrl(urls, [host], bill, counts);
      const other = 'https://example.test/page';
      expect(resolve([raw, other])).toBe(other);
      expect(resolve([])).toBeNull();
      expect(measureSourceUrl([raw], [], bill, counts)).toBeNull();
      for (const override of [
        { state: 'VT' },
        { identifier: identifier + '0' },
        { session: '2024' },
        { session: undefined },
      ]) {
        expect(measureSourceUrl([raw], [host], { ...bill, ...override }, counts)).toBeNull();
      }
      for (const malformed of [
        raw.replace(host, 'user@' + host),
        raw.replace(host, host + '.example.test'),
        raw.replace(host, host + ':80'),
        raw + ' ',
        raw + '#fragment',
        raw + '&search=True',
      ])
        expect(resolve([malformed])).toBeNull();
      const conflict = raw.replace(/\d/, '9');
      expect(resolve([conflict, raw])).toBeNull();
      expect(resolve([raw, conflict])).toBeNull();
      expect(counts).toEqual({});
      expect(resolve(Object.freeze(['http://example.test/page', raw, raw]))).toBe(
        raw.replace('http:', 'https:'),
      );
      expect(counts).toEqual({ bill_source_url_upgraded: 1 });
    },
  );

  it('accepts Mississippi history XML only for verified sessions and exact types', () => {
    for (const [session, codes] of [
      ['2025', ['HB', 'SB', 'SC', 'HC', 'SN', 'JR', 'SR']],
      ['20251E', ['HB', 'SB', 'SR']],
    ] as const)
      for (const code of codes) {
        const raw =
          'http://' + ms + '/' + session + '/pdf/history/' + code + '/' + code + '0001.xml';
        const bill = { state: 'MS', session, identifier: code + ' 1' };
        const print =
          'http://' + ms + '/documents/' + session + '/pdf/' + code + '/' + code + '0001PS.pdf';
        expect(measureSourceUrl([print], [ms], bill, {})).toBeNull();
        expect(measureSourceUrl([print, raw], [ms], bill, {})).toBe(raw.replace('http:', 'https:'));
      }
  });

  it('preserves the chamber, type, number and year of New Mexico memorials and bills', () => {
    for (const chamber of ['H', 'S'])
      for (const code of ['B', 'M', 'JM', 'JR']) {
        const raw = 'http://' + nm + nmPath + chamber + '&legType=' + code + '&legNo=1&year=25';
        const bill = { state: 'NM', session: '2025', identifier: chamber + code + ' 1' };
        expect(measureSourceUrl([raw], [nm], bill, {})).toBe(raw.replace('http:', 'https:'));
      }
  });

  it('keeps California resolutions and amendments in the verified regular biennium', () => {
    for (const code of ['ACR', 'SCR', 'AJR', 'SJR', 'HR', 'SR', 'ACA', 'SCA']) {
      const raw = 'http://' + ca + caPath + code + '4';
      const bill = { state: 'CA', session: '20252026', identifier: code + ' 4' };
      expect(measureSourceUrl([raw], [ca], bill, {})).toBe(raw.replace('http:', 'https:'));
    }
  });

  it.each([
    ['MS', ms, '20251E', 'SN 1', '/20251E/pdf/history/SN/SN0001.xml'],
    ['MS', ms, '2024', 'HB 1', '/2024/pdf/history/HB/HB0001.xml'],
    ['MS', ms, '2025', 'HB 1', '/2025/pdf/history/SB/HB0001.xml'],
    ['NM', nm, '2025', 'HB 10', nmPath + 'H&legType=M&legNo=10&year=25'],
    ['NM', nm, '2025', 'HB 10', nmPath + 'H&legType=B&legNo=10&year=26'],
    ['NM', nm, '2024', 'HB 10', nmPath + 'H&legType=B&legNo=10&year=24'],
    ['MD', md, '2026', 'SB 423', mdPath + 'sb0423?ys=2026RS&search=True'],
    ['MD', md, '2025', 'SB 423', mdPath + 'sb0423?ys=2025RS&search=false'],
    [
      'CA',
      ca,
      '20252026 Special Session 1',
      'ACR 1',
      '/faces/billNavClient.xhtml?bill_id=202520261ACR1',
    ],
  ])('holds unsupported %s history %s %s %s %s', (state, host, session, identifier, path) => {
    const raw = 'http://' + host + path;
    expect(measureSourceUrl([raw], [host], { state, session, identifier }, {})).toBeNull();
  });
});
