// The school committee offices the Rhode Island schools family's fixtures run the part on, as
// data/templates/ri/schools.yaml writes them: a committee elected on party tickets and one elected
// without party marks (the two placeholder entries), Newport's committee and Providence's elected
// school board members. Not a fixture file; the fixtures import it.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['cases'][number]['office'];

function office(
  templateKey: string,
  schedule: string,
  trackSet: string,
  partisan: boolean | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId: 'school-board',
    jurisdictionKind: 'school_district',
    partisan,
    schedule,
    trackSet,
  };
}

/** A committee elected on party tickets (the entry `town-school-committee`). */
export const TOWN_COMMITTEE = office(
  'town-school-committee',
  'ri_school_committee',
  'ri_school_partisan',
  null,
);
/** A committee elected without party marks (the entry `nonpartisan-school-committee`). */
export const NONPARTISAN_COMMITTEE = office(
  'nonpartisan-school-committee',
  'ri_school_nonpartisan',
  'ri_school_nonpartisan',
  null,
);
/** Newport's seven members, elected at large every two years. */
export const NEWPORT = office(
  'newport-school-committee',
  'ri_school_nonpartisan',
  'ri_school_nonpartisan',
  false,
);
/** Providence's five elected members, by region, every four years from 2024. */
export const PROVIDENCE = office(
  'providence-school-board',
  'ri_school_providence',
  'ri_school_nonpartisan',
  false,
);

/** The offices on the nonpartisan track whose schedule elects every even year. */
export const EVEN_YEAR_NONPARTISAN: readonly FixtureOffice[] = [NONPARTISAN_COMMITTEE, NEWPORT];
