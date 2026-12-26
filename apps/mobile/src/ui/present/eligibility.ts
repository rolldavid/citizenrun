import type { OfficeDetail, TFunction } from '@citizenrun/shared';

/** One rule of who can run for an office, as its answer and a run plan send it. */
export type EligibilityCheck = NonNullable<OfficeDetail['eligibility']>[number];

/** One requirement in words; its value is data and is never translated. */
export function eligibilityRequirement(check: EligibilityCheck, t: TFunction): string {
  const { value } = check;
  switch (check.kind) {
    case 'min_age':
      return t('run:eligibility.kind.minAge', { value });
    case 'residency':
      return t('run:eligibility.kind.residency', { value });
    case 'registered_voter':
      return t('run:eligibility.kind.registeredVoter', { value });
    case 'party_member':
      return t('run:eligibility.kind.partyMember', { value });
    case 'outside_employment_ban':
      return t('run:eligibility.kind.outsideEmploymentBan', { value });
    case 'resign_to_run':
      return t('run:eligibility.kind.resignToRun', { value });
    case 'other':
    default:
      // `other`, and a kind a newer server sends.
      return t('run:eligibility.kind.other', { value });
  }
}
