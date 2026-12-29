import type { MoneyRow, PersonMoney } from '@citizenrun/shared';
import {
  giftFigures,
  giftLines,
  giftsCoveredLine,
  smallDonorLine,
} from '@citizenrun/shared/funding';
import { line } from '@citizenrun/shared/record';
import type { RenderedLine } from '@citizenrun/shared/record';

import { noop } from '@/lib/view-models/__fixtures__/common';
import { outsideTotal } from '@/lib/view-models/__fixtures__/track-record';

import type { FundingSectionModel, TopicRows, TopicRowsEntry } from './funding-section.types';
import {
  COMMITTEE_A,
  COMMITTEE_B,
  COMMITTEE_C,
  COMMITTEE_D,
  COMMITTEE_E,
  COMMITTEE_F,
  FIXTURE_CAMPAIGN,
  FIXTURE_CYCLE,
  FIXTURE_LEE,
  FIXTURE_PERSON,
  FIXTURE_THROUGH,
  LONG_NAME_A,
  LONG_NAME_B,
  TEN_COMMITTEES,
  FIXTURE_COUNTY_SCOPE,
  bundledRow,
  committeeLink,
  directRow,
  historyEntry,
  lobbyingLine,
  moneyGroup,
  moneyPeriod,
  moneyRow,
  moneySources,
  moneySpending,
  noneItemUrl,
  noneTarget,
  personMoney,
  scopeView,
  sectionReady,
  showAllEntry,
  spendingPayee,
  spendingRow,
  stateRow,
} from './money-fixture-builders';

// The Funding section's states (FundingSectionModel). Every person and committee is invented; the
// lines are the server's templates with their values, so each screenshot shows the catalog's words.

const NAME = FIXTURE_PERSON.name;
const CYCLE = FIXTURE_CYCLE;

const raised = (cycle: number, totalCents: number): RenderedLine =>
  line('money.raised', { name: NAME, totalCents, cycle });

const individuals = (cycle: number): RenderedLine =>
  line('money.individuals_total', {
    itemizedCents: 184_220_000,
    unitemizedCents: 61_480_000,
    cycle,
  });

/** The ten committees' own contributions, largest first, as the short list sends them. */
const TEN_DIRECT: readonly MoneyRow[] = TEN_COMMITTEES.map((committee, index) =>
  directRow(committee, 2_500_000 - index * 150_000),
);

const EARMARKED_COUNTED = moneyRow({
  committee: COMMITTEE_E,
  channel: 'earmarked_through',
  amountCents: 4_812_300,
  count: 602,
  line: line('money.earmarked', {
    amountCents: 4_812_300,
    recipientCommittee: FIXTURE_CAMPAIGN.name,
    count: 602,
    committee: COMMITTEE_E.name,
    cycle: CYCLE,
  }),
  sideLine: line('money.earmark_median_house', {
    cycle: CYCLE,
    floorCents: 100_000,
    committee: COMMITTEE_E.name,
    medianCents: 1_906_500,
  }),
});

const EARMARKED_NO_COUNT = moneyRow({
  committee: COMMITTEE_B,
  channel: 'earmarked_through',
  amountCents: 3_100_000,
  line: line('money.earmarked_no_count', {
    amountCents: 3_100_000,
    recipientCommittee: FIXTURE_CAMPAIGN.name,
    committee: COMMITTEE_B.name,
    cycle: CYCLE,
  }),
});

const IE_SUPPORT = spendingRow(COMMITTEE_C, 'ie_support', 2_450_000);
const IE_OPPOSE = spendingRow(COMMITTEE_A, 'ie_oppose', 1_830_000);

/** A House member's covered period: the totals, the three groups and nothing held. */
function readyPeriod(cycle: number = CYCLE): ReturnType<typeof moneyPeriod> {
  return moneyPeriod({
    cycle,
    raised: raised(cycle, 412_345_600),
    individualsTotal: individuals(cycle),
    groups: [
      moneyGroup('campaign', TEN_DIRECT, { rowCount: 147, showAll: true }),
      moneyGroup('earmarked', [EARMARKED_COUNTED, EARMARKED_NO_COUNT]),
      moneyGroup('others', [IE_SUPPORT, IE_OPPOSE]),
    ],
  });
}

const READY_MONEY: PersonMoney = personMoney({ periods: [readyPeriod()] });

/** The money of a covered period holding these groups and nothing else. */
function withGroups(
  groups: ReturnType<typeof moneyPeriod>['groups'],
  over: Partial<ReturnType<typeof moneyPeriod>> = {},
): PersonMoney {
  return personMoney({
    periods: [moneyPeriod({ raised: raised(CYCLE, 412_345_600), groups, ...over })],
  });
}

/** A coverage line in place of every period. */
function notCovered(coverage: PersonMoney['coverage'], coverageLine: RenderedLine): PersonMoney {
  return personMoney({ coverage, coverageLine, periods: [], defaultCycle: null });
}

const FIRST_DIRECT = TEN_DIRECT[0];
if (FIRST_DIRECT === undefined) {
  throw new RangeError('the short list has ten rows');
}

export const fundingLoading: FundingSectionModel = { status: 'loading' };

export const fundingReady: FundingSectionModel = sectionReady(READY_MONEY);

// A senator: the seat line and two periods of the window, the newer the default.
export const fundingSenatorWindow: FundingSectionModel = sectionReady(
  personMoney({
    seat: {
      senateClass: 1,
      upInCycle: false,
      nextElectionYear: 2030,
      line: line('money.seat_window', { nextElectionYear: 2030 }),
    },
    periods: [
      moneyPeriod({
        cycle: 2026,
        raised: raised(2026, 286_400_000),
        groups: [moneyGroup('campaign', TEN_DIRECT.slice(0, 4))],
      }),
      moneyPeriod({
        cycle: 2024,
        raised: raised(2024, 1_915_000_000),
        groups: [
          moneyGroup(
            'campaign',
            TEN_COMMITTEES.slice(4, 8).map((committee) =>
              directRow(committee, 1_000_000, { cycle: 2024 }),
            ),
          ),
        ],
      }),
    ],
  }),
);

export const fundingTwoCampaigns: FundingSectionModel = sectionReady(
  withGroups([moneyGroup('campaign', TEN_DIRECT.slice(0, 3))], {
    raised: line('money.raised_campaigns', { name: NAME, totalCents: 512_000_000, cycle: CYCLE }),
  }),
);

