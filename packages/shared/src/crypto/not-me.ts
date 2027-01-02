// The link "This wasn't me" in the email about a new way in (D-1251). Its secret is made from the key
// ring and what the link is about, so nothing stores it; only the id of a link that was used is kept.
import { sha256Hex } from './hashes.ts';
import type { KeyRing } from './keys.ts';
import { signToken, verifyToken } from './tokens.ts';

/** The page of the link; the secret stands after its `#`, which no browser sends anywhere. */
export const NOT_ME_PATH = '/not-me';

/** How long the link works: the seven days of the new way, and one more. */
export const NOT_ME_TTL_SECONDS = 8 * 24 * 60 * 60;

const REF_LENGTH = 32;
const MS_PER_SECOND = 1000;
const HEX = /^[0-9a-f]{32}$/;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const refOf = (text: string): string => sha256Hex(text).slice(0, REF_LENGTH);

/** How a link names a way in: the id of a passkey, or the provider. */
export const wayRef = (way: string): string => refOf(`way:${way}`);

/** How a link names the address its email went to. */
export const addressRef = (address: string): string => refOf(`address:${address.toLowerCase()}`);

/** What a link is about. `id` is the same for every email about one way, and no secret. */
export type NotMeLink = { id: string; userId: string; way: string; address: string };

/**
 * The secret of the link about `way`, which the account has since `addedAt`. Made again for a second try
 * of the same email it is another text about the same thing, and the first one still works.
 */
export function signNotMe(
  ring: KeyRing,
  input: { userId: string; way: string; address: string; addedAt: Date },
  now: Date,
): string {
  const data = {
    u: input.userId,
    w: wayRef(input.way),
    a: addressRef(input.address),
    c: Math.floor(input.addedAt.getTime() / MS_PER_SECOND),
  };
  return signToken(ring, 'not_me', data, NOT_ME_TTL_SECONDS, now);
}

/** What a valid link is about, or null. */
export function readNotMe(ring: KeyRing, token: string, now: Date): NotMeLink | null {
  const data = verifyToken(ring, 'not_me', token, now);
  const userId = data?.['u'];
  const way = data?.['w'];
  const address = data?.['a'];
  const addedAt = data?.['c'];
  if (
    typeof userId !== 'string' ||
    !UUID.test(userId) ||
    typeof way !== 'string' ||
    !HEX.test(way) ||
    typeof address !== 'string' ||
    !HEX.test(address) ||
    typeof addedAt !== 'number'
  ) {
    return null;
  }
  return {
    id: sha256Hex(`not-me:${userId}:${way}:${address}:${String(addedAt)}`),
    userId,
    way,
    address,
  };
}
