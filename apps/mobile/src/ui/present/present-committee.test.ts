import { createI18n } from '@citizenrun/shared';
import type { CommitteeDetail, TopicMoneyList } from '@citizenrun/shared';
import { ROW_FLOOR_CENTS } from '@citizenrun/shared/funding';
import { line } from '@citizenrun/shared/record';
import type { RenderedLine } from '@citizenrun/shared/record';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import type { BasisSheetProps } from '@/ui/components/basis-sheet';
import type { CommitteeFactsProps } from '@/ui/components/committee-facts';
import type { CommitteeHeaderProps } from '@/ui/components/committee-header';
import type { CommitteeTotalsProps } from '@/ui/components/committee-totals';
import type { LabelChangeRowProps } from '@/ui/components/label-change-row';
import type { MethodSectionProps } from '@/ui/components/method-section';
import type { MethodTableProps } from '@/ui/components/method-table';

import { presentBasisSheet, presentCommittee, presentCommitteeTopics } from './present-committee';
import type { CommitteePresentation } from './present-committee';

const { t } = createI18n();
const ctx = { locale: 'en', now: new FakeClock('2026-11-15T17:00:00.000Z').now() };

// Every committee, organization and amount here is invented, and no fixture names a person.
const NAME = 'Fixture Committee A PAC';
const FEC_ID = 'C00000001';
const FUNDER = 'Fixture Organization One';
const PEOPLE = ['Dana Fixture', 'Fixture, Dana', 'Riley Example'] as const;

type Fact = CommitteeDetail['facts'][number];

const FUNDED: Fact = {
  line: line('money.funded', {
    committee: NAME,
    amountCents: 125_000_000,
    funder: FUNDER,
    cycle: 2026,
    shareBp: 2660,
  }),
  reportTarget: { targetType: 'entity_link', targetKey: 'fixture-funded-key' },
  itemUrl: `/committees/${FEC_ID}?item=fixture-funded-key`,
};
const OWN_WORDS: Fact = {
  line: line('money.own_words', {
    organization: FUNDER,
    committee: NAME,
    quote: 'our affiliated political committee',
    site: 'fixtureone.example',
    readOn: '2026-11-02',
  }),
  reportTarget: { targetType: 'entity_link', targetKey: 'fixture-own-words-key' },
  itemUrl: `/committees/${FEC_ID}?item=fixture-own-words-key`,
};

const CHANGE: CommitteeDetail['changes'][number] = {
  id: '01890000-0000-7000-8000-0000000000d1',
  kind: 'correction',
  date: '2026-11-18',
  targetType: 'money_row',
  subject: { kind: 'committee', key: `fec:${FEC_ID}`, name: NAME, href: `/committees/${FEC_ID}` },
  line: line('record.correction_in_force', { date: '2026-11-18' }),
};

const FILER: CommitteeDetail['filers'][number] = {
  cycle: 2026,
  line23Status: 'complete',
  spendStatus: 'lagging',
  filerAsOf: line('money.filer_asof_complete', {
    sCents: 45_500_000,
    committee: NAME,
    cycle: 2026,
    through: '2026-09-30',
  }),
  notShown: false,
};

/** A line as a newer server may send it: a template this build has no words for. */
function newer(template: string): RenderedLine {
  return { template, values: {} } as RenderedLine;
}

