// The court offices Nevada's courts fixtures run the module on, as data/templates/nv/courts.yaml writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

const JUSTICE: FixtureOffice = {
  templateKey: 'supreme-court-seat-a',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: false,
  population: null,
  termYears: 6,
  schedule: 'nv_court_supreme',
  trackSet: 'nv_court_judicial',
};

/** Supreme Court Seat A, up in 2022. */
export const SUPREME_SEAT_A: FixtureOffice = JUSTICE;
/** Supreme Court Seat C, up in 2024. */
export const SUPREME_SEAT_C: FixtureOffice = { ...JUSTICE, templateKey: 'supreme-court-seat-c' };
/** Supreme Court Seat B, up in 2026. */
export const SUPREME_SEAT_B: FixtureOffice = { ...JUSTICE, templateKey: 'supreme-court-seat-b' };

/** Court of Appeals Department 1, up in 2022. */
export const APPEALS_DEPARTMENT_1: FixtureOffice = {
  ...JUSTICE,
  templateKey: 'court-of-appeals-department-1',
  schedule: 'nv_court_appeals',
};

/** Eighth Judicial District, Department 1, up in 2026. */
export const CLARK_DEPARTMENT_1: FixtureOffice = {
  ...JUSTICE,
  templateKey: 'district-court-judge-8-department-1',
  officeTypeId: 'trial-judge',
  schedule: 'nv_court_district',
};

/** Eighth Judicial District, Family Division, Department A, up in 2026. */
export const CLARK_FAMILY_A: FixtureOffice = {
  ...CLARK_DEPARTMENT_1,
  templateKey: 'district-court-judge-8-family-department-a',
};
