import type {
  CommitteeDetail,
  ElectionCode,
  FilerStatus,
  MoneyChannel,
  MoneyGroup,
  MoneyGroupName,
  MoneyHistoryEntry,
  MoneyPeriod,
  MoneyRow,
  MoneyScopeView,
  MoneySourceLines,
  MoneySpending,
  PersonMoney,
  RecipientKind,
  SpendingPayeeRow,
  StateLobbyingLine,
} from '@citizenrun/shared';
import {
  OUTSIDE_CHANNELS,
  committeeLink as periodLink,
  entityKey,
  mayCountPeople,
  moneyRowKey,
} from '@citizenrun/shared/funding';
import { fundingNoneKey, itemUrl, line } from '@citizenrun/shared/record';
import type { RenderedLine } from '@citizenrun/shared/record';

import { reportFlowStates } from '@/features/record/fixtures';
import type { SectionState } from '@/features/record';
import { noop } from '@/lib/view-models/__fixtures__/common';

import { METHOD_HREF, NOT_SHOWN_HREF } from './constants';
import type { FundingSectionData, ShowAllEntry } from './funding-section.types';
import type { ShareMenuViewModel } from './share-menu.types';

// Builders for the funding fixtures, so each fixture states only what differs. Every person and
// committee here is invented, every count is 5 or more, and no row names an individual.

export const FIXTURE_CYCLE = 2026;
export const FIXTURE_THROUGH = '2026-09-30';

export const FIXTURE_PERSON = {
  id: '01890000-0000-7000-8000-0000000000f1',
  slug: 'dana-fixture',
  name: 'Dana Fixture',
} as const;

export const FIXTURE_LEE = {
  id: '01890000-0000-7000-8000-0000000000d2',
  slug: 'lee-fixture',
  name: 'Lee Fixture',
} as const;

const PERSON_KEY = `person:${FIXTURE_PERSON.slug}`;
const CANDIDATE_ID = 'H6ZZ00001';

export type FixtureCommittee = {
  fecId: string;
  name: string;
  nameAsFiled?: string;
  fecKind?: string | null;
  designation?: string | null;
  hasPage?: boolean;
};

/** The person's own campaign committee: the recipient of every campaign row. */
export const FIXTURE_CAMPAIGN: FixtureCommittee = {
  fecId: 'C00000009',
  name: 'Fixture for Congress',
  fecKind: 'H',
  designation: 'P',
};
export const COMMITTEE_A: FixtureCommittee = {
  fecId: 'C00000001',
  name: 'Fixture Committee A PAC',
  nameAsFiled: 'FIXTURE COMMITTEE A POLITICAL ACTION COMMITTEE',
  fecKind: 'Q',
  designation: 'U',
  hasPage: true,
};
export const COMMITTEE_B: FixtureCommittee = {
  fecId: 'C00000002',
  name: 'Fixture Committee B Fund',
  fecKind: 'N',
  designation: 'U',
  hasPage: true,
};
export const COMMITTEE_C: FixtureCommittee = {
  fecId: 'C00000003',
  name: 'Fixture Committee C Action Fund',
  fecKind: 'O',
  designation: 'U',
  hasPage: true,
};
export const COMMITTEE_D: FixtureCommittee = {
  fecId: 'C00000004',
  name: 'Fixture Committee D Leadership PAC',
  fecKind: 'Q',
  designation: 'D',
};
export const COMMITTEE_E: FixtureCommittee = {
  fecId: 'C00000005',
  name: 'Fixture Committee E Victory Fund',
  fecKind: 'N',
  designation: 'J',
};
export const COMMITTEE_F: FixtureCommittee = {
  fecId: 'C00000006',
  name: 'Fixture Members Association',
  fecKind: 'C',
  designation: 'U',
};

/** The ten committees of a full short list, out of alphabetical order. */
export const TEN_COMMITTEES: readonly FixtureCommittee[] = [
  'G',
  'M',
  'H',
  'Q',
  'J',
  'N',
  'K',
  'R',
  'P',
  'L',
].map((letter, index) => ({
  fecId: `C000000${String(10 + index)}`,
  name: `Fixture Committee ${letter} PAC`,
  fecKind: 'Q',
  designation: 'U',
  hasPage: index < 3,
}));

