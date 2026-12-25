import { newId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import {
  getTestDb,
  insertJurisdiction,
  insertMeasure,
  insertOffice,
  insertPerson,
  insertSuppression,
} from '../testing/index.ts';
import {
  executiveOffice,
  officeExecutiveActions,
  personExecutiveActions,
} from './records-executive.ts';
import type { ExecutiveActionsQuery } from './records-executive.ts';

// The executive action reads: order, cursor, the kind and scope filters, the joins.

const CHECKED_AT = new Date('2026-12-01T12:00:00.000Z');
const SOURCE = 'https://fixture.example.gov/actions/';
const ALL: ExecutiveActionsQuery = { kinds: null, scopes: ['US', 'NC'], cursor: null, limit: 20 };

type ActionInput = {
  key: string;
  kind: string;
  scope: string;
  officeId: string;
  personId?: string | null;
  date: string;
  measureKey?: string | null;
  measureId?: string | null;
  documentUrl?: string | null;
};

/** Inserts one executive action with made-up words; the table's checks hold for every call here. */
async function insertAction(db: Db, a: ActionInput): Promise<void> {
  const personId = a.personId ?? null;
  await db.execute(
    sql`insert into executive_actions (
          id, source_key, kind, scope, office_id, person_id, holder_basis, holder_conflict,
          measure_key, measure_id, identifier, title, action_date, action_text, number,
          agreement_model, source_url, document_url, checked_at)
        values (
          ${newId()}::uuid, ${a.key}, ${a.kind}, ${a.scope}, ${a.officeId}::uuid,
          ${personId}::uuid, ${personId === null ? null : 'term_dates'}, false,
          ${a.measureKey ?? null}, ${a.measureId ?? null}::uuid, null,
          ${`Fixture act ${a.key}`}, ${a.date}::date, 'Fixture words', null,
          ${a.kind === 'agreement_287g' ? 'task_force' : null}, ${SOURCE},
          ${a.documentUrl ?? null}, ${CHECKED_AT.toISOString()}::timestamptz)`,
  );
}

/** A chief executive office (federal), a governor's office in NC, and one person who held both. */
async function offices(db: Db) {
  const nation = await insertJurisdiction(db, { state: 'US' });
  const nc = await insertJurisdiction(db, { state: 'NC' });
  const chief = await insertOffice(db, {
    jurisdictionId: nation.id,
    officeTypeId: 'us-president',
    title: 'Fixture Chief Executive',
  });
  const governor = await insertOffice(db, {
    jurisdictionId: nc.id,
    officeTypeId: 'governor',
    title: 'Fixture Governor',
  });
  const person = await insertPerson(db, { name: 'Fixture Executive' });
  return { chief, governor, person };
}

describe('personExecutiveActions and officeExecutiveActions', () => {
  it('orders by date descending, then key ascending, across the offices a person held', async () => {
    const db = getTestDb();
    const { chief, governor, person } = await offices(db);
    await insertAction(db, {
      key: 'exec:US:executive_order:2',
      kind: 'executive_order',
      scope: 'US',
      officeId: chief.id,
      personId: person.id,
      date: '2025-03-01',
    });
    await insertAction(db, {
      key: 'exec:US:executive_order:1',
      kind: 'executive_order',
      scope: 'US',
      officeId: chief.id,
      personId: person.id,
      date: '2025-03-01',
    });
    await insertAction(db, {
      key: 'exec:NC:bill_vetoed:openstates:ocd-bill/fixture-1',
      kind: 'bill_vetoed',
      scope: 'NC',
      officeId: governor.id,
      personId: person.id,
      date: '2022-06-01',
      measureKey: 'openstates:ocd-bill/fixture-1',
    });
    const rows = await personExecutiveActions(db, person.id, ALL);
    expect(rows.map((row) => [row.sourceKey, row.officeTitle])).toEqual([
      ['exec:US:executive_order:1', 'Fixture Chief Executive'],
      ['exec:US:executive_order:2', 'Fixture Chief Executive'],
      ['exec:NC:bill_vetoed:openstates:ocd-bill/fixture-1', 'Fixture Governor'],
    ]);
    expect(rows[0]).toMatchObject({
      personId: person.id,
      personName: 'Fixture Executive',
      holderBasis: 'term_dates',
      actionDate: '2025-03-01',
      checkedAt: CHECKED_AT,
    });
  });

  it('names nobody for a person taken down', async () => {
    const db = getTestDb();
    const { governor, person } = await offices(db);
    await insertAction(db, {
      key: 'exec:NC:bill_vetoed:openstates:ocd-bill/fixture-1',
      kind: 'bill_vetoed',
      scope: 'NC',
      officeId: governor.id,
      personId: person.id,
      date: '2022-06-01',
      measureKey: 'openstates:ocd-bill/fixture-1',
    });
    expect(await officeExecutiveActions(db, governor.id, ALL)).toMatchObject([
      { personId: person.id, personName: 'Fixture Executive' },
    ]);
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: person.sourceKey,
      field: '*',
    });
    expect(await officeExecutiveActions(db, governor.id, ALL)).toMatchObject([
      { personId: null, personName: null },
    ]);
  });

  it('a cursor continues after the last row, ties broken by key', async () => {
    const db = getTestDb();
    const { chief } = await offices(db);
    for (const [n, date] of [
      [1, '2025-01-10'],
      [2, '2025-01-10'],
      [3, '2025-01-09'],
      [4, '2025-01-11'],
    ] as const) {
      await insertAction(db, {
        key: `exec:US:executive_order:${String(n)}`,
        kind: 'executive_order',
        scope: 'US',
        officeId: chief.id,
        date,
      });
    }
    const first = await officeExecutiveActions(db, chief.id, { ...ALL, limit: 2 });
    expect(first.map((row) => row.sourceKey)).toEqual([
      'exec:US:executive_order:4',
      'exec:US:executive_order:1',
    ]);
    const last = first.at(-1);
    if (last === undefined) throw new Error('no row');
    const second = await officeExecutiveActions(db, chief.id, {
      ...ALL,
      limit: 2,
      cursor: { date: last.actionDate, key: last.sourceKey },
    });
    expect(second.map((row) => row.sourceKey)).toEqual([
      'exec:US:executive_order:2',
      'exec:US:executive_order:3',
    ]);
  });

  it('the kind filter keeps only the kinds named', async () => {
    const db = getTestDb();
    const { chief } = await offices(db);
    await insertAction(db, {
      key: 'exec:US:executive_order:7',
      kind: 'executive_order',
      scope: 'US',
      officeId: chief.id,
      date: '2025-01-10',
    });
    await insertAction(db, {
      key: 'exec:US:bill_signed:congress:119:hr:9001',
      kind: 'bill_signed',
      scope: 'US',
      officeId: chief.id,
      date: '2025-01-12',
      measureKey: 'congress:119:hr:9001',
    });
    const signed = await officeExecutiveActions(db, chief.id, { ...ALL, kinds: ['bill_signed'] });
    expect(signed.map((row) => row.kind)).toEqual(['bill_signed']);
    expect(await officeExecutiveActions(db, chief.id, { ...ALL, kinds: [] })).toEqual([]);
  });

  it('only the scopes given are read', async () => {
    const db = getTestDb();
    const { chief, governor, person } = await offices(db);
    await insertAction(db, {
      key: 'exec:US:executive_order:8',
      kind: 'executive_order',
      scope: 'US',
      officeId: chief.id,
      personId: person.id,
      date: '2025-01-10',
    });
    await insertAction(db, {
      key: 'exec:NC:bill_signed:openstates:ocd-bill/fixture-2',
      kind: 'bill_signed',
      scope: 'NC',
      officeId: governor.id,
      personId: person.id,
      date: '2022-01-10',
      measureKey: 'openstates:ocd-bill/fixture-2',
    });
    const usOnly = await personExecutiveActions(db, person.id, { ...ALL, scopes: ['US'] });
    expect(usOnly.map((row) => row.scope)).toEqual(['US']);
    expect(await personExecutiveActions(db, person.id, { ...ALL, scopes: [] })).toEqual([]);
  });

  it('a loaded measure gives its slug, a missing one null; links carry their hosts', async () => {
    const db = getTestDb();
    const { chief } = await offices(db);
    const measure = await insertMeasure(db, { sourceKey: 'congress:119:hr:9002' });
    await insertAction(db, {
      key: 'exec:US:bill_signed:congress:119:hr:9002',
      kind: 'bill_signed',
      scope: 'US',
      officeId: chief.id,
      date: '2025-02-02',
      measureKey: measure.sourceKey,
      measureId: measure.id,
      documentUrl: 'https://Law.Fixture.example.gov/pl/119/1',
    });
    await insertAction(db, {
      key: 'exec:US:bill_vetoed:congress:119:hr:9003',
      kind: 'bill_vetoed',
      scope: 'US',
      officeId: chief.id,
      date: '2025-02-01',
      measureKey: 'congress:119:hr:9003',
    });
    const [loaded, missing] = await officeExecutiveActions(db, chief.id, ALL);
    expect(loaded?.measure).toEqual({ key: measure.sourceKey, slug: measure.slug });
    expect(loaded?.links).toEqual([
      { kind: 'source', url: SOURCE, host: 'fixture.example.gov' },
      {
        kind: 'document',
        url: 'https://Law.Fixture.example.gov/pl/119/1',
        host: 'law.fixture.example.gov',
      },
    ]);
    expect(missing?.measure).toBeNull();
    expect(missing?.links).toEqual([{ kind: 'source', url: SOURCE, host: 'fixture.example.gov' }]);
    expect(missing?.personId).toBeNull();
    expect(missing?.personName).toBeNull();
  });
});

describe('executiveOffice', () => {
  it("a federal office's scope is US, a state office's its state; retired is read", async () => {
    const db = getTestDb();
    const { chief, governor } = await offices(db);
    expect(await executiveOffice(db, chief.id)).toEqual({
      id: chief.id,
      scope: 'US',
      retired: false,
    });
    await db.execute(sql`update offices set retired_at = now() where id = ${governor.id}::uuid`);
    expect(await executiveOffice(db, governor.id)).toEqual({
      id: governor.id,
      scope: 'NC',
      retired: true,
    });
    expect(await executiveOffice(db, newId())).toBeNull();
  });
});
