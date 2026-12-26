import { describe, expect, it } from 'vitest';
import type { DotgovRow } from '../sources/dotgov.ts';
import { countySites } from './county-sites.ts';
import { jurisdiction } from './testing/rows.ts';

const registered = (domain: string, organization: string, extra: Partial<DotgovRow> = {}) => ({
  domain,
  domainType: 'County',
  organization,
  city: null,
  state: 'ZZ',
  ...extra,
});

const WREN = jurisdiction('census:990001', { name: 'Wren County' });
const FERN = jurisdiction('census:990007', { name: 'Fern County' });
const CODES = new Map([
  ['990001', '99001'],
  ['990007', '99003'],
]);
const sitesOf = (rows: readonly DotgovRow[], counties = [WREN, FERN], codes = CODES) =>
  Object.fromEntries(countySites(counties, codes, rows));

describe('countySites', () => {
  it('gives each county code the name registered to its county', () => {
    expect(
      sitesOf([
        registered('wrencounty.gov', 'Wren County'),
        registered('fernzz.gov', 'County of Fern'),
      ]),
    ).toEqual({ '99001': 'wrencounty.gov', '99003': 'fernzz.gov' });
  });

  it('takes no name of another state, kind or level, and none listed twice', () => {
    expect(
      sitesOf([
        registered('wrencounty.gov', 'Wren County', { state: 'ZY' }),
        registered('wren.gov', 'Wren County', { domainType: 'City' }),
        registered('clerk.wren.gov', 'Wren County'),
        registered('fern.gov', 'Fern County'),
        registered('fern.gov', 'Wren County'),
        registered('wrenlibrary.gov', 'Wren County Library'),
      ]),
    ).toEqual({});
  });

  it('takes one of several names only when the website on file uses it', () => {
    const rows = [
      registered('wrencounty.gov', 'Wren County'),
      registered('wrensheriff.gov', 'Wren County'),
    ];
    expect(sitesOf(rows)).toEqual({});
    const withSite = { ...WREN, website: 'https://www.wrencounty.gov/home' };
    expect(sitesOf(rows, [withSite, FERN])).toEqual({ '99001': 'wrencounty.gov' });
  });

  it('decides nothing where two counties share a name or a code', () => {
    const rows = [registered('wrencounty.gov', 'Wren County')];
    const twin = jurisdiction('census:990008', { name: 'Wren County' });
    expect(sitesOf(rows, [WREN, twin])).toEqual({});
    const oneCode = new Map([
      ['990001', '99001'],
      ['990007', '99001'],
    ]);
    expect(sitesOf(rows, [WREN, FERN], oneCode)).toEqual({});
    expect(sitesOf(rows, [FERN, WREN], oneCode)).toEqual({});
  });
});
