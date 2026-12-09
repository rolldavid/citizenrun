import { describe, expect, it } from 'vitest';
import { TEMPLATE_VALUES, line } from '../record/templates.ts';
import { basisLine, basisOf } from './basis-line.ts';
import type { TopicPlacementRow } from './basis-line.ts';

// Fixture values only: no committee, organisation or page here is real.
const NO_BASIS: TopicPlacementRow = {
  status: 'listed',
  basis: null,
  term: null,
  quote: null,
  quoteUrl: null,
  quoteReadOn: null,
  connectedOrgName: null,
};

describe('basisLine', () => {
  it('a name basis carries its term', () => {
    const basis = basisOf({ ...NO_BASIS, basis: 'name', term: 'fixture term' });
    expect(basis).toEqual({ basis: 'name', term: 'fixture term' });
    expect(basis === null ? null : basisLine(basis)).toEqual({
      template: 'money.basis_name',
      values: { term: 'fixture term' },
    });
  });

  it('an own statement carries quote, site and date', () => {
    const basis = basisOf({
      ...NO_BASIS,
      basis: 'own_statement',
      quote: 'We work on fixture policy.',
      quoteUrl: 'https://www.example.org/about',
      quoteReadOn: '2026-05-01',
    });
    expect(basis === null ? null : basisLine(basis)).toEqual({
      template: 'money.basis_own_statement',
      values: {
        quote: 'We work on fixture policy.',
        site: 'www.example.org',
        readOn: '2026-05-01',
      },
    });
  });

  it('the site is the lower-case host of the page', () => {
    expect(
      basisLine({
        basis: 'own_statement',
        quote: 'Fixture words.',
        quoteUrl: 'https://WWW.Example.ORG/About',
        readOn: '2026-05-01',
      }).values['site'],
    ).toBe('www.example.org');
  });

  it('a connected organisation basis carries the organisation', () => {
    const basis = basisOf({
      ...NO_BASIS,
      basis: 'connected_org_statement',
      quote: 'Fixture association words.',
      quoteUrl: 'https://fixture.example.test/mission',
      quoteReadOn: '2026-04-02',
      connectedOrgName: 'Fixture Association',
    });
    expect(basis === null ? null : basisLine(basis)).toEqual({
      template: 'money.basis_connected_org',
      values: {
        organization: 'Fixture Association',
        quote: 'Fixture association words.',
        site: 'fixture.example.test',
        readOn: '2026-04-02',
      },
    });
  });

  it('a queued row has no basis', () => {
    expect(basisOf({ ...NO_BASIS, status: 'queued', basis: 'name', term: 'x' })).toBeNull();
    expect(basisOf({ ...NO_BASIS, status: 'rejected' })).toBeNull();
    expect(basisOf({ ...NO_BASIS, status: 'withdrawn', basis: 'name', term: 'x' })).toBeNull();
  });

  it('a listed row without its quote throws', () => {
    expect(() =>
      basisOf({
        ...NO_BASIS,
        basis: 'own_statement',
        quoteUrl: 'https://www.example.org/about',
        quoteReadOn: '2026-05-01',
      }),
    ).toThrow(RangeError);
    expect(() =>
      basisOf({
        ...NO_BASIS,
        basis: 'connected_org_statement',
        quote: 'Fixture words.',
        quoteUrl: 'https://www.example.org/about',
        quoteReadOn: '2026-05-01',
      }),
    ).toThrow(RangeError);
    expect(() => basisOf({ ...NO_BASIS, basis: 'name' })).toThrow(RangeError);
    expect(() => basisOf(NO_BASIS)).toThrow(RangeError);
  });

  it("the values are exactly the template's", () => {
    const lines = [
      basisLine({ basis: 'name', term: 'fixture term' }),
      basisLine({
        basis: 'own_statement',
        quote: 'q',
        quoteUrl: 'https://www.example.org/a',
        readOn: '2026-05-01',
      }),
      basisLine({
        basis: 'connected_org_statement',
        organization: 'o',
        quote: 'q',
        quoteUrl: 'https://www.example.org/a',
        readOn: '2026-05-01',
      }),
    ];
    for (const rendered of lines) {
      expect(Object.keys(rendered.values).sort()).toEqual(
        [...TEMPLATE_VALUES[rendered.template]].sort(),
      );
      expect(line(rendered.template, { ...rendered.values })).toEqual(rendered);
    }
  });
});
