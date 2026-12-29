import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';

import { markPushRead, pushTarget } from './push-open';

// The navigation module reads the router and the build's variant at import.
vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

const NID = '0b6f6a52-6d8f-4c55-9f3e-2f1c9a7d4e10';
const PATH = '/v1/notifications/read';

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([{ method: 'POST', path: PATH, reply: json(200, { unread: 4 }) }]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('pushTarget', () => {
  it('the target is the safe path', () => {
    expect(pushTarget({ url: '/office/x/run', nid: null, t: 'deadline_changed' })).toBe(
      '/office/x/run',
    );
    // The schema refuses "//" but not "/\", which a browser reads as another host.
    expect(pushTarget({ url: '/\\evil.example', nid: null, t: 'deadline_changed' })).toBe(
      '/explore',
    );
  });

  it('a conversation opens at its new address, whichever one the server wrote', () => {
    for (const url of ['/messages/c1', '/chats/dm/c1']) {
      expect(pushTarget({ url, nid: null, t: 'message' }), url).toBe('/chats/dm/c1');
    }
  });
});

describe('markPushRead', () => {
  it('marks the group read', async () => {
    await expect(markPushRead(NID)).resolves.toBe(4);
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]?.method).toBe('POST');
    expect(stub.requests[0]?.path).toBe(PATH);
    expect(stub.requests[0]?.body).toStrictEqual({ ids: [NID] });
  });

  it('a failed mark answers null', async () => {
    stub.use([{ method: 'POST', path: PATH, reply: apiError(500, 'internal') }]);
    await expect(markPushRead(NID)).resolves.toBeNull();
    stub.use([{ method: 'POST', path: PATH, reply: { kind: 'network_error' } }]);
    await expect(markPushRead(NID)).resolves.toBeNull();
    expect(stub.requests).toHaveLength(2);
  });
});
