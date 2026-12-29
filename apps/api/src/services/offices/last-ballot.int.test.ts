import {
  insertCandidacy,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertPerson,
  insertResult,
  insertSuppression,
} from '@citizenrun/db/testing';
import { OfficeDetailSchema } from '@citizenrun/shared';
import type { CandidacyStatus, OfficeDetail } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// The people who were on the ballot of the last election, until a result replaces them. Every name
// is invented.

const ELECTION_DAY = '2026-11-03';
const DAY_PROOF = {
  source_url: 'https://elections.example.test/calendar',
  quote: 'The election is on November 3, 2026.',
  confidence: 'high',
  checked_at: '2026-10-01T08:00:00.000Z',
} as const;

let testApp: TestApp;
let officeId: string;

beforeEach(async () => {
  testApp = await createTestApp();
  const county = await insertJurisdiction(testApp.deps.db, {
    kind: 'county',
    name: 'Fixture Alder County',
    timezone: 'America/New_York',
  });
  officeId = (await insertOffice(testApp.deps.db, { jurisdictionId: county.id })).id;
});

type ElectionValues = NonNullable<Parameters<typeof insertElection>[1]>;

async function election(values: ElectionValues = {}): Promise<string> {
  const row = await insertElection(testApp.deps.db, {
    officeId,
    electionDate: ELECTION_DAY,
    kind: 'general',
    fieldMeta: { election_date: DAY_PROOF },
    ...values,
  });
  return row.id;
}

async function runs(
  electionId: string,
  name: string,
  status: CandidacyStatus = 'on_ballot',
  person: Parameters<typeof insertPerson>[1] = {},
) {
  const { id } = await insertPerson(testApp.deps.db, { name, ...person });
  return insertCandidacy(testApp.deps.db, { electionId, personId: id, status });
}

async function lastBallot(at: string): Promise<OfficeDetail['lastBallot']> {
  testApp.deps.clock.set(new Date(at));
  const response = await testApp.request.get(`/v1/offices/${officeId}`);
  const body = await response.text();
  expect(response.status, body.slice(0, 300)).toBe(200);
  return OfficeDetailSchema.parse(JSON.parse(body)).lastBallot;
}

const names = (ballot: OfficeDetail['lastBallot']): string[] =>
  (ballot?.people ?? []).map(({ person }) => person.name);

const DAY_AFTER = '2026-11-04T17:00:00.000Z';

