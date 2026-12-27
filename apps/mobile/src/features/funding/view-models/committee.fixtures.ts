import type { CommitteeDetail, IssueId } from '@citizenrun/shared';
import { entityLinkKey, topicLinkKey } from '@citizenrun/shared/funding';
import { itemUrl, line } from '@citizenrun/shared/record';

import { publicPageVisitor, reportFlowStates } from '@/features/record/fixtures';
import { noop } from '@/lib/view-models/__fixtures__/common';

import { topicListHref } from './committee.build';
import type { CommitteeReadyData, CommitteeViewModel } from './committee.types';
import {
  COMMITTEE_A,
  COMMITTEE_B,
  COMMITTEE_C,
  FIXTURE_THROUGH,
  SHARE_MENU_CLOSED,
  committeeDetail,
  committeeLink,
  moneySources,
} from './money-fixture-builders';

// SCR-committees-id's states. Every committee and organization is invented, and no fixture names a
// person.

/** A group fact's report target and link, as the server sends them. */
function factTarget(linkType: 'funded_by' | 'own_words', toKey: string, cycle: number | null) {
  const targetKey = entityLinkKey({
    fromEntityKey: `fec:${COMMITTEE_C.fecId}`,
    linkType,
    toKey,
    cycle,
  });
  return {
    reportTarget: { targetType: 'entity_link' as const, targetKey },
    itemUrl: itemUrl({
      targetType: 'entity_link',
      targetKey,
      personSlug: null,
      committeeFecId: COMMITTEE_C.fecId,
    }),
  };
}

/** A rule-M PAC: registration, totals, filing status, links and one change. */
const RULE_M_PAC: CommitteeDetail = committeeDetail({
  reported: [
    {
      cycle: 2026,
      line23Cents: 184_500_000,
      line23Through: FIXTURE_THROUGH,
      ieCents: null,
      ieThrough: null,
    },
    {
      cycle: 2024,
      line23Cents: 212_000_000,
      line23Through: '2024-12-31',
      ieCents: null,
      ieThrough: null,
    },
  ],
  shownTotals: [
    { cycle: 2026, channel: 'direct', amountCents: 61_000_000, rows: 58 },
    { cycle: 2024, channel: 'direct', amountCents: 74_500_000, rows: 66 },
  ],
  reach: [
    { cycle: 2026, channel: 'direct', house: 41, senate: 9 },
    { cycle: 2024, channel: 'direct', house: 47, senate: 11 },
  ],
  filers: [
    {
      cycle: 2026,
      line23Status: 'lagging',
      spendStatus: null,
      filerAsOf: line('money.filer_asof_lagging', {
        oCents: 152_000_000,
        sCents: 184_500_000,
        committee: COMMITTEE_A.name,
        cycle: 2026,
        through: FIXTURE_THROUGH,
      }),
      notShown: false,
    },
    {
      cycle: 2024,
      line23Status: 'complete',
      spendStatus: null,
      filerAsOf: line('money.filer_asof_complete', {
        sCents: 212_000_000,
        committee: COMMITTEE_A.name,
        cycle: 2024,
        through: '2024-12-31',
      }),
      notShown: false,
    },
  ],
  links: [committeeLink(COMMITTEE_A), committeeLink(COMMITTEE_A)],
  changes: [
    {
      id: '01890000-0000-7000-8000-0000000000d1',
      kind: 'label_change',
      date: '2026-11-18',
      targetType: 'entity_platform',
      subject: {
        kind: 'committee',
        key: `fec:${COMMITTEE_A.fecId}`,
        name: COMMITTEE_A.name,
        href: `/committees/${COMMITTEE_A.fecId}`,
      },
      line: line('record.label_changed', {
        date: '2026-11-18',
        reason: 'source_correction',
        oldForm: 'platform',
        oldTopic: null,
        oldRubricPhrase: null,
        oldName: null,
        newForm: 'notPlatform',
        newTopic: null,
        newRubricPhrase: null,
        newName: null,
      }),
    },
  ],
});

const FACT_FUNDED = {
  line: line('money.funded', {
    committee: COMMITTEE_C.name,
    amountCents: 1_330_000_000,
    funder: COMMITTEE_B.name,
    cycle: 2026,
    shareBp: 2660,
  }),
  ...factTarget('funded_by', `fec:${COMMITTEE_B.fecId}`, 2026),
};

const FACT_OWN_WORDS = {
  line: line('money.own_words', {
    organization: 'Fixture Civic Alliance',
    committee: COMMITTEE_C.name,
    quote: 'an independent committee that supports candidates who share our goals',
    site: 'fixture-civic-alliance.example',
    readOn: '2026-10-15',
  }),
  ...factTarget('own_words', 'org:fixture-civic-alliance', null),
};

