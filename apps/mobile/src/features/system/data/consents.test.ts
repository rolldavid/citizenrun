import { LEGAL_VERSIONS } from '@citizenrun/shared';
import type { ConsentState } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';

import { recordAgreements } from './consents';
import { readMeFromCache, writeMeToCache } from './me';

const VERSION = '2027-02-01';

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A Me whose three documents changed to VERSION and still wait for agreement. */
function changedMe() {
  const me = fixtureMe();
  const changed = { agreedVersion: LEGAL_VERSIONS.terms, currentVersion: VERSION };
  return fixtureMe({
    consents: {
      ...me.consents,
      terms: changed,
      contentPolicy: changed,
      privacyPolicy: changed,
      needed: ['terms', 'privacy_policy'],
    },
  });
}

function consentsAfter(
  me: ReturnType<typeof changedMe>,
  needed: ConsentState['needed'],
): ConsentState {
  return { ...me.consents, needed };
}

describe('recordAgreements', () => {
  it('records each needed agreement with its current version, in order', async () => {
    const me = changedMe();
    const client = queryClient.get();
    writeMeToCache(client, me);
    stub.use([
      {
        method: 'POST',
        path: '/v1/me/consents',
        reply: (_request, index) =>
          json(200, consentsAfter(me, index === 0 ? ['privacy_policy'] : [])),
      },
    ]);

    const outcome = await recordAgreements(['terms', 'privacy_policy'], me, client);

    expect(outcome).toEqual({ ok: true, value: undefined });
    expect(stub.requests.map((request) => [request.method, request.path, request.body])).toEqual([
      ['POST', '/v1/me/consents', { kind: 'terms', version: VERSION, granted: true }],
      ['POST', '/v1/me/consents', { kind: 'privacy_policy', version: VERSION, granted: true }],
    ]);
    expect(readMeFromCache(client)?.consents.needed).toEqual([]);
  });

  it('sends the documents at once and joins answers that cross', async () => {
    const me = changedMe();
    const client = queryClient.get();
    writeMeToCache(client, me);
    const agreed = { agreedVersion: VERSION, currentVersion: VERSION };
    const waiting: (() => void)[] = [];
    // Neither answer knows of the other document, and the first one sent comes back last.
    const answers: ConsentState[] = [
      { ...me.consents, terms: agreed, needed: ['privacy_policy'] },
      { ...me.consents, privacyPolicy: agreed, needed: ['terms'] },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const answer = answers[waiting.length];
        await new Promise<void>((resolve) => waiting.push(resolve));
        return Response.json(answer);
      }),
    );

    const recording = recordAgreements(['terms', 'privacy_policy'], me, client);
    await vi.waitFor(() => {
      expect(waiting).toHaveLength(2);
    });
    waiting[1]?.();
    waiting[0]?.();

    expect(await recording).toEqual({ ok: true, value: undefined });
    const consents = readMeFromCache(client)?.consents;
    expect(consents?.needed).toEqual([]);
    expect(consents?.terms).toEqual(agreed);
    expect(consents?.privacyPolicy).toEqual(agreed);
  });

  it('keeps what was recorded beside a refusal', async () => {
    const me = changedMe();
    const client = queryClient.get();
    writeMeToCache(client, me);
    stub.use([
      {
        method: 'POST',
        path: '/v1/me/consents',
        reply: (_request, index) =>
          index === 0
            ? json(200, consentsAfter(me, ['privacy_policy']))
            : apiError(422, 'consent_version_outdated'),
      },
    ]);

    const outcome = await recordAgreements(['terms', 'privacy_policy'], me, client);

    expect(outcome.ok).toBe(false);
    expect(!outcome.ok && outcome.failure.kind === 'api' && outcome.failure.code).toBe(
      'consent_version_outdated',
    );
    expect(stub.requests).toHaveLength(2);
    expect(readMeFromCache(client)?.consents.needed).toEqual(['privacy_policy']);
  });

  it('records the second document when the first one fails', async () => {
    const me = changedMe();
    const client = queryClient.get();
    writeMeToCache(client, me);
    stub.use([
      {
        method: 'POST',
        path: '/v1/me/consents',
        reply: (_request, index) =>
          index === 0 ? { kind: 'network_error' } : json(200, consentsAfter(me, ['terms'])),
      },
    ]);
    const outcome = await recordAgreements(['terms', 'privacy_policy'], me, client);
    expect(outcome).toEqual({ ok: false, failure: { kind: 'network' } });
    expect(stub.requests).toHaveLength(2);
    expect(readMeFromCache(client)?.consents.needed).toEqual(['terms']);
  });

  it('changes nothing when every document fails', async () => {
    const me = changedMe();
    const client = queryClient.get();
    writeMeToCache(client, me);
    stub.use([{ method: 'POST', path: '/v1/me/consents', reply: { kind: 'network_error' } }]);
    const outcome = await recordAgreements(['terms', 'privacy_policy'], me, client);
    expect(outcome).toEqual({ ok: false, failure: { kind: 'network' } });
    expect(readMeFromCache(client)?.consents).toEqual(me.consents);
  });
});

describe('the consent requests', () => {
  it('has no AI-screening answer to record', async () => {
    const consents = await import('./consents');
    expect(Object.keys(consents).sort()).toEqual(['recordAgreements']);
    expect(Object.keys(LEGAL_VERSIONS).sort()).toEqual([
      'content_policy',
      'privacy_policy',
      'terms',
    ]);
  });
});
