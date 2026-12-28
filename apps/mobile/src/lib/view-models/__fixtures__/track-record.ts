import type {
  MoneyOutsideTotal,
  RaceOutsideMoney,
  RenderedLine,
  TrackRecord,
} from '@citizenrun/shared';
import { outsideTotalLine } from '@citizenrun/shared/funding';
import type { OutsideChannel } from '@citizenrun/shared/funding';
import { line } from '@citizenrun/shared/record';

// Track records and a race's outside spending for the fixtures (D-1117). Every person, body and
// amount here is invented.

const CYCLE = 2026;
const THROUGH = '2026-09-30';

/** One total of outside spending with the line the server words it by. */
export function outsideTotal(
  channel: OutsideChannel,
  position: MoneyOutsideTotal['position'],
  cents: number,
  name: string,
  span: { year: number } | { from: string; to: string } | null = null,
  cycle = CYCLE,
): MoneyOutsideTotal {
  const total = { channel, position, cents };
  return { ...total, line: outsideTotalLine(total, name, { cycle, span }) };
}

type FundingPeriod = NonNullable<TrackRecord['funding']['period']>;

/** The money half of a federal campaign. */
export function federalFunding(over: Partial<FundingPeriod> = {}): TrackRecord['funding'] {
  return {
    status: 'known',
    period: {
      scope: 'federal',
      level: 'federal',
      scopeName: null,
      cycle: CYCLE,
      from: '2025-01-01',
      to: '2026-12-31',
      through: THROUGH,
      campaignsTogether: null,
      raisedCents: 412_345_600,
      smallDonorShareBp: 2500,
      giftCount: 9_480,
      averageGiftCents: 19_432,
      ...over,
    },
  };
}

/** The money half of a state campaign, whose period is its own days. */
function stateFunding(
  over: Partial<FundingPeriod> & Pick<FundingPeriod, 'scope' | 'cycle' | 'from' | 'to'>,
): TrackRecord['funding'] {
  return federalFunding({
    level: 'state',
    campaignsTogether: null,
    raisedCents: 18_450_000,
    smallDonorShareBp: null,
    giftCount: null,
    averageGiftCents: null,
    ...over,
  });
}

/** Votes in a present office alone, in an earlier one alone, and in both. */
export const VOTES_NOW: TrackRecord['votes'] = {
  status: 'known',
  bodies: [
    {
      bodyKey: 'us-house',
      name: 'U.S. House',
      relation: 'current',
      years: { from: 2019, to: 2026 },
      votesCast: 3_812,
      incomplete: false,
    },
  ],
};
export const VOTES_EARLIER: TrackRecord['votes'] = {
  status: 'known',
  bodies: [
    {
      bodyKey: 'zz-house',
      name: 'Fixture House of Representatives',
      relation: 'prior_office',
      years: { from: 2015, to: 2018 },
      votesCast: 1_204,
      incomplete: false,
    },
  ],
};
export const VOTES_BOTH: TrackRecord['votes'] = {
  status: 'known',
  bodies: [...VOTES_NOW.bodies, ...VOTES_EARLIER.bodies],
};

/** A person's page or row with everything known, in a present and an earlier office. */
export const TRACK_KNOWN: TrackRecord = { votes: VOTES_BOTH, funding: federalFunding() };

/** A state campaign's money, and votes in one earlier office whose count is not complete. */
export const TRACK_STATE: TrackRecord = {
  votes: {
    status: 'known',
    bodies: VOTES_EARLIER.bodies.map((body) => ({ ...body, votesCast: null, incomplete: true })),
  },
  funding: stateFunding({ scope: 'WA', cycle: CYCLE, from: '2025-02-03', to: '2026-09-28' }),
};

/** A state campaign of a four-year term, and one that ended in an odd year. */
export const TRACK_FOUR_YEARS: TrackRecord = {
  votes: { status: 'not_known', bodies: [] },
  funding: stateFunding({
    scope: 'LA',
    cycle: 2024,
    from: '2021-01-01',
    to: '2024-12-31',
    through: '2024-12-31',
  }),
};
export const TRACK_ODD_YEAR: TrackRecord = {
  votes: { status: 'not_known', bodies: [] },
  funding: stateFunding({
    scope: 'VA',
    cycle: 2023,
    from: '2022-01-01',
    to: '2023-12-31',
    through: '2023-12-31',
  }),
};