function detail(over: Partial<CommitteeDetail> = {}): CommitteeDetail {
  return {
    key: `fec:${FEC_ID}`,
    fecId: FEC_ID,
    name: NAME,
    nameAsFiled: 'FIXTURE COMMITTEE A POLITICAL ACTION COMMITTEE',
    fecKind: {
      committeeType: 'Q',
      designation: 'U',
      organisationType: 'C',
      isLobbyistRegistrant: false,
      isMulticandidate: true,
    },
    connectedOrganisation: { name: 'Fixture Industries Group', source: 'bulk_cm' },
    reportTarget: { targetType: 'entity_platform', targetKey: `fec:${FEC_ID}` },
    topics: [],
    facts: [FUNDED, OWN_WORDS],
    reported: [
      {
        cycle: 2026,
        line23Cents: 45_500_000,
        line23Through: '2026-09-30',
        ieCents: null,
        ieThrough: null,
      },
      {
        cycle: 2024,
        line23Cents: 38_800_000,
        line23Through: '2024-12-31',
        ieCents: 0,
        ieThrough: '2024-12-31',
      },
    ],
    shownTotals: [
      { cycle: 2026, channel: 'ie_support', amountCents: 125_000_000, rows: 7 },
      { cycle: 2026, channel: 'direct', amountCents: 41_250_000, rows: 61 },
      { cycle: 2024, channel: 'direct', amountCents: 38_800_000, rows: 58 },
    ],
    reach: [
      { cycle: 2026, channel: 'ie_support', house: 5, senate: 6 },
      { cycle: 2026, channel: 'direct', house: 52, senate: 9 },
    ],
    transfers: [
      {
        cycle: 2026,
        to: {
          key: 'fec:C00000002',
          fecId: 'C00000002',
          name: 'Fixture Committee B',
          hasPage: true,
        },
        amountCents: 5_000_000,
      },
      {
        cycle: 2026,
        to: {
          key: 'fec:C00000003',
          fecId: 'C00000003',
          name: 'Fixture Committee C',
          hasPage: false,
        },
        amountCents: 2_500_000,
      },
      {
        cycle: 2024,
        to: {
          key: 'name:fixture-committee-d',
          fecId: null,
          name: 'Fixture Committee D',
          hasPage: true,
        },
        amountCents: 1_000_000,
      },
    ],
    filers: [FILER],
    registrant: null,
    sources: [],
    campaignOf: null,
    stateLobbying: [],
    links: [
      {
        label: line('money.link_committee', { committee: NAME }),
        url: `https://www.fec.gov/data/committee/${FEC_ID}/`,
        host: 'www.fec.gov',
      },
    ],
    changes: [CHANGE],
    itemUrl: `/committees/${FEC_ID}`,
    ...over,
  };
}

function bind() {
  return {
    onOpenLink: vi.fn<(url: string) => void>(),
    sourcesMethodHref: '/how-we-count#sources',
  };
}

function present(over: Partial<CommitteeDetail> = {}): CommitteePresentation {
  return presentCommittee(detail(over), t, ctx, bind());
}

/** Every string anywhere in a value. */
function strings(value: unknown, found: string[] = []): string[] {
  if (typeof value === 'string') {
    found.push(value);
  } else if (Array.isArray(value)) {
    value.forEach((inner) => strings(inner, found));
  } else if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach((inner) => strings(inner, found));
  }
  return found;
}

/** Every key anywhere in a value. */
function keys(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    value.forEach((inner) => keys(inner, found));
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, inner] of Object.entries(value)) {
      found.add(key);
      keys(inner, found);
    }
  }
  return found;
}

describe('where a committee’s money comes from', () => {
  const given = {
    lines: [line('money.sources_individuals', { amountCents: 41_500_000 })],
    groups: [{ code: 'f', line: line('money.sources_group', { group: 'Finance', shareBp: 4100 }) }],
    method: line('money.sources_method', {}),
  };

  it('is a block for each period, newest first as sent', () => {
    const { sources } = present({
      sources: [
        {
          cycle: 2026,
          individuals: null,
          individualsWithheld: null,
          committees: null,
          schemeVersion: '1',
          sourceUrl: 'https://www.fec.gov/data/committee/C00000001/',
          checkedAt: '2026-10-30T12:00:00.000Z',
        },
      ],
      sourceLines: [
        { cycle: 2026, individuals: given, committees: null, withheld: null },
        {
          cycle: 2024,
          individuals: null,
          committees: null,
          withheld: line('money.sources_few', {}),
        },
      ],
    });
    expect(sources?.periods.map((each) => each.label)).toEqual(['2025-26', '2023-24']);
    expect(sources?.periods[0]?.view.groups).toEqual([
      { id: 'f', name: 'Finance', share: '41.0%' },
    ]);
    expect(sources?.periods[0]?.view.receipt?.url).toContain('fec.gov');
    // A committee can take money from companies: the reason never says "people".
    expect(sources?.periods[1]?.view.lines).toEqual([
      'Too few donors in any one industry to show this.',
    ]);
    expect(sources?.periods[1]?.view.receipt).toBeNull();
  });

  it('is nothing when nothing is sent, and for the answer of an older API', () => {
    expect(present({ sourceLines: [] }).sources).toBeNull();
    const { sourceLines: _none, ...older } = detail();
    expect(presentCommittee(older, t, ctx, bind()).sources).toBeNull();
  });
});

