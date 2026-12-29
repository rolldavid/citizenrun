import { describe, expect, it } from 'vitest';
import type { LegistarBody } from '../../sources/legistar-model.ts';
import {
  isNonMemberRecord,
  isVacancyRecord,
  mainBody,
  matchRecord,
  officeLabel,
  recordRole,
  seatLabel,
} from './match.ts';
import type { LocalOffice } from './match.ts';

function body(id: string, name: string, active = true): LegistarBody {
  return { id, name, typeName: null, active };
}

function record(title: string | null, memberType: string | null = 'Member') {
  return { title, memberType, personName: 'Fixture Member 1' };
}

const city = (slug: string, officeTypeId: string, label: string | null = null): LocalOffice => ({
  slug,
  officeTypeId,
  jurisdictionKind: 'city',
  label,
});

const WARDS: readonly LocalOffice[] = [
  city('zz-fixtureville-mayor', 'mayor'),
  city('zz-fixtureville-city-council-district-1', 'city-council', 'district-1'),
  city('zz-fixtureville-city-council-district-2', 'city-council', 'District 2'),
  city('zz-fixtureville-city-council-district-3', 'city-council', 'district-3'),
];

describe('mainBody', () => {
  it('the main body is the busiest council', () => {
    const bodies = [
      body('10', 'Planning Commission'),
      body('12', 'City Council'),
      body('14', 'Finance Committee'),
    ];
    const counts = new Map([
      ['10', 12],
      ['12', 40],
      ['14', 90],
    ]);
    // The committee is busier but is no council; the council is busier than the commission.
    expect(mainBody(bodies, counts)).toBe('12');
  });

  it('an inactive body is never chosen and a tie goes to the lowest id', () => {
    const bodies = [
      body('30', 'City Council', false),
      body('21', 'Board of Aldermen'),
      body('9', 'Town Council'),
    ];
    const counts = new Map([
      ['30', 100],
      ['21', 5],
      ['9', 5],
    ]);
    expect(mainBody(bodies, counts)).toBe('9');
    expect(mainBody([body('1', 'Finance Committee')], new Map())).toBeNull();
  });
});

