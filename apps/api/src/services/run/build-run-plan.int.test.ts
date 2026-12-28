import { declarations } from '@citizenrun/db';
import { insertDeclaration, insertForm } from '@citizenrun/db/testing';
import { GENERIC_RUN_PLAN_STEPS, RunPlanSchema } from '@citizenrun/shared';
import type { BallotLine } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { count, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { civicReadContextOf } from '../civic/loaders.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import {
  BALLOT_SHAPES,
  ballotContextOf,
  electionIdOf,
  insertBallotShape,
} from './__fixtures__/ballot-shapes.fixtures.ts';
import type { BallotShape } from './__fixtures__/ballot-shapes.fixtures.ts';
import { ballotOptions } from './ballot-select.ts';
import { buildRunPlan } from './build-run-plan.ts';

const NOW = new Date('2027-03-05T18:00:00.000Z');

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp({ clock: new FakeClock(NOW) });
});

async function shapeWithDeclaration(shape: BallotShape, ballotLine: BallotLine | null = null) {
  const db = testApp.deps.db;
  const ids = await insertBallotShape(db, shape, testApp.deps.clock);
  const declaration = await insertDeclaration(
    db,
    { officeId: ids.officeId, ballotLine },
    { now: NOW },
  );
  return { ids, declaration };
}

function planOf(declaration: Awaited<ReturnType<typeof insertDeclaration>>) {
  return buildRunPlan(
    testApp.deps.db,
    {
      id: declaration.id,
      officeId: declaration.officeId,
      ballotLine: declaration.ballotLine,
      planState: declaration.planState,
    },
    NOW,
    civicReadContextOf(testApp.deps),
  );
}

