import type { TFunction } from 'i18next';
import type { CardContext } from '@citizenrun/cards';
import { formatDate, formatMoney, parseSafeUrl, SOURCE_URL_MAX } from '@citizenrun/shared';
import type { RenderedLine } from '@citizenrun/shared/record';

import type { CampaignMoneyProps } from '@/ui/components/campaign-money';
import type { FundingPeriodProps } from '@/ui/components/funding-period';
import type { FundingSectionProps } from '@/ui/components/funding-section';
import type { MoneyRowProps } from '@/ui/components/money-row';
import type { MoneyRowDetailProps } from '@/ui/components/money-row-detail';

import { presentCampaignMoney } from './present-campaign-money';
import type { CampaignMoneyShape, CashShape } from './present-campaign-money';
import { presentCampaignTotals } from './present-campaign-totals';
import type { CampaignTotalsShape } from './present-campaign-totals';
import { presentLine, presentLines } from './present-line';
import {
  periodName,
  presentCoverageLink,
  presentGiftFigures,
  presentOutsideTotals,
  presentSourceLine,
} from './present-money-depth';
import type { GiftsShape, OutsideTotalShape, PeriodShape } from './present-money-depth';

/** What a presenter is told about the reader: the language and the moment. */
export type PresentCtx = CardContext;

/** The translate function these presenters read the funding catalog with; the app's own `t` is one. */
export type FundingT = TFunction<readonly ['common', 'funding']>;

/** What these presenters read of a scope as the server names it. The API's scope view is one. */
export type MoneyScopeViewShape = {
  scope: string;
  /** The scope's name as stored: a state's or a county's; null where none is stored. */
  name: string | null;
  /** The name of the system the scope's reports are filed with; null when none is named. */
  system: string | null;
};

export type FundingScopeInput = {
  value: string;
  options: readonly string[];
  onSelect: (scope: string) => void;
  /** The scopes as the server names them. A scope with no view keeps the name of its code. */
  views?: readonly MoneyScopeViewShape[];
};

/**
 * The scope control: one option per scope in the order sent, each under the name sent for it, and
 * under the control the system the selected scope is filed with. The federal scope keeps its own
 * word; a scope sent with no name reads the name of its state's code.
 */
export function presentFundingScope(
  scope: FundingScopeInput | null,
  t: FundingT,
): FundingSectionProps['scope'] {
  if (scope === null) return undefined;
  const viewOf = (value: string): MoneyScopeViewShape | undefined =>
    scope.views?.find((view) => view.scope === value);
  const system = viewOf(scope.value)?.system ?? null;
  return {
    label: t('funding:ui.section.title'),
    value: scope.value,
    options: scope.options.map((value) => ({
      value,
      label:
        value === 'federal'
          ? t('funding:ui.scope.federal')
          : (viewOf(value)?.name ??
            t(`common:state.${value.toLowerCase()}`, { defaultValue: value })),
    })),
    system: system === null ? null : t('funding:ui.scope.system', { system }),
    onChange: scope.onSelect,
  };
}

/** What these presenters read of a money row. The API's money row is one. */
export type MoneyRowShape = {
  key: string;
  /** The kind of money the row is, as the API names it. */
  channel: string;
  committee: { fecId: string | null; name: string; nameAsFiled: string; hasPage: boolean };
  recipientCommittee: { fecId: string | null; name: string };
  amountCents: number | null;
  line: RenderedLine;
  sideLine: RenderedLine | null;
  notes: readonly RenderedLine[];
  filerAsOf: RenderedLine | null;
  /** The calendar date the row's reports run through. */
  through: string | null;
  links: readonly { label: RenderedLine; url: string; host: string }[];
  underReview: boolean;
  matchedByName: boolean;
};

/** What these presenters read of a group of a period. The API's money group is one. */
export type MoneyGroupShape<Row extends MoneyRowShape, Name extends string> = {
  group: Name;
  heading: RenderedLine | null;
  rows: readonly Row[];
  rowCount: number;
  /** The query behind "Show all"; null when the short list is the whole group. */
  showAll: object | null;
};

/** What these presenters read of a period. The API's money period is one. */
export type MoneyPeriodShape<Row extends MoneyRowShape, Name extends string> = {
  cycle: number;
  /** The calendar date the period's reports run through. */
  through: string | null;
  coverageLine: RenderedLine | null;
  /** The page behind the coverage line; an older server sends none. */
  coverageUrl?: string | null;
  /** The filings behind the period's figures. */
  sourceUrl?: string | null;
  /** What others spent, one total for each kind and side. */
  outside?: readonly OutsideTotalShape[];
  /** Whether a side with no total was looked at; an older answer does not say. */
  outsideChecked?: boolean;
  /** A state's or a place's total beside the one the same reports state; null for a federal period. */
  totalsCheck?: {
    agreement: string;
    rowsCents: number | null;
    /** The page of the total the same reports state. */
    secondSourceUrl?: string | null;
    line: RenderedLine | null;
  } | null;
  raised: RenderedLine | null;
  noCommitteeMoney: RenderedLine | null;
  typeBreakdown: RenderedLine | null;
  typeBreakdownRows: readonly RenderedLine[];
  registrantTotal: RenderedLine | null;
  individualsTotal: RenderedLine | null;
  platformTotals: readonly RenderedLine[];
  groups: readonly MoneyGroupShape<Row, Name>[];
  ieNone: RenderedLine | null;
  /** Where the individuals' money came from, as sent lines; its total is one of them. */
  sourceLines?: Pick<MoneySourcesShape, 'lines'> | null;
  /** How the campaign spent in the period, as filed; null or absent with nothing sent. */
  spending?: MoneySpendingShape | null;
  /** A state period's own sentence of its total; an older answer sends the default period's only. */
  summary?: RenderedLine | null | undefined;
  /** What the campaign's own summary says; an older answer does not send it. */
  totals?: CampaignTotalsShape | null | undefined;
  /** The person has several campaigns, and nothing says which of them the money is of. */
  severalCampaigns?: boolean | null | undefined;
} & GiftsShape &
  CampaignMoneyShape;

/** What these presenters read of a link a filed row carries. */
export type FiledLinkShape = { label: RenderedLine; url: string; host: string };

/** What these presenters read of one organisation a campaign paid. The API's payee row is one. */
export type SpendingRowShape = {
  key: string;
  line: RenderedLine;
  links: readonly FiledLinkShape[];
};

/** What these presenters read of a period's spending. The API's spending is one. */
export type MoneySpendingShape = {
  heading: RenderedLine;
  /** Each purpose with its subtotal line and its rows, in the order sent. */
  purposes: readonly { total: RenderedLine; rows: readonly SpendingRowShape[] }[];
  /** The people paid, as one total; no person is a value of it. */
  people: RenderedLine | null;
};