describe('what a committee’s organization reported to a state', () => {
  const reported = {
    scope: 'WA',
    year: 2026,
    employerName: 'Fixture Industries Group',
    compensationCents: 18_250_000,
    expensesCents: null,
    crossCheck: 'conflict' as const,
    crossCheckCents: 21_000_000,
    sourceUrl: 'https://www.pdc.wa.gov/fixture',
    checkedAt: '2026-10-30T12:00:00.000Z',
  };

  it('keeps pay and expenses apart, and says a missing one is not known', () => {
    const { lobbying } = present({
      stateLobbying: [
        reported,
        { ...reported, year: 2025, crossCheck: 'agrees', crossCheckCents: 18_250_000 },
        {
          ...reported,
          scope: 'OH',
          year: 2025,
          crossCheck: 'single_source',
          crossCheckCents: null,
        },
      ],
    });
    expect(lobbying?.employers.map((each) => each.caption)).toEqual([
      'As Fixture Industries Group reported to Washington State',
      'As Fixture Industries Group reported to Ohio',
    ]);
    const [first] = lobbying?.employers ?? [];
    expect(first?.rows.map((row) => row.cells.year.text)).toEqual(['2026', '2025']);
    expect(first?.rows[0]?.cells.pay.text).toBe('$182,500');
    expect(first?.rows[0]?.cells.expenses.text).toBe('Not known yet');
    // Two lists that differ, and the pages both were read from, stay in the answer.
    expect(JSON.stringify(lobbying)).not.toMatch(/another list|as filed|https?:|pdc\.wa\.gov/i);
  });

  it('is left out when nothing is on file', () => {
    expect(present().lobbying).toBeNull();
  });
});

