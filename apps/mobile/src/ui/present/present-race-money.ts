import { formatCompact, formatDate, formatMoney, formatShare } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { RenderedLine } from '@citizenrun/shared/record';

import type { MoneyFact } from '@/ui/components/money-facts';
import type { RaceMoneyPerson, RaceMoneyProps } from '@/ui/components/race-money';
import type { SeatMoneyProps } from '@/ui/components/seat-money';
import type { SourceLineProps } from '@/ui/components/source-line';

import { factGroup } from './present-campaign-totals';
import type { CampaignFiguresShape } from './present-campaign-totals';
import type { FundingT, PresentCtx } from './present-funding';
import { presentLine } from './present-line';
import { periodName, presentCoveredLink, presentSourceLine } from './present-money-depth';

/** What the totals of a scope are: all that was raised, or the contributions a state's file lists. */
type Measure = 'raised' | 'contributions';

/** What this presenter reads of everyone in a race. The API's race campaigns are one. */
export type RaceCampaignsShape = {
  status: string;
  measure: Measure;
  campaigns: readonly (CampaignFiguresShape & {
    personId: string;
    name: string;
    slug: string | null;
    /** False for someone who is on the list and no longer runs. */
    running: boolean;
    cycle: number | null;
    from: string | null;
    to: string | null;
    coverage: string;
    coverageLine: RenderedLine | null;
    /** Whose the money on file is: of this race, of several campaigns together, or of another one. */
    basis: 'this_race' | 'together' | 'other_race' | null;
    togetherCount: number | null;
    togetherCents: number | null;
    through: string | null;
    raisedCents: number | null;
    committeeShareBp: number | null;
    smallDonorShareBp: number | null;
    givenCents: number | null;
    lentCents: number | null;
    sourceUrl: string | null;
  })[];
  unread: number;
};

/** What this presenter reads of the last races of a seat. The API's seat campaigns are one. */
export type SeatCampaignsShape = {
  measure: Measure;
  races: readonly {
    electionDate: string;
    kind: 'general' | 'general_runoff' | 'special' | null;
    /** The seat's newest decided race, with its winner known. */
    last: boolean;
    marginBp: number | null;
    tied: boolean;
    campaigns: readonly {
      /** Null where no certified result says so. */
      finish: 'winner' | 'runner_up' | null;
      name: string | null;
      raisedCents: number | null;
      spentCents: number | null;
      spentPerVoteCents: number | null;
      sourceUrl: string | null;
    }[];
  }[];
};

const CENTS_PER_DOLLAR = 100;
/** How many people stand there before "Show all" is pressed. */
const FIRST = 5;
/** The coverages whose reason is known and sent: they say more than that nothing is known. */
const REASONED: readonly string[] = ['no_report', 'no_registration'];

type Campaign = RaceCampaignsShape['campaigns'][number];

/** An amount in short, "$4.3M"; the exact one is a press away. */
function shortMoney(cents: number, t: FundingT, ctx: PresentCtx): string {
  return t('funding:ui.raceMoney.amount', {
    amount: formatCompact(
      Math.round(cents / CENTS_PER_DOLLAR),
      ctx.locale,
      t as unknown as TFunction,
    ),
  });
}

function hasAmount(campaign: Campaign): boolean {
  return (
    campaign.raisedCents !== null ||
    campaign.togetherCents !== null ||
    campaign.spentCents !== null ||
    campaign.cashCents !== null
  );
}

/** Why there is no report, in the words sent; null where that is not known. */
function reasonOf(campaign: Campaign, t: FundingT): string | null {
  return hasAmount(campaign) ||
    campaign.coverageLine === null ||
    !REASONED.includes(campaign.coverage)
    ? null
    : presentLine(campaign.coverageLine, t);
}

const periodKeyOf = ({ cycle, from, to }: Campaign): string =>
  [cycle, from ?? '', to ?? ''].join('|');

