import { ROW_FLOOR_CENTS } from '@citizenrun/shared/funding';
import {
  BDonorEntityNameSchema,
  BDonorEntitySchema,
  BMoneyReceiptSchema,
} from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import {
  asContributionRows,
  fakeRepo,
  fakeAdapterData,
  fakeProfile,
} from './__fixtures__/fake/zz-fake-adapter.ts';
import { loadStateDonorTable } from './inputs.ts';
import { buildStatePersonCycles, totalsCheckFields } from './scope.ts';
import type { StateDonorTable } from './inputs.ts';
import type { UsedLink } from './join.ts';
import {
  DonorTableConflict,
  buildStateReceipts,
  classify,
  donorCategoryIndex,
  donorIndex,
  dropRepeatsAcrossReports,
  latestSummaries,
  personTotals,
  secondSourceSum,
  spellingKey,
  stateDonorEntities,
  withReviewedCategories,
} from './rows.ts';
import type { ClassifiedRow } from './rows.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  contributorHasher,
  organisationProposal,
  safeOrganisationName,
} from './rows-individuals.ts';
import type { IndividualPart } from './rows-individuals.ts';
import type {
  StateAdapterProfile,
  StateContributionRow,
  StateScopeEntry,
  StateSpendingRow,
  StateSummaryRow,
  StateWindow,
} from './types.ts';

const NOW = '2026-06-01T12:00:00.000Z';
const TODAY = '2026-06-01';
const PROFILE = fakeProfile('ZZ');

const SCOPE: StateScopeEntry = {
  scope: 'ZZ',
  topic_lines_live: false,
  window_rule: 'latest_campaign',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/search',
};

const BUILDERS = 'state:ZZ:fixture-builders';
const TEACHERS = 'state:ZZ:fixture-teachers';

function table(state = 'ZZ', donors?: StateDonorTable['donors']): StateDonorTable {
  return {
    state,
    reviewedOn: '2026-05-01',
    sha256: 'a'.repeat(64),
    donors: donors ?? [
      {
        key: BUILDERS,
        name: 'Fixture Builders',
        spellings: ['FIXTURE BUILDERS', 'FIXTURE BUILDERS ASSN'],
        decidedOn: '2026-05-01',
      },
      {
        key: TEACHERS,
        name: 'Fixture Teachers',
        spellings: ['FIXTURE TEACHERS'],
        decidedOn: '2026-05-02',
      },
    ],
  };
}

const WINDOW: StateWindow = {
  rule: 'latest_campaign',
  cycle: 2026,
  from: '2025-01-01',
  to: '2026-12-31',
  chamber: null,
  filerIds: ['F1'],
};

function link(extra: Partial<UsedLink> = {}): UsedLink {
  return {
    personKey: 'openstates:ocd-person/zz-fixture-a',
    filerId: 'F1',
    cycle: 2026,
    method: 'state_rule',
    reviewedOn: '2026-05-01',
    committeeName: 'Fixture Campaign',
    ...extra,
  };
}

function row(
  amountCents: number,
  contributorClass: string,
  organisationName: string | null = null,
  extra: Partial<StateContributionRow> = {},
): StateContributionRow {
  return {
    filerId: 'F1',
    reportId: 'R1',
    date: '2025-05-01',
    amountCents,
    contributorClass,
    organisationName,
    industryKey: null,
    contributorsCapped: null,
    ...extra,
  };
}

function classified(rows: readonly StateContributionRow[]): ClassifiedRow[] {
  return classify(rows, PROFILE).rows;
}

function build(input: {
  rows?: readonly StateContributionRow[];
  spending?: readonly StateSpendingRow[];
  links?: readonly UsedLink[];
  profile?: StateAdapterProfile;
  state?: string;
  scope?: StateScopeEntry;
  window?: StateWindow;
  donors?: StateDonorTable;
}) {
  const profile = input.profile ?? PROFILE;
  return buildStateReceipts({
    state: input.state ?? 'ZZ',
    scopeEntry: input.scope ?? SCOPE,
    profile,
    links: input.links ?? [link()],
    windows: [input.window ?? WINDOW],
    rows: classify(input.rows ?? [], profile).rows,
    spending: input.spending ?? [],
    donors: donorIndex(input.donors ?? table()),
    today: TODAY,
    now: NOW,
  });
}

