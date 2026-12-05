// The judges of probate Maine's courts fixtures run the part on, as data/templates/me/courts.yaml writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

const COMMON = {
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  population: null,
  schedule: 'me_court_probate',
  trackSet: 'me_court_probate',
} as const;

/** York County's judge of probate, elected in 2020 and 2024 on the partisan ballot. */
export const YORK_PROBATE: FixtureOffice = {
  ...COMMON,
  templateKey: 'york-judge-of-probate',
  partisan: true,
};

/** Cumberland County's judge of probate, elected in 2022 and 2026 on the partisan ballot. */
export const CUMBERLAND_PROBATE: FixtureOffice = {
  ...COMMON,
  templateKey: 'cumberland-judge-of-probate',
  partisan: true,
};

/**
 * Somerset County's judge of probate, elected in 2024 and 2028 on the non-partisan ballot; the guides
 * state one non-partisan petition date for every Somerset County office of each even year.
 */
export const SOMERSET_PROBATE: FixtureOffice = {
  ...COMMON,
  templateKey: 'somerset-judge-of-probate',
  partisan: false,
};