/** Names of 120 characters, for the long-name fixtures. */
export const LONG_NAME_A =
  'Fixture Committee for the Advancement of Very Long Committee Names in Federal Campaign Finance Records and Allied Fields';
export const LONG_NAME_B =
  'Fixture Joint Committee of the Associated Fixture Trades, Crafts and Workshops for Civic Participation and Good Archives';

function rowKey(input: {
  committee: FixtureCommittee;
  recipient: FixtureCommittee;
  channel: MoneyChannel;
  cycle: number;
  election: ElectionCode | null;
  jfc: FixtureCommittee | null;
}): string {
  const { channel, cycle } = input;
  switch (channel) {
    case 'ie_support':
    case 'ie_oppose':
    case 'comm_cost_support':
    case 'comm_cost_oppose':
    case 'ec':
      return moneyRowKey({
        form: 'federal_spending',
        cycle,
        candidateId: CANDIDATE_ID,
        committeeId: input.committee.fecId,
        channel,
        election: input.election ?? 'general',
      });
    case 'direct':
    case 'earmarked_through':
    case 'via_jfc':
    case 'jfc_transfer':
    case 'bundled_3l':
      return moneyRowKey({
        form: 'federal_contribution',
        cycle,
        recipientCommitteeId: input.recipient.fecId,
        committeeId: input.committee.fecId,
        channel,
        jfcCommitteeId: channel === 'via_jfc' ? (input.jfc?.fecId ?? null) : null,
      });
    case 'state_direct':
    case 'state_ie':
      throw new RangeError('use stateRow for a state receipt');
  }
}

/** The committee's page on fec.gov, the one link every row carries. */
export function committeeLink(committee: FixtureCommittee): MoneyRow['links'][number] {
  return {
    label: line('money.link_committee', { committee: committee.name }),
    url: `https://www.fec.gov/data/committee/${committee.fecId}/`,
    host: 'www.fec.gov',
  };
}

export type RowInput = {
  committee: FixtureCommittee;
  channel: MoneyChannel;
  line: RenderedLine;
  recipientKind?: RecipientKind;
  recipient?: FixtureCommittee;
  jfc?: FixtureCommittee;
  cycle?: number;
  election?: ElectionCode | null;
  amountCents?: number | null;
  count?: number | null;
  smallGroup?: boolean;
  underFloor?: boolean;
  sideLine?: RenderedLine | null;
  notes?: readonly RenderedLine[];
  filerStatus?: FilerStatus;
  filerAsOf?: RenderedLine | null;
  through?: string | null;
  links?: MoneyRow['links'];
  underReview?: boolean;
};

/** One money row as E-FND-01 sends it, its key, report target and link built from its parts. */
export function moneyRow(input: RowInput): MoneyRow {
  return federalRow(input, FIXTURE_PERSON.slug);
}

function federalRow(input: RowInput, slug: string, aggregateKey?: string): MoneyRow {
  const cycle = input.cycle ?? FIXTURE_CYCLE;
  const recipient = input.recipient ?? FIXTURE_CAMPAIGN;
  const election = input.election ?? null;
  const key =
    aggregateKey ??
    rowKey({
      committee: input.committee,
      recipient,
      channel: input.channel,
      cycle,
      election,
      jfc: input.jfc ?? null,
    });
  const { committee } = input;
  return {
    key,
    reportTarget: { targetType: 'money_row', targetKey: key },
    channel: input.channel,
    recipientKind: input.recipientKind ?? 'campaign',
    recipientCommittee: { fecId: recipient.fecId, name: recipient.name },
    committee: {
      key: `fec:${committee.fecId}`,
      fecId: committee.fecId,
      name: committee.name,
      nameAsFiled: committee.nameAsFiled ?? committee.name,
      fecKind: committee.fecKind ?? null,
      designation: committee.designation ?? null,
      hasPage: committee.hasPage ?? false,
    },
    cycle,
    election,
    amountCents: input.amountCents ?? null,
    count: input.count ?? null,
    smallGroup: input.smallGroup ?? false,
    underFloor: input.underFloor ?? false,
    line: input.line,
    sideLine: input.sideLine ?? null,
    notes: [...(input.notes ?? [])],
    filerStatus: input.filerStatus ?? 'complete',
    filerAsOf: input.filerAsOf ?? null,
    through: input.through === undefined ? FIXTURE_THROUGH : input.through,
    links: [...(input.links ?? [committeeLink(committee)])],
    underReview: input.underReview ?? false,
    matchedByName: false,
    itemUrl: itemUrl({
      targetType: 'money_row',
      targetKey: key,
      personSlug: slug,
      committeeFecId: null,
    }),
  };
}