describe('state rows', () => {
  it('an unreviewed spelling produces no named row and its dollars stay in the totals', () => {
    const rows = [
      row(200_000, 'ORG', 'FIXTURE UNREVIEWED GROUP'),
      row(150_000, 'ORG', 'FIXTURE BUILDERS'),
    ];
    const built = build({ rows });
    expect(built.receipts.map((r) => r.entity_key)).toEqual([BUILDERS]);
    expect(JSON.stringify(built.receipts)).not.toContain('UNREVIEWED');
    expect(built.unnamedOrgRows).toBe(1);
    expect(built.unnamedOrgCents).toBe(200_000);
    const totals = personTotals(['F1'], WINDOW, classified(rows));
    expect(totals.organisationCents).toBe(350_000);
    expect(totals.totalCents).toBe(350_000);
  });

  it('a spelling matches its donor whatever its case or spacing', () => {
    expect(spellingKey('  fixture \t builders assn ')).toBe('FIXTURE BUILDERS ASSN');
    const built = build({
      rows: [
        row(60_000, 'ORG', '  fixture   builders '),
        row(60_000, 'ORG', 'Fixture Builders Assn', { reportId: 'R2' }),
      ],
    });
    expect(built.receipts).toHaveLength(1);
    expect(built.receipts[0]?.entity_key).toBe(BUILDERS);
    expect(built.receipts[0]?.gross_cents).toBe(120_000);
  });

  it('a spelling under two donors fails donor_table_conflict', () => {
    const twice = table('ZZ', [
      {
        key: BUILDERS,
        name: 'Fixture Builders',
        spellings: ['FIXTURE BUILDERS'],
        decidedOn: '2026-05-01',
      },
      {
        key: TEACHERS,
        name: 'Fixture Teachers',
        spellings: ['fixture  builders'],
        decidedOn: '2026-05-01',
      },
    ]);
    expect(() => donorIndex(twice)).toThrow(DonorTableConflict);
    try {
      donorIndex(twice);
    } catch (error) {
      expect((error as DonorTableConflict).reason).toBe('donor_table_conflict');
      expect((error as Error).message).not.toContain('FIXTURE BUILDERS');
    }
    const otherState = table('ZZ', [
      {
        key: 'state:ZX:fixture-builders',
        name: 'Fixture Builders',
        spellings: ['FIXTURE BUILDERS'],
        decidedOn: null,
      },
    ]);
    expect(() => donorIndex(otherState)).toThrow(DonorTableConflict);
  });

  it('a group of $999.99 is not written and one of $1,000.00 is', () => {
    expect(ROW_FLOOR_CENTS).toBe(100_000);
    const below = build({ rows: [row(ROW_FLOOR_CENTS - 1, 'ORG', 'FIXTURE BUILDERS')] });
    expect(below.receipts).toEqual([]);
    expect(below.belowFloor).toBe(1);
    const at = build({ rows: [row(ROW_FLOOR_CENTS, 'ORG', 'FIXTURE BUILDERS')] });
    expect(at.belowFloor).toBe(0);
    expect(at.receipts.map((r) => [r.channel, r.gross_cents, r.amount_net_cents])).toEqual([
      ['state_direct', 100_000, 100_000],
    ]);
  });

  it('count counts positive contributions and a negative correction nets into the amount', () => {
    const built = build({
      rows: [
        row(80_000, 'ORG', 'FIXTURE BUILDERS', { date: '2025-02-01' }),
        row(40_000, 'ORG', 'FIXTURE BUILDERS', { date: '2025-03-01', reportId: 'R2' }),
        row(-10_000, 'ORG', 'FIXTURE BUILDERS', { date: '2025-04-01', reportId: 'R3' }),
      ],
    });
    expect(built.receipts).toHaveLength(1);
    const receipt = built.receipts[0];
    expect(receipt?.amount_net_cents).toBe(110_000);
    expect(receipt?.gross_cents).toBe(110_000);
    expect(receipt?.count).toBe(2);
    expect(receipt?.count_kind).toBe('contributions');
    expect(receipt?.voids_cents).toBe(0);
    expect(receipt?.refunds_cents).toBe(0);
    expect(receipt?.through).toBe('2025-04-01');
    // The report of the latest dated row.
    expect(receipt?.source_url).toBe('https://fixture.example/report/R3');
  });

  it('an individual-class row with an organisation name breaks the adapter contract', () => {
    const result = classify(
      [
        row(5_000, 'IND', 'FIXTURE NOT A PERSON'),
        row(5_000, 'SELF', 'FIXTURE ALSO'),
        row(5_000, 'IND'),
      ],
      PROFILE,
    );
    expect(result.contractBreaches).toBe(2);
    expect(result.rows.every((r) => r.organisationName === null)).toBe(true);
    expect(result.unknownClasses).toEqual([]);
  });

  it('an unknown contributor class fails unknown_contributor_class and names the code', () => {
    const result = classify(
      [
        row(5_000, 'XYZ'),
        row(5_000, 'ORG', 'FIXTURE BUILDERS'),
        row(1, 'ABC'),
        row(2, 'XYZ'),
        row(3, 'toString'),
      ],
      PROFILE,
    );
    expect(result.unknownClasses).toEqual(['ABC', 'XYZ', 'toString']);
    expect(result.rows.map((r) => r.category)).toEqual(['organisation']);
  });

  it('state_ie rows carry position, election_year equal to the cycle and the largest single amount', () => {
    const spending: StateSpendingRow[] = [
      {
        filerId: 'F1',
        sponsor: 'FIXTURE BUILDERS',
        position: 'support',
        amountCents: 30_000,
        reportId: 'S1',
        date: '2026-04-01',
      },
      {
        filerId: 'F1',
        sponsor: 'fixture builders',
        position: 'support',
        amountCents: 45_000,
        reportId: 'S2',
        date: '2026-03-01',
      },
      {
        filerId: 'F1',
        sponsor: 'FIXTURE TEACHERS',
        position: 'oppose',
        amountCents: 20_000,
        reportId: 'S3',
        date: null,
      },
      {
        filerId: 'F1',
        sponsor: 'FIXTURE UNREVIEWED GROUP',
        position: 'oppose',
        amountCents: 9_000,
        reportId: 'S4',
        date: null,
      },
      {
        filerId: 'F2',
        sponsor: 'FIXTURE BUILDERS',
        position: 'support',
        amountCents: 9_000,
        reportId: 'S5',
        date: null,
      },
    ];
    const built = build({ spending });
    expect(
      built.receipts.map((r) => [
        r.source_key,
        r.channel,
        r.position,
        r.election_year,
        r.gross_cents,
        r.max_single_cents,
        r.count,
        r.count_kind,
        r.recipient_kind,
        r.through,
        r.source_url,
      ]),
    ).toEqual([
      [
        `ZZ:2026:F1:${BUILDERS}:state_ie:support`,
        'state_ie',
        'support',
        2026,
        75_000,
        45_000,
        null,
        'none',
        null,
        '2026-04-01',
        'https://fixture.example/report/S1',
      ],
      [
        `ZZ:2026:F1:${TEACHERS}:state_ie:oppose`,
        'state_ie',
        'oppose',
        2026,
        20_000,
        20_000,
        null,
        'none',
        null,
        // Every date null: the earlier of the window's end and today.
        TODAY,
        'https://fixture.example/report/S3',
      ],
    ]);
    expect(built.unnamedOrgRows).toBe(1);
    for (const receipt of built.receipts) {
      expect(BMoneyReceiptSchema.safeParse(receipt).success).toBe(true);
    }
  });

  it("a profile whose reportUrl returns null links every row to the scope's state_site_url", () => {
    const built = build({
      profile: { ...PROFILE, reportUrl: () => null },
      rows: [row(150_000, 'ORG', 'FIXTURE BUILDERS'), row(150_000, 'PTY', 'FIXTURE TEACHERS')],
      spending: [
        {
          filerId: 'F1',
          sponsor: 'FIXTURE BUILDERS',
          position: 'support',
          amountCents: 5_000,
          reportId: 'S1',
          date: null,
        },
      ],
    });
    expect(built.receipts).toHaveLength(3);
    expect(new Set(built.receipts.map((r) => r.source_url))).toEqual(
      new Set(['https://fixture.example/search']),
    );
  });

  it('matched_by_name is true on every row of a name_match link and false on a state_rule link', () => {
    const laScope: StateScopeEntry = {
      ...SCOPE,
      scope: 'LA',
      state_site_url: 'https://fixture.example/la-search',
    };
    const laTable = table('LA', [
      {
        key: 'state:LA:fixture-energy',
        name: 'Fixture Energy',
        spellings: ['FIXTURE ENERGY'],
        decidedOn: '2026-05-01',
      },
    ]);
    const rows = [row(200_000, 'ORG', 'FIXTURE ENERGY')];
    const spending: StateSpendingRow[] = [
      {
        filerId: 'F1',
        sponsor: 'FIXTURE ENERGY',
        position: 'oppose',
        amountCents: 5_000,
        reportId: 'S1',
        date: null,
      },
    ];
    const byName = build({
      state: 'LA',
      scope: laScope,
      donors: laTable,
      rows,
      spending,
      links: [link({ method: 'name_match', reviewedOn: null })],
    });
    expect(byName.receipts).toHaveLength(2);
    expect(byName.receipts.every((r) => r.matched_by_name)).toBe(true);
    for (const receipt of byName.receipts) {
      expect(BMoneyReceiptSchema.safeParse(receipt).success).toBe(true);
    }
    const reviewed = build({ state: 'LA', scope: laScope, donors: laTable, rows, spending });
    expect(reviewed.receipts.every((r) => !r.matched_by_name)).toBe(true);
  });

  it('dropRepeatsAcrossReports keeps one of two exact repeats under different report numbers and both of two equal rows in one report', () => {
    const rows = [
      { id: 1, key: 'F1|2023-01-02|50000|FIXTURE DONOR', report: 'R-B' },
      { id: 2, key: 'F1|2023-01-02|50000|FIXTURE DONOR', report: 'R-A' },
      { id: 3, key: 'F1|2023-02-02|10000|FIXTURE DONOR', report: 'R-C' },
      { id: 4, key: 'F1|2023-02-02|10000|FIXTURE DONOR', report: 'R-C' },
      { id: 5, key: 'F1|2023-03-02|10000|FIXTURE DONOR', report: 'R-C' },
    ];
    const result = dropRepeatsAcrossReports(
      rows,
      (r) => r.key,
      (r) => r.report,
    );
    expect(result.kept.map((r) => r.id)).toEqual([2, 3, 4, 5]);
    expect(result.dropped).toBe(1);
  });

  it('totals: organisationCents, partyCaucusCents and individualCents are the sums of their categories, self in the total only; a negative sum makes every figure null', () => {
    const rows = classified([
      row(100_000, 'ORG', 'FIXTURE BUILDERS', { date: '2025-03-01' }),
      row(20_000, 'PTY', 'FIXTURE TEACHERS', { date: '2025-01-15' }),
      row(7_000, 'IND', null, { date: '2025-06-30' }),
      row(3_000, 'SELF', null, { date: '2025-02-01' }),
      row(999_999, 'ORG', 'FIXTURE OTHER FILER', { filerId: 'F9' }),
    ]);
    expect(personTotals(['F1'], WINDOW, rows)).toEqual({
      totalCents: 130_000,
      organisationCents: 100_000,
      partyCaucusCents: 20_000,
      individualCents: 7_000,
      unclassifiedCents: 0,
      firstDate: '2025-01-15',
      lastDate: '2025-06-30',
      rows: 4,
    });
    expect(personTotals(['F1'], WINDOW, [])).toEqual({
      totalCents: null,
      organisationCents: null,
      partyCaucusCents: null,
      individualCents: null,
      unclassifiedCents: null,
      firstDate: null,
      lastDate: null,
      rows: 0,
    });
    const negative = personTotals(
      ['F1'],
      WINDOW,
      classified([row(10_000, 'ORG', 'FIXTURE BUILDERS'), row(-5_000, 'IND')]),
    );
    expect(negative).toEqual({
      totalCents: null,
      organisationCents: null,
      partyCaucusCents: null,
      individualCents: null,
      unclassifiedCents: null,
      firstDate: null,
      lastDate: null,
      rows: 2,
    });
    // A dated rule counts only the rows dated in the window.
    const dated: StateWindow = {
      ...WINDOW,
      rule: 'two_year_dated',
      from: '2025-02-01',
      to: '2025-12-31',
    };
    expect(personTotals(['F1'], dated, rows).totalCents).toBe(110_000);
  });

  it('every reviewed donor becomes a state_donor entity with its spellings, display name and decided_on', () => {
    const fixture = loadStateDonorTable(fakeRepo(), 'ZZ');
    expect(fixture).not.toBeNull();
    const { entities, names } = stateDonorEntities(fixture as StateDonorTable, 'ZZ');
    expect(entities.map((e) => e.source_key)).toEqual([
      'state:ZZ:fixture-builders-association',
      'state:ZZ:fixture-party-caucus',
      'state:ZZ:fixture-teachers-union',
      'state:ZZ:fixture-unused-donor',
    ]);
    const builders = entities[0];
    expect(builders).toMatchObject({
      entity_type: 'state_donor',
      scope: 'ZZ',
      fec_committee_id: null,
      name_as_filed: 'FIXTURE BUILDERS ASSOCIATION',
      display_name: 'Fixture Builders Association',
      display_name_on: '2026-05-01',
      reviewed_on: '2026-05-01',
      group_key: null,
      is_platform: null,
      field_meta: {},
    });
    expect(names.map((n) => n.source_key)).toEqual([
      'state:ZZ:fixture-builders-association|FIXTURE BUILDERS ASSN',
      'state:ZZ:fixture-builders-association|FIXTURE BUILDERS ASSOCIATION',
      'state:ZZ:fixture-party-caucus|FIXTURE PARTY CAUCUS',
      'state:ZZ:fixture-teachers-union|FIXTURE TEACHERS UNION',
      'state:ZZ:fixture-unused-donor|FIXTURE UNUSED DONOR',
    ]);
    expect(names.every((n) => n.source === 'state_filed')).toBe(true);
    for (const entity of entities) expect(BDonorEntitySchema.parse(entity)).toEqual(entity);
    for (const name of names) expect(BDonorEntityNameSchema.parse(name)).toEqual(name);
  });

  it('every row of the fixture build parses with BMoneyReceiptSchema, source_files null and filer_status complete', () => {
    const data = fakeAdapterData('ZZ');
    const fixture = loadStateDonorTable(fakeRepo(), 'ZZ') as StateDonorTable;
    const links = [
      link({ personKey: 'openstates:ocd-person/zz-fixture-0001', filerId: 'ZZ-F-100' }),
      link({
        personKey: 'openstates:ocd-person/zz-fixture-0002',
        filerId: 'ZZ-F-200',
        cycle: 2024,
      }),
    ];
    const windows: StateWindow[] = [
      { ...WINDOW, cycle: 2024, from: '2023-01-01', to: '2024-12-31', filerIds: ['ZZ-F-200'] },
      { ...WINDOW, filerIds: ['ZZ-F-100'] },
    ];
    const built = buildStateReceipts({
      state: 'ZZ',
      scopeEntry: SCOPE,
      profile: PROFILE,
      links,
      windows,
      rows: classified(asContributionRows(data.contributions)),
      spending: data.spending ?? [],
      donors: donorIndex(fixture),
      today: TODAY,
      now: NOW,
    });
    expect(built.receipts.map((r) => [r.source_key, r.gross_cents, r.count])).toEqual([
      ['ZZ:2024:ZZ-F-200:state:ZZ:fixture-teachers-union:state_direct', 150_000, 1],
      ['ZZ:2026:ZZ-F-100:state:ZZ:fixture-builders-association:state_direct', 105_000, 2],
      ['ZZ:2026:ZZ-F-100:state:ZZ:fixture-builders-association:state_ie:support', 75_000, null],
      ['ZZ:2026:ZZ-F-100:state:ZZ:fixture-party-caucus:state_direct', 120_000, 1],
    ]);
    expect(built.belowFloor).toBe(1);
    expect(built.unnamedOrgRows).toBe(2);
    for (const receipt of built.receipts) {
      expect(BMoneyReceiptSchema.parse(receipt)).toEqual(receipt);
      expect(receipt.source_files).toBeNull();
      expect(receipt.filer_status).toBe('complete');
      expect(receipt.built_from).toBe('state_file');
      expect(receipt.checked_at).toBe(NOW);
    }
  });
});

