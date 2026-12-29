import type { ColorToken } from '@/ui/tokens';

import type { CampaignTotalsProps } from './campaign-totals';
import type { FundingPeriodProps } from './funding-period';
import type { MoneyFact } from './money-facts';
import type { MoneyRowProps } from './money-row';
import { STATES as ROWS } from './money-row.fixtures';
import type { InteractionPreviewState } from './pressable';

type Total = FundingPeriodProps['totals'][number];
type Group = FundingPeriodProps['groups'][number];

const press = (): void => undefined;

// Every committee, person and amount here is invented.
const RECEIPT = {
  label: 'Filings · reports through Wednesday, September 30, 2026',
  accessibilityLabel: 'Filings · reports through Wednesday, September 30, 2026, for this row',
  onPress: press,
};
const REPORT = { label: 'Report a problem', onPress: press };

const RAISED = "Dana Fixture's campaign reported raising $1,250,000 in 2025-26.";
const INDIVIDUALS =
  'Individuals gave $700,000 in itemized contributions and $150,000 in unitemized contributions in 2025-26, as the campaign reported them.';
const OTHERS_HEADING =
  "Spending by others, for or against Dana Fixture. Not received by Dana Fixture's campaign.";

/** The ids of one state: the period's, and those built on it. */
function idOf(state: string, part: string): string {
  return `gallery.funding-period-${state}-${part}`;
}

function total(id: Total['id'], text: string, over: Partial<Total> = {}): Total {
  return {
    id,
    text,
    quiet: false,
    report: null,
    underReview: false,
    testID: null,
    reportTestID: null,
    ...over,
  };
}

/** Whose row a fixture's sentence is, and the amount it states: what the presenter reads from the row. */
function leadOf(line: string): Pick<MoneyRowProps, 'name' | 'figure'> {
  const through = /(?:earmarked .*through|earmarked through) (Fixture Committee [A-Z])/.exec(
    line,
  )?.[1];
  const own = /^(.+?)(?:, a super PAC,| gave| reported|: \$| \$)/.exec(line)?.[1] ?? null;
  const amount = /(?<!under )\$[\d,]*\d/.exec(line)?.[0];
  return {
    name: through ?? (own === 'Payments to people' ? null : own),
    figure:
      amount === undefined || own === 'Payments to people' ? null : { text: amount, share: null },
  };
}

/** The rows of a group with their bars, each against the largest amount among them. */
function withBars(rows: readonly MoneyRowProps[], weighed = rows): MoneyRowProps[] {
  const dollars = (each: MoneyRowProps): number =>
    Number((each.figure?.text ?? '0').replace(/[$,]/g, ''));
  const largest = Math.max(...weighed.map(dollars));
  const compared = weighed.filter((each) => each.figure !== null).length > 1;
  return rows.map((each) =>
    each.figure === null || !compared || !weighed.includes(each)
      ? each
      : { ...each, figure: { ...each.figure, share: dollars(each) / largest } },
  );
}

/** The campaign at a glance, with what stands behind it. */
function glanceOf(
  state: string,
  over: {
    label?: string;
    value?: string;
    lines?: readonly string[];
    beside?: CampaignTotalsProps['beside'];
    committees?: string | null;
    individuals?: string | null;
  } = {},
): CampaignTotalsProps {
  const fact = (id: string, label: string, value: string | null | undefined): MoneyFact[] =>
    value === undefined ? [] : [{ id, label, value, testID: idOf(state, `from-${id}`) }];
  const facts = [
    ...fact('committees', 'Committees', over.committees),
    ...fact('individuals', 'Named gifts', over.individuals),
  ];
  return {
    raised: { label: over.label ?? 'Raised, 2025-26', value: over.value ?? '$1,250,000' },
    beside: over.beside ?? [
      { id: 'spent', label: 'Spent', value: '$905,300', said: 'Spent: $905,300' },
      { id: 'cash', label: 'Cash on hand', value: '$344,700', said: 'Cash on hand: $344,700' },
    ],
    lines: [],
    day: 'From reports through Wed, Sep 30, 2026',
    detail: {
      groups: facts.length === 0 ? [] : [{ id: 'from', heading: 'Where it came from', facts }],
      lines: over.lines ?? [RAISED],
      sources: [],
      labels: { open: 'What is behind these amounts', close: 'Hide what is behind these amounts' },
    },
    testID: idOf(state, 'raised'),
  };
}

