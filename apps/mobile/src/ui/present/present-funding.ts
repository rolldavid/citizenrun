import type { TFunction } from 'i18next';
import type { CardContext } from '@citizenrun/cards';
import { parseSafeUrl, SOURCE_URL_MAX } from '@citizenrun/shared';
import type { RenderedLine } from '@citizenrun/shared/record';

import type { FundingPeriodProps } from '@/ui/components/funding-period';
import type { FundingSectionProps } from '@/ui/components/funding-section';
import type { MoneyRowProps } from '@/ui/components/money-row';
import type { MoneyRowDetailProps } from '@/ui/components/money-row-detail';

import { presentLine, presentLines } from './present-line';

/** What a presenter is told about the reader: the language and the moment. */
export type PresentCtx = CardContext;

/** The translate function these presenters read the funding catalog with; the app's own `t` is one. */
export type FundingT = TFunction<readonly ['common', 'funding']>;

export type FundingScopeInput = {
  value: string;
  options: readonly string[];
  onSelect: (scope: string) => void;
};

export function presentFundingScope(
  scope: FundingScopeInput | null,
  t: FundingT,
): FundingSectionProps['scope'] {
  if (scope === null) return undefined;
  return {
    label: t('funding:ui.section.title'),
    value: scope.value,
    options: scope.options.map((value) => ({
      value,
      label:
        value === 'federal'
          ? t('funding:ui.scope.federal')
          : t(`common:state.${value.toLowerCase()}`, { defaultValue: value }),
    })),
    onChange: scope.onSelect,
  };
}

/** What these presenters read of a money row. The API's money row is one. */
export type MoneyRowShape = {
  key: string;
  committee: { fecId: string | null; name: string; nameAsFiled: string; hasPage: boolean };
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
  coverageLine: RenderedLine | null;
  raised: RenderedLine | null;
  noCommitteeMoney: RenderedLine | null;
  typeBreakdown: RenderedLine | null;
  typeBreakdownRows: readonly RenderedLine[];
  registrantTotal: RenderedLine | null;
  individualsTotal: RenderedLine | null;
  platformTotals: readonly RenderedLine[];
  groups: readonly MoneyGroupShape<Row, Name>[];
  ieNone: RenderedLine | null;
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

/** The bases of the ids a period derives for its groups, their rows and controls, and its breakdown. */
const GROUP_ID = 'funding.group';
const SHOW_ALL_ID = 'funding.show-all';
const SHOW_MORE_ID = 'funding.show-more';
const SHOW_FEWER_ID = 'funding.show-fewer';
const TOPIC_ROWS_ID = 'funding.topic-rows';
const TYPE_BREAKDOWN_ID = 'funding.type-breakdown';

const nothing = (): void => undefined;

/**
 * A money row's props, or null when this build has no words for its sentence. `dropped` counts the
 * lines under the sentence that were left out. No amount is read here.
 */
export function presentMoneyRow(
  row: MoneyRowShape,
  t: FundingT,
  ctx: PresentCtx,
  bind: { onOpenReceipt: () => void; focused: boolean; testID: string },
): { props: MoneyRowProps; dropped: number } | null {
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
      : t('funding:ui.receipt.through', { date: row.through });
  return {
    props: {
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
 * compared, and no line is chosen here.
 */
export function presentFundingPeriod<Row extends MoneyRowShape, Name extends string>(
  period: MoneyPeriodShape<Row, Name>,
  t: FundingT,
  ctx: PresentCtx,
  bind: {
    testID: string;
    defaultCycle: number | null;
    stateSummary: RenderedLine | null;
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
  },
): { props: FundingPeriodProps; dropped: number } {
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

  if (period.coverageLine !== null) {
    return {
      props: {
        totals: [],
        coverageLine: text(period.coverageLine),
        groups: [],
        testID: bind.testID,
      },
      dropped,
    };
  }

  const totals: Total[] = [];
  const total = (id: Total['id'], rendered: string | null, over: Partial<Total> = {}): void => {
    if (rendered !== null) {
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
  const summary = period.cycle === bind.defaultCycle ? text(bind.stateSummary) : null;
  total('stateSummary', summary);
  if (bind.asFiled) total('stateAsFiled', t('funding:ui.state.asFiled'), { quiet: true });
  if (summary === null) total('raised', text(period.raised), { testID: 'funding.raised' });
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
    const rows: MoneyRowProps[] = [];
    for (const row of sent) {
      const presented = presentMoneyRow(row, t, ctx, {
        onOpenReceipt: () => {
          bind.onOpenRow(row);
        },
        focused: row.key === bind.focusedRowKey,
        testID: `${GROUP_ID}-${name}-row-${String(rows.length)}`,
      });
      if (presented === null) {
        dropped += 1;
      } else {
        dropped += presented.dropped;
        rows.push(presented.props);
      }
    }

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
    // A heading with nothing under it says nothing: no "none" is ever made from an empty list.
    if (rows.length === 0 && noneLine === null && uncheckedLine === null && !topicReplacing) {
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
            if (group.showAll !== null) bind.onShowAll(name);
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
        group.showAll !== null && !open
          ? {
              label: t('funding:ui.showAll', { count: group.rowCount }),
              onPress: () => {
                bind.onShowAll(name);
              },
            }
          : null;
      more = open
        ? {
            status: moreStatus(state),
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
    if (name === 'state' && bind.stateSiteUrl !== null) {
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
      heading,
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

  return {
    props: { totals, coverageLine: null, groups, testID: bind.testID },
    dropped,
  };
}

/**
 * The one funding line under a person's row on an office page, or null when the person has none.
 * It reads the period and nothing else of the person, so every person on a page gets the same words
 * for the same period.
 */
export function presentFundingPointer(
  item: { fundingPointer: { cycle: number | null } | null },
  slug: string,
  t: FundingT,
): { text: string; href: string } | null {
  if (item.fundingPointer === null) {
    return null;
  }
  const { cycle } = item.fundingPointer;
  const text =
    cycle === null
      ? presentLine({ template: 'money.office_pointer_no_period', values: {} }, t)
      : presentLine({ template: 'money.office_pointer', values: { cycle } }, t);
  return text === null ? null : { text, href: `/c/${slug}/funding` };
}
