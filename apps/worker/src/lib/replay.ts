import { ReplayKindSchema, SuspendedReasonSchema } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import { z } from 'zod';
import { putObject } from './bucket-ops.ts';
import type { Bucket } from './storage.ts';

// The keyed hash of a user id (A13): HMAC-SHA-256 as lower-case hex. The id never appears in clear.
const UserHash = z.string().regex(/^[0-9a-f]{64}$/);

/** One account deletion in the replay log (OPS-replay-log). `at` is an ISO instant in UTC. */
export const DeletionReplayEntrySchema = z
  .object({
    v: z.literal(1),
    kind: z.literal('account_deleted'),
    userHash: UserHash,
    at: z.iso.datetime(),
  })
  .strict();

/** One moderation change in the replay log (OPS-replay-log). `at` is an ISO instant in UTC. */
export const ModerationReplayEntrySchema = z
  .object({
    v: z.literal(1),
    kind: ReplayKindSchema,
    targetType: z.enum(['post', 'comment', 'message', 'user', 'room_message', 'room']),
    targetId: z.uuid().nullable(),
    userHash: UserHash.nullable(),
    reason: SuspendedReasonSchema.nullable(),
    at: z.iso.datetime(),
    // Only on the suspension of an account found to be under 13; every other entry leaves it out.
    under13: z.literal(true).optional(),
    // Only on a late ban, which suspends whatever its reason and starts no deletion.
    lateBan: z.literal(true).optional(),
    // Only on a sanction in a room and on the lifting of one; the person is `userHash`.
    sanction: z
      .object({
        roomId: z.uuid(),
        kind: z.enum(['ban', 'read_only']),
        until: z.iso.datetime().nullable(),
        reason: z.string().regex(/^[a-z_]{1,40}$/),
      })
      .strict()
      .optional(),
    // Only on the state an admin gave a room.
    roomState: z.enum(['open', 'read_only', 'archived', 'hidden']).optional(),
  })
  .strict();

/** One session that ended before its time (D-1200): the hash of its token, and nothing about whose it was. */
export const SessionReplayEntrySchema = z
  .object({
    v: z.literal(1),
    kind: z.literal('session_ended'),
    tokenHash: z.string().regex(/^[0-9a-f]{64}$/),
    // Whether the person asked for the end: only then may a device be told that it was closed.
    isClosed: z.boolean(),
    // Why, where its device is told (D-1264): with a way to sign in that was taken off its chats stay.
    reason: z.literal('way_in_removed').optional(),
    at: z.iso.datetime(),
  })
  .strict();

/** One signed entry of a list of devices (D-1200), sealed: it names the account and its devices. */
export const DeviceListReplayEntrySchema = z
  .object({
    v: z.literal(1),
    kind: z.literal('device_list'),
    sealed: z.base64().min(1),
    at: z.iso.datetime(),
  })
  .strict();

/** What a sealed entry of a list is bound to. */
export const DEVICE_LIST_SEAL = 'device_list';

/** What is sealed: which entry it is, and the bytes that were signed. */
export const DeviceListSealedSchema = z
  .object({
    accountId: z.uuid(),
    identity: z.string().regex(/^[0-9a-f]{96}$/),
    number: z.int32().min(1),
    entry: z.base64().min(1),
  })
  .strict();

/** Stores of browsers that were set aside, or given back (D-1265), all at once (D-1232), sealed: it names the account. */
export const StoresReplayEntrySchema = z
  .object({
    v: z.literal(1),
    kind: z.enum(['stores_aside', 'stores_back']),
    sealed: z.base64().min(1),
    at: z.iso.datetime(),
  })
  .strict();

/** What is sealed of stores that were set aside. An entry of stores is bound to its kind. */
export const StoresAsideSealedSchema = z
  .object({
    accountId: z.uuid(),
    stores: z.array(z.uuid()).min(1),
    identity: z
      .string()
      .regex(/^[0-9a-f]{96}$/)
      .nullable(),
    cause: z.literal('fresh_start').optional(),
  })
  .strict();

/** What is sealed of stores that were given back. */
export const StoresBackSealedSchema = z
  .object({ accountId: z.uuid(), stores: z.array(z.uuid()).min(1) })
  .strict();

