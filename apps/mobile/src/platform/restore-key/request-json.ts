// The WebAuthn options of PM-restore-key. They go into the person's device backup, so they hold no
// email address, handle or account id.

const USER_NAME = 'account';

/** The JSON of PublicKeyCredentialCreationOptions. `userId` is 32 random bytes in base64url. */
export function creationRequestJson(options: {
  challenge: string;
  rpId: string;
  rpName: string;
  userId: string;
}): string {
  return JSON.stringify({
    challenge: options.challenge,
    rp: { id: options.rpId, name: options.rpName },
    user: { id: options.userId, name: USER_NAME, displayName: USER_NAME },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }], // ES256
    attestation: 'none',
    authenticatorSelection: {
      requireResidentKey: true,
      residentKey: 'required',
      userVerification: 'discouraged',
    },
  });
}

/** The JSON of PublicKeyCredentialRequestOptions. */
export function assertionRequestJson(options: { challenge: string; rpId: string }): string {
  return JSON.stringify({
    challenge: options.challenge,
    rpId: options.rpId,
    allowCredentials: [],
    userVerification: 'discouraged',
  });
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Unpadded base64url. */
export function toBase64Url(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const chunk = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const digits = Math.min(bytes.length - i, 3) + 1;
    for (let digit = 0; digit < digits; digit += 1) {
      text += ALPHABET.charAt((chunk >> (18 - 6 * digit)) & 63);
    }
  }
  return text;
}
