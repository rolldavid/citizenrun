// The statewide family's offices the New Jersey fixtures run the part on, as
// data/templates/nj/statewide.yaml writes them, and the shapes the fixture files share. Not a
// fixture file; the fixtures import it.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['cases'][number]['office'];
type Contest = RulesFixture['contests'][number];
type Case = RulesFixture['cases'][number];

function office(
  templateKey: string,
  officeTypeId: string,
  schedule: string,
  trackSet = 'nj_partisan',
): FixtureOffice {
  return { templateKey, officeTypeId, jurisdictionKind: 'state', partisan: true, schedule, trackSet };
}

/** Elected in 2025 and every fourth year after (art. XI, § III, ¶ 1). */
export const GOVERNOR = office('governor', 'governor', 'nj_governor');
/** Elected conjointly with the Governor, with no primary (art. V, § I, ¶ 4). */
export const LIEUTENANT_GOVERNOR = office(
  'lieutenant-governor',
  'statewide-executive-other',
  'nj_lieutenant_governor',
  'nj_lieutenant_governor',
);
/** Elected in the odd years ending in 1, 3 and 7. */
export const STATE_SENATE = office('state-senate', 'state-senate', 'nj_senate');
/** Every odd year. */
export const STATE_HOUSE = office('state-house', 'state-house', 'nj_assembly');
/** Every even year. */
export const US_SENATE = office('us-senate', 'us-senate', 'nj_federal');
/** Every even year. */
export const US_HOUSE = office('us-house', 'us-house', 'nj_federal');

/** The parties with primaries, in the part's order. */
const PARTIES = ['democratic', 'republican'] as const;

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
    year: Number(general.slice(0, 4)),
    expect: [
      ...PARTIES.map((party) => ({ date: primary, kind: 'primary' as const, party })),
      { date: general, kind: 'general', party: null },
    ],
    quote,
  };
}

/** The Lieutenant Governor's contest list: the general election alone. */
export function generalOnly(
  id: string,
  office: FixtureOffice,
  general: string,
  quote: string,
): Contest {
  return {
    id,
    office,
    year: Number(general.slice(0, 4)),
    expect: [{ date: general, kind: 'general', party: null }],
    quote,
  };
}

/** A primary case: the primary nominating petition, due before 4 p.m. */
export function primaryCase(
  id: string,
  office: FixtureOffice,
  primary: string,
  party: string,
  due: string,
  quote: string,
): Case {
  return {
    id,
    office,
    contest: { date: primary, kind: 'primary', party },
    expect: [{ track: 'party_primary', closesOn: due, petitionDue: due, closesTime: '16:00' }],
    quote,
  };
}

/**
 * A general-election case: the independent petition, due before 4 p.m. on the primary's day, and
 * the last day to decline the nomination.
 */
export function generalCase(
  id: string,
  office: FixtureOffice,
  general: string,
  primary: string,
  decline: string,
  quote: string,
): Case {
  return {
    id,
    office,
    contest: { date: general, kind: 'general', party: null },
    expect: [
      {
        track: 'independent',
        closesOn: primary,
        petitionDue: primary,
        closesTime: '16:00',
        withdrawalDeadline: decline,
      },
    ],
    quote,
  };
}