export function stateRow(o: {
  scope: string; // a state, or a local scope `<ST>-<LOCAL>`
  cycle: number;
  filerId: string;
  entity: string;
  entitySlug: string;
  channel: 'state_direct' | 'state_ie';
  position?: 'support' | 'oppose';
  amountCents: number;
  count: number | null;
  personName: string;
  from: string;
  to: string;
  agency: string;
  host: string;
  reportNumber: string;
  matchedByName?: boolean;
  slug: string;
}): MoneyRow {
  const { scope, cycle, entity, channel, amountCents, count, from, to, host } = o;
  const donor = entityKey({ kind: 'state', state: scope, slug: o.entitySlug });
  const key = moneyRowKey({
    form: 'state',
    state: scope,
    cycle,
    stateFilerId: o.filerId,
    entityKey: donor,
    channel,
    position: o.position ?? null,
  });
  if (channel === 'state_direct' && (count === null || !mayCountPeople(count))) {
    throw new RangeError('a listed state contribution needs at least five contributions');
  }
  return {
    key,
    reportTarget: { targetType: 'money_row', targetKey: key },
    channel,
    recipientKind: 'campaign',
    recipientCommittee: { fecId: o.filerId, name: `Committee to Elect ${o.personName}` },
    committee: {
      key: donor,
      fecId: null,
      name: entity,
      nameAsFiled: entity.toUpperCase(),
      fecKind: null,
      designation: null,
      hasPage: false,
    },
    cycle,
    election: null,
    amountCents,
    count,
    smallGroup: false,
    underFloor: false,
    line:
      channel === 'state_direct'
        ? line('money.state_row', { entity, amountCents, count })
        : line(o.position === 'oppose' ? 'money.state_ie_oppose' : 'money.state_ie_support', {
            entity,
            amountCents,
            name: o.personName,
            from,
            to,
          }),
    sideLine: null,
    notes: [],
    filerStatus: 'complete',
    filerAsOf: null,
    through: to,
    links: [
      {
        label: line('money.link_state_report', { agency: o.agency }),
        url: `https://${host}/reports/${o.reportNumber}`,
        host,
      },
    ],
    underReview: false,
    matchedByName: o.matchedByName ?? false,
    itemUrl: itemUrl({
      targetType: 'money_row',
      targetKey: key,
      personSlug: o.slug,
      committeeFecId: null,
    }),
  };
}