describe('records', () => {
  it('a mayor record holds the mayor office', () => {
    expect(recordRole({ title: 'Mayor' }, 'city')).toBe('mayor');
    expect(recordRole({ title: 'Mayor' }, 'county')).toBe('seat');
    expect(recordRole({ title: 'County Executive.' }, 'county')).toBe('county_executive');
    expect(recordRole({ title: 'County Judge' }, 'county')).toBe('county_executive');
    expect(matchRecord(record('Mayor'), WARDS)).toEqual({
      slug: 'zz-fixtureville-mayor',
      seatLabel: null,
    });
  });

  it('a district title gives the seat', () => {
    expect(seatLabel(record('Councilmember, District 3'))).toBe('District 3');
    expect(matchRecord(record('Councilmember, District 3'), WARDS)).toEqual({
      slug: 'zz-fixtureville-city-council-district-3',
      seatLabel: 'District 3',
    });
    // A label read from the member type, against an office labelled by its title.
    expect(matchRecord(record('Councilmember', 'District 2'), WARDS)).toEqual({
      slug: 'zz-fixtureville-city-council-district-2',
      seatLabel: 'District 2',
    });
    const places: readonly LocalOffice[] = [
      city('zz-fixtureville-city-council-place-1', 'city-council', 'Place 1'),
      city('zz-fixtureville-city-council-place-2', 'city-council', 'Place 2'),
    ];
    expect(seatLabel(record('Council Member, Place 2'))).toBe('Place 2');
    expect(matchRecord(record('Council Member, Place 2'), places)).toEqual({
      slug: 'zz-fixtureville-city-council-place-2',
      seatLabel: 'Place 2',
    });
  });

  it('an at-large body takes every seat record', () => {
    const atLarge = [
      city('zz-fixtureville-mayor', 'mayor'),
      city('zz-fixtureville-city-council', 'city-council'),
    ];
    for (const title of ['Councilmember', 'Council President', 'Councilmember, Position 4']) {
      expect(matchRecord(record(title), atLarge)).toEqual({
        slug: 'zz-fixtureville-city-council',
        seatLabel: null,
      });
    }
  });

  it('a record with no readable label is seat_unknown', () => {
    expect(matchRecord(record('Council President', 'Chair'), WARDS)).toEqual({
      unmatched: 'seat_unknown',
    });
    // A label no office has.
    expect(matchRecord(record('Councilmember, District 9'), WARDS)).toEqual({
      unmatched: 'seat_unknown',
    });
    expect(matchRecord(record('Councilmember, District 3'), [])).toEqual({
      unmatched: 'no_office',
    });
    expect(
      matchRecord(record('Mayor'), [city('zz-fixtureville-city-council', 'city-council')]),
    ).toEqual({ unmatched: 'no_office' });
  });

  it('a vacant record is a vacancy', () => {
    for (const name of [
      'Vacant',
      ' VACANCY ',
      'vacant seat',
      'Vacant (District 3)',
      'Vacancy - Ward 2',
    ]) {
      expect(isVacancyRecord({ personName: name })).toBe(true);
    }
    for (const name of ['Fixture Vacanti', 'Vacantly Member', 'Fixture Member 1']) {
      expect(isVacancyRecord({ personName: name })).toBe(false);
    }
  });

  it('a clerk, staff or non-voting member type is no member', () => {
    expect(isNonMemberRecord({ memberType: 'Clerk' })).toBe(true);
    expect(isNonMemberRecord({ memberType: 'Council Staff' })).toBe(true);
    expect(isNonMemberRecord({ memberType: 'Non-Voting Member' })).toBe(true);
    expect(isNonMemberRecord({ memberType: 'Member' })).toBe(false);
    expect(isNonMemberRecord({ memberType: null })).toBe(false);
  });

  it("an office's label comes from its title, else its ward or fallback district key", () => {
    expect(officeLabel('Fixtureville City Council Ward 4', 'tiger:place:9900100')).toBe('Ward 4');
    expect(officeLabel('Fixtureville City Council', 'ward:9900100:ward-4')).toBe('ward-4');
    expect(officeLabel(null, 'parent_fallback:census:990002:district-1')).toBe('district-1');
    expect(
      officeLabel('Fixtureville City Council', 'parent_fallback:census:990002:all'),
    ).toBeNull();
    expect(officeLabel('Fixtureville City Council', 'tiger:place:9900100')).toBeNull();
  });

  it('matches case-insensitive, punctuated, zero-padded, abbreviated and ordinal Legistar seat labels and alderperson/selectboard bodies', () => {
    expect(mainBody([body('5', 'Board of Alderpersons')], new Map([['5', 10]]))).toBe('5');
    expect(mainBody([body('6', 'Selectboard')], new Map([['6', 10]]))).toBe('6');
    expect(recordRole({ title: 'City Mayor' }, 'city')).toBe('mayor');
    expect(recordRole({ title: 'Village Mayor' }, 'city')).toBe('mayor');
    expect(recordRole({ title: 'Mayor Pro Tem' }, 'city')).toBe('seat');
    expect(recordRole({ title: 'County Judge-Executive' }, 'county')).toBe('county_executive');

    expect(seatLabel(record('COUNCILMEMBER, DISTRICT 3'))).toBe('District 3');
    expect(seatLabel(record('Councilmember Dist. 02'))).toBe('District 2');
    expect(seatLabel(record('Alderperson, 3rd District'))).toBe('District 3');
    expect(seatLabel(record('Alderperson, Second Ward'))).toBe('Ward 2');
    expect(seatLabel(record('Council Member, District #1'))).toBe('District 1');
    expect(seatLabel(record('Council Member, District No. 03'))).toBe('District 3');
    expect(seatLabel(record('Director, Division 2'))).toBe('Division 2');
    // Ordinary words following a seat kind must not become seat labels.
    expect(seatLabel(record('District Office'))).toBeNull();
    expect(seatLabel(record('Ward Member'))).toBeNull();

    expect(matchRecord(record('COUNCILMEMBER, DIST. 03'), WARDS)).toEqual({
      slug: 'zz-fixtureville-city-council-district-3',
      seatLabel: 'District 3',
    });
    expect(matchRecord(record('Councilmember, 2nd District'), WARDS)).toEqual({
      slug: 'zz-fixtureville-city-council-district-2',
      seatLabel: 'District 2',
    });
    // A ward label still does not match a district office.
    expect(matchRecord(record('Alderperson, 2nd Ward'), WARDS)).toEqual({
      unmatched: 'seat_unknown',
    });
  });

  it('keeps New England town officer boards off the select board while preserving county and township supervisors and village trustees', () => {
    // mainBody excludes specialized boards that share supervisor/trustee/commissioner words
    // while keeping real county/township Boards of Supervisors, Select Boards, and Village Trustees.
    expect(
      mainBody(
        [
          body('1', 'Supervisors of the Checklist'),
          body('2', 'Trustees of Trust Funds'),
          body('3', 'Trustees of Public Funds'),
          body('4', 'Cemetery Trustees'),
          body('5', 'Library Trustees'),
          body('6', 'Road Commissioners'),
        ],
        new Map([
          ['1', 50],
          ['2', 40],
          ['3', 30],
          ['4', 20],
          ['5', 15],
          ['6', 10],
        ]),
      ),
    ).toBeNull();
    expect(
      mainBody(
        [body('1', 'Supervisors of the Checklist'), body('2', 'Select Board')],
        new Map([
          ['1', 80],
          ['2', 12],
        ]),
      ),
    ).toBe('2');
    expect(mainBody([body('10', 'Board of Supervisors')], new Map([['10', 25]]))).toBe('10');
    expect(mainBody([body('11', 'Village Board of Trustees')], new Map([['11', 25]]))).toBe('11');

    const township = (
      slug: string,
      officeTypeId: string,
      title?: string,
      label: string | null = null,
    ): LocalOffice => ({
      slug,
      officeTypeId,
      jurisdictionKind: 'township',
      label,
      ...(title === undefined ? {} : { title }),
    });

    const newEnglandTownOffices: readonly LocalOffice[] = [
      township('nh-amherst-selectman', 'township-board', 'Selectman, Amherst town'),
      township(
        'nh-amherst-checklist',
        'township-officer',
        'Supervisor of the checklist, Amherst town',
      ),
      township(
        'nh-amherst-trust-funds',
        'township-officer',
        'Trustee of trust funds, Amherst town',
      ),
      township('nh-amherst-library', 'township-officer', 'Library trustee, Amherst town'),
      township('nh-amherst-moderator', 'township-officer', 'Town moderator, Amherst town'),
      township('vt-peru-lister', 'township-officer', 'Lister, Peru town'),
      township('vt-peru-auditor', 'township-officer', 'Auditor, Peru town'),
      township('vt-peru-constable', 'township-officer', 'First constable, Peru town'),
    ];

    expect(matchRecord(record('Selectman'), newEnglandTownOffices)).toEqual({
      slug: 'nh-amherst-selectman',
      seatLabel: null,
    });
    expect(matchRecord(record('Select Board Member'), newEnglandTownOffices)).toEqual({
      slug: 'nh-amherst-selectman',
      seatLabel: null,
    });
    expect(matchRecord(record('Supervisor of the Checklist'), newEnglandTownOffices)).toEqual({
      slug: 'nh-amherst-checklist',
      seatLabel: null,
    });
    expect(matchRecord(record('Trustee of the Trust Funds'), newEnglandTownOffices)).toEqual({
      slug: 'nh-amherst-trust-funds',
      seatLabel: null,
    });
    expect(matchRecord(record('Trustee of Public Funds'), newEnglandTownOffices)).toEqual({
      slug: 'nh-amherst-trust-funds',
      seatLabel: null,
    });
    expect(matchRecord(record('Library Trustee'), newEnglandTownOffices)).toEqual({
      slug: 'nh-amherst-library',
      seatLabel: null,
    });
    expect(matchRecord(record('Town Meeting Moderator'), newEnglandTownOffices)).toEqual({
      slug: 'nh-amherst-moderator',
      seatLabel: null,
    });
    expect(matchRecord(record('Lister'), newEnglandTownOffices)).toEqual({
      slug: 'vt-peru-lister',
      seatLabel: null,
    });
    expect(matchRecord(record('Town Auditor'), newEnglandTownOffices)).toEqual({
      slug: 'vt-peru-auditor',
      seatLabel: null,
    });
    expect(matchRecord(record('First Constable'), newEnglandTownOffices)).toEqual({
      slug: 'vt-peru-constable',
      seatLabel: null,
    });

    // When a town only has a Select Board modeled (no matching officer office), NONE of the
    // New England officer or side-board titles may fall through onto the Select Board.
    const selectBoardOnly: readonly LocalOffice[] = [
      township('nh-sample-selectman', 'township-board', 'Selectman, Sample town'),
    ];
    for (const nonSelectBoardTitle of [
      'Supervisor of the Checklist',
      'Supervisors of the Checklist',
      'Trustee of Trust Funds',
      'Trustee of Public Funds',
      'Cemetery Trustees',
      'Cemetery Commissioner',
      'Road Commissioner',
      'Highway Commissioner',
      'Library Trustee',
      'Lister',
      'Town Auditor',
      'Town Moderator',
      'First Constable',
      'Second Constable',
      'Deputy Lister',
      'Planning Board Member',
      'Zoning Board of Adjustment',
      'Water Commissioner',
      'Sewer Commissioner',
      'Finance Committee Member',
      'Budget Committee Member',
      'School Board Member',
    ]) {
      expect(
        matchRecord(record(nonSelectBoardTitle), selectBoardOnly),
        nonSelectBoardTitle,
      ).toEqual({
        unmatched: 'no_office',
      });
    }

    // Real governing Supervisors (counties and MI/PA townships) and Village/Township Trustees
    // continue to match their governing boards cleanly.
    const countySupervisors: readonly LocalOffice[] = [
      {
        slug: 'ca-sample-county-supervisor-district-1',
        officeTypeId: 'county-commission',
        jurisdictionKind: 'county',
        label: 'District 1',
      },
      {
        slug: 'ca-sample-county-supervisor-district-2',
        officeTypeId: 'county-commission',
        jurisdictionKind: 'county',
        label: 'District 2',
      },
    ];
    expect(matchRecord(record('Supervisor, District 2', 'Supervisor'), countySupervisors)).toEqual({
      slug: 'ca-sample-county-supervisor-district-2',
      seatLabel: 'District 2',
    });

    const miTownshipBoard: readonly LocalOffice[] = [
      township('mi-sample-township-board', 'township-board'),
    ];
    expect(matchRecord(record('Township Supervisor', 'Supervisor'), miTownshipBoard)).toEqual({
      slug: 'mi-sample-township-board',
      seatLabel: null,
    });
    expect(matchRecord(record('Supervisor', 'Member'), miTownshipBoard)).toEqual({
      slug: 'mi-sample-township-board',
      seatLabel: null,
    });
    expect(matchRecord(record('Township Trustee', 'Member'), miTownshipBoard)).toEqual({
      slug: 'mi-sample-township-board',
      seatLabel: null,
    });

    const villageBoard: readonly LocalOffice[] = [city('il-sample-village-board', 'city-council')];
    expect(matchRecord(record('Village Trustee', 'Trustee'), villageBoard)).toEqual({
      slug: 'il-sample-village-board',
      seatLabel: null,
    });
  });
});
