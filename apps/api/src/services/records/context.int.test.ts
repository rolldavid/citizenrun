import { insertMoneyScope, setRecordScopeRule } from '@citizenrun/db/testing';
import { documentsShown, fundingShown, lobbyingShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resetRecordContextCache, resolveRecordContext, topicListsPublished } from './context.ts';

let testApp: TestApp;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
});

async function context() {
  return resolveRecordContext(testApp.deps, testApp.deps.clock.now());
}

async function setFunding(enabled: boolean): Promise<void> {
  await testApp.deps.db.execute(
    sql`update app_flags set enabled = ${enabled} where key = 'funding_on'`,
  );
}

describe('resolveRecordContext', () => {
  it('funding and records are on with the migration rows, and funding stays hidden without a loaded scope', async () => {
    const ctx = await context();
    expect(ctx.switches).toEqual({
      fundingOn: true,
      recordsOn: true,
      topicLinesOn: false,
      disclosuresOn: false,
      lobbyingOn: false,
    });
    expect(ctx.moneyScopes.size).toBe(0);
    expect(fundingShown(ctx, 'federal')).toBe(false);
  });

  it('the switch and a loaded scope turn funding on', async () => {
    await setFunding(true);
    await insertMoneyScope(testApp.deps.db, { cycles: [2024, 2026], topicLinesLive: false });
    const ctx = await context();
    expect(ctx.switches.fundingOn).toBe(true);
    expect(ctx.moneyScopes.get('federal')).toEqual({
      loadedCycles: [2024, 2026],
      topicLinesLive: false,
    });
    expect(fundingShown(ctx, 'federal')).toBe(true);
  });

  it('a new scope row is seen after 30 seconds and not before', async () => {
    await setFunding(true);
    expect(fundingShown(await context(), 'federal')).toBe(false);
    await insertMoneyScope(testApp.deps.db);
    testApp.deps.clock.advance(29_999);
    expect(fundingShown(await context(), 'federal')).toBe(false);
    testApp.deps.clock.advance(1);
    expect(fundingShown(await context(), 'federal')).toBe(true);
  });

  it('turning the switch off is seen after 30 seconds', async () => {
    await setFunding(true);
    await insertMoneyScope(testApp.deps.db);
    expect(fundingShown(await context(), 'federal')).toBe(true);
    await setFunding(false);
    testApp.deps.clock.advance(29_999);
    expect(fundingShown(await context(), 'federal')).toBe(true);
    testApp.deps.clock.advance(1);
    expect(fundingShown(await context(), 'federal')).toBe(false);
  });

  it('the record switches and scope rules are read', async () => {
    await testApp.deps.db.execute(
      sql`update app_flags set enabled = false where key in ('funding_on', 'records_on')`,
    );
    const before = await context();
    expect(before.switches).toEqual({
      fundingOn: false,
      recordsOn: false,
      topicLinesOn: false,
      disclosuresOn: false,
      lobbyingOn: false,
    });
    expect(before.scopeRules.size).toBe(57);
    expect(before.scopeRules.get('NC')).toEqual({ lists: 'on', directions: 'off' });
    expect(before.scopeRules.get('LA')).toEqual({ lists: 'on', directions: 'off' });

    await testApp.deps.db.execute(
      sql`update app_flags set enabled = true where key in ('records_on', 'topic_lines_on')`,
    );
    await setRecordScopeRule(testApp.deps.db, 'NC', { directions: 'on' });
    // Within 30 seconds of the change the cached values stay.
    testApp.deps.clock.advance(29_999);
    const cached = await context();
    expect(cached.switches).toEqual({
      fundingOn: false,
      recordsOn: false,
      topicLinesOn: false,
      disclosuresOn: false,
      lobbyingOn: false,
    });
    expect(cached.scopeRules.get('NC')).toEqual({ lists: 'on', directions: 'off' });
    // After 30 seconds the new ones show.
    testApp.deps.clock.advance(1);
    const after = await context();
    expect(after.switches).toEqual({
      fundingOn: false,
      recordsOn: true,
      topicLinesOn: true,
      disclosuresOn: false,
      lobbyingOn: false,
    });
    expect(after.scopeRules.get('NC')).toEqual({ lists: 'on', directions: 'on' });
    expect(after.scopeRules.get('US')).toEqual({ lists: 'on', directions: 'off' });
  });

  it('disclosures_on is read as the fourth switch and shows documents only when on', async () => {
    const off = await context();
    expect(off.switches.disclosuresOn).toBe(false);
    expect(documentsShown(off, true)).toBe(false);
    await testApp.deps.db.execute(
      sql`update app_flags set enabled = true where key = 'disclosures_on'`,
    );
    testApp.deps.clock.advance(30_000);
    const on = await context();
    expect(on.switches.disclosuresOn).toBe(true);
    expect(documentsShown(on, true)).toBe(true);
    expect(documentsShown(on, false)).toBe(false);
  });

  it('lobbying_on is read as a switch of its own and shows nothing without funding', async () => {
    await setFunding(false);
    const off = await context();
    expect(off.switches.lobbyingOn).toBe(false);
    expect(lobbyingShown(off)).toBe(false);
    const turn = async (key: string): Promise<RecordContext> => {
      await testApp.deps.db.execute(sql`update app_flags set enabled = true where key = ${key}`);
      testApp.deps.clock.advance(30_000);
      return context();
    };
    const alone = await turn('lobbying_on');
    expect(alone.switches.lobbyingOn).toBe(true);
    expect(lobbyingShown(alone)).toBe(false);
    expect(lobbyingShown(await turn('funding_on'))).toBe(true);
  });

  it("records is on and topic lines are off with the migration's rows", async () => {
    const ctx = await context();
    expect(ctx.switches.recordsOn).toBe(true);
    expect(ctx.switches.topicLinesOn).toBe(false);
    expect(topicListsPublished(ctx)).toBe(false);
  });

  it('the scope rules come from the table', async () => {
    const ctx = await context();
    expect(ctx.scopeRules.size).toBe(57);
    expect(ctx.scopeRules.get('LA')).toEqual({ lists: 'on', directions: 'off' });
    expect([...ctx.scopeRules.values()].every((rule) => rule.lists === 'on')).toBe(true);
  });

  it('resetting the cache shows a scope rule change at once', async () => {
    expect((await context()).scopeRules.get('NC')).toEqual({ lists: 'on', directions: 'off' });
    await setRecordScopeRule(testApp.deps.db, 'NC', { directions: 'on' });
    expect((await context()).scopeRules.get('NC')).toEqual({ lists: 'on', directions: 'off' });
    resetRecordContextCache();
    expect((await context()).scopeRules.get('NC')).toEqual({ lists: 'on', directions: 'on' });
  });

  it('topic lists are published only with all four conditions', async () => {
    const { db } = testApp.deps;
    // The `US` lists rule counts only while records are on, as the Record section's own rule.
    await db.execute(
      sql`update app_flags set enabled = true
          where key in ('funding_on', 'topic_lines_on', 'records_on')`,
    );
    await insertMoneyScope(db, { topicLinesLive: true });
    /** The context read afresh: past the flag helper's 30 seconds, with the scope cache emptied. */
    async function fresh() {
      testApp.deps.clock.advance(30_000);
      resetRecordContextCache();
      return context();
    }
    expect(topicListsPublished(await fresh())).toBe(true);

    await setFunding(false);
    expect(topicListsPublished(await fresh())).toBe(false);
    await setFunding(true);

    await db.execute(sql`update app_flags set enabled = false where key = 'topic_lines_on'`);
    expect(topicListsPublished(await fresh())).toBe(false);
    await db.execute(sql`update app_flags set enabled = true where key = 'topic_lines_on'`);

    await db.execute(sql`update money_scopes set topic_lines_live = false where scope = 'federal'`);
    expect(topicListsPublished(await fresh())).toBe(false);
    await db.execute(sql`update money_scopes set topic_lines_live = true where scope = 'federal'`);

    await setRecordScopeRule(db, 'US', { lists: 'off' });
    expect(topicListsPublished(await fresh())).toBe(false);
    await setRecordScopeRule(db, 'US', { lists: 'on' });
    expect(topicListsPublished(await fresh())).toBe(true);

    await db.execute(sql`update app_flags set enabled = false where key = 'records_on'`);
    expect(topicListsPublished(await fresh())).toBe(false);
  });
});
