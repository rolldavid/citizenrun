import type { TrackRecord, TrackRecordFunding } from '@citizenrun/shared';

// A person's track record (D-1117), as a screen reads it. An API not yet redeployed, or an answer held
// from one, does not send it, so it is optional here whatever the client's own types say: absent reads
// as nothing to draw.

/** A listed person, or the person page's own answer, that may be older than their money half. */
export type MaybeTrackFunding = {
  readonly trackRecord?: { readonly funding?: TrackRecordFunding };
};

/** A person's money half; null while Funding is off or the answer has none. */
export function trackFundingOf(row: MaybeTrackFunding): TrackRecordFunding | null {
  const funding = row.trackRecord?.funding;
  return funding === undefined || funding.status === 'off' ? null : funding;
}

/** A listed person, or the person page's own answer, that may be older than their track record. */
export type MaybeTrackRecord = {
  readonly trackRecord?: {
    readonly votes?: TrackRecord['votes'];
    readonly funding?: TrackRecordFunding;
  };
};

/** The two halves of a track record, each null while it is shown for no one or was not sent. */
export type TrackRecordHalves = {
  votes: TrackRecord['votes'] | null;
  funding: TrackRecordFunding | null;
};

/** A person's track record; null with no half to draw. */
export function trackRecordOf(row: MaybeTrackRecord): TrackRecordHalves | null {
  const sent = row.trackRecord?.votes;
  const votes = sent === undefined || sent.status === 'off' ? null : sent;
  const funding = trackFundingOf(row);
  return votes === null && funding === null ? null : { votes, funding };
}

/**
 * The halves of a track record that say a figure, each null where there is none to draw. A body
 * whose votes are not counted is left out: it has no number to give.
 */
export function knownTrackRecordOf(row: MaybeTrackRecord): TrackRecordHalves | null {
  const halves = trackRecordOf(row);
  const bodies = halves?.votes?.bodies ?? [];
  const counted = bodies.filter(({ votesCast }) => votesCast !== null);
  const votes =
    counted.length === 0 || halves === null || halves.votes === null
      ? null
      : { ...halves.votes, bodies: counted };
  const money = halves?.funding ?? null;
  const funding = (money?.period ?? null) === null ? null : money;
  return votes === null && funding === null ? null : { votes, funding };
}