describe("the individuals' totals by category (D-946)", () => {
  it('individual totals are kept apart by industryKey and carry no name', () => {
    const tally = new CategoryCentsTally();
    const sums = new IndividualSums(tally);
    const hash = contributorHasher();
    const part = (
      n: number,
      code: string | null,
      method: 'rule' | 'model' | null,
      date: string,
    ): IndividualPart => ({
      filerId: 'F1',
      contributorClass: 'IND',
      reportId: `R${String(n)}`,
      date,
      amountCents: 1_000,
      category: { code, method },
      classified: true,
      contributor: hash(`Fixture Person ${String(n)}`, '00000'),
      counted: true,
    });
    for (let n = 1; n <= 7; n += 1) sums.add(part(n, 'naics-54', 'rule', `2026-01-0${String(n)}`));
    sums.add(part(1, 'naics-54', 'rule', '2026-01-01'));
    sums.add(part(8, null, null, '2026-02-01'));
    sums.add(part(9, 'naics-52', 'model', '2026-03-01'));
    sums.add({
      ...part(10, null, null, '2026-04-01'),
      contributorClass: 'SELF',
      classified: false,
    });
    const rows = sums.rows();
    expect(rows).toEqual([
      {
        filerId: 'F1',
        reportId: 'R8',
        date: '2026-02-01',
        amountCents: 1_000,
        contributorClass: 'IND',
        organisationName: null,
        industryKey: null,
        contributorsCapped: 1,
      },
      {
        filerId: 'F1',
        reportId: 'R9',
        date: '2026-03-01',
        amountCents: 1_000,
        contributorClass: 'IND',
        organisationName: null,
        industryKey: 'naics-52',
        contributorsCapped: 1,
      },
      {
        filerId: 'F1',
        reportId: 'R7',
        date: '2026-01-07',
        amountCents: 8_000,
        contributorClass: 'IND',
        organisationName: null,
        industryKey: 'naics-54',
        contributorsCapped: 5,
      },
      {
        filerId: 'F1',
        reportId: 'R10',
        date: '2026-04-01',
        amountCents: 1_000,
        contributorClass: 'SELF',
        organisationName: null,
        industryKey: null,
        contributorsCapped: 1,
      },
    ]);
    expect(JSON.stringify(rows)).not.toContain('Fixture Person');
    // The candidate's own money is not in the individuals' split.
    expect(tally.snapshot()).toEqual({ rule: 8_000, model: 1_000, none: 1_000 });
  });

  it('a total no part of which could be counted has no count', () => {
    const sums = new IndividualSums(new CategoryCentsTally());
    sums.add({
      filerId: 'F1',
      contributorClass: 'IND',
      reportId: 'R1',
      date: '2026-01-01',
      amountCents: 500,
      category: { code: null, method: null },
      classified: true,
      contributor: null,
      counted: false,
    });
    expect(sums.rows().map((total) => total.contributorsCapped)).toEqual([null]);
  });

  it("organisation rows take the reviewed donor's category, never the classifier's proposal", () => {
    const rows = classified([
      row(200_000, 'ORG', 'Fixture Builders Guild', { industryKey: 'naics-54' }),
      row(100_000, 'ORG', 'Fixture Unreviewed Club', { industryKey: 'naics-54' }),
      row(5_000, 'IND', null, { industryKey: 'naics-52', contributorsCapped: 3 }),
      row(9_000, 'SELF', null, { industryKey: 'naics-52', contributorsCapped: 1 }),
    ]);
    const index = donorCategoryIndex({
      state: 'ZZ',
      reviewedOn: '2026-02-01',
      sha256: '0'.repeat(64),
      donors: [
        {
          key: 'state:ZZ:fixture-builders-guild',
          name: 'Fixture Builders Guild',
          spellings: ['FIXTURE BUILDERS GUILD', 'Fixture Builders Guild'],
          decidedOn: '2026-02-01',
          category: 'naics-23',
        },
      ],
    });
    expect(withReviewedCategories(rows, index).map((r) => r.industryKey)).toEqual([
      'naics-23',
      null,
      'naics-52',
      null,
    ]);
  });
});