// A new period with no campaign report yet: first in the control, never the first drawn.
export const fundingSoFar: FundingSectionModel = sectionReady(
  personMoney({
    defaultCycle: 2026,
    periods: [
      moneyPeriod({
        cycle: 2028,
        soFar: true,
        heading: line('money.so_far', { cycle: 2028 }),
        groups: [moneyGroup('campaign', [directRow(COMMITTEE_A, 1_000_000, { cycle: 2028 })])],
      }),
      readyPeriod(2026),
    ],
  }),
);

const PARTIAL_CONTEXT = (committee: { name: string }, totalCents: number): RenderedLine =>
  line('money.ie_context_partial', {
    committee: committee.name,
    totalCents,
    cycle: CYCLE,
    through: FIXTURE_THROUGH,
    count: 7,
    noticesCents: 640_000,
    noticesSince: '2026-10-01',
  });

export const fundingSpending: FundingSectionModel = sectionReady(
  withGroups([
    moneyGroup('others', [
      spendingRow(COMMITTEE_A, 'ie_oppose', 3_210_000, {
        filerStatus: 'partial',
        sideLine: PARTIAL_CONTEXT(COMMITTEE_A, 9_800_000),
        notes: [line('money.ie_partial', { committee: COMMITTEE_A.name })],
      }),
      spendingRow(COMMITTEE_C, 'ie_support', 1_270_000, {
        filerStatus: 'partial',
        sideLine: PARTIAL_CONTEXT(COMMITTEE_C, 5_400_000),
        notes: [line('money.ie_partial', { committee: COMMITTEE_C.name })],
      }),
      moneyRow({
        committee: COMMITTEE_F,
        channel: 'comm_cost_support',
        election: 'general',
        amountCents: 845_000,
        line: line('money.comm_cost_support', {
          organization: COMMITTEE_F.name,
          amountCents: 845_000,
          name: NAME,
          election: 'general',
          year: CYCLE,
        }),
      }),
      moneyRow({
        committee: COMMITTEE_B,
        channel: 'ec',
        election: 'general',
        amountCents: 512_000,
        line: line('money.ec', {
          organization: COMMITTEE_B.name,
          amountCents: 512_000,
          name: NAME,
          year: CYCLE,
        }),
      }),
    ]),
  ]),
);

const IE_NONE = line('money.ie_none', { name: NAME, through: FIXTURE_THROUGH });

export const fundingNoSpending: FundingSectionModel = sectionReady(
  withGroups([moneyGroup('campaign', TEN_DIRECT.slice(0, 3)), moneyGroup('others', [])], {
    ieNone: IE_NONE,
    noneItemUrls: { ie: noneItemUrl('ie_none'), committeeMoney: null },
    noneReportTargets: { ie: noneTarget('ie_none'), committeeMoney: null },
  }),
);

export const fundingSpendingUnchecked: FundingSectionModel = sectionReady(
  withGroups([moneyGroup('campaign', TEN_DIRECT.slice(0, 3)), moneyGroup('others', [])], {
    ieNone: line('money.ie_unchecked', {}),
  }),
);

export const fundingNoneUnderReview: FundingSectionModel = sectionReady(
  withGroups([moneyGroup('campaign', TEN_DIRECT.slice(0, 3)), moneyGroup('others', [])], {
    ieNone: line('money.under_review', {}),
    noneItemUrls: { ie: noneItemUrl('ie_none'), committeeMoney: null },
    noneReportTargets: { ie: noneTarget('ie_none'), committeeMoney: null },
  }),
);

export const fundingNoCommitteeMoney: FundingSectionModel = sectionReady(
  personMoney({
    periods: [
      moneyPeriod({
        raised: raised(CYCLE, 38_250_000),
        noCommitteeMoney: line('money.no_committee_money', { cycle: CYCLE }),
        individualsTotal: individuals(CYCLE),
        noneItemUrls: { ie: null, committeeMoney: noneItemUrl('no_committee_money') },
        noneReportTargets: { ie: null, committeeMoney: noneTarget('no_committee_money') },
      }),
    ],
  }),
);

export const fundingTypeBreakdown: FundingSectionModel = sectionReady(
  withGroups([moneyGroup('campaign', TEN_DIRECT.slice(0, 3))], {
    typeBreakdown: line('money.type_breakdown', { committeeCents: 61_500_000, cycle: CYCLE }),
    typeBreakdownRows: [
      line('money.type_breakdown_row', { kind: 'party', amountCents: 30_000_000 }),
      line('money.type_breakdown_row', { kind: 'pac_corporation', amountCents: 21_500_000 }),
      line('money.type_breakdown_row', { kind: 'leadership_pac', amountCents: 10_000_000 }),
    ],
  }),
);

const SMALL_GROUP = moneyRow({
  committee: COMMITTEE_B,
  channel: 'earmarked_through',
  smallGroup: true,
  line: line('money.earmarked_small', {
    recipientCommittee: FIXTURE_CAMPAIGN.name,
    committee: COMMITTEE_B.name,
    cycle: CYCLE,
  }),
  links: [committeeLink(COMMITTEE_B)],
});

export const fundingSmallGroup: FundingSectionModel = sectionReady(
  withGroups([moneyGroup('earmarked', [EARMARKED_COUNTED, SMALL_GROUP])]),
  { focus: { param: 'row', value: SMALL_GROUP.key } },
);

const UNDER_DIRECT = TEN_COMMITTEES.slice(5, 7).map((committee) =>
  moneyRow({
    committee,
    channel: 'direct',
    underFloor: true,
    line: line('money.under_direct', {
      committee: committee.name,
      floorCents: 100_000,
      recipientCommittee: FIXTURE_CAMPAIGN.name,
      cycle: CYCLE,
    }),
  }),
);

const UNDER_EARMARKED = moneyRow({
  committee: COMMITTEE_D,
  channel: 'earmarked_through',
  underFloor: true,
  line: line('money.under_earmarked', {
    floorCents: 100_000,
    recipientCommittee: FIXTURE_CAMPAIGN.name,
    committee: COMMITTEE_D.name,
    cycle: CYCLE,
  }),
});

// "Show all" open on both contribution groups: the rows under the floor in their published places.
export const fundingUnderFloor: FundingSectionModel = sectionReady(
  withGroups([
    moneyGroup('campaign', TEN_DIRECT.slice(0, 5), { rowCount: 7, showAll: true }),
    moneyGroup('earmarked', [EARMARKED_COUNTED], { rowCount: 2, showAll: true }),
  ]),
  {
    all: {
      [`${String(CYCLE)}:campaign`]: showAllEntry(
        [...TEN_DIRECT.slice(0, 5), ...UNDER_DIRECT],
        'end',
      ),
      [`${String(CYCLE)}:earmarked`]: showAllEntry([EARMARKED_COUNTED, UNDER_EARMARKED], 'end'),
    },
  },
);

