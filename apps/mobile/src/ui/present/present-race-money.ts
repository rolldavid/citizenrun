import { formatCompact, formatDate, formatMoney, formatShare } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { RenderedLine } from '@citizenrun/shared/record';

import type { MoneyFact } from '@/ui/components/money-facts';
import type { RaceMoneyPerson, RaceMoneyProps } from '@/ui/components/race-money';
import type { SeatMoneyProps } from '@/ui/components/seat-money';

import { factGroup } from './present-campaign-totals';
import type { CampaignFiguresShape } from './present-campaign-totals';
import type { FundingT, PresentCtx } from './present-funding';
import { presentLine } from './present-line';
import { periodName, presentCoveredLink, presentSourceLine } from './present-money-depth';

/** What this presenter reads of everyone in a race. The API's race campaigns are one. */
export type RaceCampaignsShape = {
  status: string;
  campaigns: readonly (CampaignFiguresShape & {
    personId: string;
    name: string;
    slug: string | null;
    cycle: number | null;
    coverage: string;
    coverageLine: RenderedLine | null;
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
  races: readonly {
    electionDate: string;
    marginBp: number | null;
    campaigns: readonly {
      finish: 'winner' | 'runner_up';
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
/** The coverages that say nothing was filed, which is more than that nothing is known. */
const NO_REPORT: readonly string[] = ['no_report', 'no_registration'];
/** The one of them that says reports were filed, in its own sentence. */
const NONE_LISTED = 'money.no_report_none_listed';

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
    campaign.raisedCents !== null || campaign.spentCents !== null || campaign.cashCents !== null
  );
}

/** Whether a campaign reported that nothing came in, went out or was left. */
function isAllZero(campaign: Campaign): boolean {
  return (
    campaign.raisedCents === 0 &&
    (campaign.spentCents ?? 0) === 0 &&
    (campaign.cashCents ?? 0) === 0
  );
}

/**
 * Everyone in a race side by side: the largest amount raised first, then those whose amount raised is
 * not known, then those nothing is known of, each in the order sent. The bars are of what was raised,
 * on the scale of the largest. The newest day of the reports is said once, over the people, and by a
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
  if (!race.campaigns.some(hasAmount)) {
    return {
      title,
      note: null,
      notKnown: bind.outsideUnknown
        ? t('funding:ui.raceMoney.nothingKnown')
        : t('funding:ui.raceMoney.notKnown'),
      coverageLink: presentCoveredLink(t, `${testID}-covered`),
      people: [],
      first: FIRST,
      under: [],
      showAll: '',
      showFewer,
      testID,
    };
  }
  const day = (date: string): string => formatDate(date, ctx.locale, 'medium');
  const short = (cents: number): string => shortMoney(cents, t, ctx);
  const exact = (cents: number | null): string | null =>
    cents === null ? null : formatMoney(cents, ctx.locale);
  const share = (bp: number): string => formatShare(bp, ctx.locale, t as unknown as TFunction);

  const weightOf = (campaign: Campaign): number =>
    campaign.raisedCents ?? (hasAmount(campaign) ? -1 : -2);
  const ordered = [...race.campaigns].sort((a, b) => weightOf(b) - weightOf(a));
  const most = Math.max(0, ...ordered.map((each) => each.raisedCents ?? 0));
  const days = ordered.flatMap((each) =>
    hasAmount(each) && each.through !== null ? [each.through] : [],
  );
  const through = days.length === 0 ? null : days.reduce((a, b) => (a > b ? a : b));
  const othersKnown = ordered.some((each) => each.spentCents !== null || each.cashCents !== null);

  const people = ordered.map((campaign, index): RaceMoneyPerson => {
    const { name, raisedCents, spentCents, cashCents } = campaign;
    const own = `${testID}-${String(index)}`;
    const known = hasAmount(campaign);
    const zero = isAllZero(campaign);
    const why =
      known || !NO_REPORT.includes(campaign.coverage)
        ? null
        : campaign.coverageLine?.template === NONE_LISTED
          ? presentLine(campaign.coverageLine, t)
          : t('funding:ui.raceMoney.noReport');
    const words = !known
      ? (why ?? t('funding:ui.raceMoney.unknown'))
      : zero
        ? t('funding:ui.raceMoney.zero')
        : raisedCents === null
          ? t('funding:ui.raceMoney.raisedUnknown')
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
    const mark = bind.holderIds.includes(campaign.personId)
      ? bind.severalSeats
        ? t('funding:ui.raceMoney.holderOfSeveral')
        : t('funding:ui.raceMoney.holder')
      : null;
    const ownDay =
      !known || campaign.through === null || campaign.through === through
        ? null
        : t('funding:ui.raceMoney.day', { date: day(campaign.through) });
    const raisedLabel =
      bind.level === 'federal' && campaign.cycle !== null
        ? t('funding:ui.lead.raised', {
            cycle: periodName({ level: bind.level, cycle: campaign.cycle }, t, ctx),
          })
        : t('funding:ui.raceMoney.raised');
    const fact = (id: string, label: string, cents: number | null): MoneyFact => ({
      id,
      label,
      value: exact(cents),
    });
    const source = presentSourceLine(campaign.sourceUrl, t, `${own}-source`);
    const link =
      campaign.slug === null || !known
        ? null
        : {
            label: t('funding:ui.raceMoney.see'),
            said: t('funding:ui.raceMoney.seeSaid', { name }),
            href: `/c/${campaign.slug}/funding`,
          };
    const groups = !known
      ? []
      : [
          ...factGroup('totals', null, [
            fact('raised', raisedLabel, raisedCents),
            fact('spent', t('funding:ui.glance.spent'), spentCents),
            {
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
    const amount = raisedCents === null || zero ? null : short(raisedCents);
    const said = [
      name,
      mark,
      ownDay,
      words,
      amount,
      ...beside.map(({ text }) => text),
      amount === null ? null : t('funding:ui.raceMoney.first'),
    ]
      .filter((part) => part !== null)
      .map((part) => part.replace(/\.$/, ''));
    return {
      id: campaign.personId,
      name,
      mark,
      day: ownDay,
      raised:
        raisedCents === null || zero
          ? null
          : { value: short(raisedCents), share: most === 0 ? 0 : raisedCents / most },
      beside,
      words,
      said: `${said.join('. ')}.`,
      detail:
        groups.length === 0 && source === null
          ? null
          : { groups, lines: [], sources: source === null ? [] : [source], link },
      testID: own,
    };
  });
  return {
    title,
    note:
      through === null
        ? t('funding:ui.raceMoney.noteNoDay')
        : t('funding:ui.raceMoney.note', { date: day(through) }),
    notKnown: null,
    people,
    first: FIRST,
    under: [
      ...(othersKnown ? [] : [t('funding:ui.raceMoney.othersUnknown')]),
      ...(race.unread > 0 ? [t('funding:ui.raceMoney.unread', { count: race.unread })] : []),
    ],
    showAll: t('funding:ui.race.showAll', { count: people.length }),
    showFewer,
    testID,
  };
}

/**
 * The money of the last races of a seat: one line of what the last winner and the runner-up spent,
 * and behind it every race sent, with the spending for each vote and the margin where the result
 * gives them. Null with no race.
 */
export function presentSeatMoney(
  seat: SeatCampaignsShape,
  t: FundingT,
  ctx: PresentCtx,
  testID: string,
): SeatMoneyProps | null {
  const [last] = seat.races;
  if (last === undefined) {
    return null;
  }
  const day = (date: string): string => formatDate(date, ctx.locale, 'medium');
  const short = (cents: number): string => shortMoney(cents, t, ctx);
  const electionOf = (date: string): string =>
    t('funding:ui.seatMoney.election', { date: day(date) });
  const winners = last.campaigns.filter((each) => each.finish === 'winner');
  const [winner] = winners;
  const runnerUp = last.campaigns.find((each) => each.finish === 'runner_up')?.spentCents ?? null;
  const line =
    winner === undefined || winners.length > 1
      ? t('funding:ui.seatMoney.plain')
      : winner.spentCents === null
        ? winner.raisedCents === null
          ? t('funding:ui.seatMoney.plain')
          : t('funding:ui.seatMoney.raised', { winner: short(winner.raisedCents) })
        : runnerUp === null
          ? t('funding:ui.seatMoney.winner', { winner: short(winner.spentCents) })
          : t('funding:ui.seatMoney.both', {
              winner: short(winner.spentCents),
              runnerUp: short(runnerUp),
            });
  const whoOf = (finish: 'winner' | 'runner_up'): string =>
    finish === 'winner' ? t('funding:ui.seatMoney.winnerIs') : t('funding:ui.seatMoney.runnerUpIs');
  return {
    line,
    day: electionOf(last.electionDate),
    groups: seat.races.flatMap((race) =>
      factGroup(race.electionDate, electionOf(race.electionDate), [
        ...race.campaigns.map((each, index): MoneyFact | null => {
          const cents = each.spentCents ?? each.raisedCents;
          const notes = [
            each.name,
            each.spentCents === null ? t('funding:ui.seatMoney.onlyRaised') : null,
            each.spentPerVoteCents === null
              ? null
              : t('funding:ui.seatMoney.perVote', {
                  amount: formatMoney(each.spentPerVoteCents, ctx.locale),
                }),
          ].filter((note) => note !== null);
          return cents === null
            ? null
            : {
                id: `${each.finish}-${String(index)}`,
                label: whoOf(each.finish),
                value: formatMoney(cents, ctx.locale),
                note: notes.length === 0 ? null : notes.join('. '),
              };
        }),
        race.marginBp === null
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
    sources: seat.races.flatMap((race, at) =>
      race.campaigns.flatMap((each, index) => {
        const source = presentSourceLine(
          each.sourceUrl,
          t,
          `${testID}-source-${String(at)}-${String(index)}`,
          (host) =>
            t('funding:ui.seatMoney.source', {
              who: whoOf(each.finish),
              date: day(race.electionDate),
              host,
            }),
        );
        return source === null ? [] : [source];
      }),
    ),
    testID,
  };
}