describe('presentCommittee', () => {
  it('builds the page block by block', () => {
    const calls = bind();
    const made = presentCommittee(detail(), t, ctx, calls);
    expect(made.header).toEqual({
      name: NAME,
      asFiled: 'As filed: FIXTURE COMMITTEE A POLITICAL ACTION COMMITTEE',
      fecId: FEC_ID,
    });
    // The name as filed is said only where it differs from the name.
    expect(present({ nameAsFiled: NAME }).header.asFiled).toBeNull();
    // The registration, one row per field, always in the same order.
    expect(made.kind.rows.map((row) => row.label)).toEqual([
      'Type',
      'Designation',
      'Organization type',
      'Multicandidate committee',
      'Lobbyist or registrant committee',
      'Connected organization',
    ]);
    expect(made.kind.rows.map((row) => row.value.text)).toEqual([
      t('funding:fecKind.Q'),
      'Not authorized by a candidate',
      'Corporation',
      t('common:yes'),
      t('common:no'),
      'Fixture Industries Group',
    ]);
    // Each fact is its sentence.
    expect(made.facts?.facts).toEqual([
      `${NAME} reported receiving $1,250,000 from ${FUNDER} in 2025-26, 26.6% of its receipts.`,
      `${FUNDER} describes ${NAME} as 'our affiliated political committee' (fixtureone.example, read Monday, November 2, 2026).`,
    ]);
    // What the committee reported: a figure nobody has is unknown, and a reported zero is a zero.
    expect(made.totals.reported.rows).toEqual([
      {
        id: '2026',
        cells: {
          period: { text: '2025-26', about: false },
          line23: { text: '$455,000', about: false },
          line23Through: { text: 'Wednesday, September 30, 2026', about: false },
          independent: { text: null, about: false },
          independentThrough: { text: null, about: false },
        },
      },
      {
        id: '2024',
        cells: {
          period: { text: '2023-24', about: false },
          line23: { text: '$388,000', about: false },
          line23Through: { text: 'Tuesday, December 31, 2024', about: false },
          independent: { text: '$0', about: false },
          independentThrough: { text: 'Tuesday, December 31, 2024', about: false },
        },
      },
    ]);
    // The official links open through the screen.
    expect(made.links.form).toBe('list');
    expect(made.links.links).toEqual([
      {
        id: '0',
        label: expect.stringContaining(NAME) as string,
        url: `https://www.fec.gov/data/committee/${FEC_ID}/`,
      },
    ]);
    made.links.onOpen(`https://www.fec.gov/data/committee/${FEC_ID}/`);
    expect(calls.onOpenLink).toHaveBeenCalledExactlyOnceWith(
      `https://www.fec.gov/data/committee/${FEC_ID}/`,
    );
    // Where the reading of its filings stands, how many rows are shown and what was corrected are in
    // the answer and not on the page.
    expect(JSON.stringify(made)).not.toMatch(
      /our reading|not known yet|corrected|bulk|committee file|shown here|under review/i,
    );
    expect(made.dropped).toBe(0);
  });

  it('names no person', () => {
    // The shape holds no person: nothing of it is a person's name, a slug or a recipient.
    const sent = detail();
    for (const key of ['person', 'personSlug', 'slug', 'recipient', 'recipients', 'candidate']) {
      expect(keys(sent).has(key), key).toBe(false);
    }
    const made = present();
    const all = strings(made);
    expect(all.length).toBeGreaterThan(30);
    for (const person of PEOPLE) {
      expect(
        all.some((text) => text === person || text.includes(person)),
        person,
      ).toBe(false);
    }
    for (const key of ['person', 'personSlug', 'slug', 'recipient', 'recipients', 'candidate']) {
      expect(keys(made).has(key), key).toBe(false);
    }
    // The only count of officeholders is by chamber: two numbers per row, and no cell of names.
    expect(made.totals.reach.columns.map((column) => column.id)).toEqual([
      'period',
      'kind',
      'house',
      'senate',
    ]);
    for (const row of made.totals.reach.rows) {
      expect(Object.keys(row.cells)).toEqual(['period', 'kind', 'house', 'senate']);
      expect(row.cells.house?.text).toMatch(/^\d+$/);
      expect(row.cells.senate?.text).toMatch(/^\d+$/);
    }
    expect(made.totals.reach.note).toBe(
      'Counts of officeholders, by chamber. No names are listed here.',
    );
    // No link of the page leads to a person's page.
    for (const text of all) {
      expect(text.startsWith('/c/'), text).toBe(false);
    }
  });

  it('transfer links only with a page', () => {
    const { transfers } = present();
    expect(transfers?.rows).toEqual([
      {
        id: '0',
        period: '2025-26',
        to: { label: 'Fixture Committee B', href: '/committees/C00000002' },
        amount: '$50,000',
      },
      // A committee with no page here is its name alone.
      {
        id: '1',
        period: '2025-26',
        to: { label: 'Fixture Committee C', href: null },
        amount: '$25,000',
      },
      // And one with no FEC id has no address to open, whatever the flag says.
      {
        id: '2',
        period: '2023-24',
        to: { label: 'Fixture Committee D', href: null },
        amount: '$10,000',
      },
    ]);
    expect(transfers?.columns.map((column) => column.header)).toEqual(['To', 'Amount']);
    // A committee that reported no transfer has no such block.
    expect(present({ transfers: [] }).transfers).toBeNull();
  });

  it('unknown codes use the other form', () => {
    const made = present({
      fecKind: {
        committeeType: '9',
        designation: '9',
        organisationType: '9',
        isLobbyistRegistrant: null,
        isMulticandidate: null,
      },
      connectedOrganisation: null,
    });
    const [type, designation, orgType] = made.kind.rows;
    // A code this build has no words for reads as its family's "other", never as the code.
    expect(type?.value.text).toBe(t('funding:fecKind.other'));
    expect(designation?.value.text).toBe('Other');
    expect(orgType?.value.text).toBe(t('funding:ui.orgType.other'));
    expect(strings(made.kind)).not.toContain('9');
    // What the FEC's file leaves empty has no row: never "No", and never a row of nothing.
    expect(made.kind.rows.map((row) => row.label)).toEqual([
      'Type',
      'Designation',
      'Organization type',
    ]);
    const empty = present({
      fecKind: {
        committeeType: null,
        designation: null,
        organisationType: null,
        isLobbyistRegistrant: null,
        isMulticandidate: null,
      },
    });
    expect(empty.kind.rows.map((row) => row.label)).toEqual(['Connected organization']);
    expect(made.dropped).toBe(0);
  });

  it('reach caption uses the shared floor constant', () => {
    const { reach } = present().totals;
    expect(ROW_FLOOR_CENTS).toBe(100_000);
    expect(reach.caption).toBe('Current officeholders with a row of $1,000 or more');
    expect(reach.caption).toBe(
      t('funding:ui.committee.reachCaption', { floorCents: ROW_FLOOR_CENTS, defaultValue: '' }),
    );
  });

  it('the tables keep the order sent and add no total row', () => {
    const { reach, reported } = present().totals;
    // No amount on the page is a sum of two rows sent.
    const amounts = strings(present());
    for (const sum of ['$1,662,500', '$800,500', '$2,050,500', '$843,000']) {
      expect(
        amounts.some((text) => text.includes(sum)),
        sum,
      ).toBe(false);
    }
    expect(reach.rows.map((row) => row.id)).toEqual(['2026-ie_support', '2026-direct']);
    expect(reported.rows.map((row) => row.id)).toEqual(['2026', '2024']);
    // The tables carry the ids the screen's journeys read.
    expect([reported.testID, reach.testID]).toEqual([
      'committee.totals-reported',
      'committee.reach',
    ]);
    // A kind this build has no words for is left out and counted, never printed as its code.
    const newerKind = present({
      reach: [
        ...detail().reach,
        // Every channel of this build has words, so the newer kind is one a later build adds.
        {
          cycle: 2026,
          channel: 'newer_channel' as CommitteeDetail['reach'][number]['channel'],
          house: 1,
          senate: 2,
        },
      ],
    });
    expect(newerKind.totals.reach.rows).toHaveLength(2);
    expect(newerKind.dropped).toBe(1);
    expect(strings(newerKind).some((text) => text.includes('newer_channel'))).toBe(false);
  });

  it('a period nobody knows has no row, and spending nobody knows has no column', () => {
    const nothing = { line23Cents: null, line23Through: null, ieCents: null, ieThrough: null };
    const [known] = detail().reported;
    if (known === undefined) throw new Error('the fixture has a period');
    const { reported } = present({ reported: [{ ...nothing, cycle: 2028 }, known] }).totals;
    expect(reported.rows.map((row) => row.id)).toEqual(['2026']);
    expect(reported.columns.map((column) => column.id)).toEqual([
      'period',
      'line23',
      'line23Through',
    ]);
    expect(present({ reported: [{ ...nothing, cycle: 2028 }] }).totals.reported.rows).toEqual([]);
  });

  it('a held fact is simply absent', () => {
    // The server leaves a held fact out: the page says nothing in its place.
    const calls = bind();
    const made = presentCommittee(detail({ facts: [OWN_WORDS] }), t, ctx, calls);
    expect(made.facts?.facts).toHaveLength(1);
    expect(made.facts?.facts[0]).toContain('our affiliated political committee');
    expect(strings(made).some((text) => /under review/i.test(text))).toBe(false);
    expect(made.dropped).toBe(0);
    // With every fact held or none sent there is no block at all, and no sentence for none.
    const none = presentCommittee(detail({ facts: [] }), t, ctx, calls);
    expect(none.facts).toBeNull();
    expect(none.dropped).toBe(0);
    // A fact with a sentence this build cannot word is left out too, and counted.
    const newerFact = present({ facts: [{ ...FUNDED, line: newer('money.from_a_newer_server') }] });
    expect(newerFact.facts).toBeNull();
    expect(newerFact.dropped).toBe(1);
  });
});

