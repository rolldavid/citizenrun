import type { IssueId, RecordCoverage, Rubric, TopicMoneyList } from '@citizenrun/shared';
import { STATE_CODES } from '@citizenrun/shared';
import type { FilerStatus, MoneyMethod, MoneyPlace } from '@citizenrun/shared/api';
import {
  MEDIAN_MIN_CAMPAIGNS,
  ROW_FLOOR_CENTS,
  SHORT_LIST_DIRECT_MAX,
  SHORT_LIST_DIRECT_MIN_CENTS,
  SHORT_LIST_SPENDING_MIN_CENTS,
  SMALL_GROUP_MIN,
  TYPE_BREAKDOWN_MIN_BP,
  topicLinkKey,
} from '@citizenrun/shared/funding';
import {
  CATEGORY_MIN,
  CLAIM_RULE_VERSION,
  COMPLETENESS_MIN_BP,
  CONTESTED_MIN_SHARE_BP,
  DIRECTION_LINE_MIN,
  RUBRIC_PHRASE_MAX,
  SMALLEST_PASSING,
  WILSON_Z,
  itemUrl,
  line,
  reasonsFor,
} from '@citizenrun/shared/record';

import { publicPageVisitor, reportFlowStates } from '@/features/record/fixtures';
import type { RecordReportFlow } from '@/features/record';
import { noop } from '@/lib/view-models/__fixtures__/common';

import type { HowWeCountViewModel, TopicListItem, TopicListState } from './how-we-count.types';

type Ready = Extract<HowWeCountViewModel, { status: 'ready' }>;

const STATUSES: readonly FilerStatus[] = [
  'reconciled',
  'complete',
  'lagging',
  'over_itemised',
  'no_report',
  'not_yet_due',
  'unreconciled',
  'held',
  'partial',
];

const LINE23_COUNTS = [412, 96, 38, 11, 27, 64, 7, 5, 9];
const SPENDING_COUNTS = [138, 41, 17, 6, 12, 23, 5, 5, 19];

function notShownItem(name: string, key: string, differenceBp: number | null) {
  return {
    cycle: 2026,
    committee: { key, name },
    differenceBp,
    line: line('money.not_shown_item', { committee: name, differenceBp }),
  };
}

/** The states whose campaign money the fixture has not loaded. */
const STATES_WITHOUT = new Set(
  'AL AK DE FL IL IN ME MS MO MT NE NV NH NM OH OK OR RI SD TN'.split(' '),
);
const TERRITORIES = new Set(['PR', 'GU', 'VI', 'AS', 'MP']);

function placeItem(
  over: Partial<MoneyPlace> & Pick<MoneyPlace, 'scope' | 'level' | 'status'>,
): MoneyPlace {
  const loaded = over.status === 'loaded';
  return {
    name: null,
    system: null,
    cycles: loaded ? [2026, 2024, 2022] : [],
    through: loaded ? '2026-10-15' : null,
    checkedAt: loaded ? '2026-11-20T09:00:00.000Z' : null,
    linked: loaded ? true : null,
    siteUrl: `https://${over.scope.toLowerCase()}.example.org/campaign-money`,
    ...over,
  };
}

/** Every place as the API sends them: federal, the 50 states and DC, then two local places. */
const PLACES: MoneyPlace[] = [
  placeItem({ scope: 'federal', level: 'federal', status: 'loaded', cycles: [2026, 2024] }),
  ...STATE_CODES.filter((code) => !TERRITORIES.has(code)).map((code) =>
    placeItem({
      scope: code,
      level: 'state',
      status: code === 'NC' ? 'not_shown' : STATES_WITHOUT.has(code) ? 'not_known' : 'loaded',
      // One place where the reports are loaded and nobody is linked to them, with no last day.
      ...(code === 'AR' ? { linked: false, through: null } : {}),
    }),
  ),
  placeItem({
    scope: 'CA-SF',
    level: 'local',
    status: 'loaded',
    system: 'Fixture City Ethics Commission',
    cycles: [2024],
  }),
  placeItem({
    scope: 'TX-DAL',
    level: 'local',
    status: 'loaded',
    system: 'Fixture City Open Data Office',
    cycles: [2023],
    linked: false,
  }),
];

const GROUP_NAMES = ['Farming', 'Mining', 'Construction', 'Insurance', 'Health care', 'Education'];