/** What these presenters read of a lobbying report about the official. The API's line is one. */
export type LobbyingLineShape = {
  key: string;
  /** The state it was filed with; an older answer does not say. */
  state?: string | undefined;
  /** The organisation that filed the report. No lobbyist is a value. */
  employerName: string;
  sourceUrl: string;
  checkedAt: string;
  line: RenderedLine;
};

/** What these presenters read of where a period's money comes from. The API's source lines are one. */
export type MoneySourcesShape = {
  lines: readonly RenderedLine[];
  groups: readonly { code: string; line: RenderedLine }[];
  /** How the groups were made; null where there are none. */
  method: RenderedLine | null;
  /** What the shares are of, where the period says another sum of the same gifts. */
  basis?: RenderedLine | null | undefined;
};

/**
 * The props of the block that says where the money comes from: the sent lines, the groups as rows
 * of a name and a share in the order sent, the method line with the link to how donors are grouped,
 * and the filing the breakdown was read from.
 */
export type MoneySourcesView = {
  title: string;
  lines: readonly string[];
  columns: { group: string; share: string };
  /** A row with no share of its own keeps its whole sentence as its name. */
  groups: readonly { id: string; name: string; share: string | null }[];
  /** What the shares are of, behind a control; null where the period says it itself. */
  basis: { labels: { open: string; close: string }; text: string } | null;
  method: { text: string | null; label: string; href: string };
  receipt: { text: string; url: string } | null;
  testID: string;
};

/**
 * A control that reports a problem: it opens the report sheet, or with `href` the correction form.
 * With `disabled` it is the offline form, which no press reaches.
 */
export type ReportControl =
  | { label: string; onPress: () => void }
  | { label: string; href: string }
  | { label: string; disabled: true }
  | null;

/** The rows behind a group's "Show all", as far as they are loaded. */
export type ShowAllState<Row extends MoneyRowShape = MoneyRowShape> = {
  rows: readonly Row[];
  status: 'loading' | 'ready' | 'loadingMore' | 'moreFailed' | 'end';
  onMore: () => void;
  onRetry: () => void;
};

/** One group's rows of the committees a topic line named, for one period. */
export type TopicRowsGroupState<Row extends MoneyRowShape = MoneyRowShape> = {
  rows: readonly Row[];
  status: 'loading' | 'ready' | 'failed';
  onRetry: () => void;
};

type Total = FundingPeriodProps['totals'][number];
type Group = FundingPeriodProps['groups'][number];
type More = NonNullable<Group['more']>;

const UNDER_REVIEW = 'money.under_review';
const IE_NONE = 'money.ie_none';
const IE_UNCHECKED = 'money.ie_unchecked';
const SOURCES_INDIVIDUALS = 'money.sources_individuals_campaign';

/** The ids of a period's parts that are no group. */
const GIFTS_ID = 'funding.gifts';
/** What every sentence of a period nobody filed a report for starts with. */
const NO_REPORT = 'money.no_report_';
const OUTSIDE_ID = 'funding.outside';
const RAISED_ID = 'funding.raised';
const SOURCE_ID = 'funding.period-source';
const AGREES_ID = 'funding.period-agrees';
const CAMPAIGN_ID = 'funding.campaign-money';
export const COVERAGE_LINK_ID = 'funding.coverage-link';

/** The bases of the ids a period derives for its groups, their rows and controls, and its breakdown. */
const GROUP_ID = 'funding.group';
const SHOW_ALL_ID = 'funding.show-all';
const SHOW_MORE_ID = 'funding.show-more';
const SHOW_FEWER_ID = 'funding.show-fewer';
const TOPIC_ROWS_ID = 'funding.topic-rows';
const TYPE_BREAKDOWN_ID = 'funding.type-breakdown';
/** The group of what others spent for and against the person. */
const OTHERS = 'others';
/** How many rows of a group stand before "Show all". */
const GROUP_FIRST = 3;
const SPENDING_GROUP = 'spending';
const LOBBYING_GROUP = 'lobbying';

const nothing = (): void => undefined;

/** An amount a line was sent with, in cents; null for a line with none, or with nothing to show. */
function centsOf(line: RenderedLine | null | undefined, value: string): number | null {
  const cents = line?.values[value];
  return typeof cents === 'number' && Number.isInteger(cents) && cents >= 0 ? cents : null;
}

/**
 * A row with the amount its bar is drawn from. `spent` is money spent by others, which the campaign
 * never received.
 */
type Weighed = { props: MoneyRowProps; cents: number | null; spent: boolean };

/** The channels of money spent by others, for or against a person. */
const SPENT: ReadonlySet<string> = new Set([
  'ie_support',
  'ie_oppose',
  'comm_cost_support',
  'comm_cost_oppose',
  'ec',
  'state_ie',
]);

/**
 * The rows with their bars: each as long as its amount is against the largest amount of its kind
 * among them. Money given and money spent by others are two kinds, and no bar sets one against the
 * other. An amount alone in its kind has no bar, since there is nothing to compare it with. No row
 * is moved.
 */
function withShares(rows: readonly Weighed[]): MoneyRowProps[] {
  return rows.map(({ props, cents, spent }) => {
    const known = rows.flatMap((row) =>
      row.spent !== spent || row.cents === null ? [] : [row.cents],
    );
    const largest = Math.max(0, ...known);
    return props.figure === null || cents === null || known.length < 2 || largest === 0
      ? props
      : { ...props, figure: { ...props.figure, share: cents / largest } };
  });
}

/** The amount a row's own sentence states; null for a row sent with none, and for a held one. */
function amountOf(row: MoneyRowShape): number | null {
  const cents = centsOf(row.line, 'amountCents');
  return row.underReview || cents === null || cents === 0 || cents !== row.amountCents
    ? null
    : cents;
}

/**
 * Whose row it is. A total over people is sent under the campaign's own name, which gave nothing:
 * it names no one, and its sentence stands alone.
 */
function nameOf(row: MoneyRowShape): string | null {
  return row.underReview ||
    (row.committee.fecId !== null && row.committee.fecId === row.recipientCommittee.fecId)
    ? null
    : row.committee.name;
}

/**
 * A money row's props, or null when this build has no words for its sentence. `dropped` counts the
 * lines under the sentence that were left out. `cents` is the amount the row's bar is drawn from:
 * the figure is the one its sentence states, and no other.
 */
