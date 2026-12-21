// The statewide family's offices the Rhode Island fixtures run the part on, as
// data/templates/ri/statewide.yaml writes them: the general officers on their four-year schedule,
// the General Assembly and the federal offices on their even-year schedules, each with the
// declaration of candidacy and nomination papers. Not a fixture file; the fixtures import it.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['cases'][number]['office'];

function office(templateKey: string, officeTypeId: string, schedule: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    partisan: true,
    schedule,
    trackSet: 'ri_partisan',
  };
}

export const GOVERNOR = office('governor', 'governor', 'ri_statewide');
export const LIEUTENANT_GOVERNOR = office(
  'lieutenant-governor',
  'statewide-executive-other',
  'ri_statewide',
);
export const SECRETARY_OF_STATE = office('secretary-of-state', 'secretary-of-state', 'ri_statewide');
export const ATTORNEY_GENERAL = office('attorney-general', 'attorney-general', 'ri_statewide');
export const GENERAL_TREASURER = office('general-treasurer', 'state-treasurer', 'ri_statewide');
export const US_SENATE = office('us-senate', 'us-senate', 'ri_primary_general');
export const US_HOUSE = office('us-house', 'us-house', 'ri_primary_general');
export const STATE_SENATE = office('state-senate', 'state-senate', 'ri_legislature');
export const STATE_HOUSE = office('state-house', 'state-house', 'ri_legislature');

/** The general officers, elected in 2022 and 2026 and not in 2024. */
export const GENERAL_OFFICERS: readonly FixtureOffice[] = [
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  SECRETARY_OF_STATE,
  ATTORNEY_GENERAL,
  GENERAL_TREASURER,
];

/** The offices elected every even year. */
export const EVEN_YEAR_OFFICES: readonly FixtureOffice[] = [
  US_SENATE,
  US_HOUSE,
  STATE_SENATE,
  STATE_HOUSE,
];

/** Every office of the family that files on the partisan tracks. */
export const ALL_OFFICES: readonly FixtureOffice[] = [...GENERAL_OFFICERS, ...EVEN_YEAR_OFFICES];

/** Alternates the two primary parties over a list of offices. */
export const partyOf = (index: number): string => (index % 2 === 0 ? 'democratic' : 'republican');
