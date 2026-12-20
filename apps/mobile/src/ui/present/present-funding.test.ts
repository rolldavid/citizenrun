import { createI18n } from '@citizenrun/shared';
import { line } from '@citizenrun/shared/record';
import type { RenderedLine } from '@citizenrun/shared/record';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import type { FundingFooterProps } from '@/ui/components/funding-footer';
import type { FundingPeriodProps } from '@/ui/components/funding-period';
import type { FundingPointerProps } from '@/ui/components/funding-pointer';
import type { FundingSectionProps } from '@/ui/components/funding-section';
import type { MoneyGroupHeadingProps } from '@/ui/components/money-group-heading';
import type { MoneyRowProps } from '@/ui/components/money-row';
import type { MoneyRowDetailProps } from '@/ui/components/money-row-detail';
import type { ReceiptLinksProps } from '@/ui/components/receipt-links';
import type { UnderReviewProps } from '@/ui/components/under-review';

import {
  presentFundingPeriod,
  presentFundingPointer,
  presentFundingScope,
  presentMoneyRow,
  presentMoneyRowDetail,
} from './present-funding';
import type {
  MoneyGroupShape,
  MoneyPeriodShape,
  MoneyRowShape,
  ReportControl,
  ShowAllState,
} from './present-funding';

/**
 * A money row as a caller holds it: what the presenters read, and more of what the API sends. The
 * presenters take the caller's own row type and hand the same rows back.
 */
type MoneyRow = MoneyRowShape & {
  channel: 'direct' | 'earmarked_through' | 'state_direct';
  cycle: number;
  amountCents: number | null;
  count: number | null;
  smallGroup: boolean;
  underFloor: boolean;
  itemUrl: string;
};
type MoneyGroupName =
  'campaign' | 'earmarked' | 'others' | 'leadership' | 'jfc' | 'state' | 'bundled';
type MoneyGroup = MoneyGroupShape<MoneyRow, MoneyGroupName> & {
  showAll: { channels: readonly string[]; recipientKind: string } | null;
};
type MoneyPeriod = MoneyPeriodShape<MoneyRow, MoneyGroupName> & {
  groups: readonly MoneyGroup[];
};

const { t } = createI18n();
const ctx = { locale: 'en', now: new FakeClock('2026-11-15T17:00:00.000Z').now() };

// Every person, committee and amount here is invented.
const CAMPAIGN = 'Fixture for Congress';
const HEADING = line('money.others_heading', { name: 'Dana Fixture' });
const RAISED = line('money.raised', { name: 'Dana Fixture', totalCents: 125_000_000, cycle: 2026 });
const HELD = line('money.under_review', {});

/** A line as a newer server may send it: a template this build has no words for. */
function newer(template = 'money.from_a_newer_server'): RenderedLine {
  return { template, values: {} } as RenderedLine;
}

/** A direct contribution of `amountCents` from the committee with this letter. */
function direct(letter: string, amountCents: number, over: Partial<MoneyRow> = {}): MoneyRow {
  const name = `Fixture Committee ${letter} PAC`;
  const fecId = `C0000000${String(letter.charCodeAt(0) - 64)}`;
  return {
    key: `money:direct:${fecId}:2026`,
    channel: 'direct',
    committee: { fecId, name, nameAsFiled: name, hasPage: true },
    cycle: 2026,
    amountCents,
    count: null,
    smallGroup: false,
    underFloor: false,
    line: line('money.direct', {
      committee: name,
      amountCents,
      recipientCommittee: CAMPAIGN,
      cycle: 2026,
    }),
    sideLine: line('money.limit_multicandidate', { committee: name, limitCents: 500_000 }),
    notes: [],
    filerAsOf: null,
    through: '2026-09-30',
    links: [
      {
        label: line('money.link_committee', { committee: name }),
        url: `https://www.fec.gov/data/committee/${fecId}/`,
        host: 'www.fec.gov',
      },
    ],
    underReview: false,
    matchedByName: false,
    itemUrl: `/c/dana-fixture/funding?item=${fecId}`,
    ...over,
  };
}

/** A group this small: no amount, no count, and one link, to the committee's page on the FEC's site. */
function smallGroup(): MoneyRow {
  const name = 'Fixture Committee S';
  return direct('S', 0, {
    channel: 'earmarked_through',
    amountCents: null,
    count: null,
    smallGroup: true,
    line: line('money.earmarked_small', {
      recipientCommittee: CAMPAIGN,
      committee: name,
      cycle: 2026,
    }),
    sideLine: null,
    through: null,
    links: [
      {
        label: line('money.link_committee', { committee: name }),
        url: 'https://www.fec.gov/data/committee/C00000019/',
        host: 'www.fec.gov',
      },
    ],
  });
}

function group(name: MoneyGroupName, rows: MoneyRow[], over: Partial<MoneyGroup> = {}): MoneyGroup {
  return {
    group: name,
    heading: name === 'others' ? HEADING : null,
    rows,
    rowCount: rows.length,
    showAll: null,
    ...over,
  };
}

function period(over: Partial<MoneyPeriod> = {}): MoneyPeriod {
  return {
    cycle: 2026,
    coverageLine: null,
    raised: RAISED,
    noCommitteeMoney: null,
    typeBreakdown: null,
    typeBreakdownRows: [],
    registrantTotal: null,
    individualsTotal: null,
    platformTotals: [],
    groups: [],
    ieNone: null,
    ...over,
  };
}

type Bind = Parameters<typeof presentFundingPeriod<MoneyRow, MoneyGroupName>>[3];

