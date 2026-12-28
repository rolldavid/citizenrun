import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FORBIDDEN_RECORD_KEYS } from '../record/forbidden-keys.ts';
import * as funding from './funding.ts';
import {
  CommitteeDetailSchema,
  CommitteeStateLobbyingSchema,
  MoneyGiftsSchema,
  MoneyPeriodSchema,
  OwnSpendingSchema,
  PersonMoneyQuerySchema,
  PersonMoneyRowsQuerySchema,
  PersonMoneySchema,
  StateLobbyingLineSchema,
  TopicMoneyListQuerySchema,
  TopicMoneyListSchema,
  TotalsCheckSchema,
} from './funding.ts';
import { TrackRecordFundingSchema } from './race-money.ts';
import { RecordPageDataSchema } from './record-page-data.ts';
import type {
  CommitteeDetail,
  CommitteeStateLobbying,
  MoneyGroup,
  MoneyPeriod,
  MoneyRow,
  PersonMoney,
  StateLobbyingLine,
  TopicMoneyList,
} from './funding.ts';

// Fixture values only: no committee, person or amount here is real.
const PERSON_ID = '01890a5d-ac96-774b-bcce-b302099a8057';

/** Every property name a JSON Schema declares, at any depth. */
function propertyNames(node: unknown, found: Set<string> = new Set()): Set<string> {
  if (Array.isArray(node)) {
    for (const item of node) {
      propertyNames(item, found);
    }
  } else if (typeof node === 'object' && node !== null) {
    for (const [key, child] of Object.entries(node)) {
      if (key === 'properties' && typeof child === 'object' && child !== null) {
        for (const name of Object.keys(child)) {
          found.add(name);
        }
      }
      propertyNames(child, found);
    }
  }
  return found;
}

function row(
  group: string,
  channel: MoneyRow['channel'],
  recipientKind: MoneyRow['recipientKind'],
): MoneyRow {
  const key = `fixture:${group}:1`;
  return {
    key,
    reportTarget: { targetType: 'money_row', targetKey: key },
    channel,
    recipientKind,
    recipientCommittee: { fecId: 'C00000001', name: 'FIXTURE FOR CONGRESS' },
    committee: {
      key: 'fec:C00000002',
      fecId: 'C00000002',
      name: 'Fixture Committee A PAC',
      nameAsFiled: 'FIXTURE COMMITTEE A PAC',
      fecKind: 'Q',
      designation: 'U',
      hasPage: true,
    },
    cycle: 2026,
    election: channel.startsWith('ie_') ? 'general' : null,
    amountCents: 500000,
    count: 2,
    smallGroup: false,
    underFloor: false,
    line: {
      template: 'money.direct',
      values: {
        committee: 'Fixture Committee A PAC',
        amountCents: 500000,
        recipientCommittee: 'FIXTURE FOR CONGRESS',
        cycle: 2026,
      },
    },
    sideLine: {
      template: 'money.limit_multicandidate',
      values: { committee: 'Fixture Committee A PAC', limitCents: 500000 },
    },
    notes: [],
    filerStatus: 'reconciled',
    filerAsOf: null,
    through: '2026-06-30',
    links: [
      {
        label: {
          template: 'money.link_committee',
          values: { committee: 'Fixture Committee A PAC' },
        },
        url: 'https://www.fec.gov/data/committee/C00000002/',
        host: 'www.fec.gov',
      },
    ],
    underReview: false,
    matchedByName: false,
    itemUrl: `/c/fixture-person/funding#${key}`,
  };
}

function group(name: MoneyGroup['group'], rows: MoneyRow[]): MoneyGroup {
  return { group: name, heading: null, rows, rowCount: rows.length, showAll: null };
}

const PERSON_MONEY: PersonMoney = {
  personId: PERSON_ID,
  name: 'Fixture Person',
  scope: 'federal',
  scopes: ['federal'],
  scopeViews: [
    { scope: 'federal', level: 'federal', name: null, system: 'Federal Election Commission' },
  ],
  coverage: 'covered',
  coverageLine: null,
  coverageUrl: null,
  seat: null,
  defaultCycle: 2026,
  periods: [
    {
      cycle: 2026,
      soFar: false,
      heading: null,
      coverage: 'covered',
      coverageLine: null,
      coverageUrl: null,
      role: 'officeholder',
      through: '2026-06-30',
      sourceUrl: null,
      raised: {
        template: 'money.raised',
        values: { name: 'Fixture Person', totalCents: 120000000, cycle: 2026 },
      },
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
      groups: [
        group('campaign', [row('campaign', 'direct', 'campaign')]),
        group('earmarked', [row('earmarked', 'earmarked_through', 'campaign')]),
        {
          ...group('others', [row('others', 'ie_support', 'campaign')]),
          heading: { template: 'money.others_heading', values: { name: 'Fixture Person' } },
        },
        group('leadership', [row('leadership', 'direct', 'leadership_pac')]),
        group('jfc', [row('jfc', 'via_jfc', 'jfc')]),
      ],
      ownSpending: null,
      spending: null,
      totalsCheck: null,
      ieNone: null,
      noneItemUrls: { ie: null, committeeMoney: null },
      noneReportTargets: { ie: null, committeeMoney: null },
    },
  ],
  history: [],
  notShown: null,
  stateSummary: null,
  asFiled: false,
  stateSiteUrl: null,
  lobbying: [],
  footer: { template: 'money.limits', values: {} },
  itemUrl: '/c/fixture-person/funding',
};

