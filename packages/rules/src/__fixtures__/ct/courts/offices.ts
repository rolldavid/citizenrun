// The offices Connecticut's courts family fixtures run the rules on, with every OfficeRef key the
// part reads: a judge of probate of a district of several towns (a statewide entry on a county
// union) and of a district of one town (an entry of the town's own government type).
import type { OfficeRef, RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function office(
  templateKey: string,
  jurisdictionKind: OfficeRef['jurisdictionKind'],
  trackSet: string,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId: 'trial-judge',
    jurisdictionKind,
    schedule: 'ct_court_probate',
    trackSet,
    termYears: 4,
    staggerGroup: 'A',
    countyGeoid: null,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** Tobacco Valley Probate District: Bloomfield, East Granby, Suffield and Windsor Locks (§ 45a-2(3)). */
export const PROBATE_DISTRICT = office('probate-tobacco-valley', 'state', 'ct_court_probate_district');
/** West Hartford Probate District: the town of West Hartford alone (§ 45a-2(2)). */
export const PROBATE_TOWN = office('probate-west-hartford', 'township', 'ct_court_probate_town');

export const PROBATE_OFFICES: readonly FixtureOffice[] = [PROBATE_DISTRICT, PROBATE_TOWN];

/** A fixture case id part for an office: its template key. */
export const caseKey = (o: FixtureOffice): string => o.templateKey;