export type DeletionReplayEntry = z.infer<typeof DeletionReplayEntrySchema>;
export type ModerationReplayEntry = z.infer<typeof ModerationReplayEntrySchema>;
export type SessionReplayEntry = z.infer<typeof SessionReplayEntrySchema>;
export type DeviceListReplayEntry = z.infer<typeof DeviceListReplayEntrySchema>;
export type StoresReplayEntry = z.infer<typeof StoresReplayEntrySchema>;

/** The replay prefixes; nothing else writes under `replay/`. */
export type ReplayPrefix =
  'replay/deletions' | 'replay/moderation' | 'replay/sessions' | 'replay/devices' | 'replay/stores';

/** An entry or job id that does not fit its prefix's shape; no value of it is in the message. */
export class InvalidReplayEntryError extends Error {
  override readonly name = 'InvalidReplayEntryError';

  constructor() {
    super('The replay entry does not fit its prefix.');
  }
}

const JobIdSchema = z.uuid();

// The object body with the keys in the shape's order, so a retry writes the same bytes.
function bodyOf(prefix: ReplayPrefix, entry: unknown): { at: string; json: string } | null {
  if (prefix === 'replay/deletions') {
    const parsed = DeletionReplayEntrySchema.safeParse(entry);
    if (!parsed.success) {
      return null;
    }
    const { v, kind, userHash, at } = parsed.data;
    return { at, json: JSON.stringify({ v, kind, userHash, at }) };
  }
  if (prefix === 'replay/sessions') {
    const parsed = SessionReplayEntrySchema.safeParse(entry);
    if (!parsed.success) {
      return null;
    }
    const { v, kind, tokenHash, isClosed, reason, at } = parsed.data;
    return { at, json: JSON.stringify({ v, kind, tokenHash, isClosed, reason, at }) };
  }
  if (prefix === 'replay/devices' || prefix === 'replay/stores') {
    const shape =
      prefix === 'replay/devices' ? DeviceListReplayEntrySchema : StoresReplayEntrySchema;
    const parsed = shape.safeParse(entry);
    if (!parsed.success) {
      return null;
    }
    const { v, kind, sealed, at } = parsed.data;
    return { at, json: JSON.stringify({ v, kind, sealed, at }) };
  }
  const parsed = ModerationReplayEntrySchema.safeParse(entry);
  if (!parsed.success) {
    return null;
  }
  const { v, kind, targetType, targetId, userHash, reason, at, under13, lateBan } = parsed.data;
  const { sanction, roomState } = parsed.data;
  return {
    at,
    // An absent field writes no key.
    json: JSON.stringify({
      v,
      kind,
      targetType,
      targetId,
      userHash,
      reason,
      at,
      under13,
      lateBan,
      sanction:
        sanction === undefined
          ? undefined
          : {
              roomId: sanction.roomId,
              kind: sanction.kind,
              until: sanction.until,
              reason: sanction.reason,
            },
      roomState,
    }),
  };
}

/**
 * Validates the entry against its prefix's shape and the job id as a uuid, throwing
 * InvalidReplayEntryError before any bucket call when either fails, then writes
 * `<prefix>/<UTC date of entry.at>/<jobId>.json` as JSON. A retry writes the same key and bytes, but for
 * a sealed entry, which is sealed anew.
 * Logs `replay.written` with the prefix only, when `log` is given.
 */
export async function writeReplayEntry(
  backups: Bucket,
  prefix: ReplayPrefix,
  jobId: string,
  entry:
    | DeletionReplayEntry
    | ModerationReplayEntry
    | SessionReplayEntry
    | DeviceListReplayEntry
    | StoresReplayEntry,
  log?: Logger,
): Promise<void> {
  const id = JobIdSchema.safeParse(jobId);
  const body = bodyOf(prefix, entry);
  if (!id.success || body === null) {
    throw new InvalidReplayEntryError();
  }
  const key = `${prefix}/${body.at.slice(0, 10)}/${id.data}.json`;
  await putObject(backups, key, new TextEncoder().encode(body.json), {
    contentType: 'application/json',
  });
  log?.info('replay.written', { prefix });
}