describe('the props of the components', () => {
  it('case 16: no props type carries a vote key', () => {
    // No props type of the committee, dispute and method components can carry a vote: none has a
    // key a vote would use.
    type VoteKey = 'vote' | 'option' | 'tallies' | 'partyTallies' | 'counted' | 'motion';
    type Element<T> = T extends readonly (infer Item)[] ? Item : never;
    type Table = MethodTableProps;
    type Keys =
      | keyof CommitteeHeaderProps
      | keyof CommitteeFactsProps
      | keyof CommitteeTotalsProps
      | keyof CommitteeTotalsProps['reach']
      | keyof CommitteeTotalsProps['partTestIDs']
      | keyof LabelChangeRowProps
      | keyof NonNullable<LabelChangeRowProps['subject']>
      | keyof MethodSectionProps
      | keyof Table
      | keyof Element<Table['columns']>
      | keyof Element<Table['rows']>;
    expectTypeOf<Extract<Keys, VoteKey>>().toEqualTypeOf<never>();
    // The check bites: a props type with such a key would fail it.
    expectTypeOf<Extract<Keys | 'tallies', VoteKey>>().toEqualTypeOf<'tallies'>();
    // And at run time, on what the presenter makes.
    const made = keys(present());
    for (const key of ['vote', 'option', 'tallies', 'partyTallies', 'counted', 'motion']) {
      expect(made.has(key), key).toBe(false);
    }
    expect(made.has('reach')).toBe(true);
  });
});