describe('the people of the last ballot on an office page', () => {
  it('stay from the day after the election in the office zone, with the source of the day', async () => {
    const id = await election();
    await runs(id, 'Wren Tate');
    await runs(id, 'Alma Reyes');
    // Still election day where the office is.
    expect(await lastBallot('2026-11-04T04:00:00.000Z')).toBeNull();
    const ballot = await lastBallot(DAY_AFTER);
    expect(names(ballot)).toEqual(['Alma Reyes', 'Wren Tate']);
    expect(ballot).toMatchObject({
      electionDate: ELECTION_DAY,
      electionDateMeta: { sourceUrl: DAY_PROOF.source_url, quote: DAY_PROOF.quote },
      peopleCount: 2,
    });
    expect(ballot?.people[0]?.checkedAt).not.toBeNull();
  });

  it('leave the page 60 days after the vote, by the calendar of the office', async () => {
    const id = await election();
    await runs(id, 'Wren Tate');
    // The 60th day after November 3 is January 2, until midnight in New York.
    expect(names(await lastBallot('2027-01-03T04:59:00.000Z'))).toEqual(['Wren Tate']);
    expect(await lastBallot('2027-01-03T05:00:00.000Z')).toBeNull();
  });

  it('are replaced by a result of that day or a later one, and by none of another party', async () => {
    const { db } = testApp.deps;
    await runs(await election({ kind: 'primary', party: 'democratic' }), 'Alma Reyes');
    await runs(await election({ kind: 'primary', party: 'republican' }), 'Wren Tate');
    expect(names(await lastBallot(DAY_AFTER))).toEqual(['Alma Reyes', 'Wren Tate']);
    await insertResult(db, { officeId, electionDate: '2024-11-05' });
    expect(names(await lastBallot(DAY_AFTER))).toEqual(['Alma Reyes', 'Wren Tate']);
    await insertResult(db, {
      officeId,
      electionDate: ELECTION_DAY,
      kind: 'primary',
      party: 'democratic',
    });
    expect(names(await lastBallot(DAY_AFTER))).toEqual(['Wren Tate']);
    await insertResult(db, { officeId, electionDate: '2026-12-01', kind: 'general_runoff' });
    expect(await lastBallot('2026-12-02T17:00:00.000Z')).toBeNull();
  });

  it('are replaced by the result of one seat of two: nothing says whose seat each ran for', async () => {
    const id = await election();
    await runs(id, 'Alma Reyes');
    await runs(id, 'Wren Tate');
    await insertResult(testApp.deps.db, { officeId, electionDate: ELECTION_DAY, seat: 'ward-1' });
    expect(await lastBallot(DAY_AFTER)).toBeNull();
  });

  it('are those whose place on the ballot was not lost, each once, and nobody taken down', async () => {
    const { db } = testApp.deps;
    const id = await election();
    await runs(id, 'Alma Reyes', 'won');
    await runs(id, 'Bea Quill', 'withdrawn');
    await runs(id, 'Cora Finch', 'disqualified');
    await runs(id, 'Dell Marsh', 'committee_registered');
    await runs(id, 'Edda Roan', 'on_ballot', { rosterOnly: true });
    const gone = await runs(id, 'Fay Linden', 'on_ballot', { sourceKey: 'fixture:fay-linden' });
    await insertSuppression(db, {
      targetTable: 'people',
      targetKey: 'fixture:fay-linden',
      field: '*',
    });
    const twice = await runs(id, 'Wren Tate');
    await insertCandidacy(db, { electionId: id, personId: twice.personId, party: 'green' });
    const ballot = await lastBallot(DAY_AFTER);
    expect(names(ballot)).toEqual(['Alma Reyes', 'Wren Tate']);
    expect(ballot?.peopleCount).toBe(2);
    expect(JSON.stringify(ballot)).not.toContain(gone.personId);
  });

  it('are those of the newest ballot only, never of a vote to keep the holder or a retired election', async () => {
    await runs(await election({ electionDate: '2026-09-08' }), 'Alma Reyes');
    await runs(await election({ kind: 'primary', electionDate: '2026-09-15' }), 'Wren Tate');
    await runs(await election({ kind: 'retention' }), 'Bea Quill');
    await runs(
      await election({ kind: 'special', retiredAt: new Date('2026-10-01T12:00:00.000Z') }),
      'Cora Finch',
    );
    expect(names(await lastBallot(DAY_AFTER))).toEqual(['Wren Tate']);
  });

  it('are not shown after a later vote, of which nobody is on file', async () => {
    await runs(await election({ electionDate: '2026-09-08' }), 'Alma Reyes');
    // Not a vote on who holds it, held only where one is needed, dropped before its day, or to come.
    await election({ kind: 'retention', electionDate: '2026-10-06' });
    await election({ kind: 'general_runoff', electionDate: '2026-10-06' });
    await election({
      kind: 'special',
      electionDate: '2026-10-13',
      retiredAt: new Date('2026-09-21T00:00:00.000Z'),
    });
    await election({ electionDate: '2027-11-02' });
    expect(names(await lastBallot(DAY_AFTER))).toEqual(['Alma Reyes']);
    await election();
    expect(await lastBallot(DAY_AFTER)).toBeNull();
  });

  it('are not shown after a later vote the files dropped once it was held', async () => {
    await runs(await election({ electionDate: '2026-09-08' }), 'Alma Reyes');
    await election({ retiredAt: new Date('2026-11-04T12:00:00.000Z') });
    expect(await lastBallot(DAY_AFTER)).toBeNull();
  });

  it('are not shown under a day no source states', async () => {
    const id = await election({
      fieldMeta: {
        election_date: {
          ...DAY_PROOF,
          quote: null,
          confidence: 'low',
          derived: { rule: 'result_cycle', inputs: ['fixture:source'] },
        },
      },
    });
    await runs(id, 'Alma Reyes');
    expect(await lastBallot(DAY_AFTER)).toBeNull();
  });

  describe('of several elections of one day', () => {
    const DERIVED = {
      election_date: {
        ...DAY_PROOF,
        quote: null,
        confidence: 'low',
        derived: { rule: 'result_cycle', inputs: ['fixture:source'] },
      },
    } as const;
    const SECOND_PAGE = 'https://clerk.example.test/primary';
    const primary = (party: string, values: ElectionValues = {}) =>
      election({ kind: 'primary', party, ...values });

    it('are those of each election a source states the day of, whichever stands first', async () => {
      for (const [sourced, derived] of [
        ['democratic', 'republican'],
        ['republican', 'democratic'],
      ] as const) {
        officeId = (await insertOffice(testApp.deps.db)).id;
        const stated = await primary(sourced);
        await runs(stated, 'Mira Stone');
        await runs(stated, 'Noel Frost');
        const workedOut = await primary(derived, { fieldMeta: DERIVED });
        await runs(workedOut, 'Alma Reyes');
        await runs(await election({ kind: 'special', fieldMeta: {} }), 'Zora Vale');
        const ballot = await lastBallot(DAY_AFTER);
        expect(names(ballot), sourced).toEqual(['Mira Stone', 'Noel Frost']);
        expect(ballot).toMatchObject({
          electionDateMeta: { sourceUrl: DAY_PROOF.source_url },
          otherDateMetas: [],
          peopleCount: 2,
        });
      }
    });

    it('keep the place a source supports of a person who stands in both', async () => {
      const { db } = testApp.deps;
      const workedOut = await runs(
        await primary('democratic', { fieldMeta: DERIVED }),
        'Wren Tate',
      );
      const electionId = await primary('republican');
      const supported = await insertCandidacy(db, {
        electionId,
        personId: workedOut.personId,
        status: 'on_ballot',
      });
      const ballot = await lastBallot(DAY_AFTER);
      expect(ballot?.people.map(({ candidacyId }) => candidacyId)).toEqual([supported.id]);
      expect(ballot?.peopleCount).toBe(1);
    });

    it('come with the page of each election that states the day, each page once', async () => {
      await runs(await primary('democratic'), 'Alma Reyes');
      await runs(await primary('green'), 'Bea Quill');
      const own = { election_date: { ...DAY_PROOF, source_url: SECOND_PAGE } };
      await runs(await primary('republican', { fieldMeta: own }), 'Wren Tate');
      const ballot = await lastBallot(DAY_AFTER);
      expect(names(ballot)).toEqual(['Alma Reyes', 'Bea Quill', 'Wren Tate']);
      expect(ballot?.electionDateMeta.sourceUrl).toBe(DAY_PROOF.source_url);
      expect(ballot?.otherDateMetas.map(({ sourceUrl }) => sourceUrl)).toEqual([SECOND_PAGE]);
    });

    it('are counted before the list is cut to what is sent', async () => {
      const workedOut = await primary('democratic', { fieldMeta: DERIVED });
      const stated = await primary('republican');
      for (let index = 0; index < 62; index += 1) {
        await runs(stated, `Fixture Runner ${String(index).padStart(2, '0')}`);
      }
      for (let index = 0; index < 5; index += 1) {
        await runs(workedOut, `Fixture Other ${String(index)}`);
      }
      const ballot = await lastBallot(DAY_AFTER);
      expect(ballot?.people).toHaveLength(60);
      expect(ballot?.peopleCount).toBe(62);
    });

    it('are nobody of a day only worked out, and nobody of the day before it either', async () => {
      await runs(await election({ electionDate: '2026-09-08' }), 'Alma Reyes');
      // A runoff is no vote that ends an older ballot, but the one somebody stood in is the newest.
      await runs(await election({ kind: 'general_runoff', fieldMeta: DERIVED }), 'Wren Tate');
      expect(await lastBallot(DAY_AFTER)).toBeNull();
    });
  });
});