describe('buildRunPlan', () => {
  it('each shape builds a plan that parses', async () => {
    for (const shape of BALLOT_SHAPES) {
      const ids = await insertBallotShape(testApp.deps.db, shape, testApp.deps.clock);
      const options = ballotOptions(ballotContextOf(shape, ids.today, ids));
      expect(options.length, shape).toBeGreaterThan(0);
      for (const option of options) {
        const declaration = await insertDeclaration(
          testApp.deps.db,
          { officeId: ids.officeId, ballotLine: option.line },
          { now: NOW },
        );
        const plan = RunPlanSchema.parse(await planOf(declaration));
        expect(plan.ballotLineOptions, `${shape} ${String(option.line)}`).toEqual(options);
        expect(plan.ballotLine).toBe(option.line);
        expect(plan.declarationId).toBe(declaration.id);
      }
    }
  });

  it('a party line shows its primary and the incumbent track beside', async () => {
    const party = await shapeWithDeclaration('PARTY_PRIMARIES', 'party:democratic');
    const plan = await planOf(party.declaration);
    expect(plan.election?.id).toBe(electionIdOf(party.ids, 'dem1'));
    expect(plan.track?.track).toBe('party_primary');
    expect(plan.incumbentTrack).toBeNull();
    // The +120 primary's track: closes +74 at noon in the office's zone.
    const filing = plan.steps.find((step) => step.id === 'file_paperwork');
    expect(filing?.deadline).toEqual({
      date: plan.track?.closesOn,
      time: '12:00',
      timezone: 'America/Chicago',
    });
    expect(plan.signatures.required.value).toBe(500);
    expect(plan.fee.value).toBe(10_000);

    const nonpartisan = await shapeWithDeclaration('NONPARTISAN_WITH_INCUMBENT');
    const both = await planOf(nonpartisan.declaration);
    expect(both.track?.track).toBe('nonpartisan');
    expect(both.incumbentTrack?.track).toBe('incumbent');
  });

  it('a top-two office shows its nonpartisan track for every line but write-in', async () => {
    // D-959: TOP_TWO's primary and general carry only a nonpartisan track.
    const undecided = await shapeWithDeclaration('TOP_TWO');
    const plan = await planOf(undecided.declaration);
    expect(plan.election?.id).toBe(electionIdOf(undecided.ids, 'primary'));
    expect(plan.track?.track).toBe('nonpartisan');
    const filing = plan.steps.find((step) => step.id === 'file_paperwork');
    expect(filing?.deadline?.date).toBe(plan.track?.closesOn);
    // No line to choose: every line selects the same track and no party primary is held.
    expect(plan.steps.map((step) => step.id)).not.toContain('choose_ballot_line');

    const independent = await shapeWithDeclaration('TOP_TWO', 'independent');
    const general = await planOf(independent.declaration);
    expect(general.election?.id).toBe(electionIdOf(independent.ids, 'general'));
    expect(general.track?.track).toBe('nonpartisan');
    expect(general.steps.map((step) => step.id)).not.toContain('choose_ballot_line');
    expect(general.ballotLineOptions).toEqual([
      {
        line: 'independent',
        electionId: electionIdOf(independent.ids, 'general'),
        available: true,
      },
    ]);
  });

  it('a partisan declaration with no line', async () => {
    const { declaration, ids } = await shapeWithDeclaration('PARTY_PRIMARIES');
    const plan = await planOf(declaration);
    expect(plan.steps.map((step) => step.id)).toContain('choose_ballot_line');
    expect(plan.track).toBeNull();
    expect(plan.election?.id).toBe(electionIdOf(ids, 'dem1'));
    expect(plan.eligibility.hatchActNotice).toBe(true);
  });

  it('no next election known', async () => {
    const { declaration } = await shapeWithDeclaration('NO_ELECTION');
    const plan = await planOf(declaration);
    expect(plan.election).toBeNull();
    expect(plan.phase).toBe('no_election');
    expect(plan.steps.every((step) => step.deadline === null)).toBe(true);
  });

  it('deadline passed', async () => {
    const { declaration } = await shapeWithDeclaration('FILING_CLOSED');
    const plan = await planOf(declaration);
    expect(plan.phase).toBe('closed');
    expect(plan.steps.find((step) => step.id === 'file_paperwork')?.passed).toBe(true);
  });

  it('a state with no template uses the generic steps', async () => {
    const { declaration } = await shapeWithDeclaration('PARTY_PRIMARIES', 'party:democratic');
    const plan = await planOf(declaration);
    expect(plan.state).toBe('ZZ');
    expect(plan.steps.map((step) => step.id)).toEqual(
      GENERIC_RUN_PLAN_STEPS.map((step) => step.id),
    );
    expect(plan.costToRun.notarizationCents).toBeNull();
  });

  it('sheets to print from the petition form', async () => {
    const { declaration, ids } = await shapeWithDeclaration('PARTY_PRIMARIES', 'independent');
    await insertForm(
      testApp.deps.db,
      {
        kind: 'petition',
        status: 'fillable',
        jurisdictionId: ids.jurisdictionId,
        fieldMap: {
          fields: [
            {
              pdf_name: 'FixtureName',
              type: 'text',
              source: 'name',
              option_value: null,
              max_length: null,
              note: null,
            },
          ],
          never_fill: [],
          flatten: true,
          rows_per_sheet: 10,
        },
      },
      { now: NOW },
    );
    const plan = await planOf(declaration);
    expect(plan.track?.track).toBe('independent');
    expect(plan.signatures.required.value).toBe(800);
    expect(plan.signatures.rowsPerSheet).toBe(10);
    // ceil(800 × 1.25 ÷ 10)
    expect(plan.signatures.sheetsToPrint).toBe(100);
  });

  it('nothing is written', async () => {
    const { declaration } = await shapeWithDeclaration('NONPARTISAN_WITH_INCUMBENT');
    const db = testApp.deps.db;
    const countRows = async () => (await db.select({ n: count() }).from(declarations))[0]?.n;
    const before = await countRows();
    await planOf(declaration);
    expect(await countRows()).toBe(before);
    const [row] = await db.select().from(declarations).where(eq(declarations.id, declaration.id));
    expect(row).toEqual(declaration);
    // The stored election stays null: moving it is syncElectionId's, called by the endpoints.
    expect(row?.electionId).toBeNull();
  });

  it('five reads at most', async () => {
    const { declaration } = await shapeWithDeclaration('PARTY_PRIMARIES', 'party:democratic');
    testApp.resetStatementCount();
    await planOf(declaration);
    // The office, the ballot context, the forms, loadElectionViews' one statement and the
    // selected election's report deadlines.
    expect(testApp.statementCount()).toBe(5);
    const noElection = await shapeWithDeclaration('NO_ELECTION');
    testApp.resetStatementCount();
    await planOf(noElection.declaration);
    // With no election selected there are no report deadlines to read.
    expect(testApp.statementCount()).toBe(3);
  });
});
