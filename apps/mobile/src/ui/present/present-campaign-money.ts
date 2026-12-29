import { formatDate, formatMoney } from '@citizenrun/shared';
import type { RenderedLine } from '@citizenrun/shared/record';

import type { CampaignMoneyProps } from '@/ui/components/campaign-money';
import type { SetFigure } from '@/ui/components/figure-set';
import type { SourceLineProps } from '@/ui/components/source-line';

import type { FundingT, PresentCtx } from './present-funding';
import { presentLine } from './present-line';
import { presentSourceLine } from './present-money-depth';

/** What these presenters read of a period: what the campaign spent, and the person's own money. */
export type CampaignMoneyShape = {
  /** Everyone the campaign paid, by purpose; null or absent when nothing is known. */
  ownSpending?: {
    heading: RenderedLine;
    totalCents: number;
    notItemised: RenderedLine | null;
    conflict: RenderedLine | null;
    lines: readonly {
      purpose: string;
      cents: number;
      count: number;
      basis: string;
    }[];
    joined?: { cents: number; count: number } | null | undefined;
    through: string | null;
    links: readonly { label: RenderedLine; url: string; host: string }[];
  } | null;
  /** The person has several campaigns: an amount not sent is one that may be of any of them. */
  severalCampaigns?: boolean | null | undefined;
  /** What the person gave and lent the campaign; null or absent when neither is known. */
  ownMoney?:
    | {
        givenCents: number | null;
        lentCents: number | null;
        line: RenderedLine;
      }
    | null
    | undefined;
};

/** What the campaign had left on a day. */
export type CashShape = {
  cents: number;
  asOf: string;
  sourceUrl: string | null;
  line: RenderedLine;
};

const NOTHING_OF_THEIR_OWN = 'money.own_money_none';
/** How a purpose was found where the campaign filed no category. */
const FROM_WORDS = 'purpose_map';

/** A link to a filing under its own words, with the site it opens. */
function filedLink(
  link: { label: RenderedLine; url: string; host: string },
  t: FundingT,
  testID: string,
): SourceLineProps | null {
  const label = presentLine(link.label, t);
  const source = presentSourceLine(link.url, t, testID);
  return label === null || source === null
    ? null
    : { ...source, text: t('funding:ui.campaign.link', { label, host: link.host }) };
}

/**
 * What a campaign did with its money, each amount one that was sent: what it spent, with what the
 * amount leaves out; the cash it had left, which belongs to a day and not to the period, so only the
 * period the section opens on is given one; what it was spent on, in the order sent; and the person's
 * own gifts and loans, never added together. Null when none of it is known.
 */
export function presentCampaignMoney(
  period: CampaignMoneyShape,
  cash: CashShape | null,
  t: FundingT,
  ctx: PresentCtx,
  testID: string,
): { props: CampaignMoneyProps | null; dropped: number } {
  let dropped = 0;
  const text = (line: RenderedLine | null): string | null => {
    const words = line === null ? null : presentLine(line, t);
    dropped += line !== null && words === null ? 1 : 0;
    return words;
  };
  const money = (cents: number): string => formatMoney(cents, ctx.locale);
  const day = (date: string): string => formatDate(date, ctx.locale, 'medium');

  const spending = period.ownSpending ?? null;
  const spentSaid = text(spending?.heading ?? null);
  const cashSaid = text(cash?.line ?? null);
  const figures: SetFigure[] = [];
  if (spending !== null && spentSaid !== null) {
    figures.push({
      id: 'spent',
      label: t('funding:ui.campaign.spent'),
      value: money(spending.totalCents),
      detail:
        spending.through === null
          ? null
          : t('funding:ui.campaign.through', { date: day(spending.through) }),
      said: spentSaid,
    });
  }
  if (cash !== null && cashSaid !== null) {
    figures.push({
      id: 'cash',
      label: t('funding:ui.campaign.cash'),
      value: money(cash.cents),
      detail: t('funding:ui.campaign.on', { date: day(cash.asOf) }),
      said: cashSaid,
    });
  }

  let purposes: CampaignMoneyProps['purposes'] = null;
  if (spending !== null && spentSaid !== null) {
    const payments = (count: number): string => t('funding:ui.campaign.payments', { count });
    const rows: { id: string; name: string; detail: string; amount: string }[] = spending.lines.map(
      ({ purpose, cents, count }) => ({
        id: purpose,
        name: t(`funding:purpose.${purpose}`, {
          defaultValue: t('funding:purpose.not_categorised'),
        }),
        detail: payments(count),
        amount: money(cents),
      }),
    );
    const joined = spending.joined ?? null;
    if (joined !== null) {
      rows.push({
        id: 'joined',
        name: t('funding:ui.campaign.joined'),
        detail: payments(joined.count),
        amount: money(joined.cents),
      });
    }
    if (rows.length > 0) {
      purposes = {
        labels: {
          open: t('funding:ui.campaign.purposesOpen'),
          close: t('funding:ui.campaign.purposesClose'),
        },
        columns: {
          purpose: t('funding:ui.campaign.purpose'),
          amount: t('funding:ui.column.amount'),
        },
        rows,
        notes: spending.lines.some((line) => line.basis === FROM_WORDS)
          ? [t('funding:ui.campaign.fromWords')]
          : [],
        sources: spending.links.flatMap((link, index) => {
          const source = filedLink(link, t, `${testID}-spending-source-${String(index)}`);
          return source === null ? [] : [source];
        }),
      };
    }
  }

  const own = period.ownMoney ?? null;
  const ownLine = text(own?.line ?? null);
  const ownFigure = (id: string, label: string, cents: number | null): SetFigure => {
    const value = cents === null ? null : money(cents);
    return {
      id,
      label,
      value,
      said: value === null ? null : t('funding:ui.history.said', { label, value }),
    };
  };

  const lines = [text(spending?.notItemised ?? null), text(spending?.conflict ?? null)].filter(
    (line) => line !== null,
  );
  const source =
    cash === null || cashSaid === null
      ? null
      : presentSourceLine(cash.sourceUrl, t, `${testID}-cash-source`, 'cash');
  const spent = figures.length === 0 ? null : { figures, lines, source };
  const ownProps =
    own === null || ownLine === null
      ? null
      : {
          figures:
            own.line.template === NOTHING_OF_THEIR_OWN
              ? []
              : [
                  ownFigure('given', t('funding:ui.campaign.given'), own.givenCents),
                  ownFigure('lent', t('funding:ui.campaign.lent'), own.lentCents),
                ].filter(({ value }) => value !== null || period.severalCampaigns !== true),
          line: ownLine,
        };
  return {
    props: spent === null && ownProps === null ? null : { spent, purposes, own: ownProps, testID },
    dropped,
  };
}
