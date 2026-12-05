import { insertMoneyScope } from '@citizenrun/db/testing';
import { fundingShown } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resetRecordContextCache, resolveRecordContext } from './context.ts';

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
  it('funding is off with the migration rows', async () => {
    const ctx = await context();
    expect(ctx.switches).toEqual({ fundingOn: false });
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
});
