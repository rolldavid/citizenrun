import { createI18n } from '@citizenrun/shared';
import type { RaceCampaigns } from '@citizenrun/shared';
import { line } from '@citizenrun/shared/record';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';

import {
  CAMPAIGNS_KNOWN,
  CAMPAIGNS_NOT_KNOWN,
  raceCampaign,
  SEAT_KNOWN,
} from '@/lib/view-models/__fixtures__/race-campaigns';

import type { FundingT, PresentCtx } from './present-funding';
import { presentRaceMoney, presentSeatMoney } from './present-race-money';

const i18n = createI18n();
const t = i18n.t as unknown as FundingT;
const ctx: PresentCtx = {
  locale: 'en',
  tz: 'America/New_York',
  now: new FakeClock('2026-11-15T17:00:00.000Z').now(),
} as PresentCtx;

const bind = {
  holderIds: [] as string[],
  severalSeats: false,
  level: 'federal' as 'federal' | 'state' | 'local',
  outsideUnknown: false,
  testID: 'race',
};
const race = (
  campaigns: RaceCampaigns['campaigns'],
  unread = 0,
  measure: RaceCampaigns['measure'] = 'raised',
): RaceCampaigns => ({
  status: 'known',
  measure,
  campaigns,
  unread,
});
const present = (value: RaceCampaigns, over: Partial<typeof bind> = {}) => {
  const props = presentRaceMoney(value, t, ctx, { ...bind, ...over });
  if (props === null) throw new Error('nothing to draw');
  return props;
};

