// The fixture offices of Wyoming's school and education family: only the keys the part reads.
import type { OfficeRef } from '../../../types.ts';

export type FixtureOffice = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

/** A school district's board of trustees (W.S. 22-22-102(a)). */
export const SCHOOL_BOARD: FixtureOffice = {
  templateKey: 'school-board',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'wy_school_trustee',
  trackSet: 'wy_school_nonpartisan',
};

/** A community college district's board (W.S. 21-18-308(a), 22-22-102(a)). */
export const COLLEGE_BOARD: FixtureOffice = {
  templateKey: 'community-college-board',
  officeTypeId: 'community-college-board',
  jurisdictionKind: 'school_district',
  schedule: 'wy_school_college',
  trackSet: 'wy_school_nonpartisan',
};

/** The Superintendent of Public Instruction (Wyo. Const. art. 4, § 11). */
export const SUPERINTENDENT: FixtureOffice = {
  templateKey: 'superintendent-of-public-instruction',
  officeTypeId: 'state-education-board',
  jurisdictionKind: 'state',
  schedule: 'wy_school_superintendent',
  trackSet: 'wy_school_partisan',
};

/** The trustees' two boards, with their case names. */
export const TRUSTEE_BOARDS = [
  ['school-board', SCHOOL_BOARD],
  ['college-board', COLLEGE_BOARD],
] as const;
