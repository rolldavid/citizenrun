import type {
  RaceCampaigns,
  RaceOutsideMoney,
  SeatCampaigns,
  TrackRecord,
  TrackRecordFunding,
} from '@citizenrun/shared';

// The track record of the people an office lists, and outside spending in their race (D-1117), as a
// screen reads them. An API not yet redeployed, or an answer held from one, sends neither, so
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

/** An office answer that may be older than the campaign money of its race and of its last races. */
export type MaybeCampaigns = {
  readonly raceCampaigns?: RaceCampaigns;
  readonly seatCampaigns?: SeatCampaigns;
};

/** The campaign money of everyone in the race; null while Funding is off or the answer has none. */
export function raceCampaignsOf(office: MaybeCampaigns): RaceCampaigns | null {
  const race = office.raceCampaigns;
  return race === undefined || race.status === 'off' || race.campaigns.length === 0 ? null : race;
}

/** Whether anything is known of anyone's campaign in the race: an amount, or why there is none. */
export function saysCampaignMoney(race: RaceCampaigns): boolean {
  return race.campaigns.some(
    (each) =>
      each.basis !== null ||
      each.coverage === 'no_report' ||
      each.coverage === 'no_registration' ||
      each.raisedCents !== null ||
      each.togetherCents !== null ||
      each.spentCents !== null ||
      each.cashCents !== null,
  );
}

/** The campaign money of the seat's last races; null with none. */
export function seatCampaignsOf(office: MaybeCampaigns): SeatCampaigns | null {
  const seat = office.seatCampaigns;
  return seat === undefined || seat.races.length === 0 ? null : seat;
}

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
 * The halves of a track record that say a figure, each null where there is none to draw. A body with
 * its votes counted comes before one without, so the first leads with a number.
 */
export function knownTrackRecordOf(row: MaybeTrackRecord): TrackRecordHalves | null {
  const halves = trackRecordOf(row);
  const bodies = halves?.votes?.bodies ?? [];
  const counted = bodies.filter(({ votesCast }) => votesCast !== null);
  const votes =
    counted.length === 0 || halves === null || halves.votes === null
      ? null
      : {
          ...halves.votes,
          bodies: [...counted, ...bodies.filter(({ votesCast }) => votesCast === null)],
        };
  const money = halves?.funding ?? null;
  const funding = (money?.period ?? null) === null ? null : money;
  return votes === null && funding === null ? null : { votes, funding };
}

/**
 * Which halves of a person's track record are missing: not known, or for the votes `incomplete`,
 * where some of them are on file and there is no count to give.
 */
export function trackRecordGaps(row: MaybeTrackRecord): {
  votes: boolean;
  incomplete: boolean;
  money: boolean;
} {
  const halves = trackRecordOf(row);
  const known = knownTrackRecordOf(row);
  const votes = halves?.votes ?? null;
  const uncounted = votes !== null && (known?.votes ?? null) === null;
  const incomplete = uncounted && votes.bodies.some((body) => body.incomplete);
  return {
    votes: uncounted && !incomplete,
    incomplete,
    money: halves !== null && halves.funding !== null && (known?.funding ?? null) === null,
  };
}
