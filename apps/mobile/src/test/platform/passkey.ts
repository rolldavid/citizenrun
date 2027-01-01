import { ChatsSecret } from '@/platform/passkey/chats-secret';
import type { PasskeySecret } from '@/platform/passkey/chats-secret';
import type { MadePasskey, Passkey, TouchedPasskey } from '@/platform/passkey/types';

export type PasskeyFakeCall =
  | { op: 'make'; challenge: string; username: string | null; forChats?: true }
  | { op: 'touch'; challenge: string; quietly: boolean; passkeys: string[]; forChats?: true }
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
  /** What each touch for the private chats gives in turn; after them one that is made up. */
  secrets: (PasskeySecret | null)[];
  madeSecret: PasskeySecret | null;
};

/** A phone app, or a browser without passkeys, until a test says otherwise. */
const defaults = (): State => ({
  supported: false,
  looksQuietly: false,
  made: MADE,
  touched: [],
  secrets: [],
  madeSecret: null,
});

const calls: PasskeyFakeCall[] = [];
let state = defaults();

/** A new one each time, for whoever takes it wipes it. */
export const aSecret = (): PasskeySecret => ({
  type: 'prf',
  credential: TOUCHED.credential.id,
  output: new Uint8Array(32).fill(7),
});
const held = (secret: PasskeySecret | null): ChatsSecret | null =>
  secret === null ? null : new ChatsSecret(secret);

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
  makeForChats: ({ challenge }, username) => {
    calls.push({ op: 'make', challenge, username, forChats: true });
    const { made, madeSecret } = state;
    return Promise.resolve(made.kind === 'made' ? { ...made, secret: held(madeSecret) } : made);
  },
  touchForChats: ({ challenge, passkeys }, { quietly = false } = {}) => {
    const ids = passkeys.map(({ id }) => id);
    calls.push({ op: 'touch', challenge, quietly, passkeys: ids, forChats: true });
    const touched = state.touched.shift() ?? TOUCHED;
    if (touched.kind !== 'touched') return Promise.resolve(touched);
    const secret = state.secrets.length === 0 ? aSecret() : (state.secrets.shift() ?? null);
    return Promise.resolve({ ...touched, secret: held(secret) });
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
  /** What the next touches for the private chats give, null for nothing, and what a new passkey gives. */
  scriptSecrets: (...secrets: (PasskeySecret | null)[]): void => {
    state.secrets = secrets;
  },
  scriptMadeSecret: (secret: PasskeySecret): void => {
    state.madeSecret = secret;
  },
  reset: (): void => {
    calls.length = 0;
    state = defaults();
  },
};