describe('presentRaceMoney', () => {
  it('puts the largest first on one scale, and those nothing is known of last', () => {
    const props = present(CAMPAIGNS_KNOWN);
    expect(props.people.map(({ name, raised, words }) => [name, raised?.value ?? words])).toEqual([
      ['Carol Wynn', '$4.3M'],
      ['Luis Marrero', '$1.9M'],
      ['Alexandria Montgomery-Featherstone', '$384K'],
      ['Dana Okafor', 'Reported no money raised or spent'],
      ['Morgan Sample', 'None on file; the law asks for one only above $5,000.'],
    ]);
    const shares = props.people.map(({ raised }) => raised?.share);
    expect(shares[0]).toBe(1);
    expect(shares[1]).toBeCloseTo(190_005 / 428_250, 5);
    expect(props.people[0]?.beside.map(({ text }) => text)).toEqual(['Spent $3.2M', 'Cash $1.1M']);
    expect(props.showAll).toBe('Show all 5 people');
  });

  it('says the day once, and by a person whose reports end on another', () => {
    const props = present(CAMPAIGNS_KNOWN);
    expect(props.note).toBe('Raised in 2025-26, in reports through Sep 30, 2026');
    expect(props.people.map(({ day }) => day)).toEqual([
      null,
      null,
      'Only through Jun 30, 2026',
      null,
      null,
    ]);
    expect(props.people[2]?.said).toBe(
      'Alexandria Montgomery-Featherstone. Only through Jun 30, 2026. $384K. Spent $210K. Cash $174K. The first amount is what was raised.',
    );
  });

  it('marks who holds the seat, or a seat where the office has several', () => {
    const holder = String(CAMPAIGNS_KNOWN.campaigns[1]?.personId);
    const marks = (severalSeats: boolean) =>
      present(CAMPAIGNS_KNOWN, { holderIds: [holder], severalSeats }).people.map(
        ({ marks: each }) => each,
      );
    expect(marks(false)).toEqual([['Holds the seat'], [], [], [], []]);
    expect(marks(true)[0]).toEqual(['Holds a seat']);
  });

  it('has the exact amounts, the shares and the own money a press away', () => {
    const [first, , , zero, none] = present(CAMPAIGNS_KNOWN).people;
    const facts = first?.detail?.groups.map(({ heading, facts: each }) => [
      heading,
      each.map(({ label, value, note = null }) => [label, value, note]),
    ]);
    expect(facts).toEqual([
      [
        null,
        [
          ['Raised, 2025-26', '$4,282,500', null],
          ['Spent', '$3,204,118', null],
          ['Cash on hand', '$1,078,382', null],
          ['Debts', '$120,000', null],
        ],
      ],
      [
        'Where it came from',
        [
          ['Committees', '21.3%', 'Of the total'],
          ['Small donors', '18.4%', 'Of the money from individuals'],
        ],
      ],
      [
        'Own money',
        [
          ['Gifts', '$25,000', null],
          ['Loans', '$150,000', null],
        ],
      ],
    ]);
    expect(first?.detail?.link).toEqual({
      label: 'See funding',
      said: 'See funding of Carol Wynn',
      href: '/c/carol-wynn/funding',
    });
    expect(first?.detail?.sources.map(({ url }) => url)).toEqual([
      'https://www.fec.gov/data/candidate/H6ZZ00001/',
    ]);
    // A reported zero is a figure behind its words, and nobody's money is no detail.
    expect(zero?.raised).toBeNull();
    expect(zero?.beside).toEqual([]);
    expect(zero?.detail?.groups[0]?.facts[0]?.value).toBe('$0');
    expect(none?.detail).toBeNull();
  });

  it('never reads an amount that was not sent as none', () => {
    const props = present(
      race(
        [
          raceCampaign(1, 'Only Raised', { raisedCents: 5_000_000 }),
          raceCampaign(2, 'Only Cash', { cashCents: 1_000_000, raisedCents: null }),
          raceCampaign(3, 'Zero Raised', { raisedCents: 0, cashCents: 250_000 }),
        ],
        2,
      ),
    );
    expect(props.people.map(({ name, words }) => [name, words])).toEqual([
      ['Only Raised', null],
      ['Zero Raised', 'Reported no money raised'],
      ['Only Cash', 'Raised: not known yet'],
    ]);
    expect(props.people[1]?.raised).toBeNull();
    expect(props.people[1]?.beside.map(({ text }) => text)).toEqual(['Cash $2,500']);
    expect(props.people[0]?.detail?.groups[0]?.facts.map(({ value }) => value)).toEqual([
      '$50,000',
      null,
      null,
    ]);
    expect(props.under).toEqual(['2 more people in this race are not listed here.']);
    // What was spent and is left is said once where it is known of nobody.
    const raisedOnly = present(race([raceCampaign(1, 'Only Raised', { raisedCents: 5_000_000 })]));
    expect(raisedOnly.under).toEqual(['What was spent and what is left are not known yet.']);
    // One person alone compares nothing, so no bar is drawn.
    expect(raisedOnly.people[0]?.raised).toEqual({ value: '$50K', share: null });
  });

  it('is one line where no amount is known of anyone, for both kinds of money if need be', () => {
    const props = present(CAMPAIGNS_NOT_KNOWN);
    expect(props.people).toEqual([]);
    expect(props.notKnown).toBe('What the campaigns in this race raised is not known yet.');
    expect(props.coverageLink?.url).toBe('/how-we-count#places');
    expect(present(CAMPAIGNS_NOT_KNOWN, { outsideUnknown: true }).notKnown).toBe(
      'What the campaigns in this race raised, and what others spent on it, is not known yet.',
    );
  });

  it('draws nothing while it is off or for a race with nobody in it', () => {
    expect(presentRaceMoney({ ...CAMPAIGNS_KNOWN, status: 'off' }, t, ctx, bind)).toBeNull();
    expect(presentRaceMoney(race([]), t, ctx, bind)).toBeNull();
  });

  describe('an amount that is not of this race alone', () => {
    const own = raceCampaign(1, 'One Office', {
      raisedCents: 500_000_000,
      spentCents: 100_000_000,
    });
    const other = raceCampaign(2, 'Second Office', { raisedCents: 250_000_000 });

    it('says that a person with several campaigns has no amount for this race alone', () => {
      const several = raceCampaign(3, 'Two Offices', { basis: 'several' });
      const { people, note } = present(race([several, other, own]));
      expect(people.map(({ name, raised, words }) => [name, raised?.share ?? null, words])).toEqual(
        [
          ['One Office', 1, null],
          ['Second Office', 0.5, null],
          ['Two Offices', null, 'Not known yet for this race alone'],
        ],
      );
      expect(note).toBe('Raised in 2025-26, in reports through Sep 30, 2026');
      expect(people[2]).toMatchObject({
        raised: null,
        beside: [],
        day: null,
        said: 'Two Offices. Not known yet for this race alone.',
      });
      expect(people[2]?.detail).toMatchObject({
        groups: [],
        lines: [],
        link: { href: '/c/two-offices/funding' },
      });
      // Beside one other person there is still nothing to compare, and alone the reason is said.
      expect(present(race([several, own])).people[0]?.raised?.share).toBeNull();
      expect(present(race([several])).people.map(({ words }) => words)).toEqual([
        'Not known yet for this race alone',
      ]);
    });

    it('says that the reports are of another campaign, and no amount', () => {
      const elsewhere = raceCampaign(3, 'House Only', { basis: 'other_race', sourceUrl: null });
      const { people } = present(race([elsewhere, own]));
      expect(people[1]).toMatchObject({
        name: 'House Only',
        words: 'The reports on file are of another campaign',
        raised: null,
        beside: [],
        day: null,
      });
      expect(people[1]?.detail?.link?.href).toBe('/c/house-only/funding');
      expect(present(race([elsewhere])).people).toHaveLength(1);
    });

    it('puts those who no longer run below those who do, in the order sent and with no bar', () => {
      const gone = (id: number, name: string, raisedCents: number | null) =>
        raceCampaign(id, name, { running: false, raisedCents });
      const { people } = present(
        race([
          gone(4, 'Beaten Person', 90_000_000),
          gone(5, 'Gone Person', 900_000_000),
          raceCampaign(6, 'Nothing Known', { basis: null, coverage: 'not_covered' }),
          other,
          own,
        ]),
        { holderIds: [gone(5, 'Gone Person', null).personId] },
      );
      expect(people.map(({ name, marks, raised }) => [name, marks, raised?.share ?? null])).toEqual(
        [
          ['One Office', [], 1],
          ['Second Office', [], 0.5],
          ['Nothing Known', [], null],
          ['Beaten Person', ['No longer running'], null],
          ['Gone Person', ['Holds the seat', 'No longer running'], null],
        ],
      );
      expect(people[3]?.said).toBe(
        'Beaten Person. No longer running. $900K. The first amount is what was raised.',
      );
    });

    it('compares nobody of another period, and says the period', () => {
      const earlier = raceCampaign(3, 'Other Years', {
        cycle: 2024,
        through: '2024-12-31',
        raisedCents: 900_000_000,
      });
      const { people, note } = present(race([earlier, other, own]));
      expect(note).toBe('Raised in 2025-26, in reports through Sep 30, 2026');
      expect(people[2]).toMatchObject({
        name: 'Other Years',
        day: 'In 2023-24, through Dec 31, 2024',
        raised: { value: '$9M', share: null },
      });
    });

    it('says that the day of a report is not known, and never puts it under the race’s own', () => {
      const undated = raceCampaign(3, 'No Day Person', { raisedCents: 10_000_000, through: null });
      const { people } = present(race([undated, own]));
      expect(people[1]?.day).toBe('The day of the report is not known');
      const none = present(race([undated]));
      expect(none.note).toBe('Raised in 2025-26');
      expect(none.people[0]?.day).toBe('The day of the report is not known');
    });
  });

  it('says that nothing was spent only where that was reported', () => {
    const words = (over: Parameters<typeof raceCampaign>[2]) => {
      const [first] = present(
        race([raceCampaign(1, 'Zero Raised', { raisedCents: 0, ...over })]),
      ).people;
      return [first?.words, ...(first?.beside.map(({ text }) => text) ?? [])];
    };
    expect(words({})).toEqual(['Reported no money raised']);
    expect(words({ spentCents: 0 })).toEqual(['Reported no money raised or spent']);
    expect(words({ spentCents: 0, cashCents: 0 })).toEqual(['Reported no money raised or spent']);
    expect(words({ spentCents: 400_000 })).toEqual(['Reported no money raised', 'Spent $4,000']);
  });

  it('says nothing about cash that was filed below zero', () => {
    const over = raceCampaign(1, 'Zero Overdrawn', { raisedCents: 0, cashBelowZero: true });
    const { people, under } = present(race([over]));
    const facts = people[0]?.detail?.groups.flatMap((group) =>
      group.facts.map(({ label }) => label),
    );
    expect(facts).toEqual(['Raised, 2025-26', 'Spent']);
    expect(people[0]?.beside).toEqual([]);
    expect(under).toEqual(['What was spent is not known yet.']);
  });

  it('gives the reason sent where the law asks for no report', () => {
    const none = (id: number, template: Parameters<typeof line>[0], thresholdCents?: number) =>
      raceCampaign(id, `Person ${String.fromCharCode(64 + id)}`, {
        basis: null,
        coverage: template === 'money.no_registration' ? 'no_registration' : 'no_report',
        coverageLine: line(template, thresholdCents === undefined ? {} : { thresholdCents }),
        through: null,
      });
    const reasons = [
      none(2, 'money.no_report_exempt'),
      none(3, 'money.no_report_declared', 100_000),
      none(4, 'money.no_report_none_on_file', 100_000),
      none(5, 'money.no_registration', 500_000),
      none(6, 'money.no_report_none_listed'),
    ];
    const known = raceCampaign(1, 'Known', { raisedCents: 10_000_000 });
    const words = [
      'The law asks for no report from this office.',
      'The campaign declared it would stay under $1,000.',
      'None on file; the law asks for one only above $1,000.',
      'No FEC registration found. A candidate who has raised or spent $5,000 or less need not register.',
      'Filed its reports; none lists a contribution.',
    ];
    const list = present(race([known, ...reasons])).people;
    expect(list.slice(1).map((each) => each.words)).toEqual(words);
    // Known of nobody, the reasons are still said; one that is everyone's is said once.
    expect(present(race(reasons)).people.map((each) => each.words)).toEqual(words);
    const same = present(
      race([none(2, 'money.no_report_exempt'), none(3, 'money.no_report_exempt')]),
    );
    expect(same).toMatchObject({ people: [], notKnown: words[0], coverageLink: null });
  });

  it('calls the money of a state race contributions, everywhere', () => {
    const span = { from: '2025-01-01', to: '2026-12-31' };
    const campaigns = [
      raceCampaign(1, 'One Account', { ...span, raisedCents: 7_000_000 }),
      raceCampaign(2, 'No Money', { ...span, raisedCents: 0 }),
      raceCampaign(3, 'Two Accounts', {
        ...span,
        basis: 'several',
      }),
      raceCampaign(4, 'Only Cash', { ...span, cashCents: 100_000 }),
      // The day of a state's file is the one of the last gift it lists, and no report ends on it.
      raceCampaign(5, 'Earlier Gift', { ...span, raisedCents: 5_000_000, through: '2026-08-02' }),
      raceCampaign(6, 'No Day', { ...span, raisedCents: 4_000_000, through: null }),
      raceCampaign(7, 'Other Years', {
        from: '2021-01-01',
        to: '2022-12-31',
        cycle: 2022,
        raisedCents: 3_000_000,
        through: '2022-11-02',
      }),
    ];
    const props = present(race(campaigns, 0, 'contributions'), { level: 'state' });
    expect(props.note).toBe('Contributions reported, Jan 1, 2025 to Dec 31, 2026');
    expect(props.people.map(({ name, day, words }) => [name, day, words])).toEqual([
      ['One Account', null, null],
      ['Earlier Gift', null, null],
      ['No Day', null, null],
      ['No Money', null, 'Reported no contributions'],
      ['Only Cash', null, 'Contributions: not known yet'],
      ['Other Years', 'Jan 1, 2021 to Dec 31, 2022', null],
      ['Two Accounts', null, 'Not known yet for this race alone'],
    ]);
    expect(JSON.stringify(props)).not.toMatch(/through|day of the report/u);
    expect(props.people[0]?.detail?.groups[0]?.facts[0]?.label).toBe(
      'Contributions reported, Jan 1, 2025 to Dec 31, 2026',
    );
    expect(props.people[0]?.said).toContain('The first amount is the contributions reported.');
    expect(JSON.stringify(props)).not.toMatch(/Raised|was raised/u);
  });
});