function bind(over: Partial<Bind> = {}): Bind {
  return {
    testID: 'funding.period-body',
    defaultCycle: 2026,
    stateSummary: null,
    asFiled: false,
    stateSiteUrl: null,
    focusedRowKey: null,
    onOpenRow: () => undefined,
    showAll: {},
    expanded: new Set<string>(),
    onShowAll: () => undefined,
    onShowFewer: () => undefined,
    noneReport: () => null,
    topicRows: null,
    onClearTopicRows: () => undefined,
    ...over,
  };
}

const rowBind = { onOpenReceipt: (): void => undefined, focused: false, testID: 'funding.row' };
const detailBind = {
  open: true,
  onClose: (): void => undefined,
  onOpenLink: (): void => undefined,
  report: null,
  share: null,
  testID: 'funding.row-detail',
};

describe('presentMoneyRow', () => {
  it('fills the row from its lines', () => {
    const onOpenReceipt = vi.fn<() => void>();
    const row = direct('A', 1_000_000, {
      notes: [
        line('money.refunded_by_recipient', {
          recipientCommittee: CAMPAIGN,
          amountCents: 100_000,
          committee: 'Fixture Committee A PAC',
          cycle: 2026,
        }),
      ],
    });
    const presented = presentMoneyRow(row, t, ctx, {
      onOpenReceipt,
      focused: true,
      testID: 'funding.group-campaign-row-0',
    });
    expect(presented).toEqual({
      props: {
        line: 'Fixture Committee A PAC gave $10,000 to Fixture for Congress in 2025-26, net of refunds and voided contributions.',
        sideLine:
          'Fixture Committee A PAC is registered as a multicandidate committee, which may give a candidate $5,000 per election.',
        notes: [
          'Fixture for Congress reported refunding $1,000 to Fixture Committee A PAC in 2025-26.',
        ],
        receipt: {
          label: 'Filings · reports through Wednesday, September 30, 2026',
          accessibilityLabel:
            'Filings · reports through Wednesday, September 30, 2026, for this row',
          onPress: onOpenReceipt,
        },
        underReview: false,
        focused: true,
        testID: 'funding.group-campaign-row-0',
      },
      dropped: 0,
    });
    // With no date the receipt row says only what it opens.
    expect(presentMoneyRow({ ...row, through: null }, t, ctx, rowBind)?.props.receipt?.label).toBe(
      'Filings',
    );
  });

  it('a line with no words is left out and counted', () => {
    // The sentence itself: no row.
    expect(presentMoneyRow(direct('A', 1_000_000, { line: newer() }), t, ctx, rowBind)).toBeNull();
    // The comparison and a note: the row stands without them, and both are counted.
    const presented = presentMoneyRow(
      direct('A', 1_000_000, { sideLine: newer(), notes: [newer()] }),
      t,
      ctx,
      rowBind,
    );
    expect(presented?.props.sideLine).toBeNull();
    expect(presented?.props.notes).toEqual([]);
    expect(presented?.dropped).toBe(2);
  });

  it('a held row has no receipt', () => {
    const presented = presentMoneyRow(
      direct('A', 1_000_000, { line: HELD, sideLine: null, underReview: true }),
      t,
      ctx,
      rowBind,
    );
    expect(presented?.props).toMatchObject({
      line: 'Under review',
      receipt: null,
      underReview: true,
    });
  });
});