const COMMITTEE: CommitteeDetail = {
  key: 'fec:C00000002',
  fecId: 'C00000002',
  name: 'Fixture Committee A PAC',
  nameAsFiled: 'FIXTURE COMMITTEE A PAC',
  fecKind: {
    committeeType: 'Q',
    designation: 'U',
    organisationType: null,
    isLobbyistRegistrant: null,
    isMulticandidate: true,
  },
  connectedOrganisation: null,
  reportTarget: { targetType: 'entity_platform', targetKey: 'fec:C00000002' },
  topics: [],
  facts: [],
  reported: [
    {
      cycle: 2026,
      line23Cents: 900000,
      line23Through: '2026-06-30',
      ieCents: null,
      ieThrough: null,
    },
  ],
  shownTotals: [{ cycle: 2026, channel: 'direct', amountCents: 500000, rows: 1 }],
  reach: [{ cycle: 2026, channel: 'direct', house: 1, senate: 0 }],
  transfers: [
    {
      cycle: 2026,
      to: { key: 'fec:C00000003', fecId: 'C00000003', name: 'Fixture Committee B', hasPage: false },
      amountCents: 100000,
    },
  ],
  filers: [
    {
      cycle: 2026,
      line23Status: 'reconciled',
      spendStatus: null,
      filerAsOf: null,
      notShown: false,
    },
  ],
  registrant: null,
  sources: [],
  campaignOf: null,
  stateLobbying: [],
  links: [],
  changes: [],
  itemUrl: '/committees/C00000002',
};

const ROWS_QUERY = { cycle: '2026', channel: 'direct', recipientKind: 'campaign' };

