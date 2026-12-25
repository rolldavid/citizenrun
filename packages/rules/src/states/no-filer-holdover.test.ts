import { describe, expect, it } from 'vitest';
import { rulesFor } from '../rules-for.ts';
import type { OfficeRef } from '../types.ts';

function makeOffice(
  overrides: Partial<OfficeRef> & Pick<OfficeRef, 'state' | 'jurisdictionKind'>,
): OfficeRef {
  return {
    templateKey: 'council',
    officeTypeId: 'city-council',
    countyGeoid: null,
    partisan: false,
    schedule: 'local',
    trackSet: 'nonpartisan',
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

describe('statutory no-filer holdover rules for WA, ID, and SD', () => {
  it('keeps the sitting member in office for WA cities, schools, and general districts under RCW 29A.24.201', () => {
    const wa = rulesFor('WA');

    for (const kind of ['city', 'school_district', 'special_district'] as const) {
      const rule = wa?.noFilerOutcome?.({
        office: makeOffice({
          state: 'WA',
          jurisdictionKind: kind,
          templateKey: 'water-sewer-commissioner',
        }),
      });
      expect(rule).not.toBeNull();
      expect(rule?.value).toEqual({
        outcome: 'incumbent_holds_over',
        createsVacancy: false,
        electionHeld: false,
      });
      expect(rule?.citation.citation).toBe('RCW 29A.24.201');
      expect(rule?.citation.sourceUrl).toBe(
        'https://app.leg.wa.gov/RCW/default.aspx?cite=29A.24.201',
      );
    }

    // Diking and drainage districts are the statutory exception under RCW 85.38.
    const diking = wa?.noFilerOutcome?.({
      office: makeOffice({
        state: 'WA',
        jurisdictionKind: 'special_district',
        templateKey: 'diking-drainage-commissioner',
        officeTypeId: 'special-district-other',
      }),
    });
    expect(diking?.value).toEqual({
      outcome: 'vacant_at_term_end',
      createsVacancy: true,
      electionHeld: false,
    });
    expect(diking?.citation.citation).toBe('RCW 85.38');

    // Statewide offices are not covered by the local lapse rule.
    expect(
      wa?.noFilerOutcome?.({ office: makeOffice({ state: 'WA', jurisdictionKind: 'state' }) }),
    ).toBeNull();
  });

  it('keeps the sitting member in office for ID schools and special districts under Idaho Code §§ 59-901(1)(f) and 34-1407(2)', () => {
    const id = rulesFor('ID');

    const school = id?.noFilerOutcome?.({
      office: makeOffice({
        state: 'ID',
        jurisdictionKind: 'school_district',
        templateKey: 'school-trustee',
        officeTypeId: 'school-board',
      }),
    });
    expect(school?.value.outcome).toBe('incumbent_holds_over');
    expect(school?.value.createsVacancy).toBe(false);
    expect(school?.value.electionHeld).toBe(false);
    expect(school?.citation.citation).toBe('Idaho Code § 59-901(1)(f)');
    expect(school?.value.secondaryCitation?.citation).toBe('Idaho Code § 34-1407(2)');

    const city = id?.noFilerOutcome?.({
      office: makeOffice({ state: 'ID', jurisdictionKind: 'city' }),
    });
    expect(city?.value.outcome).toBe('incumbent_holds_over');
    expect(city?.value.createsVacancy).toBe(false);
    expect(city?.value.secondaryCitation).toBeUndefined();

    // Party offices are outside Title 59 elective public-office holdover.
    expect(
      id?.noFilerOutcome?.({ office: makeOffice({ state: 'ID', jurisdictionKind: 'party' }) }),
    ).toBeNull();
  });

  it('keeps the sitting member acting for SD municipalities and schools while routing water project districts to board appointment', () => {
    const sd = rulesFor('SD');

    const school = sd?.noFilerOutcome?.({
      office: makeOffice({ state: 'SD', jurisdictionKind: 'school_district' }),
    });
    expect(school?.value).toEqual({
      outcome: 'incumbent_holds_over_until_filled',
      createsVacancy: false,
      electionHeld: false,
    });
    expect(school?.citation.citation).toBe('SDCL 13-8-22');

    const city = sd?.noFilerOutcome?.({
      office: makeOffice({ state: 'SD', jurisdictionKind: 'city' }),
    });
    expect(city?.value).toEqual({
      outcome: 'incumbent_holds_over_until_filled',
      createsVacancy: false,
      electionHeld: false,
    });
    expect(city?.citation.citation).toBe('SDCL 9-13-14.3');

    const waterProject = sd?.noFilerOutcome?.({
      office: makeOffice({
        state: 'SD',
        jurisdictionKind: 'special_district',
        templateKey: 'water-project-district-director',
        officeTypeId: 'water-district-board',
      }),
    });
    expect(waterProject?.value).toEqual({
      outcome: 'board_appoints',
      createsVacancy: true,
      electionHeld: false,
    });
    expect(waterProject?.citation.citation).toBe('SDCL 46A-18-26');
  });
});