const FACT_RECEIPTS_MIX = {
  line: line('money.receipts_mix', {
    committee: COMMITTEE_C.name,
    receiptsCents: 5_000_000_000,
    cycle: 2026,
    individualsBp: 3120,
    organizationsBp: 6880,
  }),
  reportTarget: null,
  itemUrl: null,
};

/** A super PAC with a funder and its own words, and transfers to two committees. */
const SUPER_PAC: CommitteeDetail = committeeDetail({
  key: `fec:${COMMITTEE_C.fecId}`,
  fecId: COMMITTEE_C.fecId,
  name: COMMITTEE_C.name,
  nameAsFiled: COMMITTEE_C.name,
  fecKind: {
    committeeType: 'O',
    designation: 'U',
    organisationType: null,
    isLobbyistRegistrant: false,
    isMulticandidate: false,
  },
  connectedOrganisation: null,
  reportTarget: { targetType: 'entity_platform', targetKey: `fec:${COMMITTEE_C.fecId}` },
  facts: [FACT_FUNDED, FACT_OWN_WORDS, FACT_RECEIPTS_MIX],
  reported: [
    {
      cycle: 2026,
      line23Cents: 0,
      line23Through: FIXTURE_THROUGH,
      ieCents: 3_870_000_000,
      ieThrough: FIXTURE_THROUGH,
    },
  ],
  shownTotals: [
    { cycle: 2026, channel: 'ie_support', amountCents: 1_420_000_000, rows: 37 },
    { cycle: 2026, channel: 'ie_oppose', amountCents: 2_450_000_000, rows: 52 },
  ],
  reach: [
    { cycle: 2026, channel: 'ie_support', house: 23, senate: 4 },
    { cycle: 2026, channel: 'ie_oppose', house: 19, senate: 6 },
  ],
  transfers: [
    {
      cycle: 2026,
      to: {
        key: `fec:${COMMITTEE_A.fecId}`,
        fecId: COMMITTEE_A.fecId,
        name: COMMITTEE_A.name,
        hasPage: true,
      },
      amountCents: 25_000_000,
    },
    {
      cycle: 2026,
      to: {
        key: 'org:fixture-ballot-fund',
        fecId: null,
        name: 'Fixture Ballot Fund',
        hasPage: false,
      },
      amountCents: 7_500_000,
    },
  ],
  filers: [
    {
      cycle: 2026,
      line23Status: 'complete',
      spendStatus: 'partial',
      filerAsOf: null,
      notShown: false,
    },
  ],
  links: [committeeLink(COMMITTEE_C)],
  itemUrl: `/committees/${COMMITTEE_C.fecId}`,
});

const READY_DATA: CommitteeReadyData = {
  committee: RULE_M_PAC,
  focus: null,
  topicListHref,
  report: reportFlowStates.reportIdleSignedIn,
  share: noop,
  shareMenu: SHARE_MENU_CLOSED,
  publicPage: null,
  onOpenLink: noop,
  onRefresh: noop,
};

// The topic lists the committee is on, one per basis kind.

type CommitteeTopic = CommitteeDetail['topics'][number];

function committeeTopic(
  issueId: IssueId,
  topicName: string,
  basis: CommitteeTopic['basis'],
  basisLine: CommitteeTopic['line'],
  underReview = false,
): CommitteeTopic {
  const targetKey = topicLinkKey({ entityKey: RULE_M_PAC.key, issueId });
  return {
    issueId,
    topicName,
    basis,
    line: basisLine,
    underReview,
    itemUrl: itemUrl({
      targetType: 'entity_topic_link',
      targetKey,
      personSlug: null,
      committeeFecId: RULE_M_PAC.fecId,
      issueId,
    }),
    reportTarget: { targetType: 'entity_topic_link', targetKey },
  };
}

const TOPIC_BY_NAME = committeeTopic(
  'climate',
  'Fixture Topic A',
  'name',
  line('money.basis_name', { term: 'fixture term one' }),
);

const TOPIC_BY_OWN_STATEMENT = committeeTopic(
  'healthcare',
  'Fixture Topic B',
  'own_statement',
  line('money.basis_own_statement', {
    quote: 'a committee that supports fixture program B in every fixture election',
    site: 'fixture-committee-a.example',
    readOn: '2027-03-01',
  }),
);

const TOPIC_BY_CONNECTED_ORG = committeeTopic(
  'schools',
  'Fixture Topic C',
  'connected_org_statement',
  line('money.basis_connected_org', {
    organization: 'Fixture Industries Group',
    quote: 'we work for fixture program C',
    site: 'fixture-industries-group.example',
    readOn: '2027-03-02',
  }),
);

