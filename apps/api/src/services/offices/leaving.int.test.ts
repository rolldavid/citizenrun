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
    termEnd: null,
    termLimited: true,
    fieldMeta: { term_limited: LIMIT_PROOF, not_running: WORDS_PROOF },
    ...values,
  });
}

async function holders(): Promise<OfficeDetail['officeholders']> {
  const response = await testApp.request.get(`/v1/offices/${officeId}`);
  const body = await response.text();
  expect(response.status, body.slice(0, 300)).toBe(200);
  return OfficeDetailSchema.parse(JSON.parse(body)).officeholders;
}

async function leaving(): Promise<OfficeDetail['officeholders'][number]['leaving']> {
  const [first] = await holders();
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
    await holder();
    await vote(LAST_VOTE);
    await vote('2028-11-07');
    expect(await leaving()).toBeNull();
  });

  it('is said nothing of after a vote the files dropped later, or one known by its result alone', async () => {
    await holder();
    await vote(LAST_VOTE, { retiredAt: new Date('2026-12-01T00:00:00.000Z') });
    expect(await leaving()).toBeNull();
  });

  it('speaks again where the last vote returned them', async () => {
    await holder();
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
    await holder();
    await insertResult(testApp.deps.db, {
      officeId,
      electionDate: LAST_VOTE,
      kind: 'general',
      candidates: [{ name: 'WREN TATE', party: null, votes: 90, winner: true }],
    });
    expect(await leaving()).toBeNull();
  });

  it('is said nothing of by a count of ours that is past the limit, or that the days do not bear out', async () => {
    await holder({ since: '2011-01-03' });
    expect(await leaving()).toBeNull();
    await testApp.deps.db.execute(sql`update officeholders set since = '2025-01-06'`);
    expect(await leaving()).toBeNull();
    await testApp.deps.db.execute(sql`update officeholders set since = null`);
    expect(await leaving()).toBeNull();
    await testApp.deps.db.execute(sql`update officeholders set since = '2019-01-07'`);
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

  it('is said nothing of by a count over years in which they won another office', async () => {
    await holder();
    const other = await insertOffice(testApp.deps.db, { state: 'ZZ' });
    const win = (values: Partial<Parameters<typeof insertResult>[1]> = {}) =>
      insertResult(testApp.deps.db, {
        officeId: other.id,
        electionDate: '2022-11-08',
        kind: 'general',
        candidates: [
          { name: 'WREN TATE', party: null, votes: 10, winner: false },
          { name: 'ALMA B. REYES', party: null, votes: 90, winner: true },
        ],
        ...values,
      });
    // Lost there, only nominated there, or won it before they took this seat: the count stands.
    await win({ candidates: [{ name: 'ALMA B. REYES', party: null, votes: 1, winner: false }] });
    await win({ electionDate: '2022-08-02', kind: 'primary' });
    await win({ electionDate: '2018-11-06' });
    expect(await leaving()).toMatchObject({ reason: 'term_limited' });
    await win({ electionDate: '2024-11-05' });
    expect(await leaving()).toBeNull();
  });

  it('holds each count against the wins of its own years', async () => {
    // Both count to the limit; the win is older than the later one's time in the seat.
    await holder({ since: '2018-06-01' });
    const later = await insertPerson(testApp.deps.db, {
      name: 'Wren Tate',
      firstName: 'Wren',
      lastName: 'Tate',
    });
    await insertOfficeholder(testApp.deps.db, {
      officeId,
      personId: later.id,
      since: '2020-06-01',
      termEnd: null,
      termLimited: true,
      fieldMeta: { term_limited: LIMIT_PROOF },
    });
    const other = await insertOffice(testApp.deps.db, { state: 'ZZ' });
    await insertResult(testApp.deps.db, {
      officeId: other.id,
      electionDate: '2019-11-05',
      kind: 'general',
      candidates: [{ name: 'WREN TATE', party: null, votes: 90, winner: true }],
    });
    expect((await holders()).map((each) => each.leaving?.reason)).toEqual([
      'term_limited',
      'term_limited',
    ]);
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
    // No count of ours is left to hold against another office, so none is read.
    await testApp.deps.db.execute(sql`update officeholders set since = '2011-01-03'`);
    expect(await votesRead()).toBe(0);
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
