// The statewide family's offices the New York fixtures run the part on, as
// data/templates/ny/statewide.yaml writes them, and the shapes the fixture files share. Not a
// fixture file; the fixtures import it.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['cases'][number]['office'];
type Contest = RulesFixture['contests'][number];
type Case = RulesFixture['cases'][number];
type TrackExpect = Case['expect'][number];

function office(templateKey: string, officeTypeId: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    districtKey: null,
    partisan: true,
    schedule: 'ny_primary_general',
    trackSet: 'ny_partisan',
  };
}

/** Elected in 2022, 2026, 2030. */
export const GOVERNOR = office('governor', 'governor');
/** Nominated at its own primary, elected jointly with the Governor. */
export const LIEUTENANT_GOVERNOR = office('lieutenant-governor', 'statewide-executive-other');
/** Elected with the Governor. */
export const ATTORNEY_GENERAL = office('attorney-general', 'attorney-general');
/** Elected with the Governor. */
export const COMPTROLLER = office('comptroller', 'state-treasurer');
/** Elected in 2022, 2024 and 2028 (each seat every six years). */
export const US_SENATE = office('us-senate', 'us-senate');
/** Every even year. */
export const US_HOUSE = office('us-house', 'us-house');
/** Every even year. */
export const STATE_SENATE = office('state-senate', 'state-senate');
/** Every even year. */
export const STATE_HOUSE = office('state-house', 'state-house');

/** The parties with primaries, in the part's order. */
const PARTIES = ['democratic', 'republican', 'conservative', 'working_families'] as const;

/** One contest list: a primary per party on `primary`, then the general on `general`. */
export function contestsOf(
  id: string,
  office: FixtureOffice,
  primary: string,
  general: string,
  quote: string,
): Contest {
  return {
    id,
    office,
    year: Number(primary.slice(0, 4)),
    expect: [
      ...PARTIES.map((party) => ({ date: primary, kind: 'primary' as const, party })),
      { date: general, kind: 'general', party: null },
    ],
    quote,
  };
}

/** A primary case: the designating petition and the opportunity-to-ballot petition. */
export function primaryCase(
  id: string,
  office: FixtureOffice,
  primary: string,
  party: string,
  designating: TrackExpect,
  opportunity: TrackExpect,
  quote: string,
): Case {
  return {
    id,
    office,
    contest: { date: primary, kind: 'primary', party },
    expect: [designating, opportunity],
    quote,
  };
}

/** A general-election case: the independent nominating petition. */
export function generalCase(
  id: string,
  office: FixtureOffice,
  general: string,
  independent: TrackExpect,
  quote: string,
): Case {
  return {
    id,
    office,
    contest: { date: general, kind: 'general', party: null },
    expect: [independent],
    quote,
  };
}
