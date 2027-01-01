import { BRAND, PASSKEY_ALGORITHMS } from '@citizenrun/shared';

import { CHATS_INPUT, ChatsSecret } from './chats-secret';
import type {
  MadeForChats,
  MadePasskey,
  Passkey,
  PasskeyRequest,
  TouchedForChats,
  TouchedPasskey,
} from './types';

const SECRET_BYTES = 32;

/** The browser's request with the silent look some browsers have. */
type QuietRequest = CredentialRequestOptions & { uiMode?: 'immediate' };

let quiet = false;
let preparing: Promise<void> | null = null;

function toBase64Url(buffer: ArrayBuffer): string {
  let binary = '';
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function known(passkeys: PasskeyRequest['passkeys']): PublicKeyCredentialDescriptor[] {
  return passkeys.map(({ id, transports }) => ({
    type: 'public-key',
    id: fromBase64Url(id),
    transports: transports as AuthenticatorTransport[], // the browser passes over one it does not know
  }));
}

function nameOf(error: unknown): string {
  return error instanceof Error || error instanceof DOMException ? error.name : '';
}

/** Closed, timed out, or nothing found: the browser gives all of them this one name. */
function isClosed(error: unknown): boolean {
  const name = nameOf(error);
  return name === 'NotAllowedError' || name === 'AbortError';
}

function supported(): boolean {
  return (
    typeof window.PublicKeyCredential === 'function' &&
    typeof (navigator as { credentials?: CredentialsContainer }).credentials?.create === 'function'
  );
}

async function askCapabilities(): Promise<void> {
  try {
    const browser = PublicKeyCredential as {
      getClientCapabilities?: () => Promise<Record<string, boolean>>;
    };
    quiet = (await browser.getClientCapabilities?.())?.['immediateGet'] === true;
  } catch {
    // It does not say, so it is not asked for.
  }
}

const forChats = (): AuthenticationExtensionsClientInputs => ({
  prf: { eval: { first: new TextEncoder().encode(CHATS_INPUT) } },
});

/** Takes the secret out of what the browser answered, and wipes what is left of it there. */
function secretOf(credential: PublicKeyCredential): ChatsSecret | null {
  const first = credential.getClientExtensionResults().prf?.results?.first;
  if (first === undefined) return null;
  const given = ArrayBuffer.isView(first)
    ? new Uint8Array(first.buffer, first.byteOffset, first.byteLength)
    : new Uint8Array(first);
  const output = Uint8Array.from(given);
  given.fill(0);
  if (output.length !== SECRET_BYTES) return null;
  return new ChatsSecret({ type: 'prf', credential: credential.id, output });
}

type Refused = { kind: 'closed' | 'here' | 'failed' };

/** `extensions`: what it is asked for beside the passkey itself. */
async function create(
  request: PasskeyRequest,
  username: string | null,
  extensions: AuthenticationExtensionsClientInputs,
): Promise<PublicKeyCredential | Refused> {
  const { challenge, rpId, userHandle, passkeys } = request;
  if (!supported() || userHandle === null) return { kind: 'failed' };
  const name = username ?? BRAND.displayName;
  let made: Credential | null;
  try {
    made = await navigator.credentials.create({
      publicKey: {
        challenge: fromBase64Url(challenge),
        rp: { id: rpId, name: BRAND.displayName },
        user: { id: fromBase64Url(userHandle), name, displayName: name },
        pubKeyCredParams: PASSKEY_ALGORITHMS.map((alg) => ({ type: 'public-key', alg })),
        authenticatorSelection: {
          residentKey: 'required',
          requireResidentKey: true,
          userVerification: 'required',
        },
        attestation: 'none',
        excludeCredentials: known(passkeys),
        extensions,
      },
    });
  } catch (error) {
    if (nameOf(error) === 'InvalidStateError') return { kind: 'here' };
    return { kind: isClosed(error) ? 'closed' : 'failed' };
  }
  return made instanceof PublicKeyCredential ? made : { kind: 'failed' };
}

/** Named member by member: what an extension answered is no part of it (D-1232). */
function madeOf(made: PublicKeyCredential): Extract<MadePasskey, { kind: 'made' }> {
  const response = made.response as AuthenticatorAttestationResponse; // what create() answers with
  return {
    kind: 'made',
    credential: {
      id: made.id,
      type: 'public-key',
      response: {
        clientDataJSON: toBase64Url(response.clientDataJSON),
        attestationObject: toBase64Url(response.attestationObject),
        transports: transportsOf(response),
      },
    },
    givesSecret: made.getClientExtensionResults().prf?.enabled ?? null,
  };
}

function transportsOf(response: AuthenticatorAttestationResponse): string[] {
  const { getTransports } = response as { getTransports?: () => string[] };
  return getTransports === undefined ? [] : getTransports.call(response);
}

async function make(request: PasskeyRequest, username: string | null): Promise<MadePasskey> {
  // Asks only whether this passkey could give a secret; none is made.
  const made = await create(request, username, { prf: {} });
  return 'kind' in made ? made : madeOf(made);
}

async function makeForChats(
  request: PasskeyRequest,
  username: string | null,
): Promise<MadeForChats> {
  const made = await create(request, username, forChats());
  if ('kind' in made) return made;
  const secret = secretOf(made);
  const answer = madeOf(made);
  return { ...answer, givesSecret: secret === null ? answer.givesSecret : true, secret };
}

async function ask(
  request: PasskeyRequest,
  quietly: boolean,
  extensions?: AuthenticationExtensionsClientInputs,
): Promise<PublicKeyCredential | Exclude<TouchedPasskey, { kind: 'touched' }>> {
  const { challenge, rpId, passkeys } = request;
  if (!supported()) return { kind: 'failed' };
  const options: QuietRequest = {
    publicKey: {
      challenge: fromBase64Url(challenge),
      rpId,
      userVerification: 'required',
      ...(passkeys.length === 0 ? {} : { allowCredentials: known(passkeys) }),
      ...(extensions === undefined ? {} : { extensions }),
    },
    ...(quietly ? { uiMode: 'immediate' } : {}),
  };
  let touched: Credential | null;
  try {
    touched = await navigator.credentials.get(options);
  } catch (error) {
    // A quiet look that a browser refuses for any reason has found nothing.
    return { kind: quietly || isClosed(error) ? 'closed' : 'failed' };
  }
  if (touched instanceof PublicKeyCredential) return touched;
  return { kind: quietly ? 'closed' : 'failed' };
}

/** Named member by member, as above. */
function touchedOf(touched: PublicKeyCredential): Extract<TouchedPasskey, { kind: 'touched' }> {
  const response = touched.response as AuthenticatorAssertionResponse; // what get() answers with
  const { userHandle } = response;
  return {
    kind: 'touched',
    credential: {
      id: touched.id,
      type: 'public-key',
      response: {
        clientDataJSON: toBase64Url(response.clientDataJSON),
        authenticatorData: toBase64Url(response.authenticatorData),
        signature: toBase64Url(response.signature),
        userHandle: userHandle === null ? null : toBase64Url(userHandle),
      },
    },
  };
}

async function touch(
  request: PasskeyRequest,
  { quietly = false }: { quietly?: boolean } = {},
): Promise<TouchedPasskey> {
  const touched = await ask(request, quietly);
  return 'kind' in touched ? touched : touchedOf(touched);
}

async function touchForChats(
  request: PasskeyRequest,
  { quietly = false }: { quietly?: boolean } = {},
): Promise<TouchedForChats> {
  const touched = await ask(request, quietly, forChats());
  return 'kind' in touched ? touched : { ...touchedOf(touched), secret: secretOf(touched) };
}

/** Tells the password manager something, where the browser can; what it answers is nobody's concern. */
function signal(send: () => Promise<void> | undefined): void {
  try {
    void send()?.catch(() => undefined);
  } catch {
    // This browser cannot.
  }
}

export const passkey: Passkey = {
  isSupported: supported,
  prepare: () => {
    preparing ??= supported() ? askCapabilities() : Promise.resolve();
    return preparing;
  },
  looksQuietly: () => quiet,
  make,
  touch,
  makeForChats,
  touchForChats,
  forget: (rpId, id) => {
    signal(() => PublicKeyCredential.signalUnknownCredential({ rpId, credentialId: id }));
  },
  nameIs: ({ rpId, userHandle }, username) => {
    signal(() =>
      PublicKeyCredential.signalCurrentUserDetails({
        rpId,
        userId: userHandle,
        name: username,
        displayName: username,
      }),
    );
  },
};

export type * from './types';
