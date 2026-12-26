import { SafeUrlSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { billSourceUrl, iowaBillSourceUrl, measureSourceUrl } from './openstates-build.ts';

const host = 'www.legis.iowa.gov';
const prefix = 'https://' + host + '/legislation/billTracking/billHistory?billName=';
const example = prefix + 'SF 640&ga=91';
const bill = { state: 'IA', session: '2025-2026', identifier: 'SF 640' };

describe('Iowa bill history sources', () => {
  it('preserves the supplied bill and assembly, encoding only the name separator', () => {
    const counts = {};
    for (const [session, ga] of [
      ['2023-2024', '90'],
      ['2025-2026', '91'],
      ['2027-2028', '92'],
    ] as const) {
      for (const kind of ['HF', 'SF', 'HJR', 'SJR', 'HCR', 'SCR', 'HR', 'SR']) {
        const identifier = kind + ' 640';
        const raw = prefix + identifier + '&ga=' + ga;
        const sources = Object.freeze([raw]);
        expect(billSourceUrl(sources, [host])).toBeNull();
        const result = measureSourceUrl(sources, [host], { ...bill, session, identifier }, counts);
        expect(result).toBe(prefix + kind + '%20640&ga=' + ga);
        expect(SafeUrlSchema.safeParse(result).success).toBe(true);
        expect(new URL(result ?? '').searchParams.get('billName')).toBe(identifier);
        expect(sources[0]).toBe(raw);
      }
    }
    expect(counts).toEqual({ bill_source_url_encoded: 24 });
  });
  it('keeps existing safe URLs first and leaves missing evidence missing', () => {
    const encoded = example.replace(' ', '%20');
    const other = 'https://example.test/document';
    const counts = {};
    expect(measureSourceUrl([example, other], [host], bill, counts)).toBe(other);
    expect(measureSourceUrl([example, encoded], [host], bill, counts)).toBe(encoded);
    expect(measureSourceUrl([], [host], bill, counts)).toBeNull();
    expect(counts).toEqual({});
  });
  it('requires the precise host, scheme, path, query, session, and identifier', () => {
    const counts = {};
    for (const source of [
      example.replace(host, host + '.example.test'),
      example.replace(host, 'user@' + host),
      example.replace(host, 'legis.iowa.gov'),
      example.replace('https:', 'http:'),
      example.replace('billHistory', 'billText'),
      example.replace('SF', 'HF'),
      example.replace('640', '641'),
      example.replace('91', '90'),
      example.replace(' ', '  '),
      example.replace(' ', '\t'),
      example + '&ga=91',
      example + '#section',
      example + '&target=outside',
      example.replace('billName=SF 640&ga=91', 'ga=91&billName=SF 640'),
    ])
      expect(measureSourceUrl([source], [host], bill, counts)).toBeNull();
    for (const hosts of [[], ['*.iowa.gov'], ['legis.iowa.gov']])
      expect(iowaBillSourceUrl([example], hosts, bill)).toBeNull();
    for (const change of [
      { state: 'VT' },
      { session: undefined },
      { session: '2023-2024' },
      { session: '2025-2026 Special' },
      { identifier: 'SF 641' },
    ]) {
      expect(measureSourceUrl([example], [host], { ...bill, ...change }, counts)).toBeNull();
    }
    for (const identifier of ['SF 0', 'SB 1', 'HF 01', 'SF 1 2', 'SF 1&other=2', 'SF 10000']) {
      expect(
        measureSourceUrl([prefix + identifier + '&ga=91'], [host], { ...bill, identifier }, counts),
      ).toBeNull();
    }
    expect(counts).toEqual({});
  });
});
