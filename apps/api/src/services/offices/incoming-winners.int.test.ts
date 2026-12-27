import type { NewOfficeRow, NewResultRow } from '@citizenrun/db';
import {
  insertElection,
  insertGivenNameAlias,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertResult,
  insertSuppression,
} from '@citizenrun/db/testing';
import { OfficeDetailSchema } from '@citizenrun/shared';
import type { OfficeDetail } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// L-incoming-winners (D-1134): from the stored result to the office's answer. Every name is invented.

const SOURCE = 'https://results.example.test/fixture-county';
const FIFTH_OF_JANUARY = '2027-01-05T17:00:00.000Z';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

/** A county office in the Eastern zone, held by Dale Pike. */
async function office(seats = 1, values: Partial<NewOfficeRow> = {}): Promise<string> {
  const { db } = testApp.deps;
  const county = await insertJurisdiction(db, {
    kind: 'county',
    name: 'Fixture Alder County',
    state: 'SC',
    timezone: 'America/New_York',
  });
  const { id } = await insertOffice(db, {
    jurisdictionId: county.id,
    seats,
    seatsKnown: true,
    ...values,
  });
  await hold(id, 'Dale', 'Pike');
  return id;
}

async function hold(
  officeId: string,
  first: string,
  last: string,
  until: string | null = null,
): Promise<void> {
  const { db } = testApp.deps;
  const person = await insertPerson(db, {
    name: `${first} ${last}`,
    firstName: first,
    lastName: last,
  });
  await insertOfficeholder(db, { officeId, personId: person.id, since: null, until });
}

async function result(
  officeId: string,
  winners: readonly string[],
  values: Partial<NewResultRow> = {},
): Promise<void> {
  await insertResult(testApp.deps.db, {
    officeId,
    electionDate: '2026-12-28',
    certified: true,
    candidates: [
      ...winners.map((name) => ({ name, party: null, votes: 900, winner: true })),
      { name: 'Morgan Vale', party: null, votes: 300, winner: false },
    ],
    sourceUrl: SOURCE,
    checkedAt: new Date('2026-12-30T12:00:00.000Z'),
    takesOfficeBasis: 'unknown_start',
    ...values,
  });
}

async function incoming(
  officeId: string,
  at = FIFTH_OF_JANUARY,
): Promise<OfficeDetail['incomingWinners']> {
  testApp.deps.clock.set(new Date(at));
  const response = await testApp.request.get(`/v1/offices/${officeId}`);
  const body = await response.text();
  expect(response.status, body.slice(0, 300)).toBe(200);
  return OfficeDetailSchema.parse(JSON.parse(body)).incomingWinners;
}