describe('funding shapes', () => {
  it("a person's funding parses", () => {
    expect(PersonMoneySchema.parse(PERSON_MONEY)).toEqual(PERSON_MONEY);
    const groups = PERSON_MONEY.periods[0]?.groups.map((g) => g.group);
    expect(groups).toEqual(['campaign', 'earmarked', 'others', 'leadership', 'jfc']);
  });

  it('no funding shape holds a forbidden key', () => {
    const schemas: Array<[string, z.ZodType]> = [];
    for (const [name, value] of Object.entries(funding)) {
      if (value instanceof z.ZodType) {
        schemas.push([name, value]);
      }
    }
    expect(schemas.length).toBeGreaterThan(10);
    const forbidden: readonly string[] = FORBIDDEN_RECORD_KEYS;
    for (const [name, schema] of schemas) {
      const names = propertyNames(z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' }));
      expect(
        [...names].filter((key) => forbidden.includes(key)),
        name,
      ).toEqual([]);
    }
    // The walk sees nested properties.
    const nested = propertyNames(z.toJSONSchema(PersonMoneySchema));
    expect(nested.has('recipientCommittee')).toBe(true);
    expect(nested.has('targetKey')).toBe(true);
  });

  it('an odd cycle is refused', () => {
    expect(PersonMoneyQuerySchema.safeParse({ cycle: '2025' }).success).toBe(false);
    expect(PersonMoneyQuerySchema.parse({ cycle: '2026' })).toEqual({ cycle: 2026 });
    expect(PersonMoneyRowsQuerySchema.safeParse({ ...ROWS_QUERY, cycle: '2027' }).success).toBe(
      false,
    );
  });

  it('thirteen channels are refused', () => {
    const twelve = funding.MoneyChannelSchema.options.join(',');
    expect(PersonMoneyRowsQuerySchema.safeParse({ ...ROWS_QUERY, channel: twelve }).success).toBe(
      true,
    );
    expect(
      PersonMoneyRowsQuerySchema.safeParse({ ...ROWS_QUERY, channel: `${twelve},direct` }).success,
    ).toBe(false);
    expect(
      PersonMoneyRowsQuerySchema.safeParse({ ...ROWS_QUERY, channel: 'direct,direct' }).success,
    ).toBe(false);
  });

  it('an unknown channel is refused', () => {
    expect(
      PersonMoneyRowsQuerySchema.safeParse({ ...ROWS_QUERY, channel: 'direct,gift' }).success,
    ).toBe(false);
    expect(PersonMoneyRowsQuerySchema.safeParse({ ...ROWS_QUERY, channel: '' }).success).toBe(
      false,
    );
  });

  it('a committee filter that is not an entity key is refused', () => {
    expect(
      PersonMoneyRowsQuerySchema.safeParse({ ...ROWS_QUERY, committee: 'fec:C123' }).success,
    ).toBe(false);
    expect(
      PersonMoneyRowsQuerySchema.safeParse({
        ...ROWS_QUERY,
        committee: 'fec:C00000002,fec:C00000003',
      }).success,
    ).toBe(true);
  });

  it('limit 51 is refused and the default is 25', () => {
    expect(PersonMoneyRowsQuerySchema.safeParse({ ...ROWS_QUERY, limit: '51' }).success).toBe(
      false,
    );
    expect(PersonMoneyRowsQuerySchema.parse(ROWS_QUERY).limit).toBe(25);
  });

  it('a request drops unknown keys', () => {
    expect(PersonMoneyRowsQuerySchema.parse({ ...ROWS_QUERY, extra: 'x' })).not.toHaveProperty(
      'extra',
    );
  });

  it('a committee with no topic and no registrant parses', () => {
    expect(CommitteeDetailSchema.parse(COMMITTEE)).toEqual(COMMITTEE);
  });

  it('an unreconciled filer with no ratio parses on the method page', () => {
    const notShown = {
      cycle: 2026,
      committee: { key: 'fec:C00000002', name: 'Fixture Committee A PAC' },
      differenceBp: null,
      line: {
        template: 'money.not_shown_item',
        values: { committee: 'Fixture Committee A PAC', differenceBp: null },
      },
    };
    const method = {
      ruleM: {
        directCents: 50000000,
        independentCents: 100000000,
        earmarkedCents: 100000000,
        cycles: [2024, 2026],
      },
      thresholds: {
        rowFloorCents: 100000,
        smallGroup: 5,
        medianMinCampaigns: 10,
        shortListDirectMinCents: 1000000,
        shortListDirectMax: 10,
        shortListSpendingMinCents: 1000000,
        typeBreakdownMinBp: 500,
      },
      platforms: [],
      filersByStatus: [],
      notShown: [notShown],
      topics: null,
      loaded: null,
      donorCategories: null,
    };
    // An older API sends no places: its answer is read all the same, with none made up.
    expect(funding.MoneyMethodSchema.parse(method)).toEqual(method);
    const page = {
      v: 1,
      route: 'how_we_count',
      params: {},
      mode: 'placeholder',
      data: { money: method, rubric: null },
    };
    expect(RecordPageDataSchema.parse(page)).toEqual(page);
    const place = {
      scope: 'WA',
      level: 'state',
      name: 'Fixture WA',
      system: null,
      status: 'loaded',
      cycles: [2026, 2024],
      through: '2026-10-31',
      checkedAt: '2026-11-20T09:00:00.000Z',
      linked: null,
      siteUrl: 'https://money.example.org/',
    };
    const withPlaces = { ...method, places: [place] };
    expect(funding.MoneyMethodSchema.parse(withPlaces)).toEqual(withPlaces);
    expect(
      funding.MoneyMethodSchema.safeParse({ ...method, places: [{ ...place, status: 'x' }] })
        .success,
    ).toBe(false);
    const withScheme = {
      ...method,
      donorCategories: {
        schemeVersion: 'fixture-1',
        categories: [
          {
            code: 'naics-11',
            kind: 'industry',
            name: 'Fixture category 1',
            basisCode: '11',
            basisUrl: 'https://www.census.gov/naics/',
          },
        ],
        split: [
          {
            scope: 'federal',
            cycle: 2026,
            givers: 'individuals',
            ruleBp: 6000,
            modelBp: 1000,
            reviewBp: 0,
            filedCodeBp: 0,
            notClassifiedBp: 3000,
          },
        ],
      },
    };
    expect(funding.MoneyMethodSchema.parse(withScheme)).toEqual(withScheme);
    const badKind = {
      ...withScheme,
      donorCategories: {
        ...withScheme.donorCategories,
        categories: [{ ...withScheme.donorCategories.categories[0], kind: 'sector' }],
      },
    };
    expect(funding.MoneyMethodSchema.safeParse(badKind).success).toBe(false);
  });
});

const TOPIC_LIST: TopicMoneyList = {
  issueId: 'rent-housing',
  topicName: 'Fixture topic',
  subject: 'Fixture subject',
  scanTerms: ['fixture term'],
  exclusions: [],
  counts: { queued: 2, listed: 1, rejected: 3 },
  live: true,
  items: [
    {
      key: 'fec:C00000002',
      fecId: 'C00000002',
      name: 'Fixture Committee A PAC',
      basis: 'name',
      line: { template: 'money.basis_name', values: { term: 'fixture term' } },
      reviewedOn: '2026-10-01',
      underReview: false,
      itemUrl: '/committees/C00000002',
      reportTarget: { targetType: 'entity_topic_link', targetKey: 'fec:C00000002|rent-housing' },
    },
  ],
  nextCursor: null,
};

// A state scope's period, its rows and a federal period's Form 3L row and platform totals.

function period(
  cycle: number,
  groups: MoneyGroup[],
  platformTotals: MoneyPeriod['platformTotals'],
): MoneyPeriod {
  return {
    cycle,
    soFar: false,
    heading: null,
    coverage: 'covered',
    coverageLine: null,
    coverageUrl: null,
    role: 'officeholder',
    through: null,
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
    platformTotals,
    sources: null,
    sourceLines: null,
    groups,
    ownSpending: null,
    spending: null,
    totalsCheck: null,
    ieNone: null,
    noneItemUrls: { ie: null, committeeMoney: null },
    noneReportTargets: { ie: null, committeeMoney: null },
  };
}

const STATE_ROW: MoneyRow = {
  ...row('state', 'state_direct', 'campaign'),
  key: 'fixture:state:WA:1',
  reportTarget: { targetType: 'money_row', targetKey: 'fixture:state:WA:1' },
  recipientCommittee: { fecId: 'FIXTURE-FILER-1', name: 'Fixture Campaign Account' },
  committee: {
    key: 'fixture:entity:1',
    fecId: null,
    name: 'Fixture Org',
    nameAsFiled: 'FIXTURE ORG',
    fecKind: null,
    designation: null,
    hasPage: false,
  },
  cycle: 2025,
  line: {
    template: 'money.state_row',
    values: { entity: 'Fixture Org', amountCents: 250000, count: 2 },
  },
  sideLine: null,
  filerStatus: 'complete',
  links: [
    {
      label: { template: 'money.link_state_report', values: { agency: 'Fixture Agency' } },
      url: 'https://cf.example.test/report/1',
      host: 'cf.example.test',
    },
  ],
  matchedByName: true,
  itemUrl: '/c/fixture-person/funding#fixture:state:WA:1',
};

const STATE_MONEY: PersonMoney = {
  ...PERSON_MONEY,
  scope: 'WA',
  scopes: ['federal', 'WA'],
  scopeViews: [
    { scope: 'federal', level: 'federal', name: null, system: 'Federal Election Commission' },
    { scope: 'WA', level: 'state', name: 'Fixture State', system: 'Fixture Disclosure Agency' },
  ],
  defaultCycle: 2025,
  periods: [period(2025, [group('others', []), group('state', [STATE_ROW])], [])],
  notShown: null,
  stateSummary: {
    template: 'money.state_summary',
    values: {
      from: '2025-01-01',
      to: '2025-12-31',
      name: 'Fixture Person',
      totalCents: 9000000,
      agency: 'Fixture Agency',
      orgBp: 5000,
      partyBp: 1000,
      individualsBp: 4000,
      floorCents: 100000,
    },
  },
  asFiled: true,
  stateSiteUrl: 'https://cf.example.test/search',
};

const BUNDLED_ROW: MoneyRow = {
  ...row('bundled', 'bundled_3l', 'campaign'),
  line: {
    template: 'money.bundled',
    values: {
      recipientCommittee: 'FIXTURE FOR CONGRESS',
      committee: 'Fixture Committee A PAC',
      amountCents: 2500000,
      periodFrom: '2026-01-01',
      periodTo: '2026-06-30',
      thresholdCents: 2350000,
    },
  },
  sideLine: null,
  links: [
    {
      label: {
        template: 'money.link_form3l',
        values: {
          recipientCommittee: 'FIXTURE FOR CONGRESS',
          periodFrom: '2026-01-01',
          periodTo: '2026-06-30',
        },
      },
      url: 'https://docquery.fec.gov/cgi-bin/forms/C00000001/1000001/',
      host: 'docquery.fec.gov',
    },
  ],
};

function platformTotal(platform: string, amountCents: number) {
  return {
    template: 'money.platform_total' as const,
    values: { platform, amountCents, cycle: 2026 },
  };
}

describe('state scopes, Form 3L rows and platform totals', () => {
  it('an odd cycle with a state scope is accepted', () => {
    expect(PersonMoneyQuerySchema.parse({ cycle: '2025', scope: 'VA' })).toEqual({
      cycle: 2025,
      scope: 'VA',
    });
  });

  it('an odd cycle with the federal scope is refused', () => {
    const result = PersonMoneyQuerySchema.safeParse({ cycle: '2025', scope: 'federal' });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['cycle']]);
    expect(PersonMoneyQuerySchema.parse({ cycle: '2026', scope: 'federal' })).toEqual({
      cycle: 2026,
      scope: 'federal',
    });
    expect(PersonMoneyQuerySchema.safeParse({ cycle: '2025', scope: 'wa' }).success).toBe(false);
  });

  it('the rows query takes an odd cycle for a state scope', () => {
    const query = {
      cycle: '2025',
      scope: 'WA',
      channel: 'state_direct',
      recipientKind: 'campaign',
    };
    expect(PersonMoneyRowsQuerySchema.parse(query)).toEqual({
      cycle: 2025,
      scope: 'WA',
      channel: 'state_direct',
      recipientKind: 'campaign',
      limit: 25,
    });
    const federal = PersonMoneyRowsQuerySchema.safeParse({ ...query, scope: 'federal' });
    expect(federal.error?.issues.map((issue) => issue.path)).toEqual([['cycle']]);
  });

  it('a state period parses', () => {
    expect(PersonMoneySchema.parse(STATE_MONEY)).toEqual(STATE_MONEY);
    expect(
      PersonMoneySchema.safeParse({ ...STATE_MONEY, stateSiteUrl: 'http://cf.example.test/search' })
        .success,
    ).toBe(false);
    expect(PersonMoneySchema.safeParse({ ...STATE_MONEY, scopes: [] }).success).toBe(false);
  });

  it('a bundled group parses', () => {
    const money = {
      ...PERSON_MONEY,
      periods: [period(2026, [group('others', []), group('bundled', [BUNDLED_ROW])], [])],
    };
    expect(PersonMoneySchema.parse(money)).toEqual(money);
  });

  it('a period with platform totals parses', () => {
    const money = {
      ...PERSON_MONEY,
      periods: [
        period(
          2026,
          [group('others', [])],
          [
            platformTotal('Fixture Platform One', 1250000),
            platformTotal('Fixture Platform Two', 800000),
          ],
        ),
      ],
    };
    expect(PersonMoneySchema.parse(money)).toEqual(money);
    expect(PersonMoneySchema.parse(STATE_MONEY).periods[0]?.platformTotals).toEqual([]);
  });

  it('a state period carries its totals check, the conflict line with both figures', () => {
    const check = {
      agreement: 'conflict' as const,
      rowsCents: 1_000_000,
      secondSourceCents: 1_010_000,
      secondSourceUrl: 'https://cf.example.test/report/1',
      line: {
        template: 'money.totals_conflict' as const,
        values: {
          name: 'Fixture Person',
          agency: 'Fixture State Ethics Agency',
          rowsCents: 1_000_000,
          secondSourceCents: 1_010_000,
          from: '2024-01-01',
          to: '2025-12-31',
        },
      },
    };
    expect(TotalsCheckSchema.parse(check)).toEqual(check);
    const [first] = STATE_MONEY.periods;
    const withCheck = { ...first, totalsCheck: check };
    expect(MoneyPeriodSchema.parse(withCheck)).toEqual(withCheck);
    const noSecond = {
      agreement: 'no_second_source' as const,
      rowsCents: 1_000_000,
      secondSourceCents: null,
      secondSourceUrl: null,
      line: null,
    };
    expect(TotalsCheckSchema.parse(noSecond)).toEqual(noSecond);
    expect(TotalsCheckSchema.safeParse({ ...check, agreement: 'adjusted' }).success).toBe(false);
    expect(
      TotalsCheckSchema.safeParse({ ...check, secondSourceUrl: 'http://cf.example.test/r' })
        .success,
    ).toBe(false);
    const withoutCheck = Object.fromEntries(
      Object.entries(first ?? {}).filter(([key]) => key !== 'totalsCheck'),
    );
    expect(MoneyPeriodSchema.safeParse(withoutCheck).success).toBe(false);
  });

  it('a period carries its own spending, the lines rendered and no text field', () => {
    const own = {
      heading: {
        template: 'money.own_spending_heading' as const,
        values: { name: 'Fixture Person', cycle: 2026, totalCents: 1_550_000 },
      },
      totalCents: 1_550_000,
      secondSourceCents: 2_000_000,
      agreement: 'agrees' as const,
      notItemised: {
        template: 'money.own_spending_not_itemised' as const,
        values: { cents: 450_000 },
      },
      conflict: null,
      lines: [
        {
          purpose: 'advertising' as const,
          cents: 1_500_000,
          count: 2,
          basis: 'filed_code' as const,
          line: {
            template: 'money.own_spending_line' as const,
            values: { purpose: 'advertising', cents: 1_500_000, count: 2 },
          },
        },
      ],
      through: '2026-09-30',
      links: [
        {
          label: { template: 'money.link_own_spending' as const, values: {} },
          url: 'https://www.fec.gov/data/disbursements/?committee_id=C99999811&two_year_transaction_period=2026',
          host: 'www.fec.gov',
        },
      ],
    };
    // An older API sends no joined sum: its answer is read all the same.
    expect(OwnSpendingSchema.parse(own)).toEqual(own);
    const joined = {
      purposes: ['travel' as const, 'events' as const],
      cents: 90_000,
      count: 4,
      line: { template: 'money.own_spending_joined' as const, values: { cents: 90_000, count: 4 } },
    };
    for (const each of [null, joined]) {
      expect(OwnSpendingSchema.safeParse({ ...own, joined: each }).success).toBe(true);
    }
    expect(
      OwnSpendingSchema.safeParse({ ...own, joined: { ...joined, purposes: ['travel'] } }).success,
    ).toBe(false);
    const [first] = PERSON_MONEY.periods;
    const withOwn = { ...first, ownSpending: own };
    expect(MoneyPeriodSchema.parse(withOwn)).toEqual(withOwn);
    expect(
      OwnSpendingSchema.safeParse({
        ...own,
        lines: [{ ...own.lines[0], purpose: 'staff' }],
      }).success,
    ).toBe(false);
    expect(OwnSpendingSchema.safeParse({ ...own, agreement: 'adjusted' }).success).toBe(false);
    const withoutOwn = Object.fromEntries(
      Object.entries(first ?? {}).filter(([key]) => key !== 'ownSpending'),
    );
    expect(MoneyPeriodSchema.safeParse(withoutOwn).success).toBe(false);
  });

  it('a period without platform totals is refused', () => {
    const [first] = PERSON_MONEY.periods;
    const withoutTotals = Object.fromEntries(
      Object.entries(first ?? {}).filter(([key]) => key !== 'platformTotals'),
    );
    expect(PersonMoneySchema.safeParse({ ...PERSON_MONEY, periods: [withoutTotals] }).success).toBe(
      false,
    );
  });

  it('a registrant parses and a lobbyist key is refused', () => {
    for (const registrant of [
      { name: 'Fixture Registrant', issueCodes: ['DEF', 'FOR'] },
      { name: 'Fixture Registrant', issueCodes: null },
    ]) {
      const committee = { ...COMMITTEE, registrant };
      expect(CommitteeDetailSchema.parse(committee)).toEqual(committee);
    }
    expect(
      CommitteeDetailSchema.safeParse({ ...COMMITTEE, registrant: { name: '', issueCodes: null } })
        .success,
    ).toBe(false);
    const names = propertyNames(z.toJSONSchema(CommitteeDetailSchema));
    expect(names.has('registrant')).toBe(true);
    expect(names.has('lobbyistName')).toBe(false);
    expect(names.has('lobbyists')).toBe(false);
  });
});