const LEADERSHIP_PAC = COMMITTEE_D;

export const fundingLeadershipJfc: FundingSectionModel = sectionReady(
  withGroups([
    moneyGroup('campaign', TEN_DIRECT.slice(0, 2)),
    moneyGroup('leadership', [
      moneyRow({
        committee: COMMITTEE_A,
        channel: 'direct',
        recipientKind: 'leadership_pac',
        recipient: LEADERSHIP_PAC,
        amountCents: 500_000,
        line: line('money.leadership', {
          committee: COMMITTEE_A.name,
          amountCents: 500_000,
          leadershipPac: LEADERSHIP_PAC.name,
          name: NAME,
          cycle: CYCLE,
        }),
      }),
    ]),
    moneyGroup('jfc', [
      moneyRow({
        committee: COMMITTEE_E,
        channel: 'jfc_transfer',
        amountCents: 2_400_000,
        line: line('money.jfc_transfer', {
          jfc: COMMITTEE_E.name,
          name: NAME,
          amountCents: 2_400_000,
          recipientCommittee: FIXTURE_CAMPAIGN.name,
          cycle: CYCLE,
        }),
      }),
      moneyRow({
        committee: COMMITTEE_B,
        channel: 'via_jfc',
        jfc: COMMITTEE_E,
        amountCents: 1_000_000,
        line: line('money.via_jfc', {
          committee: COMMITTEE_B.name,
          jfc: COMMITTEE_E.name,
          recipientCommittee: FIXTURE_CAMPAIGN.name,
          amountCents: 1_000_000,
          cycle: CYCLE,
        }),
      }),
      moneyRow({
        committee: COMMITTEE_C,
        channel: 'earmarked_through',
        recipientKind: 'jfc',
        recipient: COMMITTEE_E,
        amountCents: 3_600_000,
        count: 214,
        line: line('money.jfc_line', {
          jfc: COMMITTEE_E.name,
          amountCents: 3_600_000,
          committee: COMMITTEE_C.name,
          cycle: CYCLE,
        }),
      }),
    ]),
  ]),
);

export const fundingRefundVoid: FundingSectionModel = sectionReady(
  withGroups([
    moneyGroup('campaign', [
      directRow(COMMITTEE_A, 1_000_000, {
        notes: [
          line('money.refunded_by_recipient', {
            recipientCommittee: FIXTURE_CAMPAIGN.name,
            amountCents: 250_000,
            committee: COMMITTEE_A.name,
            cycle: CYCLE,
          }),
          line('money.refunded_by_giver', {
            committee: COMMITTEE_A.name,
            amountCents: 250_000,
            recipientCommittee: FIXTURE_CAMPAIGN.name,
            cycle: CYCLE,
          }),
        ],
      }),
      moneyRow({
        committee: COMMITTEE_B,
        channel: 'direct',
        line: line('money.voided', {
          committee: COMMITTEE_B.name,
          amountCents: 500_000,
          recipientCommittee: FIXTURE_CAMPAIGN.name,
        }),
      }),
    ]),
  ]),
);

const LAGGING = directRow(COMMITTEE_A, 1_000_000, {
  filerStatus: 'lagging',
  filerAsOf: line('money.filer_asof_lagging', {
    oCents: 18_400_000,
    sCents: 26_150_000,
    committee: COMMITTEE_A.name,
    cycle: CYCLE,
    through: FIXTURE_THROUGH,
  }),
});

export const fundingLagging: FundingSectionModel = sectionReady(
  withGroups([moneyGroup('campaign', [LAGGING, ...TEN_DIRECT.slice(1, 3)])]),
  { focus: { param: 'row', value: LAGGING.key } },
);

export const fundingNotShown: FundingSectionModel = sectionReady(
  personMoney({ periods: [readyPeriod()], notShown: line('money.not_shown', { count: 5 }) }),
);

const HELD_ROW = directRow(TEN_COMMITTEES[1] ?? COMMITTEE_B, 950_000, {
  line: line('money.under_review', {}),
  sideLine: null,
  notes: [],
  links: [],
  underReview: true,
});

export const fundingUnderReview: FundingSectionModel = sectionReady(
  withGroups([moneyGroup('campaign', [FIRST_DIRECT, HELD_ROW, ...TEN_DIRECT.slice(2, 4)])]),
);

export const fundingNoLink: FundingSectionModel = sectionReady(
  notCovered('no_committee_link', line('money.no_link', { name: NAME, cycle: CYCLE })),
);

export const fundingNoRegistration: FundingSectionModel = sectionReady(
  notCovered('no_registration', line('money.no_registration', { thresholdCents: 500_000 })),
);

export const fundingRacePending: FundingSectionModel = sectionReady(
  notCovered('race_pending', line('money.race_pending', {})),
);

// A senator's window: the newer period covered, the older one not loaded yet and selected.
export const fundingWindowGap: FundingSectionModel = sectionReady(
  personMoney({
    periods: [
      readyPeriod(2026),
      moneyPeriod({
        cycle: 2024,
        coverage: 'window_gap',
        coverageLine: line('money.window_gap', { cycle: 2024 }),
      }),
    ],
  }),
  { selectedCycle: 2024 },
);

export const fundingNotCovered: FundingSectionModel = sectionReady(
  notCovered('not_covered', line('money.not_covered', {})),
);

export const fundingShowAllLoading: FundingSectionModel = sectionReady(READY_MONEY, {
  all: { [`${String(CYCLE)}:campaign`]: showAllEntry([], 'loading') },
});

export const fundingShowAllMoreFailed: FundingSectionModel = sectionReady(READY_MONEY, {
  all: { [`${String(CYCLE)}:campaign`]: showAllEntry(TEN_DIRECT, 'moreFailed') },
});

/** A line from a newer server: its template is in no catalog this build holds. */
const NEWER_LINE = JSON.parse('{"template":"money.not_in_this_build","values":{}}') as RenderedLine;

export const fundingNewerLines: FundingSectionModel = sectionReady(
  withGroups([
    moneyGroup('campaign', [
      FIRST_DIRECT,
      moneyRow({ committee: COMMITTEE_A, channel: 'direct', line: NEWER_LINE }),
    ]),
  ]),
);

const LONG_A = { ...COMMITTEE_A, name: LONG_NAME_A, nameAsFiled: LONG_NAME_A.toUpperCase() };
const LONG_B = { ...COMMITTEE_E, name: LONG_NAME_B };