export function bundledRow(o: {
  kind: 'bundler' | 'people' | 'peopleSmall';
  cycle: number;
  recipientFecId: string;
  recipientName: string;
  bundlerFecId?: string;
  bundlerName?: string;
  amountCents?: number;
  count?: number;
  periodFrom: string;
  periodTo: string;
  thresholdCents?: number;
  fileNumber?: string;
  slug: string;
}): MoneyRow {
  const { kind, cycle, recipientFecId, recipientName, periodFrom, periodTo, amountCents, count } =
    o;
  const recipient = { fecId: recipientFecId, name: recipientName };
  const period = { recipientCommittee: recipientName, periodFrom, periodTo };
  const base = {
    recipient,
    cycle,
    through: periodTo,
    channel: 'bundled_3l',
  } as const;
  // The two aggregate lines have no wire key (D-720).
  const aggregateKey = `fixture:${String(cycle)}:${recipientFecId}:bundled_people`;
  const campaign = { ...recipient, nameAsFiled: recipientName.toUpperCase() };
  if (kind === 'peopleSmall') {
    return federalRow(
      {
        ...base,
        committee: campaign,
        smallGroup: true,
        line: line('money.bundled_people_small', period),
        links: [periodLink(recipientFecId, cycle, recipientName)],
      },
      o.slug,
      `${aggregateKey}_small`,
    );
  }

  if (o.fileNumber === undefined || amountCents === undefined) {
    throw new RangeError('missing Form 3L file or amount');
  }
  const host = 'docquery.fec.gov';
  const links = [
    {
      label: line('money.link_form3l', period),
      url: `https://${host}/cgi-bin/forms/${recipientFecId}/${o.fileNumber}/`,
      host,
    },
  ];
  if (kind === 'people') {
    if (count === undefined || !mayCountPeople(count)) {
      throw new RangeError('a reported total needs at least five people');
    }
    return federalRow(
      {
        ...base,
        committee: campaign,
        amountCents,
        count,
        links,
        line: line('money.bundled_people', { ...period, amountCents, count }),
      },
      o.slug,
      aggregateKey,
    );
  }

  const { bundlerFecId, bundlerName, thresholdCents } = o;
  if (bundlerFecId === undefined || bundlerName === undefined || thresholdCents === undefined) {
    throw new RangeError('missing bundler or Form 3L threshold');
  }
  return federalRow(
    {
      ...base,
      committee: {
        fecId: bundlerFecId,
        name: bundlerName,
        nameAsFiled: bundlerName.toUpperCase(),
        fecKind: 'Q',
        designation: 'B',
        hasPage: true,
      },
      amountCents,
      links,
      line: line('money.bundled', {
        ...period,
        committee: bundlerName,
        amountCents,
        thresholdCents,
      }),
    },
    o.slug,
  );
}

/** A committee's own contribution to the campaign, with the legal limit beside it. */
export function directRow(
  committee: FixtureCommittee,
  amountCents: number,
  over: Partial<RowInput> = {},
): MoneyRow {
  return moneyRow({
    committee,
    channel: 'direct',
    amountCents,
    line: line('money.direct', {
      committee: committee.name,
      amountCents,
      recipientCommittee: FIXTURE_CAMPAIGN.name,
      cycle: over.cycle ?? FIXTURE_CYCLE,
    }),
    sideLine: line('money.limit_multicandidate', { committee: committee.name, limitCents: 500000 }),
    ...over,
  });
}

/** Independent spending for or against the person, with the spender's context beside it. */
export function spendingRow(
  committee: FixtureCommittee,
  channel: 'ie_support' | 'ie_oppose',
  amountCents: number,
  over: Partial<RowInput> = {},
): MoneyRow {
  return moneyRow({
    committee,
    channel,
    amountCents,
    election: 'general',
    line: line(channel === 'ie_support' ? 'money.ie_support' : 'money.ie_oppose', {
      committee: committee.name,
      fecKind: committee.fecKind ?? null,
      amountCents,
      name: FIXTURE_PERSON.name,
      election: 'general',
      year: FIXTURE_CYCLE,
    }),
    sideLine: line('money.ie_context', {
      committee: committee.name,
      totalCents: amountCents * 6,
      cycle: FIXTURE_CYCLE,
      through: FIXTURE_THROUGH,
      count: 9,
    }),
    ...over,
  });
}

const SHOW_ALL: Readonly<Record<MoneyGroupName, NonNullable<MoneyGroup['showAll']>>> = {
  campaign: { channels: ['direct'], recipientKind: 'campaign' },
  earmarked: { channels: ['earmarked_through'], recipientKind: 'campaign' },
  others: { channels: [...OUTSIDE_CHANNELS], recipientKind: 'campaign' },
  leadership: { channels: ['direct', 'earmarked_through'], recipientKind: 'leadership_pac' },
  jfc: { channels: ['via_jfc', 'jfc_transfer'], recipientKind: 'campaign' },
  bundled: { channels: ['bundled_3l'], recipientKind: 'campaign' },
  state: { channels: ['state_direct'], recipientKind: 'campaign' },
};

function headingOf(group: MoneyGroupName): RenderedLine | null {
  switch (group) {
    case 'others':
      return line('money.others_heading', { name: FIXTURE_PERSON.name });
    case 'leadership':
      return line('money.leadership_heading', { name: FIXTURE_PERSON.name });
    case 'jfc':
      return line('money.jfc_heading', { name: FIXTURE_PERSON.name });
    case 'campaign':
    case 'earmarked':
    case 'bundled':
    case 'state':
      return null;
  }
}

