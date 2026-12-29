import type { FieldMeta, HolderRoleView, PastHolderView, PersonDetail } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { factLinesOf, pastHolderEntry, personRoleLines, roleLinesOf } from './over-time';

const PAGE = 'https://www.alder.example.test/council';

const META: FieldMeta = {
  sourceUrl: PAGE,
  quote: 'President of the Council: Dale Pike',
  confidence: 'high',
  checkedAt: '2027-01-04T09:00:00.000Z',
  ruleCitation: null,
  asOf: '2027-01-04',
  stale: false,
  secondSourceUrl: null,
  conflict: null,
};

const ROLE: HolderRoleView = {
  role: 'presiding',
  roleAsWritten: 'President of the Council',
  chosenBy: 'the council',
  since: '2026-01',
  until: null,
  meta: META,
  pay: { annualCents: 6_000_000, meta: { ...META, quote: '$60,000 a year' } },
};

const HOLDER: PastHolderView = {
  id: '01890000-0000-7000-8000-000000000901',
  name: 'Kim Fixture',
  person: null,
  seatLabel: null,
  firstListed: null,
  lastListed: '2003',
  nextListed: '2005',
  basis: 'list_editions',
  chosen: null,
  sourceUrl: 'https://archive.example.test/list-2003.pdf',
  sourceWithheld: false,
  nextSourceUrl: 'https://archive.example.test/list-2005.pdf',
  quote: 'Sheriff Kim Fixture',
  checkedAt: '2026-12-26T06:10:00.000Z',
};

const SOURCE = {
  url: PAGE,
  host: 'alder.example.test',
  withheld: false,
  quote: 'President of the Council: Dale Pike',
  checkedOn: '2027-01-04',
  confidence: 'high',
  stale: false,
};

describe('the lines of what a person did over time', () => {
  it('give a role in the words of its source, with where it was read', () => {
    expect(roleLinesOf([ROLE])).toEqual([
      {
        key: 'presiding:President of the Council:2026-01',
        role: 'presiding',
        text: 'President of the Council',
        chosenBy: 'the council',
        since: '2026-01',
        source: SOURCE,
        pay: { annualCents: 6_000_000, source: { ...SOURCE, quote: '$60,000 a year' } },
      },
    ]);
  });

  it('give the roles of every seat of a person', () => {
    const seat = (id: string, roles: HolderRoleView[]) => ({
      office: { id, title: `Office ${id}` },
      roles,
    });
    const person = {
      seats: [seat('a', [ROLE]), seat('b', []), seat('c', [ROLE])],
    } as unknown as PersonDetail;
    expect(personRoleLines(person).map((line) => line.key)).toEqual([
      'a:presiding:President of the Council:2026-01',
      'c:presiding:President of the Council:2026-01',
    ]);
    expect(personRoleLines(person).map((line) => line.office)).toEqual([
      { id: 'a', title: 'Office a' },
      { id: 'c', title: 'Office c' },
    ]);
  });

  it('give a fact with its values, and say where an address is kept back', () => {
    const [line] = factLinesOf([
      {
        kind: 'job',
        values: ['Farmer', 'Insurance agent'],
        issuer: null,
        year: null,
        statedBy: 'person',
        sourceUrl: null,
        sourceWithheld: true,
        quote: 'farmer and insurance agent',
        confidence: 'medium',
        checkedAt: '2026-12-26T06:10:00.000Z',
      },
    ]);
    expect(line).toMatchObject({
      kind: 'job',
      values: ['Farmer', 'Insurance agent'],
      source: {
        url: null,
        host: null,
        withheld: true,
        checkedOn: '2026-12-26',
        confidence: 'medium',
        stale: false,
      },
    });
  });

  it('give a past holder without a page no link, and the days as those of the lists', () => {
    expect(pastHolderEntry(HOLDER)).toMatchObject({
      name: 'Kim Fixture',
      href: null,
      from: null,
      to: '2003',
      days: 'listed',
      next: { on: '2005', url: 'https://archive.example.test/list-2005.pdf' },
      source: { confidence: null, stale: false },
    });
  });

  it('give a past holder of a known term their page and the days of the term', () => {
    const { nextListed: _on, nextSourceUrl: _url, ...rest } = HOLDER;
    expect(
      pastHolderEntry({
        ...rest,
        nextListed: null,
        nextSourceUrl: null,
        basis: 'seat',
        firstListed: '2015-01-01',
        lastListed: '2018-12-31',
        person: { id: HOLDER.id, slug: 'kim-fixture' },
      }),
    ).toMatchObject({ href: '/c/kim-fixture', days: 'term', from: '2015-01-01', next: null });
  });

  it('take the days as those of lists unless a source is known to state the term', () => {
    const daysOf = (basis: string) =>
      pastHolderEntry({ ...HOLDER, basis: basis as PastHolderView['basis'] }).days;
    expect(['seat', 'register', 'list_editions', 'a later word'].map(daysOf)).toEqual([
      'term',
      'term',
      'listed',
      'listed',
    ]);
  });

  it('are none in an answer from before they were sent', () => {
    expect(roleLinesOf(undefined)).toEqual([]);
    expect(factLinesOf(undefined)).toEqual([]);
  });
});
