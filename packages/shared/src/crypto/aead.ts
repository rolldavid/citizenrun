// L-keys: AES-256-GCM under a derived key (CTL-07).
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { DerivedKey, KeyLabel, KeyRing } from './keys.ts';

// Layout: 0x01 || kid (4 bytes) || IV (12 bytes) || ciphertext || tag (16 bytes) (CTL-07).
const VERSION = 0x01;
const KID_BYTES = 4;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = 1 + KID_BYTES + IV_BYTES;

/** The bytes under the current key of this label, bound to `context`. */
export function sealBytes(
  ring: KeyRing,
  label: KeyLabel,
  bytes: Uint8Array,
  context: string,
): Uint8Array {
  const key = ring.current[label];
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key.bytes, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(context, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
  const tag = cipher.getAuthTag();
  return new Uint8Array(
    Buffer.concat([Buffer.from([VERSION]), Buffer.from(key.kid, 'hex'), iv, ciphertext, tag]),
  );
}

function keyOfKid(ring: KeyRing, label: KeyLabel, kid: string): DerivedKey | null {
  if (ring.current[label].kid === kid) {
    return ring.current[label];
  }
  if (ring.previous !== null && ring.previous[label].kid === kid) {
    return ring.previous[label];
  }
  return null;
}

/** What was sealed, under the current or the previous key as its kid says; null when it does not open. */
export function openBytes(
  ring: KeyRing,
  label: KeyLabel,
  blob: Uint8Array,
  context: string,
): Uint8Array | null {
  if (blob.length < HEADER_BYTES + TAG_BYTES || blob[0] !== VERSION) {
    return null;
  }
  const bytes = Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength);
  const key = keyOfKid(ring, label, bytes.subarray(1, 1 + KID_BYTES).toString('hex'));
  if (key === null) {
    return null;
  }
  const iv = bytes.subarray(1 + KID_BYTES, HEADER_BYTES);
  const ciphertext = bytes.subarray(HEADER_BYTES, bytes.length - TAG_BYTES);
  const tag = bytes.subarray(bytes.length - TAG_BYTES);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key.bytes, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(context, 'utf8'));
    decipher.setAuthTag(tag);
    return new Uint8Array(Buffer.concat([decipher.update(ciphertext), decipher.final()]));
  } catch {
    return null;
  }
}
