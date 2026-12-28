import { claims } from '@citizenrun/db';
import { idAt, insertClaim, insertPerson, insertRateCounter } from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, LIMITS, parseSafeUrl } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  candidateIn,
  holderIn,
  memberOf,
  switchToolsOff,
} from '../../services/people/testing/candidates.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-PPL-05: TEST-api-PPL and TEST-claims (`limits`, `per-state flag`) for
// POST /v1/people/:id/claims.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CLAIM_CODE = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
const CLAIMS_EMAIL = 'claims@example.test';
// claim: 5 an hour per user.
const CLAIMS_PER_HOUR = 5;

const VALID_BODY = {
  website: 'https://www.jane-for-council.example.test/about',
  senderEmail: 'Press@Jane-For-Council.example.test',
};

type Envelope = { error: { code: string; message: string; fields: Record<string, string> } };

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp({ env: { CLAIMS_EMAIL } });
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS + 5 * SECOND_MS));
});

function claim(
  personId: string,
  options: TestRequestOptions = {},
  app: TestApp = testApp,
): Promise<TestResponse> {
  return app.request.post(`/v1/people/${personId}/claims`, { body: VALID_BODY, ...options });
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<Envelope> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body = JSON.parse(await response.text()) as Envelope; // checked against the schema below
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body.error.code).toBe(code);
  expect(body.error.message).toBe(ERROR_CODES[code].message);
  return body;
}

async function claimsOf(userId: string, app: TestApp = testApp) {
  return app.deps.db.select().from(claims).where(eq(claims.userId, userId)).orderBy(claims.id);
}

function ago(ms: number): Date {
  return new Date(testApp.deps.clock.now().getTime() - ms);
}

/** `count` earlier claims of the user on other people, rejected, the oldest at `oldest`. */
async function earlierClaims(userId: string, count: number, oldest: Date): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    const createdAt = new Date(oldest.getTime() + index * HOUR_MS);
    await insertClaim(testApp.deps.db, {
      userId,
      id: idAt(createdAt),
      createdAt,
      status: 'rejected',
    });
  }
}

