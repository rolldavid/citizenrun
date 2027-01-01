import { BRAND, PASSKEY_ALGORITHMS } from '@citizenrun/shared';
import type { PasskeyAssertion, PasskeyRegistration } from '@citizenrun/shared';
import { z } from 'zod';

import { ChatsSecret } from './chats-secret';
import type {
  MadeForChats,
  MadePasskey,
  Passkey,
  PasskeyRequest,
  TouchedForChats,
  TouchedPasskey,
} from './types';

// Passkeys of the phone apps. The encryption's module opens the system's windows: it asks for the secret of
// the private chats by itself, keeps the bytes, and gives a name for them. They never come through here.

/** `answer` is what the passkey says for signing in, as JSON. */
type Given = { answer: string; secret: { type: 'asked'; id: string } | null };

/** The two windows of the module. `options` is the request as JSON, without what is asked for the chats. */
export type PhoneWindows = {
  askPasskey: (options: string) => Promise<Given>;
  makePasskey: (options: string) => Promise<Given & { canGiveSecret: boolean }>;
};

const Shared = { id: z.string(), type: z.literal('public-key') };
// What is not named here is left behind, whatever the module says beside it.
const Touched = z.object({
  ...Shared,
  response: z.object({
    clientDataJSON: z.string(),
    authenticatorData: z.string(),
    signature: z.string(),
    userHandle: z
      .string()
      .nullish()
      .transform((handle) => handle ?? null),
  }),
}) satisfies z.ZodType<PasskeyAssertion>;
const Made = z.object({
  ...Shared,
  response: z.object({
    clientDataJSON: z.string(),
    attestationObject: z.string(),
    transports: z.array(z.string()).default([]), // one of the systems never says them
  }),
}) satisfies z.ZodType<PasskeyRegistration>;

const known = (passkeys: PasskeyRequest['passkeys']): object[] =>
  passkeys.map(({ id, transports }) => ({ type: 'public-key', id, transports }));

/** Only the code is read. Nothing of an error goes on from here. */
function codeOf(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
}

const secretOf = ({ secret }: Given): ChatsSecret | null =>
  secret === null ? null : new ChatsSecret({ type: 'asked', id: secret.id });

async function makeWith(
  windows: PhoneWindows | null,
  { challenge, rpId, userHandle, passkeys }: PasskeyRequest,
  username: string | null,
): Promise<MadeForChats> {
  if (windows === null || userHandle === null) return { kind: 'failed' };
  const name = username ?? BRAND.displayName;
  const options = {
    challenge,
    rp: { id: rpId, name: BRAND.displayName },
    user: { id: userHandle, name, displayName: name },
    pubKeyCredParams: PASSKEY_ALGORITHMS.map((alg) => ({ type: 'public-key', alg })),
    authenticatorSelection: {
      residentKey: 'required',
      requireResidentKey: true,
      userVerification: 'required',
    },
    attestation: 'none',
    excludeCredentials: known(passkeys),
  };
  try {
    const given = await windows.makePasskey(JSON.stringify(options));
    const credential = Made.parse(JSON.parse(given.answer));
    const secret = secretOf(given);
    // False also where the system says nothing, so it is no answer yet.
    return { kind: 'made', credential, givesSecret: given.canGiveSecret || null, secret };
  } catch (error) {
    const code = codeOf(error);
    if (code === 'passkey_exists') return { kind: 'here' };
    return { kind: code === 'passkey_cancelled' ? 'closed' : 'failed' };
  }
}

async function touchWith(
  windows: PhoneWindows | null,
  { challenge, rpId, passkeys }: PasskeyRequest,
  quietly: boolean,
): Promise<TouchedForChats> {
  // The system cannot look without opening its window.
  if (quietly) return { kind: 'closed' };
  if (windows === null) return { kind: 'failed' };
  const options = {
    challenge,
    rpId,
    userVerification: 'required',
    ...(passkeys.length === 0 ? {} : { allowCredentials: known(passkeys) }),
  };
  try {
    const given = await windows.askPasskey(JSON.stringify(options));
    const credential = Touched.parse(JSON.parse(given.answer));
    return { kind: 'touched', credential, secret: secretOf(given) };
  } catch (error) {
    return { kind: codeOf(error) === 'passkey_cancelled' ? 'closed' : 'failed' };
  }
}

/** The module keeps the bytes for two minutes at most, and nobody has a name for them any more. */
function withoutSecret(answer: MadeForChats): MadePasskey;
function withoutSecret(answer: TouchedForChats): TouchedPasskey;
function withoutSecret(answer: MadeForChats | TouchedForChats): MadePasskey | TouchedPasskey {
  if (!('secret' in answer)) return answer;
  const { secret, ...rest } = answer;
  secret?.drop();
  return rest;
}

/** `windows` is null where the app has no module for them: then it offers no passkeys. */
export function phonePasskey(windows: PhoneWindows | null): Passkey {
  return {
    isSupported: () => windows !== null,
    prepare: () => Promise.resolve(),
    looksQuietly: () => false,
    make: async (request, username) => withoutSecret(await makeWith(windows, request, username)),
    touch: async (request, { quietly = false } = {}) =>
      withoutSecret(await touchWith(windows, request, quietly)),
    makeForChats: (request, username) => makeWith(windows, request, username),
    touchForChats: (request, { quietly = false } = {}) => touchWith(windows, request, quietly),
    forget: () => undefined,
    nameIs: () => undefined,
  };
}
