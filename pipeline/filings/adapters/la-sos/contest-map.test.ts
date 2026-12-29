import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import type { ParseContext } from '../../types.ts';
import { laParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { LA_CONTEST_RULES, resolveOffice } from './contest-map.ts';

/** A row whose office, district and jurisdiction texts are given, on the given election date. */
function row(
  office: string,
  district: string | null,
  jurisdiction: string | null,
  date = '2027-10-09',
): AllowedFilingRow {
  return fixtureFilingRow({
    office_text: office,
    district_text: district,
    jurisdiction_text: jurisdiction,
    election_date: date,
  });
}

/**
 * One case per rule. The export's forms (`OfficeTitle` and `OfficeTitleDescription` as the saved copy
 * writes them) are used for the seats the saved copy lists, with the district number of an office in
 * the context; the other cases take an office's title and its parish or municipality from the
 * context; the school board and municipal council seats, whose context offices stand for the whole
 * body, take the office forms the rules name.
 */
const CASES: readonly {
  rule: string;
  office: string;
  district: string | null;
  jurisdiction: string | null;
  date?: string;
  slug: string;
}[] = [
  {
    rule: 'us-senate',
    office: 'U.S. Senator, Class 2',
    district: null,
    jurisdiction: 'Louisiana',
    date: '2026-11-03',
    slug: 'la-louisiana-u-s-senator-class-2',
  },
  {
    rule: 'us-house',
    office: 'U.S. Representative, Congressional District 1',
    district: null,
    jurisdiction: 'Louisiana',
    date: '2026-11-03',
    slug: 'la-louisiana-u-s-representative-congressional-district-1',
  },
  {
    rule: 'us-house',
    office: 'U. S. Representative',
    district: '1st Congressional District',
    jurisdiction: null,
    date: '2026-11-03',
    slug: 'la-louisiana-u-s-representative-congressional-district-1',
  },
  {
    rule: 'state-senate',
    office: 'State Senator',
    district: '1st Senatorial District',
    jurisdiction: null,
    slug: 'la-louisiana-state-senate-district-1',
  },
  {
    rule: 'municipal',
    office: 'Councilman',
    district: 'District  B, City of Abbeville',
    jurisdiction: 'City of Abbeville',
    slug: 'la-abbeville-city',
  },
  {
    rule: 'state-senate',
    office: 'State Senator',
    district: 'District 1',
    jurisdiction: 'Louisiana',
    slug: 'la-louisiana-state-senate-district-1',
  },
  {
    rule: 'state-house',
    office: 'State Representative, District 1',
    district: null,
    jurisdiction: 'Louisiana',
    slug: 'la-louisiana-state-house-district-1',
  },
  {
    rule: 'statewide',
    office: 'Secretary of State',
    district: null,
    jurisdiction: 'Louisiana',
    slug: 'la-louisiana-secretary-of-state',
  },
  {
    rule: 'statewide',
    office: 'State Treasurer',
    district: null,
    jurisdiction: 'Louisiana',
    slug: 'la-louisiana-state-treasurer',
  },
  {
    rule: 'statewide',
    office: 'Commissioner of Insurance',
    district: null,
    jurisdiction: 'Louisiana',
    slug: 'la-louisiana-commissioner-of-insurance',
  },
  {
    rule: 'public-service-commission',
    office: 'Public Service Commission, District 1',
    district: null,
    jurisdiction: 'Louisiana',
    slug: 'la-louisiana-public-service-commission-district-1',
  },
  {
    rule: 'state-education-board',
    office: 'State Board of Elementary and Secondary Education, District 1',
    district: null,
    jurisdiction: 'Louisiana',
    slug: 'la-louisiana-state-board-of-elementary-and-secondary-education-district-1',
  },
  {
    rule: 'supreme-court',
    office: 'Justice of the Supreme Court, District 1',
    district: null,
    jurisdiction: 'Louisiana',
    slug: 'la-louisiana-justice-of-the-supreme-court-district-1',
  },
  {
    rule: 'parish-office',
    office: 'Acadia Parish Sheriff',
    district: null,
    jurisdiction: 'Acadia Parish',
    slug: 'la-acadia-parish-sheriff',
  },
  {
    rule: 'parish-office',
    office: 'Assessor',
    district: null,
    jurisdiction: 'Acadia Parish',
    slug: 'la-acadia-parish-assessor',
  },
  {
    rule: 'parish-office',
    office: 'Clerk of Court',
    district: null,
    jurisdiction: 'Acadia Parish',
    slug: 'la-acadia-parish-clerk-of-court',
  },
  {
    rule: 'parish-office',
    office: 'Coroner',
    district: null,
    jurisdiction: 'Acadia Parish',
    slug: 'la-acadia-parish-coroner',
  },
  {
    rule: 'school-board',
    office: 'School Board Member',
    district: 'District 5',
    jurisdiction: 'Acadia Parish',
    slug: 'la-acadia-parish-school-district',
  },
  {
    rule: 'municipal',
    office: 'Council Member',
    district: 'District 2',
    jurisdiction: 'City of Abbeville',
    slug: 'la-abbeville-city',
  },
  {
    rule: 'municipal',
    office: 'Mayor',
    district: null,
    jurisdiction: 'City of Baton Rouge',
    slug: 'la-baton-rouge-city-mayor-president-of-the-city-of-baton-rouge-and-parish-of-east-baton-rouge',
  },
];

/** Rules whose office type has no office in Louisiana's stage outputs: their texts match and place nothing. */
const UNPLACED: readonly { rule: string; office: string; district: string | null }[] = [
  { rule: 'parish-council', office: 'Acadia Parish Police Jury Member', district: 'District 3' },
  { rule: 'parish-office', office: 'District Attorney', district: null },
  { rule: 'court-of-appeal', office: 'Judge, Court of Appeal', district: '1st Circuit' },
  { rule: 'parish-president', office: 'Parish President', district: null },
  {
    rule: 'justice-of-the-peace',
    office: 'Justice(s) of the Peace',
    district: 'Justice of the Peace Ward 2',
  },
  { rule: 'constable', office: 'Constable(s)', district: 'Justice of the Peace Ward 2' },
  {
    rule: 'greater-lafourche-port-commission',
    office: 'Member',
    district: 'Greater Lafourche Port Commission, Div. A',
  },
];

describe('the Louisiana contest map', () => {
  for (const c of CASES) {
    it(`contest map: ${c.rule} (${c.office})`, () => {
      expect(resolveOffice(row(c.office, c.district, c.jurisdiction, c.date), laParseContext)).toBe(
        c.slug,
      );
    });
  }

  it('every rule has a case', () => {
    expect(new Set([...CASES, ...UNPLACED].map((c) => c.rule))).toEqual(
      new Set(LA_CONTEST_RULES.map((rule) => rule.id)),
    );
  });

  it('a rule with no office of its type in the context places nothing', () => {
    for (const c of UNPLACED) {
      const text = `${c.office}${c.district === null ? '' : ` ${c.district}`}`.toLowerCase();
      expect(LA_CONTEST_RULES.find((rule) => rule.test.test(text))?.id).toBe(c.rule);
      expect(resolveOffice(row(c.office, c.district, 'Acadia Parish'), laParseContext)).toBeNull();
    }
  });

  it('a parish named with Parish resolves', () => {
    for (const parish of ['Acadia Parish', 'ACADIA PARISH', 'Acadia', 'ACADIA']) {
      expect(resolveOffice(row('Sheriff', null, parish), laParseContext)).toBe(
        'la-acadia-parish-sheriff',
      );
    }
    expect(resolveOffice(row('Sheriff', null, 'Allen Parish'), laParseContext)).toBe(
      'la-allen-parish-sheriff',
    );
  });

  it('two offices match gives null', () => {
    const sheriff = laParseContext.offices.find(
      (office) => office.slug === 'la-acadia-parish-sheriff',
    );
    if (sheriff === undefined) {
      throw new Error('the context has no Acadia sheriff');
    }
    const twice: ParseContext = {
      ...laParseContext,
      offices: [...laParseContext.offices, { ...sheriff, slug: 'zz-fixture-second-sheriff' }],
    };
    // On a date neither has an election, nothing breaks the tie.
    expect(resolveOffice(row('Sheriff', null, 'Acadia Parish', '2030-01-05'), twice)).toBeNull();
    // On the sheriff's own election date, the office holding it wins.
    expect(resolveOffice(row('Sheriff', null, 'Acadia Parish'), twice)).toBe(
      'la-acadia-parish-sheriff',
    );
    // A senator with no class, and no election of either seat on the date, places nothing.
    expect(
      resolveOffice(row('U.S. Senator', null, 'Louisiana', '2027-10-09'), laParseContext),
    ).toBeNull();
    // With no class, the one seat with an election on the date.
    expect(
      resolveOffice(row('U.S. Senator', null, 'Louisiana', '2028-03-25'), laParseContext),
    ).toBe('la-louisiana-u-s-senator-class-3');
  });

  it('places workbook abbreviations, ordinal House districts, plural councilmen, and archived Senate classes', () => {
    expect(resolveOffice(row('PSC', 'District 1', null), laParseContext)).toBe(
      'la-louisiana-public-service-commission-district-1',
    );
    expect(resolveOffice(row('BESE', 'District 1', null), laParseContext)).toBe(
      'la-louisiana-state-board-of-elementary-and-secondary-education-district-1',
    );
    expect(
      resolveOffice(
        row('State Representative', '1st Representative District', null),
        laParseContext,
      ),
    ).toBe('la-louisiana-state-house-district-1');
    expect(
      resolveOffice(
        row('Councilmen at Large', 'City of Abbeville', 'City of Abbeville'),
        laParseContext,
      ),
    ).toBe('la-abbeville-city');
    expect(resolveOffice(row('Mayor-President', null, 'City of Baton Rouge'), laParseContext)).toBe(
      'la-baton-rouge-city-mayor-president-of-the-city-of-baton-rouge-and-parish-of-east-baton-rouge',
    );
    expect(
      resolveOffice(row('U.S. Senator', null, 'Louisiana', '2022-11-08'), laParseContext),
    ).toBe('la-louisiana-u-s-senator-class-3');
  });

  it('matches 2027 closed-primary party tails, ordinal districts, plural school boards, marshals, selectmen, and JP/constable labels', () => {
    expect(
      resolveOffice(
        row('BESE', 'District 1 - Democratic Party', null, '2027-04-17'),
        laParseContext,
      ),
    ).toBe('la-louisiana-state-board-of-elementary-and-secondary-education-district-1');
    expect(
      resolveOffice(
        row('Justice of the Supreme Court', '1st Supreme Court District', null, '2027-04-17'),
        laParseContext,
      ),
    ).toBe('la-louisiana-justice-of-the-supreme-court-district-1');
    expect(
      resolveOffice(
        row('Member(s) of School Board', 'District 5', 'Acadia Parish', '2027-10-09'),
        laParseContext,
      ),
    ).toBe('la-acadia-parish-school-district');
    expect(
      resolveOffice(
        row('Selectman', 'District 1', 'City of Abbeville', '2027-10-09'),
        laParseContext,
      ),
    ).toBe('la-abbeville-city');

    const withParishExtras: ParseContext = {
      ...laParseContext,
      offices: [
        ...laParseContext.offices,
        {
          slug: 'la-acadia-parish-governing-authority',
          title: 'Acadia Parish Governing Authority',
          officeTypeId: 'county-commission',
          jurisdictionKey: 'census:105701',
          districtKey: 'tiger:county:22001',
          seats: 8,
          placeholder: false,
        },
        {
          slug: 'la-acadia-parish-justice-of-the-peace-ward-2',
          title: 'Acadia Parish Justice of the Peace, Ward 2',
          officeTypeId: 'justice-of-the-peace',
          jurisdictionKey: 'census:105701',
          districtKey: 'parent_fallback:census:105701:ward-2',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'la-acadia-parish-constable-ward-2',
          title: 'Acadia Parish Constable, Ward 2',
          officeTypeId: 'county-row-other',
          jurisdictionKey: 'census:105701',
          districtKey: 'parent_fallback:census:105701:ward-2',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    const acadiaUnit = laParseContext.jurisdictions.find((j) => j.name === 'Acadia Parish');
    const ctxWithKey: ParseContext = {
      ...withParishExtras,
      offices: withParishExtras.offices.map((o) =>
        o.slug.startsWith('la-acadia-parish-') &&
        o.jurisdictionKey === 'census:105701' &&
        acadiaUnit
          ? { ...o, jurisdictionKey: acadiaUnit.key }
          : o,
      ),
    };
    expect(resolveOffice(row('Police Juror', 'District 3', 'Acadia Parish'), ctxWithKey)).toBe(
      'la-acadia-parish-governing-authority',
    );
    expect(
      resolveOffice(
        row(
          'Justice(s) of the Peace',
          'Justice of the Peace Ward 2 (2 to be elected)',
          'Acadia Parish',
        ),
        ctxWithKey,
      ),
    ).toBe('la-acadia-parish-justice-of-the-peace-ward-2');
    expect(
      resolveOffice(
        row('Constable(s)', 'Justice of the Peace Ward 2', 'Acadia Parish'),
        ctxWithKey,
      ),
    ).toBe('la-acadia-parish-constable-ward-2');

    const withPort: ParseContext = {
      ...ctxWithKey,
      jurisdictions: [
        ...ctxWithKey.jurisdictions,
        {
          key: 'census:149224',
          kind: 'special_district',
          name: 'Greater Lafourche Port Commission',
          parentKey: null,
        },
      ],
      offices: [
        ...ctxWithKey.offices,
        {
          slug: 'la-greater-lafourche-port-commission-division-a',
          title: 'Greater Lafourche Port Commission, Division A',
          officeTypeId: 'special-district-other',
          jurisdictionKey: 'census:149224',
          districtKey: 'parent_fallback:census:149224:division-a',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    expect(
      resolveOffice(
        row('Member', 'Greater Lafourche Port Commission, Div. A', 'Lafourche Parish'),
        withPort,
      ),
    ).toBe('la-greater-lafourche-port-commission-division-a');
  });

  it('a row outside the rules, or in no known parish, keeps a null hint', () => {
    expect(
      resolveOffice(
        row('Constable', 'Justice of the Peace Ward 1', 'Acadia Parish'),
        laParseContext,
      ),
    ).toBeNull();
    expect(resolveOffice(row('Sheriff', null, 'Nowhere Parish'), laParseContext)).toBeNull();
    expect(resolveOffice(row('Sheriff', null, null), laParseContext)).toBeNull();
  });
});