const LONG_MONEY = withGroups([
  moneyGroup('campaign', [directRow(LONG_A, 1_000_000), ...TEN_DIRECT.slice(0, 2)]),
  moneyGroup('earmarked', [
    moneyRow({
      committee: LONG_B,
      channel: 'earmarked_through',
      amountCents: 2_200_000,
      count: 187,
      line: line('money.earmarked', {
        amountCents: 2_200_000,
        recipientCommittee: FIXTURE_CAMPAIGN.name,
        count: 187,
        committee: LONG_B.name,
        cycle: CYCLE,
      }),
    }),
  ]),
]);

export const fundingLongNames: FundingSectionModel = sectionReady(LONG_MONEY);

// The same section as fundingReady; its capture draws the text 30% larger.
export const fundingTextScale: FundingSectionModel = sectionReady(READY_MONEY);

// One covered period whose every nullable value is null, and an others group with nothing in it:
// the heading and the footer only.
export const fundingAllUnknown: FundingSectionModel = sectionReady(
  personMoney({
    defaultCycle: null,
    periods: [moneyPeriod({ through: null, groups: [moneyGroup('others', [])] })],
  }),
);

export const fundingError: FundingSectionModel = {
  status: 'error',
  code: 'internal',
  onRetry: noop,
};

export const fundingStale: FundingSectionModel = sectionReady(READY_MONEY, {}, { stale: true });

/** The two committees a topic line named, by their entity keys. */
const NAMED_KEYS: readonly string[] = [`fec:${COMMITTEE_A.fecId}`, `fec:${COMMITTEE_B.fecId}`];

const NAMED_CAMPAIGN: readonly MoneyRow[] = [
  directRow(COMMITTEE_B, 1_000_000),
  directRow(COMMITTEE_A, 500_000),
];

const NAMED_EARMARKED: readonly MoneyRow[] = [
  moneyRow({
    committee: COMMITTEE_B,
    channel: 'earmarked_through',
    amountCents: 640_000,
    count: 12,
    line: line('money.earmarked', {
      amountCents: 640_000,
      recipientCommittee: FIXTURE_CAMPAIGN.name,
      count: 12,
      committee: COMMITTEE_B.name,
      cycle: CYCLE,
    }),
  }),
];

/** The named committees' rows of the selected period, each group as given. */
function namedRows(campaign: TopicRowsEntry): TopicRows {
  return {
    keys: NAMED_KEYS,
    rows: {
      [`${String(CYCLE)}:campaign`]: campaign,
      [`${String(CYCLE)}:earmarked`]: { rows: NAMED_EARMARKED, status: 'ready', onRetry: noop },
    },
    onClear: noop,
  };
}

// Opened from a topic line: the campaign and earmarked groups list the named committees' rows.
export const fundingTopicRows: FundingSectionModel = sectionReady(READY_MONEY, {
  committees: namedRows({ rows: NAMED_CAMPAIGN, status: 'ready', onRetry: noop }),
  focus: { param: 'committees', value: NAMED_KEYS.join(',') },
});

// The named rows of the campaign group could not be read: its error notice with "Try again".
export const fundingTopicRowsFailed: FundingSectionModel = sectionReady(READY_MONEY, {
  committees: namedRows({ rows: [], status: 'failed', onRetry: noop }),
  focus: { param: 'committees', value: NAMED_KEYS.join(',') },
});

const WA = {
  scope: 'WA',
  cycle: CYCLE,
  filerId: 'F-1001',
  agency: 'the Fixture Disclosure Commission',
  host: 'disclosure.example.org',
  slug: FIXTURE_PERSON.slug,
  personName: NAME,
  channel: 'state_direct',
  from: '2025-01-01',
  to: FIXTURE_THROUGH,
} as const;

const LA = {
  scope: 'LA',
  cycle: CYCLE,
  filerId: 'F-2001',
  agency: 'the Fixture Ethics Board',
  host: 'ethics.example.org',
  slug: FIXTURE_LEE.slug,
  personName: FIXTURE_LEE.name,
  channel: 'state_direct',
  from: '2023-01-01',
  to: FIXTURE_THROUGH,
  matchedByName: true,
} as const;

export const fundingState = sectionReady(
  personMoney({
    scope: WA.scope,
    scopes: ['federal', WA.scope],
    periods: [
      moneyPeriod({
        groups: [
          moneyGroup('others', [
            stateRow({
              ...WA,
              entity: 'Fixture Voters Alliance',
              entitySlug: 'fixture-voters-alliance',
              channel: 'state_ie',
              position: 'support',
              amountCents: 2_500_000,
              count: null,
              from: '2026-06-01',
              to: '2026-08-31',
              reportNumber: 'R-1005',
            }),
          ]),
          moneyGroup('state', [
            stateRow({
              ...WA,
              entity: 'Fixture Builders Association',
              entitySlug: 'fixture-builders-association',
              amountCents: 1_250_000,
              count: 6,
              reportNumber: 'R-1001',
            }),
            stateRow({
              ...WA,
              entity: 'Fixture Growers Council',
              entitySlug: 'fixture-growers-council',
              amountCents: 800_000,
              count: 5,
              reportNumber: 'R-1002',
            }),
            stateRow({
              ...WA,
              entity: 'Fixture Nurses Union',
              entitySlug: 'fixture-nurses-union',
              amountCents: 1_500_000,
              count: 9,
              reportNumber: 'R-1003',
            }),
            stateRow({
              ...WA,
              entity: 'Fixture Utility Company',
              entitySlug: 'fixture-utility-company',
              amountCents: 550_000,
              count: 5,
              reportNumber: 'R-1004',
            }),
          ]),
        ],
      }),
    ],
    stateSummary: line('money.state_summary', {
      from: WA.from,
      to: WA.to,
      name: NAME,
      totalCents: 18_450_000,
      agency: WA.agency,
      orgBp: 4120,
      partyBp: 1180,
      individualsBp: 4700,
      floorCents: 100_000,
    }),
    stateSiteUrl: `https://${WA.host}/search`,
  }),
);

