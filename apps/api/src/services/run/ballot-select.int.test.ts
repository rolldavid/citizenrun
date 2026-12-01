import {
  insertElection,
  insertFilingTrack,
  insertJurisdiction,
  insertOffice,
} from '@citizenrun/db/testing';
import { FakeClock, eachZone } from '@citizenrun/shared/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import {
  BALLOT_SHAPES,
  ballotContextOf,
  electionIdOf,
  insertBallotShape,
} from './__fixtures__/ballot-shapes.fixtures.ts';
import { loadBallotContext, loadBallotContexts } from './ballot-select.ts';

// 20:00 UTC on 2027-03-05: 06:00 on 2027-03-06 in Guam, 12:00 on 2027-03-05 in Los Angeles.
const NOW = new Date('2027-03-05T20:00:00.000Z');
const UNKNOWN_OFFICE = '00000000-0000-7000-8000-00000000dead';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp({ clock: new FakeClock(NOW) });
});

async function officeIn(zone: string, electionDates: readonly string[]) {
  const db = testApp.deps.db;
  const jurisdiction = await insertJurisdiction(db, { timezone: zone });
  const office = await insertOffice(db, { jurisdictionId: jurisdiction.id, partisan: false });
  const elections: string[] = [];
  for (const electionDate of electionDates) {
    const election = await insertElection(db, { officeId: office.id, electionDate }, { now: NOW });
    await insertFilingTrack(
      db,
      { electionId: election.id, opensOn: null, closesOn: '2027-03-01' },
      { now: NOW },
    );
    elections.push(election.id);
  }
  return { officeId: office.id, elections };
}

describe('loadBallotContexts', () => {
  it("upcoming means today in the jurisdiction's zone", async () => {
    await eachZone(async () => {
      const guam = await officeIn('Pacific/Guam', ['2027-03-06', '2027-03-05']);
      const losAngeles = await officeIn('America/Los_Angeles', ['2027-03-04', '2027-03-05']);
      const contexts = await loadBallotContexts(
        testApp.deps.db,
        [guam.officeId, losAngeles.officeId],
        NOW,
      );
      // Today in Guam is the 6th: its election on the 6th is upcoming, the one on the 5th is past.
      expect(contexts.get(guam.officeId)?.upcoming.map((election) => election.id)).toEqual([
        guam.elections[0],
      ]);
      expect(contexts.get(guam.officeId)?.timezone).toBe('Pacific/Guam');
      // Today in Los Angeles is the 5th: yesterday's election is not upcoming, today's is.
      expect(contexts.get(losAngeles.officeId)?.upcoming.map((election) => election.id)).toEqual([
        losAngeles.elections[1],
      ]);
    });
  });

  it('one statement for many offices', async () => {
    const db = testApp.deps.db;
    const written = [];
    for (const shape of BALLOT_SHAPES) {
      written.push({ shape, ids: await insertBallotShape(db, shape, testApp.deps.clock) });
    }
    testApp.resetStatementCount();
    const contexts = await loadBallotContexts(
      db,
      [...written.map((item) => item.ids.officeId), UNKNOWN_OFFICE],
      NOW,
    );
    expect(testApp.statementCount()).toBe(1);
    expect(contexts.size).toBe(5);
    expect(contexts.has(UNKNOWN_OFFICE)).toBe(false);
    for (const { shape, ids } of written) {
      expect(contexts.get(ids.officeId), shape).toEqual(ballotContextOf(shape, ids.today, ids));
    }
  });

  it('no office id issues no statement', async () => {
    testApp.resetStatementCount();
    expect((await loadBallotContexts(testApp.deps.db, [], NOW)).size).toBe(0);
    expect(testApp.statementCount()).toBe(0);
  });

  it('retired elections are not upcoming', async () => {
    const ids = await insertBallotShape(testApp.deps.db, 'PARTY_PRIMARIES', testApp.deps.clock);
    const context = await loadBallotContext(testApp.deps.db, ids.officeId, NOW);
    const upcoming = context.upcoming.map((election) => election.id);
    expect(upcoming).not.toContain(electionIdOf(ids, 'green'));
    expect(upcoming).toEqual([
      electionIdOf(ids, 'dem1'),
      electionIdOf(ids, 'rep'),
      electionIdOf(ids, 'general'),
      electionIdOf(ids, 'dem2'),
    ]);
  });

  it('an unknown office is not found', async () => {
    await expect(loadBallotContext(testApp.deps.db, UNKNOWN_OFFICE, NOW)).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});
