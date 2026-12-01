import { declarations } from '@citizenrun/db';
import { insertDeclaration, insertElection } from '@citizenrun/db/testing';
import { addDays } from '@citizenrun/rules';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { electionIdOf, insertBallotShape } from './__fixtures__/ballot-shapes.fixtures.ts';
import { loadBallotContext, selectBallot } from './ballot-select.ts';
import type { BallotSelection } from './ballot-select.ts';
import { syncElectionId } from './election-sync.ts';

const NOW = new Date('2027-03-05T18:00:00.000Z');

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp({ clock: new FakeClock(NOW) });
});

async function storedElectionOf(declarationId: string): Promise<string | null> {
  const [row] = await testApp.deps.db
    .select({ electionId: declarations.electionId })
    .from(declarations)
    .where(eq(declarations.id, declarationId));
  if (row === undefined) {
    throw new Error('The declaration is missing.');
  }
  return row.electionId;
}

/** A nonpartisan office whose null line selects its general, a declaration storing `stored`, and the selection. */
async function declarationStoring(
  stored: (shape: Awaited<ReturnType<typeof insertBallotShape>>) => Promise<string | null>,
  endedAt: Date | null = null,
) {
  const db = testApp.deps.db;
  const shape = await insertBallotShape(db, 'NONPARTISAN_WITH_INCUMBENT', testApp.deps.clock);
  const storedElectionId = await stored(shape);
  const declaration = await insertDeclaration(
    db,
    { officeId: shape.officeId, electionId: storedElectionId, endedAt },
    { now: NOW },
  );
  const ctx = await loadBallotContext(db, shape.officeId, NOW);
  const selection: BallotSelection = selectBallot(ctx, null);
  expect(selection.electionId).toBe(electionIdOf(shape, 'general'));
  return { declaration, ctx, selection, storedElectionId, general: electionIdOf(shape, 'general') };
}

function sync(input: Awaited<ReturnType<typeof declarationStoring>>) {
  return syncElectionId(
    testApp.deps.db,
    {
      declarationId: input.declaration.id,
      endedAt: input.declaration.endedAt,
      storedElectionId: input.storedElectionId,
      selection: input.selection,
    },
    input.ctx,
  );
}

describe('syncElectionId', () => {
  it('a past stored election moves', async () => {
    const input = await declarationStoring(async (shape) => {
      const past = await insertElection(
        testApp.deps.db,
        { officeId: shape.officeId, kind: 'special', electionDate: addDays(shape.today, -10) },
        { now: NOW },
      );
      return past.id;
    });
    expect(await sync(input)).toBe(input.general);
    expect(await storedElectionOf(input.declaration.id)).toBe(input.general);
  });

  it('a retired stored election moves', async () => {
    const input = await declarationStoring(async (shape) => {
      const retired = await insertElection(
        testApp.deps.db,
        {
          officeId: shape.officeId,
          kind: 'special',
          electionDate: addDays(shape.today, 50),
          retiredAt: NOW,
        },
        { now: NOW },
      );
      return retired.id;
    });
    expect(await sync(input)).toBe(input.general);
    expect(await storedElectionOf(input.declaration.id)).toBe(input.general);
  });

  it('a null stored election moves', async () => {
    const input = await declarationStoring(() => Promise.resolve(null));
    expect(await sync(input)).toBe(input.general);
    expect(await storedElectionOf(input.declaration.id)).toBe(input.general);
  });

  it('an upcoming stored election stays', async () => {
    const input = await declarationStoring(async (shape) => {
      const special = await insertElection(
        testApp.deps.db,
        { officeId: shape.officeId, kind: 'special', electionDate: addDays(shape.today, 60) },
        { now: NOW },
      );
      return special.id;
    });
    // The selection names the general; the stored special is upcoming, so nothing moves.
    expect(input.selection.electionId).not.toBe(input.storedElectionId);
    testApp.resetStatementCount();
    expect(await sync(input)).toBe(input.storedElectionId);
    expect(testApp.statementCount()).toBe(0);
    expect(await storedElectionOf(input.declaration.id)).toBe(input.storedElectionId);
  });

  it('an ended declaration never moves', async () => {
    const input = await declarationStoring(async (shape) => {
      const past = await insertElection(
        testApp.deps.db,
        { officeId: shape.officeId, kind: 'special', electionDate: addDays(shape.today, -10) },
        { now: NOW },
      );
      return past.id;
    }, NOW);
    expect(await sync(input)).toBe(input.storedElectionId);
    expect(await storedElectionOf(input.declaration.id)).toBe(input.storedElectionId);
  });

  it('a stored election equal to the selection writes nothing', async () => {
    const input = await declarationStoring((shape) =>
      Promise.resolve(electionIdOf(shape, 'general')),
    );
    testApp.resetStatementCount();
    expect(await sync(input)).toBe(input.general);
    expect(testApp.statementCount()).toBe(0);
  });
});
