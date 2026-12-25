// Idaho statutory "nobody filed" holdover rules. Under Idaho Code § 34-1407(2), no election is
// held for a Title 34 political subdivision when no candidate files; under Idaho Code
// § 59-901(1)(f), a failure to elect creates a vacancy only when there is no incumbent to continue
// in office until a successor is elected and qualified.
import type { Citation, Computed, NoFilerRule, OfficeRef } from '../../types.ts';

const ID_NO_VACANCY_WITH_INCUMBENT: Citation = {
  citation: 'Idaho Code § 59-901(1)(f)',
  sourceUrl:
    'https://legislature.idaho.gov/wp-content/uploads/statutesrules/idstat/Title59/T59CH9.pdf',
  quote:
    'A failure to elect someone at the proper election, there being no incumbent to continue in office until a successor is elected and qualified',
  validFrom: '2025-01-01',
  validTo: null,
};

const ID_TITLE34_NO_ELECTION: Citation = {
  citation: 'Idaho Code § 34-1407(2)',
  sourceUrl:
    'https://legislature.idaho.gov/wp-content/uploads/statutesrules/idstat/Title34/T34CH14.pdf',
  quote:
    'if no candidate has filed within that time, no election shall be held for that political subdivision',
  validFrom: '2025-07-01',
  validTo: null,
};

/**
 * Returns Idaho's statutory outcome when nobody files for an elective office: the sitting
 * incumbent continues in office with no vacancy (for Title 34 school and special districts, no
 * election is held).
 */
export function idNoFilerOutcome({
  office,
}: {
  readonly office: OfficeRef;
}): Computed<NoFilerRule> | null {
  if (office.jurisdictionKind === 'party' || office.jurisdictionKind === 'coop') {
    return null;
  }
  const isTitle34District =
    office.jurisdictionKind === 'school_district' || office.jurisdictionKind === 'special_district';

  return {
    value: {
      outcome: 'incumbent_holds_over',
      createsVacancy: false,
      electionHeld: !isTitle34District,
      ...(isTitle34District ? { secondaryCitation: ID_TITLE34_NO_ELECTION } : {}),
    },
    citation: ID_NO_VACANCY_WITH_INCUMBENT,
  };
}