const DONOR_CATEGORIES: NonNullable<MoneyMethod['donorCategories']> = {
  schemeVersion: 'fixture-1',
  categories: [
    ...Array.from({ length: 21 }, (_each, index) => ({
      code: `naics-${String(index + 11)}`,
      kind: 'industry' as const,
      name: `Fixture industry ${String(index + 1)}: ${GROUP_NAMES[index % GROUP_NAMES.length] ?? ''}`,
      basisCode: String(index + 11),
      basisUrl: 'https://industry-codes.example.org/',
    })),
    {
      code: 'ig-labor',
      kind: 'interest_group',
      name: 'Fixture labor unions',
      basisCode: 'L',
      basisUrl: 'https://committee-codes.example.org/',
    },
    {
      code: 'st-retired',
      kind: 'status',
      name: 'Fixture retired',
      basisCode: 'occupation',
      basisUrl: 'https://committee-codes.example.org/',
    },
  ],
  split: [2026, 2024].flatMap((cycle) => [
    {
      scope: 'federal',
      cycle,
      givers: 'individuals' as const,
      ruleBp: cycle === 2024 ? 6_150 : 5_900,
      modelBp: 950,
      reviewBp: 0,
      filedCodeBp: 0,
      notClassifiedBp: cycle === 2024 ? 2_900 : 3_150,
    },
    {
      scope: 'federal',
      cycle,
      givers: 'committees' as const,
      ruleBp: 0,
      modelBp: 0,
      reviewBp: 640,
      filedCodeBp: 7_810,
      notClassifiedBp: 1_550,
    },
  ]),
};

const MONEY: MoneyMethod = {
  ruleM: {
    directCents: 50_000_000,
    independentCents: 100_000_000,
    earmarkedCents: 100_000_000,
    cycles: [2024, 2026],
  },
  thresholds: {
    rowFloorCents: ROW_FLOOR_CENTS,
    smallGroup: SMALL_GROUP_MIN,
    medianMinCampaigns: MEDIAN_MIN_CAMPAIGNS,
    shortListDirectMinCents: SHORT_LIST_DIRECT_MIN_CENTS,
    shortListDirectMax: SHORT_LIST_DIRECT_MAX,
    shortListSpendingMinCents: SHORT_LIST_SPENDING_MIN_CENTS,
    typeBreakdownMinBp: TYPE_BREAKDOWN_MIN_BP,
  },
  places: PLACES,
  platforms: [
    {
      key: 'fec:C00000101',
      name: 'Fixture Platform A',
      basis: 'Registered with the FEC as a conduit that passes on earmarked contributions.',
    },
    {
      key: 'fec:C00000102',
      name: 'Fixture Platform B',
      basis: 'Reports every contribution it passes on as earmarked for a named campaign.',
    },
  ],
  filersByStatus: STATUSES.flatMap((status, index) => [
    { cycle: 2026, line: 'line23' as const, status, count: LINE23_COUNTS[index] ?? 5 },
    { cycle: 2026, line: 'spending' as const, status, count: SPENDING_COUNTS[index] ?? 5 },
  ]),
  notShown: [
    notShownItem('Fixture Committee A PAC', 'fec:C00000001', 1240),
    notShownItem('Fixture Committee B Fund', 'fec:C00000002', 310),
    notShownItem('Fixture Committee C Action Fund', 'fec:C00000003', null),
  ],
  topics: null,
  loaded: { version: '2026-11-20.1', loadedAt: '2026-11-20T09:00:00.000Z' },
  donorCategories: DONOR_CATEGORIES,
};

const ALL_UNKNOWN: MoneyMethod = {
  ...MONEY,
  filersByStatus: [],
  places: PLACES.filter((place) => place.level === 'state').map((place) =>
    placeItem({ scope: place.scope, level: 'state', status: 'not_known' }),
  ),
  platforms: [],
  notShown: [],
  loaded: null,
  donorCategories: null,
};

/** Every list longer than its first rows, and four periods to choose from. */
const LONG_MONEY: MoneyMethod = {
  ...MONEY,
  filersByStatus: [2026, 2024, 2022, 2020].flatMap((cycle) =>
    MONEY.filersByStatus.map((row) => ({ ...row, cycle, count: row.count + 2026 - cycle })),
  ),
  notShown: [2026, 2024].flatMap((cycle) =>
    Array.from({ length: 23 }, (_each, index) => ({
      ...notShownItem(
        `Fixture Committee ${String(cycle)}-${String(index + 1)}`,
        `fec:C${String(cycle)}${String(index).padStart(4, '0')}`,
        310 + index,
      ),
      cycle,
    })),
  ),
};

