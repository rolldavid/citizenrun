import {
  captureStatements,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertResult,
} from '@citizenrun/db/testing';
import { OfficeDetailSchema } from '@citizenrun/shared';
import type { OfficeDetail } from '@citizenrun/shared';
import { OPEN_SEAT_CASES } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { namesThePerson } from './leaving.ts';

// A holder known not to be in the next race for the seat, until voters have chosen who follows.
// Every name is invented.

const LAST_VOTE = '2026-11-03';
const LIMIT_PROOF = {
  source_url: 'https://code.example.test/term-limits',
  quote: null,
  rule_citation: 'Fixture Code § 12',
  confidence: 'low',
  checked_at: '2026-12-05T00:00:00.000Z',
  derived: { rule: 'term_count', inputs: ['fixture-office'] },
} as const;
const WORDS_PROOF = {
  source_url: 'https://news.example.test/not-running',
  quote: 'I will not run again.',
  confidence: 'medium',
  checked_at: '2026-12-05T00:00:00.000Z',
} as const;

let testApp: TestApp;
let officeId: string;

beforeEach(async () => {
  testApp = await createTestApp();
  testApp.deps.clock.set(new Date('2026-12-26T17:00:00.000Z'));
  const county = await insertJurisdiction(testApp.deps.db, {
    kind: 'county',
    name: 'Fixture Alder County',
    timezone: 'America/New_York',
  });
  officeId = (
    await insertOffice(testApp.deps.db, {
      jurisdictionId: county.id,
      state: 'ZZ',
      seats: 1,
      bodySize: 1,
      termYears: '4',
      termLimitTerms: 2,
    })
  ).id;
});

type HolderValues = NonNullable<Parameters<typeof insertOfficeholder>[1]>;

async function holder(values: HolderValues = {}): Promise<void> {
  const person = await insertPerson(testApp.deps.db, {
    name: 'Alma Reyes',
    firstName: 'Alma',
    lastName: 'Reyes',
  });
  await insertOfficeholder(testApp.deps.db, {
    officeId,
    personId: person.id,
    since: '2019-01-07',
    // Far enough off that the vote for the next term is still to come, with none on file.
    termEnd: '2028-12-31',
    termLimited: true,
    fieldMeta: { term_limited: LIMIT_PROOF, not_running: WORDS_PROOF },
    ...values,
  });
}

async function office(id: string): Promise<OfficeDetail> {
  const response = await testApp.request.get(`/v1/offices/${id}`);
  const body = await response.text();
  expect(response.status, body.slice(0, 300)).toBe(200);
  return OfficeDetailSchema.parse(JSON.parse(body));
}

async function leaving(): Promise<OfficeDetail['officeholders'][number]['leaving']> {
  const [first] = (await office(officeId)).officeholders;
  if (first === undefined) {
    throw new Error('the office has a holder');
  }
  return first.leaving;
}

const vote = (electionDate: string, values: Parameters<typeof insertElection>[1] = {}) =>
  insertElection(testApp.deps.db, { officeId, electionDate, kind: 'general', ...values });