describe('presentMoneyRowDetail', () => {
  it('small group', () => {
    const row = smallGroup();
    const detail = presentMoneyRowDetail(row, t, ctx, detailBind);
    // Exactly one link, to the committee's page on the FEC's site, with its words and host as sent.
    expect(detail?.links.links).toEqual([
      {
        id: '0',
        label: 'Fixture Committee S on fec.gov.',
        host: 'www.fec.gov',
        url: 'https://www.fec.gov/data/committee/C00000019/',
      },
    ]);
    expect(detail?.links.testID).toBe('funding.row-detail-link');
    expect(detail?.through).toBeNull();
    // The row's words hold no amount: the only digits are the group's floor and the period.
    const text = presentMoneyRow(row, t, ctx, rowBind)?.props.line ?? '';
    expect(text).toBe(
      'Individuals gave to Fixture for Congress in fewer than 5 contributions earmarked through Fixture Committee S, 2025-26. The amount is not shown for a group this small.',
    );
    expect(text).not.toMatch(/\$/);
    expect(text.match(/\d[\d,.]*/g)).toEqual(['5', '2025', '26.']);
    expect(detail?.line).toBe(text);
  });

  it('name as filed one tap away', () => {
    // Equal names: nothing to say.
    expect(
      presentMoneyRowDetail(direct('A', 1_000_000), t, ctx, detailBind)?.nameAsFiled,
    ).toBeNull();
    // A name filed in another form: worded once, with the bare name beside it.
    const row = direct('A', 1_000_000);
    const filed = presentMoneyRowDetail(
      { ...row, committee: { ...row.committee, nameAsFiled: 'FIXTURE COMMITTEE A PAC' } },
      t,
      ctx,
      detailBind,
    );
    expect(filed?.title).toBe('Fixture Committee A PAC');
    expect(filed?.nameAsFiled).toEqual({
      label: 'Name as filed: FIXTURE COMMITTEE A PAC',
      text: 'FIXTURE COMMITTEE A PAC',
    });
  });

  it('committee link only with a page', () => {
    const row = direct('A', 1_000_000);
    expect(presentMoneyRowDetail(row, t, ctx, detailBind)?.committee).toEqual({
      label: 'About this committee',
      href: '/committees/C00000001',
    });
    const noPage = { ...row, committee: { ...row.committee, hasPage: false } };
    expect(presentMoneyRowDetail(noPage, t, ctx, detailBind)?.committee).toBeNull();
    const noId = { ...row, committee: { ...row.committee, fecId: null } };
    expect(presentMoneyRowDetail(noId, t, ctx, detailBind)?.committee).toBeNull();
  });

  it('carries the dated lines, the links in order and the controls it is given', () => {
    const report: ReportControl = { label: 'Report a problem', onPress: () => undefined };
    const share = { label: 'Copy link', onPress: (): void => undefined };
    const onClose = vi.fn<() => void>();
    const onOpenLink = vi.fn<(url: string) => void>();
    const row = direct('A', 1_000_000, {
      filerAsOf: line('money.filer_asof_complete', {
        sCents: 4_000_000,
        committee: 'Fixture Committee A PAC',
        cycle: 2026,
        through: '2026-09-30',
      }),
      links: [
        {
          label: line('money.link_committee', { committee: 'Fixture Committee B PAC' }),
          url: 'https://www.fec.gov/data/committee/C00000002/',
          host: 'www.fec.gov',
        },
        { label: newer(), url: 'https://www.fec.gov/data/', host: 'www.fec.gov' },
        {
          label: line('money.link_committee', { committee: 'Fixture Committee A PAC' }),
          url: 'https://www.fec.gov/data/committee/C00000001/',
          host: 'www.fec.gov',
        },
      ],
    });
    const detail = presentMoneyRowDetail(row, t, ctx, {
      open: false,
      onClose,
      onOpenLink,
      report,
      share,
      testID: 'funding.row-detail',
    });
    expect(detail?.open).toBe(false);
    expect(detail?.onClose).toBe(onClose);
    expect(detail?.links.onOpen).toBe(onOpenLink);
    expect(detail?.report).toBe(report);
    expect(detail?.share).toBe(share);
    expect(typeof detail?.filerAsOf).toBe('string');
    expect(detail?.through).toBe('Built from reports through Wednesday, September 30, 2026.');
    // The links in the order sent, each under its place there; one with no words is left out.
    expect(detail?.links.links.map((link) => [link.id, link.url])).toEqual([
      ['0', 'https://www.fec.gov/data/committee/C00000002/'],
      ['2', 'https://www.fec.gov/data/committee/C00000001/'],
    ]);
    // A row whose sentence has no words has no detail.
    expect(presentMoneyRowDetail({ ...row, line: newer() }, t, ctx, detailBind)).toBeNull();
  });
});