const LISTED: CommitteeDetail = {
  ...RULE_M_PAC,
  topics: [TOPIC_BY_NAME, TOPIC_BY_OWN_STATEMENT, TOPIC_BY_CONNECTED_ORG],
};

function ready(data: CommitteeReadyData, stale = false): CommitteeViewModel {
  return { status: 'ready', data, refreshing: false, stale };
}

export const committeeLoading: CommitteeViewModel = { status: 'loading' };

export const committeeReady: CommitteeViewModel = ready(READY_DATA);

export const committeeSuperPac: CommitteeViewModel = ready({ ...READY_DATA, committee: SUPER_PAC });

export const committeeSmallMix: CommitteeViewModel = ready({
  ...READY_DATA,
  committee: {
    ...SUPER_PAC,
    facts: [
      {
        line: line('money.receipts_mix_small', { committee: COMMITTEE_C.name }),
        reportTarget: null,
        itemUrl: null,
      },
    ],
  },
});

export const committeeNotShown: CommitteeViewModel = ready({
  ...READY_DATA,
  committee: {
    ...RULE_M_PAC,
    filers: [
      {
        cycle: 2026,
        line23Status: 'unreconciled',
        spendStatus: null,
        filerAsOf: null,
        notShown: true,
      },
      ...RULE_M_PAC.filers.slice(1),
    ],
  },
});

// Every nullable value null: the unknown tag in each fact row and table cell.
export const committeeAllUnknown: CommitteeViewModel = ready({
  ...READY_DATA,
  committee: {
    ...RULE_M_PAC,
    fecKind: {
      committeeType: null,
      designation: null,
      organisationType: null,
      isLobbyistRegistrant: null,
      isMulticandidate: null,
    },
    connectedOrganisation: null,
    reported: [
      { cycle: 2026, line23Cents: null, line23Through: null, ieCents: null, ieThrough: null },
    ],
    filers: [
      {
        cycle: 2026,
        line23Status: 'no_report',
        spendStatus: null,
        filerAsOf: null,
        notShown: false,
      },
    ],
    changes: [],
  },
});

export const committeeNotFound: CommitteeViewModel = { status: 'notFound' };

export const committeeLoggedOut: CommitteeViewModel = ready({
  ...READY_DATA,
  committee: SUPER_PAC,
  report: reportFlowStates.reportLoggedOut,
  publicPage: publicPageVisitor,
});

// No item carries a report target: no "Report a problem" is drawn on any fact.
export const reportUnavailable: CommitteeViewModel = ready({
  ...READY_DATA,
  committee: {
    ...SUPER_PAC,
    facts: SUPER_PAC.facts.map((fact) => ({ ...fact, reportTarget: null })),
  },
});

export const committeeError: CommitteeViewModel = {
  status: 'error',
  code: 'internal',
  onRetry: noop,
};

export const committeeOffline: CommitteeViewModel = { status: 'offline', onRetry: noop };

export const committeeStale: CommitteeViewModel = ready(READY_DATA, true);

export const committeeListed: CommitteeViewModel = ready({ ...READY_DATA, committee: LISTED });

export const committeeTopicUnderReview: CommitteeViewModel = ready({
  ...READY_DATA,
  committee: {
    ...RULE_M_PAC,
    topics: [{ ...TOPIC_BY_NAME, underReview: true }],
  },
});

export const committeeTopicFocus: CommitteeViewModel = ready({
  ...READY_DATA,
  committee: LISTED,
  focus: { param: 'topic', value: TOPIC_BY_OWN_STATEMENT.issueId },
});

export const committeeListedLoggedOut: CommitteeViewModel = ready({
  ...READY_DATA,
  committee: LISTED,
  report: reportFlowStates.reportLoggedOut,
  publicPage: publicPageVisitor,
});

const INDUSTRY = { fecId: 'C00000005', name: 'Fixture Industry Association PAC' };
const INDUSTRY_KEY = `fec:${INDUSTRY.fecId}`;
const INDUSTRY_URL = `/committees/${INDUSTRY.fecId}`;

