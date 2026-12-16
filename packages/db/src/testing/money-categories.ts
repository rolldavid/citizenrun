import { civicId } from '@citizenrun/shared';
import { categoryBreakdownKey } from '@citizenrun/shared/kinds';
import type { Db, Tx } from '../client.ts';
import { donorCategories, moneyCategoryBreakdowns } from '../schema/money.ts';
import type {
  DonorCategoryRow,
  MoneyCategoryBreakdownRow,
  NewDonorCategoryRow,
  NewMoneyCategoryBreakdownRow,
} from '../schema/money.ts';
import { defaultFactoryContext } from './factories/context.ts';
import type { FactoryContext } from './factories/context.ts';
import { insertPerson } from './factories/people.ts';
import { FIXTURE_MONEY_CYCLE } from './factories-money.ts';
import type { EntityRef, PersonRef } from './factories-money.ts';
import { nextSequence } from './sequence.ts';

// The donor category factories (TEST-harness-factories; T-donor_categories,
// T-money_category_breakdowns; D-946). A fixture category is a made-up NAICS-shaped code with the
// name `Fixture category <seq>`; a breakdown is a person's 2026 federal individuals breakdown of
// one line, its amounts fixture figures. No real scheme row and no real contributor.

export const FIXTURE_SCHEME_VERSION = 'fixture-1';
export const FIXTURE_CATEGORY_URL = 'https://www.census.gov/naics/';
export const FIXTURE_BREAKDOWN_URL = 'https://www.fec.gov/data/receipts/individual-contributions/';

/** An industry category `naics-<9000 + seq>` at sort `seq * 10`. */
export function makeDonorCategory(
  overrides: Partial<NewDonorCategoryRow> = {},
): NewDonorCategoryRow {
  const seq = nextSequence();
  const code = overrides.code ?? `naics-${String(9000 + (seq % 1000))}`;
  return {
    kind: 'industry',
    name: `Fixture category ${String(seq)}`,
    sort: seq * 10,
    basisSource: 'census-naics-2022',
    basisCode: code.replace(/^[a-z]+-/, ''),
    basisUrl: FIXTURE_CATEGORY_URL,
    schemeVersion: FIXTURE_SCHEME_VERSION,
    ...overrides,
    code,
  };
}

/** Writes makeDonorCategory(overrides) and returns the stored row. */
export async function insertDonorCategory(
  db: Db | Tx,
  overrides: Partial<NewDonorCategoryRow> = {},
): Promise<DonorCategoryRow> {
  const [row] = await db.insert(donorCategories).values(makeDonorCategory(overrides)).returning();
  if (row === undefined) {
    throw new Error('The donor_categories insert returned no row.');
  }
  return row;
}

export type BreakdownOverrides = Partial<NewMoneyCategoryBreakdownRow> & {
  person?: PersonRef | undefined;
  entity?: EntityRef | undefined;
};

/**
 * A 2026 federal individuals breakdown: one line `naics-11` of 900 cents, a smaller group of 350
 * and nothing not classified, base 1,250, no second source. It names `entity` (a committee row)
 * when given, else `person`, which a caller must give.
 */
export function makeMoneyCategoryBreakdown(
  overrides: BreakdownOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewMoneyCategoryBreakdownRow {
  const { person, entity, ...columns } = overrides;
  if (person === undefined && entity === undefined) {
    throw new Error('A category breakdown names a person or a committee.');
  }
  const subjectKind = entity === undefined ? 'person' : 'committee';
  const scope = columns.scope ?? 'federal';
  const cycle = columns.cycle ?? FIXTURE_MONEY_CYCLE;
  const givers = columns.givers === 'committees' ? 'committees' : 'individuals';
  const subjectKey = entity === undefined ? (person?.sourceKey ?? '') : entity.sourceKey;
  const sourceKey =
    columns.sourceKey ?? categoryBreakdownKey(scope, cycle, subjectKind, subjectKey, givers);
  return {
    withheld: null,
    baseCents: 1_250,
    lines: [{ code: 'naics-11', cents: 900 }],
    smallerCents: 350,
    smallerIncludesNotClassified: false,
    notClassifiedCents: 0,
    agreement: 'no_second_source',
    secondSourceCents: null,
    schemeVersion: FIXTURE_SCHEME_VERSION,
    sourceUrl: FIXTURE_BREAKDOWN_URL,
    checkedAt: ctx.now,
    ...columns,
    subjectKind: columns.subjectKind ?? subjectKind,
    personId: columns.personId ?? (entity === undefined ? (person?.id ?? null) : null),
    entityId: columns.entityId ?? entity?.id ?? null,
    scope,
    cycle,
    givers: columns.givers ?? givers,
    id: columns.id ?? civicId('money_category_breakdowns', sourceKey),
    sourceKey,
  };
}

/** Writes makeMoneyCategoryBreakdown, creating a person when neither subject is given. */
export async function insertMoneyCategoryBreakdown(
  db: Db | Tx,
  overrides: BreakdownOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<MoneyCategoryBreakdownRow> {
  return db.transaction(async (tx) => {
    let person = overrides.person;
    if (person === undefined && overrides.entity === undefined) {
      const row = await insertPerson(tx);
      person = { id: row.id, sourceKey: row.sourceKey };
    }
    const [row] = await tx
      .insert(moneyCategoryBreakdowns)
      .values(makeMoneyCategoryBreakdown({ ...overrides, person }, ctx))
      .returning();
    if (row === undefined) {
      throw new Error('The money_category_breakdowns insert returned no row.');
    }
    return row;
  });
}