/** The period most of the race's amounts are of, the newest one of two that are as common. */
function commonPeriodOf(campaigns: readonly Campaign[]): Campaign | null {
  const known = campaigns.filter((each) => hasAmount(each) && each.cycle !== null);
  const count = (key: string): number => known.filter((each) => periodKeyOf(each) === key).length;
  return known.reduce<Campaign | null>((best, each) => {
    if (best === null) return each;
    const more = count(periodKeyOf(each)) - count(periodKeyOf(best));
    return more > 0 || (more === 0 && (each.cycle ?? 0) > (best.cycle ?? 0)) ? each : best;
  }, null);
}

/**
 * Everyone in a race side by side: those who run with an amount of this race and its period, the
 * largest first; then those with an amount that is not one of this race alone, those nothing is known
 * of, and last those who no longer run, each in the order sent. The bars compare the first of these,
 * two or more of them, and nobody else: a sum of two campaigns has no bar and no place among them
 * (D-1169). The period and the newest day of the reports are said once, over the people, and by a
 * person whose own is another. Null when the race lists nobody or is switched off.
 */
export function presentRaceMoney(
  race: RaceCampaignsShape,
  t: FundingT,
  ctx: PresentCtx,
  bind: {
    /** The people who hold the office now, and whether it has more than one seat. */
    holderIds: readonly string[];
    severalSeats: boolean;
    level: 'federal' | 'state' | 'local';
    /** Nothing is known of what others spent either, so one line speaks for both. */
    outsideUnknown: boolean;
    testID: string;
  },
): RaceMoneyProps | null {
  if (race.status === 'off' || race.campaigns.length === 0) {
    return null;
  }
  const { testID } = bind;
  const title = t('funding:ui.raceMoney.title');
  const showFewer = t('funding:ui.showFewer');
  const reasons = race.campaigns.map((each) => reasonOf(each, t));
  const [reason] = reasons;
  const sameReason = reason != null && reasons.every((each) => each === reason) ? reason : null;
  if (
    !race.campaigns.some(hasAmount) &&
    (sameReason !== null ||
      (reasons.every((each) => each === null) &&
        race.campaigns.every((each) => each.basis !== 'other_race')))
  ) {
    return {
      title,
      note: null,
      notKnown:
        sameReason ??
        (bind.outsideUnknown
          ? t('funding:ui.raceMoney.nothingKnown')
          : t('funding:ui.raceMoney.notKnown')),
      coverageLink: sameReason === null ? presentCoveredLink(t, `${testID}-covered`) : null,
      people: [],
      first: FIRST,
      under: [],
      showAll: '',
      showFewer,
      testID,
    };
  }
  const raisedIs = race.measure === 'raised';
  const day = (date: string): string => formatDate(date, ctx.locale, 'medium');
  const short = (cents: number): string => shortMoney(cents, t, ctx);
  const exact = (cents: number | null): string | null =>
    cents === null ? null : formatMoney(cents, ctx.locale);
  const share = (bp: number): string => formatShare(bp, ctx.locale, t as unknown as TFunction);
  const nameOf = ({ cycle, from, to }: Campaign): string | null =>
    cycle === null ? null : periodName({ level: bind.level, cycle, from, to }, t, ctx);

  const common = commonPeriodOf(race.campaigns);
  const inPeriod = (campaign: Campaign): boolean =>
    common !== null && periodKeyOf(campaign) === periodKeyOf(common);
  const compares = (campaign: Campaign): boolean =>
    campaign.running && campaign.raisedCents !== null && inPeriod(campaign);
  const placeOf = (campaign: Campaign): number =>
    !campaign.running ? 3 : compares(campaign) ? 0 : hasAmount(campaign) ? 1 : 2;
  const ordered = [...race.campaigns].sort(
    (a, b) =>
      placeOf(a) - placeOf(b) ||
      (placeOf(a) === 0 ? (b.raisedCents ?? 0) - (a.raisedCents ?? 0) : 0),
  );
  const compared = ordered.filter(compares);
  const most = Math.max(0, ...compared.map((each) => each.raisedCents ?? 0));
  const days = ordered.flatMap((each) =>
    hasAmount(each) && inPeriod(each) && each.through !== null ? [each.through] : [],
  );
  const through = days.length === 0 ? null : days.reduce((a, b) => (a > b ? a : b));
  const own = ordered.filter((each) => each.basis === 'this_race' && hasAmount(each));
  const othersKnown = own.some((each) => each.spentCents !== null || each.cashCents !== null);

  const people = ordered.map((campaign, index): RaceMoneyPerson => {
    const { name, raisedCents, spentCents, cashCents } = campaign;
    const row = `${testID}-${String(index)}`;
    const known = hasAmount(campaign);
    const together =
      campaign.togetherCents === null || campaign.togetherCount === null
        ? null
        : { count: campaign.togetherCount, cents: campaign.togetherCents };
    const togetherWords = (amount: string, count: number): string =>
      raisedIs
        ? t('funding:ui.raceMoney.together', { count, amount })
        : t('funding:ui.raceMoney.accountsTogether', { count, amount });
    // Nothing raised is not nothing spent: only a spending reported as zero is said to be one.
    const none = raisedCents === 0;
    const zero = none && spentCents === 0 && (cashCents ?? 0) === 0;
    const words = !known
      ? campaign.basis === 'other_race'
        ? t('funding:ui.raceMoney.otherRace')
        : (reasonOf(campaign, t) ?? t('funding:ui.raceMoney.unknown'))
      : together !== null
        ? togetherWords(short(together.cents), together.count)
        : zero
          ? t('funding:ui.raceMoney.zero')
          : none
            ? raisedIs
              ? t('funding:ui.raceMoney.zeroRaised')
              : t('funding:ui.raceMoney.zeroContributions')
            : raisedCents === null
              ? raisedIs
                ? t('funding:ui.raceMoney.raisedUnknown')
                : t('funding:ui.raceMoney.contributionsUnknown')
              : null;
    const beside: RaceMoneyPerson['beside'][number][] = zero
      ? []
      : [
          ...(spentCents === null
            ? []
            : [
                {
                  id: 'spent' as const,
                  text: t('funding:ui.raceMoney.spent', { amount: short(spentCents) }),
                },
              ]),
          ...(cashCents === null
            ? []
            : [
                {
                  id: 'cash' as const,
                  text: t('funding:ui.raceMoney.cash', { amount: short(cashCents) }),
                },
              ]),
        ];
    const marks = [
      ...(bind.holderIds.includes(campaign.personId)
        ? [
            bind.severalSeats
              ? t('funding:ui.raceMoney.holderOfSeveral')
              : t('funding:ui.raceMoney.holder'),
          ]
        : []),
      ...(campaign.running ? [] : [t('funding:ui.raceMoney.gone')]),
    ];
    const period = nameOf(campaign);
    const ownDay = !known
      ? null
      : !inPeriod(campaign) && period !== null
        ? campaign.through === null
          ? t('funding:ui.raceMoney.otherPeriodNoDay', { period })
          : t('funding:ui.raceMoney.otherPeriod', { period, date: day(campaign.through) })
        : campaign.through === null
          ? t('funding:ui.raceMoney.noDay')
          : campaign.through === through
            ? null
            : t('funding:ui.raceMoney.day', { date: day(campaign.through) });
    const raisedLabel = raisedIs
      ? period === null
        ? t('funding:ui.raceMoney.raised')
        : t('funding:ui.lead.raised', { cycle: period })
      : period === null
        ? t('funding:ui.lead.contributions')
        : t('funding:ui.lead.contributionsIn', { period });
    const fact = (id: string, label: string, cents: number | null): MoneyFact => ({
      id,
      label,
      value: exact(cents),
    });
    const source = presentSourceLine(campaign.sourceUrl, t, `${row}-source`);
    const link =
      campaign.slug === null || (!known && campaign.basis === null)
        ? null
        : {
            label: t('funding:ui.raceMoney.see'),
            said: t('funding:ui.raceMoney.seeSaid', { name }),
            href: `/c/${campaign.slug}/funding`,
          };
    const groups = !known
      ? []
      : together !== null
        ? factGroup('totals', null, [
            {
              ...fact('together', raisedLabel, together.cents),
              note: raisedIs
                ? t('funding:ui.glance.together', { count: together.count })
                : t('funding:ui.glance.accountsTogether', { count: together.count }),
            },
          ])
        : [
            ...factGroup('totals', null, [
              fact('raised', raisedLabel, raisedCents),
              fact('spent', t('funding:ui.glance.spent'), spentCents),
              campaign.cashBelowZero
                ? null
                : {
                    ...fact('cash', t('funding:ui.campaign.cash'), cashCents),
                    note:
                      cashCents === null ||
                      campaign.balancesAsOf === null ||
                      campaign.balancesAsOf === campaign.through
                        ? null
                        : t('funding:ui.campaign.on', { date: day(campaign.balancesAsOf) }),
                  },
              (campaign.debtsCents ?? 0) === 0
                ? null
                : fact('debts', t('funding:ui.glance.debts'), campaign.debtsCents),
            ]),
            ...factGroup('from', t('funding:ui.glance.from'), [
              campaign.committeeShareBp === null
                ? null
                : {
                    id: 'committees',
                    label: t('funding:ui.glance.committees'),
                    value: share(campaign.committeeShareBp),
                    note: t('funding:ui.raceMoney.ofTotal'),
                  },
              campaign.smallDonorShareBp === null
                ? null
                : {
                    id: 'small',
                    label: t('funding:ui.raceMoney.smallDonors'),
                    value: share(campaign.smallDonorShareBp),
                    note: t('funding:ui.raceMoney.ofIndividuals'),
                  },
            ]),
            ...(zero
              ? []
              : factGroup('own', t('funding:ui.glance.own'), [
                  campaign.givenCents === null
                    ? null
                    : fact('given', t('funding:ui.glance.given'), campaign.givenCents),
                  campaign.lentCents === null
                    ? null
                    : fact('lent', t('funding:ui.glance.lent'), campaign.lentCents),
                ])),
          ];
    // A row is read as what it draws, in its order; the one amount with no word gets it at the end.
    const amount = raisedCents === null || none ? null : short(raisedCents);
    const said = [
      name,
      ...marks,
      ownDay,
      words,
      amount,
      ...beside.map(({ text }) => text),
      amount === null
        ? null
        : raisedIs
          ? t('funding:ui.raceMoney.first')
          : t('funding:ui.raceMoney.firstContributions'),
    ]
      .filter((part) => part !== null)
      .map((part) => part.replace(/\.$/, ''));
    return {
      id: campaign.personId,
      name,
      marks,
      day: ownDay,
      raised:
        amount === null
          ? null
          : {
              value: amount,
              // One amount alone is long or short beside nothing.
              share: compares(campaign) && compared.length > 1 ? (raisedCents ?? 0) / most : null,
            },
      beside,
      words,
      said: `${said.join('. ')}.`,
      detail:
        groups.length === 0 && source === null && link === null
          ? null
          : {
              groups,
              lines: together === null ? [] : [t('funding:ui.glance.movedBetween')],
              sources: source === null ? [] : [source],
              link,
            },
      testID: row,
    };
  });
  const period = common === null ? null : nameOf(common);
  return {
    title,
    note:
      period === null
        ? null
        : raisedIs
          ? through === null
            ? t('funding:ui.raceMoney.noteNoDay', { period })
            : t('funding:ui.raceMoney.note', { period, date: day(through) })
          : through === null
            ? t('funding:ui.lead.contributionsIn', { period })
            : t('funding:ui.raceMoney.noteContributions', { period, date: day(through) }),
    notKnown: null,
    people,
    first: FIRST,
    under: [
      ...(othersKnown || own.length === 0
        ? []
        : own.some((each) => each.cashBelowZero)
          ? [t('funding:ui.raceMoney.spentUnknown')]
          : [t('funding:ui.raceMoney.othersUnknown')]),
      ...(race.unread > 0 ? [t('funding:ui.raceMoney.unread', { count: race.unread })] : []),
    ],
    showAll: t('funding:ui.race.showAll', { count: people.length }),
    showFewer,
    testID,
  };
}

