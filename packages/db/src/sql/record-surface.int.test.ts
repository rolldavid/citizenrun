import { describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import {
  captureStatements,
  getTestDb,
  insertJurisdiction,
  insertOffice,
  insertRecordBody,
  setRecordScopeRule,
} from '../testing/index.ts';
import { recordsLiveOfficeIds } from './record-surface.ts';

// Fixture rows only: the Congress bodies sit in scope `US`; the state chamber in `NC`.

const LISTED = { stage: 'listed', listedOn: '2026-01-05' } as const;
const DIRECTED = {
  stage: 'directed',
  auditStatus: 'passed',
  auditedOn: '2026-02-01',
  listedOn: '2026-01-05',
  directedOn: '2026-02-02',
} as const;

async function ncChamberOffice(db: Db): Promise<string> {
  const nc = await insertJurisdiction(db, { state: 'NC' });
  return (await insertOffice(db, { jurisdictionId: nc.id, officeTypeId: 'state-house' })).id;
}

describe('recordsLiveOfficeIds', () => {
  it("a listed body's offices are live", async () => {
    const db = getTestDb();
    await insertRecordBody(db, { congress: 'us-house', ...LISTED });
    const office = await insertOffice(db, { officeTypeId: 'us-house' });
    const other = await insertOffice(db, { officeTypeId: 'governor' });
    const live = await recordsLiveOfficeIds(db, [office.id, other.id], { recordsOn: true });
    expect([...live]).toEqual([office.id]);
  });

  it("a directed body's offices are live", async () => {
    const db = getTestDb();
    await insertRecordBody(db, { congress: 'us-senate', ...DIRECTED });
    const office = await insertOffice(db, { officeTypeId: 'us-senate' });
    expect([...(await recordsLiveOfficeIds(db, [office.id], { recordsOn: true }))]).toEqual([
      office.id,
    ]);
  });

  it("an off body's offices are not", async () => {
    const db = getTestDb();
    await insertRecordBody(db, { congress: 'us-house' });
    await insertRecordBody(db, {
      sourceKey: 'nc-fixture',
      scope: 'NC',
      state: 'NC',
      coverage: 'no_vote_data',
    });
    const house = await insertOffice(db, { officeTypeId: 'us-house' });
    const chamber = await ncChamberOffice(db);
    expect(await recordsLiveOfficeIds(db, [house.id, chamber], { recordsOn: true })).toEqual(
      new Set(),
    );
  });

  it('a scope whose lists rule is off is not live', async () => {
    const db = getTestDb();
    await insertRecordBody(db, { congress: 'us-house', ...LISTED });
    await insertRecordBody(db, { sourceKey: 'nc-fixture', scope: 'NC', state: 'NC', ...LISTED });
    const house = await insertOffice(db, { officeTypeId: 'us-house' });
    const chamber = await ncChamberOffice(db);
    expect(await recordsLiveOfficeIds(db, [house.id, chamber], { recordsOn: true })).toEqual(
      new Set([house.id, chamber]),
    );
    await setRecordScopeRule(db, 'NC', { lists: 'off' });
    expect(await recordsLiveOfficeIds(db, [house.id, chamber], { recordsOn: true })).toEqual(
      new Set([house.id]),
    );
  });

  it('records off returns nothing and runs no statement', async () => {
    const db = getTestDb();
    await insertRecordBody(db, { congress: 'us-house', ...LISTED });
    const office = await insertOffice(db, { officeTypeId: 'us-house' });
    const { result, statements } = await captureStatements(async () => [
      await recordsLiveOfficeIds(db, [office.id], { recordsOn: false }),
      await recordsLiveOfficeIds(db, [], { recordsOn: true }),
    ]);
    expect(result).toEqual([new Set(), new Set()]);
    expect(statements).toHaveLength(0);
  });

  it('the statement starts with the marker comment', async () => {
    const db = getTestDb();
    const office = await insertOffice(db, { officeTypeId: 'us-house' });
    const { statements } = await captureStatements(() =>
      recordsLiveOfficeIds(db, [office.id], { recordsOn: true }),
    );
    expect(statements).toHaveLength(1);
    expect(statements[0]?.startsWith('/* records-live-office-ids */')).toBe(true);
  });
});
