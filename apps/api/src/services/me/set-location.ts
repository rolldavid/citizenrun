import { users } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { ApiError, territoryAt, territoryOfZip, zipOf } from '@citizenrun/shared';
import type { SetLocationBody, Territory } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { flagsOf } from '../../deps.ts';
import type { Platform, Viewer } from '../../middleware/session.ts';
import { CensusUnavailableError, censusOf } from '../geo/census.ts';
import type { CensusMatch } from '../geo/census.ts';
import { coveredStatesOf } from '../geo/covered-states.ts';
import { measuredDistricts, withCentre } from '../geo/held-districts.ts';
import type { HeldDistrict } from '../geo/held-districts.ts';
import { zipCentre } from '../geo/zip-place.ts';
import { advanceOnboarding } from './onboarding.ts';
import { resolveDistricts } from './resolve-districts.ts';
import type { ResolvedDistrict } from './resolve-districts.ts';
import { feedRevisionAfter, replaceDistricts } from './user-districts.ts';

type LocatedPoint = {
  point: { lat: number; lng: number };
  precision: 'exact' | 'approx';
  census: CensusMatch | null;
  /** The districts a typed ZIP code's area lies in, where it was measured (D-1233). */
  measured: HeldDistrict[];
};
/** A ZIP code of a territory: we hold no centre for those, and the code alone names the territory. */
type LocatedTerritory = { territory: Territory };

/** A typed ZIP code as the centre we hold for it, which is an approximate point (D-1220). */
async function locateZip(db: Db, zip: string): Promise<LocatedPoint | LocatedTerritory> {
  const centre = await zipCentre(db, zip);
  if (centre !== null) {
    return {
      point: { lat: centre.lat, lng: centre.lng },
      precision: 'approx',
      census: null,
      measured: await measuredDistricts(db, zip),
    };
  }
  const territory = territoryOfZip(zip);
  if (territory === null) {
    throw new ApiError('address_not_found');
  }
  return { territory };
}

// Step 2: the body's point, the centre of a typed ZIP code, or the Census Geocoder's match of the
// typed address (D-211).
async function locate(deps: Deps, body: SetLocationBody): Promise<LocatedPoint | LocatedTerritory> {
  const { address } = body;
  if (address === undefined) {
    const { lat, lng, precision } = body;
    if (lat === undefined || lng === undefined || precision === undefined) {
      // The body schema refuses this; a broken chain, never a caller's error.
      throw new Error('The location body holds neither a point nor an address.');
    }
    return { point: { lat, lng }, precision, census: null, measured: [] };
  }
  // A ZIP code never goes to the Census Geocoder.
  const zip = zipOf(address);
  if (zip !== null) {
    return locateZip(deps.db, zip);
  }
  let result;
  try {
    result = await censusOf(deps).geocode(address);
  } catch (error) {
    // The error is never logged: only its class decides the answer.
    if (error instanceof CensusUnavailableError) {
      throw new ApiError('geocoder_unavailable');
    }
    throw error;
  }
  if (result.kind === 'no_match') {
    throw new ApiError('address_not_found');
  }
  const { match } = result;
  return {
    point: { lat: match.lat, lng: match.lng },
    precision: 'exact',
    census: match,
    measured: [],
  };
}

// Step 5: the state of the exact `tiger:state:` district, else of any exact level-state district.
function matchedState(exact: readonly ResolvedDistrict[]): string | null {
  const stateLevel = exact.filter((district) => district.level === 'state');
  const tigerState = stateLevel.find((district) => district.sourceKey.startsWith('tiger:state:'));
  return (tigerState ?? stateLevel[0])?.state ?? null;
}

/**
 * E-ME-13: turns a point, a typed ZIP code or a typed address into stored district ids (D-210, D-211, D-463).
 * Nothing is written until every check passes; the districts, `location_precision`, the cleared
 * stale mark and the onboarding step are written in one transaction. The point, the ZIP code, the
 * address, the geocoder's answer and the district ids are never logged, stored elsewhere or sent anywhere but
 * the Census Geocoder. `platform` is the request's client platform, for the onboarding events
 * (L-app-events).
 */
export async function setLocation(
  deps: Deps,
  input: { viewer: Viewer; platform: Platform; body: SetLocationBody; now: Date },
): Promise<{
  outcome: 'matched' | 'not_covered_yet';
  precision: 'exact' | 'approx' | null;
  territory: Territory | null;
  /** The stored districts. */
  held: HeldDistrict[];
}> {
  const { viewer, now } = input;
  const located = await locate(deps, input.body);

  // Step 3.
  const { districts, disagreements } =
    'territory' in located
      ? { districts: [], disagreements: [] }
      : await resolveDistricts(deps.db, { point: located.point, census: located.census });
  const log = deps.logger;
  for (const layer of disagreements) {
    log.info('geo.census_disagreement', { layer });
  }
  const exact = districts.filter((district) => !district.approximate);

  // Step 4: no state-level district means a territory with no offices, or outside the states.
  let outcome: 'matched' | 'not_covered_yet' = 'matched';
  let territory: Territory | null = null;
  if (!exact.some((district) => district.level === 'state')) {
    const isZip = 'territory' in located;
    territory = isZip ? located.territory : territoryAt(located.point.lat, located.point.lng);
    if (territory === null || (await coveredStatesOf(deps).get(now)).has(territory)) {
      // A territory we cover, with no centre for this ZIP code: the code is what we do not know.
      throw new ApiError(isZip ? 'address_not_found' : 'outside_us');
    }
    outcome = 'not_covered_yet';
  }

  // Step 5: the per-state rules, for a match only (L-age-consent).
  if (outcome === 'matched') {
    const state = matchedState(exact);
    const rule = state === null ? null : await flagsOf(deps).stateRule(state);
    if (rule?.signup === 'withhold') {
      throw new ApiError('unavailable_in_state');
    }
    if (rule?.ageMethod === 'store_signal_required') {
      const [row] = await deps.db
        .select({ ageMethod: users.ageMethod })
        .from(users)
        .where(eq(users.id, viewer.userId));
      if (row?.ageMethod !== 'store_signal') {
        throw new ApiError('age_signal_required');
      }
    }
  }

  const measured = 'territory' in located ? [] : located.measured;
  const held =
    outcome === 'matched'
      ? withCentre(
          measured,
          districts.map((district) => district.id),
        )
      : [];
  const precision = 'territory' in located ? null : located.precision;

  // Step 6.
  await deps.db.transaction(async (tx) => {
    const changed = await replaceDistricts(tx, { userId: viewer.userId, districts: held, now });
    await tx
      .update(users)
      .set({
        locationPrecision: outcome === 'matched' ? precision : null,
        districtsStaleAt: null,
        feedRevision: feedRevisionAfter(changed),
      })
      .where(eq(users.id, viewer.userId));
    // A user at another step keeps it; the districts are still stored (L-onboarding).
    await advanceOnboarding(tx, {
      userId: viewer.userId,
      from: 'location',
      outcome: 'completed',
      platform: input.platform,
      now,
    });
  });

  return { outcome, precision, territory, held };
}
