import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import type { ParseContext } from '../../types.ts';
import { ksParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { ksOfficeText } from './adapter.ts';
import {
  KS_MAGISTRATE_POSITIONS,
  KS_OFFICE_RULES,
  ksMagistrateCounty,
  ksOfficeParts,
  ksRuleOf,
  ordinal,
  resolveOffice,
} from './contest-map.ts';

const GENERAL = '2026-11-03';
const PRIMARY = '2026-08-04';

/** A row of the given cells, its office text as the adapter writes it. */
function row(
  office: string,
  numbers: { district?: number; position?: number; division?: number } = {},
  date = GENERAL,
) {
  const district = numbers.district ?? null;
  return fixtureFilingRow({
    office_text: ksOfficeText(office, district, numbers.position ?? null, numbers.division ?? null),
    district_text: district === null ? null : `District ${String(district)}`,
    jurisdiction_text: null,
    election_date: date,
  });
}

/** One case per rule: the cells as the saved list writes them and the slug the rule places. */
const CASES: readonly {
  rule: string;
  office: string;
  numbers?: { district?: number; position?: number; division?: number };
  date?: string;
  slug: string;
}[] = [
  { rule: 'us-senate', office: 'United States Senate', slug: 'ks-kansas-u-s-senator-class-2' },
  {
    rule: 'us-house',
    office: 'United States House of Representatives',
    numbers: { district: 3 },
    slug: 'ks-kansas-u-s-representative-congressional-district-3',
  },
  {
    rule: 'statewide-executive',
    office: 'Governor / Lt. Governor',
    slug: 'ks-governor-of-kansas',
  },
  {
    rule: 'state-senate',
    office: 'Kansas Senate',
    numbers: { district: 25 },
    slug: 'ks-kansas-state-senate-district-25',
  },
  {
    rule: 'state-house',
    office: 'Kansas House of Representatives',
    numbers: { district: 73 },
    slug: 'ks-kansas-state-house-district-73',
  },
  {
    rule: 'state-board-of-education',
    office: 'Member, State Board of Education',
    numbers: { district: 5 },
    slug: 'ks-kansas-state-board-of-education-district-5',
  },
  {
    rule: 'supreme-court',
    office: 'Supreme Court Justice',
    numbers: { position: 4 },
    slug: 'ks-justice-kansas-supreme-court',
  },
  {
    rule: 'court-of-appeals',
    office: 'Court of Appeals Judge',
    numbers: { position: 13 },
    slug: 'ks-judge-kansas-court-of-appeals',
  },
  {
    rule: 'district-court',
    office: 'District Court Judge',
    numbers: { district: 18, division: 8 },
    date: PRIMARY,
    slug: 'ks-kansas-district-judge-18th-judicial-district',
  },
  {
    rule: 'district-magistrate',
    office: 'District Magistrate Judge',
    numbers: { district: 25, position: 1 },
    slug: 'ks-greeley-county-unified-government-greeley-county-district-magistrate-judge',
  },
];

describe('the Kansas contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(KS_OFFICE_RULES.map((r) => r.id));
  });

  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      const filing = row(c.office, c.numbers, c.date);
      expect(ksRuleOf(ksOfficeParts(filing.office_text).office)?.rule.id).toBe(c.rule);
      expect(resolveOffice(filing, ksParseContext)).toBe(c.slug);
    });
  }

  it('places each statewide executive by its type', () => {
    expect(resolveOffice(row('Secretary of State'), ksParseContext)).toBe(
      'ks-secretary-of-state-of-kansas',
    );
    expect(resolveOffice(row('Commissioner of Insurance'), ksParseContext)).toBe(
      'ks-commissioner-of-insurance-of-kansas',
    );
    // The context holds no attorney general or treasurer: their rows keep a null hint.
    expect(resolveOffice(row('Attorney General'), ksParseContext)).toBeNull();
    expect(resolveOffice(row('State Treasurer'), ksParseContext)).toBeNull();
  });

  it('places the U.S. senator whose seat is up on the row date', () => {
    expect(resolveOffice(row('United States Senate', {}, PRIMARY), ksParseContext)).toBe(
      'ks-kansas-u-s-senator-class-2',
    );
    // Neither seat has an election on 2027-11-02.
    expect(resolveOffice(row('United States Senate', {}, '2027-11-02'), ksParseContext)).toBeNull();
  });

  it('two offices match gives null', () => {
    // Two State Board of Education offices titled for District 5, neither the only one dated.
    const office = ksParseContext.offices.find(
      (o) => o.slug === 'ks-kansas-state-board-of-education-district-5',
    );
    if (office === undefined) {
      throw new Error('the fixture context has no such office');
    }
    const twice: ParseContext = {
      ...ksParseContext,
      offices: [...ksParseContext.offices, { ...office, slug: `${office.slug}-copy` }],
      elections: [
        ...ksParseContext.elections,
        ...ksParseContext.elections
          .filter((e) => e.officeSlug === office.slug)
          .map((e) => ({ ...e, key: `${e.key}-copy`, officeSlug: `${office.slug}-copy` })),
      ],
    };
    const filing = row('Member, State Board of Education', { district: 5 });
    expect(resolveOffice(filing, ksParseContext)).toBe(office.slug);
    expect(resolveOffice(filing, twice)).toBeNull();
  });

  it('a row no rule matches, or whose office the context lacks, keeps a null hint', () => {
    expect(ksRuleOf(ksOfficeParts('County Commissioner, District 2').office)).toBeNull();
    expect(resolveOffice(row('County Commissioner', { district: 2 }), ksParseContext)).toBeNull();
    // The 11th judicial district's court is not in the fixture context.
    expect(
      resolveOffice(row('District Court Judge', { district: 11, division: 3 }), ksParseContext),
    ).toBeNull();
    // A House district the context lacks, and a legislative row with no district.
    expect(
      resolveOffice(row('Kansas House of Representatives', { district: 9 }), ksParseContext),
    ).toBeNull();
    expect(resolveOffice(row('Kansas House of Representatives'), ksParseContext)).toBeNull();
  });

  it('a magistrate position K.S.A. 20-338 does not place keeps a null hint', () => {
    // The 10th district has no position in 20-338(a); the 4th's position two is the supreme court's choice.
    expect(
      resolveOffice(
        row('District Magistrate Judge', { district: 10, position: 1 }),
        ksParseContext,
      ),
    ).toBeNull();
    expect(ksMagistrateCounty(4, 2)).toBeNull();
    expect(ksMagistrateCounty(25, 7)).toBeNull();
  });

  it('reads the magistrate county of a position', () => {
    expect(ksMagistrateCounty(15, 4)).toBe('Wallace');
    expect(ksMagistrateCounty(12, 3)).toBe('Lincoln');
    expect(ksMagistrateCounty(25, 1)).toBe('Greeley');
    // A district of one position: the list writes it as 0 (no position) or 1.
    expect(ksMagistrateCounty(5, null)).toBe('Chase');
    expect(ksMagistrateCounty(21, 1)).toBe('Clay');
    // A district of several positions needs one.
    expect(ksMagistrateCounty(2, null)).toBeNull();
    expect(ksMagistrateCounty(null, 1)).toBeNull();
    expect(
      resolveOffice(
        row('District Magistrate Judge', { district: 15, position: 4 }),
        ksParseContext,
      ),
    ).toBe('ks-wallace-county-district-magistrate-judge');
    expect(Object.keys(KS_MAGISTRATE_POSITIONS)).toHaveLength(23);
  });

  it('reads the office text back into its cells', () => {
    expect(ksOfficeParts('Member, State Board of Education, District 5')).toEqual({
      office: 'member, state board of education',
      district: 5,
      position: null,
      division: null,
    });
    expect(ksOfficeParts('District Court Judge, District 18, Division 30')).toEqual({
      office: 'district court judge',
      district: 18,
      position: null,
      division: 30,
    });
    expect(ksOfficeParts('Supreme Court Justice, Position 4')).toEqual({
      office: 'supreme court justice',
      district: null,
      position: 4,
      division: null,
    });
    expect(ksOfficeParts('Governor / Lt. Governor').office).toBe('governor / lt. governor');
  });

  it('writes ordinals as the template titles do', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map(ordinal)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '22nd',
      '23rd',
      '31st',
    ]);
  });
});