describe('presentFundingPeriod', () => {
  it("order is the server's", () => {
    // Out of amount order and out of alphabetical order: C $5,000, A $10,000, B $2,500.
    const rows = [direct('C', 500_000), direct('A', 1_000_000), direct('B', 250_000)];
    const groups = [group('earmarked', [smallGroup()]), group('campaign', rows)];
    const { props, dropped } = presentFundingPeriod(period({ groups }), t, ctx, bind());
    expect(dropped).toBe(0);
    // The groups in the order sent, and the rows of each in the order sent.
    expect(props.groups.map((each) => each.id)).toEqual(['earmarked', 'campaign']);
    expect(props.groups[1]?.rows.map((row) => row.line.slice(0, 23))).toEqual([
      'Fixture Committee C PAC',
      'Fixture Committee A PAC',
      'Fixture Committee B PAC',
    ]);
    // Ids by group and by position.
    expect(props.testID).toBe('funding.period-body');
    expect(props.groups[1]?.testID).toBe('funding.group-campaign');
    expect(props.groups[1]?.rows.map((row) => row.testID)).toEqual([
      'funding.group-campaign-row-0',
      'funding.group-campaign-row-1',
      'funding.group-campaign-row-2',
    ]);
    expect(props.groups[1]?.partTestIDs).toEqual({
      showAll: 'funding.show-all-campaign',
      showMore: 'funding.show-more-campaign',
      showFewer: 'funding.show-fewer-campaign',
      noneLine: 'funding.ie-none',
      noneReport: 'funding.ie-none-report',
      unchecked: 'funding.ie-unchecked',
      topicRows: 'funding.topic-rows-campaign',
    });
    // A group that is sent no heading gets its label; a group that is sent one keeps the sentence.
    expect(props.groups.map((each) => each.heading)).toEqual([
      { text: "Individuals' contributions earmarked through a committee", sentence: false },
      { text: "Committees' own contributions to the campaign", sentence: false },
    ]);
  });

  it('the totals stand in the page order, each when it is sent', () => {
    const full = period({
      noCommitteeMoney: null,
      typeBreakdown: line('money.type_breakdown', { committeeCents: 18_000_000, cycle: 2026 }),
      typeBreakdownRows: [
        line('money.type_breakdown_row', { kind: 'party', amountCents: 4_000_000 }),
        line('money.type_breakdown_row', { kind: 'pac_corporation', amountCents: 9_500_000 }),
      ],
      registrantTotal: line('money.registrant_total', { amountCents: 3_000_000, cycle: 2026 }),
      individualsTotal: line('money.individuals_total', {
        itemizedCents: 70_000_000,
        unitemizedCents: 15_000_000,
        cycle: 2026,
      }),
    });
    const { props, dropped } = presentFundingPeriod(full, t, ctx, bind());
    expect(dropped).toBe(0);
    expect(
      props.totals.map((total) => [total.id, total.quiet, total.testID, total.reportTestID]),
    ).toEqual([
      ['raised', false, 'funding.raised', null],
      ['typeBreakdown', false, null, null],
      ['typeBreakdownRow', true, 'funding.type-breakdown-0', null],
      ['typeBreakdownRow', true, 'funding.type-breakdown-1', null],
      ['registrantTotal', true, null, null],
      ['individualsTotal', false, null, null],
    ]);
    expect(props.totals[0]?.text).toBe(
      "Dana Fixture's campaign reported raising $1,250,000 in 2025-26.",
    );
    // No total carries a report control but the zero of committee money.
    expect(props.totals.every((total) => total.report === null && !total.underReview)).toBe(true);
    // A period that is not covered: its one line.
    const gap = presentFundingPeriod(
      period({
        raised: null,
        coverageLine: line('money.not_covered', {}),
      }),
      t,
      ctx,
      bind(),
    );
    expect(gap.props.totals).toEqual([]);
    expect(typeof gap.props.coverageLine).toBe('string');
  });

  it('no none from an empty list', () => {
    // Spending by others with no row and no line sent: the group is not drawn at all.
    const empty = presentFundingPeriod(
      period({ groups: [group('campaign', [direct('A', 1_000_000)]), group('others', [])] }),
      t,
      ctx,
      bind(),
    );
    expect(empty.props.groups.map((each) => each.id)).toEqual(['campaign']);
    expect(JSON.stringify(empty.props)).not.toContain('No independent spending');

    // A check that could not be made: the unchecked line, no none line and no report control.
    const noneReport = vi.fn<(which: 'ie' | 'committeeMoney') => ReportControl>(() => ({
      label: 'Report a problem',
      onPress: () => undefined,
    }));
    const unchecked = presentFundingPeriod(
      period({ groups: [group('others', [])], ieNone: line('money.ie_unchecked', {}) }),
      t,
      ctx,
      bind({ noneReport }),
    );
    expect(unchecked.props.groups).toHaveLength(1);
    expect(unchecked.props.groups[0]).toMatchObject({
      id: 'others',
      heading: {
        text: "Spending by others, for or against Dana Fixture. Not received by Dana Fixture's campaign.",
        sentence: true,
      },
      rows: [],
      noneLine: null,
      uncheckedLine: 'Spending by others for this period could not be checked yet.',
    });
    expect(noneReport).not.toHaveBeenCalledWith('ie');
    expect(JSON.stringify(unchecked.props)).not.toContain('Report a problem');

    // The line belongs to spending by others: with no such group sent, it is drawn nowhere.
    const alone = presentFundingPeriod(
      period({
        groups: [group('campaign', [direct('A', 1_000_000)])],
        ieNone: line('money.ie_unchecked', {}),
      }),
      t,
      ctx,
      bind(),
    );
    expect(alone.props.groups.every((each) => each.uncheckedLine === null)).toBe(true);
  });

  it('none line carries its report', () => {
    const ie: ReportControl = { label: 'Report a problem', onPress: () => undefined };
    const money: ReportControl = { label: 'Report a problem', href: '/support' };
    const noneReport = (which: 'ie' | 'committeeMoney'): ReportControl =>
      which === 'ie' ? ie : money;
    const { props } = presentFundingPeriod(
      period({
        noCommitteeMoney: line('money.no_committee_money', { cycle: 2026 }),
        groups: [group('others', [])],
        ieNone: line('money.ie_none', { name: 'Dana Fixture', through: '2026-09-30' }),
      }),
      t,
      ctx,
      bind({ noneReport }),
    );
    const none = props.groups[0]?.noneLine;
    expect(none?.report).toBe(ie);
    expect(none?.underReview).toBe(false);
    expect(none?.text).toContain('No independent spending naming Dana Fixture');
    expect(props.groups[0]?.uncheckedLine).toBeNull();
    const zero = props.totals.find((total) => total.id === 'noCommitteeMoney');
    expect(zero).toMatchObject({
      text: 'No committee money in 2025-26.',
      report: money,
      underReview: false,
      testID: null,
      reportTestID: 'funding.no-committee-money-report',
    });
  });

  it('held none', () => {
    const noneReport = vi.fn<(which: 'ie' | 'committeeMoney') => ReportControl>(() => ({
      label: 'Report a problem',
      onPress: () => undefined,
    }));
    const { props, dropped } = presentFundingPeriod(
      period({ noCommitteeMoney: HELD, groups: [group('others', [])], ieNone: HELD }),
      t,
      ctx,
      bind({ noneReport }),
    );
    expect(dropped).toBe(0);
    // Each held line is the notice's words, held, with no report control.
    expect(props.groups[0]?.noneLine).toEqual({
      text: 'Under review',
      report: null,
      underReview: true,
    });
    expect(props.totals.find((total) => total.id === 'noCommitteeMoney')).toMatchObject({
      text: 'Under review',
      report: null,
      underReview: true,
    });
    expect(noneReport).not.toHaveBeenCalled();
  });

  it('newer line counted', () => {
    // A total this build has no words for: left out, and counted once.
    const one = presentFundingPeriod(period({ raised: newer() }), t, ctx, bind());
    expect(one.dropped).toBe(1);
    expect(one.props.totals).toEqual([]);
    // Every kind of line is counted: a total, a breakdown row, a row, a comparison, a note, a
    // heading sentence and the line under spending by others.
    const many = presentFundingPeriod(
      period({
        typeBreakdownRows: [
          newer(),
          line('money.type_breakdown_row', { kind: 'pac_corporation', amountCents: 9_500_000 }),
        ],
        groups: [
          group('campaign', [
            direct('A', 1_000_000, { line: newer() }),
            direct('B', 250_000, { sideLine: newer(), notes: [newer()] }),
          ]),
          group('leadership', [direct('C', 500_000)], { heading: newer() }),
          group('others', [direct('D', 100_000)]),
        ],
        ieNone: newer(),
      }),
      t,
      ctx,
      bind(),
    );
    expect(many.dropped).toBe(5);
    // What is left keeps its order and its ids by position.
    expect(many.props.totals.map((total) => total.testID)).toEqual([
      'funding.raised',
      'funding.type-breakdown-0',
    ]);
    expect(many.props.groups.map((each) => each.id)).toEqual(['campaign', 'others']);
    expect(many.props.groups[0]?.rows.map((row) => row.testID)).toEqual([
      'funding.group-campaign-row-0',
    ]);
    expect(many.props.groups[0]?.rows[0]?.line.slice(0, 23)).toBe('Fixture Committee B PAC');
  });

  it('show all, and the rows behind it', () => {
    const onShowAll = vi.fn<(name: MoneyGroupName) => void>();
    const onShowFewer = vi.fn<(name: MoneyGroupName) => void>();
    const onOpenRow = vi.fn<(row: MoneyRow) => void>();
    const short = [direct('C', 500_000), direct('A', 1_000_000)];
    const all = [...short, direct('B', 250_000), direct('E', 50_000)];
    const sent = period({
      groups: [
        group('campaign', short, {
          rowCount: 147,
          showAll: { channels: ['direct'], recipientKind: 'campaign' },
        }),
      ],
    });

    // Closed: the short list and the control, which names the group it opens.
    const closed = presentFundingPeriod(sent, t, ctx, bind({ onShowAll, onOpenRow })).props
      .groups[0];
    expect(closed?.rows).toHaveLength(2);
    expect(closed?.showAll?.label).toBe('Show all 147 rows');
    expect(closed?.more).toBeNull();
    closed?.showAll?.onPress();
    expect(onShowAll).toHaveBeenLastCalledWith('campaign');
    // A receipt row opens the row it stands in.
    closed?.rows[1]?.receipt?.onPress();
    expect(onOpenRow).toHaveBeenLastCalledWith(short[1]);

    // Open: the rows behind it, in the order sent, and the paging in the component's words.
    const state = (status: ShowAllState['status'], rows: MoneyRow[]): ShowAllState<MoneyRow> => ({
      rows,
      status,
      onMore: () => undefined,
      onRetry: () => undefined,
    });
    const open = (showAll: ShowAllState<MoneyRow> | undefined) =>
      presentFundingPeriod(
        sent,
        t,
        ctx,
        bind({
          expanded: new Set(['campaign']),
          showAll: { campaign: showAll },
          onShowFewer,
          focusedRowKey: all[2]?.key ?? null,
        }),
      ).props.groups[0];
    const ready = open(state('ready', all));
    expect(ready?.showAll).toBeNull();
    expect(ready?.rows.map((row) => row.line.slice(0, 23))).toEqual([
      'Fixture Committee C PAC',
      'Fixture Committee A PAC',
      'Fixture Committee B PAC',
      'Fixture Committee E PAC',
    ]);
    expect(ready?.rows.map((row) => row.focused)).toEqual([false, false, true, false]);
    expect(ready?.more).toMatchObject({
      status: 'idle',
      moreLabel: 'Show more',
      fewerLabel: 'Show fewer',
    });
    ready?.more?.onFewer();
    expect(onShowFewer).toHaveBeenLastCalledWith('campaign');
    // The first page on its way: the short list stays, and the paging says it is loading.
    expect(open(state('loading', []))?.rows).toHaveLength(2);
    expect(open(undefined)?.more?.status).toBe('loading');
    expect(open(state('loading', []))?.more?.status).toBe('loading');
    expect(open(state('loadingMore', all))?.more?.status).toBe('loading');
    expect(open(state('moreFailed', all))?.more?.status).toBe('failed');
    expect(open(state('end', all))?.more?.status).toBe('end');
    // One row, one word for it.
    const single = presentFundingPeriod(
      period({
        groups: [
          group('campaign', [], {
            rows: [direct('A', 1_000_000)],
            rowCount: 1,
            showAll: { channels: ['direct'], recipientKind: 'campaign' },
          }),
        ],
      }),
      t,
      ctx,
      bind(),
    );
    expect(single.props.groups[0]?.showAll?.label).toBe('Show the 1 row');
  });
});