// The record part and the topic lists. Every name is invented; counts are 5 or more.

const TOPIC_A: IssueId = 'climate';
const TOPIC_B: IssueId = 'healthcare';
const TOPIC_A_NAME = 'Fixture Topic A';
const TOPIC_B_NAME = 'Fixture Topic B';

/** Fixture words up to an exact length, for the long-text states. */
function textOf(length: number, words: string): string {
  let text = words;
  while (text.length < length) {
    text += ` ${words}`;
  }
  return text.slice(0, length).replace(/\s$/, 's');
}

type MoneyTopic = NonNullable<MoneyMethod['topics']>[number];

const MONEY_TOPIC_A: MoneyTopic = {
  issueId: TOPIC_A,
  topicName: TOPIC_A_NAME,
  subject: 'Fixture subject A: committees whose stated purpose is fixture program A.',
  scanTerms: ['fixture term one', 'fixture term two', 'fixture term three'],
  exclusions: ['fixture exclusion one', 'fixture exclusion two'],
  queued: 7,
  listed: 12,
  rejected: 9,
  equalTreatment: {
    committeesListed: 12,
    peopleNamedByParty: [
      { party: 'Democratic', count: 31 },
      { party: 'Republican', count: 18 },
    ],
  },
};

const MONEY_TOPIC_B: MoneyTopic = {
  issueId: TOPIC_B,
  topicName: TOPIC_B_NAME,
  subject: 'Fixture subject B: committees whose stated purpose is fixture program B.',
  scanTerms: ['fixture term four', 'fixture term five'],
  exclusions: ['fixture exclusion three'],
  queued: 5,
  listed: 0,
  rejected: 6,
  equalTreatment: { committeesListed: 0, peopleNamedByParty: [] },
};

const MONEY_TOPICS: NonNullable<MoneyMethod['topics']> = [MONEY_TOPIC_A, MONEY_TOPIC_B];

const MONEY_WITH_TOPICS: MoneyMethod = { ...MONEY, topics: MONEY_TOPICS };

function family(
  issue: string,
  letter: string,
  sort: number,
  country: string | null,
): Rubric['issues'][number]['families'][number] {
  return {
    familyId: `${issue}.fixture-outcome-${letter}`,
    outcomeName: `Fixture outcome ${letter.toUpperCase()}`,
    effectPhrase: `expand fixture program ${letter.toUpperCase()}`,
    reversePhrase: `end fixture program ${letter.toUpperCase()}`,
    exclusions: [`Fixture exclusion for ${letter.toUpperCase()}`],
    country,
    sort,
  };
}

const RUBRIC: Rubric = {
  ruleVersion: CLAIM_RULE_VERSION,
  thresholds: {
    directionLineMin: DIRECTION_LINE_MIN,
    categoryMin: CATEGORY_MIN,
    contestedShareBp: CONTESTED_MIN_SHARE_BP,
    lopsidedBelowBp: CONTESTED_MIN_SHARE_BP,
    completenessBp: COMPLETENESS_MIN_BP,
    wilsonZ: WILSON_Z,
    // The twelve rows the page prints: 5 to 15 counted votes, and 20.
    smallestPassing: SMALLEST_PASSING.filter((row) => row.of <= 15 || row.of === 20).map((row) => ({
      of: row.of,
      for: row.for,
    })),
  },
  issues: [
    {
      issueId: TOPIC_A,
      topicName: TOPIC_A_NAME,
      version: 'v3',
      families: [family(TOPIC_A, 'a1', 1, null), family(TOPIC_A, 'a2', 2, 'ZZ')],
    },
    {
      issueId: TOPIC_B,
      topicName: TOPIC_B_NAME,
      version: 'v2',
      families: [family(TOPIC_B, 'b1', 1, null), family(TOPIC_B, 'b2', 2, null)],
    },
  ],
  motionRules: [
    {
      bodyKey: 'us-house',
      bodyName: 'Fixture House',
      version: 'm1',
      kinds: [
        {
          kind: 'passage',
          examples: ['On passage', 'On agreeing to the fixture resolution'],
          yesRelation: 'for_measure',
          counted: 'counted',
        },
        {
          kind: 'fast_track',
          examples: ['On motion to suspend the rules and pass'],
          yesRelation: 'for_measure',
          counted: 'counted_fast_track',
        },
        {
          kind: 'killing',
          examples: ['On motion to table the fixture measure'],
          yesRelation: 'stopped_measure',
          counted: 'listed',
        },
        {
          kind: 'procedure',
          examples: ['On ordering the previous question'],
          yesRelation: 'none',
          counted: 'not_listed',
        },
        {
          kind: 'nomination',
          examples: ['On the fixture nomination'],
          yesRelation: 'none',
          counted: 'out_of_scope',
        },
      ],
    },
  ],
  modelUse: { labelPasses: 2, stateScreen: true, ownWords: true },
};