function row(
  state: string,
  group: string,
  index: number,
  line: string,
  sideLine: string | null = null,
  notes: readonly string[] = [],
): MoneyRowProps {
  return {
    ...leadOf(line),
    line,
    sideLine,
    notes,
    receipt: RECEIPT,
    underReview: false,
    focused: false,
    testID: idOf(state, `group-${group}-row-${String(index)}`),
  };
}

/** A row of a filed fact with no comparison: its receipt opens the filing, and a total has none. */
function filed(
  state: string,
  group: string,
  index: number,
  line: string,
  receipt = true,
): MoneyRowProps {
  return {
    ...row(state, group, index, line),
    receipt: receipt
      ? { label: 'Filings', accessibilityLabel: 'Filings, for this row', onPress: press }
      : null,
  };
}

function group(state: string, id: string, heading: Group['heading'], over: Partial<Group>): Group {
  return {
    id,
    heading,
    siteLink: null,
    noneLine: null,
    uncheckedLine: null,
    topicRows: null,
    showAll: null,
    more: null,
    partTestIDs: {
      showAll: idOf(state, `show-all-${id}`),
      showMore: idOf(state, `show-more-${id}`),
      showFewer: idOf(state, `show-fewer-${id}`),
      noneLine: idOf(state, 'ie-none'),
      noneReport: idOf(state, 'ie-none-report'),
      unchecked: idOf(state, 'ie-unchecked'),
      topicRows: idOf(state, `topic-rows-${id}`),
    },
    testID: idOf(state, `group-${id}`),
    ...over,
    // A payment is part of its purpose's total, which alone has a bar.
    rows: withBars(
      over.rows ?? [],
      over.parts === undefined
        ? over.rows
        : over.rows?.filter((_, index) => over.parts?.includes(index)),
    ),
  };
}

const CAMPAIGN_HEADING = { text: "Committees' own contributions to the campaign", sentence: false };
const EARMARKED_HEADING = {
  text: "Individuals' contributions earmarked through a committee",
  sentence: false,
};

/** The first rows of the campaign group, in the order they were sent: not by amount, not by name. */
function campaignRows(state: string, count: number): MoneyRowProps[] {
  const rows = [
    row(
      state,
      'campaign',
      0,
      'Fixture Committee C PAC gave $5,000 to Fixture for Congress in 2025-26, net of refunds and voided contributions.',
      'Fixture Committee C PAC is not a multicandidate committee, and may give a candidate $3,500 per election.',
    ),
    row(
      state,
      'campaign',
      1,
      'Fixture Committee A PAC gave $10,000 to Fixture for Congress in 2025-26, net of refunds and voided contributions.',
      'Fixture Committee A PAC is registered as a multicandidate committee, which may give a candidate $5,000 per election.',
    ),
    row(
      state,
      'campaign',
      2,
      'Fixture Committee B PAC gave $2,500 to Fixture for Congress in 2025-26, net of refunds and voided contributions.',
      'Fixture Committee B PAC is registered as a multicandidate committee, which may give a candidate $5,000 per election.',
    ),
    row(
      state,
      'campaign',
      3,
      'Fixture Committee E PAC gave under $1,000 to Fixture for Congress in 2025-26.',
    ),
    row(
      state,
      'campaign',
      4,
      'Fixture Committee D PAC gave under $1,000 to Fixture for Congress in 2025-26.',
    ),
  ];
  return rows.slice(0, count);
}

function campaignGroup(state: string, over: Partial<Group> = {}): Group {
  return group(state, 'campaign', CAMPAIGN_HEADING, {
    rows: campaignRows(state, 3),
    showAll: { label: 'Show all 147 rows', onPress: press },
    ...over,
  });
}

/** A campaign group with "Show all" open, at one point of its paging. */
function openGroup(
  state: string,
  status: NonNullable<Group['more']>['status'],
  rows: number,
): Group {
  return campaignGroup(state, {
    rows: campaignRows(state, rows),
    showAll: null,
    more: {
      status,
      moreLabel: 'Show more',
      fewerLabel: 'Show fewer',
      onMore: press,
      onFewer: press,
      onRetry: press,
    },
  });
}

const SUMMARY =
  "From Wednesday, January 1, 2025 to Wednesday, September 30, 2026, Dana Fixture's campaign reported $184,500 in contributions to the Fixture Disclosure Commission: 30% from organizations, 10% from party and caucus committees and 60% from individuals, by the categories the campaign filed. Organizational contributors of $1,000 or more, by reviewed donor name, in alphabetical order:";
