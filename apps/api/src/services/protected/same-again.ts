import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Tx } from '@citizenrun/db';
import { PACKAGE_ANSWER_KEPT_MINUTES } from '@citizenrun/shared';
import { keyedHash } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { sql } from 'drizzle-orm';
import type { ProtectedClaimBody, ProtectedClaimed } from './wire.ts';

type Packages = ProtectedClaimed['packages'];

// The same request for keys once more, because its answer was lost on the way: for some minutes it gets
// the same answer, and nothing is counted or taken again. What is kept for that is a mark that only the
// device that asked can name again, and the answer locked with the id of the request, which is not kept.

const IV_BYTES = 12;
const TAG_BYTES = 16;
/** Answers whose time is over that one request takes away. The hourly clean-up takes the others. */
const OVER_AT_ONCE = 20;

const keyOf = (request: string): Buffer =>
  createHash('sha256').update(`chat-key-claim:${request}`, 'utf8').digest();

function lock(request: string, answer: Packages): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', keyOf(request), iv);
  const sealed = [cipher.update(JSON.stringify(answer), 'utf8'), cipher.final()];
  return Buffer.concat([iv, cipher.getAuthTag(), ...sealed]);
}

function unlock(request: string, kept: Uint8Array): Packages {
  const bytes = Buffer.from(kept);
  const [tagAt, textAt] = [IV_BYTES, IV_BYTES + TAG_BYTES];
  const decipher = createDecipheriv('aes-256-gcm', keyOf(request), bytes.subarray(0, tagAt));
  decipher.setAuthTag(bytes.subarray(tagAt, textAt));
  const text = Buffer.concat([decipher.update(bytes.subarray(textAt)), decipher.final()]);
  return JSON.parse(text.toString('utf8')) as Packages; // what `lock` was given
}

/**
 * Answers a request, or gives the answer it had. The same one is the same device with the same id, for the
 * same chat and the same devices in any order; anything else is a new one. Two that come at once wait for
 * each other. `answer` throws to refuse, and then nothing is kept. Nor is one that is not `isKept`: the same
 * request looks anew then.
 */
export async function onceFor(
  tx: Tx,
  keyRing: KeyRing,
  asked: { deviceId: string; body: ProtectedClaimBody; now: Date },
  { answer, isKept }: { answer: () => Promise<Packages>; isKept: (given: Packages) => boolean },
): Promise<Packages> {
  const { deviceId, body, now } = asked;
  const { request, chat } = body;
  if (request === undefined) {
    return answer();
  }
  const wanted = body.devices.map(({ account, device }) => `${account} ${device}`).sort();
  const text = JSON.stringify(['chat-key-claim', deviceId, request, chat, wanted]);
  const mark = keyedHash(keyRing, { kind: 'order', text });
  const at = sql`${now.toISOString()}::timestamptz`;
  const over = sql`${at} - make_interval(mins => ${PACKAGE_ANSWER_KEPT_MINUTES})`;
  // index: chat_key_claims_age
  await tx.execute<never>(
    sql`delete from chat_key_claims where mark in (
          select mark from chat_key_claims where created_at <= ${over} and mark <> ${mark}
          order by created_at limit ${OVER_AT_ONCE} for update skip locked)`,
  );
  // index: chat_key_claims_pkey
  const [first] = await tx.execute<{ mark: string }>(
    sql`insert into chat_key_claims as kept (mark, answer, created_at) values (${mark}, '', ${at})
        on conflict (mark) do update set created_at = excluded.created_at
          where kept.created_at <= ${over}
        returning mark`,
    'objects',
  );
  if (first === undefined) {
    // index: chat_key_claims_pkey
    const [kept] = await tx.execute<{ answer: Uint8Array }>(
      sql`select answer from chat_key_claims where mark = ${mark}`,
      'objects',
    );
    if (kept !== undefined) {
      return unlock(request, kept.answer);
    }
    // Taken away in this moment, so its time is over.
    return answer();
  }
  const given = await answer();
  if (!isKept(given)) {
    // index: chat_key_claims_pkey
    await tx.execute<never>(sql`delete from chat_key_claims where mark = ${mark}`);
    return given;
  }
  // index: chat_key_claims_pkey
  await tx.execute<never>(
    sql`update chat_key_claims set answer = ${lock(request, given)} where mark = ${mark}`,
  );
  return given;
}