export function presentMoneyRow(
  row: MoneyRowShape,
  t: FundingT,
  ctx: PresentCtx,
  bind: { onOpenReceipt: () => void; focused: boolean; testID: string },
): { props: MoneyRowProps; cents: number | null; dropped: number } | null {
  const line = presentLine(row.line, t);
  if (line === null) {
    return null;
  }
  const sideLine = row.sideLine === null ? null : presentLine(row.sideLine, t);
  const notes = presentLines(row.notes, t);
  const dropped = notes.dropped + (row.sideLine !== null && sideLine === null ? 1 : 0);
  // The spoken name begins with the visible words (WCAG 2.5.3, label in name).
  const receiptLabel =
    row.through === null
      ? t('funding:ui.receipt.plain')
      : t('funding:ui.receipt.through', {
          date: formatDate(row.through, ctx.locale, 'medium'),
        });
  const name = nameOf(row);
  const cents = name === null ? null : amountOf(row);
  return {
    cents,
    props: {
      name,
      figure: cents === null ? null : { text: formatMoney(cents, ctx.locale), share: null },
      line,
      sideLine,
      notes:
        row.matchedByName && !row.underReview
          ? [...notes.texts, t('funding:ui.state.matchedByName')]
          : notes.texts,
      receipt: row.underReview
        ? null
        : {
            label: receiptLabel,
            accessibilityLabel: t('funding:ui.receipt.open', { label: receiptLabel }),
            onPress: bind.onOpenReceipt,
          },
      underReview: row.underReview,
      focused: bind.focused,
      testID: bind.testID,
    },
    dropped,
  };
}

/** The detail behind a money row, or null when this build has no words for the row's sentence. */
export function presentMoneyRowDetail(
  row: MoneyRowShape,
  t: FundingT,
  ctx: PresentCtx,
  bind: {
    open: boolean;
    onClose: () => void;
    onOpenLink: (url: string) => void;
    report: ReportControl;
    share: { label: string; onPress: () => void } | null;
    testID: string;
  },
): MoneyRowDetailProps | null {
  const line = presentLine(row.line, t);
  if (line === null) {
    return null;
  }
  const { committee } = row;
  const links = row.links.flatMap((link, index) => {
    const label = presentLine(link.label, t);
    return label === null ? [] : [{ id: String(index), label, host: link.host, url: link.url }];
  });
  return {
    open: bind.open,
    onClose: bind.onClose,
    title: committee.name,
    nameAsFiled:
      committee.nameAsFiled === committee.name
        ? null
        : {
            label: t('funding:ui.detail.asFiled', { name: committee.nameAsFiled }),
            text: committee.nameAsFiled,
          },
    line,
    filerAsOf: row.filerAsOf === null ? null : presentLine(row.filerAsOf, t),
    through: row.through === null ? null : t('funding:ui.detail.through', { date: row.through }),
    links: { form: 'list', links, onOpen: bind.onOpenLink, testID: `${bind.testID}-link` },
    committee:
      committee.hasPage && committee.fecId !== null
        ? { label: t('funding:ui.detail.committee'), href: `/committees/${committee.fecId}` }
        : null,
    report: bind.report,
    share: bind.share,
    testID: bind.testID,
  };
}

function groupLabel(id: 'campaign' | 'earmarked' | 'bundled' | 'state', t: FundingT): string {
  switch (id) {
    case 'campaign':
      return t('funding:ui.group.campaign');
    case 'earmarked':
      return t('funding:ui.group.earmarked');
    case 'bundled':
      return t('funding:ui.group.bundled');
    case 'state':
      return t('funding:ui.group.state');
  }
}

/** A group's heading: a sentence as it was sent, or the label of a group that is sent none. */
function headingOf(
  group: MoneyGroupShape<MoneyRowShape, string>,
  t: FundingT,
): Group['heading'] | null {
  switch (group.group) {
    case 'campaign':
    case 'earmarked':
    case 'bundled':
    case 'state':
      return { text: groupLabel(group.group, t), sentence: false };
    default: {
      const text = group.heading === null ? null : presentLine(group.heading, t);
      return text === null ? null : { text, sentence: true };
    }
  }
}

/** Where the paging of an open "Show all" stands, in the component's words. */
function moreStatus(state: { status: ShowAllState['status'] } | undefined): More['status'] {
  switch (state?.status) {
    case undefined:
    case 'loading':
    case 'loadingMore':
      return 'loading';
    case 'moreFailed':
      return 'failed';
    case 'end':
      return 'end';
    case 'ready':
      return 'idle';
  }
}

/**
 * One period's props: its totals in the page's order and its groups and rows in the order they
 * were sent. `dropped` counts every line this build had no words for. Nothing is sorted, summed or
 * compared, and no line is chosen here. `total` is the amount the period leads with, and whether it
 * says that its own reports state another.
 */
