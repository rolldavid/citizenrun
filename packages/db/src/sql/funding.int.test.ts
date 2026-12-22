import { newId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import {
  FIXTURE_LOBBYING_URL,
  captureStatements,
  getTestDb,
  insertDonorEntity,
  insertJurisdiction,
  insertMoneyPersonCycle,
  insertMoneyReceipt,
  insertMoneyScope,
  insertPerson,
  insertStateLobbyingRow,
} from '../testing/index.ts';
import type { PersonRef } from '../testing/index.ts';
import {
  personScopes,
  spendingPayeesOf,
  stateLobbyingForEntity,
  stateLobbyingForPerson,
  stateNamesOf,
  stateReceiptsThroughLinks,
} from './funding.ts';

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

/** A state donor of a scope and its state_direct row to a state filer in a period. */
async function stateRow(
  db: Db,
  scope: string,
  filerId: string,
  cycle: number,
  slug: string,
): Promise<string> {
  const entity = await insertDonorEntity(db, {
    kind: 'organisation',
    sourceKey: `state:${scope}:${slug}`,
    entityType: 'state_donor',
    scope,
    nameAsFiled: `FIXTURE ${slug.toUpperCase()}`,
  });
  const sourceKey = `${scope}:${String(cycle)}:${filerId}:${entity.sourceKey}:state_direct`;
  await insertMoneyReceipt(db, {
    entity: { id: entity.id, sourceKey: entity.sourceKey, fecCommitteeId: null },
    sourceKey,
    scope,
    cycle,
    channel: 'state_direct',
    committeeId: null,
    recipientCommitteeId: null,
    stateFilerId: filerId,
    recipientKind: 'campaign',
    builtFrom: 'state_file',
    sourceFiles: null,
    sourceUrl: 'https://data.example.test/fixture-report/1',
  });
  return sourceKey;
}

describe('personScopes', () => {
  it("a person's scopes are listed once each", async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    const ref: PersonRef = { id: person.id, sourceKey: person.sourceKey };
    await insertMoneyPersonCycle(db, { person: ref, scope: 'federal', cycle: 2024 });
    await insertMoneyPersonCycle(db, { person: ref, scope: 'federal', cycle: 2026 });
    for (const cycle of [2025, 2026]) {
      await insertMoneyPersonCycle(db, {
        person: ref,
        scope: 'ZZ',
        cycle,
        windowFirstCycle: 2025,
        windowFrom: '2025-01-01',
        windowTo: '2026-06-30',
      });
    }
    const { result, statements } = await captureStatements(() => personScopes(db, person.id));
    expect(result).toEqual(['ZZ', 'federal']);
    expect(statements).toHaveLength(1);
    expect(await personScopes(db, (await insertPerson(db)).id)).toEqual([]);
  });
});

