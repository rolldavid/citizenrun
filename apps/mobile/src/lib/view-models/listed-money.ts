import type { RaceOutsideMoney, TrackRecordFunding } from '@citizenrun/shared';

// The campaign money of the people an office lists, and outside spending in their race (D-1117), as
// a screen reads them. An API not yet redeployed, or an answer held from one, sends neither, so
// both are optional here whatever the client's own types say: absent reads as nothing to draw.

/** An office answer that may be older than its race's outside spending. */
export type MaybeRaceOutside = { readonly raceOutside?: RaceOutsideMoney };

/** A listed person, or the person page's own answer, that may be older than their money half. */
export type MaybeTrackFunding = {
  readonly trackRecord?: { readonly funding?: TrackRecordFunding };
};

/** The race's outside spending; null while Funding is off or the answer has none. */
export function raceOutsideOf(office: MaybeRaceOutside): RaceOutsideMoney | null {
  const race = office.raceOutside;
  return race === undefined || race.status === 'off' ? null : race;
}

/** A person's money half; null while Funding is off or the answer has none. */
export function trackFundingOf(row: MaybeTrackFunding): TrackRecordFunding | null {
  const funding = row.trackRecord?.funding;
  return funding === undefined || funding.status === 'off' ? null : funding;
}