export function presentFundingPeriod<Row extends MoneyRowShape, Name extends string>(
  period: MoneyPeriodShape<Row, Name>,
  t: FundingT,
  ctx: PresentCtx,
  bind: {
    testID: string;
    /** The level of the scope, and the days of the period where they are sent. */
    level: PeriodShape['level'];
    days: { from: string | null; to: string | null } | null;
    defaultCycle: number | null;
    stateSummary: RenderedLine | null;
    /** What the campaign of the officeholder had left, which stands under the default period. */
    cash?: CashShape | null;
    asFiled: boolean;
    stateSiteUrl: string | null;
    focusedRowKey: string | null;
    onOpenRow: (row: Row) => void;
    /** The rows behind "Show all", by group name, for this period. */
    showAll: Readonly<Record<string, ShowAllState<Row> | undefined>>;
    /** The names of the groups whose "Show all" is open. */
    expanded: ReadonlySet<string>;
    onShowAll: (group: Name) => void;
    onShowFewer: (group: Name) => void;
    noneReport: (which: 'ie' | 'committeeMoney') => ReportControl;
    /** The rows a topic line named, for the campaign and earmarked groups of this period. */
    topicRows: Readonly<Partial<Record<'campaign' | 'earmarked', TopicRowsGroupState<Row>>>> | null;
    onClearTopicRows: () => void;
    /** Opens the detail of a payment row, by its key. Without it a payment row has no receipt. */
    onOpenPayment?: (key: string) => void;
  },
): {
  props: FundingPeriodProps;
  dropped: number;
  total: { cents: number | null; conflict: boolean };
} {
  let dropped = 0;
  /** The line as text; a line with no words is counted and left out. */
  const text = (line: RenderedLine | null): string | null => {
    if (line === null) {
      return null;
    }
    const rendered = presentLine(line, t);
    if (rendered === null) {
      dropped += 1;
    }
    return rendered;
  };

  // A period no report covers keeps its one line, with its page, and what others spent.
  const covered = period.coverageLine === null;
  const coverageLine = text(period.coverageLine);
  const gifts = covered
    ? presentGiftFigures(period, t, ctx, GIFTS_ID)
    : { props: null, dropped: 0 };
  const periodLabel = periodName(
    { level: bind.level, cycle: period.cycle, from: bind.days?.from, to: bind.days?.to },
    t,
    ctx,
  );
  const outside = presentOutsideTotals(period.outside, t, ctx, {
    // A row under review is in no total and may not be sent, so only the server can say.
    checked: period.outsideChecked === true,
    sourceUrl: period.sourceUrl,
    testID: OUTSIDE_ID,
  });
  const isDefault = period.cycle === bind.defaultCycle;
  // The cash kept with the office held is of that office's campaign, and of several campaigns nothing
  // says which one the total is of.
  const officeCash = isDefault && period.severalCampaigns !== true ? (bind.cash ?? null) : null;
  const campaign = covered
    ? presentCampaignMoney(period, officeCash, t, ctx, CAMPAIGN_ID)
    : { props: null, dropped: 0 };
  dropped += gifts.dropped + outside.dropped + campaign.dropped;

  const totals: Total[] = [];
  const total = (id: Total['id'], rendered: string | null, over: Partial<Total> = {}): void => {
    // A period no report covers has no total of its own, whatever came with it.
    if (covered && rendered !== null) {
      totals.push({
        id,
        text: rendered,
        quiet: false,
        report: null,
        underReview: false,
        testID: null,
        reportTestID: null,
        ...over,
      });
    }
  };
  const summaryLine = covered ? (period.summary ?? (isDefault ? bind.stateSummary : null)) : null;
  const summary = text(summaryLine);
  const raised = summary === null ? text(period.raised) : null;
  const check = covered ? (period.totalsCheck ?? null) : null;
  const conflict =
    check?.agreement === 'conflict' ? (text(check.line) ?? t('funding:ui.history.conflict')) : null;
  const raisedLabel =
    bind.level === 'federal'
      ? t('funding:ui.lead.raised', { cycle: periodLabel })
      : t('funding:ui.lead.contributionsIn', { period: periodLabel });
  const lead = leadOf(period, t, {
    label: raisedLabel,
    summary: summaryLine === null || summary === null ? null : { line: summaryLine, text: summary },
    raised:
      period.raised === null || raised === null ? null : { line: period.raised, text: raised },
    checkedCents: check?.rowsCents ?? null,
  });
  // A total that leads as an amount carries its sentence behind it, and is not said twice.
  const leads = covered && lead?.cents != null;
  if (!leads) total('stateSummary', summary);
  if (bind.asFiled) total('stateAsFiled', t('funding:ui.state.asFiled'), { quiet: true });
  if (!leads) total('raised', raised, { testID: 'funding.raised' });
  if (!leads) total('totalsConflict', conflict);
  const moneyHeld = period.noCommitteeMoney?.template === UNDER_REVIEW;
  total('noCommitteeMoney', text(period.noCommitteeMoney), {
    report: moneyHeld ? null : bind.noneReport('committeeMoney'),
    underReview: moneyHeld,
    reportTestID: 'funding.no-committee-money-report',
  });
  total('typeBreakdown', text(period.typeBreakdown));
  let breakdownRows = 0;
  for (const row of period.typeBreakdownRows) {
    const before = totals.length;
    total('typeBreakdownRow', text(row), {
      quiet: true,
      testID: `${TYPE_BREAKDOWN_ID}-${String(breakdownRows)}`,
    });
    breakdownRows += totals.length - before;
  }
  total('registrantTotal', text(period.registrantTotal), { quiet: true });
  total('individualsTotal', text(period.individualsTotal));
  for (const line of period.platformTotals) total('platformTotal', text(line));

  const groups: Group[] = [];
  for (const group of period.groups) {
    const name = group.group;
    const heading = headingOf(group, t);
    if (heading === null) {
      // A heading sentence this build has no words for: the group cannot be named, so it is left out.
      dropped += group.heading === null ? 0 : 1;
      continue;
    }
    const open = bind.expanded.has(name);
    const state = bind.showAll[name];
    const topicGroup: 'campaign' | 'earmarked' | null =
      name === 'campaign' ? 'campaign' : name === 'earmarked' ? 'earmarked' : null;
    const topicState =
      bind.topicRows !== null && topicGroup !== null ? bind.topicRows[topicGroup] : undefined;
    // A group with no named row keeps its short list; loading, failed and ready-with-rows replace it.
    const topicReplacing =
      topicState !== undefined && (topicState.status !== 'ready' || topicState.rows.length > 0);
    const sent = topicReplacing
      ? topicState.status === 'ready'
        ? topicState.rows
        : []
      : open && state !== undefined && state.rows.length > 0
        ? state.rows
        : group.rows;
    // A row a link names, and one under review, stand among the first ones wherever they are.
    const isFirst = (row: MoneyRowProps, at: number): boolean =>
      at < GROUP_FIRST || row.focused || row.underReview;
    const weighed: Weighed[] = [];
    for (const row of sent) {
      const presented = presentMoneyRow(row, t, ctx, {
        onOpenReceipt: () => {
          bind.onOpenRow(row);
        },
        focused: row.key === bind.focusedRowKey,
        testID: `${GROUP_ID}-${name}-row-${String(weighed.length)}`,
      });
      if (presented === null) {
        dropped += 1;
      } else {
        dropped += presented.dropped;
        weighed.push({
          props: presented.props,
          cents: presented.cents,
          spent: SPENT.has(row.channel),
        });
      }
    }
    const all = withShares(weighed);
    const rows = topicReplacing || open ? all : all.filter(isFirst);

    let noneLine: Group['noneLine'] = null;
    let uncheckedLine: string | null = null;
    if (name === 'others' && period.ieNone !== null) {
      const template = period.ieNone.template;
      if (template === IE_NONE || template === UNDER_REVIEW) {
        const rendered = text(period.ieNone);
        if (rendered !== null) {
          const held = template === UNDER_REVIEW;
          noneLine = {
            text: rendered,
            report: held ? null : bind.noneReport('ie'),
            underReview: held,
          };
        }
      } else if (template === IE_UNCHECKED) {
        uncheckedLine = text(period.ieNone);
      }
    }
    // A heading with nothing under it says nothing: no "none" is ever made from an empty list. Rows
    // too small for the short list are still behind "Show all".
    if (
      rows.length === 0 &&
      noneLine === null &&
      uncheckedLine === null &&
      !topicReplacing &&
      group.showAll === null
    ) {
      continue;
    }

    let topicRows: Group['topicRows'] = null;
    let showAll: Group['showAll'] = null;
    let more: Group['more'] = null;
    if (topicReplacing) {
      if (topicState.status === 'ready') {
        topicRows = { note: t('funding:ui.topicRows') };
        showAll = {
          label: t('funding:ui.showAll', { count: group.rowCount }),
          onPress: () => {
            bind.onClearTopicRows();
            bind.onShowAll(name);
          },
        };
      } else {
        more = {
          status: topicState.status,
          moreLabel: t('funding:ui.showMore'),
          fewerLabel: t('funding:ui.showFewer'),
          onMore: nothing,
          onFewer: bind.onClearTopicRows,
          onRetry: topicState.onRetry,
        };
      }
    } else {
      showAll =
        (group.showAll !== null || rows.length < all.length) && !open
          ? {
              label: t('funding:ui.showAll', { count: group.rowCount }),
              onPress: () => {
                bind.onShowAll(name);
              },
            }
          : null;
      more = open
        ? {
            // The rows of a group with no more to ask for are all here.
            status: group.showAll === null ? 'end' : moreStatus(state),
            moreLabel: t('funding:ui.showMore'),
            fewerLabel: t('funding:ui.showFewer'),
            onMore: state?.onMore ?? nothing,
            onFewer: () => {
              bind.onShowFewer(name);
            },
            onRetry: state?.onRetry ?? nothing,
          }
        : null;
    }

    let siteLink: Group['siteLink'] = null;
    // The state's site is linked once: under its contributions, or under its outside spending in a
    // period that has no contribution listed.
    const linksState =
      name === 'state' ||
      (name === 'others' && !period.groups.some((other) => other.group === 'state'));
    if (linksState && bind.stateSiteUrl !== null) {
      const parsed = parseSafeUrl(bind.stateSiteUrl, SOURCE_URL_MAX);
      if (parsed !== null) {
        siteLink = {
          label: t('funding:ui.state.seeAll'),
          host: parsed.domain,
          url: bind.stateSiteUrl,
          testID: 'funding.state-see-all',
        };
      }
    }
    groups.push({
      id: name,
      siteLink,
      // Under the totals of what others spent, which say whose money it is, the rows say who spent it.
      heading:
        name === OTHERS && outside.props !== null
          ? { text: t('funding:ui.outside.who'), sentence: false }
          : heading,
      barNote: rows.some((row) => row.figure !== null && row.figure.share !== null)
        ? name === OTHERS || name === 'state'
          ? t('funding:ui.bars.amounts')
          : t('funding:ui.bars.committees')
        : null,
      rows,
      noneLine,
      uncheckedLine,
      topicRows,
      showAll,
      more,
      partTestIDs: {
        showAll: `${SHOW_ALL_ID}-${name}`,
        showMore: `${SHOW_MORE_ID}-${name}`,
        showFewer: `${SHOW_FEWER_ID}-${name}`,
        noneLine: 'funding.ie-none',
        noneReport: 'funding.ie-none-report',
        unchecked: 'funding.ie-unchecked',
        topicRows: `${TOPIC_ROWS_ID}-${name}`,
      },
      testID: `${GROUP_ID}-${name}`,
    });
  }

  // How the campaign spent stands after every group of receipts, and is never added to one.
  const spending = presentSpendingGroup(
    period.spending ?? null,
    t,
    ctx,
    bind.onOpenPayment ?? null,
  );
  dropped += spending.dropped;
  if (spending.group !== null) {
    groups.push(spending.group);
  }

  // A period sent with nothing in it says that its total is not known, and is never a bare heading.
  const bare =
    covered &&
    lead === null &&
    totals.length === 0 &&
    groups.length === 0 &&
    gifts.props === null &&
    outside.props === null &&
    campaign.props === null &&
    dropped === 0;
  const source = covered ? presentSourceLine(period.sourceUrl, t, SOURCE_ID) : null;
  // Said only beside the total it is of.
  const agrees =
    leads && check?.agreement === 'agrees'
      ? presentSourceLine(check.secondSourceUrl, t, AGREES_ID, 'agrees')
      : null;
  const spent = campaign.props?.spent ?? null;
  // Spending, cash or debts alone are worth the block too, whether or not a total is known.
  const known = period.totals ?? null;
  const anyTotal =
    known !== null &&
    (known.spentCents !== null || known.cashCents !== null || known.debtsCents !== null);
  const glance =
    covered && (bare || anyTotal || (lead !== null && lead.label !== null))
      ? presentCampaignTotals(period, t, ctx, {
          // A total that is only said in its sentence is not said to be unknown here.
          raised:
            lead !== null && lead.label === null
              ? null
              : {
                  label: lead?.label ?? raisedLabel,
                  value: lead?.cents == null ? null : formatMoney(lead.cents, ctx.locale),
                },
          level: bind.level,
          parts: lead?.parts ?? [],
          totalCents: lead?.cents ?? null,
          lines: lead?.lines ?? [],
          conflict: leads ? conflict : null,
          cash: officeCash,
          spendingLines: spent?.lines ?? [],
          sources: [source, agrees],
          testID: RAISED_ID,
        })
      : null;

  return {
    props: {
      glance,
      parts: glance === null && covered ? partFigures(lead?.parts ?? [], t, ctx) : [],
      totals,
      coverageLine,
      coverageLabel:
        period.coverageLine?.template.startsWith(NO_REPORT) === true ? periodLabel : null,
      coverageLink: covered
        ? null
        : presentCoverageLink(period.coverageLine, period.coverageUrl, t, COVERAGE_LINK_ID),
      gifts: gifts.props,
      outside: outside.props,
      campaign: glance === null ? campaign.props : purposesOf(campaign.props, period),
      source: glance === null ? source : null,
      agrees: glance === null ? agrees : null,
      groups: covered ? groups.filter((group) => group.id !== OTHERS) : [],
      outsideGroups: groups.filter((group) => group.id === OTHERS),
      testID: bind.testID,
    },
    dropped,
    total: { cents: leads ? lead.cents : null, conflict: conflict !== null },
  };
}

