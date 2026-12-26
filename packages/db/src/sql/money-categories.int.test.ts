import { describe, expect, it } from 'vitest';
import {
  FIXTURE_BREAKDOWN_URL,
  FIXTURE_SCHEME_VERSION,
  captureStatements,
  getTestDb,
  insertDonorCategory,
  insertDonorEntity,
  insertFinanceFilerLink,
  insertMoneyCategoryBreakdown,
  insertMoneyScope,
  insertPerson,
} from '../testing/index.ts';
import {
  campaignPeopleOfEntity,
  categoryBreakdownsFor,
  categoryBreakdownsForEntity,
  categorySplits,
  donorCategoryScheme,
} from './money-categories.ts';

// The donor category reads (T-donor_categories, T-money_category_breakdowns): fixture categories
// named `Fixture category <n>` and fixture amounts; no real scheme row and no real contributor.

describe('categoryBreakdownsFor', () => {
  it("a person's two giver rows come back with names", async () => {
    const db = getTestDb();
    const industry = await insertDonorCategory(db, { code: 'naics-11', sort: 10 });
    const group = await insertDonorCategory(db, {
      code: 'ig-labor',
      kind: 'interest_group',
      sort: 20,
      basisSource: 'fec-committee-types',
      basisCode: 'L',
    });
    const row = await insertPerson(db);
    const person = { id: row.id, sourceKey: row.sourceKey };
    const other = await insertPerson(db);
    await insertMoneyCategoryBreakdown(db, { person });
    await insertMoneyCategoryBreakdown(db, {
      person,
      givers: 'committees',
      baseCents: 5_000,
      lines: [
        { code: 'naics-11', cents: 1_000 },
        { code: 'ig-labor', cents: 3_000 },
        { code: 'naics-999', cents: 500 },
      ],
      smallerCents: null,
      notClassifiedCents: 500,
      agreement: 'agrees',
      secondSourceCents: 5_010,
    });
    await insertMoneyCategoryBreakdown(db, { person, cycle: 2024 });
    await insertMoneyCategoryBreakdown(db, { person, scope: 'ZZ' });
    await insertMoneyCategoryBreakdown(db, {
      person: { id: other.id, sourceKey: other.sourceKey },
    });

    const { result, statements } = await captureStatements(() =>
      categoryBreakdownsFor(db, { personId: person.id, scope: 'federal', cycle: 2026 }),
    );
    expect(statements).toHaveLength(1);
    expect(result.map((r) => r.givers)).toEqual(['individuals', 'committees']);
    expect(result[0]).toMatchObject({
      scope: 'federal',
      cycle: 2026,
      subjectKind: 'person',
      withheld: null,
      baseCents: 1_250,
      lines: [{ code: 'naics-11', cents: 900, name: industry.name, kind: 'industry', sort: 10 }],
      smallerCents: 350,
      smallerIncludesNotClassified: false,
      notClassifiedCents: 0,
      agreement: 'no_second_source',
      secondSourceCents: null,
      schemeVersion: FIXTURE_SCHEME_VERSION,
      sourceUrl: FIXTURE_BREAKDOWN_URL,
    });
    expect(result[0]?.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(result[1]?.lines).toEqual([
      { code: 'naics-11', cents: 1_000, name: industry.name, kind: 'industry', sort: 10 },
      { code: 'ig-labor', cents: 3_000, name: group.name, kind: 'interest_group', sort: 20 },
      { code: 'naics-999', cents: 500, name: null, kind: null, sort: null },
    ]);
    expect(result[1]).toMatchObject({ baseCents: 5_000, secondSourceCents: 5_010 });
  });

  it('a withheld row comes back with no amount and no line', async () => {
    const db = getTestDb();
    const row = await insertPerson(db);
    await insertMoneyCategoryBreakdown(db, {
      person: { id: row.id, sourceKey: row.sourceKey },
      withheld: 'few_contributors',
      baseCents: null,
      lines: [],
      smallerCents: null,
      notClassifiedCents: null,
    });
    const [read] = await categoryBreakdownsFor(db, {
      personId: row.id,
      scope: 'federal',
      cycle: 2026,
    });
    expect(read).toMatchObject({
      withheld: 'few_contributors',
      baseCents: null,
      lines: [],
      smallerCents: null,
      notClassifiedCents: null,
    });
  });
});

describe('categoryBreakdownsForEntity', () => {
  it("a committee's rows come back newest period first, individuals first", async () => {
    const db = getTestDb();
    await insertDonorCategory(db, { code: 'naics-11' });
    const entity = await insertDonorEntity(db);
    const other = await insertDonorEntity(db);
    const ref = { id: entity.id, sourceKey: entity.sourceKey, fecCommitteeId: null };
    await insertMoneyCategoryBreakdown(db, { entity: ref, cycle: 2024 });
    await insertMoneyCategoryBreakdown(db, { entity: ref, givers: 'committees' });
    await insertMoneyCategoryBreakdown(db, { entity: ref });
    await insertMoneyCategoryBreakdown(db, {
      entity: { id: other.id, sourceKey: other.sourceKey, fecCommitteeId: null },
    });

    const { result, statements } = await captureStatements(() =>
      categoryBreakdownsForEntity(db, entity.id),
    );
    expect(statements).toHaveLength(1);
    expect(result.map((r) => [r.cycle, r.givers, r.subjectKind])).toEqual([
      [2026, 'individuals', 'committee'],
      [2026, 'committees', 'committee'],
      [2024, 'individuals', 'committee'],
    ]);
  });

  it("gives nothing of a period in which the committee is a person's own campaign committee", async () => {
    const db = getTestDb();
    const fecCommitteeId = 'C99088001';
    const entity = await insertDonorEntity(db, { fecCommitteeId });
    const ref = { id: entity.id, sourceKey: entity.sourceKey, fecCommitteeId };
    await insertMoneyCategoryBreakdown(db, { entity: ref, cycle: 2024 });
    await insertMoneyCategoryBreakdown(db, { entity: ref });
    const cycles = async () =>
      (await categoryBreakdownsForEntity(db, entity.id)).map((r) => r.cycle);
    expect(await cycles()).toEqual([2026, 2024]);
    expect(await campaignPeopleOfEntity(db, entity.id)).toEqual([]);
    const person = await insertPerson(db);
    await insertFinanceFilerLink(db, {
      person: { id: person.id, sourceKey: person.sourceKey },
      cycle: 2026,
      filerKind: 'fec_committee',
      fecCommitteeId,
      committeeName: 'Fixture for House',
      fecCommitteeType: 'H',
      fecDesignation: 'P',
      linkKind: 'campaign',
      campaignGroup: 'house',
    });
    expect(await cycles()).toEqual([2024]);
    expect(await campaignPeopleOfEntity(db, entity.id)).toEqual([person.id]);
  });
});

describe('donorCategoryScheme', () => {
  it('the scheme comes back in sort order', async () => {
    const db = getTestDb();
    await insertDonorCategory(db, { code: 'st-retired', kind: 'status', sort: 900 });
    await insertDonorCategory(db, { code: 'naics-52', sort: 30 });
    await insertDonorCategory(db, { code: 'ig-labor', kind: 'interest_group', sort: 500 });
    await insertDonorCategory(db, { code: 'naics-11', sort: 10 });

    const scheme = await donorCategoryScheme(db);
    expect(scheme.map((c) => [c.code, c.sort])).toEqual([
      ['naics-11', 10],
      ['naics-52', 30],
      ['ig-labor', 500],
      ['st-retired', 900],
    ]);
    expect(scheme[0]).toMatchObject({
      kind: 'industry',
      basisSource: 'census-naics-2022',
      basisCode: '11',
      basisUrl: 'https://www.census.gov/naics/',
      schemeVersion: FIXTURE_SCHEME_VERSION,
    });
  });

  it('an empty scheme comes back empty', async () => {
    expect(await donorCategoryScheme(getTestDb())).toEqual([]);
  });
});

describe('categorySplits', () => {
  it('the federal split comes first and a scope with none is left out', async () => {
    const db = getTestDb();
    const entry = {
      cycle: 2026,
      givers: 'individuals',
      rule_bp: 6_000,
      model_bp: 1_000,
      review_bp: 0,
      filed_code_bp: 0,
      not_classified_bp: 3_000,
    };
    const state = {
      windowRule: 'latest_campaign',
      ruleM: null,
      officialHosts: ['data.example.test'],
      stateSiteUrl: 'https://data.example.test/search',
      cycles: [2026],
      currentCycle: 2026,
    };
    await insertMoneyScope(db, { ...state, scope: 'ZZ', categorySplit: [entry] });
    await insertMoneyScope(db, { ...state, scope: 'ZY' });
    await insertMoneyScope(db, { cycles: [2026], categorySplit: [{ ...entry, rule_bp: 5_000 }] });

    const splits = await categorySplits(db);
    expect(splits).toEqual([
      { scope: 'federal', split: [{ ...entry, rule_bp: 5_000 }] },
      { scope: 'ZZ', split: [entry] },
    ]);
  });
});