describe('presentFundingPeriod topic rows', () => {
  it('topic rows replace the short list', () => {
    const rowB = direct('B', 1_000_000);
    const rowA = direct('A', 500_000);
    const shortA = direct('C', 2_000_000);
    const made = presentFundingPeriod(
      period({
        groups: [
          group('campaign', [shortA], {
            rowCount: 10,
            showAll: { channels: ['direct'], recipientKind: 'campaign' },
          }),
          group('earmarked', [smallGroup()], { rowCount: 4 }),
        ],
      }),
      t,
      ctx,
      bind({
        topicRows: {
          campaign: { rows: [rowB, rowA], status: 'ready', onRetry: () => undefined },
          earmarked: { rows: [], status: 'ready', onRetry: () => undefined },
        },
      }),
    );
    const campaign = made.props.groups[0];
    const earmarked = made.props.groups[1];
    expect(campaign?.rows.map((r) => r.line)).toEqual([
      expect.stringContaining('Fixture Committee B PAC'),
      expect.stringContaining('Fixture Committee A PAC'),
    ]);
    expect(campaign?.topicRows).toEqual({
      note: 'Rows of the committees named on the topic line.',
    });
    expect(campaign?.partTestIDs.topicRows).toBe('funding.topic-rows-campaign');
    expect(campaign?.showAll?.label).toBe('Show all 10 rows');
    expect(campaign?.more).toBeNull();
    // A group with no named row keeps its short list.
    expect(earmarked?.rows).toHaveLength(1);
    expect(earmarked?.topicRows).toBeNull();
  });

  it('show all clears the filter and opens the whole group', () => {
    const calls: string[] = [];
    const made = presentFundingPeriod(
      period({
        groups: [
          group('campaign', [direct('C', 2_000_000)], {
            rowCount: 10,
            showAll: { channels: ['direct'], recipientKind: 'campaign' },
          }),
          group('earmarked', [smallGroup()], { rowCount: 3, showAll: null }),
        ],
      }),
      t,
      ctx,
      bind({
        topicRows: {
          campaign: {
            rows: [direct('A', 500_000)],
            status: 'ready',
            onRetry: () => undefined,
          },
          earmarked: {
            rows: [smallGroup()],
            status: 'ready',
            onRetry: () => undefined,
          },
        },
        onClearTopicRows: () => {
          calls.push('clear');
        },
        onShowAll: (name) => {
          calls.push(`showAll:${name}`);
        },
      }),
    );
    made.props.groups[0]?.showAll?.onPress();
    expect(calls).toEqual(['clear', 'showAll:campaign']);
    calls.length = 0;
    // A group whose whole list fit in its short list clears the filter without requesting pages.
    made.props.groups[1]?.showAll?.onPress();
    expect(calls).toEqual(['clear']);
  });

  it('loading and failed topic rows', () => {
    const onRetry = vi.fn<() => void>();
    const onClear = vi.fn<() => void>();
    const made = presentFundingPeriod(
      period({
        groups: [
          group('campaign', [direct('A', 1_000_000)], { rowCount: 6 }),
          group('earmarked', [smallGroup()], { rowCount: 2 }),
        ],
      }),
      t,
      ctx,
      bind({
        topicRows: {
          campaign: { rows: [], status: 'loading', onRetry },
          earmarked: { rows: [], status: 'failed', onRetry },
        },
        onClearTopicRows: onClear,
      }),
    );
    const campaign = made.props.groups[0];
    const earmarked = made.props.groups[1];
    expect(campaign?.rows).toEqual([]);
    expect(campaign?.more?.status).toBe('loading');
    expect(campaign?.showAll).toBeNull();
    expect(earmarked?.rows).toEqual([]);
    expect(earmarked?.more?.status).toBe('failed');
    earmarked?.more?.onRetry();
    expect(onRetry).toHaveBeenCalledTimes(1);
    earmarked?.more?.onFewer();
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});

describe('presentFundingPointer', () => {
  it('pointer is identical', () => {
    // Two people on one page, for the same period: the same words.
    const one = presentFundingPointer({ fundingPointer: { cycle: 2026 } }, 'dana-fixture', t);
    const two = presentFundingPointer({ fundingPointer: { cycle: 2026 } }, 'robin-fixture', t);
    expect(one).toEqual({
      text: 'Funding on record for 2025-26. See funding.',
      href: '/c/dana-fixture/funding',
    });
    expect(two?.text).toBe(one?.text);
    expect(two?.href).toBe('/c/robin-fixture/funding');
    // Nothing else of the person reaches the words.
    const rich = {
      fundingPointer: { cycle: 2026 },
      name: 'Robin Fixture',
      totalCents: 99_000_000,
    };
    expect(presentFundingPointer(rich, 'robin-fixture', t)?.text).toBe(one?.text);
    // No period: the sentence that names none. No pointer: nothing.
    expect(presentFundingPointer({ fundingPointer: { cycle: null } }, 'dana-fixture', t)).toEqual({
      text: 'Funding on record. See funding.',
      href: '/c/dana-fixture/funding',
    });
    expect(presentFundingPointer({ fundingPointer: null }, 'dana-fixture', t)).toBeNull();
  });
});

describe('the props of the nine components', () => {
  it('case 16: no Funding props type carries a vote', () => {
    // No props type of the Funding components can carry a vote: none has a key a vote would use.
    type VoteKey = 'vote' | 'option' | 'tallies' | 'partyTallies' | 'counted' | 'motion';
    type Element<T> = T extends readonly (infer Item)[] ? Item : never;
    type Scope = NonNullable<FundingSectionProps['scope']>;
    type Total = Element<FundingPeriodProps['totals']>;
    type Group = Element<FundingPeriodProps['groups']>;
    type Link = Element<ReceiptLinksProps['links']>;
    type Keys =
      | keyof FundingSectionProps
      | keyof FundingSectionProps['partTestIDs']
      | keyof Scope
      | keyof Element<Scope['options']>
      | keyof Element<FundingSectionProps['periods']>
      | keyof FundingPeriodProps
      | keyof Total
      | keyof Group
      | keyof Group['heading']
      | keyof NonNullable<Group['siteLink']>
      | keyof NonNullable<Group['noneLine']>
      | keyof NonNullable<Group['more']>
      | keyof Group['partTestIDs']
      | keyof MoneyGroupHeadingProps
      | keyof MoneyRowProps
      | keyof NonNullable<MoneyRowProps['receipt']>
      | keyof MoneyRowDetailProps
      | keyof NonNullable<MoneyRowDetailProps['nameAsFiled']>
      | keyof NonNullable<MoneyRowDetailProps['committee']>
      | keyof ReceiptLinksProps
      | keyof Link
      | keyof FundingFooterProps
      | keyof FundingPointerProps
      | keyof UnderReviewProps;
    expectTypeOf<Extract<Keys, VoteKey>>().toEqualTypeOf<never>();
    // The check bites: a props type with such a key would fail it.
    expectTypeOf<Extract<Keys | 'tallies', VoteKey>>().toEqualTypeOf<'tallies'>();
    // And at run time, on what the presenters make.
    const made = presentFundingPeriod(
      period({ groups: [group('campaign', [direct('A', 1_000_000)])] }),
      t,
      ctx,
      bind(),
    );
    const keys = new Set<string>();
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) {
        value.forEach(walk);
      } else if (typeof value === 'object' && value !== null) {
        for (const [key, inner] of Object.entries(value)) {
          keys.add(key);
          walk(inner);
        }
      }
    };
    walk(made.props);
    walk(presentMoneyRowDetail(direct('A', 1_000_000), t, ctx, detailBind));
    for (const key of ['vote', 'option', 'tallies', 'partyTallies', 'counted', 'motion']) {
      expect(keys.has(key), key).toBe(false);
    }
  });
});

