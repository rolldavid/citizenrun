import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { takeForChats } from '@/lib/chats-secret';
import { getSessionPresence, resetSessionPresence } from '@/lib/session-state';
import {
  fixtureMe,
  fixtureMeKeeping,
  fixtureSessionInfo,
} from '@/lib/view-models/__fixtures__/common';
import type * as PasskeyWeb from '@/platform/passkey/index.web';
import { ChatsSecret } from '@/platform/passkey/chats-secret';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubRoute } from '@/test/api-stub';
import { storageFake } from '@/test/platform/storage';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock } from '@/test/router-mock';

import { usePasskey } from './use-passkey';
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

// The very ways that ask for the secret of the private chats: whoever signs in gets it beside the answer.
const chats = vi.hoisted(() => ({ isOpen: false }));
/** `isKeeping`: whether the server lets a passkey keep private chats. */
function routes(isKeeping: boolean): StubRoute[] {
  const session = fixtureSessionInfo({ me: isKeeping ? fixtureMeKeeping() : fixtureMe() });
  const challenge = {
    challenge: 'Y2hhbGxlbmdl',
    rpId: 'app.example.test',
    userHandle: 'aGFuZGxl',
    passkeys: [],
    expiresAt: '2027-01-15T12:05:00.000Z',
  };
  return [
    { method: 'POST', path: '/v1/auth/passkey/challenge', reply: json(200, challenge) },
    { method: 'POST', path: '/v1/auth/passkey/sign-in', reply: json(200, session) },
    { method: 'POST', path: '/v1/auth/passkey/sign-up', reply: json(200, session) },
  ];
}
vi.mock('@/lib/chats-passkey-open', () => ({
  get CHATS_PASSKEY_OPEN() {
    return chats.isOpen;
  },
}));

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
/** New each time, as the app wipes what it was given. */
const extensions = (): object => ({
  prf: { enabled: true, results: { first: SECRET.slice().buffer, second: SECRET.slice() } },
});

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
    return extensions();
  }
  toJSON(): unknown {
    return { id: this.id, clientExtensionResults: { prf: { results: { first: WRITTEN[1] } } } };
  }
}

const WAYS = [
  ['onCreate', '/v1/auth/passkey/sign-up', ['clientDataJSON', 'attestationObject', 'transports']],
  [
    'onSignIn',
    '/v1/auth/passkey/sign-in',
    ['clientDataJSON', 'authenticatorData', 'signature', 'userHandle'],
  ],
] as const;

const get = vi.fn<(options: CredentialRequestOptions) => Promise<Credential>>();
const LOGS = ['log', 'info', 'warn', 'error', 'debug'] as const;

let stub: ApiStub;
let logged: unknown[];

