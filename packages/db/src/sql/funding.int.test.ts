import { describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import {
  FIXTURE_LOBBYING_URL,
  captureStatements,
  getTestDb,
  insertDonorEntity,
  insertMoneyScope,
  insertPerson,
  insertStateLobbyingRow,
} from '../testing/index.ts';
import { stateLobbyingForEntity, stateLobbyingForPerson } from './funding.ts';

// The state lobbying reads (T-state_lobbying_rows): fixture rows in the made-up scopes ZZ and ZY,
// employers named `Fixture Employer <n>`; no real lobbying record.

const HOSTS = ['data.example.test'];
const SPELLING_MARKER = 'ZQXFILEDSPELLING';

async function stateScope(db: Db, scope: string): Promise<void> {
  await insertMoneyScope(db, {
    scope,
    windowRule: 'latest_campaign',
    ruleM: null,
    officialHosts: HOSTS,
    stateSiteUrl: 'https://data.example.test/search',
    cycles: [2025],
    currentCycle: 2025,
  });
}

describe('stateLobbyingForPerson', () => {
  it("reads one person's official rows of one scope, newest year first, then key", async () => {
    const db = getTestDb();
    await stateScope(db, 'ZZ');
    const person = await insertPerson(db);
    const other = await insertPerson(db);
    await insertStateLobbyingRow(db, {
      personId: person.id,
      sourceKey: 'lobby:ZZ:zz-fixture:b-2023',
      year: 2023,
    });
    await insertStateLobbyingRow(db, {
      personId: person.id,
      sourceKey: 'lobby:ZZ:zz-fixture:c-2025',
      year: 2025,
      kind: 'official_benefit',
      benefitKind: 'gift',
    });
    await insertStateLobbyingRow(db, {
      personId: person.id,
      sourceKey: 'lobby:ZZ:zz-fixture:a-2025',
      year: 2025,
    });
    await insertStateLobbyingRow(db, { personId: other.id, sourceKey: 'lobby:ZZ:zz-fixture:o' });
    await insertStateLobbyingRow(db, {
      personId: person.id,
      scope: 'ZY',
      sourceKey: 'lobby:ZY:zz-fixture:other-state',
    });
    await insertStateLobbyingRow(db, { sourceKey: 'lobby:ZZ:zz-fixture:employer' });

    const rows = await stateLobbyingForPerson(db, person.id, 'ZZ');
    expect(rows.map((r) => r.key)).toEqual([
      'lobby:ZZ:zz-fixture:a-2025',
      'lobby:ZZ:zz-fixture:c-2025',
      'lobby:ZZ:zz-fixture:b-2023',
    ]);
    expect(rows[1]).toMatchObject({
      scope: 'ZZ',
      kind: 'official_benefit',
      year: 2025,
      roleText: 'Legislator',
      benefitKind: 'gift',
      amountCents: 500_000,
      amountText: '$5,000',
      sourceUrl: FIXTURE_LOBBYING_URL,
      officialHosts: HOSTS,
    });
    expect(rows[0]?.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it('never reads the filed spellings', async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    await insertStateLobbyingRow(db, {
      personId: person.id,
      employerNamesAsFiled: [`${SPELLING_MARKER} LLC`],
    });
    const rows = await stateLobbyingForPerson(db, person.id, 'ZZ');
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(SPELLING_MARKER);
    expect(Object.keys(rows[0] ?? {})).not.toContain('employerNamesAsFiled');
  });

  it('gives null hosts for a scope with no money scope row, in one statement', async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    await insertStateLobbyingRow(db, { personId: person.id });
    const { result, statements } = await captureStatements(() =>
      stateLobbyingForPerson(db, person.id, 'ZZ'),
    );
    expect(result.map((r) => r.officialHosts)).toEqual([null]);
    expect(statements).toHaveLength(1);
  });
});

describe('stateLobbyingForEntity', () => {
  it("reads the entity's employer years, newest year first, then scope", async () => {
    const db = getTestDb();
    await stateScope(db, 'ZZ');
    const entity = await insertDonorEntity(db);
    const unlinked = await insertDonorEntity(db);
    const person = await insertPerson(db);
    await insertStateLobbyingRow(db, {
      entityId: entity.id,
      sourceKey: 'lobby:ZZ:zz-fixture:e-2024',
      year: 2024,
    });
    await insertStateLobbyingRow(db, {
      entityId: entity.id,
      scope: 'ZZ',
      sourceKey: 'lobby:ZZ:zz-fixture:e-2025',
      year: 2025,
      crossCheck: 'conflict',
      crossCheckCents: 1_250_000,
    });
    await insertStateLobbyingRow(db, {
      entityId: entity.id,
      scope: 'ZY',
      sourceKey: 'lobby:ZY:zz-fixture:e-2025',
      year: 2025,
    });
    await insertStateLobbyingRow(db, {
      entityId: entity.id,
      personId: person.id,
      sourceKey: 'lobby:ZZ:zz-fixture:official',
    });
    await insertStateLobbyingRow(db, { entityId: unlinked.id, sourceKey: 'lobby:ZZ:zz-fixture:u' });

    const rows = await stateLobbyingForEntity(db, entity.id);
    expect(rows.map((r) => r.key)).toEqual([
      'lobby:ZY:zz-fixture:e-2025',
      'lobby:ZZ:zz-fixture:e-2025',
      'lobby:ZZ:zz-fixture:e-2024',
    ]);
    expect(rows[1]).toMatchObject({
      scope: 'ZZ',
      kind: 'employer_year',
      compensationCents: 1_200_000,
      expensesCents: 30_000,
      crossCheck: 'conflict',
      crossCheckCents: 1_250_000,
      officialHosts: HOSTS,
    });
    expect(rows[0]?.officialHosts).toBeNull();
  });

  it('an entity with no employer year reads none', async () => {
    const db = getTestDb();
    const entity = await insertDonorEntity(db);
    expect(await stateLobbyingForEntity(db, entity.id)).toEqual([]);
  });
});