const AS_FILED = personMoney({
  personId: FIXTURE_LEE.id,
  name: LA.personName,
  itemUrl: `/c/${LA.slug}/funding`,
  scope: LA.scope,
  scopes: [LA.scope],
  periods: [
    moneyPeriod({
      groups: [
        moneyGroup('others', [], {
          heading: line('money.others_heading', { name: LA.personName }),
        }),
        moneyGroup('state', [
          stateRow({
            ...LA,
            entity: 'Fixture Energy Council',
            entitySlug: 'fixture-energy-council',
            amountCents: 1_000_000,
            count: 5,
            reportNumber: 'R-2001',
          }),
          stateRow({
            ...LA,
            entity: 'Fixture Realtors Fund',
            entitySlug: 'fixture-realtors-fund',
            amountCents: 750_000,
            count: 5,
            reportNumber: 'R-2002',
          }),
          stateRow({
            ...LA,
            entity: 'Fixture Teachers Association',
            entitySlug: 'fixture-teachers-association',
            amountCents: 600_000,
            count: 6,
            reportNumber: 'R-2003',
          }),
        ]),
      ],
    }),
  ],
  stateSummary: line('money.state_summary', {
    from: LA.from,
    to: LA.to,
    name: LA.personName,
    totalCents: 9_870_000,
    agency: LA.agency,
    orgBp: 5230,
    partyBp: 870,
    individualsBp: 3900,
    floorCents: 100_000,
  }),
  asFiled: true,
  stateSiteUrl: `https://${LA.host}/search`,
});

export const fundingStateAsFiled = sectionReady(AS_FILED);
export const fundingStateAsFiledNoSummary = sectionReady({ ...AS_FILED, stateSummary: null });

const FORM_3L = {
  cycle: CYCLE,
  recipientFecId: FIXTURE_CAMPAIGN.fecId,
  recipientName: FIXTURE_CAMPAIGN.name,
  slug: FIXTURE_PERSON.slug,
  periodFrom: '2026-01-01',
  periodTo: '2026-06-30',
};

export const fundingBundled = sectionReady(
  personMoney({
    periods: [
      {
        ...readyPeriod(),
        groups: [
          moneyGroup('campaign', TEN_DIRECT.slice(0, 2)),
          moneyGroup('others', []),
          moneyGroup('bundled', [
            bundledRow({
              ...FORM_3L,
              kind: 'bundler',
              bundlerName: COMMITTEE_B.name,
              bundlerFecId: COMMITTEE_B.fecId,
              amountCents: 4_200_000,
              thresholdCents: 2_000_000,
              fileNumber: '1000001',
            }),
            bundledRow({
              ...FORM_3L,
              kind: 'people',
              amountCents: 1_150_000,
              count: 7,
              fileNumber: '1000001',
            }),
            bundledRow({
              ...FORM_3L,
              kind: 'peopleSmall',
              periodFrom: '2025-07-01',
              periodTo: '2025-12-31',
            }),
          ]),
        ],
        ieNone: IE_NONE,
        noneItemUrls: { ie: noneItemUrl('ie_none'), committeeMoney: null },
        noneReportTargets: { ie: noneTarget('ie_none'), committeeMoney: null },
      },
    ],
  }),
);

export const fundingPlatformTotal = sectionReady({
  ...READY_MONEY,
  periods: READY_MONEY.periods.map((period) => ({
    ...period,
    platformTotals: [
      line('money.platform_total', {
        platform: 'Fixture Pay Platform',
        amountCents: 4_815_000,
        cycle: CYCLE,
      }),
    ],
  })),
});

// The money in depth: scopes named with their filing systems, the campaign's own spending as filed,
// state lobbying reports and where the money comes from. Every organisation, agency and county is
// invented; the categories are generic industries and interests; no person is paid or named.

const FEDERAL_VIEW = scopeView('federal');
const WA_VIEW = scopeView(WA.scope, {
  name: 'Washington',
  system: 'Fixture Disclosure Commission',
});
const COUNTY_VIEW = scopeView(FIXTURE_COUNTY_SCOPE, {
  name: 'Fixture County',
  system: 'Fixture County Elections Office',
});

const COUNTY = { ...WA, scope: FIXTURE_COUNTY_SCOPE, cycle: 2025, filerId: 'F-3001' } as const;

export const fundingLocalScope = sectionReady(
  personMoney({
    scope: FIXTURE_COUNTY_SCOPE,
    scopes: [WA.scope, FIXTURE_COUNTY_SCOPE],
    scopeViews: [WA_VIEW, COUNTY_VIEW],
    defaultCycle: 2025,
    periods: [
      moneyPeriod({
        cycle: 2025,
        groups: [
          moneyGroup('others', []),
          moneyGroup('state', [
            stateRow({
              ...COUNTY,
              entity: 'Fixture Neighborhood Alliance',
              entitySlug: 'fixture-neighborhood-alliance',
              amountCents: 420_000,
              count: 7,
              reportNumber: 'C-3001',
            }),
            stateRow({
              ...COUNTY,
              entity: 'Fixture Small Business Council',
              entitySlug: 'fixture-small-business-council',
              amountCents: 260_000,
              count: 5,
              reportNumber: 'C-3002',
            }),
          ]),
        ],
      }),
    ],
    asFiled: true,
    stateSiteUrl: 'https://elections.fixturecounty.example.org/search',
  }),
);

export const fundingStatewideScope = sectionReady({
  ...fundingState.data.money,
  scopeViews: [FEDERAL_VIEW, WA_VIEW],
});

const SPENDING = moneySpending({
  purposes: [
    {
      purpose: 'advertising',
      totalCents: 1_562_000,
      rows: [
        spendingPayee({
          key: 'spend-1',
          payee: 'Fixture Media Group',
          amountCents: 1_250_000,
          purpose: 'advertising',
          date: '2026-09-14',
        }),
        spendingPayee({
          key: 'spend-2',
          payee: 'Fixture Print Shop',
          amountCents: 312_000,
          purpose: 'advertising',
          date: '2026-08-30',
        }),
      ],
    },
    {
      purpose: 'administrative',
      totalCents: 96_000,
      rows: [
        spendingPayee({
          key: 'spend-3',
          payee: 'Fixture Office Leasing',
          amountCents: 96_000,
          purpose: 'administrative',
          date: '2026-09-01',
        }),
      ],
    },
  ],
  peopleCents: 1_840_000,
});

/** The ready House member's period with these parts added. */
function readyWith(over: Partial<ReturnType<typeof moneyPeriod>>): PersonMoney {
  return { ...READY_MONEY, periods: [{ ...readyPeriod(), ...over }] };
}

export const fundingCampaignSpending = sectionReady(readyWith({ spending: SPENDING }));

export const fundingSpendingPeopleOnly = sectionReady(
  readyWith({ spending: moneySpending({ purposes: [], peopleCents: 2_310_000 }) }),
);

const LOBBYING = [
  lobbyingLine({
    key: 'lobby-1',
    organization: 'Fixture Growers Council',
    person: NAME,
    year: 2025,
    amountCents: 48_000,
  }),
  lobbyingLine({
    key: 'lobby-2',
    organization: 'Fixture Utility Company',
    person: NAME,
    year: 2025,
    amountCents: null,
  }),
];

