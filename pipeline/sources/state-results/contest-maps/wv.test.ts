import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveOffice } from './wv.ts';

function row(officeText: string, overrides: Partial<AllowedFilingRow> = {}): AllowedFilingRow {
  return {
    name: 'Fixture One',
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
    election_date: '2024-11-05',
    source_url: 'https://results.enr.clarityelections.com/WV/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:WV', kind: 'state', name: 'West Virginia', parentKey: null },
  { key: 'census:540001', kind: 'county', name: 'Kanawha County', parentKey: null },
  { key: 'census:540100', kind: 'city', name: 'Charleston city', parentKey: null },
  {
    key: 'census:540200',
    kind: 'school_district',
    name: 'Kanawha County School District',
    parentKey: null,
  },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'wv-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:WV',
    districtKey: 'tiger:state:54',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wv-cd-2',
    title: 'U.S. Representative, Congressional District 2',
    jurisdictionKey: 'state:WV',
    districtKey: 'tiger:cd:5402',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wv-gov',
    title: 'Governor of West Virginia',
    jurisdictionKey: 'state:WV',
    districtKey: 'tiger:state:54',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wv-sos',
    title: 'West Virginia Secretary of State',
    jurisdictionKey: 'state:WV',
    districtKey: 'tiger:state:54',
    officeTypeId: 'secretary-of-state',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wv-ag',
    title: 'Attorney General of West Virginia',
    jurisdictionKey: 'state:WV',
    districtKey: 'tiger:state:54',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wv-treas',
    title: 'West Virginia State Treasurer',
    jurisdictionKey: 'state:WV',
    districtKey: 'tiger:state:54',
    officeTypeId: 'state-treasurer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wv-aud',
    title: 'West Virginia State Auditor',
    jurisdictionKey: 'state:WV',
    districtKey: 'tiger:state:54',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wv-agr',
    title: 'West Virginia Commissioner of Agriculture',
    jurisdictionKey: 'state:WV',
    districtKey: 'tiger:state:54',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wv-sen-8',
    title: 'State Senator, District 8',
    jurisdictionKey: 'state:WV',
    districtKey: 'tiger:sldu:54008',
    officeTypeId: 'state-senate',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'wv-hod-55',
    title: 'Member of the House of Delegates, District 55',
    jurisdictionKey: 'state:WV',
    districtKey: 'tiger:sldl:54055',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wv-sca',
    title: 'Justice of the Supreme Court of Appeals of West Virginia',
    jurisdictionKey: 'state:WV',
    districtKey: 'tiger:state:54',
    officeTypeId: 'state-appellate-judge',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'wv-ica',
    title: 'Judge of the Intermediate Court of Appeals of West Virginia',
    jurisdictionKey: 'state:WV',
    districtKey: 'tiger:state:54',
    officeTypeId: 'state-appellate-judge',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'wv-circ-13',
    title: 'Judge of the Circuit Court, Thirteenth Judicial Circuit',
    jurisdictionKey: 'state:WV',
    districtKey: 'county_union:WV:court-circuit-13',
    officeTypeId: 'trial-judge',
    seats: 7,
    placeholder: false,
  },
  {
    slug: 'wv-fam-11',
    title: 'Family Court Judge, Eleventh Family Court Circuit',
    jurisdictionKey: 'state:WV',
    districtKey: 'county_union:WV:court-family-11',
    officeTypeId: 'trial-judge',
    seats: 4,
    placeholder: false,
  },
  {
    slug: 'wv-kan-mag',
    title: 'Kanawha County Magistrate',
    jurisdictionKey: 'census:540001',
    districtKey: 'tiger:county:54039',
    officeTypeId: 'trial-judge',
    seats: 10,
    placeholder: false,
  },
  {
    slug: 'wv-kan-comm',
    title: 'Kanawha County Commission',
    jurisdictionKey: 'census:540001',
    districtKey: 'tiger:county:54039',
    officeTypeId: 'county-commission',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'wv-kan-clerk',
    title: 'Kanawha County Clerk',
    jurisdictionKey: 'census:540001',
    districtKey: 'tiger:county:54039',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wv-kan-surveyor',
    title: 'Kanawha County Surveyor',
    jurisdictionKey: 'census:540001',
    districtKey: 'tiger:county:54039',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wv-kan-pros',
    title: 'Kanawha County Prosecuting Attorney',
    jurisdictionKey: 'census:540001',
    districtKey: 'tiger:county:54039',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wv-kan-cc',
    title: 'Kanawha County Circuit Clerk',
    jurisdictionKey: 'census:540001',
    districtKey: 'tiger:county:54039',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wv-kan-boe',
    title: 'Kanawha County School District Board of Education',
    jurisdictionKey: 'census:540200',
    districtKey: 'tiger:unsd:5400600',
    officeTypeId: 'school-board',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'wv-char-mayor',
    title: 'Charleston city Mayor',
    jurisdictionKey: 'census:540100',
    districtKey: 'tiger:place:5414600',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wv-char-treasurer',
    title: 'Charleston city Treasurer',
    jurisdictionKey: 'census:540100',
    districtKey: 'tiger:place:5414600',
    officeTypeId: 'city-officer',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wv-char-judge',
    title: 'Charleston city Municipal Judge',
    jurisdictionKey: 'census:540100',
    districtKey: 'tiger:place:5414600',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wv-char-at-large',
    title: 'Charleston city Council At-Large',
    jurisdictionKey: 'census:540100',
    districtKey: 'tiger:place:5414600',
    officeTypeId: 'city-council',
    seats: 6,
    placeholder: false,
  },
  {
    slug: 'wv-char-ward-1',
    title: 'Charleston city Council, Ward 1',
    jurisdictionKey: 'census:540100',
    districtKey: 'parent_fallback:census:540100:ward-1',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wv-char-ward-20',
    title: 'Charleston city Council, Ward 20',
    jurisdictionKey: 'census:540100',
    districtKey: 'parent_fallback:census:540100:ward-20',
    officeTypeId: 'city-council',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'wv-kan-cd',
    title: 'Capitol Conservation District Supervisors, Kanawha County',
    jurisdictionKey: 'census:540300',
    districtKey: 'census:540300',
    officeTypeId: 'soil-water-conservation-board',
    seats: 5,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'WV',
  today: '2026-12-01',
  checkedAt: '2026-12-01T00:00:00Z',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('WV results contest map', () => {
  it('resolves federal, statewide executive, and legislative contests', () => {
    expect(resolveOffice(row('U.S. Senator'), PARSE)).toBe('wv-us-sen-c1');
    expect(resolveOffice(row('U.S. House of Representatives - District 2'), PARSE)).toBe('wv-cd-2');
    expect(resolveOffice(row('Governor'), PARSE)).toBe('wv-gov');
    expect(resolveOffice(row('Secretary of State'), PARSE)).toBe('wv-sos');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('wv-ag');
    expect(resolveOffice(row('State Treasurer'), PARSE)).toBe('wv-treas');
    expect(resolveOffice(row('State Auditor'), PARSE)).toBe('wv-aud');
    expect(resolveOffice(row('Commissioner of Agriculture'), PARSE)).toBe('wv-agr');
    expect(resolveOffice(row('State Senate - District 8 - Unexpired'), PARSE)).toBe('wv-sen-8');
    expect(resolveOffice(row('House of Delegates - District 55'), PARSE)).toBe('wv-hod-55');
  });

  it('resolves Supreme Court of Appeals, Intermediate Court, Circuit, Family, and Magistrate courts', () => {
    expect(resolveOffice(row('Justice of the Supreme Court of Appeals, Division 1'), PARSE)).toBe(
      'wv-sca',
    );
    expect(resolveOffice(row('Judge of the Intermediate Court of Appeals'), PARSE)).toBe('wv-ica');
    expect(resolveOffice(row('Circuit Court Judge - District 13, Division 2'), PARSE)).toBe(
      'wv-circ-13',
    );
    expect(resolveOffice(row('Family Court Judge - District 11, Division 1'), PARSE)).toBe(
      'wv-fam-11',
    );
    expect(
      resolveOffice(row('Magistrate, Division 4', { jurisdiction_text: 'Kanawha County' }), PARSE),
    ).toBe('wv-kan-mag');
  });

  it('resolves county officers, school boards, municipal, and conservation district contests', () => {
    expect(
      resolveOffice(row('County Commissioner', { jurisdiction_text: 'Kanawha County' }), PARSE),
    ).toBe('wv-kan-comm');
    for (const commVariant of [
      'For County Commissioner - Eastern District',
      'County Commisioner',
      'County Commissioner - 6 Year Term',
      'County Commissioner - Magisterial District 2',
      'Commissioner of the County Commission (Unexpired Term)',
    ]) {
      expect(
        resolveOffice(row(commVariant, { jurisdiction_text: 'Kanawha County' }), PARSE),
        commVariant,
      ).toBe('wv-kan-comm');
    }
    expect(
      resolveOffice(
        row('Clerk of the County Commission', { jurisdiction_text: 'Kanawha County' }),
        PARSE,
      ),
    ).toBe('wv-kan-clerk');
    expect(
      resolveOffice(row('Surveyor of Lands', { jurisdiction_text: 'Kanawha County' }), PARSE),
    ).toBe('wv-kan-surveyor');
    expect(
      resolveOffice(row('Prosecuting Attorney', { jurisdiction_text: 'Kanawha County' }), PARSE),
    ).toBe('wv-kan-pros');
    expect(resolveOffice(row('Kanawha County Circuit Clerk'), PARSE)).toBe('wv-kan-cc');
    expect(
      resolveOffice(
        row('Nonpartisan Board of Education', { jurisdiction_text: 'Kanawha County' }),
        PARSE,
      ),
    ).toBe('wv-kan-boe');
    expect(resolveOffice(row('City of Charleston Mayor'), PARSE)).toBe('wv-char-mayor');
    expect(resolveOffice(row('FOR MAYOR CITY OF CHARLESTON'), PARSE)).toBe('wv-char-mayor');
    expect(resolveOffice(row('FOR TREASURER CITY OF CHARLESTON'), PARSE)).toBe('wv-char-treasurer');
    expect(resolveOffice(row('FOR MUNICIPAL JUDGE CITY OF CHARLESTON'), PARSE)).toBe(
      'wv-char-judge',
    );
    expect(resolveOffice(row('FOR CITY COUNCIL AT LARGE CITY OF CHARLESTON'), PARSE)).toBe(
      'wv-char-at-large',
    );
    expect(resolveOffice(row('FOR CITY COUNCIL WARD 1 CITY OF CHARLESTON'), PARSE)).toBe(
      'wv-char-ward-1',
    );
    expect(resolveOffice(row('FOR CITY COUNCIL WARD 20 CITY OF CHARLESTON'), PARSE)).toBe(
      'wv-char-ward-20',
    );
    expect(
      resolveOffice(
        row('Conservation District Supervisor', { jurisdiction_text: 'Kanawha County' }),
        PARSE,
      ),
    ).toBe('wv-kan-cd');
  });

  it('rejects presidential, amendments, levies, and wrong state', () => {
    expect(resolveOffice(row('President and Vice President'), PARSE)).toBeNull();
    expect(resolveOffice(row('Amendment 1'), PARSE)).toBeNull();
    expect(resolveOffice(row('County Excess Levy'), PARSE)).toBeNull();
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'VA' })).toBeNull();
  });
});
