import { adminActions, people } from '@citizenrun/db';
import { insertPerson, insertRateCounter } from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, PersonDetailSchema } from '@citizenrun/shared';
import type { ErrorCode, PersonDetail } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { candidateIn, memberOf, switchToolsOff } from '../../services/people/testing/candidates.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-PPL-06: TEST-api-PPL and the owner half of TEST-claims `links wait for approval` for
// PATCH /v1/people/:id/links.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// links: 20 an hour per user.
const LINKS_PER_HOUR = 20;

const LIVE = {
  website: 'https://example.test/fixture-site',
  donateUrl: 'https://example.test/fixture-donate',
  volunteerUrl: 'https://example.test/fixture-volunteer',
};

type Envelope = { error: { code: string; message: string; fields: Record<string, string> } };

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS + 5 * SECOND_MS));
});

function patch(personId: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.patch(`/v1/people/${personId}/links`, options);
}

async function detailOf(response: TestResponse): Promise<PersonDetail> {
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return PersonDetailSchema.parse(JSON.parse(text));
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

async function personRow(id: string) {
  const [row] = await testApp.deps.db.select().from(people).where(eq(people.id, id));
  return row;
}

/** A claimed candidate of `state` with live links, and its owner signed in. */
async function ownedCandidate(state = 'ZZ', kind: 'bearer' | 'cookie' = 'bearer') {
  const owner = await memberOf(testApp, { kind });
  const person = await candidateIn(testApp, state, {
    claimedBy: owner.user.id,
    website: LIVE.website,
    donateUrl: LIVE.donateUrl,
    volunteerUrl: LIVE.volunteerUrl,
  });
  return { owner, person };
}

describe('PATCH /v1/people/:id/links', () => {
  it('ok', async () => {
    const { owner, person } = await ownedCandidate();
    const response = await patch(person.id, {
      auth: owner.auth,
      body: { donateUrl: 'https://example.test/fixture-new-donate' },
    });
    expect(response.headers.get('cache-control')).toBe('no-store');
    const detail = await detailOf(response);
    expect(detail.id).toBe(person.id);
    expect(detail.pendingLinks?.donateUrl).toBe('https://example.test/fixture-new-donate');
  });

  it('rejects invalid input', async () => {
    const { owner, person } = await ownedCandidate();
    const auth = owner.auth;
    const empty = await expectEnvelope(
      await patch(person.id, { auth, body: {} }),
      'invalid_request',
    );
    expect(Object.values(empty.error.fields)).toEqual(['required']);
    for (const [body, field] of [
      [{ website: '' }, 'website'],
      [{ donateUrl: 7 }, 'donateUrl'],
      [{ volunteerUrl: `https://example.test/${'a'.repeat(2048)}` }, 'volunteerUrl'],
    ] as const) {
      const envelope = await expectEnvelope(
        await patch(person.id, { auth, body }),
        'invalid_request',
      );
      expect(Object.keys(envelope.error.fields)).toEqual([field]);
    }
    const path = await expectEnvelope(
      await patch('not-a-uuid', { auth, body: { website: LIVE.website } }),
      'invalid_request',
    );
    expect(Object.keys(path.error.fields)).toContain('id');
    expect((await personRow(person.id))?.pendingLinks).toBeNull();
  });

  it('envelope on every error', async () => {
    const { owner, person } = await ownedCandidate();
    const body = { website: LIVE.website };
    await expectEnvelope(await patch(person.id, { body }), 'unauthenticated');
    await expectEnvelope(await patch(UNKNOWN_ID, { auth: owner.auth, body }), 'not_found');
    const other = await memberOf(testApp);
    await expectEnvelope(await patch(person.id, { auth: other.auth, body }), 'forbidden');
    await expectEnvelope(
      await patch(person.id, { auth: owner.auth, body: { website: 'http://example.test' } }),
      'link_invalid',
    );
  });

  it('requires a session', async () => {
    const { person } = await ownedCandidate();
    await expectEnvelope(
      await patch(person.id, { body: { website: LIVE.website } }),
      'unauthenticated',
    );
  });

  it('checks origin on cookie writes', async () => {
    const { owner, person } = await ownedCandidate('ZZ', 'cookie');
    const body = { website: 'https://example.test/fixture-other' };
    await expectEnvelope(
      await patch(person.id, { auth: owner.auth, origin: null, body }),
      'origin_rejected',
    );
    expect((await personRow(person.id))?.pendingLinks).toBeNull();
    expect((await patch(person.id, { auth: owner.auth, body })).status).toBe(200);
  });

  it('suspended accounts cannot write', async () => {
    const owner = await memberOf(testApp, {
      overrides: {
        status: 'suspended',
        suspendedAt: testApp.deps.clock.now(),
        suspendedReason: 'other',
      },
    });
    const person = await candidateIn(testApp, 'ZZ', { claimedBy: owner.user.id });
    await expectEnvelope(
      await patch(person.id, { auth: owner.auth, body: { website: LIVE.website } }),
      'account_suspended',
    );
    expect((await personRow(person.id))?.pendingLinks).toBeNull();
  });

  it('hides what the viewer may not see', async () => {
    const { auth } = await memberOf(testApp);
    const rosterOnly = await insertPerson(testApp.deps.db, { rosterOnly: true });
    const body = { website: LIVE.website };
    const unknown = await expectEnvelope(await patch(UNKNOWN_ID, { auth, body }), 'not_found');
    const hidden = await expectEnvelope(await patch(rosterOnly.id, { auth, body }), 'not_found');
    expect(unknown).toEqual(hidden);
  });

  it('rate-limited', async () => {
    const { owner, person } = await ownedCandidate();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${owner.user.id}:links:1h`,
      windowStart,
      count: LINKS_PER_HOUR,
    });
    const response = await patch(person.id, { auth: owner.auth, body: { website: LIVE.website } });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + HOUR_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('repeat is safe', async () => {
    const { owner, person } = await ownedCandidate();
    const body = { donateUrl: 'https://example.test/fixture-new-donate' };
    const first = await detailOf(await patch(person.id, { auth: owner.auth, body }));
    const second = await detailOf(await patch(person.id, { auth: owner.auth, body }));
    expect(second.pendingLinks).toEqual(first.pendingLinks);
  });

  it('a non-owner gets 403', async () => {
    const { person } = await ownedCandidate();
    const other = await memberOf(testApp);
    await expectEnvelope(
      await patch(person.id, { auth: other.auth, body: { website: LIVE.website } }),
      'forbidden',
    );
    // An unclaimed person has no owner at all.
    const unclaimed = await candidateIn(testApp);
    await expectEnvelope(
      await patch(unclaimed.id, { auth: other.auth, body: { website: LIVE.website } }),
      'forbidden',
    );
    expect((await personRow(person.id))?.pendingLinks).toBeNull();
  });

  it('an admin who does not own the person gets 403', async () => {
    const { person } = await ownedCandidate();
    const admin = await memberOf(testApp, {
      overrides: { role: 'admin', email: 'admin@example.test' },
    });
    await expectEnvelope(
      await patch(person.id, { auth: admin.auth, body: { donateUrl: 'https://example.test/x' } }),
      'forbidden',
    );
    const row = await personRow(person.id);
    expect(row?.pendingLinks).toBeNull();
    expect(row?.donateUrl).toBe(LIVE.donateUrl);
  });

  it('an http link gets 422 link_invalid', async () => {
    const { owner, person } = await ownedCandidate();
    const body = await expectEnvelope(
      await patch(person.id, {
        auth: owner.auth,
        body: { website: LIVE.website, volunteerUrl: 'http://example.test/fixture-volunteer' },
      }),
      'link_invalid',
    );
    expect(Object.keys(body.error.fields)).toEqual(['volunteerUrl']);
    expect((await personRow(person.id))?.pendingLinks).toBeNull();
  });

  it("the owner's Donate change leaves the live column and sets pending_links", async () => {
    const { owner, person } = await ownedCandidate();
    expect(
      (
        await patch(person.id, {
          auth: owner.auth,
          body: { donateUrl: 'HTTPS://Example.test/fixture-new-donate' },
        })
      ).status,
    ).toBe(200);
    const row = await personRow(person.id);
    expect(row?.donateUrl).toBe(LIVE.donateUrl);
    expect(row?.website).toBe(LIVE.website);
    expect(row?.pendingLinks).toEqual({
      website: LIVE.website,
      // The stored value is parseSafeUrl's: scheme and host lower-cased.
      donate_url: 'https://example.test/fixture-new-donate',
      volunteer_url: LIVE.volunteerUrl,
      requested_at: testApp.deps.clock.now().toISOString(),
    });
    // No admin action is written by the owner's path.
    expect(await testApp.deps.db.select().from(adminActions)).toEqual([]);
  });

  it('a second owner change keeps the earlier pending values for unsent keys', async () => {
    const { owner, person } = await ownedCandidate();
    await detailOf(
      await patch(person.id, {
        auth: owner.auth,
        body: { donateUrl: 'https://example.test/fixture-new-donate', volunteerUrl: null },
      }),
    );
    await detailOf(
      await patch(person.id, {
        auth: owner.auth,
        body: { website: 'https://example.test/fixture-new-site' },
      }),
    );
    expect((await personRow(person.id))?.pendingLinks).toMatchObject({
      website: 'https://example.test/fixture-new-site',
      donate_url: 'https://example.test/fixture-new-donate',
      // A pending null stays null; it does not fall back to the live link.
      volunteer_url: null,
    });
  });

  it('the owner path is refused in a state switched off and works in every default state', async () => {
    for (const state of ['NC', 'WA', 'DC']) {
      const { owner, person } = await ownedCandidate(state);
      expect(
        (await patch(person.id, { auth: owner.auth, body: { website: LIVE.website } })).status,
        state,
      ).toBe(200);
    }
    const { owner, person } = await ownedCandidate('NC');
    const restore = await switchToolsOff(testApp, 'NC');
    try {
      await expectEnvelope(
        await patch(person.id, { auth: owner.auth, body: { website: LIVE.website } }),
        'candidate_tools_off',
      );
    } finally {
      await restore();
    }
    expect((await personRow(person.id))?.pendingLinks).toBeNull();
  });

  it('the response shows the owner pendingLinks', async () => {
    const { owner, person } = await ownedCandidate();
    const detail = await detailOf(
      await patch(person.id, {
        auth: owner.auth,
        body: { volunteerUrl: 'https://example.test/fixture-new-volunteer' },
      }),
    );
    expect(detail.pendingLinks).toEqual({
      website: LIVE.website,
      donateUrl: LIVE.donateUrl,
      volunteerUrl: 'https://example.test/fixture-new-volunteer',
      requestedAt: testApp.deps.clock.now().toISOString(),
    });
    // The live links are still the ones sent.
    expect(detail.volunteerUrl).toBe(LIVE.volunteerUrl);
    expect(detail.viewer.isOwner).toBe(true);
    // Another viewer sees no pending set.
    const other = await memberOf(testApp);
    const theirs = await testApp.request.get(`/v1/people/${person.id}`, { auth: other.auth });
    expect((await detailOf(theirs)).pendingLinks).toBeNull();
  });
});
