import { createI18n } from '@citizenrun/shared';
import { line } from '@citizenrun/shared/record';
import type { RenderedLine } from '@citizenrun/shared/record';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import { outsideTotal } from '@/lib/view-models/__fixtures__/track-record';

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
  presentLobbyingGroup,
  presentLobbyingRowDetail,
  presentMoneyRow,
  presentMoneyRowDetail,
  presentMoneySources,
  presentSpendingGroup,
  presentSpendingRowDetail,
} from './present-funding';
import type {
  LobbyingLineShape,
  MoneyGroupShape,
  MoneyPeriodShape,
  MoneyRowShape,
  MoneySourcesShape,
  MoneySpendingShape,
  ReportControl,
  ShowAllState,
  SpendingRowShape,
} from './present-funding';

/**
 * A money row as a caller holds it: what the presenters read, and more of what the API sends. The
 * presenters take the caller's own row type and hand the same rows back.
 */
type MoneyRow = MoneyRowShape & {
  channel: 'direct' | 'earmarked_through' | 'state_direct' | 'state_ie';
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
    recipientCommittee: { fecId: 'C00000099', name: CAMPAIGN },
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
    through: null,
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
    level: 'federal',
    days: null,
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
      cents: 1_000_000,
      props: {
        name: 'Fixture Committee A PAC',
        figure: { text: '$10,000', share: null },
        line: 'Fixture Committee A PAC gave $10,000 to Fixture for Congress in 2025-26, net of refunds and voided contributions.',
        sideLine:
          'Fixture Committee A PAC is registered as a multicandidate committee, which may give a candidate $5,000 per election.',
        notes: [
          'Fixture for Congress reported refunding $1,000 to Fixture Committee A PAC in 2025-26.',
        ],
        receipt: {
          label: 'Filings · reports through Sep 30, 2026',
          accessibilityLabel: 'Filings · reports through Sep 30, 2026, for this row',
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
      ['typeBreakdown', false, null, null],
      ['typeBreakdownRow', true, 'funding.type-breakdown-0', null],
      ['typeBreakdownRow', true, 'funding.type-breakdown-1', null],
      ['registrantTotal', true, null, null],
      ['individualsTotal', false, null, null],
    ]);
    // What was raised leads, with its whole sentence, and is not said twice. No line sends the
    // individuals' one amount, and their two are not added: the sentence says them.
    expect(props.glance).toMatchObject({
      raised: { label: 'Raised, 2025-26', value: '$1,250,000' },
      detail: {
        groups: [
          {
            id: 'from',
            facts: [
              {
                id: 'committees',
                label: 'Committees',
                value: '$180,000',
                note: '14.4% of the total',
                testID: 'funding.from-committees',
              },
            ],
          },
        ],
        lines: ["Dana Fixture's campaign reported raising $1,250,000 in 2025-26."],
      },
      testID: 'funding.raised',
    });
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
    // The way from it to the places whose money is covered, inside the app.
    expect(gap.props.coverageLink).toEqual({
      text: 'Where campaign money is covered',
      url: '/how-we-count#places',
      inApp: true,
      testID: 'funding.coverage-link',
    });
  });

  it('an amount that is not known says so, and none is worked out', () => {
    const figures = (fields: Partial<MoneyPeriod>): unknown => {
      const { glance } = presentFundingPeriod(period(fields), t, ctx, bind()).props;
      if (glance == null) return null;
      const facts = glance.detail?.groups.find(({ id }) => id === 'from')?.facts ?? [];
      return {
        raised: glance.raised,
        day: glance.day,
        said: glance.detail?.lines ?? [],
        parts: facts.map(({ id, value }) => ({ id, value })),
      };
    };
    const breakdown = line('money.type_breakdown', { committeeCents: 18_000_000, cycle: 2026 });
    const both = line('money.individuals_total', {
      itemizedCents: 70_000_000,
      unitemizedCents: 15_000_000,
      cycle: 2026,
    });
    const sources = (amountCents: number): NonNullable<MoneyPeriod['sourceLines']> => ({
      lines: [line('money.sources_individuals_campaign', { amountCents })],
    });
    // Both sent: both drawn, and the raised line says how far its reports run.
    expect(
      figures({
        through: '2026-09-30',
        typeBreakdown: breakdown,
        individualsTotal: both,
        sourceLines: sources(85_000_000),
      }),
    ).toMatchObject({
      day: 'From reports through Sep 30, 2026',
      said: ["Dana Fixture's campaign reported raising $1,250,000 in 2025-26."],
      parts: [{ value: '$180,000' }, { value: '$850,000' }],
    });
    // One sent and nothing at all about the other: the other is not known.
    expect(figures({ typeBreakdown: breakdown })).toMatchObject({
      parts: [
        { id: 'committees', value: '$180,000' },
        { id: 'individuals', value: null },
      ],
    });
    expect(figures({ sourceLines: sources(85_000_000) })).toMatchObject({
      parts: [
        { id: 'committees', value: null },
        { id: 'individuals', value: '$850,000' },
      ],
    });
    // An amount its own sentence does not bear out is not drawn.
    expect(figures({ individualsTotal: both, sourceLines: sources(80_000_000) })).toMatchObject({
      parts: [],
    });
    // The total is not known where parts of it are; a line that is no amount is no figure.
    expect(figures({ raised: null, typeBreakdown: breakdown })).toMatchObject({
      raised: { label: 'Raised, 2025-26', value: null },
      said: [],
    });
    expect(figures({ raised: null, noCommitteeMoney: HELD })).toBeNull();
    // A period with nothing in it at all is not a bare heading: its total is said to be unknown.
    expect(figures({ raised: null })).toEqual({
      raised: { label: 'Raised, 2025-26', value: null },
      day: null,
      said: [],
      parts: [],
    });
  });

  describe('the totals of a period', () => {
    const totals = (over: Partial<NonNullable<MoneyPeriod['totals']>> = {}) => ({
      spentCents: null,
      cashCents: null,
      cashBelowZero: false,
      debtsCents: null,
      balancesAsOf: null,
      coveredFrom: null,
      loansRepaidCents: null,
      homeStateShareBp: null,
      homeDistrictShareBp: null,
      districtUnsureShareBp: null,
      ...over,
    });
    const glanceOf = (fields: Partial<MoneyPeriod>, over: Partial<Bind> = {}) =>
      presentFundingPeriod(period(fields), t, ctx, bind(over)).props.glance ?? null;

    it('are drawn when any of them is known, whether or not what was raised is', () => {
      for (const known of [{ spentCents: 100 }, { cashCents: 100 }, { debtsCents: 100 }]) {
        const glance = glanceOf({ raised: null, noCommitteeMoney: HELD, totals: totals(known) });
        expect(glance?.raised).toEqual({ label: 'Raised, 2025-26', value: null });
        const open = [
          ...(glance?.beside.map(({ value }) => value) ?? []),
          ...(glance?.lines ?? []),
        ];
        expect(open.some((words) => words?.includes('$1'))).toBe(true);
      }
      expect(glanceOf({ raised: null, noCommitteeMoney: HELD, totals: totals() })).toBeNull();
    });

    it('say in the open that some of the campaigns of a person may not be in them', () => {
      const some = 'Some of their campaigns in this period may not be in these amounts.';
      const known = totals({ spentCents: 100, debtsCents: 12_300 });
      for (const level of ['federal', 'state'] as const) {
        const glance = glanceOf({ severalCampaigns: true, totals: known }, { level });
        expect(glance?.lines).toEqual([some, 'Debts reported: $123.']);
        expect(glance?.detail?.lines ?? []).not.toContain(some);
      }
      for (const over of [{ severalCampaigns: false }, { severalCampaigns: null }, {}]) {
        const glance = glanceOf({ ...over, totals: known });
        expect(glance?.detail?.lines ?? []).not.toContain(some);
        expect(glance?.lines).toEqual(['The campaign owes $123.']);
      }
    });

    it('take no cash of the office held for a person with several campaigns', () => {
      const cash = {
        cents: 4_679_137,
        asOf: '2026-06-30',
        sourceUrl: 'https://www.fec.gov/data/candidate/H9ZZ88001/',
        line: line('money.cash_on_hand', {
          name: 'Dana Fixture',
          amountCents: 4_679_137,
          asOf: '2026-06-30',
        }),
      };
      const known = totals({ spentCents: 100 });
      const one = glanceOf({ totals: known }, { cash });
      expect(one?.beside.map(({ value }) => value)).toEqual(['$1', '$46,791.37']);
      const several = glanceOf({ severalCampaigns: true, totals: known }, { cash });
      expect(several?.beside.map(({ value }) => value)).toEqual(['$1', null]);
      expect(JSON.stringify(several)).not.toMatch(/46,791|cash-source/u);
      // The cash of the reports themselves is of the same campaign as their total.
      const own = glanceOf(
        { severalCampaigns: true, totals: totals({ spentCents: 100, cashCents: 200 }) },
        { cash },
      );
      expect(own?.beside.map(({ value }) => value)).toEqual(['$1', '$2']);
    });

    it('say no zero of the own money, loans or debts of a person with several campaigns', () => {
      const ownMoney = {
        givenCents: null,
        lentCents: 700_000,
        line: line('money.own_money', { name: 'Dana Fixture' }),
      };
      const known = totals({ spentCents: 100, debtsCents: 0, loansRepaidCents: 0 });
      const groups = (severalCampaigns: boolean) =>
        glanceOf({ severalCampaigns, ownMoney, totals: known })?.detail?.groups.map((group) => [
          group.id,
          group.facts.map(({ id }) => id),
        ]);
      expect(groups(true)).toEqual([['own', ['lent']]]);
      expect(groups(false)).toEqual([
        ['own', ['given', 'lent', 'repaid']],
        ['owes', ['debts']],
      ]);
    });

    it('say the day of the reports for a federal campaign alone', () => {
      const known = totals({ spentCents: 100, cashCents: 200, balancesAsOf: '2026-09-30' });
      const over = { through: '2026-09-30', totals: known };
      const federal = glanceOf(over);
      expect(federal?.day).toBe('From reports through Sep 30, 2026');
      expect(federal?.beside.map(({ detail }) => detail ?? null)).toEqual([null, null]);
      // A state's day is the one of the last gift listed; the cash keeps the day it is of.
      const state = glanceOf(over, { level: 'state' });
      expect(state?.day).toBeNull();
      expect(state?.beside.map(({ detail }) => detail ?? null)).toEqual([null, 'On Sep 30, 2026']);
    });

    it('say nothing of a cash filed below zero', () => {
      const glance = glanceOf({ totals: totals({ cashBelowZero: true, spentCents: 100 }) });
      expect(glance?.beside.map(({ id }) => id)).toEqual(['spent']);
      const alone = glanceOf({ totals: totals({ cashBelowZero: true }) });
      expect(alone?.beside).toEqual([]);
      expect(alone?.lines).toEqual(['Spending is not known yet.']);
    });

    it('say a debt once in the open, and that there is none behind the press', () => {
      const groups = (debtsCents: number) =>
        glanceOf({ totals: totals({ debtsCents, spentCents: 100 }) })?.detail?.groups.map(
          ({ id }) => id,
        );
      expect(groups(500)).not.toContain('owes');
      expect(groups(0)).toContain('owes');
      expect(
        JSON.stringify(glanceOf({ totals: totals({ debtsCents: 12_300, spentCents: 1 }) })).match(
          /\$123/gu,
        ),
      ).toHaveLength(1);
    });

    it('say of which gifts the share of the own state is', () => {
      const glance = glanceOf({ totals: totals({ homeStateShareBp: 6_400 }) });
      const facts = glance?.detail?.groups.flatMap((each) => each.facts) ?? [];
      expect(facts.find(({ value }) => value === '64%')?.note).toBe(
        "Of the named gifts with the giver's state on file",
      );
    });
  });

  it('a bar is as long as the row is to the largest amount of its group', () => {
    const shown = (rows: MoneyRow[]): unknown =>
      presentFundingPeriod(
        period({ groups: [group('campaign', rows)] }),
        t,
        ctx,
        bind(),
      ).props.groups[0]?.rows.map((row) => row.figure);
    // In the order sent, never sorted.
    expect(shown([direct('C', 500_000), direct('A', 1_000_000), direct('B', 1)])).toEqual([
      { text: '$5,000', share: 0.5 },
      { text: '$10,000', share: 1 },
      { text: '$0.01', share: 0.000001 },
    ]);
    // Money others spent is not money the campaign was given: neither is a measure of the other.
    const spent = direct('S', 4_000_000, { channel: 'state_ie' });
    expect(shown([direct('C', 500_000), direct('A', 1_000_000), spent])).toEqual([
      { text: '$5,000', share: 0.5 },
      { text: '$10,000', share: 1 },
      { text: '$40,000', share: null },
    ]);
    // One amount has nothing to be compared with.
    expect(shown([direct('A', 1_000_000), smallGroup()])).toEqual([
      { text: '$10,000', share: null },
      null,
    ]);
    // A row under review, one whose sentence states another amount, and one taken back.
    const other = direct('B', 250_000, { amountCents: 260_000 });
    const back = direct('D', -5_000);
    expect(shown([direct('A', 1_000_000, { underReview: true, line: HELD }), other, back])).toEqual(
      [null, null, null],
    );
    // A total over people is sent under the campaign's own committee: it names no one.
    const people = direct('A', 1_000_000, {
      recipientCommittee: { fecId: 'C00000001', name: CAMPAIGN },
    });
    expect(presentMoneyRow(people, t, ctx, rowBind)?.props).toMatchObject({
      name: null,
      figure: null,
    });
  });

  it('a group opens with three rows, those a link names and those under review', () => {
    const rows = ['A', 'B', 'C', 'D', 'E', 'F'].map((letter, index) =>
      direct(letter, 1_000_000 - index * 100_000, letter === 'E' ? { underReview: true } : {}),
    );
    const last = rows[5];
    if (last === undefined) throw new Error('the group has six rows');
    const money = period({ groups: [group('campaign', rows)] });
    const drawn = (over: Partial<Bind> = {}) => {
      const [first] = presentFundingPeriod(money, t, ctx, bind(over)).props.groups;
      if (first === undefined) throw new Error('the group is drawn');
      return first;
    };
    const names = (over?: Partial<Bind>) =>
      drawn(over).rows.map((each) => each.line.replace(/.*Committee (.) PAC.*/u, '$1')[0]);
    expect(drawn().rows).toHaveLength(4);
    expect(drawn().showAll?.label).toBe('Show all 6 rows');
    expect(drawn({ focusedRowKey: last.key }).rows).toHaveLength(5);
    // A bar keeps its measure, the largest of every row sent.
    expect(drawn().rows[1]?.figure?.share).toBe(0.9);
    expect(drawn().barNote).toBe('Bars compare each committee with the largest.');
    // Open, a group sent whole has every row and nothing more to ask for.
    const open = drawn({ expanded: new Set(['campaign']) });
    expect(open.rows).toHaveLength(6);
    expect(open.showAll).toBeNull();
    expect(open.more?.status).toBe('end');
    expect(names()).toHaveLength(4);
  });

  it('what others spent stands apart, its rows under its totals and headed by them', () => {
    const others = group('others', [
      direct('D', 100_000, {
        channel: 'state_ie',
        line: line('money.state_ie_support_year', {
          entity: 'Fixture Committee D PAC',
          amountCents: 100_000,
          name: 'Dana Fixture',
          year: 2026,
        }),
      }),
    ]);
    const outside = [outsideTotal('ie_support', 'support', 100_000, 'Dana Fixture')];
    const drawn = (over: Partial<MoneyPeriod>) =>
      presentFundingPeriod(
        period({ groups: [group('campaign', [direct('A', 1)]), others], ...over }),
        t,
        ctx,
        bind(),
      ).props;
    const totals = drawn({
      outside,
      outsideChecked: true,
      sourceUrl: 'https://www.fec.gov/data/candidate/H6ZZ00001/',
    });
    expect(totals.groups.map((each) => each.id)).toEqual(['campaign']);
    expect(totals.outsideGroups?.map((each) => each.heading)).toEqual([
      { text: 'Who spent it', sentence: false },
    ]);
    expect(totals.outside?.source?.text).toBe('Source: fec.gov');
    expect(totals.outside?.kinds[0]?.sides[1]?.none).toBe(
      'No spending against this person is listed',
    );
    // With no totals over them the rows keep the sentence that says whose money it is.
    expect(drawn({}).outsideGroups?.[0]?.heading.sentence).toBe(true);
    // A row under review may be the side with no total, and may be too small to be sent; an older
    // answer does not say.
    for (const period of [{ outside, outsideChecked: false }, { outside }]) {
      expect(drawn(period).outside?.kinds[0]?.sides[1]).toMatchObject({ value: null, said: null });
    }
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

    // Rows too small for the short list: the group stands, with the way to them.
    const small = presentFundingPeriod(
      period({
        groups: [
          group('others', [], {
            rowCount: 2,
            showAll: { channels: ['state_ie'], recipientKind: 'campaign' },
          }),
        ],
      }),
      t,
      ctx,
      bind(),
    );
    expect(small.props.outsideGroups?.map((each) => [each.id, each.showAll?.label])).toEqual([
      ['others', 'Show all 2 rows'],
    ]);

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
    expect(unchecked.props.groups).toEqual([]);
    expect(unchecked.props.outsideGroups).toHaveLength(1);
    expect(unchecked.props.outsideGroups?.[0]).toMatchObject({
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
    const none = props.outsideGroups?.[0]?.noneLine;
    expect(none?.report).toBe(ie);
    expect(none?.underReview).toBe(false);
    expect(none?.text).toContain('No independent spending naming Dana Fixture');
    expect(props.outsideGroups?.[0]?.uncheckedLine).toBeNull();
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
    expect(props.outsideGroups?.[0]?.noneLine).toEqual({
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
    expect(many.props.glance?.testID).toBe('funding.raised');
    expect(many.props.totals.map((total) => total.testID)).toEqual(['funding.type-breakdown-0']);
    expect(many.props.groups.map((each) => each.id)).toEqual(['campaign']);
    expect(many.props.outsideGroups?.map((each) => each.id)).toEqual(['others']);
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
    // A group sent whole opens too; the screen asks for no page of it.
    made.props.groups[1]?.showAll?.onPress();
    expect(calls).toEqual(['clear', 'showAll:earmarked']);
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
    line('money.platform_total', {
      platform: name,
      amountCents: 4_815_000,
      cycle: 2026,
    });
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
      system: null,
      onChange: onSelect,
    });
    scope?.onChange('federal');
    expect(onSelect).toHaveBeenCalledWith('federal');
  });

  it('scope names and systems', () => {
    const onSelect = (): void => undefined;
    const views = [
      { scope: 'federal', level: 'federal', name: null, system: 'Fixture Election Commission' },
      { scope: 'WA', level: 'state', name: 'Washington', system: 'Fixture Disclosure Commission' },
      {
        scope: 'WA-FIXCO',
        level: 'local',
        name: 'Fixture County',
        system: 'Fixture County Elections Office',
      },
      { scope: 'ZZ-NONAME', level: 'local', name: null, system: null },
    ];
    const options = ['federal', 'WA', 'WA-FIXCO', 'ZZ-NONAME'];
    const county = presentFundingScope({ value: 'WA-FIXCO', options, onSelect, views }, t);
    // Each scope under the name sent for it, in the order sent; the federal scope keeps its word,
    // and a scope sent with no name reads its own code and never an invented name.
    expect(county?.options).toEqual([
      { value: 'federal', label: 'Federal' },
      { value: 'WA', label: 'Washington' },
      { value: 'WA-FIXCO', label: 'Fixture County' },
      { value: 'ZZ-NONAME', label: 'ZZ-NONAME' },
    ]);
    // Under the control: the system the selected scope is filed with, as sent.
    expect(county?.system).toBe('Filed with Fixture County Elections Office');
    expect(presentFundingScope({ value: 'WA', options, onSelect, views }, t)?.system).toBe(
      'Filed with Fixture Disclosure Commission',
    );
    expect(presentFundingScope({ value: 'federal', options, onSelect, views }, t)?.system).toBe(
      'Filed with Fixture Election Commission',
    );
    // No system sent, or no view for the scope: no line, and no word in its place.
    expect(
      presentFundingScope({ value: 'ZZ-NONAME', options, onSelect, views }, t)?.system,
    ).toBeNull();
    expect(presentFundingScope({ value: 'WA', options, onSelect }, t)?.system).toBeNull();
  });

  it('the summary stands in place of raised', () => {
    const current = render({ cycle: 2026 }, { stateSummary });
    // A state's total is of contributions reported: it is never called raised.
    expect(current.props.glance).toMatchObject({
      raised: { label: 'Contributions reported', value: '$184,500' },
      detail: { groups: [], lines: [expect.stringContaining('$184,500 in contributions')] },
      testID: 'funding.raised',
    });
    expect(current.props.totals).toEqual([]);
    expect(current.dropped).toBe(0);
  });

  it('the summary only in the default period', () => {
    const labelOf = (result: ReturnType<typeof render>): string | undefined =>
      result.props.glance?.raised?.label;
    expect(labelOf(render({ cycle: 2026 }, { stateSummary }))).toBe('Contributions reported');
    for (const options of [{ defaultCycle: 2026 }, { defaultCycle: null }]) {
      const older = render({ cycle: 2024 }, { stateSummary, ...options });
      expect(labelOf(older)).toBe('Raised, 2023-24');
    }
  });

  describe('the total its own check holds', () => {
    const check = {
      agreement: 'no_second_source',
      rowsCents: 9_870_000,
      secondSourceCents: null,
      secondSourceUrl: null,
      line: null,
    } as const;
    const conflict = {
      ...check,
      agreement: 'conflict',
      secondSourceCents: 9_990_000,
      line: line('money.totals_conflict', {
        name: 'Dana Fixture',
        agency: 'the Fixture Disclosure Commission',
        rowsCents: 9_870_000,
        secondSourceCents: 9_990_000,
        from: '2023-01-01',
        to: '2024-12-31',
      }),
    } as const;
    const state = {
      level: 'state',
      days: { from: '2023-01-01', to: '2024-12-31' },
      stateSummary,
    } as const;
    // A state's period is sent with no sentence of what was raised.
    const ofState = (fields: Partial<MoneyPeriod>) => render({ raised: null, ...fields }, state);
    const generic = "The reports' own summary pages state another total.";

    it('leads a period the summary is not of', () => {
      const older = ofState({ cycle: 2024, totalsCheck: check, through: '2024-12-31' });
      expect(older.props.glance).toMatchObject({
        raised: {
          label: 'Contributions reported, Jan 1, 2023 to Dec 31, 2024',
          value: '$98,700',
        },
        lines: ['Spending and cash on hand are not known yet.'],
        day: null,
      });
      expect(older.total).toEqual({ cents: 9_870_000, conflict: false });
      // Nothing is sent in its place where the period has no total.
      const none = ofState({ cycle: 2024, totalsCheck: { ...check, rowsCents: null } });
      expect(none.total).toEqual({ cents: null, conflict: false });
      expect(ofState({ cycle: 2024 }).total).toEqual({ cents: null, conflict: false });
    });

    it('says a conflict under the amount, whichever sentence the amount came from', () => {
      const older = ofState({ cycle: 2024, totalsCheck: conflict });
      expect(older.props.glance?.lines[0]).toContain('$99,900');
      expect(older.total).toEqual({ cents: 9_870_000, conflict: true });
      const current = ofState({
        cycle: 2026,
        totalsCheck: { ...conflict, rowsCents: 18_450_000 },
      });
      expect(current.props.glance?.raised?.value).toBe('$184,500');
      // The other total is said under the amount; only the sentence of the amount is behind it.
      expect(current.props.glance?.lines[0]).toContain('Both figures are shown as filed.');
      expect(current.props.glance?.detail?.lines).toEqual([
        expect.stringContaining('$184,500 in contributions'),
      ]);
      expect(current.total).toEqual({ cents: 18_450_000, conflict: true });
    });

    it('a conflict with no sentence, or none this build has words for, is still said', () => {
      for (const sent of [null, newer()]) {
        const older = ofState({ cycle: 2024, totalsCheck: { ...conflict, line: sent } });
        expect(older.props.glance?.lines[0]).toBe(generic);
        expect(older.total.conflict).toBe(true);
      }
      // With no amount to stand under it is a line of its own.
      const alone = ofState({ cycle: 2024, totalsCheck: { ...conflict, rowsCents: null } });
      expect(alone.props.totals.map((each) => each.text)).toEqual([
        expect.stringContaining('$99,900'),
      ]);
    });

    it('a federal period has its amount from the sentence sent', () => {
      expect(render({}).total).toEqual({ cents: 125_000_000, conflict: false });
    });
  });

  it('as filed under the summary', () => {
    const options = { stateSummary, asFiled: true };
    expect(render({}, options).props.glance?.raised?.label).toBe('Contributions reported');
    expect(render({}, options).props.totals).toEqual([asFiled]);
  });

  it('as filed in every covered period', () => {
    const options = { stateSummary, asFiled: true };
    expect(render({ cycle: 2026 }, options).props.totals).toEqual([asFiled]);
    expect(render({ cycle: 2024 }, options).props.totals).toEqual([asFiled]);
    const gap = render(
      {
        cycle: 2022,
        coverageLine: line('money.not_covered', {}),
        platformTotals: [platform('Fixture Pay Platform')],
      },
      options,
    );
    expect(gap.props.totals).toEqual([]);
    expect(gap.props.glance ?? null).toBeNull();
    expect(gap.props.coverageLine).toBeTruthy();
  });

  it('an as-filed scope with no summary draws the as-filed line first in block 6', () => {
    const result = render({}, { stateSummary: null, asFiled: true });
    expect(result.props.totals).toEqual([asFiled]);
    expect(result.props.glance?.raised?.label).toBe('Raised, 2025-26');
    expect(result.dropped).toBe(0);
  });

  it('an unknown summary template is dropped and counted', () => {
    const result = render({}, { stateSummary: newer(), asFiled: true });
    expect(result.props.totals).toEqual([asFiled]);
    expect(result.props.glance?.raised?.label).toBe('Raised, 2025-26');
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
    expect(props.totals.map(({ id }) => id)).toEqual(['individualsTotal', 'platformTotal']);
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
    expect(state.props.totals).toEqual([]);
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

  it("a state's or a place's period is named by its days, never by two years", () => {
    const window = { from: '2021-01-01', to: '2024-12-31' };
    for (const level of ['state', 'local'] as const) {
      // With no group sent the words are still a state's: contributions reported, not raised.
      const over = { cycle: 2024, groups: [] };
      const label = (days: Bind['days']) =>
        render(over, { level, days }).props.glance?.raised?.label;
      expect(label(window)).toBe('Contributions reported, Jan 1, 2021 to Dec 31, 2024');
      expect(label(null)).toBe('Contributions reported, 2024 election year');
    }
    // A period with no total says whose words it is too.
    const bare = render(
      { cycle: 2023, raised: null, groups: [group('others', [row])], sourceUrl: stateSiteUrl },
      { level: 'state', days: null },
    );
    expect(JSON.stringify(bare.props)).not.toMatch(/2022-23|Raised, /u);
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

  it('a period with only spending by others still links the state site, once', () => {
    const links = (names: MoneyGroupName[]) => {
      const { groups, outsideGroups = [] } = render(
        { groups: names.map((name) => group(name, [row])) },
        { stateSiteUrl },
      ).props;
      return [...groups, ...outsideGroups].map((g) => g.siteLink?.url ?? null);
    };
    expect(links(['others'])).toEqual([stateSiteUrl]);
    // What others spent stands under every other group.
    expect(links(['others', 'state'])).toEqual([stateSiteUrl, null]);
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
      { text: 'Organizations, as filed with the state', sentence: false },
    ]);
    expect(props.outsideGroups?.map((g) => g.heading)).toEqual([
      {
        text: "Spending by others, for or against Dana Fixture. Not received by Dana Fixture's campaign.",
        sentence: true,
      },
    ]);
  });

  it("the server's order", () => {
    const rows = [stateRow('Fixture B', 300_000), stateRow('Fixture C', 400_000), row];
    const { props } = render({
      groups: [group('bundled', [row]), group('others', [row]), group('state', rows)],
    });
    expect(props.groups[1]?.rows.map((r) => r.line)).toEqual([
      'Fixture B $3,000 (6 contributions)',
      'Fixture C $4,000 (6 contributions)',
      'Fixture Organization A $1,000 (6 contributions)',
    ]);
  });
});

describe('the money in depth', () => {
  // Every organisation, agency and figure here is invented; no person is paid or named.
  const HOST = 'disclosure.example.org';
  const payee = (
    key: string,
    name: string,
    amountCents: number,
    date: string,
    purpose = 'advertising',
  ): SpendingRowShape => ({
    key,
    line: line('money.spend_row', { payee: name, amountCents, purpose, date }),
    links: [
      {
        label: line('money.link_spend_report', {}),
        url: `https://${HOST}/filings/${key}`,
        host: HOST,
      },
    ],
  });
  const purposeTotal = (purpose: string, amountCents: number): RenderedLine =>
    line('money.spend_purpose_total', { purpose, amountCents });
  // Not by amount and not by name: the order below is the order sent.
  const spending: MoneySpendingShape = {
    heading: line('money.spend_heading', {}),
    purposes: [
      {
        total: purposeTotal('advertising', 1_562_000),
        rows: [
          payee('spend-2', 'Fixture Print Shop', 312_000, '2026-08-30'),
          payee('spend-1', 'Fixture Media Group', 1_250_000, '2026-09-14'),
        ],
      },
      {
        total: purposeTotal('administrative', 96_000),
        rows: [
          {
            ...payee('spend-3', 'Fixture Office Leasing', 96_000, '2026-09-01', 'administrative'),
            links: [],
          },
        ],
      },
    ],
    people: line('money.spend_people', { amountCents: 1_840_000 }),
  };
  const report = (
    key: string,
    organization: string,
    amountCents: number | null,
    over: Partial<LobbyingLineShape> = {},
  ): LobbyingLineShape => {
    const parties = { organization, person: 'Dana Fixture', period: 2025 };
    return {
      key,
      state: 'WA',
      employerName: organization,
      sourceUrl: `https://${HOST}/lobbying/${key}`,
      checkedAt: '2026-10-30T12:00:00.000Z',
      line:
        amountCents === null
          ? line('money.lobby_expense_no_amount', parties)
          : line('money.lobby_expense', { ...parties, amountCents }),
      ...over,
    };
  };
  const sources: MoneySourcesShape = {
    lines: [
      line('money.sources_classified', { classifiedBp: 7200 }),
      line('money.sources_individuals_campaign', { amountCents: 184_220_000 }),
    ],
    groups: [
      {
        code: 'health',
        line: line('money.sources_group', { group: 'Health care', shareBp: 2200 }),
      },
      {
        code: 'education',
        line: line('money.sources_group', { group: 'Education', shareBp: 1700 }),
      },
      { code: 'smaller', line: line('money.sources_smaller', { shareBp: 550 }) },
      { code: 'not_classified', line: line('money.sources_unclassified', { shareBp: 2800 }) },
    ],
    method: line('money.sources_method', {}),
  };
  const sourcesBind = {
    methodHref: '/how-we-count#sources',
    receipt: {
      sourceUrl: `https://${HOST}/filings/summary`,
      checkedAt: '2026-10-30T12:00:00.000Z',
    },
    testID: 'funding.sources',
  };
  const filedBind = {
    open: true,
    onClose: (): void => undefined,
    onOpenLink: (): void => undefined,
    testID: 'funding.detail',
  };

  it('spending rows in the sent order', () => {
    const opened: string[] = [];
    const { props, dropped } = presentFundingPeriod(
      period({ groups: [group('campaign', [direct('A', 1_000_000)])], spending }),
      t,
      ctx,
      bind({
        onOpenPayment: (key) => {
          opened.push(key);
        },
      }),
    );
    expect(dropped).toBe(0);
    // After every group of receipts, under the heading sent.
    expect(props.groups.map((each) => each.id)).toEqual(['campaign', 'spending']);
    const [, drawn] = props.groups;
    expect(drawn?.heading).toEqual({ text: 'How the campaign spent, as filed', sentence: false });
    expect(drawn?.testID).toBe('funding.group-spending');
    // Each purpose's subtotal is the first row of its payments; the payments keep the sent order,
    // which here is neither by amount nor by name.
    expect(drawn?.rows.map((row) => row.line)).toEqual([
      'Advertising: $15,620 in total.',
      'Fixture Print Shop: $3,120 for Advertising, Sunday, August 30, 2026.',
      'Fixture Media Group: $12,500 for Advertising, Monday, September 14, 2026.',
      'Staff, salaries and overhead: $960 in total.',
      'Fixture Office Leasing: $960 for Staff, salaries and overhead, Tuesday, September 1, 2026.',
      'Payments to people: $18,400.',
    ]);
    expect(drawn?.parts).toEqual([0, 3, 5]);
    expect(drawn?.rows.map((row) => row.testID)).toEqual(
      [0, 1, 2, 3, 4, 5].map((n) => `funding.group-spending-row-${String(n)}`),
    );
    // A payment with a filing opens its detail; a subtotal, a total and a payment sent with no
    // link have no receipt, and nothing is held, compared or noted.
    expect(drawn?.rows.map((row) => row.receipt?.label ?? null)).toEqual([
      null,
      'Filings',
      'Filings',
      null,
      null,
      null,
    ]);
    expect(drawn?.rows[1]?.receipt?.accessibilityLabel).toBe('Filings, for this row');
    drawn?.rows[1]?.receipt?.onPress();
    drawn?.rows[2]?.receipt?.onPress();
    expect(opened).toEqual(['spend-2', 'spend-1']);
    for (const row of drawn?.rows ?? []) {
      expect(row.sideLine).toBeNull();
      expect(row.notes).toEqual([]);
      expect(row.underReview).toBe(false);
    }
    // No paging and no line of its own: the group is the rows it was sent.
    expect(drawn?.showAll).toBeNull();
    expect(drawn?.more).toBeNull();
    expect(drawn?.noneLine).toBeNull();

    // No spending sent: no group and no heading. Without a way to open a detail, no receipt.
    expect(presentFundingPeriod(period({ spending: null }), t, ctx, bind()).props.groups).toEqual(
      [],
    );
    expect(presentFundingPeriod(period(), t, ctx, bind()).props.groups).toEqual([]);
    const closed = presentFundingPeriod(period({ spending }), t, ctx, bind());
    expect(closed.props.groups[0]?.rows.every((row) => row.receipt === null)).toBe(true);

    // A line this build has no words for is left out and counted; the rest keep their places.
    const partly = presentSpendingGroup(
      {
        heading: newer(),
        purposes: [
          {
            total: newer(),
            rows: [payee('spend-9', 'Fixture Sign Company', 50_000, '2026-07-01')],
          },
          {
            total: purposeTotal('travel', 20_000),
            rows: [{ ...payee('spend-8', 'x', 1, 'x'), line: newer() }],
          },
        ],
        people: newer(),
      },
      t,
      ctx,
      () => undefined,
    );
    expect(partly.dropped).toBe(3);
    expect(partly.group?.heading.text).toBe('How the campaign spent');
    expect(partly.group?.rows.map((row) => row.line)).toEqual([
      'Fixture Sign Company: $500 for Advertising, Wednesday, July 1, 2026.',
      'Travel: $200 in total.',
    ]);
    expect(partly.group?.parts).toEqual([0, 1]);
    // Nothing with words: no heading over nothing.
    expect(
      presentSpendingGroup(
        { heading: spending.heading, purposes: [], people: newer() },
        t,
        ctx,
        null,
      ),
    ).toEqual({ group: null, dropped: 1 });
  });

  it('people only as a total', () => {
    const only = presentSpendingGroup(
      { heading: spending.heading, purposes: [], people: spending.people },
      t,
      ctx,
      () => undefined,
    );
    expect(only.group?.rows.map((row) => row.line)).toEqual(['Payments to people: $18,400.']);
    // The total is a sentence with no name, and nothing opens from it.
    expect(only.group?.rows[0]?.receipt).toBeNull();
    expect(only.group?.parts).toEqual([0]);
    // No total sent: no line about people, and none is made from the payments.
    const none = presentSpendingGroup({ ...spending, people: null }, t, ctx, () => undefined);
    expect(none.group?.rows.some((row) => row.line.includes('people'))).toBe(false);
    expect(none.group?.rows).toHaveLength(5);
    expect(none.dropped).toBe(0);
  });

  it('lobbying names no person', () => {
    const opened: string[] = [];
    const lines = [
      report('lobby-2', 'Fixture Utility Company', null),
      report('lobby-1', 'Fixture Growers Council', 48_000),
      report('lobby-3', 'Fixture Road Builders', 9_000, { sourceUrl: 'http://not-safe.example' }),
      report('lobby-4', 'Fixture Newer Group', 1, { line: newer() }),
    ];
    const { group: drawn, dropped } = presentLobbyingGroup(lines, t, ctx, {
      onOpenRow: (key) => {
        opened.push(key);
      },
    });
    expect(dropped).toBe(1);
    expect(drawn?.heading).toEqual({
      text: 'Reported by lobbyists to Washington State',
      sentence: false,
    });
    // The heading names the one state, so no row says it again.
    expect(drawn?.rows.map((row) => row.sideLine)).toEqual([null, null, null]);
    expect(drawn?.testID).toBe('funding.group-lobbying');
    // The sentences as sent, in the order sent: the organisation and the official, and no one else.
    expect(drawn?.rows.map((row) => row.line)).toEqual([
      'Fixture Utility Company reported spending related to Dana Fixture in 2025.',
      'Fixture Growers Council reported spending $480 related to Dana Fixture in 2025.',
      'Fixture Road Builders reported spending $90 related to Dana Fixture in 2025.',
    ]);
    // A report whose link is not a safe one has no receipt to open.
    expect(drawn?.rows.map((row) => row.receipt?.label ?? null)).toEqual([
      'Filings',
      'Filings',
      null,
    ]);
    drawn?.rows[1]?.receipt?.onPress();
    expect(opened).toEqual(['lobby-1']);
    // An empty list is no group: never a "none".
    expect(presentLobbyingGroup([], t, ctx, { onOpenRow: () => undefined })).toEqual({
      group: null,
      dropped: 0,
    });

    // One tap behind a row: the organisation's name, the sentence, where and when it was read.
    const [, second] = lines;
    if (second === undefined) throw new Error('no second report');
    const detail = presentLobbyingRowDetail(second, t, ctx, filedBind);
    expect(detail).toMatchObject({
      title: 'Fixture Growers Council',
      line: 'Fixture Growers Council reported spending $480 related to Dana Fixture in 2025.',
      filerAsOf: 'Reported to Washington State.',
      through: 'disclosure.example.org. Checked Oct 30.',
      nameAsFiled: null,
      committee: null,
      report: null,
      share: null,
    });
    expect(detail?.links.links).toEqual([
      { id: '0', label: 'Filings', host: HOST, url: `https://${HOST}/lobbying/lobby-1` },
    ]);
    // Every word of the group and of the detail is the organisation's, the official's or the app's.
    const said = JSON.stringify([drawn, detail]);
    expect(said).not.toMatch(/lobbyist(?!s to Washington State)/u);
  });

  it('lobbying reports name their state', () => {
    const group = (...lines: LobbyingLineShape[]) =>
      presentLobbyingGroup(lines, t, ctx, { onOpenRow: () => undefined }).group;
    const ohio = report('lobby-1', 'Fixture Growers Council', 48_000, { state: 'OH' });
    const capital = report('lobby-2', 'Fixture Utility Company', null, { state: 'DC' });
    // Several states: no one of them in the heading, and each row says its own.
    const several = group(ohio, capital);
    expect(several?.heading.text).toBe('Reported by lobbyists');
    expect(several?.rows.map((row) => row.sideLine)).toEqual([
      'Reported to Ohio.',
      'Reported to the District of Columbia.',
    ]);
    expect(group(capital)?.heading.text).toBe('Reported by lobbyists to the District of Columbia');
    // An older answer does not say the state: nothing is made up.
    const { state: _state, ...older } = ohio;
    expect(group(older)?.heading.text).toBe('Reported by lobbyists');
    expect(group(older)?.rows[0]?.sideLine).toBeNull();
    expect(presentLobbyingRowDetail(older, t, ctx, filedBind)?.filerAsOf).toBeNull();
  });

  it('a payment keeps its filing one tap away', () => {
    const [first] = spending.purposes[0]?.rows ?? [];
    if (first === undefined) throw new Error('no payment');
    const detail = presentSpendingRowDetail(first, spending.heading, t, filedBind);
    expect(detail).toMatchObject({
      open: true,
      title: 'How the campaign spent, as filed',
      line: 'Fixture Print Shop: $3,120 for Advertising, Sunday, August 30, 2026.',
      nameAsFiled: null,
      filerAsOf: null,
      through: null,
      committee: null,
      report: null,
      share: null,
      testID: 'funding.detail',
    });
    expect(detail?.links.links).toEqual([
      {
        id: '0',
        label: 'The payments as filed',
        host: HOST,
        url: `https://${HOST}/filings/spend-2`,
      },
    ]);
    expect(presentSpendingRowDetail({ ...first, line: newer() }, newer(), t, filedBind)).toBeNull();
  });

  it('sources lines and groups as sent, unclassified last', () => {
    const { props, dropped } = presentMoneySources(sources, t, ctx, sourcesBind);
    expect(dropped).toBe(0);
    expect(props?.title).toBe('Where the money comes from');
    expect(props?.lines).toEqual([
      '72.0% of itemized receipts could be classified.',
      'Named gifts to the campaign: $1,842,200.',
    ]);
    expect(props?.basis).toBeNull();
    // One row per sent line in the order sent, the share that ends each sentence in its own
    // column exactly as the sentence words it; the not-classified share stands last as sent.
    expect(props?.groups).toEqual([
      { id: 'health', name: 'Health care', share: '22.0%' },
      { id: 'education', name: 'Education', share: '17.0%' },
      { id: 'smaller', name: 'Smaller groups together', share: '5.5%' },
      { id: 'not_classified', name: 'Not classified', share: '28.0%' },
    ]);
    expect(props?.columns).toEqual({ group: 'Group', share: 'Share' });
    expect(props?.method).toEqual({
      text: 'Grouped by employer and occupation; some with an AI model.',
      label: 'How donors are grouped',
      href: '/how-we-count#sources',
    });
    expect(props?.receipt).toEqual({
      text: 'disclosure.example.org. Checked Oct 30.',
      url: `https://${HOST}/filings/summary`,
    });
    expect(props?.testID).toBe('funding.sources');

    // The order is the server's even when it is not by share, and nothing is added up: no row
    // for "the rest" and no total appears.
    const turned = presentMoneySources(
      { ...sources, groups: [...sources.groups].reverse() },
      t,
      ctx,
      sourcesBind,
    );
    expect(turned.props?.groups.map((each) => each.id)).toEqual([
      'not_classified',
      'smaller',
      'education',
      'health',
    ]);
    expect(turned.props?.groups).toHaveLength(sources.groups.length);

    // A sentence that does not end in a share stays whole, with no figure made for it; a line
    // this build has no words for is left out and counted.
    const odd = presentMoneySources(
      {
        lines: [newer(), ...sources.lines],
        groups: [
          { code: 'words', line: line('money.sources_method', {}) },
          { code: 'newer', line: newer() },
        ],
        method: newer(),
      },
      t,
      ctx,
      { ...sourcesBind, receipt: null },
    );
    expect(odd.dropped).toBe(3);
    expect(odd.props?.lines).toHaveLength(2);
    expect(odd.props?.groups).toEqual([
      {
        id: 'words',
        name: 'Grouped by employer and occupation; some with an AI model.',
        share: null,
      },
    ]);
    expect(odd.props?.method.text).toBeNull();
    expect(odd.props?.receipt).toBeNull();
  });

  it('null sources draw nothing', () => {
    expect(presentMoneySources(null, t, ctx, sourcesBind)).toEqual({ props: null, dropped: 0 });
    // Nothing this build has words for: no block, and every line counted.
    expect(
      presentMoneySources(
        { lines: [newer()], groups: [{ code: 'x', line: newer() }], method: newer() },
        t,
        ctx,
        sourcesBind,
      ),
    ).toEqual({ props: null, dropped: 3 });
  });
});
