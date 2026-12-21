import { STATE_CODES } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { flagsOf } from '../../deps.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { candidateToolsOn } from './candidate-tools.ts';

// The one reader of state_rules.candidate_tools (D-095, D-415 row 12), through the flag helper.
const SECOND_MS = 1000;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

describe('candidateToolsOn', () => {
  it("every state and DC is on with the migration's rows", async () => {
    expect(STATE_CODES).toHaveLength(56);
    expect(STATE_CODES).toContain('DC');
    const flags = flagsOf(testApp.deps);
    const off: string[] = [];
    for (const state of STATE_CODES) {
      if (!(await candidateToolsOn(flags, state))) {
        off.push(state);
      }
    }
    expect(off).toEqual([]);
  });

  it("a state an admin switched off is off after the helper's cache expires", async () => {
    const flags = flagsOf(testApp.deps);
    expect(await candidateToolsOn(flags, 'NC')).toBe(true);
    await testApp.deps.db.execute(
      sql`update state_rules set candidate_tools = false where state = 'NC'`,
    );
    // Within the 30 seconds the cached rules still hold.
    testApp.deps.clock.advance(29 * SECOND_MS);
    expect(await candidateToolsOn(flags, 'NC')).toBe(true);
    testApp.deps.clock.advance(2 * SECOND_MS);
    expect(await candidateToolsOn(flags, 'NC')).toBe(false);
    // Only that state changed.
    expect(await candidateToolsOn(flags, 'WA')).toBe(true);
  });

  it('a null state is off', async () => {
    expect(await candidateToolsOn(flagsOf(testApp.deps), null)).toBe(false);
  });

  it('a state with no row is off', async () => {
    expect(await candidateToolsOn(flagsOf(testApp.deps), 'YY')).toBe(false);
  });
});