/** A line with the text it is drawn as. */
type Worded = { line: RenderedLine; text: string };

/** The named gifts of individuals, where the server sends an amount its other lines agree with. */
function individualsCents(
  period: Pick<MoneyPeriodShape<MoneyRowShape, string>, 'individualsTotal' | 'sourceLines'>,
): number | null {
  const sent = period.sourceLines?.lines.find((line) => line.template === SOURCES_INDIVIDUALS);
  const cents = centsOf(sent, 'amountCents');
  if (cents === null || period.individualsTotal === null) {
    return cents;
  }
  const itemised = centsOf(period.individualsTotal, 'itemizedCents');
  const unitemised = centsOf(period.individualsTotal, 'unitemizedCents');
  return itemised !== null && unitemised !== null && itemised + unitemised === cents ? cents : null;
}

/** What a period leads with: the label of its total, the amount, and what stands behind it. */
type Lead = {
  /** Null where the total is only said in a sentence with no amount. */
  label: string | null;
  cents: number | null;
  /** What came from committees and from individuals, null for the one that is not known. */
  parts: { id: 'committees' | 'individuals'; cents: number | null }[];
  lines: string[];
};

/**
 * The amounts a period leads with, each one a value of a line that was sent: what was raised, with
 * its whole sentence, then what came from committees and from individuals. Nothing is added up to
 * make one. Where one of the two is sent and the other is not known, the other says so; where a line
 * says it in two amounts, the line says it. A period no sentence gives a total of has the one its
 * check holds. Null when no amount of the kind was sent.
 */
