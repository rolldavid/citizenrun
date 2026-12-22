import { randomInt } from 'node:crypto';

// The code a claimant puts in the subject of their email to the claims inbox (D-798). Not a
// secret, but shown only to the claimant and an admin.

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const GROUP = 4;

function group(): string {
  let out = '';
  for (let index = 0; index < GROUP; index += 1) {
    out += ALPHABET.charAt(randomInt(ALPHABET.length));
  }
  return out;
}

/** A new claim code: 8 characters of an alphabet with no 0, 1, I or O, as two groups of four joined by `-`. */
export function newClaimCode(): string {
  return `${group()}-${group()}`;
}
