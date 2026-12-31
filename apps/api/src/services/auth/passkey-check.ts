import { verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import type { AuthenticatorTransport } from '@simplewebauthn/server';
import {
  decodeAttestationObject,
  decodeClientDataJSON,
  decodeCredentialPublicKey,
  isoBase64URL,
  isoCBOR,
  cose,
} from '@simplewebauthn/server/helpers';
import { ApiError, PASSKEY_ALGORITHMS } from '@citizenrun/shared';
import type { PasskeyAssertion, PasskeyRegistration } from '@citizenrun/shared';
import type { ApiEnv } from '../../env.ts';

/** The address passkeys belong to and the one page origin they may be used from (D-1231). */
export function passkeySite(env: Pick<ApiEnv, 'PUBLIC_URL'>): { rpId: string; origin: string } {
  const url = new URL(env.PUBLIC_URL);
  return { rpId: url.hostname, origin: url.origin };
}

/** What is stored of a passkey that was just made. */
export type NewPasskey = {
  credentialId: string;
  publicKey: Uint8Array;
  algorithm: number;
  counter: number;
  transports: string[];
  backupEligible: boolean;
  backedUp: boolean;
  aaguid: string | null;
};

const NO_AAGUID = '00000000-0000-0000-0000-000000000000';

// Anything the library throws means that the passkey cannot be used. Its messages repeat the signed
// values, so none of them is kept or logged.
async function checked<T>(check: () => T | Promise<T>): Promise<T> {
  try {
    return await check();
  } catch {
    throw new ApiError('identity_token_invalid');
  }
}

// An answer to another challenge is out of time, not a bad passkey.
async function requireChallenge(clientDataJSON: string, challenge: string): Promise<void> {
  const data = await checked(() => decodeClientDataJSON(clientDataJSON));
  if (data.challenge !== challenge) {
    throw new ApiError('nonce_invalid');
  }
}

/**
 * The same object without what the maker says of itself. None was asked for and none is kept, some
 * password managers send one all the same, and checking one would fetch addresses it names.
 */
function withoutAttestation(attestationObject: string): string {
  const attestation = decodeAttestationObject(isoBase64URL.toBuffer(attestationObject));
  const bare = isoCBOR.encode(
    new Map<string, string | Uint8Array | Map<string, never>>([
      ['fmt', 'none'],
      ['attStmt', new Map<string, never>()],
      ['authData', attestation.get('authData')],
    ]),
  );
  return isoBase64URL.fromBuffer(bare);
}

function algorithmOf(publicKey: Uint8Array): number {
  const algorithm = decodeCredentialPublicKey(new Uint8Array(publicKey)).get(cose.COSEKEYS.alg);
  if (typeof algorithm !== 'number') {
    throw new Error('The key names no algorithm.');
  }
  return algorithm;
}

/**
 * Checks a passkey that was just made: over this challenge, for our address, from our page, with a
 * checked touch and one of our algorithms. Throws `nonce_invalid` or `identity_token_invalid`.
 */
export async function checkRegistration(
  env: Pick<ApiEnv, 'PUBLIC_URL'>,
  credential: PasskeyRegistration,
  challenge: string,
): Promise<NewPasskey> {
  const { id, type, response } = credential;
  await requireChallenge(response.clientDataJSON, challenge);
  const { rpId, origin } = passkeySite(env);
  return checked(async () => {
    const result = await verifyRegistrationResponse({
      response: {
        id,
        rawId: id,
        type,
        response: {
          clientDataJSON: response.clientDataJSON,
          attestationObject: withoutAttestation(response.attestationObject),
        },
        clientExtensionResults: {},
      },
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpId,
      requireUserVerification: true,
      supportedAlgorithmIDs: [...PASSKEY_ALGORITHMS],
    });
    if (!result.verified || result.registrationInfo.credential.id !== id) {
      throw new Error('The passkey does not hold.');
    }
    const { credential: made, credentialDeviceType, credentialBackedUp } = result.registrationInfo;
    const { aaguid } = result.registrationInfo;
    return {
      credentialId: id,
      publicKey: made.publicKey,
      algorithm: algorithmOf(made.publicKey),
      counter: made.counter,
      transports: response.transports,
      backupEligible: credentialDeviceType === 'multiDevice',
      backedUp: credentialBackedUp,
      aaguid: aaguid === NO_AAGUID ? null : aaguid,
    };
  });
}

/**
 * Checks the touch of a stored passkey, with a checked touch, and returns its new counter and whether
 * it is backed up now. Throws `nonce_invalid` or `identity_token_invalid`.
 */
export async function checkAssertion(
  env: Pick<ApiEnv, 'PUBLIC_URL'>,
  credential: PasskeyAssertion,
  challenge: string,
  stored: {
    publicKey: Uint8Array;
    counter: number;
    transports: readonly string[];
    userHandle: Uint8Array;
  },
): Promise<{ counter: number; backedUp: boolean }> {
  const { id, type, response } = credential;
  await requireChallenge(response.clientDataJSON, challenge);
  const { rpId, origin } = passkeySite(env);
  const { userHandle, ...signed } = response;
  return checked(async () => {
    if (
      userHandle !== null &&
      userHandle !== Buffer.from(stored.userHandle).toString('base64url')
    ) {
      throw new Error('The passkey names another account.');
    }
    const { verified, authenticationInfo } = await verifyAuthenticationResponse({
      response: { id, rawId: id, type, response: signed, clientExtensionResults: {} },
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpId,
      credential: {
        id,
        publicKey: new Uint8Array(stored.publicKey),
        counter: stored.counter,
        transports: [...stored.transports] as AuthenticatorTransport[],
      },
      requireUserVerification: true,
    });
    if (!verified) {
      throw new Error('The signature does not hold.');
    }
    return {
      counter: authenticationInfo.newCounter,
      backedUp: authenticationInfo.credentialBackedUp,
    };
  });
}