beforeEach(() => {
  vi.stubGlobal('PublicKeyCredential', Credential);
  get.mockReset().mockImplementation(() => Promise.resolve(new Credential()));
  vi.stubGlobal('navigator', {
    onLine: true,
    credentials: { create: () => Promise.resolve(new Credential()), get },
  });
  chats.isOpen = false;
  logged = [];
  for (const level of LOGS) {
    vi.spyOn(console, level).mockImplementation((...line: unknown[]) => {
      logged.push(line);
    });
  }
  stub = installApiStub(routes(true));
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
  it.each([false, true].flatMap((isOpen) => WAYS.map(([...way]) => [isOpen, ...way] as const)))(
    'with private chats %s is in no request, no line of the log, no store and no address after %s',
    async (isOpen, way, path, members) => {
      chats.isOpen = isOpen;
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

      // The chats alone have it, once, and only where they are open.
      const given = takeForChats(fixtureSessionInfo().me.id)?.take() ?? null;
      expect(given).toEqual(
        isOpen ? { type: 'prf', credential: 'cGFzc2tleQ', output: SECRET } : null,
      );
      expect(takeForChats(fixtureSessionInfo().me.id)).toBeNull();
    },
  );

  it.each(WAYS)(
    'is dropped at once after %s while the server lets no passkey keep chats',
    async (way) => {
      chats.isOpen = true;
      stub.use(routes(false));
      const drop = vi.spyOn(ChatsSecret.prototype, 'drop');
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
      expect(drop).toHaveBeenCalled();
      expect(takeForChats(fixtureMe().id)).toBeNull();
    },
  );

  const ways = (intent: 'sign_in' | 'reauth') => {
    const onAttempt = vi.fn();
    const hook = renderHookWithClient(() =>
      usePasskey({
        ...{ intent, enabled: true, onAttempt },
        onStart: () => undefined,
        onEnded: () => undefined,
        onChoose: () => undefined,
      }),
    );
    return { hook, onAttempt };
  };
  const pressed = async (hook: ReturnType<typeof ways>['hook']): Promise<void> => {
    act(() => {
      hook.result.current.signIn();
    });
    await waitFor(() => {
      expect(get).toHaveBeenCalledTimes(1);
    });
  };

  it('is not asked for where somebody only proves again who they are', async () => {
    chats.isOpen = true;
    const { hook, onAttempt } = ways('reauth');
    await pressed(hook);
    await waitFor(() => {
      expect(onAttempt).toHaveBeenCalledTimes(1);
    });
    expect(get.mock.calls[0]?.[0].publicKey).not.toHaveProperty('extensions');
    expect(onAttempt).toHaveBeenCalledWith(expect.objectContaining({ secret: null }));
  });

  it('is dropped where the server refuses the passkey', async () => {
    chats.isOpen = true;
    stub.use([
      {
        method: 'POST',
        path: '/v1/auth/passkey/challenge',
        reply: json(200, {
          ...{ challenge: 'Y2hhbGxlbmdl', rpId: 'app.example.test', userHandle: null },
          ...{ passkeys: [], expiresAt: '2027-01-15T12:05:00.000Z' },
        }),
      },
      {
        method: 'POST',
        path: '/v1/auth/passkey/sign-in',
        reply: apiError(401, 'identity_token_invalid'),
      },
    ]);
    const drop = vi.spyOn(ChatsSecret.prototype, 'drop');
    const { hook, onAttempt } = ways('sign_in');
    await pressed(hook);
    await waitFor(() => {
      expect(onAttempt).toHaveBeenCalledWith(expect.objectContaining({ kind: 'refused' }));
    });
    expect(drop).toHaveBeenCalledTimes(1);
  });

  it('is dropped of one that was made here and never used, once another one signs them in', async () => {
    chats.isOpen = true;
    const drop = vi.spyOn(ChatsSecret.prototype, 'drop');
    const { hook, onAttempt } = ways('sign_in');
    act(() => {
      hook.result.current.create();
    });
    await waitFor(() => {
      expect(onAttempt).toHaveBeenCalledTimes(1);
    });
    const { pending } = onAttempt.mock.calls[0]?.[0] as { pending: { secret: ChatsSecret } };
    await pressed(hook);
    await waitFor(() => {
      expect(onAttempt).toHaveBeenCalledWith(expect.objectContaining({ kind: 'session' }));
    });
    expect(drop.mock.contexts).toEqual([pending.secret]);
  });

  it('is dropped where the person has left the page before the touch', async () => {
    chats.isOpen = true;
    let touch: (credential: Credential) => void = () => undefined;
    get.mockReturnValueOnce(
      new Promise((resolve) => {
        touch = resolve;
      }),
    );
    const drop = vi.spyOn(ChatsSecret.prototype, 'drop');
    const { hook, onAttempt } = ways('sign_in');
    await pressed(hook);
    hook.unmount();
    touch(new Credential());
    await waitFor(() => {
      expect(drop).toHaveBeenCalledTimes(1);
    });
    expect(onAttempt).not.toHaveBeenCalled();
    expect(stub.requests.some(({ path }) => path === '/v1/auth/passkey/sign-in')).toBe(false);
  });
});