const COVERAGE: RecordCoverage = {
  bodies: [
    {
      bodyKey: 'us-house',
      name: 'Fixture House',
      tier: 'congress',
      scope: 'US',
      coverage: 'votes',
      stage: 'directed',
      asOf: '2027-03-12',
      minutesUrl: null,
      reason: null,
      composition: {
        counted: 48,
        rBackedDOpposed: 17,
        dBackedROpposed: 14,
        both: 11,
        proceduralOnly: 6,
        sinceYear: 2025,
      },
      asymmetry: {
        asOf: '2027-03-10',
        byMajority: [
          { majority: 'republican', labels: 40, errors: 6, upheldDisputes: 5 },
          { majority: 'democratic', labels: 37, errors: 5, upheldDisputes: 5 },
          { majority: 'both', labels: 22, errors: 5, upheldDisputes: 5 },
          { majority: 'neither', labels: 9, errors: 5, upheldDisputes: 5 },
        ],
      },
    },
    {
      bodyKey: 'us-senate',
      name: 'Fixture Senate',
      tier: 'congress',
      scope: 'US',
      coverage: 'votes',
      stage: 'listed',
      asOf: '2027-03-11',
      minutesUrl: null,
      reason: null,
      composition: null,
      asymmetry: null,
    },
    {
      bodyKey: 'zz-house',
      name: 'Fixture State House',
      tier: 'state',
      scope: 'ZZ',
      coverage: 'no_vote_data',
      stage: 'off',
      asOf: '2027-03-09',
      minutesUrl: null,
      reason: 'The fixture chamber publishes no roll calls yet.',
      composition: null,
      asymmetry: null,
    },
  ],
};

const ALL_UNKNOWN_RUBRIC: Rubric = {
  ...RUBRIC,
  issues: RUBRIC.issues.map((issue) => ({
    ...issue,
    families: issue.families.map((each) => ({ ...each, country: null })),
  })),
};

const ALL_UNKNOWN_COVERAGE: RecordCoverage = {
  bodies: COVERAGE.bodies.map((body) => ({
    ...body,
    asOf: null,
    reason: null,
    minutesUrl: null,
    composition: null,
    asymmetry: null,
  })),
};

/** A committee of a topic's list, as E-FND-05 sends it. */
function listItem(input: {
  n: number;
  name: string;
  line: TopicListItem['line'];
  basis: TopicListItem['basis'];
  reviewedOn: string;
  underReview?: boolean;
}): TopicListItem {
  const fecId = `C9999990${String(input.n)}`;
  const targetKey = topicLinkKey({ entityKey: `fec:${fecId}`, issueId: TOPIC_A });
  return {
    key: `fec:${fecId}`,
    fecId,
    name: input.name,
    basis: input.basis,
    line: input.line,
    reviewedOn: input.reviewedOn,
    underReview: input.underReview ?? false,
    itemUrl: itemUrl({
      targetType: 'entity_topic_link',
      targetKey,
      personSlug: null,
      committeeFecId: fecId,
      issueId: TOPIC_A,
    }),
    reportTarget: { targetType: 'entity_topic_link', targetKey },
  };
}

const ITEM_NAME = listItem({
  n: 1,
  name: 'Fixture Committee A PAC',
  basis: 'name',
  line: line('money.basis_name', { term: 'fixture term one' }),
  reviewedOn: '2027-03-02',
});
const ITEM_OWN_STATEMENT = listItem({
  n: 2,
  name: 'Fixture Committee B Fund',
  basis: 'own_statement',
  line: line('money.basis_own_statement', {
    quote: 'a committee that supports fixture program A in every fixture election',
    site: 'fixture-committee-b.example',
    readOn: '2027-03-01',
  }),
  reviewedOn: '2027-03-03',
});
const ITEM_CONNECTED_ORG = listItem({
  n: 3,
  name: 'Fixture Committee C Action Fund',
  basis: 'connected_org_statement',
  line: line('money.basis_connected_org', {
    organization: 'Fixture Civic Alliance',
    quote: 'we work for fixture program A',
    site: 'fixture-civic-alliance.example',
    readOn: '2027-03-01',
  }),
  reviewedOn: '2027-03-04',
});
const ITEM_HELD = listItem({
  n: 4,
  name: 'Fixture Committee D Council',
  basis: 'name',
  line: line('money.basis_name', { term: 'fixture term two' }),
  reviewedOn: '2027-03-05',
  underReview: true,
});
const ITEM_NAME_TWO = listItem({
  n: 5,
  name: 'Fixture Committee E Project',
  basis: 'name',
  line: line('money.basis_name', { term: 'fixture term three' }),
  reviewedOn: '2027-03-06',
});