describe('rows of a source that files no contributor class', () => {
  const UNCLASSIFIED: StateAdapterProfile = {
    ...PROFILE,
    classes: { UNCLASSIFIED: 'unclassified' },
  };
  const PERSON = 'openstates:ocd-person/zz-fixture-a';

  it('unclassified rows count in the total only and blank the shares', () => {
    const rows = classify(
      [
        row(60_000, 'UNCLASSIFIED', null, { date: '2025-03-01' }),
        row(40_000, 'UNCLASSIFIED', null, { date: '2025-04-01', reportId: 'R2' }),
      ],
      UNCLASSIFIED,
    );
    expect(rows.contractBreaches).toBe(0);
    expect(rows.unknownClasses).toEqual([]);
    const totals = personTotals(['F1'], WINDOW, rows.rows);
    expect(totals).toEqual({
      totalCents: 100_000,
      organisationCents: 0,
      partyCaucusCents: 0,
      individualCents: 0,
      unclassifiedCents: 100_000,
      firstDate: '2025-03-01',
      lastDate: '2025-04-01',
      rows: 2,
    });
    const { personCycles } = buildStatePersonCycles({
      state: 'ZZ',
      rule: 'latest_campaign',
      persons: [
        {
          personKey: PERSON,
          role: 'officeholder',
          name: 'Fixture Person',
          firstName: 'Fixture',
          lastName: 'Person',
          officeKey: 'zz-house-district-1',
          chamber: 'house',
          district: 1,
          raceKey: null,
          electionKey: null,
          electionYear: null,
        },
      ],
      links: [link({ personKey: PERSON })],
      termYears: null,
      totalsOf: () => totals,
      partyClassFiled: true,
      now: NOW,
    });
    expect(personCycles).toHaveLength(1);
    expect(personCycles[0]).toMatchObject({
      total_receipts_cents: 100_000,
      committee_money_cents: null,
      individual_itemised_cents: null,
      type_breakdown: null,
      coverage: 'covered',
    });
    // No row is named: an unclassified organisation's spelling never becomes a receipt.
    const built = build({
      profile: UNCLASSIFIED,
      rows: [row(500_000, 'UNCLASSIFIED')],
    });
    expect(built.receipts).toEqual([]);
    // A filed class beside unclassified money still blanks every share.
    const mixed = classify([row(10_000, 'ORG', 'FIXTURE BUILDERS'), row(5_000, 'UNCLASSIFIED')], {
      ...PROFILE,
      classes: { ...PROFILE.classes, UNCLASSIFIED: 'unclassified' },
    });
    const mixedTotals = personTotals(['F1'], WINDOW, mixed.rows);
    expect(mixedTotals).toMatchObject({
      totalCents: 15_000,
      organisationCents: 10_000,
      unclassifiedCents: 5_000,
    });
  });

  it('an unclassified row with a name breaks the contract', () => {
    const result = classify(
      [row(5_000, 'UNCLASSIFIED', 'FIXTURE SOME GROUP'), row(5_000, 'UNCLASSIFIED')],
      UNCLASSIFIED,
    );
    expect(result.contractBreaches).toBe(1);
    expect(result.rows.every((r) => r.organisationName === null)).toBe(true);
  });
});