const AS_FILED = total('stateAsFiled', 'Totals for this state are shown as filed.', {
  quiet: true,
});

function stateGroup(state: string, matched: boolean): Group {
  const host = matched ? 'ethics.example.org' : 'disclosure.example.org';
  const lines = [
    ROWS.stateRow.line,
    'Fixture Organization B $4,000 (5 contributions)',
    'Fixture Organization C $5,000 (6 contributions)',
  ];
  if (!matched) {
    lines.push(
      'Fixture Organization D $6,000 (7 contributions)',
      'Fixture Organization E reported spending $8,000 supporting Dana Fixture, Tuesday, July 1, 2025 to Wednesday, December 31, 2025. Independent spending is not a contribution to any candidate.',
    );
  }
  const notes = matched ? ROWS.matchedByName.notes : [];
  return group(
    state,
    'state',
    { text: 'Organizations, as filed with the state', sentence: false },
    {
      rows: lines.map((line, index) => row(state, 'state', index, line, null, notes)),
      siteLink: {
        label: 'See all on the state site',
        host,
        url: `https://${host}/search`,
        testID: idOf(state, 'state-see-all'),
      },
    },
  );
}

export const STATES = {
  covered: {
    glance: glanceOf('covered', { committees: '$180,000', individuals: '$850,000' }),
    totals: [total('individualsTotal', INDIVIDUALS)],
    coverageLine: null,
    groups: [
      campaignGroup('covered'),
      group('covered', 'earmarked', EARMARKED_HEADING, {
        rows: [
          row(
            'covered',
            'earmarked',
            0,
            "Individuals gave $48,000 to Fixture for Congress in 602 contributions earmarked for it through Fixture Committee F, 2025-26. Fixture Committee F passed them on. Federal rules count each one as the individual's contribution, not Fixture Committee F's (11 CFR 110.6). Shown as passed on: refunds the campaign later made to individuals are not subtracted.",
            'Among 2025-26 campaigns for the House that received $1,000 or more in contributions earmarked through Fixture Committee F, the median was $6,200.',
          ),
          row(
            'covered',
            'earmarked',
            1,
            'Individuals gave to Fixture for Congress in fewer than 5 contributions earmarked through Fixture Committee G, 2025-26. The amount is not shown for a group this small.',
          ),
        ],
      }),
      group(
        'covered',
        'others',
        { text: OTHERS_HEADING, sentence: true },
        {
          rows: [
            row(
              'covered',
              'others',
              0,
              'Fixture Committee H, a super PAC, reported spending $250,000 opposing Dana Fixture in the 2026 general election. Independent spending is not a contribution to any candidate.',
              'Fixture Committee H reported $1,200,000 of independent spending in 2025-26 through Wednesday, September 30, 2026, for or against 12 federal candidates, plus $80,000 in 24- and 48-hour notices since Thursday, October 1, 2026.',
              [
                "From Fixture Committee H's notices and the reports the FEC has itemized so far. Its latest reports are not itemized yet, so this may change.",
              ],
            ),
            row(
              'covered',
              'others',
              1,
              'Fixture Committee J, a super PAC, reported spending $90,000 supporting Dana Fixture in the 2026 general election. Independent spending is not a contribution to any candidate.',
              'Fixture Committee J reported $400,000 of independent spending in 2025-26 through Wednesday, September 30, 2026, for or against 7 federal candidates.',
            ),
          ],
        },
      ),
    ],
    testID: 'gallery.funding-period-covered',
  },
  notCovered: {
    totals: [],
    coverageLine: 'Funding for this office is not covered yet.',
    groups: [],
    testID: 'gallery.funding-period-not-covered',
  },
  // The lead line of committee money, then one quiet line for each kind, in the order sent.
  typeBreakdown: {
    glance: glanceOf('type-breakdown', { committees: '$180,000', individuals: null }),
    totals: [
      total(
        'typeBreakdown',
        "Of this, $180,000 came from committees in 2025-26. By the FEC's committee types, in rows the FEC has itemized:",
      ),
      total('typeBreakdownRow', 'party committees: $40,000', {
        quiet: true,
        testID: idOf('type-breakdown', 'type-breakdown-0'),
      }),
      total('typeBreakdownRow', 'corporate PACs: $95,000', {
        quiet: true,
        testID: idOf('type-breakdown', 'type-breakdown-1'),
      }),
      total('typeBreakdownRow', 'leadership PACs: $45,000', {
        quiet: true,
        testID: idOf('type-breakdown', 'type-breakdown-2'),
      }),
      total(
        'registrantTotal',
        'Committees registered with the FEC as lobbyist or registrant committees gave $30,000 to the campaign in 2025-26, in rows the FEC has itemized.',
        { quiet: true },
      ),
      total('individualsTotal', INDIVIDUALS),
    ],
    coverageLine: null,
    groups: [campaignGroup('type-breakdown', { showAll: null })],
    testID: 'gallery.funding-period-type-breakdown',
  },
  // A held "none" in the totals and a held "none" under the heading of spending by others.
  noneHeld: {
    glance: glanceOf('none-held'),
    totals: [
      total('noCommitteeMoney', 'Under review', { underReview: true }),
      total('individualsTotal', INDIVIDUALS),
    ],
    coverageLine: null,
    groups: [
      group(
        'none-held',
        'others',
        { text: OTHERS_HEADING, sentence: true },
        { noneLine: { text: 'Under review', report: null, underReview: true } },
      ),
    ],
    testID: 'gallery.funding-period-none-held',
  },
  // The short list with "Show all", and the one "none" a group may carry, with its report control.
  groupShort: {
    glance: glanceOf('group-short'),
    totals: [],
    coverageLine: null,
    groups: [
      campaignGroup('group-short'),
      group(
        'group-short',
        'others',
        { text: OTHERS_HEADING, sentence: true },
        {
          noneLine: {
            text: "No independent spending naming Dana Fixture appears in the FEC's processed data or its 24- and 48-hour notices through Wednesday, September 30, 2026. Reports the FEC has not yet processed are not included.",
            report: REPORT,
            underReview: false,
          },
        },
      ),
    ],
    testID: 'gallery.funding-period-group-short',
  },
  // "Show all" open: the pages so far, rows under the floor in their places, and more to load.
  groupAll: {
    glance: glanceOf('group-all'),
    totals: [],
    coverageLine: null,
    groups: [openGroup('group-all', 'idle', 5)],
    testID: 'gallery.funding-period-group-all',
  },
  groupLoadingMore: {
    glance: glanceOf('group-loading-more'),
    totals: [],
    coverageLine: null,
    groups: [openGroup('group-loading-more', 'loading', 3)],
    testID: 'gallery.funding-period-group-loading-more',
  },
  groupMoreFailed: {
    glance: glanceOf('group-more-failed'),
    totals: [],
    coverageLine: null,
    groups: [openGroup('group-more-failed', 'failed', 3)],
    testID: 'gallery.funding-period-group-more-failed',
  },
  // Committee money at zero, with its report control; spending by others that could not be checked.
  groupUnchecked: {
    glance: glanceOf('group-unchecked'),
    totals: [
      total('noCommitteeMoney', 'No committee money in 2025-26.', {
        report: REPORT,
        reportTestID: idOf('group-unchecked', 'no-committee-money-report'),
      }),
      total('individualsTotal', INDIVIDUALS),
    ],
    coverageLine: null,
    groups: [
      group(
        'group-unchecked',
        'others',
        { text: OTHERS_HEADING, sentence: true },
        { uncheckedLine: 'Spending by others for this period could not be checked yet.' },
      ),
    ],
    testID: 'gallery.funding-period-group-unchecked',
  },
  // Opened from a topic line: the named committees' rows, the note under them, and Show all.
  groupTopicRows: {
    glance: glanceOf('group-topic-rows'),
    totals: [],
    coverageLine: null,
    groups: [
      group('group-topic-rows', 'campaign', CAMPAIGN_HEADING, {
        rows: campaignRows('group-topic-rows', 2),
        topicRows: { note: 'Rows of the committees named on the topic line.' },
        showAll: { label: 'Show all 10', onPress: press },
      }),
    ],
    testID: 'gallery.funding-period-group-topic-rows',
  },
  stateScope: {
    glance: glanceOf('state-scope', {
      label: 'Contributions reported',
      value: '$184,500',
      lines: [SUMMARY],
      beside: [],
    }),
    totals: [],
    coverageLine: null,
    groups: [stateGroup('state-scope', false)],
    testID: 'gallery.funding-period-state-scope',
  },
  stateAsFiled: {
    glance: glanceOf('state-as-filed', {
      label: 'Contributions reported',
      value: '$184,500',
      lines: [SUMMARY],
      beside: [],
    }),
    totals: [AS_FILED],
    coverageLine: null,
    groups: [stateGroup('state-as-filed', true)],
    testID: 'gallery.funding-period-state-as-filed',
  },
  stateAsFiledNoSummary: {
    totals: [AS_FILED],
    coverageLine: null,
    groups: [stateGroup('state-as-filed-no-summary', true)],
    testID: 'gallery.funding-period-state-as-filed-no-summary',
  },
  bundled: {
    totals: [],
    coverageLine: null,
    groups: [
      group(
        'bundled',
        'bundled',
        { text: 'Reported on FEC Form 3L', sentence: false },
        {
          rows: [ROWS.bundled, ROWS.bundledPeople, ROWS.bundledPeopleSmall].map((item, index) => ({
            ...item,
            testID: idOf('bundled', `group-bundled-row-${String(index)}`),
          })),
        },
      ),
    ],
    testID: 'gallery.funding-period-bundled',
  },
  platformTotal: {
    glance: glanceOf('platform-total'),
    totals: [
      total('individualsTotal', INDIVIDUALS),
      total(
        'platformTotal',
        "Donors' contributions passed on through Fixture Pay Platform, a payment platform, as the campaign reported them: $48,150 in 2025-26.",
      ),
    ],
    coverageLine: null,
    groups: [
      campaignGroup('platform-total', { rows: campaignRows('platform-total', 2), showAll: null }),
    ],
    testID: 'gallery.funding-period-platform-total',
  },
  // How the campaign spent, as filed: each purpose's subtotal begins its payments, with room over
  // it in place of a rule, and the people paid stand last as one total with no name.
  spending: {
    glance: glanceOf('spending'),
    totals: [],
    coverageLine: null,
    groups: [
      group(
        'spending',
        'spending',
        { text: 'How the campaign spent, as filed', sentence: false },
        {
          rows: [
            filed('spending', 'spending', 0, 'Advertising: $15,620 in total.', false),
            filed(
              'spending',
              'spending',
              1,
              'Fixture Media Group: $12,500 for Advertising, Monday, September 14, 2026.',
            ),
            filed(
              'spending',
              'spending',
              2,
              'Fixture Print Shop: $3,120 for Advertising, Sunday, August 30, 2026.',
            ),
            filed('spending', 'spending', 3, 'Staff, salaries and overhead: $960 in total.', false),
            filed(
              'spending',
              'spending',
              4,
              'Fixture Office Leasing: $960 for Staff, salaries and overhead, Tuesday, September 1, 2026.',
            ),
            filed('spending', 'spending', 5, 'Payments to people: $18,400.', false),
          ],
          parts: [0, 3, 5],
        },
      ),
    ],
    testID: 'gallery.funding-period-spending',
  },
  // The largest and the smallest amounts beside each other, under the longest name, and one of the
  // two sources not known.
  extremes: {
    glance: glanceOf('extremes', {
      value: '$1,250,000,000',
      lines: ["Dana Fixture's campaign reported raising $1,250,000,000 in 2025-26."],
      committees: '$180,000,000',
      individuals: null,
    }),
    totals: [],
    coverageLine: null,
    groups: [
      group('extremes', 'campaign', CAMPAIGN_HEADING, {
        rows: [
          ROWS.long.line.replace('$12,345,678', '$164,900,000'),
          'Fixture Committee A PAC gave $1 to Fixture for Congress in 2025-26, net of refunds and voided contributions.',
          'Fixture Committee B PAC gave $15,099,999 to Fixture for Congress in 2025-26, net of refunds and voided contributions.',
          'Fixture Committee D PAC gave under $1,000 to Fixture for Congress in 2025-26.',
        ].map((line, index) => row('extremes', 'campaign', index, line)),
      }),
    ],
    testID: 'gallery.funding-period-extremes',
  },
  // A period that is not covered still draws the group that belongs to the scope.
  scopeGroup: {
    totals: [],
    coverageLine: 'Funding for this office is not covered yet.',
    groups: [],
    scopeGroups: [
      group(
        'scope-group',
        'lobbying',
        { text: 'Reported by lobbyists to Washington State', sentence: false },
        {
          rows: [
            filed(
              'scope-group',
              'lobbying',
              0,
              'Fixture Growers Council reported spending $480 related to Dana Fixture in 2025.',
            ),
            filed(
              'scope-group',
              'lobbying',
              1,
              'Fixture Utility Company reported spending related to Dana Fixture in 2025.',
            ),
          ],
        },
      ),
    ],
    testID: 'gallery.funding-period-scope-group',
  },
} satisfies Readonly<Record<string, FundingPeriodProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