function leadOf<Row extends MoneyRowShape, Name extends string>(
  period: MoneyPeriodShape<Row, Name>,
  t: FundingT,
  lead: {
    label: string;
    summary: Worded | null;
    raised: Worded | null;
    checkedCents: number | null;
  },
): Lead | null {
  // A state's total is of the contributions reported between its own dates: not what was raised.
  const label = lead.summary === null ? lead.label : t('funding:ui.lead.contributions');
  const committees = centsOf(period.typeBreakdown, 'committeeCents');
  const individuals = individualsCents(period);
  const said = lead.summary ?? lead.raised;
  const cents = said === null ? lead.checkedCents : centsOf(said.line, 'totalCents');

  const parts: Lead['parts'] = [];
  if (committees !== null || individuals !== null) {
    if (committees !== null || period.noCommitteeMoney === null) {
      parts.push({ id: 'committees', cents: committees });
    }
    if (individuals !== null || period.individualsTotal === null) {
      parts.push({ id: 'individuals', cents: individuals });
    }
  }
  const leads =
    cents !== null || (said === null && (parts.length > 0 || period.individualsTotal !== null));
  if (!leads && parts.length === 0) {
    return null;
  }
  return {
    label: leads ? label : null,
    cents,
    parts,
    lines: cents === null || said === null ? [] : [said.text],
  };
}

/** The parts of a period whose total is only said in a sentence, as figures of their own. */
function partFigures(
  parts: Lead['parts'],
  t: FundingT,
  ctx: PresentCtx,
): NonNullable<FundingPeriodProps['parts']> {
  return parts.map(({ id, cents }) => ({
    id,
    label:
      id === 'committees' ? t('funding:ui.lead.fromCommittees') : t('funding:ui.lead.namedGifts'),
    value: cents === null ? null : formatMoney(cents, ctx.locale),
    testID: id === 'committees' ? 'funding.from-committees' : 'funding.from-individuals',
  }));
}

/**
 * What a campaign spent its money on, where the block of totals already has what it spent, its cash
 * and the person's own money. The payments' own total is said there when the block gives another.
 */
function purposesOf(
  campaign: CampaignMoneyProps | null,
  period: { totals?: CampaignTotalsShape | null | undefined },
): CampaignMoneyProps | null {
  const purposes = campaign?.purposes ?? null;
  if (campaign === null || purposes === null) {
    return null;
  }
  const itemized = campaign.spent?.figures.find(({ id }) => id === 'spent')?.said ?? null;
  const notes =
    (period.totals?.spentCents ?? null) === null || itemized === null
      ? purposes.notes
      : [itemized, ...(campaign.spent?.lines ?? []), ...purposes.notes];
  return { ...campaign, spent: null, own: null, purposes: { ...purposes, notes } };
}

/** The ids of the controls a group has no use for still have their places. */
function partTestIDsOf(name: string): Group['partTestIDs'] {
  return {
    showAll: `${SHOW_ALL_ID}-${name}`,
    showMore: `${SHOW_MORE_ID}-${name}`,
    showFewer: `${SHOW_FEWER_ID}-${name}`,
    noneLine: `${GROUP_ID}-${name}-none`,
    noneReport: `${GROUP_ID}-${name}-none-report`,
    unchecked: `${GROUP_ID}-${name}-unchecked`,
    topicRows: `${TOPIC_ROWS_ID}-${name}`,
  };
}

/** The receipt row of a filed row: it opens the row's detail, where its links stand. */
function filedReceipt(t: FundingT, onPress: () => void): NonNullable<MoneyRowProps['receipt']> {
  const label = t('funding:ui.receipt.plain');
  return { label, accessibilityLabel: t('funding:ui.receipt.open', { label }), onPress };
}

/** A word a line was sent with; null for a line without it. */
function wordOf(line: RenderedLine, value: string): string | null {
  const word = line.values[value];
  return typeof word === 'string' && word !== '' ? word : null;
}

/** The name of the purpose a total is of, in the catalog's words. */
function purposeName(line: RenderedLine, t: FundingT): string | null {
  const purpose = wordOf(line, 'purpose');
  return purpose === null
    ? null
    : t(`funding:purpose.${purpose}`, { defaultValue: t('funding:purpose.not_categorised') });
}

/**
 * The group that says how the campaign spent, as filed: under the heading sent, each purpose's
 * subtotal as the first row of its rows, then the organisations paid in the order sent, and last
 * the people paid as one total with no name. Every figure is the one inside its sent line: nothing
 * is summed or sorted here. Null when nothing is sent, or when no line of it has words in this
 * build: a heading never stands over nothing.
 */
export function presentSpendingGroup(
  spending: MoneySpendingShape | null,
  t: FundingT,
  ctx: PresentCtx,
  onOpenRow: ((key: string) => void) | null,
): { group: Group | null; dropped: number } {
  if (spending === null) {
    return { group: null, dropped: 0 };
  }
  let dropped = 0;
  const weighed: Weighed[] = [];
  const parts: number[] = [];
  // A purpose's total is weighed against the other totals; a payment is part of one, and has no bar.
  const add = (
    line: RenderedLine,
    named: { name: string | null; weigh: boolean },
    receipt: MoneyRowProps['receipt'],
  ): boolean => {
    const text = presentLine(line, t);
    if (text === null) {
      dropped += 1;
      return false;
    }
    const cents = named.name === null ? null : centsOf(line, 'amountCents');
    weighed.push({
      spent: false,
      cents: named.weigh ? cents : null,
      props: {
        name: named.name,
        figure: cents === null ? null : { text: formatMoney(cents, ctx.locale), share: null },
        line: text,
        sideLine: null,
        notes: [],
        receipt,
        underReview: false,
        focused: false,
        testID: `${GROUP_ID}-${SPENDING_GROUP}-row-${String(weighed.length)}`,
      },
    });
    return true;
  };
  for (const purpose of spending.purposes) {
    const start = weighed.length;
    add(purpose.total, { name: purposeName(purpose.total, t), weigh: true }, null);
    for (const row of purpose.rows) {
      add(
        row.line,
        { name: wordOf(row.line, 'payee'), weigh: false },
        onOpenRow === null || row.links.length === 0
          ? null
          : filedReceipt(t, () => {
              onOpenRow(row.key);
            }),
      );
    }
    if (weighed.length > start) {
      parts.push(start);
    }
  }
  if (spending.people !== null) {
    const start = weighed.length;
    if (add(spending.people, { name: null, weigh: false }, null)) {
      parts.push(start);
    }
  }
  const rows = withShares(weighed);
  if (rows.length === 0) {
    return { group: null, dropped };
  }
  return {
    group: {
      id: SPENDING_GROUP,
      // The heading as sent; a build with no words for it keeps the group under its own label.
      heading: {
        text: presentLine(spending.heading, t) ?? t('funding:ui.group.spending'),
        sentence: false,
      },
      rows,
      parts,
      siteLink: null,
      noneLine: null,
      uncheckedLine: null,
      topicRows: null,
      showAll: null,
      more: null,
      partTestIDs: partTestIDsOf(SPENDING_GROUP),
      testID: `${GROUP_ID}-${SPENDING_GROUP}`,
    },
    dropped,
  };
}

