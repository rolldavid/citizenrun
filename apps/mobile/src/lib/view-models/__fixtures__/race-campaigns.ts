import type { RaceCampaigns, SeatCampaigns } from '@citizenrun/shared';
import { line } from '@citizenrun/shared/record';

// The campaign money of a race and of the last races of its seat, for the fixtures. Every person and
// amount here is invented.

type Campaign = RaceCampaigns['campaigns'][number];

const FEC = 'https://www.fec.gov/data/candidate';

/** One campaign with its money on file. */
export function raceCampaign(id: number, name: string, over: Partial<Campaign> = {}): Campaign {
  return {
    personId: `01890000-0000-7000-8000-0000000009${String(id).padStart(2, '0')}`,
    name,
    slug: name.toLowerCase().replaceAll(/[^a-z]+/gu, '-'),
    running: true,
    cycle: 2026,
    from: null,
    to: null,
    coverage: 'covered',
    coverageLine: null,
    // An amount is of this race unless a case says otherwise.
    basis: 'this_race',
    togetherCount: null,
    togetherCents: null,
    through: '2026-09-30',
    raisedCents: null,
    spentCents: null,
    cashCents: null,
    cashBelowZero: false,
    debtsCents: null,
    balancesAsOf: null,
    committeeShareBp: null,
    smallDonorShareBp: null,
    givenCents: null,
    lentCents: null,
    sourceUrl: `${FEC}/H6ZZ000${String(id).padStart(2, '0')}/`,
    ...over,
  };
}

/** A race of five: the holder ahead, a report of an earlier day, a report of zeros, and no report. */
export const CAMPAIGNS_KNOWN: RaceCampaigns = {
  status: 'known',
  measure: 'raised',
  // As the API sends them, in the order of their names; the page puts the largest first.
  campaigns: [
    raceCampaign(4, 'Alexandria Montgomery-Featherstone', {
      through: '2026-06-30',
      raisedCents: 38_425_000,
      spentCents: 21_010_000,
      cashCents: 17_415_000,
      balancesAsOf: '2026-06-30',
    }),
    raceCampaign(1, 'Carol Wynn', {
      raisedCents: 428_250_000,
      spentCents: 320_411_800,
      cashCents: 107_838_200,
      debtsCents: 12_000_000,
      balancesAsOf: '2026-09-30',
      committeeShareBp: 2_130,
      smallDonorShareBp: 1_840,
      givenCents: 2_500_000,
      lentCents: 15_000_000,
    }),
    raceCampaign(3, 'Dana Okafor', {
      raisedCents: 0,
      spentCents: 0,
      cashCents: 0,
      balancesAsOf: '2026-09-30',
    }),
    raceCampaign(2, 'Luis Marrero', {
      raisedCents: 190_005_000,
      spentCents: 120_840_000,
      cashCents: 69_165_000,
      balancesAsOf: '2026-09-30',
      committeeShareBp: 640,
      smallDonorShareBp: 5_210,
    }),
    raceCampaign(5, 'Morgan Sample', {
      coverage: 'no_report',
      basis: null,
      coverageLine: line('money.no_report_none_on_file', { thresholdCents: 500_000 }),
      through: null,
      sourceUrl: null,
    }),
  ],
  unread: 0,
};

/**
 * A race whose amounts are not all of this race alone: a sum of two campaigns, a report whose day is
 * not known, spending without cash, a reason why there is none, and two who no longer run.
 */
export const CAMPAIGNS_MIXED: RaceCampaigns = {
  status: 'known',
  measure: 'raised',
  campaigns: [
    raceCampaign(2, 'Luis Marrero', {
      basis: 'together',
      togetherCount: 2,
      togetherCents: 650_000_000,
    }),
    raceCampaign(1, 'Carol Wynn', {
      raisedCents: 428_250_000,
      spentCents: 320_411_800,
      cashCents: 107_838_200,
      balancesAsOf: '2026-09-30',
    }),
    raceCampaign(3, 'Dana Okafor', { raisedCents: 96_400_000, spentCents: 80_120_000, through: null }),
    raceCampaign(4, 'Morgan Sample', {
      coverage: 'no_report',
      basis: null,
      coverageLine: line('money.no_report_exempt', {}),
      through: null,
      sourceUrl: null,
    }),
    raceCampaign(5, 'Robin Example', { running: false, raisedCents: 51_200_000 }),
    raceCampaign(6, 'Casey Fixture', { running: false, raisedCents: 0, spentCents: 1_240_000 }),
  ],
  unread: 0,
};

/** A race with candidates and no amount known of any of them. */
export const CAMPAIGNS_NOT_KNOWN: RaceCampaigns = {
  status: 'not_known',
  measure: 'raised',
  campaigns: ['Carol Wynn', 'Luis Marrero'].map((name, index) =>
    raceCampaign(index + 1, name, {
      coverage: 'not_covered',
      basis: null,
      coverageLine: line('money.not_covered', {}),
      through: null,
      sourceUrl: null,
    }),
  ),
  unread: 0,
};

/** The last two races of the seat: one with both amounts and its votes, one with less. */
export const SEAT_KNOWN: SeatCampaigns = {
  measure: 'raised',
  races: [
    {
      electionDate: '2024-11-05',
      kind: 'general',
      cycle: 2024,
      last: true,
      marginBp: 460,
      tied: false,
      campaigns: [
        {
          finish: 'winner',
          name: 'Carol Wynn',
          slug: 'carol-wynn',
          raisedCents: 201_330_000,
          spentCents: 190_422_000,
          votes: 182_746,
          spentPerVoteCents: 1_042,
          through: '2024-12-31',
          sourceUrl: `${FEC}/H4ZZ00001/`,
        },
        {
          finish: 'runner_up',
          name: 'Tomas Reyes',
          slug: null,
          raisedCents: 88_000_000,
          spentCents: 85_041_000,
          votes: 166_745,
          spentPerVoteCents: 510,
          through: '2024-12-31',
          sourceUrl: `${FEC}/H4ZZ00002/`,
        },
      ],
    },
    {
      electionDate: '2022-11-08',
      kind: 'general',
      cycle: 2022,
      last: false,
      marginBp: null,
      tied: false,
      campaigns: [
        {
          finish: 'winner',
          name: 'Carol Wynn',
          slug: 'carol-wynn',
          raisedCents: 61_200_000,
          spentCents: null,
          votes: null,
          spentPerVoteCents: null,
          through: '2022-12-31',
          sourceUrl: `${FEC}/H2ZZ00001/`,
        },
      ],
    },
  ],
};

/** The same races with no certified result of the newest one, and a tie in the one before. */
export const SEAT_UNPROVEN: SeatCampaigns = {
  measure: 'raised',
  races: SEAT_KNOWN.races.map((race, index) => ({
    ...race,
    kind: index === 0 ? ('general' as const) : ('special' as const),
    last: false,
    marginBp: null,
    tied: index > 0,
    campaigns: race.campaigns.map((each) => ({
      ...each,
      finish: index === 0 ? null : each.finish,
      votes: null,
      spentPerVoteCents: null,
    })),
  })),
};