/** One group of a period: its sent heading, its short list, and "Show all" when asked for. */
export function moneyGroup(
  group: MoneyGroupName,
  rows: readonly MoneyRow[],
  options: { rowCount?: number; showAll?: boolean; heading?: RenderedLine | null } = {},
): MoneyGroup {
  return {
    group,
    heading: options.heading === undefined ? headingOf(group) : options.heading,
    rows: [...rows],
    rowCount: options.rowCount ?? rows.length,
    showAll: options.showAll === true ? SHOW_ALL[group] : null,
  };
}

/** A "none" line's report target, as the server sends it. */
export function noneTarget(
  which: 'ie_none' | 'no_committee_money',
  cycle: number = FIXTURE_CYCLE,
): NonNullable<MoneyPeriod['noneReportTargets']['ie']> {
  return {
    targetType: 'funding_none',
    targetKey: fundingNoneKey(PERSON_KEY, 'federal', cycle, which),
  };
}

/** A "none" line's stable link. */
export function noneItemUrl(
  which: 'ie_none' | 'no_committee_money',
  cycle: number = FIXTURE_CYCLE,
): string {
  return itemUrl({
    targetType: 'funding_none',
    targetKey: noneTarget(which, cycle).targetKey,
    personSlug: FIXTURE_PERSON.slug,
    committeeFecId: null,
  });
}

/** One period of the window: covered, with nothing in it unless given. */
export function moneyPeriod(over: Partial<MoneyPeriod> = {}): MoneyPeriod {
  return {
    cycle: FIXTURE_CYCLE,
    soFar: false,
    heading: null,
    coverage: 'covered',
    coverageLine: null,
    coverageUrl: null,
    role: 'officeholder',
    through: FIXTURE_THROUGH,
    sourceUrl: null,
    raised: null,
    noCommitteeMoney: null,
    typeBreakdown: null,
    typeBreakdownRows: [],
    registrantTotal: null,
    individualsTotal: null,
    gifts: null,
    smallDonors: null,
    outside: [],
    outsideChecked: true,
    platformTotals: [],
    sources: null,
    sourceLines: null,
    groups: [],
    ownSpending: null,
    spending: null,
    totalsCheck: null,
    ieNone: null,
    noneItemUrls: { ie: null, committeeMoney: null },
    noneReportTargets: { ie: null, committeeMoney: null },
    ...over,
  };
}

/** A scope as the scope control names it, with no stored name or filing system unless given. */
export function scopeView(
  scope: string,
  over: Partial<Omit<MoneyScopeView, 'scope'>> = {},
): MoneyScopeView {
  const level = scope === 'federal' ? 'federal' : scope.includes('-') ? 'local' : 'state';
  return { scope, level, name: null, system: null, ...over };
}

/**
 * The person's Funding as E-FND-01 sends it: the fixed footer, and nothing else unless given. The
 * scopes' views follow `scopes` in its order unless given.
 */
/** One period on record: a covered federal one with nothing known of it but what is given. */
export function historyEntry(over: Partial<MoneyHistoryEntry> = {}): MoneyHistoryEntry {
  return {
    scope: 'federal',
    level: 'federal',
    scopeName: null,
    cycle: FIXTURE_CYCLE,
    from: '2025-01-01',
    to: '2026-12-31',
    through: FIXTURE_THROUGH,
    role: 'candidate',
    office: null,
    coverage: 'covered',
    coverageLine: null,
    coverageUrl: null,
    raisedCents: null,
    raisedNotKnown: null,
    totalsConflict: false,
    severalCampaigns: false,
    smallDonors: null,
    gifts: null,
    outside: [],
    outsideChecked: true,
    outsideNone: null,
    sourceUrl: null,
    ...over,
  };
}

