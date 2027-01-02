import type { PasskeySecret } from '@citizenrun/messaging/protected';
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

// Passkeys of the phone apps. The encryption's module opens the system's windows: where it is for
// the private chats it asks for their secret as well, keeps the bytes, and gives a name for them. They
// never come through here.

/** `answer` is what the passkey says for signing in, as JSON. */
type Given = { answer: string; secret: PasskeySecret | null };

/**
 * The two windows of the module. `options` is the request as JSON, without what is asked for the chats. Only
 * with `isForChats` a secret is made.
 */
export type PhoneWindows = {
  askPasskey: (options: string, isForChats: boolean) => Promise<Given>;
  makePasskey: (
    options: string,
    isForChats: boolean,
  ) => Promise<Given & { canGiveSecret: boolean }>;
  /** Wipes the secret of that name. One that is gone is no error. */
  forgetPasskey: (id: string) => Promise<void>;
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

const Where = z.object({ authenticatorAttachment: z.unknown() });

const known = (passkeys: PasskeyRequest['passkeys']): object[] =>
  passkeys.map(({ id, transports }) => ({ type: 'public-key', id, transports }));

/** Only the code is read. Nothing of an error goes on from here. */
function codeOf(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
}

/** Whether the passkey may be on another device: the system does not say that it is on this one. */
function isFromElsewhere(answer: string): boolean {
  try {
    return Where.parse(JSON.parse(answer)).authenticatorAttachment !== 'platform';
  } catch {
    return true;
  }
}

function secretOf(windows: PhoneWindows, { answer, secret }: Given): ChatsSecret | null {
  // The module of a phone only ever names them.
  if (secret?.type !== 'asked') return null;
  const { id } = secret;
  const forget = (): void => {
    // Where it fails the module wipes it after its two minutes.
    windows.forgetPasskey(id).catch(() => undefined);
  };
  return new ChatsSecret({ type: 'asked', id }, forget, isFromElsewhere(answer));
}

async function makeWith(
  windows: PhoneWindows | null,
  { challenge, rpId, userHandle, passkeys }: PasskeyRequest,
  username: string | null,
  isForChats: boolean,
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
  let secret: ChatsSecret | null = null;
  try {
    const given = await windows.makePasskey(JSON.stringify(options), isForChats);
    secret = secretOf(windows, given);
    const credential = Made.parse(JSON.parse(given.answer));
    // False also where the system says nothing, so it is no answer yet.
    return { kind: 'made', credential, givesSecret: given.canGiveSecret || null, secret };
  } catch (error) {
    secret?.drop();
    const code = codeOf(error);
    if (code === 'passkey_exists') return { kind: 'here' };
    return { kind: code === 'passkey_cancelled' ? 'closed' : 'failed' };
  }
}

async function touchWith(
  windows: PhoneWindows | null,
  { challenge, rpId, passkeys }: PasskeyRequest,
  quietly: boolean,
  isForChats: boolean,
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
  let secret: ChatsSecret | null = null;
  try {
    const given = await windows.askPasskey(JSON.stringify(options), isForChats);
    secret = secretOf(windows, given);
    const credential = Touched.parse(JSON.parse(given.answer));
    return { kind: 'touched', credential, secret };
  } catch (error) {
    secret?.drop();
    return { kind: codeOf(error) === 'passkey_cancelled' ? 'closed' : 'failed' };
  }
}

/** None was asked for. Should there be one, it goes at once. */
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
    make: async (request, username) =>
      withoutSecret(await makeWith(windows, request, username, false)),
    touch: async (request, { quietly = false } = {}) =>
      withoutSecret(await touchWith(windows, request, quietly, false)),
    makeForChats: (request, username) => makeWith(windows, request, username, true),
    touchForChats: (request, { quietly = false } = {}) =>
      touchWith(windows, request, quietly, true),
    forget: () => undefined,
    nameIs: () => undefined,
  };
}