/**
 * A state by its name inside a sentence; its code where this build has no name for it. Washington
 * says that it is the state, or a report to it would read as one to the capital.
 */
export function stateNamed(code: string, t: FundingT): string {
  if (code === 'DC') {
    return t('funding:ui.district');
  }
  return code === 'WA'
    ? t('funding:ui.washington')
    : t(`common:state.${code.toLowerCase()}`, { defaultValue: code });
}

/**
 * The group of the reports organisations filed with a state about the official, in the order sent.
 * Its heading names the state; where the reports of several stand together, each row does. A row is
 * its sent sentence, which names the organisation and never a lobbyist; its receipt opens the row's
 * detail. An empty list is no group, never a "none".
 */
export function presentLobbyingGroup(
  lines: readonly LobbyingLineShape[],
  t: FundingT,
  ctx: PresentCtx,
  bind: { onOpenRow: (key: string) => void },
): { group: Group | null; dropped: number } {
  let dropped = 0;
  const weighed: Weighed[] = [];
  const states = [...new Set(lines.map((each) => each.state))];
  const [only] = states;
  for (const each of lines) {
    const text = presentLine(each.line, t);
    if (text === null) {
      dropped += 1;
      continue;
    }
    const cents = centsOf(each.line, 'amountCents');
    weighed.push({
      cents,
      spent: false,
      props: {
        name: each.employerName,
        figure: cents === null ? null : { text: formatMoney(cents, ctx.locale), share: null },
        line: text,
        sideLine:
          states.length < 2 || each.state === undefined
            ? null
            : t('funding:ui.lobbyingTo', { state: stateNamed(each.state, t) }),
        notes: [],
        receipt:
          parseSafeUrl(each.sourceUrl, SOURCE_URL_MAX) === null
            ? null
            : filedReceipt(t, () => {
                bind.onOpenRow(each.key);
              }),
        underReview: false,
        focused: false,
        testID: `${GROUP_ID}-${LOBBYING_GROUP}-row-${String(weighed.length)}`,
      },
    });
  }
  const rows = withShares(weighed);
  if (rows.length === 0) {
    return { group: null, dropped };
  }
  return {
    group: {
      id: LOBBYING_GROUP,
      heading: {
        text:
          states.length > 1 || only === undefined
            ? t('funding:ui.group.lobbying')
            : t('funding:ui.group.lobbyingIn', { state: stateNamed(only, t) }),
        sentence: false,
      },
      rows,
      siteLink: null,
      noneLine: null,
      uncheckedLine: null,
      topicRows: null,
      showAll: null,
      more: null,
      partTestIDs: partTestIDsOf(LOBBYING_GROUP),
      testID: `${GROUP_ID}-${LOBBYING_GROUP}`,
    },
    dropped,
  };
}

type FiledDetailBind = {
  open: boolean;
  onClose: () => void;
  onOpenLink: (url: string) => void;
  testID: string;
};

/**
 * The detail behind a payment row: the row's sentence again and the filing's links, under the
 * heading of its group. It names no person, and carries no report control: a payment row is sent
 * with no report target. Null when this build has no words for the row's sentence.
 */
export function presentSpendingRowDetail(
  row: SpendingRowShape,
  heading: RenderedLine,
  t: FundingT,
  bind: FiledDetailBind,
): MoneyRowDetailProps | null {
  const line = presentLine(row.line, t);
  if (line === null) {
    return null;
  }
  const links = row.links.flatMap((link, index) => {
    const label = presentLine(link.label, t);
    return label === null ? [] : [{ id: String(index), label, host: link.host, url: link.url }];
  });
  return {
    open: bind.open,
    onClose: bind.onClose,
    title: presentLine(heading, t) ?? t('funding:ui.group.spending'),
    nameAsFiled: null,
    line,
    filerAsOf: null,
    through: null,
    links: { form: 'list', links, onOpen: bind.onOpenLink, testID: `${bind.testID}-link` },
    committee: null,
    report: null,
    share: null,
    testID: bind.testID,
  };
}

/** The calendar date of an instant, worded; null when the instant does not parse. */
function checkedDate(checkedAt: string, ctx: PresentCtx): string | null {
  if (Number.isNaN(Date.parse(checkedAt))) {
    return null;
  }
  const date = checkedAt.slice(0, 10);
  const sameYear = Number(date.slice(0, 4)) === ctx.now.getUTCFullYear();
  return formatDate(date, ctx.locale, sameYear ? 'short' : 'medium');
}

/** "host. Checked date." for a stored link and the moment it was last read; null without either. */
export function checkedLine(
  url: string,
  checkedAt: string,
  t: FundingT,
  ctx: PresentCtx,
): { text: string; host: string } | null {
  const parsed = parseSafeUrl(url, SOURCE_URL_MAX);
  const date = checkedDate(checkedAt, ctx);
  if (parsed === null || date === null) {
    return null;
  }
  return { text: t('common:source.line', { domain: parsed.domain, date }), host: parsed.domain };
}

/**
 * The detail behind a lobbying report: named by the organisation that filed it, with the row's
 * sentence again, the state, where the report is and when it was last checked, and the link. No lobbyist
 * is named, and there is no report control: a lobbying line is sent with no report target.
 */
