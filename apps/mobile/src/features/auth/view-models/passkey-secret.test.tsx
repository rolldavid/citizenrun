import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { getSessionPresence, resetSessionPresence } from '@/lib/session-state';
import { fixtureSessionInfo } from '@/lib/view-models/__fixtures__/common';
import type * as PasskeyWeb from '@/platform/passkey/index.web';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { storageFake } from '@/test/platform/storage';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock } from '@/test/router-mock';

import { useSignInViewModel } from './use-sign-in-view-model';

// D-1232: the secret of a passkey never leaves the device. Here everything is the app's own but the
// browser, whose passkeys answer with a secret although nobody asked for one, and the network, which
// keeps the very requests that leave.
// The system feature's index loads its screens: the web builds of these two libraries, as its own tests use.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));
vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('@/platform/passkey', () =>
  vi.importActual<typeof PasskeyWeb>('../../../platform/passkey/index.web'),
);

const SECRET = Uint8Array.from({ length: 32 }, (_, index) => 200 + (index % 50));
/** Every way the bytes could be written into a request or a line of the log. */
const WRITTEN = [
  btoa(String.fromCharCode(...SECRET)).replace(/=+$/, ''),
  btoa(String.fromCharCode(...SECRET))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, ''),
  [...SECRET].map((byte) => byte.toString(16).padStart(2, '0')).join(''),
  [...SECRET].join(','),
];

const bytes = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer;
const extensions = { prf: { enabled: true, results: { first: SECRET.buffer, second: SECRET } } };

/** A browser's credential with a secret in it, also in what it says of itself as JSON. */
class Credential {
  readonly id = 'cGFzc2tleQ';
  readonly type = 'public-key';
  readonly authenticatorAttachment = 'platform';
  readonly response = {
    clientDataJSON: bytes('client'),
    attestationObject: bytes('attestation'),
    authenticatorData: bytes('data'),
    signature: bytes('signature'),
    userHandle: bytes('handle'),
    getTransports: () => ['internal'],
  };
  getClientExtensionResults(): unknown {
    return extensions;
  }
  toJSON(): unknown {
    return { id: this.id, clientExtensionResults: { prf: { results: { first: WRITTEN[1] } } } };
  }
}

const LOGS = ['log', 'info', 'warn', 'error', 'debug'] as const;

let stub: ApiStub;
let logged: unknown[];

beforeEach(() => {
  vi.stubGlobal('PublicKeyCredential', Credential);
  vi.stubGlobal('navigator', {
    onLine: true,
    credentials: {
      create: () => Promise.resolve(new Credential()),
      get: () => Promise.resolve(new Credential()),
    },
  });
  logged = [];
  for (const level of LOGS) {
    vi.spyOn(console, level).mockImplementation((...line: unknown[]) => {
      logged.push(line);
    });
  }
  stub = installApiStub([
    {
      method: 'POST',
      path: '/v1/auth/passkey/challenge',
      reply: json(200, {
        challenge: 'Y2hhbGxlbmdl',
        rpId: 'app.example.test',
        userHandle: 'aGFuZGxl',
        passkeys: [],
        expiresAt: '2027-01-15T12:05:00.000Z',
      }),
    },
    { method: 'POST', path: '/v1/auth/passkey/sign-in', reply: json(200, fixtureSessionInfo()) },
    { method: 'POST', path: '/v1/auth/passkey/sign-up', reply: json(200, fixtureSessionInfo()) },
  ]);
  configureTestApiClient();
  markNavigationReady();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
});

describe('the secret of a passkey', () => {
  it.each([
    ['onCreate', '/v1/auth/passkey/sign-up', ['clientDataJSON', 'attestationObject', 'transports']],
    [
      'onSignIn',
      '/v1/auth/passkey/sign-in',
      ['clientDataJSON', 'authenticatorData', 'signature', 'userHandle'],
    ],
  ] as const)(
    'is in no request, no line of the log, no store and no address after %s',
    async (way, path, members) => {
      const hook = renderHookWithClient(() => useSignInViewModel({ next: null }));
      act(() => {
        hook.result.current.passkey?.onPress();
      });
      await waitFor(() => {
        expect(hook.result.current.stage).toBe('passkey');
      });
      act(() => {
        hook.result.current.passkey?.[way]();
      });
      await waitFor(() => {
        expect(getSessionPresence()).toBe('present');
      });

      const sent = stub.requests.filter((request) => request.path === path);
      expect(sent).toHaveLength(1);
      const { credential } = sent[0]?.body as { credential: Record<string, object> };
      // Exactly the members the server takes; an answer copied whole would have more.
      expect(Object.keys(credential).sort()).toEqual(['id', 'response', 'type']);
      expect(Object.keys(credential['response'] ?? {}).sort()).toEqual([...members].sort());

      const everything = JSON.stringify([
        stub.requests,
        logged,
        storageFake.calls,
        window.location.href,
        window.history.state,
        document.cookie,
        ...[window.sessionStorage, window.localStorage].map((store) => Object.entries(store)),
      ]);
      expect(everything).not.toMatch(/prf|clientExtensionResults/i);
      for (const written of WRITTEN) expect(everything).not.toContain(written);
    },
  );
});