describe('presentSeatMoney', () => {
  const seat = (over: Partial<(typeof SEAT_KNOWN)['races'][number]>) => {
    const [last] = SEAT_KNOWN.races;
    if (last === undefined) throw new Error('no race');
    return presentSeatMoney({ measure: 'raised', races: [{ ...last, ...over }] }, t, ctx, 'seat');
  };

  it('says what the last winner and the runner-up spent, with the day', () => {
    const props = presentSeatMoney(SEAT_KNOWN, t, ctx, 'seat');
    expect(props?.line).toBe('The last winner spent $1.9M, the runner-up $850K');
    expect(props?.day).toBe('Election of Nov 5, 2024');
    expect(props?.groups.map(({ heading }) => heading)).toEqual([
      'Election of Nov 5, 2024',
      'Election of Nov 8, 2022',
    ]);
    expect(props?.groups[0]?.facts.map(({ label, value, note }) => [label, value, note])).toEqual([
      ['Winner', '$1,904,220', 'Carol Wynn. $10.42 spent for each vote'],
      ['Runner-up', '$850,410', 'Tomas Reyes. $5.10 spent for each vote'],
      ['Won by', '4.6%', 'Of all votes'],
    ]);
    expect(props?.groups[1]?.facts.map(({ note }) => note)).toEqual([
      'Carol Wynn. Raised; the spending is not known yet',
    ]);
    // Three pages of one site are one line.
    expect(props?.sources.map(({ text }) => text)).toEqual(['Source: fec.gov']);
  });

  it('says no more than is known', () => {
    const [winner, runnerUp] = SEAT_KNOWN.races[0]?.campaigns ?? [];
    if (winner === undefined || runnerUp === undefined) throw new Error('two campaigns');
    expect(seat({ campaigns: [winner] })?.line).toBe('The last winner spent $1.9M');
    expect(seat({ campaigns: [{ ...winner, spentCents: null }] })?.line).toBe(
      'The last winner raised $2M',
    );
    expect(seat({ campaigns: [runnerUp] })?.line).toBe(
      'Campaign money in the last races for this seat',
    );
    expect(presentSeatMoney({ measure: 'raised', races: [] }, t, ctx, 'seat')).toBeNull();
  });

  it('says "the last winner" of the newest decided race alone', () => {
    const props = seat({ last: false });
    expect(props?.line).toBe('Campaign money in the last races for this seat');
    expect(props?.day).toBeNull();
    // The race stands behind the line with its own day.
    expect(props?.groups[0]?.heading).toBe('Election of Nov 5, 2024');
    expect(props?.groups[0]?.facts[0]?.label).toBe('Winner');
  });

  it('names a campaign that no certified result places, and says no more of it', () => {
    const [winner, runnerUp] = SEAT_KNOWN.races[0]?.campaigns ?? [];
    if (winner === undefined || runnerUp === undefined) throw new Error('two campaigns');
    const unproven = { finish: null, votes: null, spentPerVoteCents: null };
    const props = seat({
      last: false,
      marginBp: null,
      campaigns: [
        { ...winner, ...unproven },
        { ...runnerUp, ...unproven, spentCents: null },
      ],
    });
    expect(props?.groups[0]?.facts.map(({ label, value, note }) => [label, value, note])).toEqual([
      ['Carol Wynn', '$1,904,220', 'Spent'],
      ['Tomas Reyes', '$880,000', 'Raised; the spending is not known yet'],
    ]);
  });

  it('says a tie as one, and what kind of election it was', () => {
    const props = seat({ kind: 'special', marginBp: null, tied: true });
    expect(props?.day).toBe('Special election of Nov 5, 2024');
    expect(props?.groups[0]?.facts.at(-1)).toEqual({
      id: 'tie',
      label: 'Votes',
      value: 'A tie',
      note: 'Both received the same number',
    });
    expect(JSON.stringify(props)).not.toContain('Won by');
    expect(seat({ kind: 'general_runoff' })?.day).toBe('Runoff election of Nov 5, 2024');
  });

  it('names a third campaign in the race of its winner, and no runner-up', () => {
    const [winner, runnerUp] = SEAT_KNOWN.races[0]?.campaigns ?? [];
    if (winner === undefined || runnerUp === undefined) throw new Error('two campaigns');
    const third = { ...runnerUp, finish: null, votes: null, spentPerVoteCents: null };
    const props = seat({ campaigns: [winner, third] });
    expect(props?.line).toBe('The last winner spent $1.9M');
    expect(props?.groups[0]?.facts.map(({ label }) => label)).toEqual([
      'Winner',
      'Tomas Reyes',
      'Won by',
    ]);
  });

  it('keeps two elections of one day apart', () => {
    const [last] = SEAT_KNOWN.races;
    if (last === undefined) throw new Error('no race');
    const races = [last, { ...last, kind: 'special' as const, last: false }];
    const groups = presentSeatMoney({ measure: 'raised', races }, t, ctx, 'seat')?.groups ?? [];
    expect(groups.map(({ heading }) => heading)).toEqual([
      'Election of Nov 5, 2024',
      'Special election of Nov 5, 2024',
    ]);
    expect(new Set(groups.map(({ id }) => id)).size).toBe(2);
  });

  it('calls the money of a state seat contributions', () => {
    const races = SEAT_KNOWN.races.map((each) => ({
      ...each,
      campaigns: each.campaigns.map((campaign) => ({
        ...campaign,
        spentCents: null,
        spentPerVoteCents: null,
      })),
    }));
    const props = presentSeatMoney({ measure: 'contributions', races }, t, ctx, 'seat');
    expect(props?.line).toBe('The last winner reported $2M in contributions');
    expect(props?.groups[0]?.facts[0]?.note).toBe(
      'Carol Wynn. Contributions; the spending is not known yet',
    );
    expect(JSON.stringify(props)).not.toMatch(/raised/iu);
  });
});
