import { BRAND, PASSKEY_ALGORITHMS } from '@citizenrun/shared';

import type { MadePasskey, Passkey, PasskeyRequest, TouchedPasskey } from './types';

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

async function make(request: PasskeyRequest, username: string | null): Promise<MadePasskey> {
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
        // Asks only whether this passkey could give a secret; none is made.
        extensions: { prf: {} },
      },
    });
  } catch (error) {
    if (nameOf(error) === 'InvalidStateError') return { kind: 'here' };
    return { kind: isClosed(error) ? 'closed' : 'failed' };
  }
  if (!(made instanceof PublicKeyCredential)) return { kind: 'failed' };
  const response = made.response as AuthenticatorAttestationResponse; // what create() answers with
  // Named member by member: what an extension answered never leaves this function (D-1232).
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

async function touch(
  request: PasskeyRequest,
  { quietly = false }: { quietly?: boolean } = {},
): Promise<TouchedPasskey> {
  const { challenge, rpId, passkeys } = request;
  if (!supported()) return { kind: 'failed' };
  const options: QuietRequest = {
    publicKey: {
      challenge: fromBase64Url(challenge),
      rpId,
      userVerification: 'required',
      ...(passkeys.length === 0 ? {} : { allowCredentials: known(passkeys) }),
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
  if (!(touched instanceof PublicKeyCredential)) return { kind: quietly ? 'closed' : 'failed' };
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