type Topic = CommitteeDetail['topics'][number];
type ListItem = TopicMoneyList['items'][number];

function topic(issueId: string, topicName: string, basisLine: RenderedLine, held = false): Topic {
  return {
    issueId,
    topicName,
    basis: 'name',
    line: basisLine,
    underReview: held,
    itemUrl: `/committees/${FEC_ID}?topic=${issueId}`,
    reportTarget: { targetType: 'entity_topic_link', targetKey: `fixture-topic-key-${issueId}` },
  };
}

const BY_NAME = topic(
  'schools',
  'Fixture Topic C',
  line('money.basis_name', { term: 'fixture term one' }),
);
const BY_OWN_STATEMENT = topic(
  'climate',
  'Fixture Topic A',
  line('money.basis_own_statement', {
    quote: 'a committee that supports fixture program A',
    site: 'fixture-committee-a.example',
    readOn: '2027-03-01',
  }),
);
const BY_CONNECTED_ORG = topic(
  'healthcare',
  'Fixture Topic B',
  line('money.basis_connected_org', {
    organization: 'Fixture Industries Group',
    quote: 'we work for fixture program B',
    site: 'fixture-industries-group.example',
    readOn: '2027-03-02',
  }),
);

const LIST_ITEM: ListItem = {
  key: `fec:${FEC_ID}`,
  fecId: FEC_ID,
  name: NAME,
  basis: 'own_statement',
  line: BY_OWN_STATEMENT.line,
  reviewedOn: '2027-03-03',
  underReview: false,
  itemUrl: `/committees/${FEC_ID}?topic=climate`,
  reportTarget: { targetType: 'entity_topic_link', targetKey: 'fixture-topic-key-climate' },
};