describe('the winners on an office page who do not hold the office yet', () => {
  it('a county elected on 28 December still shows its winner on 5 January, with the source', async () => {
    const id = await office();
    await result(id, ['FERN OKAFOR']);
    expect(await incoming(id)).toEqual({
      names: ['Fern Okafor'],
      takesOfficeOn: null,
      electionDate: '2026-12-28',
      sourceUrl: SOURCE,
      checkedAt: '2026-12-30T12:00:00.000Z',
      earlier: [],
    });
    expect(await incoming(id, '2027-04-07T17:00:00.000Z')).not.toBeNull();
    expect(await incoming(id, '2027-04-08T17:00:00.000Z')).toBeNull();
  });

  it('a first day counts for 100 days after it', async () => {
    const id = await office();
    await result(id, ['Fern Okafor'], {
      electionDate: '2026-11-03',
      takesOfficeOn: '2027-01-05',
      takesOfficeBasis: 'cited_term_start',
    });
    expect(await incoming(id)).toMatchObject({ takesOfficeOn: '2027-01-05' });
    expect(await incoming(id, '2027-04-15T17:00:00.000Z')).not.toBeNull();
    expect(await incoming(id, '2027-04-16T17:00:00.000Z')).toBeNull();
  });

  it('nothing is said without a basis, of an uncertified result or of more winners than seats', async () => {
    const silent = await office();
    await result(silent, ['Fern Okafor'], { takesOfficeBasis: null });
    expect(await incoming(silent)).toBeNull();
    const early = await office();
    await result(early, ['Fern Okafor'], { certified: false });
    expect(await incoming(early)).toBeNull();
    const crowded = await office(2);
    await result(crowded, ['Fern Okafor', 'Teo Reyes', 'Ada Lund']);
    expect(await incoming(crowded)).toBeNull();
  });

  it('only the newest certified general counts', async () => {
    const id = await office();
    await result(id, ['Fern Okafor'], { electionDate: '2026-11-03' });
    await result(id, ['Teo Reyes'], { kind: 'general_runoff', electionDate: '2026-12-01' });
    expect((await incoming(id))?.names).toEqual(['Teo Reyes']);
    // The newest says nothing of a first day, and the one before it is not asked.
    await result(id, ['Ada Lund'], { takesOfficeBasis: null });
    expect(await incoming(id)).toBeNull();
  });

  it('a special election and an unexpired term announce nobody, and end what stood before them', async () => {
    const special = await office();
    await result(special, ['Fern Okafor'], { kind: 'special' });
    expect(await incoming(special)).toBeNull();
    const unexpired = await office();
    await result(unexpired, ['Fern Okafor'], {
      sourceKey: 'fixture-alder|2026-12-28|general|unexpired term',
    });
    expect(await incoming(unexpired)).toBeNull();
    const both = await office();
    await result(both, ['Fern Okafor'], { electionDate: '2026-11-03' });
    expect(await incoming(both)).not.toBeNull();
    await result(both, ['Teo Reyes'], { kind: 'special' });
    expect(await incoming(both)).toBeNull();
  });

  it('two seats of one day announce the winners of both, each once', async () => {
    const id = await office(5);
    await result(id, ['Teo Reyes'], { seat: 'ward-10' });
    await result(id, ['Fern Okafor'], {
      seat: 'ward-2',
      checkedAt: new Date('2026-12-29T12:00:00.000Z'),
    });
    expect(await incoming(id)).toMatchObject({
      names: ['Fern Okafor', 'Teo Reyes'],
      checkedAt: '2026-12-29T12:00:00.000Z',
    });
    // The same contest on file with no seat as well names nobody twice.
    await result(id, ['FERN OKAFOR']);
    expect((await incoming(id))?.names).toEqual(['Fern Okafor', 'Teo Reyes']);
    // A seat that is not certified is of nobody yet.
    await result(id, ['Ada Lund'], { seat: 'ward-3', certified: false });
    expect((await incoming(id))?.names).toEqual(['Fern Okafor', 'Teo Reyes']);
  });

  describe('one seat won in the general and another in a runoff', () => {
    const GENERAL = '2026-11-03';
    const RUNOFF = '2026-12-01';
    const RUNOFF_PAGE = 'https://results.example.test/fixture-runoff';

    /** Ward 1 won outright, Ward 2 with a leader short of half, and the runoff on the calendar. */
    async function board(wardOne: Partial<NewResultRow> = {}, seats = 5): Promise<string> {
      const id = await office(seats);
      const general = { electionDate: GENERAL, winnerVotes: 900 };
      await result(id, ['Fern Okafor'], {
        ...general,
        seat: 'ward-1',
        totalVotes: 1200,
        ...wardOne,
      });
      await result(id, ['Gus Marrow'], { ...general, seat: 'ward-2', totalVotes: 2000 });
      await insertElection(testApp.deps.db, {
        officeId: id,
        kind: 'general_runoff',
        electionDate: RUNOFF,
      });
      return id;
    }

    const runoff = (id: string, values: Partial<NewResultRow> = {}) =>
      result(id, ['Teo Reyes'], {
        kind: 'general_runoff',
        electionDate: RUNOFF,
        seat: 'ward-2',
        sourceUrl: RUNOFF_PAGE,
        ...values,
      });

    it('names the winners of both, each with the page of its day', async () => {
      const id = await board();
      // Until the runoff is certified nothing is said of its seat.
      const alone = { names: ['Fern Okafor'], electionDate: GENERAL, earlier: [] };
      expect(await incoming(id)).toMatchObject(alone);
      await runoff(id, { certified: false });
      expect(await incoming(id)).toMatchObject(alone);

      const both = await board();
      await runoff(both, { takesOfficeOn: '2027-01-12', takesOfficeBasis: 'cited_term_start' });
      expect(await incoming(both)).toEqual({
        names: ['Teo Reyes'],
        takesOfficeOn: '2027-01-12',
        electionDate: RUNOFF,
        sourceUrl: RUNOFF_PAGE,
        checkedAt: '2026-12-30T12:00:00.000Z',
        earlier: [
          {
            names: ['Fern Okafor'],
            takesOfficeOn: null,
            electionDate: GENERAL,
            sourceUrl: SOURCE,
            checkedAt: '2026-12-30T12:00:00.000Z',
          },
        ],
      });
      // Whoever sits on the board by now is no longer announced, on either day.
      await hold(both, 'Teo', 'Reyes');
      expect(await incoming(both)).toMatchObject(alone);
      await hold(both, 'Fern', 'Okafor');
      expect(await incoming(both)).toBeNull();
    });

    it('says nothing of a seat that can still be in the runoff', async () => {
      const short = await board({ totalVotes: 1900 });
      expect(await incoming(short)).toBeNull();
      await runoff(short);
      expect(await incoming(short)).toMatchObject({ names: ['Teo Reyes'], earlier: [] });
      // A runoff that names no seat can be of any.
      const unnamed = await board();
      await runoff(unnamed, { seat: null });
      expect(await incoming(unnamed)).toMatchObject({ names: ['Teo Reyes'], earlier: [] });
    });

    it('names nobody twice, and nobody who still stands under another name of the seat', async () => {
      for (const winners of [['Fern Okafor'], ['Teo Reyes']]) {
        const id = await board();
        await result(id, winners, {
          kind: 'general_runoff',
          electionDate: RUNOFF,
          seat: 'position-1',
          candidates: [
            { name: 'FERN OKAFOR', party: null, votes: 500, winner: winners[0] === 'Fern Okafor' },
            { name: 'Teo Reyes', party: null, votes: 400, winner: winners[0] === 'Teo Reyes' },
          ],
        });
        const said = await incoming(id);
        expect(said?.names.map((name) => name.toUpperCase())).toEqual([winners[0]?.toUpperCase()]);
        expect(said?.earlier).toEqual([]);
      }
    });

    it('leaves out the general before the last one, and more winners than seats', async () => {
      const id = await office(5);
      await result(id, ['Fern Okafor'], { electionDate: '2026-10-06', seat: 'ward-1' });
      await result(id, ['Ada Lund'], { electionDate: GENERAL, seat: 'ward-3', certified: false });
      await runoff(id);
      expect(await incoming(id)).toMatchObject({ names: ['Teo Reyes'], earlier: [] });
      const crowded = await board({}, 1);
      await runoff(crowded);
      expect(await incoming(crowded)).toBeNull();
    });
  });

  it('two seats that one line cannot speak for announce nobody', async () => {
    for (const other of [
      { takesOfficeBasis: null },
      { takesOfficeOn: '2027-01-12', takesOfficeBasis: 'cited_term_start' as const },
      { sourceUrl: 'https://results.example.test/another-county' },
    ]) {
      const id = await office(5);
      await result(id, ['Fern Okafor'], { seat: 'ward-1' });
      await result(id, ['Teo Reyes'], { seat: 'ward-2', ...other });
      expect(await incoming(id)).toBeNull();
    }
    const single = await office();
    await result(single, ['Fern Okafor'], { seat: 'seat-1' });
    await result(single, ['Teo Reyes'], { seat: 'seat-2' });
    expect(await incoming(single)).toBeNull();
  });

  it('a short term is an unexpired term, beside the full term of the same day', async () => {
    const id = await office(5);
    await result(id, ['Fern Okafor'], { seat: 'seat-1' });
    await result(id, ['Teo Reyes'], { seat: 'seat-2-short-term' });
    expect((await incoming(id))?.names).toEqual(['Fern Okafor']);
    const alone = await office(5);
    await result(alone, ['Teo Reyes'], { seat: 'short-term' });
    expect(await incoming(alone)).toBeNull();
  });

  it('a holder who was elected again is not announced, whatever short name the seat has', async () => {
    const id = await office(3);
    await hold(id, 'Robert', 'Lund');
    await insertGivenNameAlias(testApp.deps.db, { canonical: 'robert', alias: 'bob' });
    await result(id, ['Bob Lund', 'PIKE, DALE', 'Fern Okafor']);
    expect((await incoming(id))?.names).toEqual(['Fern Okafor']);
    // The new holder stands on the list: nothing is left to announce.
    await hold(id, 'Fern', 'Okafor');
    expect(await incoming(id)).toBeNull();
  });

  it('nobody is announced while a runoff is open, and its winner is once it is certified', async () => {
    const id = await office();
    await result(id, ['Fern Okafor'], { electionDate: '2026-11-03' });
    expect((await incoming(id))?.names).toEqual(['Fern Okafor']);
    await result(id, ['Teo Reyes'], {
      kind: 'general_runoff',
      electionDate: '2026-12-01',
      certified: false,
    });
    expect(await incoming(id)).toBeNull();

    const certified = await office();
    await result(certified, ['Fern Okafor'], {
      electionDate: '2026-11-03',
      totalVotes: 2000,
      winnerVotes: 900,
    });
    const runoff = { officeId: certified, kind: 'general_runoff', electionDate: '2026-12-01' };
    // The runoff of the next general is not the runoff of this one.
    await insertElection(testApp.deps.db, { officeId: certified, electionDate: '2027-11-02' });
    await insertElection(testApp.deps.db, { ...runoff, electionDate: '2027-11-30' });
    expect((await incoming(certified))?.names).toEqual(['Fern Okafor']);
    await insertElection(testApp.deps.db, runoff);
    expect(await incoming(certified)).toBeNull();
    await result(certified, ['Teo Reyes'], { kind: 'general_runoff', electionDate: '2026-12-01' });
    expect((await incoming(certified))?.names).toEqual(['Teo Reyes']);
  });

  it('a runoff on the calendar alone does not silence a winner with more than half of the votes', async () => {
    const id = await office();
    const general = { electionDate: '2026-11-03', totalVotes: 1210, winnerVotes: 900 };
    await result(id, ['Fern Okafor'], general);
    await insertElection(testApp.deps.db, {
      officeId: id,
      kind: 'general_runoff',
      electionDate: '2026-12-01',
    });
    expect((await incoming(id))?.names).toEqual(['Fern Okafor']);
    await result(id, ['Teo Reyes'], {
      kind: 'general_runoff',
      electionDate: '2026-12-01',
      certified: false,
    });
    expect(await incoming(id)).toBeNull();

    const half = await office();
    await result(half, ['Fern Okafor'], { ...general, totalVotes: 1800 });
    await insertElection(testApp.deps.db, {
      officeId: half,
      kind: 'general_runoff',
      electionDate: '2026-12-01',
    });
    expect(await incoming(half)).toBeNull();
  });

  it('a winner who took the seat and left is not announced, and a holder of long ago is', async () => {
    const id = await office();
    await result(id, ['Fern Okafor'], { electionDate: '2026-11-03' });
    await hold(id, 'Fern', 'Okafor', '2019-01-07');
    expect((await incoming(id))?.names).toEqual(['Fern Okafor']);
    await hold(id, 'Fern', 'Okafor', '2027-01-04');
    expect(await incoming(id)).toBeNull();
  });

  it('nobody a takedown names is announced, by their seat, their candidacy or their person', async () => {
    const { db } = testApp.deps;
    const known = await insertPerson(db, { name: 'Ada Lund', firstName: 'Ada', lastName: 'Lund' });
    const slug = 'sc-fixture-alder-auditor';
    const id = await office(5, { sourceKey: slug });
    await result(id, ['Fern Okafor', 'Ada Lund', 'Teo Reyes', 'Gus Marrow', 'Ivy Stone']);
    const left = async () => (await incoming(id))?.names;
    expect(await left()).toHaveLength(5);
    const takeDown = (targetTable: string, targetKey: string) =>
      insertSuppression(db, { targetTable, targetKey });
    await takeDown('officeholders', `${slug}|result:${slug}:fern okafor|2027-01-04`);
    expect(await left()).toEqual(['Ada Lund', 'Teo Reyes', 'Gus Marrow', 'Ivy Stone']);
    await takeDown('officeholders', `${slug}|${known.sourceKey}|`);
    expect(await left()).toEqual(['Teo Reyes', 'Gus Marrow', 'Ivy Stone']);
    await takeDown('candidacies', 'SC|fixture|2026-12-28|county auditor|REYES, TEO');
    expect(await left()).toEqual(['Gus Marrow', 'Ivy Stone']);
    await takeDown('people', `result:${slug}:gus marrow`);
    expect(await left()).toEqual(['Ivy Stone']);
    // A field of a person, such as the photo, is not the person.
    await insertSuppression(db, { targetKey: `result:${slug}:ivy stone`, field: 'website' });
    expect(await left()).toEqual(['Ivy Stone']);
    // Whose seat this was is not known any more: it can have been anybody's.
    await takeDown('officeholders', `${slug}|openstates:ocd-person/fixture|`);
    expect(await left()).toBeUndefined();
  });

  it('a later special election ends the announcement of a board unless it fell before the first day', async () => {
    const id = await office(3);
    const general = {
      electionDate: '2026-11-03',
      takesOfficeOn: '2027-01-05',
      takesOfficeBasis: 'cited_term_start',
    };
    await result(id, ['Fern Okafor', 'Ada Lund'], general);
    await result(id, ['Teo Reyes'], { kind: 'special', takesOfficeBasis: null });
    expect((await incoming(id))?.names).toEqual(['Fern Okafor', 'Ada Lund']);
    await result(id, ['Gus Marrow'], {
      kind: 'special',
      electionDate: '2027-02-02',
      takesOfficeBasis: null,
    });
    expect(await incoming(id, '2027-02-10T17:00:00.000Z')).toBeNull();
    const unknown = await office(3);
    await result(unknown, ['Fern Okafor'], { electionDate: '2026-11-03' });
    await result(unknown, ['Teo Reyes'], { kind: 'special', takesOfficeBasis: null });
    expect(await incoming(unknown)).toBeNull();
  });

  it('a retired office and a first day before the election announce nobody', async () => {
    const retired = await office(1, { retiredAt: new Date('2026-12-30T00:00:00.000Z') });
    await result(retired, ['Fern Okafor']);
    expect(await incoming(retired)).toBeNull();
    const early = await office();
    await result(early, ['Fern Okafor'], {
      takesOfficeOn: '2026-12-27',
      takesOfficeBasis: 'cited_term_start',
    });
    expect(await incoming(early)).toBeNull();
  });

  it('a line of the count that names no person is never announced', async () => {
    const id = await office(4);
    await result(id, ['Write-In', 'SCATTER', 'No Candidate', 'Fern Okafor']);
    expect((await incoming(id))?.names).toEqual(['Fern Okafor']);
    const measure = await office();
    await result(measure, ['YES']);
    expect(await incoming(measure)).toBeNull();
  });
});