// Each basis kind and one held placement, in FEC id order.
const LIST_ITEMS: readonly TopicListItem[] = [
  ITEM_NAME,
  ITEM_OWN_STATEMENT,
  ITEM_CONNECTED_ORG,
  ITEM_HELD,
  ITEM_NAME_TWO,
];

const TOPIC_A_LIST: TopicMoneyList = {
  issueId: TOPIC_A,
  topicName: TOPIC_A_NAME,
  subject: MONEY_TOPIC_A.subject,
  scanTerms: MONEY_TOPIC_A.scanTerms,
  exclusions: MONEY_TOPIC_A.exclusions,
  counts: { queued: 7, listed: 12, rejected: 9 },
  live: true,
  items: [...LIST_ITEMS],
  nextCursor: 'fixture-cursor-2',
};

function topicList(
  list: TopicMoneyList | null,
  status: TopicListState['status'],
): Readonly<Record<string, TopicListState>> {
  return { [TOPIC_A]: { list, status, onMore: noop } };
}

function basisOn(item: TopicListItem): Ready['data']['basis'] {
  return { item, issueId: TOPIC_A, onOpen: noop, onClose: noop };
}

const TOPIC_REPORT: RecordReportFlow = {
  ...reportFlowStates.reportIdleSignedIn,
  target: {
    targetType: 'entity_topic_link',
    targetKey: ITEM_OWN_STATEMENT.reportTarget.targetKey,
    subject: ITEM_OWN_STATEMENT.name,
  },
  reasons: reasonsFor('entity_topic_link'),
};

const LONG_PHRASE = textOf(RUBRIC_PHRASE_MAX, 'fixture long phrase words');
const LONG_RUBRIC: Rubric = {
  ...RUBRIC,
  issues: RUBRIC.issues.map((issue) => ({
    ...issue,
    families: issue.families.map((each) => ({
      ...each,
      outcomeName: textOf(RUBRIC_PHRASE_MAX, 'Fixture long outcome name'),
      effectPhrase: LONG_PHRASE,
      reversePhrase: LONG_PHRASE,
    })),
  })),
};
const LONG_BODY_NAME = textOf(90, 'Fixture Long Chamber Name');
const LONG_COVERAGE: RecordCoverage = {
  bodies: COVERAGE.bodies.map((body) => ({ ...body, name: LONG_BODY_NAME })),
};
const LONG_QUOTE_ITEM = listItem({
  n: 6,
  name: 'Fixture Committee F Long Statement Fund',
  basis: 'own_statement',
  line: line('money.basis_own_statement', {
    quote: textOf(300, 'a fixture committee description that runs to the longest quote allowed'),
    site: 'fixture-committee-f.example',
    readOn: '2027-03-01',
  }),
  reviewedOn: '2027-03-07',
});

const FULL_PARTS: Partial<Ready['data']> = {
  rubric: { status: 'ready', data: RUBRIC, refreshing: false, stale: false },
  coverage: { status: 'ready', data: COVERAGE, refreshing: false, stale: false },
};

function readyWith(money: MoneyMethod, data: Partial<Ready['data']> = {}, stale = false): Ready {
  return {
    status: 'ready',
    data: {
      money: { status: 'ready', data: money, refreshing: false, stale },
      rubric: null,
      coverage: null,
      topicLists: {},
      onOpenTopic: noop,
      committeeHref: (fecId) => `/committees/${fecId}`,
      correctionsHref: '/corrections',
      supportHref: 'https://example.test/support',
      anchor: null,
      basis: { item: null, issueId: null, onOpen: noop, onClose: noop },
      report: reportFlowStates.reportIdleSignedIn,
      publicPage: null,
      onRefresh: noop,
      ...data,
    },
    refreshing: false,
    stale,
  };
}