export const fundingLobbying = sectionReady({
  ...fundingState.data.money,
  scopeViews: [FEDERAL_VIEW, WA_VIEW],
  lobbying: LOBBYING,
});

const SOURCES = moneySources({
  baseCents: 184_220_000,
  saidCents: 184_220_000,
  classifiedBp: 7200,
  groups: [
    { code: 'health', kind: 'industry', name: 'Health care', cents: 40_528_400, shareBp: 2200 },
    { code: 'education', kind: 'industry', name: 'Education', cents: 31_317_400, shareBp: 1700 },
    {
      code: 'real_estate',
      kind: 'industry',
      name: 'Real estate',
      cents: 23_948_600,
      shareBp: 1300,
    },
    {
      code: 'environment',
      kind: 'interest_group',
      name: 'Environmental groups',
      cents: 18_422_000,
      shareBp: 1000,
    },
  ],
  unclassified: { cents: 51_581_600, shareBp: 2800 },
});

export const fundingSources = sectionReady(readyWith(SOURCES));

const FEW_CLASSIFIED = moneySources({
  baseCents: 184_220_000,
  saidCents: 184_220_000,
  classifiedBp: 1800,
  groups: [
    {
      code: 'agriculture',
      kind: 'industry',
      name: 'Agriculture',
      cents: 20_264_200,
      shareBp: 1100,
    },
    {
      code: 'construction',
      kind: 'industry',
      name: 'Construction',
      cents: 12_895_400,
      shareBp: 700,
    },
  ],
  unclassified: { cents: 151_060_400, shareBp: 8200 },
});

export const fundingSourcesFewClassified = sectionReady(readyWith(FEW_CLASSIFIED));

// Every depth part at once, drawn at 130% text.
export const fundingDepthTextScale = sectionReady({
  ...readyWith({ ...SOURCES, spending: SPENDING }),
  scopes: ['federal', WA.scope],
  scopeViews: [FEDERAL_VIEW, WA_VIEW],
  lobbying: LOBBYING,
});

// Gift figures, small donors, outside totals and every period on record (D-1117).

const GIFTS = giftFigures({
  giftDonorCount: 6_120,
  giftCount: 9_480,
  giftCents: 184_220_000,
  giftMedianCents: 10_000,
  giftThrough: '2026-06-30',
  itemisationThresholdCents: 20_000,
  individualItemisedCents: 184_220_000,
  scope: 'federal',
  through: '2026-06-30',
  cycle: 2026,
  electionsInCycle: 2,
});
if (GIFTS === null) {
  throw new RangeError('the fixture has five donors and more');
}
const GIFTS_SENT = {
  ...GIFTS,
  thresholdUrl: 'https://www.fec.gov/regulations/104-8/',
  lines: giftLines(GIFTS),
};
const SMALL = { cents: 61_480_000, baseCents: 245_700_000, shareBp: 2502 };
const OUTSIDE = [
  outsideTotal('ie_support', 'support', 124_350_000, NAME),
  outsideTotal('ie_oppose', 'oppose', 98_120_000, NAME),
  outsideTotal('comm_cost_support', 'support', 4_210_000, NAME),
  outsideTotal('ec', null, 12_600_000, NAME),
];
const FEC_PAGE = 'https://www.fec.gov/data/candidate/H6ZZ00001/';
const STATE_PAGE = `https://${WA.host}/candidates/F-1001`;

const HISTORY = [
  historyEntry({
    office: {
      id: '01890000-0000-7000-8000-0000000000e1',
      title: 'U.S. House, ZZ-06',
      slug: 'zz-06',
    },
    raisedCents: 412_345_600,
    smallDonors: SMALL,
    gifts: {
      giftCount: GIFTS.giftCount,
      averageCents: GIFTS.averageCents,
      covered: giftsCoveredLine(20_000),
    },
    outside: OUTSIDE.map(({ channel, position, cents }) => ({ channel, position, cents })),
    outsideNone: null,
    sourceUrl: FEC_PAGE,
  }),
  historyEntry({
    cycle: 2024,
    from: '2023-01-01',
    to: '2024-12-31',
    through: '2024-12-31',
    office: {
      id: '01890000-0000-7000-8000-0000000000e1',
      title: 'U.S. House, ZZ-06',
      slug: 'zz-06',
    },
    raisedCents: 287_610_900,
    smallDonors: { cents: 30_020_000, baseCents: null, shareBp: null },
    outsideNone: line('money.ie_none', { name: NAME, through: '2024-12-31' }),
    sourceUrl: FEC_PAGE,
  }),
  historyEntry({
    scope: WA.scope,
    level: 'state',
    scopeName: 'Washington',
    cycle: 2022,
    from: '2021-03-02',
    to: '2022-11-20',
    through: '2022-12-31',
    office: null,
    raisedCents: 18_450_000,
    totalsConflict: true,
    smallDonors: { cents: 5_535_000, baseCents: 11_070_000, shareBp: 5000 },
    outside: [
      { channel: 'state_ie', position: 'support', cents: 2_500_000 },
      { channel: 'state_ie', position: 'oppose', cents: 940_000 },
    ],
    outsideNone: null,
    sourceUrl: STATE_PAGE,
  }),
  historyEntry({
    scope: WA.scope,
    level: 'state',
    scopeName: 'Washington',
    cycle: 2020,
    from: '2019-05-01',
    to: '2020-11-30',
    through: '2020-12-31',
    raisedCents: null,
    raisedNotKnown: line('money.total_not_known', {}),
    outsideNone: line('money.ie_unchecked', {}),
    sourceUrl: STATE_PAGE,
  }),
  historyEntry({
    scope: FIXTURE_COUNTY_SCOPE,
    level: 'local',
    scopeName: 'Fixture County',
    cycle: 2018,
    from: null,
    to: null,
    through: null,
    coverage: 'no_report',
    coverageLine: line('money.no_report_declared', { thresholdCents: 100_000 }),
    coverageUrl: `https://${WA.host}/declarations/F-1001`,
    outsideNone: null,
  }),
];

const DEEP_PERIOD = {
  ...readyPeriod(),
  gifts: GIFTS_SENT,
  smallDonors: { ...SMALL, line: smallDonorLine(SMALL) },
  outside: OUTSIDE,
  sourceUrl: FEC_PAGE,
};

