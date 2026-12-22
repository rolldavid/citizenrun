import { insertUser } from '@citizenrun/db/testing';
import { MeasureDetailSchema, RecordVoteRowPageSchema } from '@citizenrun/shared';
import type { MeasureDetail, RecordTargetType, RecordVoteRow } from '@citizenrun/shared';
import { memberVoteKey, reasonsFor } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resetRecordContextCache } from './context.ts';
import { insertRecordFixture, turnRecordSwitches } from './testing/record-fixture.ts';
import type { RecordFixture } from './testing/record-fixture.ts';

// Where a roll call was read from, on the vote rows (E-REC-02) and the measure page (E-REC-03): a
// roll call read from a body's published minutes carries its printed vote sentence, a structured
// one carries none, and a hold hides the sentence as it hides the label (L-record-hold).

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const CLERK_SOURCE = 'https://clerk.house.gov/Votes/2025101';
const MINUTES_QUOTE =
  'On the motion to approve the contract, Ayes: Fixture Member 1, Fixture Member 2, Fixture Member 3. Nays: Fixture Member 4.';

let app: TestApp;
let f: RecordFixture;

beforeEach(async () => {
  app = await createTestApp();
  const now = app.deps.clock.now();
  app.deps.clock.set(new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS));
  f = await insertRecordFixture(app.deps.db);
  await turnRecordSwitches(app.deps.db, app.deps.clock, {
    records: true,
    lists: { US: 'on' },
    directions: ['US'],
  });
  resetRecordContextCache();
  // The first measure's roll call becomes one read from the minutes, with its vote sentence.
  await app.deps.db.execute(
    sql`update roll_calls set read_from = 'minutes', source_quote = ${MINUTES_QUOTE}
        where source_key = ${measure(0).rollCallKey}`,
  );
});

afterEach(() => {
  // Nothing here fetches anything.
  expect(app.fakes.outbound.calls).toEqual([]);
});

function measure(index: number): RecordFixture['measures'][number] {
  const found = f.measures[index];
  if (found === undefined) {
    throw new Error('no such fixture measure');
  }
  return found;
}

/** The person's vote row on one roll call (E-REC-02, the first page). */
async function voteRow(personId: string, rollCallKey: string): Promise<RecordVoteRow> {
  const response = await app.request.get(`/v1/people/${personId}/record/${f.issueId}/votes`);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  const row = RecordVoteRowPageSchema.parse(JSON.parse(text)).items.find(
    (item) => item.rollCallKey === rollCallKey,
  );
  if (row === undefined) {
    throw new Error('no such vote row');
  }
  return row;
}

/** The measure's roll call on its page (E-REC-03); the first measure also lists a procedural one. */
async function measureRollCall(
  m: RecordFixture['measures'][number],
): Promise<MeasureDetail['rollCalls'][number]> {
  const response = await app.request.get(`/v1/measures/${m.slug}`);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  const rollCall = MeasureDetailSchema.parse(JSON.parse(text)).rollCalls.find(
    (item) => item.key === m.rollCallKey,
  );
  if (rollCall === undefined) {
    throw new Error('no such roll call on the measure page');
  }
  return rollCall;
}

/** Files a record report as a reader a month old, which places its hold at once. */
async function recordReport(targetType: RecordTargetType, targetKey: string): Promise<void> {
  const createdAt = new Date(app.deps.clock.now().getTime() - 30 * DAY_MS);
  const user = await insertUser(app.deps.db, { createdAt, onboardedAt: createdAt });
  const auth = await signIn(app.deps.db, user, 'bearer');
  const response = await app.request.post('/v1/record-reports', {
    auth,
    body: { targetType, targetKey, sourceUrl: CLERK_SOURCE, reason: reasonsFor(targetType)[0] },
  });
  const text = await response.text();
  expect(response.status, text).toBe(201);
}

describe('the minutes source of a roll call', () => {
  it('minutes source line and quote', async () => {
    const minutes = await voteRow(f.member.id, measure(0).rollCallKey);
    expect(minutes.sourceLine).toEqual({
      template: 'record.from_minutes',
      values: { date: minutes.date },
    });
    expect(minutes.sourceQuote).toBe(MINUTES_QUOTE);
    // A roll call read from a vote API carries neither.
    const structured = await voteRow(f.member.id, measure(1).rollCallKey);
    expect(structured.sourceLine).toBeNull();
    expect(structured.sourceQuote).toBeNull();
  });

  it('a minutes vote row carries readFrom minutes and its quote', async () => {
    for (const person of [f.member, f.other]) {
      expect(await voteRow(person.id, measure(0).rollCallKey)).toMatchObject({
        readFrom: 'minutes',
        sourceQuote: MINUTES_QUOTE,
        underReview: false,
        option: 'yes',
      });
    }
  });

  it('a structured row carries readFrom structured and null', async () => {
    expect(await voteRow(f.member.id, measure(1).rollCallKey)).toMatchObject({
      readFrom: 'structured',
      sourceQuote: null,
    });
  });

  it('a held vote row sends no quote', async () => {
    const m = measure(0);
    await recordReport(
      'member_vote',
      memberVoteKey({ rollCallKey: m.rollCallKey, personKey: f.member.key }),
    );
    expect(await voteRow(f.member.id, m.rollCallKey)).toMatchObject({
      option: null,
      underReview: true,
      readFrom: 'minutes',
      sourceQuote: null,
    });
    // The other member's vote is not held, so their row keeps the sentence.
    expect(await voteRow(f.other.id, m.rollCallKey)).toMatchObject({
      underReview: false,
      sourceQuote: MINUTES_QUOTE,
    });
    // The sentence names the held vote too, so the measure page sends none.
    expect(await measureRollCall(m)).toMatchObject({
      readFrom: 'minutes',
      sourceQuote: null,
    });
  });

  it("a held measure's rows keep the vote and send no quote", async () => {
    const m = measure(0);
    await recordReport('measure_label', m.key);
    expect(await voteRow(f.member.id, m.rollCallKey)).toMatchObject({
      option: 'yes',
      label: null,
      underReview: true,
      readFrom: 'minutes',
      sourceQuote: null,
    });
    expect(await measureRollCall(m)).toMatchObject({
      readFrom: 'minutes',
      sourceQuote: null,
    });
  });

  it("the measure page's roll calls carry both fields", async () => {
    expect(await measureRollCall(measure(0))).toMatchObject({
      key: measure(0).rollCallKey,
      readFrom: 'minutes',
      sourceQuote: MINUTES_QUOTE,
    });
    expect(await measureRollCall(measure(1))).toMatchObject({
      key: measure(1).rollCallKey,
      readFrom: 'structured',
      sourceQuote: null,
    });
  });
});