export const howWeCountLoading = { status: 'loading' } satisfies HowWeCountViewModel;

export const howWeCountMoney = readyWith(MONEY);

export const howWeCountNotShownEmpty = readyWith({ ...MONEY, notShown: [] });

// Opened at a topic's anchor: that topic's list is open.
export const howWeCountAnchor = readyWith(MONEY_WITH_TOPICS, {
  ...FULL_PARTS,
  topicLists: topicList(TOPIC_A_LIST, 'ready'),
  anchor: `topic-${TOPIC_A}`,
});

export const howWeCountNotFound = { status: 'notFound' } satisfies HowWeCountViewModel;

export const howWeCountLoggedOut = readyWith(MONEY, { publicPage: publicPageVisitor });

export const howWeCountAllUnknown = readyWith(ALL_UNKNOWN, {
  rubric: { status: 'ready', data: ALL_UNKNOWN_RUBRIC, refreshing: false, stale: false },
  coverage: { status: 'ready', data: ALL_UNKNOWN_COVERAGE, refreshing: false, stale: false },
});

export const howWeCountError = {
  status: 'error',
  code: 'unavailable',
  onRetry: noop,
} satisfies HowWeCountViewModel;

export const howWeCountOffline = { status: 'offline', onRetry: noop } satisfies HowWeCountViewModel;

export const howWeCountStale = readyWith(MONEY, {}, true);

// The topic lists and the record part.

export const howWeCountFull = readyWith(MONEY_WITH_TOPICS, FULL_PARTS);

export const howWeCountLongLists = readyWith(LONG_MONEY);

export const howWeCountMoneyOnly = readyWith({ ...MONEY, topics: null });

export const howWeCountRecordOnly = readyWith(MONEY, { ...FULL_PARTS, money: null });

export const howWeCountTopicsNotPublished = readyWith({ ...MONEY, topics: null }, FULL_PARTS);

export const howWeCountTopicOpen = readyWith(MONEY_WITH_TOPICS, {
  ...FULL_PARTS,
  topicLists: topicList(TOPIC_A_LIST, 'ready'),
  basis: basisOn(ITEM_OWN_STATEMENT),
});

export const howWeCountTopicLoading = readyWith(MONEY_WITH_TOPICS, {
  ...FULL_PARTS,
  topicLists: topicList(null, 'loading'),
});

export const howWeCountTopicMoreFailed = readyWith(MONEY_WITH_TOPICS, {
  ...FULL_PARTS,
  topicLists: topicList(TOPIC_A_LIST, 'moreFailed'),
});

export const howWeCountBasisUnderReview = readyWith(MONEY_WITH_TOPICS, {
  ...FULL_PARTS,
  topicLists: topicList(TOPIC_A_LIST, 'ready'),
  basis: basisOn(ITEM_HELD),
});

export const howWeCountRecordPartLoading = readyWith(MONEY_WITH_TOPICS, {
  rubric: { status: 'loading' },
  coverage: { status: 'loading' },
});

export const howWeCountRecordPartError = readyWith(MONEY_WITH_TOPICS, {
  rubric: { status: 'error', code: 'internal', onRetry: noop },
  coverage: { status: 'ready', data: COVERAGE, refreshing: false, stale: false },
});

export const howWeCountRecordEmpty = readyWith(MONEY_WITH_TOPICS, {
  rubric: {
    status: 'ready',
    data: { ...RUBRIC, issues: [], motionRules: [] },
    refreshing: false,
    stale: false,
  },
  coverage: { status: 'ready', data: { bodies: [] }, refreshing: false, stale: false },
});

export const howWeCountLongPhrases = readyWith(MONEY_WITH_TOPICS, {
  rubric: { status: 'ready', data: LONG_RUBRIC, refreshing: false, stale: false },
  coverage: { status: 'ready', data: LONG_COVERAGE, refreshing: false, stale: false },
  topicLists: topicList({ ...TOPIC_A_LIST, items: [LONG_QUOTE_ITEM], nextCursor: null }, 'end'),
  basis: basisOn(LONG_QUOTE_ITEM),
});

// Drawn at 130% text by its route entry.
export const howWeCountTextScale = readyWith(MONEY_WITH_TOPICS, FULL_PARTS);

export const howWeCountReportOpen = readyWith(MONEY_WITH_TOPICS, {
  ...FULL_PARTS,
  topicLists: topicList(TOPIC_A_LIST, 'ready'),
  report: TOPIC_REPORT,
});