export const TRACK_NOT_KNOWN: TrackRecord = {
  votes: { status: 'not_known', bodies: [] },
  funding: { status: 'not_known', period: null },
};

/** One person of a race: their totals, or what is said without one. */
export function racePerson(
  n: number,
  name: string,
  totals: (name: string) => MoneyOutsideTotal[],
  none: ((name: string) => RenderedLine) | null = null,
): RaceOutsideMoney['candidates'][number] {
  const sent = totals(name);
  return {
    personId: `01890000-0000-7000-8000-${String(9_000 + n).padStart(12, '0')}`,
    name,
    slug: name.toLowerCase().replaceAll(' ', '-'),
    cycle: CYCLE,
    // A person of whom nothing is said is one whose spending file was not read.
    through: sent.length > 0 || none !== null ? THROUGH : null,
    totals: sent,
    none: sent.length > 0 ? null : (none ?? (() => line('money.ie_unchecked', {})))(name),
  };
}

export const noneReported = (name: string): RenderedLine =>
  line('money.ie_none', { name, through: THROUGH });

const CAROL = racePerson(1, 'Carol Wynn', (name) => [
  outsideTotal('ie_support', 'support', 124_350_000, name),
  outsideTotal('ie_oppose', 'oppose', 98_120_000, name),
  outsideTotal('comm_cost_support', 'support', 4_210_000, name),
  outsideTotal('ec', null, 12_600_000, name),
]);
const LUIS = racePerson(2, 'Luis Marrero', (name) => [
  outsideTotal('ie_oppose', 'oppose', 31_005_000, name),
]);

/** The total of one side of a federal race. */
const raceTotal = (side: 'support' | 'oppose', amountCents: number) => ({
  cents: amountCents,
  line: line(`money.race_outside_${side}`, { amountCents, year: CYCLE, cycle: CYCLE }),
});

/** A race of three: spending on two and none reported on the third. */
export const RACE_KNOWN: RaceOutsideMoney = {
  status: 'known',
  candidates: [CAROL, LUIS, racePerson(3, 'Dana Okafor', () => [], noneReported)],
  support: raceTotal('support', 124_350_000),
  oppose: raceTotal('oppose', 129_125_000),
  counted: null,
  sourceUrl: 'https://www.fec.gov/data/elections/house/ZZ/06/2026/#independent-expenditures',
};

const MANY = Array.from({ length: 24 }, (_each, index) => index + 1);

/** A long race: a few with spending among many with none reported, and some not known yet. */
export const RACE_MANY: RaceOutsideMoney = {
  ...RACE_KNOWN,
  candidates: MANY.map((n) => {
    const name = `Fixture Candidate ${String(n)}`;
    return n % 7 === 0
      ? racePerson(n, name, () => [
          outsideTotal('ie_support', 'support', 2_500_000 * n, name),
          outsideTotal('ie_oppose', 'oppose', 1_150_000 * n, name),
        ])
      : racePerson(n, name, () => [], n % 5 === 0 ? null : noneReported);
  }),
  // The three people with spending, 7, 14 and 21, together.
  support: raceTotal('support', 2_500_000 * 42),
  oppose: raceTotal('oppose', 1_150_000 * 42),
  counted: line('money.race_outside_counted', { year: CYCLE, counted: 20, listed: 24 }),
};

/** A race with candidates and nothing read of any of them. */
export const RACE_NOT_KNOWN: RaceOutsideMoney = {
  status: 'not_known',
  candidates: ['Carol Wynn', 'Luis Marrero'].map((name, index) =>
    racePerson(index + 1, name, () => []),
  ),
  support: null,
  oppose: null,
  counted: line('money.race_outside_counted', { year: CYCLE, counted: 0, listed: 2 }),
  sourceUrl: null,
};
