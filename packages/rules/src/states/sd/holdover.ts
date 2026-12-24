// South Dakota statutory "nobody filed" holdover rules. In South Dakota school districts
// (SDCL 13-8-22) and municipalities (SDCL 9-13-14.3), the sitting incumbent continues to act in an
// official capacity until the seat is filled rather than leaving an empty seat. Water project
// districts (SDCL 46A-18-26) are an explicit exception where remaining directors appoint within 30
// days.
import type { Citation, Computed, NoFilerRule, OfficeRef } from '../../types.ts';

const SD_SCHOOL_HOLDOVER: Citation = {
  citation: 'SDCL 13-8-22',
  sourceUrl: 'https://sdlegislature.gov/api/Statutes/13-8-22.html',
  quote:
    'the term shall be deemed vacant, and the incumbent shall continue to act in an official capacity until the vacancy is filled',
  validFrom: '2025-01-01',
  validTo: null,
};

const SD_MUNICIPAL_HOLDOVER: Citation = {
  citation: 'SDCL 9-13-14.3',
  sourceUrl: 'https://sdlegislature.gov/api/Statutes/9-13-14.3.html',
  quote:
    'The elected official whose term has expired shall continue to act in an official capacity until the vacancy is filled',
  validFrom: '2025-01-01',
  validTo: null,
};

const SD_WATER_PROJECT_APPOINT: Citation = {
  citation: 'SDCL 46A-18-26',
  sourceUrl: 'https://sdlegislature.gov/api/Statutes/46A-18-26.html',
  quote:
    "Any vacancy in an expired term for which no candidate's nominating petition has been filed pursuant to § 46A-18-25 shall be filled by appointment within thirty days of the election by the remaining directors",
  validFrom: '2025-01-01',
  validTo: null,
};

/**
 * Returns South Dakota's statutory outcome when nobody files for a local office.
 */
export function sdNoFilerOutcome({
  office,
}: {
  readonly office: OfficeRef;
}): Computed<NoFilerRule> | null {
  if (office.jurisdictionKind === 'school_district') {
    return {
      value: {
        outcome: 'incumbent_holds_over_until_filled',
        createsVacancy: false,
        electionHeld: false,
      },
      citation: SD_SCHOOL_HOLDOVER,
    };
  }
  if (office.jurisdictionKind === 'city') {
    return {
      value: {
        outcome: 'incumbent_holds_over_until_filled',
        createsVacancy: false,
        electionHeld: false,
      },
      citation: SD_MUNICIPAL_HOLDOVER,
    };
  }
  if (office.jurisdictionKind === 'special_district') {
    const label = `${office.templateKey} ${office.officeTypeId}`.toLowerCase();
    if (/water[-_\s]?project/u.test(label)) {
      return {
        value: {
          outcome: 'board_appoints',
          createsVacancy: true,
          electionHeld: false,
        },
        citation: SD_WATER_PROJECT_APPOINT,
      };
    }
  }
  return null;
}
