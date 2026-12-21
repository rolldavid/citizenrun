import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import type { ParseContext } from '../../types.ts';
import { scParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { scCountyOf, scDistrictText, scOfficeText } from './adapter.ts';
import {
  SC_OFFICE_RULES,
  scCountyKey,
  scCountySchoolDistrictKey,
  scDistrictNumber,
  scOfficeOfRow,
  resolveOffice,
} from './contest-map.ts';

/** A row of the given cells, its office text as the adapter writes it. */
function row(office: string, counties = '', date = '2026-11-03') {
  const county = scCountyOf(counties);
  return fixtureFilingRow({
    office_text: scOfficeText(office, county),
    district_text: scDistrictText(office),
    jurisdiction_text: county,
    election_date: date,
  });
}

/** One case per rule: the cells as the list writes them and the slug the rule places. */
const CASES: readonly {
  rule: string;
  office: string;
  counties?: string;
  date?: string;
  slug: string;
}[] = [
  {
    rule: 'us-senate',
    office: 'U.S. Senate',
    // Two Senate seats; only the class 2 seat is elected on 2026-11-03 in the context.
    slug: 'sc-south-carolina-u-s-senator-class-2',
  },
  {
    rule: 'us-house',
    office: 'U.S. House of Representatives, District 6',
    counties: 'ALLENDALE, BAMBERG, CALHOUN',
    slug: 'sc-south-carolina-u-s-representative-congressional-district-6',
  },
  {
    rule: 'statewide-executive',
    office: 'Governor and Lieutenant Governor',
    slug: 'sc-governor-of-south-carolina',
  },
  {
    rule: 'state-senate',
    // The 2024 general's spelling; the 2026 lists name no Senate seat.
    office: 'State Senate, District 2',
    date: '2028-11-07',
    slug: 'sc-south-carolina-state-senate-district-2',
  },
  {
    rule: 'state-house',
    office: 'State House of Representatives, District 2',
    counties: 'OCONEE',
    slug: 'sc-south-carolina-state-house-district-2',
  },
  {
    rule: 'solicitor',
    office: 'Solicitor Circuit 13',
    counties: 'GREENVILLE, PICKENS',
    slug: 'sc-south-carolina-solicitor-13th-judicial-circuit',
  },
  {
    rule: 'county-row-office',
    office: 'Probate Judge',
    counties: 'HORRY',
    slug: 'sc-horry-county-probate-judge',
  },
  {
    rule: 'county-council-district',
    office: 'County Council, District 4',
    counties: 'BERKELEY',
    slug: 'sc-berkeley-county-council-district-4',
  },
  {
    rule: 'county-council-at-large',
    office: 'County Council at Large',
    counties: 'HORRY',
    // The context's Horry council: eleven district seats and the chairman, who is the executive.
    slug: 'sc-horry-county-council-at-large-fixture',
  },
  {
    rule: 'school-board-district',
    office: 'School Board, District 6',
    counties: 'BERKELEY',
    slug: 'sc-berkeley-county-school-district-board-of-education-district-6',
  },
  {
    rule: 'school-board-at-large',
    office: 'School Board At Large',
    counties: 'BERKELEY',
    slug: 'sc-berkeley-county-school-district-board-of-education-at-large',
  },
  {
    rule: 'soil-water-district',
    office: 'Soil and Water District Commission',
    counties: 'HORRY',
    slug: 'sc-horry-conservation-fixture',
  },
];

const unit = {
  key: 'census:999999',
  kind: 'special_district',
  name: 'Horry County Soil and Water Conservation District',
  parentKey: null,
};
const conservation = {
  slug: 'sc-horry-conservation-fixture',
  title: `${unit.name} Commissioners`,
  jurisdictionKey: unit.key,
  districtKey: 'county_approx:census:999999',
  officeTypeId: 'soil-water-conservation-board',
  seats: 3,
  placeholder: false,
};
const ballot = {
  key: 'fixture-ballot',
  officeSlug: conservation.slug,
  date: '2026-11-03',
  kind: 'general',
  party: null,
} as const;

/** The fixture context with test-made conservation and at-large council seats in Horry County (fixture only). */
const withAtLarge: ParseContext = {
  ...scParseContext,
  jurisdictions: [...scParseContext.jurisdictions, unit],
  elections: [...scParseContext.elections, ballot],
  offices: [
    ...scParseContext.offices,
    conservation,
    {
      slug: 'sc-horry-county-council-at-large-fixture',
      title: 'Horry County Council, At Large',
      jurisdictionKey: 'census:134414',
      districtKey: 'tiger:county:45051',
      officeTypeId: 'county-commission',
      seats: 1,
      placeholder: false,
    },
  ],
};

describe('the South Carolina contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(SC_OFFICE_RULES.map((rule) => rule.id));
  });

  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      expect(resolveOffice(row(c.office, c.counties, c.date), withAtLarge)).toBe(c.slug);
    });
  }

  it.each(['Soil and Water', 'Soil and', 'Soil'])(
    'places the %s Conservation District by county',
    (soil) => {
      const name = `Horry County ${soil} Conservation District`;
      expect(
        resolveOffice(row('Soil and Water District Commission', 'HORRY'), {
          ...withAtLarge,
          jurisdictions: [...scParseContext.jurisdictions, { ...unit, name }],
          offices: [{ ...conservation, title: `${name} Commissioners` }],
        }),
      ).toBe(conservation.slug);
    },
  );

  it('requires one county, one conservation district and its exact commission office', () => {
    const label = 'Soil and Water District Commission';
    const filing = row(label, 'HORRY');
    for (const other of [
      row(label),
      row(label, 'HORRY, BERKELEY'),
      row(label, 'BERKELEY'),
      row('Watershed Conservation District, Buck Creek', 'HORRY'),
      { ...filing, district_text: 'District 3' },
      { ...filing, party: 'democratic' },
      { ...filing, office_text: label },
    ]) {
      expect(resolveOffice(other, withAtLarge)).toBeNull();
    }
    const fails = (change: Partial<ParseContext>) => {
      expect(resolveOffice(filing, { ...withAtLarge, ...change })).toBeNull();
    };
    fails({ state: 'VA' });
    fails({ jurisdictions: [unit] });
    fails({ jurisdictions: [...withAtLarge.jurisdictions, { ...unit, key: 'census:999998' }] });
    fails({ offices: [conservation, { ...conservation, slug: 'another-office' }] });
    fails({ offices: [conservation, { ...conservation, jurisdictionKey: 'census:999998' }] });
    for (const change of [
      { placeholder: true },
      { districtKey: 'tiger:county:45051' },
      { title: 'Commissioners' },
      { jurisdictionKey: 'census:134414' },
      { officeTypeId: 'county-commission' },
    ]) {
      fails({ offices: [{ ...conservation, ...change }] });
    }
  });

  it('requires one nonpartisan general election on the commission filing date', () => {
    const filing = row('Soil and Water District Commission', 'HORRY');
    const reject = (elections: ParseContext['elections']) => {
      expect(resolveOffice(filing, { ...withAtLarge, elections })).toBeNull();
    };
    reject([]);
    reject([ballot, { ...ballot, key: 'other-ballot' }]);
    reject([{ ...ballot, date: '2028-11-07' }]);
    reject([{ ...ballot, party: 'democratic' }]);
    reject([{ ...ballot, kind: 'primary' }]);
  });

  it('two offices match gives null', () => {
    // Two Senate seats, neither elected on the special primary's date.
    expect(resolveOffice(row('U.S. Senate', '', '2026-08-11'), scParseContext)).toBeNull();
  });

  it('places every statewide executive office and the running mate', () => {
    const slug = (office: string) => resolveOffice(row(office), scParseContext);
    expect(slug('Governor')).toBe('sc-governor-of-south-carolina');
    expect(slug('Lieutenant Governor')).toBe('sc-lieutenant-governor-of-south-carolina');
    expect(slug('Secretary of State')).toBe('sc-secretary-of-state-of-south-carolina');
    expect(slug('Attorney General')).toBe('sc-attorney-general-of-south-carolina');
    expect(slug('State Treasurer')).toBe('sc-south-carolina-state-treasurer');
    expect(slug('Comptroller General')).toBe('sc-south-carolina-comptroller-general');
    expect(slug('Commissioner of Agriculture')).toBe(
      'sc-south-carolina-commissioner-of-agriculture',
    );
    expect(slug('State Superintendent of Education')).toBe(
      'sc-south-carolina-state-superintendent-of-education',
    );
  });

  it('places the county row offices and the council and school board spellings', () => {
    const slug = (office: string, county: string) =>
      resolveOffice(row(office, county), scParseContext);
    expect(slug('Sheriff', 'ALLENDALE')).toBe('sc-allendale-county-sheriff');
    expect(slug('Auditor', 'MCCORMICK')).toBe('sc-mccormick-county-auditor');
    expect(slug('County Treasurer', 'GREENVILLE')).toBe('sc-greenville-county-treasurer');
    expect(slug('Clerk of Court', 'BERKELEY')).toBe('sc-berkeley-county-clerk-of-court');
    expect(slug('Coroner', 'HORRY')).toBe('sc-horry-county-coroner');
    expect(slug('County Supervisor', 'BERKELEY')).toBe('sc-berkeley-county-supervisor');
    expect(slug('County Council Chair', 'HORRY')).toBe('sc-horry-county-council-chairman');
    expect(slug('County Council District 3', 'HORRY')).toBe('sc-horry-county-council-district-3');
    expect(slug('County Council District, District 5', 'BERKELEY')).toBe(
      'sc-berkeley-county-council-district-5',
    );
    expect(slug('School Board of Trustees District 9', 'CHARLESTON')).toBe(
      'sc-charleston-county-school-district-board-of-trustees-district-9',
    );
    expect(slug('Board of Education District, District 2', 'BERKELEY')).toBe(
      'sc-berkeley-county-school-district-board-of-education-district-2',
    );
  });

  it('a placeholder, a district the context lacks, a missing county and an office outside the rules give null', () => {
    const slug = (office: string, county: string) =>
      resolveOffice(row(office, county), scParseContext);
    // Allendale's council is the template's placeholder: no rule places on it.
    expect(slug('County Council, District 2', 'ALLENDALE')).toBeNull();
    // Greenville's council districts are numbered 1 to 12 in the context.
    expect(slug('County Council, District 17', 'GREENVILLE')).toBeNull();
    // A county the context does not hold, and a multi-county district for a county office.
    expect(slug('Sheriff', 'AIKEN')).toBeNull();
    expect(slug('Sheriff', 'AIKEN, BARNWELL')).toBeNull();
    // A county the context holds that has no school district of its own name.
    expect(slug('School Board, District 4', 'ALLENDALE')).toBeNull();
    // The base context lacks the special districts.
    expect(slug('Soil and Water District Commission', 'HORRY')).toBeNull();
    expect(slug('Watershed Conservation District, Buck Creek', 'HORRY')).toBeNull();
    // A district the context lacks.
    expect(
      resolveOffice(row('State House of Representatives, District 99'), scParseContext),
    ).toBeNull();
  });

  it('reads the office, the district number and the county keys from the cells', () => {
    expect(scOfficeOfRow(row('County Council, District 11', 'HORRY'))).toBe(
      'county council, district 11',
    );
    expect(scOfficeOfRow(row('U.S. Senate'))).toBe('u.s. senate');
    expect(scDistrictNumber('State House of Representatives, District 012')).toBe('12');
    expect(scDistrictNumber('Solicitor Circuit 9')).toBe('9');
    expect(scDistrictNumber('Sheriff')).toBeNull();
    expect(scCountyKey('Horry County', scParseContext)).toBe('census:134414');
    expect(scCountyKey('Mccormick County', scParseContext)).toBe('census:174863');
    expect(scCountyKey(null, scParseContext)).toBeNull();
    expect(scCountySchoolDistrictKey('Charleston County', scParseContext)).toBe('census:118585');
    expect(scCountySchoolDistrictKey('Horry County', scParseContext)).toBeNull();
  });
});
