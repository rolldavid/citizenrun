import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../types.ts';
import { coParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { parseCoLists } from './adapter.ts';
import { CO_CONTEST_RULES, resolveOffice } from './contest-map.ts';

const LIST = readFileSync(join(import.meta.dirname, '__fixtures__', 'co-sos-2026-12-06.csv'));

/** The template's held State Board of Education entry as expansion would title it, absent from the stage outputs while held. */
const BOARD_SEAT: ContestOffice = {
  slug: 'fixture-state-board-of-education-congressional-district-1',
  title: 'State Board of Education, Congressional District 1',
  jurisdictionKey: 'state:CO',
  districtKey: 'parent_fallback:state:CO:congressional-district-1',
  officeTypeId: 'state-education-board',
  seats: 1,
  placeholder: false,
};
const context: ParseContext = {
  ...coParseContext,
  offices: [...coParseContext.offices, BOARD_SEAT],
};

/** The fixture's row of `name`, its office, district and county kept as the list wrote them. */
function fixtureRow(name: string): AllowedFilingRow {
  const found = parseCoLists(LIST, coParseContext).rows.find((filing) => filing.row.name === name);
  if (found === undefined) {
    throw new Error('the fixture has no such row');
  }
  return found.row;
}

const CASES: readonly { readonly rule: string; readonly name: string; readonly slug: string }[] = [
  { rule: 'us-senate', name: 'Donald Willoughby', slug: 'co-colorado-u-s-senator-class-2' },
  {
    rule: 'us-house',
    name: 'Christopher Mitchell',
    slug: 'co-colorado-u-s-representative-congressional-district-5',
  },
  { rule: 'governor', name: 'Erik Underwood', slug: 'co-governor-of-colorado' },
  { rule: 'lieutenant-governor', name: 'T.J. Cole', slug: 'co-lieutenant-governor-of-colorado' },
  { rule: 'secretary-of-state', name: 'Celeste Landry', slug: 'co-colorado-secretary-of-state' },
  { rule: 'state-treasurer', name: 'Jodie Barr', slug: 'co-colorado-state-treasurer' },
  { rule: 'attorney-general', name: 'Michael J. Allen', slug: 'co-colorado-attorney-general' },
  { rule: 'state-board-of-education', name: 'Lisa Escárcega', slug: BOARD_SEAT.slug },
  {
    rule: 'university-regent',
    name: 'Edie Hooton',
    slug: 'co-regent-of-the-university-of-colorado-congressional-district-2',
  },
  { rule: 'state-senate', name: 'Duane L Gurule', slug: 'co-colorado-state-senate-district-35' },
  { rule: 'state-house', name: 'Tim Martin', slug: 'co-colorado-state-house-district-38' },
  {
    rule: 'rtd-director',
    name: 'John Glenn',
    slug: 'co-regional-transportation-district-director-district-b',
  },
  {
    rule: 'supreme-court',
    name: 'William W. Hood, III',
    slug: 'co-justice-of-the-colorado-supreme-court',
  },
  {
    rule: 'court-of-appeals',
    name: 'Rebecca Rankin Freyre',
    slug: 'co-judge-of-the-colorado-court-of-appeals',
  },
  {
    rule: 'denver-juvenile-court',
    name: 'Lisa Gomez',
    slug: 'co-colorado-judge-of-the-juvenile-court-of-the-city-and-county-of-denver',
  },
  {
    rule: 'denver-probate-court',
    name: 'Elizabeth D. Leith',
    slug: 'co-colorado-judge-of-the-probate-court-of-the-city-and-county-of-denver',
  },
  {
    rule: 'district-court',
    name: 'Chantel E. Contiguglia',
    slug: 'co-colorado-judge-of-the-district-court-first-judicial-district',
  },
  {
    rule: 'county-court',
    name: 'Lara M. Jimenez',
    slug: 'co-colorado-judge-of-the-county-court-adams-county',
  },
];

describe('co-sos contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(CO_CONTEST_RULES.map((r) => r.id));
  });

  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      expect(resolveOffice(fixtureRow(c.name), context)).toBe(c.slug);
    });
  }

  it('two offices match gives null', () => {
    // Two governors and no election on the row's date or in its year: they cannot be told apart.
    const twin: ContestOffice = {
      ...BOARD_SEAT,
      slug: 'fixture-second-governor',
      title: 'Governor of Colorado',
      districtKey: 'tiger:state:08',
      officeTypeId: 'governor',
    };
    const row = { ...fixtureRow('Erik Underwood'), election_date: '2030-11-05' };
    expect(resolveOffice(row, { ...context, offices: [...context.offices, twin] })).toBeNull();
  });

  it('the U.S. Senate seat up that year wins on a primary row', () => {
    // Neither seat has an election on the primary date; only class 2 has one in 2026.
    const row = { ...fixtureRow('Donald Willoughby'), election_date: '2026-06-30' };
    expect(resolveOffice(row, context)).toBe('co-colorado-u-s-senator-class-2');
  });

  it('a regent at large and a letter or number no office has', () => {
    const regent = fixtureRow('Edie Hooton');
    expect(resolveOffice({ ...regent, district_text: 'At Large' }, context)).toBe(
      'co-regent-of-the-university-of-colorado-at-large',
    );
    expect(resolveOffice({ ...regent, district_text: '9' }, context)).toBeNull();
    expect(resolveOffice({ ...fixtureRow('John Glenn'), district_text: 'Z' }, context)).toBeNull();
    expect(
      resolveOffice({ ...fixtureRow('Tim Martin'), district_text: 'State' }, context),
    ).toBeNull();
  });

  it('a row outside the rules keeps a null hint', () => {
    // The Associate County Court judge of Rio Blanco has no office of its own in the template.
    expect(resolveOffice(fixtureRow('Jay A. Edwards'), context)).toBeNull();
    // The Denver County Court's entry is held, so its judges are not placed on another county's court.
    const denver = { ...fixtureRow('Lara M. Jimenez'), jurisdiction_text: 'Denver' };
    expect(resolveOffice(denver, context)).toBeNull();
  });
});