describe('POST /v1/people/:id/claims', () => {
  it('ok', async () => {
    const person = await candidateIn(testApp);
    const { user, auth } = await memberOf(testApp);
    const response = await claim(person.id, { auth });
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body: unknown = await response.json();
    expect(body).toMatchObject({ status: 'pending', sendTo: CLAIMS_EMAIL });
    expect(await claimsOf(user.id)).toHaveLength(1);
  });

  it('answers unavailable while a load holds the page, and so does a follow; nothing else waits', async () => {
    const { db } = testApp.deps;
    const [person, other] = [await candidateIn(testApp), await candidateIn(testApp)];
    const members = [await memberOf(testApp), await memberOf(testApp)];
    const [first, second] = members;
    const answers = await db.transaction(async (tx) => {
      await tx.execute(sql`select id from people where id = ${person.id}::uuid for update`);
      // The load has sent a follow on to this page, and has not committed yet.
      await tx.execute(
        sql`insert into follows (follower_id, target_type, target_id)
            values (${second?.user.id ?? null}::uuid, 'person', ${person.id}::uuid)`,
      );
      return Promise.all([
        claim(person.id, first === undefined ? {} : { auth: first.auth }),
        testApp.request.post(
          `/v1/people/${person.id}/follow`,
          second === undefined ? {} : { auth: second.auth },
        ),
        testApp.request.get(`/v1/people/${other.slug}`),
      ]);
    });
    const [claimed, followed, read] = answers;
    await expectEnvelope(claimed, 'unavailable');
    await expectEnvelope(followed, 'unavailable');
    expect(read.status).toBe(200);
    expect(await claimsOf(first?.user.id ?? '')).toEqual([]);
  });

  it('a try that ends in unavailable does not use up the limit of an hour', async () => {
    const { db } = testApp.deps;
    const person = await candidateIn(testApp);
    const { user, auth } = await memberOf(testApp);
    await db.transaction(async (tx) => {
      await tx.execute(sql`select id from people where id = ${person.id}::uuid for update`);
      const tries = Array.from({ length: CLAIMS_PER_HOUR }, () => claim(person.id, { auth }));
      for (const answer of await Promise.all(tries)) {
        await expectEnvelope(answer, 'unavailable');
      }
    });
    expect((await claim(person.id, { auth })).status).toBe(201);
    // The try that worked is counted, and so is one that is refused.
    await expectEnvelope(await claim(person.id, { auth, body: {} }), 'invalid_request');
    const counted = await db.execute<{ count: number }>(
      sql`select count from rate_limits where key = ${`u:${user.id}:claim:1h`}`,
      'objects',
    );
    expect(counted.map((row) => Number(row.count))).toEqual([2]);
  });

  it('goes to the page that stands when a load joins the two meanwhile', async () => {
    const { db } = testApp.deps;
    const [person, stands] = [await candidateIn(testApp), await candidateIn(testApp)];
    const { user, auth } = await memberOf(testApp);
    let answer: Promise<TestResponse> | null = null;
    await db.transaction(async (tx) => {
      await tx.execute(sql`select id from people where id = ${person.id}::uuid for update`);
      answer = claim(person.id, { auth });
      // The claim waits for this transaction once it reads the person.
      await expect
        .poll(async () => {
          const [row] = await db.execute<{ n: number }>(
            sql`select count(*)::int as n from pg_stat_activity
                where datname = current_database() and wait_event_type = 'Lock'`,
            'objects',
          );
          return row?.n;
        })
        .toBe(1);
      await tx.execute(
        sql`update people set merged_into = ${stands.id}::uuid, retired_at = now()
            where id = ${person.id}::uuid`,
      );
    });
    expect((await (answer as Promise<TestResponse> | null))?.status).toBe(201);
    expect(await claimsOf(user.id)).toMatchObject([{ personId: stands.id, status: 'pending' }]);
  });

  it('rejects invalid input', async () => {
    const person = await candidateIn(testApp);
    const { user, auth } = await memberOf(testApp);
    const cases: [unknown, string][] = [
      [{ senderEmail: VALID_BODY.senderEmail }, 'website'],
      [{ ...VALID_BODY, website: '' }, 'website'],
      [{ ...VALID_BODY, website: 7 }, 'website'],
      [{ ...VALID_BODY, website: `https://example.test/${'a'.repeat(2048)}` }, 'website'],
      [{ website: VALID_BODY.website }, 'senderEmail'],
      [{ ...VALID_BODY, senderEmail: 'not an address' }, 'senderEmail'],
      [{ ...VALID_BODY, senderEmail: `${'a'.repeat(250)}@example.test` }, 'senderEmail'],
      [{ ...VALID_BODY, evidence: '' }, 'evidence'],
      [{ ...VALID_BODY, evidence: 'x'.repeat(LIMITS.claimEvidenceChars + 1) }, 'evidence'],
    ];
    // One claimant per case: the `claim` policy allows 5 requests an hour.
    for (const [body, field] of cases) {
      const caller = await memberOf(testApp);
      const envelope = await expectEnvelope(
        await claim(person.id, { auth: caller.auth, body }),
        'invalid_request',
      );
      expect(Object.keys(envelope.error.fields), field).toContain(field);
      expect(await claimsOf(caller.user.id)).toEqual([]);
    }
    const path = await expectEnvelope(await claim('not-a-uuid', { auth }), 'invalid_request');
    expect(Object.keys(path.error.fields)).toContain('id');
    expect(await claimsOf(user.id)).toEqual([]);
    // An unknown key is dropped, never stored.
    const response = await claim(person.id, { auth, body: { ...VALID_BODY, status: 'approved' } });
    expect(response.status).toBe(201);
    expect((await claimsOf(user.id))[0]?.status).toBe('pending');
  });

  it('envelope on every error', async () => {
    const person = await candidateIn(testApp);
    await expectEnvelope(await claim(person.id), 'unauthenticated');
    const { auth } = await memberOf(testApp);
    await expectEnvelope(await claim(UNKNOWN_ID, { auth }), 'not_found');
    const envelope = await expectEnvelope(
      await claim(person.id, { auth, body: { ...VALID_BODY, website: 'http://example.test' } }),
      'link_invalid',
    );
    expect(JSON.stringify(envelope)).not.toContain('example.test');
  });

  it('requires a session', async () => {
    const person = await candidateIn(testApp);
    await expectEnvelope(await claim(person.id), 'unauthenticated');
  });

  it('needs finished onboarding', async () => {
    const person = await candidateIn(testApp);
    const { user, auth } = await memberOf(testApp, {
      overrides: { onboardingStep: 'location', onboardedAt: null },
    });
    await expectEnvelope(await claim(person.id, { auth }), 'onboarding_incomplete');
    expect(await claimsOf(user.id)).toEqual([]);
  });

  it('checks origin on cookie writes', async () => {
    const person = await candidateIn(testApp);
    const { user, auth } = await memberOf(testApp, { kind: 'cookie' });
    await expectEnvelope(await claim(person.id, { auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await claim(person.id, { auth, origin: 'https://evil.example.test' }),
      'origin_rejected',
    );
    expect(await claimsOf(user.id)).toEqual([]);
    expect((await claim(person.id, { auth })).status).toBe(201);
  });

  it('suspended accounts cannot write', async () => {
    const person = await candidateIn(testApp);
    const { user, auth } = await memberOf(testApp, {
      overrides: {
        status: 'suspended',
        suspendedAt: testApp.deps.clock.now(),
        suspendedReason: 'other',
      },
    });
    await expectEnvelope(await claim(person.id, { auth }), 'account_suspended');
    expect(await claimsOf(user.id)).toEqual([]);
  });

  it('hides what the viewer may not see', async () => {
    const { auth } = await memberOf(testApp);
    const rosterOnly = await insertPerson(testApp.deps.db, { rosterOnly: true });
    const unknown = await expectEnvelope(await claim(UNKNOWN_ID, { auth }), 'not_found');
    const hidden = await expectEnvelope(await claim(rosterOnly.id, { auth }), 'not_found');
    expect(unknown).toEqual(hidden);
  });

  it('rate-limited', async () => {
    const person = await candidateIn(testApp);
    const { user, auth } = await memberOf(testApp);
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${user.id}:claim:1h`,
      windowStart,
      count: CLAIMS_PER_HOUR,
    });
    const response = await claim(person.id, { auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + HOUR_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await claimsOf(user.id)).toEqual([]);
  });

  describe('each check in order', () => {
    it('unavailable', async () => {
      const off = await createTestApp({ env: { CLAIMS_EMAIL: undefined } });
      const person = await candidateIn(off);
      const { user, auth } = await memberOf(off);
      // Before the body is read: an invalid body answers 503 too.
      await expectEnvelope(await claim(person.id, { auth }, off), 'unavailable');
      await expectEnvelope(await claim(person.id, { auth, body: {} }, off), 'unavailable');
      expect(await claimsOf(user.id, off)).toEqual([]);
    });

    it('not_found', async () => {
      const { auth } = await memberOf(testApp);
      await expectEnvelope(await claim(UNKNOWN_ID, { auth }), 'not_found');
    });

    it('candidate_tools_off', async () => {
      const person = await candidateIn(testApp, 'NC');
      const { user, auth } = await memberOf(testApp);
      const restore = await switchToolsOff(testApp, 'NC');
      try {
        await expectEnvelope(await claim(person.id, { auth }), 'candidate_tools_off');
      } finally {
        await restore();
      }
      expect(await claimsOf(user.id)).toEqual([]);
    });

    it('link_invalid', async () => {
      const person = await candidateIn(testApp);
      const { auth } = await memberOf(testApp);
      const body = await expectEnvelope(
        await claim(person.id, { auth, body: { ...VALID_BODY, website: 'not a link' } }),
        'link_invalid',
      );
      expect(Object.keys(body.error.fields)).toEqual(['website']);
    });

    it('claim_email_domain_mismatch', async () => {
      const person = await candidateIn(testApp);
      const { user, auth } = await memberOf(testApp);
      for (const senderEmail of [
        'press@other-campaign.example.test',
        'press@notjane-for-council.example.test',
        'jane.for.council@webmail.example.test',
      ]) {
        const body = await expectEnvelope(
          await claim(person.id, { auth, body: { ...VALID_BODY, senderEmail } }),
          'claim_email_domain_mismatch',
        );
        expect(Object.keys(body.error.fields)).toEqual(['senderEmail']);
        expect(JSON.stringify(body)).not.toContain(senderEmail);
      }
      expect(await claimsOf(user.id)).toEqual([]);
    });

    it('account_too_new', async () => {
      const person = await candidateIn(testApp);
      const { user, auth } = await memberOf(testApp, { ageMs: 23 * HOUR_MS });
      await expectEnvelope(await claim(person.id, { auth }), 'account_too_new');
      expect(await claimsOf(user.id)).toEqual([]);
    });

    it('not_a_candidate', async () => {
      const person = await holderIn(testApp);
      const { user, auth } = await memberOf(testApp);
      await expectEnvelope(await claim(person.id, { auth }), 'not_a_candidate');
      expect(await claimsOf(user.id)).toEqual([]);
    });

    it('already_claimed', async () => {
      const owner = await memberOf(testApp);
      const person = await candidateIn(testApp, 'ZZ', { claimedBy: owner.user.id });
      await insertClaim(testApp.deps.db, {
        userId: owner.user.id,
        personId: person.id,
        status: 'approved',
      });
      const { user, auth } = await memberOf(testApp);
      await expectEnvelope(await claim(person.id, { auth }), 'already_claimed');
      expect(await claimsOf(user.id)).toEqual([]);
    });

    it('already_owner', async () => {
      const { user, auth } = await memberOf(testApp);
      const owned = await candidateIn(testApp, 'ZZ', { claimedBy: user.id });
      await insertClaim(testApp.deps.db, {
        userId: user.id,
        personId: owned.id,
        status: 'approved',
      });
      const person = await candidateIn(testApp);
      await expectEnvelope(await claim(person.id, { auth }), 'already_owner');
      expect(await claimsOf(user.id)).toHaveLength(1);
    });

    it('claim_pending', async () => {
      const { user, auth } = await memberOf(testApp);
      const first = await candidateIn(testApp);
      await insertClaim(testApp.deps.db, { userId: user.id, personId: first.id });
      const person = await candidateIn(testApp);
      await expectEnvelope(await claim(person.id, { auth }), 'claim_pending');
      // The same person again is a repeat: 409 too.
      await expectEnvelope(await claim(first.id, { auth }), 'claim_pending');
      expect(await claimsOf(user.id)).toHaveLength(1);
    });

    it('claim_limit', async () => {
      const { user, auth } = await memberOf(testApp);
      const oldest = ago(20 * DAY_MS);
      await earlierClaims(user.id, LIMITS.claimsPer30Days, oldest);
      const person = await candidateIn(testApp);
      const response = await claim(person.id, { auth });
      await expectEnvelope(response, 'claim_limit');
      const wait = Math.ceil(
        (oldest.getTime() + 30 * DAY_MS - testApp.deps.clock.now().getTime()) / SECOND_MS,
      );
      expect(response.headers.get('retry-after')).toBe(String(wait));
      expect(await claimsOf(user.id)).toHaveLength(LIMITS.claimsPer30Days);
    });
  });

  it('a sender address that is not an email gets 400', async () => {
    const person = await candidateIn(testApp);
    const { auth } = await memberOf(testApp);
    const body = await expectEnvelope(
      await claim(person.id, { auth, body: { ...VALID_BODY, senderEmail: 'press-at-campaign' } }),
      'invalid_request',
    );
    expect(Object.keys(body.error.fields)).toEqual(['senderEmail']);
  });

  it('an http website gets 422 link_invalid', async () => {
    const person = await candidateIn(testApp);
    const { user, auth } = await memberOf(testApp);
    const body = await expectEnvelope(
      await claim(person.id, {
        auth,
        body: { ...VALID_BODY, website: 'http://www.jane-for-council.example.test/' },
      }),
      'link_invalid',
    );
    expect(Object.keys(body.error.fields)).toEqual(['website']);
    expect(await claimsOf(user.id)).toEqual([]);
  });

  it('a sender at a subdomain of the website is accepted', async () => {
    for (const senderEmail of [
      'team@mail.jane-for-council.example.test',
      'team@jane-for-council.example.test',
      'team@www.jane-for-council.example.test',
    ]) {
      const person = await candidateIn(testApp);
      const { auth } = await memberOf(testApp);
      const response = await claim(person.id, { auth, body: { ...VALID_BODY, senderEmail } });
      expect(response.status, senderEmail).toBe(201);
    }
  });

  it('success writes one pending row with the trimmed evidence, the website, the lower-cased sender and a code, and answers the code and the claims address', async () => {
    const person = await candidateIn(testApp);
    const { user, auth } = await memberOf(testApp);
    const response = await claim(person.id, {
      auth,
      body: { ...VALID_BODY, evidence: '  Fixture note: the filing lists this site.  ' },
    });
    expect(response.status).toBe(201);
    const answer = await response.json<Record<string, unknown>>();
    const rows = await claimsOf(user.id);
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row?.personId).toBe(person.id);
    expect(row?.status).toBe('pending');
    expect(row?.evidence).toBe('Fixture note: the filing lists this site.');
    expect(row?.website).toBe(parseSafeUrl(VALID_BODY.website)?.url);
    expect(row?.senderEmail).toBe('press@jane-for-council.example.test');
    expect(row?.code).toMatch(CLAIM_CODE);
    expect(answer).toEqual({
      id: row?.id,
      status: 'pending',
      code: row?.code,
      sendTo: CLAIMS_EMAIL,
    });
    // Absent evidence is stored as null; no notification is sent.
    const other = await memberOf(testApp);
    expect((await claim((await candidateIn(testApp)).id, { auth: other.auth })).status).toBe(201);
    expect((await claimsOf(other.user.id))[0]?.evidence).toBeNull();
  });

  it('with the default rows a claim succeeds in NC, WA and DC', async () => {
    for (const state of ['NC', 'WA', 'DC']) {
      const person = await candidateIn(testApp, state);
      const { auth } = await memberOf(testApp);
      expect((await claim(person.id, { auth })).status, state).toBe(201);
    }
  });

  it('a person with only an officeholder row gets 422', async () => {
    const person = await holderIn(testApp);
    const { auth } = await memberOf(testApp);
    await expectEnvelope(await claim(person.id, { auth }), 'not_a_candidate');
  });

  it('a person with no candidacy and no seat gets 403 candidate_tools_off', async () => {
    const person = await insertPerson(testApp.deps.db);
    const { auth } = await memberOf(testApp);
    await expectEnvelope(await claim(person.id, { auth }), 'candidate_tools_off');
  });

  it('the fourth claim in 30 days gets 429 claim_limit with Retry-After', async () => {
    const { user, auth } = await memberOf(testApp);
    const oldest = ago(29 * DAY_MS);
    await earlierClaims(user.id, 3, oldest);
    const response = await claim((await candidateIn(testApp)).id, { auth });
    await expectEnvelope(response, 'claim_limit');
    const wait = Math.ceil(
      (oldest.getTime() + 30 * DAY_MS - testApp.deps.clock.now().getTime()) / SECOND_MS,
    );
    expect(response.headers.get('retry-after')).toBe(String(wait));
  });

  it('a claim 30 days and 1 second old is not counted', async () => {
    const { user, auth } = await memberOf(testApp);
    const outside = ago(30 * DAY_MS + SECOND_MS);
    await insertClaim(testApp.deps.db, {
      userId: user.id,
      id: idAt(outside),
      createdAt: outside,
      status: 'rejected',
    });
    await earlierClaims(user.id, 2, ago(10 * DAY_MS));
    expect((await claim((await candidateIn(testApp)).id, { auth })).status).toBe(201);
    expect(await claimsOf(user.id)).toHaveLength(4);
  });

  it('two concurrent claims by one user write one row', async () => {
    const { user, auth } = await memberOf(testApp);
    const first = await candidateIn(testApp);
    const second = await candidateIn(testApp);
    const responses = await Promise.all([claim(first.id, { auth }), claim(second.id, { auth })]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(await claimsOf(user.id)).toHaveLength(1);
  });

  it('a 23-hour-old account gets 422 and a 24-hour-old one succeeds', async () => {
    const person = await candidateIn(testApp);
    const young = await memberOf(testApp, { ageMs: 23 * HOUR_MS });
    await expectEnvelope(await claim(person.id, { auth: young.auth }), 'account_too_new');
    const day = await memberOf(testApp, { ageMs: DAY_MS });
    expect((await claim(person.id, { auth: day.auth })).status).toBe(201);
  });

  it('evidence of 2,001 characters gets 400', async () => {
    const person = await candidateIn(testApp);
    const { user, auth } = await memberOf(testApp);
    const body = await expectEnvelope(
      await claim(person.id, { auth, body: { ...VALID_BODY, evidence: 'x'.repeat(2001) } }),
      'invalid_request',
    );
    expect(Object.keys(body.error.fields)).toEqual(['evidence']);
    expect(await claimsOf(user.id)).toEqual([]);
    expect(
      (await claim(person.id, { auth, body: { ...VALID_BODY, evidence: 'x'.repeat(2000) } }))
        .status,
    ).toBe(201);
  });

  it('the evidence and sender markers reach no log line', async () => {
    const person = await candidateIn(testApp);
    const { auth } = await memberOf(testApp);
    const evidence = `Fixture evidence ${marker()}`;
    const sender = `press.${marker()}@campaign.example.test`;
    const response = await claim(person.id, {
      auth,
      body: { website: 'https://campaign.example.test', senderEmail: sender, evidence },
    });
    expect(response.status).toBe(201);
    // A refused claim logs nothing of its body either.
    const other = await memberOf(testApp);
    const refused = await claim(person.id, {
      auth: other.auth,
      body: {
        website: 'https://campaign.example.test',
        senderEmail: `x.${marker()}@other.example.test`,
        evidence,
      },
    });
    expect(refused.status).toBe(422);
    const logged = testApp.logs.map((line) => line.raw).join('\n');
    expect(logged.length).toBeGreaterThan(0);
    expect(logged).not.toContain(evidence);
    expect(logged).not.toContain(sender.toLowerCase());
    expect(logged).not.toContain('campaign.example.test');
  });
});