describe('presentCommitteeTopics', () => {
  it('no topics, no block', () => {
    expect(presentCommitteeTopics([], t)).toBeNull();
  });

  it('each topic is its neutral name, in the order sent, and nothing of why it is there', () => {
    const block = presentCommitteeTopics([BY_NAME, BY_OWN_STATEMENT, BY_CONNECTED_ORG], t);
    expect(block).toEqual({
      title: 'Topics',
      // Not by name and not by issue id: as the server sent them.
      entries: [
        { issueId: 'schools', name: 'Fixture Topic C', testID: 'committee.topic-0' },
        { issueId: 'climate', name: 'Fixture Topic A', testID: 'committee.topic-1' },
        { issueId: 'healthcare', name: 'Fixture Topic B', testID: 'committee.topic-2' },
      ],
    });
  });

  it('a held placement is left out, and each other keeps the id of its place', () => {
    const held = { ...BY_OWN_STATEMENT, underReview: true };
    expect(presentCommitteeTopics([held, BY_NAME], t)?.entries).toEqual([
      { issueId: 'schools', name: 'Fixture Topic C', testID: 'committee.topic-1' },
    ]);
    expect(presentCommitteeTopics([held], t)).toBeNull();
  });
});

describe('presentBasisSheet', () => {
  const onClose = (): void => undefined;
  const bind = {
    committeeHref: (fecId: string): string => `/committees/${fecId}`,
    onClose,
    testID: 'method.basis-sheet',
  };

  it('the basis sheet carries the review date', () => {
    const props = presentBasisSheet(LIST_ITEM, 'Fixture Topic A', t, bind);
    expectTypeOf(props).toEqualTypeOf<BasisSheetProps>();
    expect(props).toEqual({
      open: true,
      onClose,
      title: NAME,
      topic: 'Fixture Topic A',
      basis:
        "On this topic's list because its own description says: 'a committee that supports fixture program A' (fixture-committee-a.example, read Monday, March 1, 2027).",
      underReview: null,
      reviewedOn: 'Reviewed Wednesday, March 3, 2027',
      committee: { label: NAME, href: `/committees/${FEC_ID}` },
      testID: 'method.basis-sheet',
    });
  });

  it('a held placement carries nothing of its basis', () => {
    const props = presentBasisSheet(
      { ...LIST_ITEM, underReview: true },
      'Fixture Topic A',
      t,
      bind,
    );
    expect(props.underReview).toBe('Under review');
    expect(props.basis).toBeNull();
    expect(props.reviewedOn).toBeNull();
    // The committee is still named, and its page is still the way on.
    expect(props.title).toBe(NAME);
    expect(props.committee).toEqual({ label: NAME, href: `/committees/${FEC_ID}` });
  });

  it('a basis this build has no words for is left out', () => {
    const props = presentBasisSheet(
      { ...LIST_ITEM, line: newer('money.basis_from_a_newer_server') },
      'Fixture Topic A',
      t,
      bind,
    );
    expect(props.basis).toBeNull();
    expect(props.underReview).toBeNull();
    expect(props.reviewedOn).toBe('Reviewed Wednesday, March 3, 2027');
  });
});

describe('lobbying registration', () => {
  const registrant = { name: 'Fixture Advocacy Group LLC', issueCodes: ['BUD', 'HCR', 'TAX'] };

  it('the registrant block', () => {
    expect(present({ registrant }).registrant).toEqual({
      title: 'Lobbying registration',
      testID: 'committee.registrant',
      rows: [
        {
          label: 'Registrant',
          value: { text: 'Fixture Advocacy Group LLC', about: false },
          testID: 'committee.registrant-name',
        },
        {
          label: 'Issue codes it reported',
          value: { text: 'BUD, HCR, and TAX', about: false },
          testID: 'committee.registrant-codes',
        },
      ],
    });
  });

  it('codes nobody read have no row', () => {
    for (const issueCodes of [null, []]) {
      const page = present({ registrant: { ...registrant, issueCodes } });
      expect(page.registrant?.rows.map((row) => row.label)).toEqual(['Registrant']);
    }
  });

  it('no registrant, no block', () => {
    expect(present().registrant).toBeNull();
  });
});