describe('the totals check sums (D-944)', () => {
  function summary(
    reportId: string,
    contributionsCents: number,
    extra: Partial<StateSummaryRow> = {},
  ): StateSummaryRow {
    return {
      filerId: 'F1',
      reportId,
      periodFrom: '2025-01-01',
      periodTo: '2025-06-30',
      contributionsCents,
      unitemisedCents: null,
      ...extra,
    };
  }
  const DATED: StateWindow = { ...WINDOW, rule: 'two_year_dated', filerIds: ['F1', 'F2'] };

  it("keeps each report's last row, counts a report shared by two filers once and subtracts only a stated unitemised line", () => {
    const summaries = latestSummaries([
      summary('S1', 99_999),
      summary('S2', 50_000, { unitemisedCents: 10_000, periodTo: '2025-09-30' }),
      summary('S1', 100_000),
      // The same report filed under the person's second filer counts once.
      summary('S2', 50_000, { filerId: 'F2', unitemisedCents: 10_000, periodTo: '2025-09-30' }),
      summary('S3', 7_000, { periodTo: '2027-01-31' }),
    ]);
    expect([...summaries.keys()].sort()).toEqual(['S1', 'S2', 'S3']);
    const second = secondSourceSum(['F1', 'F2'], DATED, summaries);
    expect(second?.cents).toBe(140_000);
    expect(second?.reportIds).toEqual(['S1', 'S2']);
    expect(second?.latest.reportId).toBe('S2');
    expect(secondSourceSum(['F9'], DATED, summaries)).toBeNull();
  });

  it('a summary 1% above the rows is a conflict and both figures are kept as filed; no summary is no_second_source', () => {
    // ZX's fixture: one organisation's gift and its report's summary, 1% higher.
    const zx = fakeAdapterData('ZX');
    const zxWindow: StateWindow = {
      rule: 'two_year_dated',
      cycle: 2026,
      from: '2025-01-01',
      to: '2026-12-31',
      chamber: null,
      filerIds: ['ZX-F-1'],
    };
    const rows = classify(
      asContributionRows(zx.contributions).filter((r) => r.reportId === 'ZX-R-1'),
      PROFILE,
    ).rows;
    const totals = personTotals(['ZX-F-1'], zxWindow, rows);
    const second = secondSourceSum(['ZX-F-1'], zxWindow, latestSummaries(zx.summaries ?? []));
    expect(second).not.toBeNull();
    const url = 'https://fixture.example/report/ZX-R-1';
    const fields = totalsCheckFields(totals.totalCents, { cents: second?.cents ?? 0, url });
    expect(totals.totalCents).toBe(100_000);
    expect(fields).toEqual({
      second_source_cents: 101_000,
      second_source_url: url,
      totals_agreement: 'conflict',
    });
    expect(totalsCheckFields(100_000, { cents: 100_050, url }).totals_agreement).toBe('agrees');
    expect(totalsCheckFields(totals.totalCents, null)).toEqual({
      second_source_cents: null,
      second_source_url: null,
      totals_agreement: 'no_second_source',
    });
    expect(totalsCheckFields(null, { cents: 1, url }).totals_agreement).toBe('no_second_source');
  });
});

describe('safeOrganisationName and organisationProposal', () => {
  it('withholds person-shaped names and personal contact strings without calling the classifier', () => {
    const seen: string[] = [];
    const classifier = {
      classify: (input: { kind: string; name?: string }) => {
        if (input.name !== undefined) seen.push(input.name);
        return { code: 'naics-52', method: 'rule' as const };
      },
      hash: contributorHasher(),
    };
    for (const withheld of [
      null,
      '',
      '   ',
      'SMITH, JANE',
      'O’NEIL, J. R.',
      '123 Main St',
      'P.O. Box 42',
      '555-234-5678',
      'person@fixture.example',
    ]) {
      expect(safeOrganisationName(withheld)).toBeNull();
      expect(organisationProposal(classifier, withheld, 50_000)).toBeNull();
    }
    expect(seen).toEqual([]);
    expect(safeOrganisationName('SMITH, JANE PAC')).toBe('SMITH, JANE PAC');
    expect(organisationProposal(classifier, 'SMITH, JANE PAC', 50_000)).toBe('naics-52');
    expect(seen).toEqual(['SMITH, JANE PAC']);
  });
});