/** What a race of a seat is called: a special or a runoff election says that it is one. */
function electionName(
  race: SeatCampaignsShape['races'][number],
  t: FundingT,
  ctx: PresentCtx,
): string {
  const date = formatDate(race.electionDate, ctx.locale, 'medium');
  switch (race.kind) {
    case 'special':
      return t('funding:ui.seatMoney.special', { date });
    case 'general_runoff':
      return t('funding:ui.seatMoney.runoff', { date });
    default:
      return t('funding:ui.seatMoney.election', { date });
  }
}

/**
 * The money of the last races of a seat: one line of what the last winner and the runner-up spent,
 * said only of the seat's newest decided race, and behind it every race sent, with the spending for
 * each vote and the margin where a certified result gives them. A campaign no such result places has
 * its name and its money alone. One line names each site the amounts were read from. Null with no race.
 */
export function presentSeatMoney(
  seat: SeatCampaignsShape,
  t: FundingT,
  ctx: PresentCtx,
  testID: string,
): SeatMoneyProps | null {
  if (seat.races.length === 0) {
    return null;
  }
  const raisedIs = seat.measure === 'raised';
  const short = (cents: number): string => shortMoney(cents, t, ctx);
  const electionOf = (race: SeatCampaignsShape['races'][number]): string =>
    electionName(race, t, ctx);
  const last = seat.races.find((race) => race.last);
  const winner = last?.campaigns.find((each) => each.finish === 'winner');
  const runnerUp = last?.campaigns.find((each) => each.finish === 'runner_up')?.spentCents ?? null;
  const lineOf = (): string | null => {
    if (winner === undefined) return null;
    if (winner.spentCents !== null) {
      return runnerUp === null
        ? t('funding:ui.seatMoney.winner', { winner: short(winner.spentCents) })
        : t('funding:ui.seatMoney.both', {
            winner: short(winner.spentCents),
            runnerUp: short(runnerUp),
          });
    }
    if (winner.raisedCents === null) return null;
    return raisedIs
      ? t('funding:ui.seatMoney.raised', { winner: short(winner.raisedCents) })
      : t('funding:ui.seatMoney.contributions', { winner: short(winner.raisedCents) });
  };
  const line = lineOf();
  const sources = new Map<string, SourceLineProps>();
  for (const { sourceUrl } of seat.races.flatMap((race) => race.campaigns)) {
    const source = presentSourceLine(sourceUrl, t, `${testID}-source-${String(sources.size)}`);
    if (source !== null && !sources.has(source.text)) {
      sources.set(source.text, source);
    }
  }
  return {
    line: line ?? t('funding:ui.seatMoney.plain'),
    day: line === null || last === undefined ? null : electionOf(last),
    groups: seat.races.flatMap((race) =>
      factGroup(`${race.electionDate}-${race.kind ?? ''}`, electionOf(race), [
        ...race.campaigns.map((each, index): MoneyFact | null => {
          const cents = each.spentCents ?? each.raisedCents;
          const notes = [
            each.finish === null ? null : each.name,
            each.spentCents === null
              ? raisedIs
                ? t('funding:ui.seatMoney.onlyRaised')
                : t('funding:ui.seatMoney.onlyContributions')
              : each.spentPerVoteCents === null
                ? t('funding:ui.seatMoney.spent')
                : t('funding:ui.seatMoney.perVote', {
                    amount: formatMoney(each.spentPerVoteCents, ctx.locale),
                  }),
          ].filter((note) => note !== null);
          const label =
            each.finish === 'winner'
              ? t('funding:ui.seatMoney.winnerIs')
              : each.finish === 'runner_up'
                ? t('funding:ui.seatMoney.runnerUpIs')
                : each.name;
          return cents === null || label === null
            ? null
            : {
                id: `${each.finish ?? 'campaign'}-${String(index)}`,
                label,
                value: formatMoney(cents, ctx.locale),
                note: notes.join('. '),
              };
        }),
        race.tied
          ? {
              id: 'tie',
              label: t('funding:ui.seatMoney.votes'),
              value: t('funding:ui.seatMoney.tie'),
              note: t('funding:ui.seatMoney.tied'),
            }
          : race.marginBp === null
            ? null
            : {
                id: 'margin',
                label: t('funding:ui.seatMoney.margin'),
                value: formatShare(race.marginBp, ctx.locale, t as unknown as TFunction),
                note: t('funding:ui.seatMoney.ofVotes'),
              },
      ]),
    ),
    lines: [],
    sources: [...sources.values()],
    testID,
  };
}