describe('topic lists', () => {
  it('a topic list parses', () => {
    expect(TopicMoneyListSchema.parse(TOPIC_LIST)).toEqual(TOPIC_LIST);
    const unknownBasis = {
      ...TOPIC_LIST,
      items: [{ ...TOPIC_LIST.items[0], basis: 'described_by' }],
    };
    expect(TopicMoneyListSchema.safeParse(unknownBasis).success).toBe(false);
  });

  it('a topic list limit defaults to 50', () => {
    expect(TopicMoneyListQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(TopicMoneyListQuerySchema.safeParse({ limit: '51' }).success).toBe(false);
    expect(TopicMoneyListQuerySchema.parse({ limit: '1', extra: 'x' })).toEqual({ limit: 1 });
  });

  it('no topic list key is a forbidden key', () => {
    const forbidden: readonly string[] = FORBIDDEN_RECORD_KEYS;
    const names = propertyNames(
      z.toJSONSchema(TopicMoneyListSchema, { unrepresentable: 'any', io: 'input' }),
    );
    expect(names.has('reportTarget')).toBe(true);
    expect([...names].filter((key) => forbidden.includes(key))).toEqual([]);
  });
});

const LOBBYING_LINE: StateLobbyingLine = {
  key: 'lobby:ZZ:zz-fixture:1',
  state: 'ZZ',
  kind: 'official_employment',
  year: 2025,
  employerName: 'Fixture Employer 1',
  roleText: 'Legislator',
  benefitKind: 'employment',
  amountCents: 500000,
  amountText: '$5,000',
  sourceUrl: 'https://data.example.test/resource/zz-fixture.json',
  checkedAt: '2026-11-30T12:00:00.000Z',
  line: {
    template: 'money.lobby_employment',
    values: { organization: 'Fixture Employer 1', person: 'Fixture Person', period: 2025 },
  },
};

const EMPLOYER_YEAR: CommitteeStateLobbying = {
  scope: 'ZZ',
  year: 2025,
  employerName: 'Fixture Employer 2',
  compensationCents: 1200000,
  expensesCents: 30000,
  crossCheck: 'conflict',
  crossCheckCents: 1250000,
  sourceUrl: 'https://data.example.test/resource/zz-fixture.json',
  checkedAt: '2026-11-30T12:00:00.000Z',
};

describe('state lobbying shapes', () => {
  it("an official's lobbying line parses and refuses an unknown key", () => {
    expect(StateLobbyingLineSchema.parse(LOBBYING_LINE)).toEqual(LOBBYING_LINE);
    // An older API does not say which state: its line is read all the same.
    const older: Partial<StateLobbyingLine> = { ...LOBBYING_LINE };
    delete older.state;
    expect(StateLobbyingLineSchema.parse(older)).toEqual(older);
    const withSpellings = { ...LOBBYING_LINE, employerNamesAsFiled: ['FIXTURE EMPLOYER 1'] };
    expect(StateLobbyingLineSchema.safeParse(withSpellings).success).toBe(false);
    expect(
      StateLobbyingLineSchema.safeParse({ ...LOBBYING_LINE, kind: 'employer_year' }).success,
    ).toBe(false);
    expect(StateLobbyingLineSchema.safeParse({ ...LOBBYING_LINE, benefitKind: null }).success).toBe(
      false,
    );
  });

  it("a committee's employer year parses and refuses an unknown key", () => {
    expect(CommitteeStateLobbyingSchema.parse(EMPLOYER_YEAR)).toEqual(EMPLOYER_YEAR);
    expect(
      CommitteeStateLobbyingSchema.safeParse({ ...EMPLOYER_YEAR, lobbyist: 'x' }).success,
    ).toBe(false);
    expect(
      CommitteeStateLobbyingSchema.safeParse({ ...EMPLOYER_YEAR, scope: 'federal' }).success,
    ).toBe(false);
  });

  it('the person and committee shapes carry them', () => {
    const money = { ...PERSON_MONEY, lobbying: [LOBBYING_LINE] };
    expect(PersonMoneySchema.parse(money)).toEqual(money);
    const committee = { ...COMMITTEE, stateLobbying: [EMPLOYER_YEAR] };
    expect(CommitteeDetailSchema.parse(committee)).toEqual(committee);
    const withoutLobbying = Object.fromEntries(
      Object.entries(PERSON_MONEY).filter(([key]) => key !== 'lobbying'),
    );
    expect(PersonMoneySchema.safeParse(withoutLobbying).success).toBe(false);
    const extra = { ...PERSON_MONEY, lobbying: [{ ...LOBBYING_LINE, vote: 'yes' }] };
    expect(PersonMoneySchema.safeParse(extra).success).toBe(false);
  });

  it('the line is a named component and the committee item is not', () => {
    const json = JSON.stringify(z.toJSONSchema(PersonMoneySchema));
    expect(StateLobbyingLineSchema.meta()?.id).toBe('StateLobbyingLine');
    expect(CommitteeStateLobbyingSchema.meta()?.id).toBeUndefined();
    expect(json).toContain('employerName');
  });
});

describe('the money depth shapes', () => {
  const PAYEE = {
    key: 'pay:federal:2026:fixture-1',
    line: {
      template: 'money.spend_row' as const,
      values: {
        payee: 'Fixture Print Shop LLC',
        amountCents: 420000,
        purpose: 'materials',
        date: '2026-05-01',
      },
    },
    links: [
      {
        label: { template: 'money.link_spend_report' as const, values: {} },
        url: 'https://fixture.example.test/filing/1',
        host: 'fixture.example.test',
      },
    ],
  };
  const SPENDING = {
    heading: { template: 'money.spend_heading' as const, values: {} },
    purposes: [
      {
        purpose: 'materials' as const,
        total: {
          template: 'money.spend_purpose_total' as const,
          values: { purpose: 'materials', amountCents: 420000 },
        },
        rows: [PAYEE],
      },
    ],
    people: { template: 'money.spend_people' as const, values: { amountCents: 150000 } },
  };
  const SOURCE_LINES = {
    lines: [
      { template: 'money.sources_classified' as const, values: { classifiedBp: 8100 } },
      { template: 'money.sources_individuals' as const, values: { amountCents: 9000000 } },
    ],
    groups: [
      {
        code: 'fixture_industry',
        line: {
          template: 'money.sources_group' as const,
          values: { group: 'Fixture industry', shareBp: 4200 },
        },
      },
      {
        code: 'not_classified',
        line: { template: 'money.sources_unclassified' as const, values: { shareBp: 1900 } },
      },
    ],
    method: { template: 'money.sources_method' as const, values: {} },
  };

  it('a period with its payees and source lines parses', () => {
    const [first] = PERSON_MONEY.periods;
    if (first === undefined) {
      throw new Error('fixture period missing');
    }
    const withDepth = { ...first, spending: SPENDING, sourceLines: SOURCE_LINES };
    expect(MoneyPeriodSchema.parse(withDepth)).toEqual(withDepth);
    expect(funding.MoneySpendingSchema.parse({ ...SPENDING, people: null }).people).toBeNull();
  });

  it('a payee row without its receipt link list or a spending block without its heading is refused', () => {
    const bare: Record<string, unknown> = { ...PAYEE };
    delete bare['links'];
    expect(funding.SpendingPayeeRowSchema.safeParse(bare).success).toBe(false);
    const headless: Record<string, unknown> = { ...SPENDING };
    delete headless['heading'];
    expect(funding.MoneySpendingSchema.safeParse(headless).success).toBe(false);
  });

  it('a scope view names its level and refuses another', () => {
    const local = { scope: 'ZZ-FIX', level: 'local', name: null, system: null };
    expect(funding.MoneyScopeViewSchema.parse(local)).toEqual(local);
    expect(funding.MoneyScopeViewSchema.safeParse({ ...local, level: 'county' }).success).toBe(
      false,
    );
    expect(PersonMoneySchema.safeParse({ ...STATE_MONEY, scopeViews: [] }).success).toBe(false);
  });

  it('no depth shape declares a forbidden key, a donor or a lobbyist', () => {
    const forbidden: readonly string[] = FORBIDDEN_RECORD_KEYS;
    for (const schema of [
      funding.MoneySpendingSchema,
      funding.MoneySourceLinesSchema,
      funding.MoneyScopeViewSchema,
      StateLobbyingLineSchema,
    ]) {
      const names = propertyNames(z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' }));
      expect([...names].filter((key) => forbidden.includes(key))).toEqual([]);
      expect(names.has('lobbyist')).toBe(false);
      expect(names.has('donor')).toBe(false);
    }
  });
});

describe('the gift figures, small-donor money and history', () => {
  const RENDERED = { template: 'money.gifts_covered_all' as const, values: {} };
  const GIFTS = {
    donorCount: 5,
    giftCount: 7,
    averageCents: 12_345,
    medianCents: 10_000,
    through: '2026-06-30',
    thresholdCents: 0,
    thresholdUrl: null,
    lines: { donors: RENDERED, average: RENDERED, covered: RENDERED },
  };

  it('refuses a count of fewer than five', () => {
    expect(MoneyGiftsSchema.parse(GIFTS)).toEqual(GIFTS);
    expect(MoneyGiftsSchema.safeParse({ ...GIFTS, donorCount: 4 }).success).toBe(false);
    expect(MoneyGiftsSchema.safeParse({ ...GIFTS, giftCount: 4 }).success).toBe(false);
  });

  it('a track record is known with a period and only then', () => {
    const period = {
      scope: 'federal',
      level: 'federal' as const,
      scopeName: null,
      cycle: 2026,
      from: null,
      to: null,
      through: '2026-06-30',
      campaignsTogether: null,
      raisedCents: 100,
      smallDonorShareBp: null,
      giftCount: null,
      averageGiftCents: null,
    };
    expect(TrackRecordFundingSchema.safeParse({ status: 'known', period }).success).toBe(true);
    const of = (campaignsTogether: number) =>
      TrackRecordFundingSchema.safeParse({
        status: 'known',
        period: { ...period, campaignsTogether },
      });
    expect([of(1).success, of(2).success]).toEqual([false, true]);
    for (const status of ['not_known', 'off'] as const) {
      expect(TrackRecordFundingSchema.safeParse({ status, period: null }).success).toBe(true);
      expect(TrackRecordFundingSchema.safeParse({ status, period }).success).toBe(false);
    }
    expect(TrackRecordFundingSchema.safeParse({ status: 'known', period: null }).success).toBe(
      false,
    );
  });
});