describe('a holder who is not in the next race', () => {
  it('has reached the term limit, or is not running, each with its own proof', async () => {
    await holder({ notRunning: true });
    expect(await leaving()).toMatchObject({
      reason: 'term_limited',
      meta: {
        sourceUrl: LIMIT_PROOF.source_url,
        confidence: 'low',
        ruleCitation: LIMIT_PROOF.rule_citation,
        derived: { rule: 'term_count' },
      },
    });
  });

  it('is said not to run on the word of a source', async () => {
    await holder({ termLimited: null, notRunning: true });
    expect(await leaving()).toMatchObject({
      reason: 'not_running',
      meta: { sourceUrl: WORDS_PROOF.source_url, quote: WORDS_PROOF.quote },
    });
  });

  it('is said nothing of with no proof, or where the row does not say it', async () => {
    await holder({ fieldMeta: {} });
    expect(await leaving()).toBeNull();
  });

  it('is said not to run where only that has a proof', async () => {
    await holder({ notRunning: true, fieldMeta: { not_running: WORDS_PROOF } });
    expect(await leaving()).toMatchObject({ reason: 'not_running' });
  });

  it('is said nothing of once voters have chosen who follows', async () => {
    await holder({ termEnd: null });
    await vote(LAST_VOTE);
    await vote('2028-11-07');
    expect(await leaving()).toBeNull();
  });

  it('is said nothing of after a vote the files dropped later', async () => {
    await holder({ since: '2024-03-04', termEnd: null });
    await vote('2022-11-08');
    expect(await leaving()).toMatchObject({ reason: 'term_limited' });
    await vote(LAST_VOTE, { retiredAt: new Date('2026-12-01T00:00:00.000Z') });
    expect(await leaving()).toBeNull();
  });

  it('speaks again where the last vote returned them', async () => {
    await holder({ termEnd: null });
    await insertResult(testApp.deps.db, {
      officeId,
      electionDate: LAST_VOTE,
      kind: 'general',
      candidates: [
        { name: 'REYES-TATE, WREN', party: null, votes: 10, winner: false },
        { name: 'ALMA B. REYES', party: null, votes: 90, winner: true },
      ],
    });
    expect(await leaving()).toMatchObject({ reason: 'term_limited' });
  });

  it('is said nothing of where the last vote chose another', async () => {
    await holder({ termEnd: null });
    await insertResult(testApp.deps.db, {
      officeId,
      electionDate: LAST_VOTE,
      kind: 'general',
      candidates: [{ name: 'WREN TATE', party: null, votes: 90, winner: true }],
    });
    expect(await leaving()).toBeNull();
  });

  it('is said of the winner of either of two seats of one day', async () => {
    await holder({ termEnd: null });
    const day = { officeId, electionDate: LAST_VOTE, kind: 'general' as const };
    const won = (name: string) => [{ name, party: null, votes: 90, winner: true }];
    await insertResult(testApp.deps.db, {
      ...day,
      seat: 'ward-1',
      candidates: won('WREN TATE'),
    });
    expect(await leaving()).toBeNull();
    await insertResult(testApp.deps.db, {
      ...day,
      seat: 'ward-2',
      candidates: won('ALMA B. REYES'),
    });
    expect(await leaving()).toMatchObject({ reason: 'term_limited' });
  });

  it('is said nothing of by a count of ours that is past the limit', async () => {
    await holder({ since: '2011-01-03' });
    expect(await leaving()).toBeNull();
    // Part of the count may be of another seat, so fewer terms in this one say nothing against it.
    await testApp.deps.db.execute(sql`update officeholders set since = '2023-01-09'`);
    expect(await leaving()).toMatchObject({ reason: 'term_limited' });
  });

  it('is said on the word of a source, whatever the days count to', async () => {
    const stated = { ...WORDS_PROOF, quote: 'The holder may not serve another term.' };
    await holder({ since: '2011-01-03', fieldMeta: { term_limited: stated } });
    const said = await leaving();
    expect(said).toMatchObject({ reason: 'term_limited' });
    expect(said?.meta).not.toHaveProperty('derived');
  });

  it('keeps the word that they are not running where the count is not said', async () => {
    await holder({ since: '2011-01-03', notRunning: true });
    expect(await leaving()).toMatchObject({ reason: 'not_running' });
  });

  it('speaks of one who came after the cited turnover of the last vote, and not of one who came with it', async () => {
    await holder({ since: '2026-03-02', termEnd: null });
    const vote = { officeId, electionDate: '2025-11-04', kind: 'general' as const };
    const result = await insertResult(testApp.deps.db, {
      ...vote,
      candidates: [{ name: 'WREN TATE', party: null, votes: 90, winner: true }],
      takesOfficeOn: '2026-01-05',
      takesOfficeBasis: 'cited_term_start',
    });
    expect(await leaving()).toMatchObject({ reason: 'term_limited' });
    await testApp.deps.db.execute(sql`update officeholders set since = '2026-01-05'`);
    expect(await leaving()).toBeNull();
    // With no first day on file, nobody knows for a year whom the vote chose.
    await testApp.deps.db.execute(sql`update officeholders set since = '2026-03-02'`);
    await testApp.deps.db.execute(
      sql`update results set takes_office_on = null, takes_office_basis = 'unknown_start'
          where id = ${result.id}::uuid`,
    );
    expect(await leaving()).toBeNull();
  });

  it('is said beside the holder wherever the office is called open for it, and nowhere else', async () => {
    const said: unknown[] = [];
    const cases = OPEN_SEAT_CASES.flatMap(({ holder: held, ...each }) =>
      held === undefined ? [] : [{ ...each, held }],
    );
    for (const { name, today, votes, held } of cases) {
      const { id } = await insertOffice(testApp.deps.db, {
        seats: 1,
        bodySize: 1,
        termYears: held.counted === undefined ? null : String(held.counted.termYears),
        termLimitTerms: held.counted?.termLimitTerms ?? null,
      });
      for (const { takesOfficeOn, ...each } of votes) {
        await insertElection(testApp.deps.db, { ...each, officeId: id });
        if (takesOfficeOn === undefined) continue;
        await insertResult(testApp.deps.db, {
          ...each,
          officeId: id,
          candidates: [{ name: 'ALMA REYES', party: null, votes: 60, winner: held.won === true }],
          takesOfficeOn,
          takesOfficeBasis: takesOfficeOn === null ? 'unknown_start' : 'cited_term_start',
        });
      }
      await holder({
        officeId: id,
        since: held.since,
        termEnd: held.termEnd,
        termLimited: null,
        [held.says]: true,
        fieldMeta: {
          term_limited: held.counted === undefined ? WORDS_PROOF : LIMIT_PROOF,
          not_running: WORDS_PROOF,
        },
      });
      testApp.deps.clock.set(new Date(`${today}T18:00:00.000Z`));
      const { openSeat, officeholders } = await office(id);
      said.push([name, openSeat, officeholders[0]?.leaving?.reason ?? null]);
    }
    expect(said).toEqual(cases.map(({ name, reason }) => [name, reason, reason]));
  });

  it('costs one statement for the office, and none where no row says either', async () => {
    const votesRead = async (): Promise<number> => {
      const { statements } = await captureStatements(leaving);
      return statements.filter((text) => text.includes('null::text[] as winners')).length;
    };
    await holder({ termLimited: null });
    expect(await votesRead()).toBe(0);
    await holder({ since: '2020-01-06' });
    expect(await votesRead()).toBe(1);
  });
});

describe('namesThePerson', () => {
  it('is the whole first and last name in that order, and the same mark after it', () => {
    const person = { first: 'Alma', last: 'Reyes', suffix: null };
    for (const name of ['Alma Reyes', 'ALMA B. REYES']) {
      expect(namesThePerson(name, person), name).toBe(true);
    }
    for (const name of ['Alma Reyes Jr.', 'Reyes Alma', 'Alma Reyesson', 'Palma Reyes', 'Alma']) {
      expect(namesThePerson(name, person), name).toBe(false);
    }
    expect(namesThePerson('Alma Reyes, Jr.', { ...person, suffix: 'Jr.' })).toBe(true);
    expect(namesThePerson('Alma Reyes', { ...person, first: null })).toBe(false);
  });
});