export function personMoney(over: Partial<PersonMoney> = {}): PersonMoney {
  const scopes = over.scopes ?? ['federal'];
  return {
    personId: FIXTURE_PERSON.id,
    name: FIXTURE_PERSON.name,
    scope: 'federal',
    scopes,
    scopeViews: scopes.map((scope) => scopeView(scope)),
    coverage: 'covered',
    coverageLine: null,
    coverageUrl: null,
    seat: null,
    defaultCycle: FIXTURE_CYCLE,
    periods: [],
    history: [],
    notShown: null,
    stateSummary: null,
    asFiled: false,
    stateSiteUrl: null,
    lobbying: [],
    footer: line('money.limits', {}),
    itemUrl: `/c/${FIXTURE_PERSON.slug}/funding`,
    ...over,
  };
}

/** The share menu, closed. */
export const SHARE_MENU_CLOSED: ShareMenuViewModel = {
  open: false,
  items: [],
  notice: null,
  onSelect: noop,
  onClose: noop,
};

/** The section's data around an answer: the period drawn is the default one, nothing is open. */
export function sectionData(
  money: PersonMoney,
  over: Partial<FundingSectionData> = {},
): FundingSectionData {
  return {
    money,
    selectedCycle: money.defaultCycle ?? money.periods[0]?.cycle ?? null,
    scope:
      money.scopes.length > 1
        ? { value: money.scope, options: money.scopes, onSelect: noop }
        : null,
    onSelectCycle: noop,
    all: {},
    onShowAll: noop,
    committees: null,
    focus: null,
    report: reportFlowStates.reportIdleSignedIn,
    share: { onShare: noop },
    shareMenu: SHARE_MENU_CLOSED,
    onOpenLink: noop,
    methodHref: METHOD_HREF,
    notShownHref: NOT_SHOWN_HREF,
    ...over,
  };
}

/** A ready section over an answer. */
export function sectionReady(
  money: PersonMoney,
  over: Partial<FundingSectionData> = {},
  state: { stale?: boolean; refreshing?: boolean } = {},
): Extract<SectionState<FundingSectionData>, { status: 'ready' }> {
  return {
    status: 'ready',
    data: sectionData(money, over),
    refreshing: state.refreshing ?? false,
    stale: state.stale ?? false,
  };
}

/** One group's "Show all" pages. */
export function showAllEntry(
  rows: readonly MoneyRow[],
  status: ShowAllEntry['status'],
): ShowAllEntry {
  return { rows: [...rows], status, onMore: noop, onRetry: noop };
}

/** A committee page as E-FND-03 sends it: a rule-M PAC, with nothing optional unless given. */
export function committeeDetail(over: Partial<CommitteeDetail> = {}): CommitteeDetail {
  const committee = COMMITTEE_A;
  return {
    key: `fec:${committee.fecId}`,
    fecId: committee.fecId,
    name: committee.name,
    nameAsFiled: committee.nameAsFiled ?? committee.name,
    fecKind: {
      committeeType: 'Q',
      designation: 'U',
      organisationType: 'C',
      isLobbyistRegistrant: false,
      isMulticandidate: true,
    },
    connectedOrganisation: { name: 'Fixture Industries Group', source: 'bulk_cm' },
    reportTarget: { targetType: 'entity_platform', targetKey: `fec:${committee.fecId}` },
    topics: [],
    facts: [],
    reported: [],
    shownTotals: [],
    reach: [],
    transfers: [],
    filers: [],
    registrant: null,
    sources: [],
    sourceLines: [],
    campaignOf: null,
    stateLobbying: [],
    links: [committeeLink(committee)],
    changes: [],
    itemUrl: `/committees/${committee.fecId}`,
    ...over,
  };
}

/** The scope of an invented county of WA: a local scope, `<ST>-<LOCAL>`. */
export const FIXTURE_COUNTY_SCOPE = 'WA-FIXCO';

const SPEND_HOST = 'disclosure.example.org';

type SpendPurpose = MoneySpending['purposes'][number]['purpose'];

/** One organisation the campaign paid, as filed, with the filing's link. */
export function spendingPayee(o: {
  key: string;
  payee: string;
  amountCents: number;
  purpose: SpendPurpose;
  date: string;
}): SpendingPayeeRow {
  return {
    key: o.key,
    line: line('money.spend_row', {
      payee: o.payee,
      amountCents: o.amountCents,
      purpose: o.purpose,
      date: o.date,
    }),
    links: [
      {
        label: line('money.link_spend_report', {}),
        url: `https://${SPEND_HOST}/filings/${o.key}`,
        host: SPEND_HOST,
      },
    ],
  };
}