describe('funding scopes', () => {
  const stateSummary = line('money.state_summary', {
    from: '2025-01-01',
    to: '2026-09-30',
    name: 'Dana Fixture',
    totalCents: 18_450_000,
    agency: 'the Fixture Disclosure Commission',
    orgBp: 4120,
    partyBp: 1180,
    individualsBp: 4700,
    floorCents: 100_000,
  });
  const asFiled = {
    id: 'stateAsFiled',
    text: 'Totals for this state are shown as filed.',
    quiet: true,
    report: null,
    underReview: false,
    testID: null,
    reportTestID: null,
  };
  const platform = (name: string): RenderedLine =>
    line('money.platform_total', { platform: name, amountCents: 4_815_000, cycle: 2026 });
  const stateSiteUrl = 'https://disclosure.example.org/search';
  const stateRow = (entity: string, amountCents: number): MoneyRow =>
    direct('A', amountCents, {
      channel: 'state_direct',
      key: entity,
      sideLine: null,
      line: line('money.state_row', { entity, amountCents, count: 6 }),
    });
  const row = stateRow('Fixture Organization A', 100_000);
  const render = (fields: Partial<MoneyPeriod>, options: Partial<Bind> = {}) =>
    presentFundingPeriod(period(fields), t, ctx, bind(options));

  it('scope options', () => {
    expect(presentFundingScope(null, t)).toBeUndefined();
    const onSelect = vi.fn<(scope: string) => void>();
    const scope = presentFundingScope({ value: 'WA', options: ['federal', 'WA'], onSelect }, t);
    expect(scope).toEqual({
      label: 'Funding',
      value: 'WA',
      options: [
        { value: 'federal', label: 'Federal' },
        { value: 'WA', label: 'Washington' },
      ],
      onChange: onSelect,
    });
    scope?.onChange('federal');
    expect(onSelect).toHaveBeenCalledWith('federal');
  });

  it('the summary stands in place of raised', () => {
    const current = render({ cycle: 2026 }, { stateSummary });
    expect(current.props.totals).toEqual([
      {
        id: 'stateSummary',
        text: expect.stringContaining('$184,500'),
        quiet: false,
        report: null,
        underReview: false,
        testID: null,
        reportTestID: null,
      },
    ]);
    expect(current.dropped).toBe(0);
  });

  it('the summary only in the default period', () => {
    expect(render({ cycle: 2026 }, { stateSummary }).props.totals[0]?.id).toBe('stateSummary');
    for (const options of [{ defaultCycle: 2026 }, { defaultCycle: null }]) {
      const older = render({ cycle: 2024 }, { stateSummary, ...options });
      expect(older.props.totals.map(({ id }) => id)).toEqual(['raised']);
    }
  });

  it('as filed under the summary', () => {
    const options = { stateSummary, asFiled: true };
    expect(render({}, options).props.totals).toEqual([
      expect.objectContaining({ id: 'stateSummary' }),
      asFiled,
    ]);
  });

  it('as filed in every covered period', () => {
    const options = { stateSummary, asFiled: true };
    expect(render({ cycle: 2026 }, options).props.totals.map(({ id }) => id)).toEqual([
      'stateSummary',
      'stateAsFiled',
    ]);
    expect(render({ cycle: 2024 }, options).props.totals).toEqual([
      asFiled,
      expect.objectContaining({ id: 'raised' }),
    ]);
    const gap = render(
      {
        cycle: 2022,
        coverageLine: line('money.not_covered', {}),
        platformTotals: [platform('Fixture Pay Platform')],
      },
      options,
    );
    expect(gap.props.totals).toEqual([]);
    expect(gap.props.coverageLine).toBeTruthy();
  });

  it('an as-filed scope with no summary draws the as-filed line first in block 6', () => {
    const result = render({}, { stateSummary: null, asFiled: true });
    expect(result.props.totals).toEqual([asFiled, expect.objectContaining({ id: 'raised' })]);
    expect(result.dropped).toBe(0);
  });

  it('an unknown summary template is dropped and counted', () => {
    const result = render({}, { stateSummary: newer(), asFiled: true });
    expect(result.props.totals).toEqual([asFiled, expect.objectContaining({ id: 'raised' })]);
    expect(result.dropped).toBe(1);
  });

  it("a platform total stands after the individuals' total and in no group", () => {
    const { props } = render({
      individualsTotal: line('money.individuals_total', {
        itemizedCents: 70_000_000,
        unitemizedCents: 15_000_000,
        cycle: 2026,
      }),
      platformTotals: [platform('Fixture Pay Platform')],
      groups: [group('campaign', [direct('A', 100_000)])],
    });
    expect(props.totals.map(({ id }) => id)).toEqual([
      'raised',
      'individualsTotal',
      'platformTotal',
    ]);
    expect(props.totals.at(-1)).toEqual({
      id: 'platformTotal',
      text: "Donors' contributions passed on through Fixture Pay Platform, a payment platform, as the campaign reported them: $48,150 in 2025-26.",
      quiet: false,
      report: null,
      underReview: false,
      testID: null,
      reportTestID: null,
    });
    expect(props.groups).toHaveLength(1);
    expect(JSON.stringify(props.groups)).not.toContain('Fixture Pay Platform');
  });

  it('platform totals in the order sent', () => {
    const result = render({
      raised: null,
      platformTotals: [platform('Fixture Z'), platform('Fixture A')],
    });
    expect(result.props.totals.map(({ id, text }) => [id, text])).toEqual([
      ['platformTotal', expect.stringContaining('Fixture Z')],
      ['platformTotal', expect.stringContaining('Fixture A')],
    ]);
    expect(result.dropped).toBe(0);
  });

  it('an unknown platform line is dropped and counted', () => {
    const result = render({
      raised: null,
      platformTotals: [platform('Fixture Z'), newer(), platform('Fixture A')],
    });
    expect(result.props.totals.map(({ id, text }) => [id, text])).toEqual([
      ['platformTotal', expect.stringContaining('Fixture Z')],
      ['platformTotal', expect.stringContaining('Fixture A')],
    ]);
    expect(result.dropped).toBe(1);
  });

  it('a state period draws none', () => {
    const state = render({ platformTotals: [], groups: [group('state', [row])] }, { stateSummary });
    expect(state.props.totals.map(({ id }) => id)).toEqual(['stateSummary']);
  });

  it('matched by name is the last note', () => {
    const matched = {
      ...row,
      matchedByName: true,
      notes: [line('money.ie_partial', { committee: 'Fixture PAC' })],
    };
    const sent =
      "From Fixture PAC's notices and the reports the FEC has itemized so far. Its latest reports are not itemized yet, so this may change.";
    expect(presentMoneyRow(matched, t, ctx, rowBind)?.props.notes).toEqual([
      sent,
      'Matched to this person by name, office and district.',
    ]);
    expect(
      presentMoneyRow({ ...matched, underReview: true, line: HELD }, t, ctx, rowBind)?.props.notes,
    ).toEqual([sent]);
  });

  it('one path for every row', () => {
    const federal = direct('A', 100_000, { line: row.line, sideLine: null });
    const result = presentMoneyRow(row, t, ctx, rowBind);
    expect(result?.props.line).toBe('Fixture Organization A $1,000 (6 contributions)');
    expect(result).toEqual(presentMoneyRow(federal, t, ctx, rowBind));
  });

  it('see all needs a parsed site link', () => {
    const groups = [group('state', [row]), group('campaign', [row])];
    for (const url of [null, 'not a url', 'javascript:invalid']) {
      expect(render({ groups }, { stateSiteUrl: url }).props.groups.map((g) => g.siteLink)).toEqual(
        [null, null],
      );
    }
    expect(render({ groups }, { stateSiteUrl }).props.groups.map((g) => g.siteLink)).toEqual([
      {
        label: 'See all on the state site',
        host: 'disclosure.example.org',
        url: stateSiteUrl,
        testID: 'funding.state-see-all',
      },
      null,
    ]);
  });

  it('the English labels for funding scopes and filings', () => {
    const scope = presentFundingScope(
      { value: 'WA', options: ['federal', 'WA'], onSelect: () => undefined },
      t,
    );
    const { props } = render(
      {
        groups: [group('bundled', [row]), group('state', [{ ...row, matchedByName: true }])],
      },
      { stateSiteUrl, asFiled: true },
    );
    expect(scope?.options[0]?.label).toBe('Federal');
    expect(props.totals[0]?.text).toBe('Totals for this state are shown as filed.');
    expect(props.groups[0]?.heading.text).toBe('Reported on FEC Form 3L');
    expect(props.groups[1]?.heading.text).toBe('Organizations, as filed with the state');
    expect(props.groups[1]?.siteLink?.label).toBe('See all on the state site');
    expect(props.groups[1]?.rows[0]?.notes.at(-1)).toBe(
      'Matched to this person by name, office and district.',
    );
  });

  it('group headings', () => {
    const rows = [stateRow('Fixture B', 300_000), stateRow('Fixture C', 400_000), row];
    const { props } = render({
      groups: [group('bundled', [row]), group('others', [row]), group('state', rows)],
    });
    expect(props.groups.map((g) => g.heading)).toEqual([
      { text: 'Reported on FEC Form 3L', sentence: false },
      {
        text: "Spending by others, for or against Dana Fixture. Not received by Dana Fixture's campaign.",
        sentence: true,
      },
      { text: 'Organizations, as filed with the state', sentence: false },
    ]);
  });

  it("the server's order", () => {
    const rows = [stateRow('Fixture B', 300_000), stateRow('Fixture C', 400_000), row];
    const { props } = render({
      groups: [group('bundled', [row]), group('others', [row]), group('state', rows)],
    });
    expect(props.groups[2]?.rows.map((r) => r.line)).toEqual([
      'Fixture B $3,000 (6 contributions)',
      'Fixture C $4,000 (6 contributions)',
      'Fixture Organization A $1,000 (6 contributions)',
    ]);
  });
});