/** The period in depth: small donors, gifts, outside spending by kind, and every period on record. */
export const fundingDepth: FundingSectionModel = sectionReady(
  personMoney({ periods: [DEEP_PERIOD], history: HISTORY }),
);

const COMMITTEE_SOURCES = {
  lines: [
    line('money.sources_classified', { classifiedBp: 9100 }),
    line('money.sources_committees', { amountCents: 96_400_000 }),
  ],
  groups: [
    { name: 'Labor unions', shareBp: 3400 },
    { name: 'Finance and insurance', shareBp: 2900 },
    { name: 'Health care', shareBp: 2800 },
  ].map(({ name, shareBp }, index) => ({
    code: `committee-${String(index)}`,
    line: line('money.sources_group', { group: name, shareBp }),
  })),
  method: line('money.sources_committees_method', {}),
};
const OWN_SPENDING = {
  heading: line('money.own_spending_heading', {
    name: NAME,
    cycle: CYCLE,
    totalCents: 188_751_000,
  }),
  totalCents: 188_751_000,
  secondSourceCents: 197_163_000,
  agreement: 'agrees' as const,
  notItemised: line('money.own_spending_not_itemised', { cents: 8_412_000 }),
  conflict: null,
  lines: (
    [
      ['advertising', 120_450_000, 62, 'filed_code'],
      ['administrative', 64_021_000, 310, 'purpose_map'],
    ] as const
  ).map(([purpose, cents, count, basis]) => ({
    purpose,
    cents,
    count,
    basis,
    line: line(
      basis === 'purpose_map' ? 'money.own_spending_line_mapped' : 'money.own_spending_line',
      { purpose, cents, count },
    ),
  })),
  joined: {
    purposes: ['events' as const, 'travel' as const],
    cents: 4_280_000,
    count: 18,
    line: line('money.own_spending_joined', { cents: 4_280_000, count: 18 }),
  },
  through: FIXTURE_THROUGH,
  links: [
    {
      label: line('money.link_own_spending', {}),
      url: 'https://www.fec.gov/data/disbursements/?committee_id=C00000009',
      host: 'www.fec.gov',
    },
  ],
};

/** What the campaign spent and had left, the person's own money, and both kinds of givers. */
export const fundingCampaignMoney: FundingSectionModel = sectionReady(
  personMoney({
    periods: [
      {
        ...DEEP_PERIOD,
        ...SOURCES,
        // The gifts listed come to more than the campaign's own summary, by more than a few people may give.
        sourceLines: {
          ...SOURCES.sourceLines,
          basis: line('money.sources_two_sums', {
            listedCents: 190_005_000,
            reportedCents: 184_220_000,
          }),
        },
        committeeSourceLines: COMMITTEE_SOURCES,
        sourcesWithheld: null,
        ownSpending: OWN_SPENDING,
        ownMoney: {
          givenCents: 2_500_000,
          lentCents: 15_000_000,
          line: line('money.own_money', { name: NAME }),
        },
      },
    ],
    cash: {
      cents: 51_230_000,
      asOf: FIXTURE_THROUGH,
      sourceUrl: FEC_PAGE,
      line: line('money.cash_on_hand', {
        name: NAME,
        amountCents: 51_230_000,
        asOf: FIXTURE_THROUGH,
      }),
    },
    history: HISTORY,
  }),
);

/** The same campaign with its own summary: what it spent, its cash and debts, and where gifts came from. */
export const fundingCampaignTotals: FundingSectionModel = (() => {
  const { data } = fundingCampaignMoney;
  return {
    ...fundingCampaignMoney,
    data: {
      ...data,
      money: {
        ...data.money,
        periods: data.money.periods.map((period) => ({
          ...period,
          totals: {
            spentCents: 197_163_000,
            cashCents: 51_230_000,
            cashBelowZero: false,
            debtsCents: 12_000_000,
            balancesAsOf: FIXTURE_THROUGH,
            coveredFrom: '2025-01-01',
            loansRepaidCents: 3_000_000,
            homeStateShareBp: 6_400,
            homeDistrictShareBp: 3_800,
            districtUnsureShareBp: 450,
          },
        })),
      },
    },
  };
})();

/** The money of a person with several campaigns, whose cash was filed below zero. */
export const fundingSeveralCampaigns: FundingSectionModel = (() => {
  const { data } = fundingCampaignTotals;
  return {
    ...fundingCampaignTotals,
    data: {
      ...data,
      money: {
        ...data.money,
        periods: data.money.periods.map((period) => ({
          ...period,
          severalCampaigns: true,
          raised:
            period.raised === null
              ? null
              : { ...period.raised, template: 'money.raised_campaigns' as const },
          totals:
            period.totals == null
              ? null
              : { ...period.totals, cashCents: null, cashBelowZero: true },
        })),
      },
    },
  };
})();

/** Too few people gave for their industries to be shown, and the person put nothing in. */
export const fundingFewGivers: FundingSectionModel = sectionReady(
  personMoney({
    periods: [
      {
        ...readyPeriod(),
        sources: { ...SOURCES.sources, individuals: null, individualsWithheld: 'few_contributors' },
        sourceLines: null,
        committeeSourceLines: COMMITTEE_SOURCES,
        sourcesWithheld: line('money.sources_few', {}),
        ownMoney: {
          givenCents: 0,
          lentCents: 0,
          line: line('money.own_money_none', { name: NAME }),
        },
      },
    ],
  }),
);

/** Each form a period on record takes, with a period drawn over them that says little. */
export const fundingHistory: FundingSectionModel = sectionReady(
  personMoney({
    periods: [moneyPeriod({ raised: raised(CYCLE, 412_345_600) })],
    history: HISTORY.slice(0, 4),
  }),
);

// Nothing was filed for the period, for each of the four reasons in turn: the declared one is drawn
// with what others still spent.
const noReport = (coverageLine: RenderedLine): PersonMoney =>
  personMoney({
    scope: WA.scope,
    scopes: ['federal', WA.scope],
    periods: [
      moneyPeriod({
        coverage: 'no_report',
        coverageLine,
        coverageUrl: `https://${WA.host}/declarations/F-1001`,
        outside: [
          outsideTotal('state_ie', 'support', 2_500_000, NAME, {
            from: '2025-01-01',
            to: '2026-12-31',
          }),
        ],
        groups: [
          moneyGroup('others', [
            stateRow({
              ...WA,
              entity: 'Fixture Voters Alliance',
              entitySlug: 'fixture-voters-alliance',
              channel: 'state_ie',
              position: 'support',
              amountCents: 2_500_000,
              count: null,
              from: '2026-06-01',
              to: '2026-08-31',
              reportNumber: 'R-1005',
            }),
          ]),
        ],
      }),
    ],
    history: HISTORY.slice(1),
  });

