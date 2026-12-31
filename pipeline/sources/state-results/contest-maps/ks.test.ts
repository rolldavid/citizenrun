import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice, resolveOfficeWithSeat, stripKsCountyBracket } from './ks.ts';

function row(officeText: string, overrides: Partial<AllowedFilingRow> = {}): AllowedFilingRow {
  return {
    name: 'Fixture Candidate',
    first_name: null,
    middle_name: null,
    last_name: null,
    suffix: null,
    office_text: officeText,
    district_text: null,
    jurisdiction_text: null,
    party: null,
    filed_on: null,
    status: 'filed',
    election_date: '2026-11-03',
    source_url: 'https://www.jocoelection.org/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:KS', kind: 'state', name: 'Kansas', parentKey: null },
  { key: 'census:208110', kind: 'city', name: 'Prairie Village city', parentKey: null },
  { key: 'census:193349', kind: 'city', name: 'Colwich city', parentKey: null },
  { key: 'census:164874', kind: 'city', name: 'Andale city', parentKey: null },
  { key: 'census:164876', kind: 'city', name: 'Garden Plain city', parentKey: null },
  { key: 'census:164878', kind: 'city', name: 'Park City city', parentKey: null },
  { key: 'census:164740', kind: 'city', name: 'Park city', parentKey: null },
  { key: 'census:164870', kind: 'city', name: 'Russell city', parentKey: null },
  { key: 'census:164758', kind: 'city', name: 'Humboldt city', parentKey: null },
  { key: 'census:164759', kind: 'city', name: 'Hutchinson city', parentKey: null },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'ks-prairie-village-city-mayor',
    title: 'Prairie Village city Mayor',
    jurisdictionKey: 'census:208110',
    districtKey: 'census:208110',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ks-colwich-city-city-council',
    title: 'Colwich city City Council',
    jurisdictionKey: 'census:193349',
    districtKey: 'census:193349',
    officeTypeId: 'city-council',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'ks-andale-city-city-council',
    title: 'Andale city City Council',
    jurisdictionKey: 'census:164874',
    districtKey: 'census:164874',
    officeTypeId: 'city-council',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'ks-garden-plain-city-city-council',
    title: 'Garden Plain city City Council',
    jurisdictionKey: 'census:164876',
    districtKey: 'census:164876',
    officeTypeId: 'city-council',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'ks-park-city-city-mayor',
    title: 'Park City city Mayor',
    jurisdictionKey: 'census:164878',
    districtKey: 'census:164878',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ks-park-city-mayor',
    title: 'Park city Mayor',
    jurisdictionKey: 'census:164740',
    districtKey: 'census:164740',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ks-russell-city-city-council-ward-2',
    title: 'Russell city City Council, Ward 2',
    jurisdictionKey: 'census:164870',
    districtKey: 'parent_fallback:census:164870:ward-2',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ks-humboldt-city-city-council-ward-1-position-1',
    title: 'Humboldt city City Council, Ward 1 Position 1',
    jurisdictionKey: 'census:164758',
    districtKey: 'parent_fallback:census:164758:ward-1-position-1',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ks-humboldt-city-city-council-ward-1-position-2',
    title: 'Humboldt city City Council, Ward 1 Position 2',
    jurisdictionKey: 'census:164758',
    districtKey: 'parent_fallback:census:164758:ward-1-position-2',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ks-hutchinson-city-city-council-northeast-district',
    title: 'Hutchinson city City Council, Northeast District',
    jurisdictionKey: 'census:164759',
    districtKey: 'parent_fallback:census:164759:northeast-district',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'ks-hutchinson-city-city-council',
    title: 'Hutchinson city City Council',
    jurisdictionKey: 'census:164759',
    districtKey: 'census:164759',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'KS',
  today: '2027-01-11',
  checkedAt: '2027-01-11T00:00:00Z',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('KS results contest map municipal resolution', () => {
  it('resolves Prairie Village Mayor and Sedgwick even-year city council contests', () => {
    expect(resolveOffice(row('Prairie Village Mayor (Vote for 1)'), PARSE)).toBe(
      'ks-prairie-village-city-mayor',
    );
    expect(resolveOffice(row('Mayor - Prairie Village'), PARSE)).toBe(
      'ks-prairie-village-city-mayor',
    );
    expect(resolveOffice(row('Colwich City Council (Vote for 2)'), PARSE)).toBe(
      'ks-colwich-city-city-council',
    );
    expect(resolveOffice(row('City of Andale - City Council'), PARSE)).toBe(
      'ks-andale-city-city-council',
    );
    expect(resolveOffice(row('Garden Plain City Council'), PARSE)).toBe(
      'ks-garden-plain-city-city-council',
    );
    expect(resolveOffice(row('Russell City Council Ward 2'), PARSE)).toBe(
      'ks-russell-city-city-council-ward-2',
    );
  });

  it('keeps Park City distinct from Park without stripping the literal word City', () => {
    expect(resolveOffice(row('Park City Mayor'), PARSE)).toBe('ks-park-city-city-mayor');
    expect(resolveOffice(row('Park Mayor'), PARSE)).toBe('ks-park-city-mayor');
  });

  it('matches compound ward-position and directional seats strictly without falling back to an unrelated ward', () => {
    expect(resolveOffice(row('Humboldt City Council Ward 1 Position 1'), PARSE)).toBe(
      'ks-humboldt-city-city-council-ward-1-position-1',
    );
    expect(resolveOffice(row('Humboldt City Council Ward 1 Position 2'), PARSE)).toBe(
      'ks-humboldt-city-city-council-ward-1-position-2',
    );
    expect(resolveOffice(row('Hutchinson City Council Northeast District'), PARSE)).toBe(
      'ks-hutchinson-city-city-council-northeast-district',
    );
    expect(resolveOffice(row('Hutchinson City Council At-Large'), PARSE)).toBe(
      'ks-hutchinson-city-city-council',
    );
    // Asking for Ward 3 when only Ward 2 exists must return null, never overwrite Ward 2.
    expect(resolveOffice(row('Russell City Council Ward 3'), PARSE)).toBeNull();
    expect(
      resolveOffice(row('Russell City Council', { district_text: 'Ward 3' }), PARSE),
    ).toBeNull();
  });

  it('resolves numbered district judge divisions and county or district magistrate positions', () => {
    const courtParse: ParseContext = {
      ...PARSE,
      offices: [
        {
          slug: 'ks-kansas-district-judge-10th-judicial-district-division-1',
          title: 'District Judge, 10th Judicial District, Division 1',
          jurisdictionKey: 'state:KS',
          districtKey: 'county_union:KS:court-district-10',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ks-kansas-district-judge-10th-judicial-district-division-22',
          title: 'District Judge, 10th Judicial District, Division 22',
          jurisdictionKey: 'state:KS',
          districtKey: 'county_union:KS:court-district-10',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ks-kansas-district-judge-12th-judicial-district-division-1',
          title: 'District Judge, 12th Judicial District, Division 1',
          jurisdictionKey: 'state:KS',
          districtKey: 'county_union:KS:court-district-12',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ks-kansas-district-judge-12th-judicial-district-division-2',
          title: 'District Judge, 12th Judicial District, Division 2',
          jurisdictionKey: 'state:KS',
          districtKey: 'county_union:KS:court-district-12',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ks-kansas-district-judge-24th-judicial-district',
          title: 'District Judge, 24th Judicial District',
          jurisdictionKey: 'state:KS',
          districtKey: 'county_union:KS:court-district-24',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ks-cherokee-county-district-magistrate-judge',
          title: 'Cherokee County District Magistrate Judge',
          jurisdictionKey: 'census:104500',
          districtKey: 'tiger:county:20021',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ks-kansas-district-magistrate-judge-11th-judicial-district-position-2',
          title: 'District Magistrate Judge, 11th Judicial District, Position 2',
          jurisdictionKey: 'state:KS',
          districtKey: 'county_union:KS:court-district-11',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ks-kansas-district-magistrate-judge-10th-judicial-district-position-1',
          title: 'District Magistrate Judge, 10th Judicial District, Position 1',
          jurisdictionKey: 'state:KS',
          districtKey: 'county_union:KS:court-district-10',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ks-kansas-district-magistrate-judge-25th-judicial-district-position-7',
          title: 'District Magistrate Judge, 25th Judicial District, Position 7',
          jurisdictionKey: 'state:KS',
          districtKey: 'county_union:KS:court-district-25',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ks-kansas-district-magistrate-judge-27th-judicial-district',
          title: 'District Magistrate Judge, 27th Judicial District',
          jurisdictionKey: 'state:KS',
          districtKey: 'county_union:KS:court-district-27',
          officeTypeId: 'trial-judge',
          seats: 1,
          placeholder: false,
        },
      ],
    };
    expect(resolveOffice(row('District Court Judge 10-1'), courtParse)).toBe(
      'ks-kansas-district-judge-10th-judicial-district-division-1',
    );
    expect(resolveOffice(row('District Court Judge 10-22'), courtParse)).toBe(
      'ks-kansas-district-judge-10th-judicial-district-division-22',
    );
    expect(resolveOffice(row('District Court Judge 10-7'), courtParse)).toBeNull();
    expect(resolveOffice(row('District Court Judge 12'), courtParse)).toBe(
      'ks-kansas-district-judge-12th-judicial-district-division-1',
    );
    expect(resolveOffice(row('District Court Judge 12-2'), courtParse)).toBe(
      'ks-kansas-district-judge-12th-judicial-district-division-2',
    );
    expect(resolveOffice(row('District Court Judge 24'), courtParse)).toBe(
      'ks-kansas-district-judge-24th-judicial-district',
    );
    expect(resolveOffice(row('District Magistrate Judge 11'), courtParse)).toBe(
      'ks-cherokee-county-district-magistrate-judge',
    );
    expect(resolveOffice(row('District Magistrate Judge 11-2'), courtParse)).toBe(
      'ks-kansas-district-magistrate-judge-11th-judicial-district-position-2',
    );
    expect(resolveOffice(row('District Magistrate Judge 10-1'), courtParse)).toBe(
      'ks-kansas-district-magistrate-judge-10th-judicial-district-position-1',
    );
    expect(resolveOffice(row('District Magistrate Judge 25-7'), courtParse)).toBe(
      'ks-kansas-district-magistrate-judge-25th-judicial-district-position-7',
    );
    expect(resolveOffice(row('District Magistrate Judge 27'), courtParse)).toBe(
      'ks-kansas-district-magistrate-judge-27th-judicial-district',
    );
    expect(
      resolveOffice(row('District Judge, 10th Judicial District, Division 1'), courtParse),
    ).toBe('ks-kansas-district-judge-10th-judicial-district-division-1');
  });

  it('strips trailing county-in-brackets from Kansas improvement districts and disambiguates by bracketed county', () => {
    expect(
      stripKsCountyBracket('Crestview Country Club Improvement District (Sedgwick County)'),
    ).toEqual({ name: 'Crestview Country Club Improvement District', county: 'sedgwick' });
    expect(stripKsCountyBracket('Meadowlark Improvement District [Butler]')).toEqual({
      name: 'Meadowlark Improvement District',
      county: 'butler',
    });

    const specialParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...JURISDICTIONS,
        { key: 'census:200173', kind: 'county', name: 'Sedgwick County', parentKey: null },
        { key: 'census:200015', kind: 'county', name: 'Butler County', parentKey: null },
        {
          key: 'census:209901',
          kind: 'special_district',
          name: 'Crestview Country Club Improvement District',
          parentKey: 'census:200173',
        },
        {
          key: 'census:209902',
          kind: 'special_district',
          name: 'Meadowlark Improvement District',
          parentKey: 'census:200173',
        },
        {
          key: 'census:209903',
          kind: 'special_district',
          name: 'Meadowlark Improvement District',
          parentKey: 'census:200015',
        },
      ],
      offices: [
        ...OFFICES,
        {
          slug: 'ks-crestview-improvement-board',
          title: 'Crestview Country Club Improvement District Board',
          jurisdictionKey: 'census:209901',
          districtKey: 'census:209901',
          officeTypeId: 'special-district-other',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'ks-meadowlark-sedgwick-board',
          title: 'Meadowlark Improvement District Board',
          jurisdictionKey: 'census:209902',
          districtKey: 'census:209902',
          officeTypeId: 'special-district-other',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'ks-meadowlark-butler-board',
          title: 'Meadowlark Improvement District Board',
          jurisdictionKey: 'census:209903',
          districtKey: 'census:209903',
          officeTypeId: 'special-district-other',
          seats: 3,
          placeholder: false,
        },
      ],
    };

    expect(
      resolveOffice(
        row(
          'Crestview Country Club Improvement District (Sedgwick County) - Special District Board',
        ),
        specialParse,
      ),
    ).toBe('ks-crestview-improvement-board');
    expect(
      resolveOffice(
        row('Meadowlark Improvement District [Butler] - Special District Board'),
        specialParse,
      ),
    ).toBe('ks-meadowlark-butler-board');
    expect(
      resolveOffice(
        row('Meadowlark Improvement District (Sedgwick County) - Special District Board'),
        specialParse,
      ),
    ).toBe('ks-meadowlark-sedgwick-board');

    // Sole multi-seat city council board accepts seat-labeled contest with canonical seatLabel.
    expect(resolveOfficeWithSeat(row('Colwich City Council Ward 2'), specialParse)).toEqual({
      officeSlug: 'ks-colwich-city-city-council',
      seatLabel: 'ward-2',
    });
  });
});