export function presentLobbyingRowDetail(
  row: LobbyingLineShape,
  t: FundingT,
  ctx: PresentCtx,
  bind: FiledDetailBind,
): MoneyRowDetailProps | null {
  const line = presentLine(row.line, t);
  if (line === null) {
    return null;
  }
  const parsed = parseSafeUrl(row.sourceUrl, SOURCE_URL_MAX);
  return {
    open: bind.open,
    onClose: bind.onClose,
    title: row.employerName,
    nameAsFiled: null,
    line,
    filerAsOf:
      row.state === undefined
        ? null
        : t('funding:ui.lobbyingTo', { state: stateNamed(row.state, t) }),
    through: checkedLine(row.sourceUrl, row.checkedAt, t, ctx)?.text ?? null,
    links: {
      form: 'list',
      links:
        parsed === null
          ? []
          : [
              {
                id: '0',
                label: t('funding:ui.receipt.plain'),
                host: parsed.domain,
                url: row.sourceUrl,
              },
            ],
      onOpen: bind.onOpenLink,
      testID: `${bind.testID}-link`,
    },
    committee: null,
    report: null,
    share: null,
    testID: bind.testID,
  };
}

/**
 * A sentence that ends in its share: the words before the colon, and the share as the catalog
 * words it. The table sets such a figure in a column of its own.
 */
const ENDS_WITH_SHARE = /^(.*\S)\s*:\s*(\d[\d.,\s]*%)$/su;

/**
 * Where a period's money comes from, as the block draws it: the sent lines, then one row per sent
 * group line in the order sent, the share that ends each sentence set in its own column. No share
 * is computed, added or compared here, and no row is moved: the largest stands first and the
 * not-classified share last because that is how they are sent. `props` is null when nothing is
 * sent, or when this build has words for none of it.
 */
export function presentMoneySources(
  sources: MoneySourcesShape | null,
  t: FundingT,
  ctx: PresentCtx,
  bind: {
    /** What the block is called: where the money comes from, unless said otherwise. */
    title?: string;
    /** Where the page says how donors are grouped. */
    methodHref: string;
    /** The filing the breakdown was read from and when; null when none is sent. */
    receipt: { sourceUrl: string; checkedAt: string } | null;
    testID: string;
  },
): { props: MoneySourcesView | null; dropped: number } {
  if (sources === null) {
    return { props: null, dropped: 0 };
  }
  const lines = presentLines(sources.lines, t);
  let dropped = lines.dropped;
  const groups: MoneySourcesView['groups'][number][] = [];
  for (const group of sources.groups) {
    const text = presentLine(group.line, t);
    if (text === null) {
      dropped += 1;
      continue;
    }
    const [, name, share] = ENDS_WITH_SHARE.exec(text) ?? [];
    groups.push(
      name === undefined || share === undefined
        ? { id: group.code, name: text, share: null }
        : { id: group.code, name, share },
    );
  }
  const method = sources.method === null ? null : presentLine(sources.method, t);
  if (sources.method !== null && method === null) {
    dropped += 1;
  }
  const sent = sources.basis ?? null;
  const basis = sent === null ? null : presentLine(sent, t);
  if (sent !== null && basis === null) {
    dropped += 1;
  }
  if (lines.texts.length === 0 && groups.length === 0) {
    return { props: null, dropped };
  }
  const receipt =
    bind.receipt === null
      ? null
      : checkedLine(bind.receipt.sourceUrl, bind.receipt.checkedAt, t, ctx);
  return {
    props: {
      title: bind.title ?? t('funding:ui.sources.title'),
      lines: lines.texts,
      columns: { group: t('funding:ui.sources.group'), share: t('funding:ui.sources.share') },
      groups,
      basis:
        basis === null
          ? null
          : {
              labels: {
                open: t('funding:ui.sources.basisOpen'),
                close: t('funding:ui.sources.basisClose'),
              },
              text: basis,
            },
      method: { text: method, label: t('funding:ui.sources.method'), href: bind.methodHref },
      receipt: receipt === null ? null : { text: receipt.text, url: bind.receipt?.sourceUrl ?? '' },
      testID: bind.testID,
    },
    dropped,
  };
}

/** The block that says where the money comes from, with the committees that gave behind a control. */
export type PeriodSourcesView = MoneySourcesView & {
  committees: { labels: { open: string; close: string }; view: MoneySourcesView } | null;
};

/**
 * Where a period's money comes from: the named gifts by industry, or why they are not grouped, and
 * the committees that gave behind a control. Where only the committees are sent they are the block
 * itself, so a control never stands alone. Null when nothing of it is sent.
 */
export function presentPeriodSources(
  sent: {
    individuals: MoneySourcesShape | null;
    /** Why the individuals' gifts are not grouped. */
    withheld: RenderedLine | null;
    committees: MoneySourcesShape | null;
  },
  t: FundingT,
  ctx: PresentCtx,
  bind: Omit<Parameters<typeof presentMoneySources>[3], 'title'>,
): { props: PeriodSourcesView | null; dropped: number } {
  const gifts = presentMoneySources(
    sent.individuals ??
      (sent.withheld === null ? null : { lines: [sent.withheld], groups: [], method: null }),
    t,
    ctx,
    bind,
  );
  const committees = presentMoneySources(sent.committees, t, ctx, {
    methodHref: bind.methodHref,
    // The one filing stands under the first block.
    receipt: gifts.props === null ? bind.receipt : null,
    ...(gifts.props === null
      ? { testID: bind.testID }
      : {
          title: t('funding:ui.sources.committeesTitle'),
          testID: `${bind.testID}-of-committees`,
        }),
  });
  const dropped = gifts.dropped + committees.dropped;
  if (gifts.props === null) {
    return {
      props: committees.props === null ? null : { ...committees.props, committees: null },
      dropped,
    };
  }
  return {
    props: {
      ...gifts.props,
      committees:
        committees.props === null
          ? null
          : {
              labels: {
                open: t('funding:ui.sources.committeesOpen'),
                close: t('funding:ui.sources.committeesClose'),
              },
              view: committees.props,
            },
    },
    dropped,
  };
}

/**
 * The one funding line under a person's row on an office page, or null when the person has none.
 * It reads the period and nothing else of the person, so every person on a page gets the same words
 * for the same period. Under a person's own figures it is the same two words for everyone, and
 * `underFigures` is the person's name, for the link's spoken name alone.
 */
export function presentFundingPointer(
  item: { fundingPointer: { cycle: number | null } | null },
  slug: string,
  t: FundingT,
  underFigures: string | null = null,
): { text: string; said?: string; href: string } | null {
  if (item.fundingPointer === null) {
    return null;
  }
  const href = `/c/${slug}/funding`;
  if (underFigures !== null) {
    return {
      text: t('funding:ui.pointer.see'),
      said: t('funding:ui.pointer.said', { name: underFigures }),
      href,
    };
  }
  const { cycle } = item.fundingPointer;
  const text =
    cycle === null
      ? presentLine({ template: 'money.office_pointer_no_period', values: {} }, t)
      : presentLine({ template: 'money.office_pointer', values: { cycle } }, t);
  return text === null ? null : { text, href };
}