export const committeeRegistrant = ready({
  ...READY_DATA,
  committee: {
    ...RULE_M_PAC,
    ...INDUSTRY,
    key: INDUSTRY_KEY,
    nameAsFiled: INDUSTRY.name.toUpperCase(),
    fecKind: {
      committeeType: 'Q',
      designation: 'B',
      organisationType: 'T',
      isLobbyistRegistrant: true,
      isMulticandidate: true,
    },
    registrant: { name: 'Fixture Advocacy Group LLC', issueCodes: ['BUD', 'HCR', 'TAX'] },
    reportTarget: { targetType: 'entity_platform', targetKey: INDUSTRY_KEY },
    itemUrl: INDUSTRY_URL,
    links: RULE_M_PAC.links.map(() => committeeLink(INDUSTRY)),
    filers: RULE_M_PAC.filers.map((filer) => ({
      ...filer,
      filerAsOf:
        filer.filerAsOf === null
          ? null
          : {
              ...filer.filerAsOf,
              values: { ...filer.filerAsOf.values, committee: INDUSTRY.name },
            },
    })),
    changes: RULE_M_PAC.changes.map((change) => ({
      ...change,
      subject: { kind: 'committee', key: INDUSTRY_KEY, name: INDUSTRY.name, href: INDUSTRY_URL },
    })),
  },
});

/** A period's named gifts by industry, as the server sends them for a committee. */
function sourcesOf(cycle: number, baseCents: number) {
  const { sources, sourceLines } = moneySources({
    baseCents,
    classifiedBp: 6200,
    groups: [
      {
        code: 'finance',
        kind: 'industry',
        name: 'Finance, insurance and real estate',
        cents: Math.round(baseCents * 0.41),
        shareBp: 4100,
      },
      {
        code: 'health',
        kind: 'industry',
        name: 'Health',
        cents: Math.round(baseCents * 0.21),
        shareBp: 2100,
      },
    ],
    unclassified: { cents: Math.round(baseCents * 0.38), shareBp: 3800 },
  });
  return {
    sources: { cycle, ...sources },
    lines: { cycle, individuals: sourceLines, committees: null, withheld: null },
  };
}

const GIVEN_2026 = sourcesOf(2026, 415_000_000);
const GIVEN_2024 = sourcesOf(2024, 388_000_000);

/** What the committees that gave registered as. */
const COMMITTEES_GAVE = {
  lines: [line('money.sources_committees', { amountCents: 92_000_000 })],
  groups: [
    { code: 'pac', line: line('money.sources_group', { group: 'Trade groups', shareBp: 7400 }) },
    { code: 'labor', line: line('money.sources_group', { group: 'Labor unions', shareBp: 2600 }) },
  ],
  method: line('money.sources_committees_method', {}),
};

const lobbyingYear = (
  year: number,
  compensationCents: number | null,
  expensesCents: number | null,
  crossCheckCents: number | null = null,
): CommitteeDetail['stateLobbying'][number] => ({
  scope: 'WA',
  year,
  employerName: 'Fixture Industries Group',
  compensationCents,
  expensesCents,
  crossCheck: crossCheckCents === null ? 'single_source' : 'conflict',
  crossCheckCents,
  sourceUrl: `https://www.pdc.wa.gov/fixture-lobbying/${String(year)}`,
  checkedAt: '2026-10-30T12:00:00.000Z',
});

/** Where the money comes from in two periods, the state reports of the organization, long transfers. */
export const committeeSources: CommitteeViewModel = ready({
  ...READY_DATA,
  committee: {
    ...RULE_M_PAC,
    sources: [GIVEN_2026.sources, GIVEN_2024.sources],
    sourceLines: [{ ...GIVEN_2026.lines, committees: COMMITTEES_GAVE }, GIVEN_2024.lines],
    stateLobbying: [
      lobbyingYear(2026, 18_250_000, 1_140_000, 21_000_000),
      lobbyingYear(2025, 16_400_000, null),
    ],
    transfers: Array.from({ length: 45 }, (_, index) => ({
      cycle: 2026,
      to: {
        key: `fec:C0000${String(1001 + index)}`,
        fecId: `C0000${String(1001 + index)}`,
        name: `Fixture Transfer Committee ${String(index + 1)}`,
        hasPage: index % 2 === 0,
      },
      amountCents: 25_000_000 - index * 500_000,
    })),
  },
});

/** A person's own campaign committee: its money is on that person's page, with the campaign's others. */
export const committeeOwnCampaign: CommitteeViewModel = ready({
  ...READY_DATA,
  committee: {
    ...LISTED,
    fecKind: { ...LISTED.fecKind, committeeType: 'H', designation: 'P' },
    campaignOf: { name: 'Dana Fixture', slug: 'dana-fixture' },
  },
});

/** Too few donors for a table: the sentence that says why, and the committees that gave. */
export const committeeFewDonors: CommitteeViewModel = ready({
  ...READY_DATA,
  committee: {
    ...SUPER_PAC,
    sources: [
      {
        ...GIVEN_2026.sources,
        individuals: null,
        individualsWithheld: 'few_contributors',
      },
    ],
    sourceLines: [
      {
        cycle: 2026,
        individuals: null,
        committees: COMMITTEES_GAVE,
        withheld: line('money.sources_few', {}),
      },
    ],
  },
});
