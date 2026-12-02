// The fixture offices of California's fixtures: only the keys the module reads. The term is the
// office's own, which the module reads to give an office its schedule's years (D-923).
import type { OfficeRef } from '../../types.ts';

type Office = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

/** A Member of the Assembly: two-year terms (Cal. Const. art. IV, § 2(a)(2)), voter-nominated. */
export const STATE_HOUSE: Office = {
  templateKey: 'state-house',
  officeTypeId: 'state-house',
  jurisdictionKind: 'state',
  schedule: 'ca_statewide_primary',
  trackSet: 'ca_voter_nominated',
  termYears: 2,
};

/** A member of a county central committee, elected at the presidential primary (Elections Code § 7225). */
export const COUNTY_CENTRAL_COMMITTEE: Office = {
  templateKey: 'county-central-committee',
  officeTypeId: 'party-committee',
  jurisdictionKind: 'party',
  schedule: 'ca_presidential_primary_committee',
  trackSet: 'ca_party_committee',
};

/** A justice of a court of appeal standing for retention (Cal. Const. art. VI, § 16). */
export const COURT_OF_APPEAL: Office = {
  templateKey: 'court-of-appeal-justice',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  schedule: 'ca_statewide_general',
  trackSet: 'ca_judicial',
  termYears: 12,
};

/** A superior court judge, elected countywide for six years (Cal. Const. art. VI, § 16(c)). */
export const SUPERIOR_COURT: Office = {
  templateKey: 'superior-court-judge',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  schedule: 'ca_judicial',
  trackSet: 'ca_superior_court',
  termYears: 6,
};
