// L-keys: the stored form of an Apple refresh token (CTL-07, D-242, D-244).
import { openBytes, sealBytes } from './aead.ts';
import type { KeyRing } from './keys.ts';

const LABEL = 'refresh-token-enc';

/** A refresh-token blob that cannot be read. Its message is fixed and holds no value. */
export class RefreshTokenDecryptError extends Error {
  override readonly name = 'RefreshTokenDecryptError';

  constructor() {
    super('The refresh token could not be decrypted');
  }
}

// Binds the ciphertext to its identity (CTL-07).
const contextOf = (subject: string): string => `apple:${subject}`;

/** AES-256-GCM of `token` under the current `refresh-token-enc` key, bound to the Apple `subject`. */
export function encryptRefreshToken(ring: KeyRing, token: string, subject: string): Uint8Array {
  return sealBytes(ring, LABEL, new TextEncoder().encode(token), contextOf(subject));
}

/**
 * The refresh token in `blob`, under the current or the previous key as its kid says. Throws
 * `RefreshTokenDecryptError` on a wrong version, an unknown kid, a short blob or a failed tag.
 */
export function decryptRefreshToken(ring: KeyRing, blob: Uint8Array, subject: string): string {
  const token = openBytes(ring, LABEL, blob, contextOf(subject));
  if (token === null) {
    throw new RefreshTokenDecryptError();
  }
  return Buffer.from(token).toString('utf8');
}