export const fundingNoReport: FundingSectionModel = sectionReady(
  noReport(line('money.no_report_declared', { thresholdCents: 100_000 })),
);
export const fundingNoReportExempt: FundingSectionModel = sectionReady(
  noReport(line('money.no_report_exempt', {})),
);

/** A state's own periods, each of the days its elections set, newest first. */
function statePeriods(
  scope: string,
  windows: readonly {
    cycle: number;
    from: string;
    to: string;
    raisedCents: number;
    soFar?: boolean;
    /** What the same reports' summary pages state, where it is another amount. */
    statedCents?: number;
  }[],
): PersonMoney {
  const [newest] = windows;
  if (newest === undefined) throw new RangeError('a scope has a period');
  const agency = 'the Fixture Ethics Board';
  const sent = { ...LA, scope };
  return personMoney({
    scope,
    scopes: [scope],
    defaultCycle: newest.cycle,
    periods: windows.map(({ cycle, from, to, raisedCents, soFar = false, statedCents }) => {
      const spent = { from, to };
      return moneyPeriod({
        cycle,
        soFar,
        through: soFar ? FIXTURE_THROUGH : to,
        outside: [outsideTotal('state_ie', 'support', 8_120_000, NAME, spent, cycle)],
        sourceUrl: `https://${LA.host}/candidates/F-2001`,
        totalsCheck: {
          agreement:
            statedCents === undefined
              ? 'no_second_source'
              : statedCents === raisedCents
                ? 'agrees'
                : 'conflict',
          rowsCents: raisedCents,
          secondSourceCents: statedCents ?? null,
          secondSourceUrl:
            statedCents === undefined ? null : `https://${LA.host}/candidates/F-2001/summary`,
          line:
            statedCents === undefined || statedCents === raisedCents
              ? null
              : line('money.totals_conflict', {
                  name: NAME,
                  agency,
                  rowsCents: raisedCents,
                  secondSourceCents: statedCents,
                  from,
                  to,
                }),
        },
        groups: [
          moneyGroup('others', [
            stateRow({
              ...sent,
              ...spent,
              cycle,
              personName: NAME,
              entity: 'Fixture Voters Alliance',
              entitySlug: 'fixture-voters-alliance',
              channel: 'state_ie',
              position: 'support',
              amountCents: 8_120_000,
              count: null,
              reportNumber: `R-${String(cycle)}-1`,
            }),
          ]),
          moneyGroup('state', [
            stateRow({
              ...sent,
              ...spent,
              cycle,
              personName: NAME,
              entity: 'Fixture Energy Council',
              entitySlug: 'fixture-energy-council',
              amountCents: 1_000_000,
              count: 5,
              reportNumber: `R-${String(cycle)}-2`,
            }),
          ]),
        ],
      });
    }),
    stateSummary: line('money.state_summary', {
      from: newest.from,
      to: newest.to,
      name: NAME,
      totalCents: newest.raisedCents,
      agency,
      orgBp: 5230,
      partyBp: 870,
      individualsBp: 3900,
      floorCents: 100_000,
    }),
    stateSiteUrl: `https://${LA.host}/search`,
    history: windows.map(({ cycle, from, to, raisedCents, soFar = false, statedCents }) =>
      historyEntry({
        scope,
        level: 'state',
        cycle,
        from,
        to,
        through: soFar ? FIXTURE_THROUGH : to,
        raisedCents,
        totalsConflict: statedCents !== undefined && statedCents !== raisedCents,
        outside: [{ channel: 'state_ie', position: 'support', cents: 8_120_000 }],
        sourceUrl: `https://${LA.host}/candidates/F-2001`,
      }),
    ),
  });
}

/** Periods of four years, as a state with four-year terms counts them. */
export const fundingFourYears: FundingSectionModel = sectionReady(
  statePeriods('LA', [
    { cycle: 2024, from: '2021-01-01', to: '2024-12-31', raisedCents: 18_450_000 },
    { cycle: 2020, from: '2017-01-01', to: '2020-12-31', raisedCents: 9_870_000 },
  ]),
);

/** An earlier period of a state is chosen: its own sentence, and a total the reports state too. */
export const fundingEarlierAgrees: FundingSectionModel = sectionReady(
  (() => {
    const money = statePeriods('LA', [
      { cycle: 2024, from: '2021-01-01', to: '2024-12-31', raisedCents: 18_450_000 },
      {
        cycle: 2020,
        from: '2017-01-01',
        to: '2020-12-31',
        raisedCents: 9_870_000,
        statedCents: 9_870_000,
      },
    ]);
    return {
      ...money,
      periods: money.periods.map((period) => ({
        ...period,
        summary:
          period.cycle === 2024
            ? money.stateSummary
            : line('money.state_total', {
                from: '2017-01-01',
                to: '2020-12-31',
                name: NAME,
                totalCents: 9_870_000,
                agency: 'the Fixture Ethics Board',
              }),
      })),
    };
  })(),
  { selectedCycle: 2020 },
);

/** An earlier period of a state is chosen, and its reports state two totals. */
export const fundingEarlierPeriod: FundingSectionModel = sectionReady(
  statePeriods('LA', [
    { cycle: 2024, from: '2021-01-01', to: '2024-12-31', raisedCents: 18_450_000 },
    {
      cycle: 2020,
      from: '2017-01-01',
      to: '2020-12-31',
      raisedCents: 9_870_000,
      statedCents: 9_990_000,
    },
  ]),
  { selectedCycle: 2020 },
);

/** Periods that end in an odd year, the newest still open. */
export const fundingOddYears: FundingSectionModel = sectionReady(
  statePeriods('VA', [
    { cycle: 2027, from: '2026-01-01', to: '2027-12-31', raisedCents: 4_210_000, soFar: true },
    { cycle: 2023, from: '2022-01-01', to: '2023-12-31', raisedCents: 9_870_000 },
  ]),
);

/** An answer from a server that sends none of the fields the depth reads. */
export const fundingOlderServer: FundingSectionModel = (() => {
  const { history: _history, coverageUrl: _url, ...money } = READY_MONEY;
  const older = {
    ...money,
    periods: money.periods.map(
      ({
        gifts: _gifts,
        smallDonors: _small,
        outside: _outside,
        coverageUrl: _coverageUrl,
        sourceUrl: _sourceUrl,
        ...period
      }) => period,
    ),
  };
  // The client's types name every field; an older server's answer has fewer.
  return sectionReady(older as unknown as PersonMoney);
})();