describe('stateReceiptsThroughLinks', () => {
  it('state rows come through their state filer links only', async () => {
    const db = getTestDb();
    await stateScope(db, 'ZZ');
    const mine = await stateRow(db, 'ZZ', 'FIXTURE-1', 2025, 'fixture-mine');
    await stateRow(db, 'ZZ', 'FIXTURE-2', 2025, 'fixture-other-filer');
    await stateRow(db, 'ZZ', 'FIXTURE-1', 2024, 'fixture-other-period');
    const { result, statements } = await captureStatements(() =>
      stateReceiptsThroughLinks(db, 'ZZ', [
        { linkKey: 'link-b', cycle: 2025, stateFilerId: 'FIXTURE-1' },
        { linkKey: 'link-a', cycle: 2025, stateFilerId: 'FIXTURE-1' },
      ]),
    );
    expect(statements).toHaveLength(1);
    expect(result.map((r) => [r.key, r.linkKey, r.stateFilerId, r.entityKey])).toEqual([
      [mine, 'link-a', 'FIXTURE-1', 'state:ZZ:fixture-mine'],
    ]);
    expect(result[0]).toMatchObject({
      channel: 'state_direct',
      position: null,
      sourceUrl: 'https://data.example.test/fixture-report/1',
      matchedByName: false,
      sourceFiles: null,
    });
    const none = await stateReceiptsThroughLinks(
      db,
      'ZZ',
      [{ linkKey: 'link-a', cycle: 2025, stateFilerId: 'FIXTURE-1' }],
      ['state_ie'],
    );
    expect(none).toEqual([]);
  });

  it('a state row of another scope is not found', async () => {
    const db = getTestDb();
    await stateScope(db, 'ZZ');
    await stateScope(db, 'ZY');
    await stateRow(db, 'ZY', 'FIXTURE-1', 2025, 'fixture-elsewhere');
    expect(
      await stateReceiptsThroughLinks(db, 'ZZ', [
        { linkKey: 'link-a', cycle: 2025, stateFilerId: 'FIXTURE-1' },
      ]),
    ).toEqual([]);
  });

  it('an empty link list runs no statement', async () => {
    const db = getTestDb();
    const { result, statements } = await captureStatements(() =>
      stateReceiptsThroughLinks(db, 'ZZ', []),
    );
    expect(result).toEqual([]);
    expect(statements).toEqual([]);
    const noChannel = await captureStatements(() =>
      stateReceiptsThroughLinks(db, 'ZZ', [{ linkKey: 'a', cycle: 2025, stateFilerId: 'F' }], []),
    );
    expect(noChannel.statements).toEqual([]);
  });
});

describe('spendingPayeesOf', () => {
  async function payee(
    db: Db,
    p: { key: string; line: string; name: string; cents: number },
  ): Promise<void> {
    await db.execute(
      sql`insert into money_spending_payees (id, source_key, line_source_key, scope, cycle, purpose,
            payee_name, payee_entity, amount_cents, count, latest_date, source_url, checked_at)
          values (${newId()}::uuid, ${p.key}, ${p.line}, 'federal', 2026, 'advertising', ${p.name},
            'ORG', ${p.cents}, 1, '2026-05-01', 'https://fixture.example.test/f/1',
            '2026-10-01T00:00:00Z'::timestamptz)`,
    );
  }

  it('reads only the payees of the lines given, by line, amount descending, then name', async () => {
    const db = getTestDb();
    await payee(db, { key: 'p:1', line: 'line:a', name: 'Fixture B Org', cents: 100 });
    await payee(db, { key: 'p:2', line: 'line:a', name: 'Fixture A Org', cents: 100 });
    await payee(db, { key: 'p:3', line: 'line:a', name: 'Fixture C Org', cents: 900 });
    await payee(db, { key: 'p:4', line: 'line:other', name: 'Fixture Unread Org', cents: 5_000 });
    const rows = await spendingPayeesOf(db, ['line:a']);
    expect(rows.map((r) => [r.payeeName, r.amountCents])).toEqual([
      ['Fixture C Org', 900],
      ['Fixture A Org', 100],
      ['Fixture B Org', 100],
    ]);
    expect(rows[0]).toMatchObject({ lineKey: 'line:a', cycle: 2026, latestDate: '2026-05-01' });
    expect(await spendingPayeesOf(db, [])).toEqual([]);
  });
});

describe('stateNamesOf', () => {
  it("reads a state's stored jurisdiction name by its code and nothing for an unknown code", async () => {
    const db = getTestDb();
    await insertJurisdiction(db, { state: 'ZZ', kind: 'state', name: 'Fixture State ZZ' });
    await insertJurisdiction(db, { state: 'ZZ', kind: 'county', name: 'Fixture County' });
    const names = await stateNamesOf(db, ['ZZ', 'ZY']);
    expect([...names]).toEqual([['ZZ', 'Fixture State ZZ']]);
    expect(await stateNamesOf(db, [])).toEqual(new Map());
  });
});
