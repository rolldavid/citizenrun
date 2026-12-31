import type { MadePasskey, Passkey, TouchedPasskey } from '@/platform/passkey/types';

export type PasskeyFakeCall =
  | { op: 'make'; challenge: string; username: string | null }
  | { op: 'touch'; challenge: string; quietly: boolean; passkeys: string[] }
  | { op: 'forget'; id: string }
  | { op: 'nameIs'; userHandle: string; username: string };

export const MADE: Extract<MadePasskey, { kind: 'made' }> = {
  kind: 'made',
  credential: {
    id: 'Zml4dHVyZS1wYXNza2V5',
    type: 'public-key',
    response: { clientDataJSON: 'bWFkZQ', attestationObject: 'YXR0', transports: ['internal'] },
  },
  givesSecret: true,
};

export const TOUCHED: Extract<TouchedPasskey, { kind: 'touched' }> = {
  kind: 'touched',
  credential: {
    id: 'Zml4dHVyZS1wYXNza2V5',
    type: 'public-key',
    response: {
      clientDataJSON: 'dG91Y2hlZA',
      authenticatorData: 'YXV0aA',
      signature: 'c2ln',
      userHandle: 'aGFuZGxl',
    },
  },
};

type State = {
  supported: boolean;
  looksQuietly: boolean;
  made: MadePasskey;
  touched: TouchedPasskey[];
};

/** A phone app, or a browser without passkeys, until a test says otherwise. */
const defaults = (): State => ({
  supported: false,
  looksQuietly: false,
  made: MADE,
  touched: [],
});

const calls: PasskeyFakeCall[] = [];
let state = defaults();

export const passkey: Passkey = {
  isSupported: () => state.supported,
  prepare: () => Promise.resolve(),
  looksQuietly: () => state.looksQuietly,
  make: ({ challenge }, username) => {
    calls.push({ op: 'make', challenge, username });
    return Promise.resolve(state.made);
  },
  touch: ({ challenge, passkeys }, { quietly = false } = {}) => {
    calls.push({ op: 'touch', challenge, quietly, passkeys: passkeys.map(({ id }) => id) });
    return Promise.resolve(state.touched.shift() ?? TOUCHED);
  },
  forget: (_rpId, id) => {
    calls.push({ op: 'forget', id });
  },
  nameIs: ({ userHandle }, username) => {
    calls.push({ op: 'nameIs', userHandle, username });
  },
};

export const passkeyFake = {
  calls: calls as readonly PasskeyFakeCall[],
  /** A browser with passkeys. */
  support: ({ looksQuietly = false }: { looksQuietly?: boolean } = {}): void => {
    state.supported = true;
    state.looksQuietly = looksQuietly;
  },
  scriptMade: (made: MadePasskey): void => {
    state.made = made;
  },
  /** The answers of the next touches, in their order; after them a touch succeeds. */
  scriptTouches: (...touched: TouchedPasskey[]): void => {
    state.touched = touched;
  },
  reset: (): void => {
    calls.length = 0;
    state = defaults();
  },
};
