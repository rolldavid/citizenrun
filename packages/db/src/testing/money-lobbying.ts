import { civicId } from '@citizenrun/shared';
import type { Db, Tx } from '../client.ts';
import { stateLobbyingRows } from '../schema/money.ts';
import type { NewStateLobbyingRowRow, StateLobbyingRowRow } from '../schema/money.ts';
import { defaultFactoryContext } from './factories/context.ts';
import type { FactoryContext } from './factories/context.ts';
import { nextSequence } from './sequence.ts';

// The state lobbying factory (TEST-harness-factories; T-state_lobbying_rows). Fixture rows are in
// state ZZ with the made-up dataset `zz-fixture`; employers are `Fixture Employer <seq>`. A row
// with a `personId` is an official's employment unless its kind says otherwise.

export const FIXTURE_LOBBYING_STATE = 'ZZ';
export const FIXTURE_LOBBYING_YEAR = 2025;
export const FIXTURE_LOBBYING_URL = 'https://data.example.test/resource/zz-fixture.json';

/** A state lobbying row: an employer year by default, an official's employment when `personId` is set. */
export function stateLobbyingRowFactory(
  overrides: Partial<NewStateLobbyingRowRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewStateLobbyingRowRow {
  const seq = nextSequence();
  const scope = overrides.scope ?? FIXTURE_LOBBYING_STATE;
  const sourceKey = overrides.sourceKey ?? `lobby:${scope}:zz-fixture:${String(seq)}`;
  const personId = overrides.personId ?? null;
  const kind = overrides.kind ?? (personId === null ? 'employer_year' : 'official_employment');
  const employer = `Fixture Employer ${String(seq)}`;
  const official = kind !== 'employer_year';
  return {
    year: FIXTURE_LOBBYING_YEAR,
    periodFrom: null,
    periodTo: null,
    employerDisplayName: employer,
    employerNamesAsFiled: [employer.toUpperCase()],
    entityId: null,
    officialRoleText: official ? 'Legislator' : null,
    compensationCents: official ? null : 1_200_000,
    expensesCents: official ? null : 30_000,
    amountCents: official ? 500_000 : null,
    amountText: official ? '$5,000' : null,
    benefitKind: official ? 'employment' : null,
    crossCheck: 'single_source',
    crossCheckCents: null,
    sourceUrl: FIXTURE_LOBBYING_URL,
    checkedAt: ctx.now,
    ...overrides,
    personId,
    kind,
    scope,
    id: overrides.id ?? civicId('state_lobbying_rows', sourceKey),
    sourceKey,
  };
}

/** Writes stateLobbyingRowFactory(overrides) and returns the stored row. */
export async function insertStateLobbyingRow(
  db: Db | Tx,
  overrides: Partial<NewStateLobbyingRowRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<StateLobbyingRowRow> {
  const [row] = await db
    .insert(stateLobbyingRows)
    .values(stateLobbyingRowFactory(overrides, ctx))
    .returning();
  if (row === undefined) {
    throw new Error('The state_lobbying_rows insert returned no row.');
  }
  return row;
}