/**
 * How the campaign spent, as the server sends it: each purpose with its subtotal line (the sum the
 * server computes, written here as data) and its payees; people paid only as one total.
 */
export function moneySpending(o: {
  purposes: readonly {
    purpose: SpendPurpose;
    totalCents: number;
    rows: readonly SpendingPayeeRow[];
  }[];
  peopleCents: number | null;
}): MoneySpending {
  return {
    heading: line('money.spend_heading', {}),
    purposes: o.purposes.map((each) => ({
      purpose: each.purpose,
      total: line('money.spend_purpose_total', {
        purpose: each.purpose,
        amountCents: each.totalCents,
      }),
      rows: [...each.rows],
    })),
    people:
      o.peopleCents === null ? null : line('money.spend_people', { amountCents: o.peopleCents }),
  };
}

type SourceGroup = {
  code: string;
  name: string;
  kind: 'industry' | 'interest_group';
  cents: number;
  shareBp: number;
};

/**
 * Where the individuals' money comes from in a period (D-946): the stored breakdown and the lines
 * the server sends for it, largest share first as sent. Every category name is a generic industry or
 * interest, never a company; no individual is named.
 */
export function moneySources(o: {
  baseCents: number;
  /** The sum the period's own sentence gives of the same gifts; left out where it has none. */
  saidCents?: number;
  classifiedBp: number;
  groups: readonly SourceGroup[];
  unclassified: { cents: number; shareBp: number };
}): { sources: NonNullable<MoneyPeriod['sources']>; sourceLines: MoneySourceLines } {
  return {
    sources: {
      individuals: {
        givers: 'individuals',
        baseCents: o.baseCents,
        lines: o.groups.map(({ code, kind, name, cents, shareBp }) => ({
          code,
          kind,
          name,
          cents,
          shareBp,
        })),
        smallerCents: null,
        smallerShareBp: null,
        smallerIncludesNotClassified: false,
        notClassifiedCents: o.unclassified.cents,
        notClassifiedShareBp: o.unclassified.shareBp,
        classifiedShareBp: o.classifiedBp,
        agreement: 'no_second_source',
        secondSourceCents: null,
      },
      individualsWithheld: null,
      committees: null,
      schemeVersion: '1',
      sourceUrl: 'https://docquery.fec.gov/cgi-bin/forms/C00000099/1234567/',
      checkedAt: '2026-10-30T12:00:00.000Z',
    },
    sourceLines: {
      lines: [
        line('money.sources_classified', { classifiedBp: o.classifiedBp }),
        ...(o.saidCents === undefined
          ? [line('money.sources_individuals', { amountCents: o.baseCents })]
          : []),
      ],
      groups: [
        ...o.groups.map((group) => ({
          code: group.code,
          line: line('money.sources_group', { group: group.name, shareBp: group.shareBp }),
        })),
        {
          code: 'not_classified',
          line: line('money.sources_unclassified', { shareBp: o.unclassified.shareBp }),
        },
      ],
      method: line('money.sources_method', {}),
      basis:
        o.saidCents === undefined || o.saidCents === o.baseCents
          ? null
          : line('money.sources_two_sums', {
              listedCents: o.baseCents,
              reportedCents: o.saidCents,
            }),
    },
  };
}

/** One report an organisation filed about the official, in the state scope; no lobbyist is named. */
export function lobbyingLine(o: {
  key: string;
  organization: string;
  person: string;
  year: number;
  amountCents: number | null;
}): StateLobbyingLine {
  const parties = { organization: o.organization, person: o.person, period: o.year };
  return {
    key: o.key,
    state: 'WA',
    kind: 'official_benefit',
    year: o.year,
    employerName: o.organization,
    roleText: null,
    benefitKind: 'entertainment',
    amountCents: o.amountCents,
    amountText: null,
    sourceUrl: `https://${SPEND_HOST}/lobbying/${o.key}`,
    checkedAt: '2026-10-30T12:00:00.000Z',
    line:
      o.amountCents === null
        ? line('money.lobby_expense_no_amount', parties)
        : line('money.lobby_expense', { ...parties, amountCents: o.amountCents }),
  };
}
