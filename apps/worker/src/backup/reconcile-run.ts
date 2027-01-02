import type { LostEntry, Replayed } from '@citizenrun/messaging/server/protected';
import type { Logger } from '@citizenrun/shared';
import { keyedHashCandidates, openBytes } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import type { ComparedNames } from './reconcile-key-log.ts';
import { mediaTrashDatePrefix } from '../lib/media-delete.ts';
import {
  DEVICE_LIST_SEAL,
  DeletionReplayEntrySchema,
  DeviceListReplayEntrySchema,
  DeviceListSealedSchema,
  ModerationReplayEntrySchema,
  SessionReplayEntrySchema,
  StoresAsideSealedSchema,
  StoresBackSealedSchema,
  StoresReplayEntrySchema,
} from '../lib/replay.ts';
import type {
  DeletionReplayEntry,
  ModerationReplayEntry,
  SessionReplayEntry,
} from '../lib/replay.ts';
import { REPLAY_SHORT_KEEP_DAYS } from './prune.ts';

// OPS-restore-reconcile: the steps that bring a restored database level with the buckets and
// the replay log. Every write is behind `apply`; without it each step reads and decides the same
// way and changes nothing. Nothing logged or reported names a user, a post, a comment or a key.

export type ReconcileTarget = 'live' | 'scratch';
export type ReconcileOptions = {
  since: Date;
  target: ReconcileTarget;
  apply: boolean;
  /** Private chats may open although entries of the log are missing: the owner's word, never a default. */
  acceptMissing?: true;
};
export const RECONCILE_USAGE =
  'usage: reconcile.js --since <ISO instant> [--target live|scratch] [--apply] [--accept-missing]';
export const REPLAY_KEEP_DAYS = 35; // OPS-replay-log
export const NIL_ADMIN_ID = '00000000-0000-0000-0000-000000000000'; // PC-69

/** Users hashed per page of the users scan. */
export const USER_SCAN_PAGE = 1000;
/** post_media rows per page of the media scan. */
export const MEDIA_SCAN_PAGE = 500;
/** Object checks in flight at once. */
export const MEDIA_CHECK_CONCURRENCY = 16;

/** Replay objects read at once, where there may be many. */
const REPLAY_READ_CONCURRENCY = 16;
const DAY_MS = 24 * 60 * 60 * 1000;
const SINCE_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const SCRATCH_URL_PATTERN = /^postgres(ql)?:\/\/\S+$/;

type ArgsResult = { ok: true; options: ReconcileOptions } | { ok: false; message: string };

// Static messages: an argument is never echoed (it could be a pasted credential).
const MESSAGES = {
  unknown: 'An argument is not one this command takes.',
  repeated: 'A flag is given more than once.',
  missingValue: 'A flag is missing its value.',
  sinceRequired: 'The restore point (--since) is required.',
  sinceShape: 'The restore point is not an ISO 8601 instant with a zone.',
  sinceFuture: 'The restore point is in the future.',
  sinceOld: 'The restore point is older than the replay log keeps (35 days).',
  target: 'The target is live or scratch.',
} as const;

function fail(message: string): ArgsResult {
  return { ok: false, message };
}

/** Parses `--since <ISO> [--target live|scratch] [--apply] [--accept-missing]`; messages never echo an argument. */
export function parseReconcileArgs(argv: readonly string[], now: Date): ArgsResult {
  let since: string | null = null;
  let target: ReconcileTarget | null = null;
  let apply = false;
  let acceptMissing = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--apply') {
      if (apply) {
        return fail(MESSAGES.repeated);
      }
      apply = true;
    } else if (arg === '--accept-missing') {
      if (acceptMissing) {
        return fail(MESSAGES.repeated);
      }
      acceptMissing = true;
    } else if (arg === '--since' || arg === '--target') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        return fail(MESSAGES.missingValue);
      }
      index += 1;
      if (arg === '--since') {
        if (since !== null) {
          return fail(MESSAGES.repeated);
        }
        since = value;
      } else {
        if (target !== null) {
          return fail(MESSAGES.repeated);
        }
        if (value !== 'live' && value !== 'scratch') {
          return fail(MESSAGES.target);
        }
        target = value;
      }
    } else {
      return fail(MESSAGES.unknown);
    }
  }
  if (since === null) {
    return fail(MESSAGES.sinceRequired);
  }
  const at = Date.parse(since);
  if (!SINCE_PATTERN.test(since) || Number.isNaN(at)) {
    return fail(MESSAGES.sinceShape);
  }
  if (at > now.getTime()) {
    return fail(MESSAGES.sinceFuture);
  }
  if (at < now.getTime() - REPLAY_KEEP_DAYS * DAY_MS) {
    return fail(MESSAGES.sinceOld);
  }
  const accepted = acceptMissing ? ({ acceptMissing: true } as const) : {};
  return {
    ok: true,
    options: { since: new Date(at), target: target ?? 'live', apply, ...accepted },
  };
}

/** The first line of standard input, trimmed, when it is a postgres:// or postgresql:// URL; otherwise null. */
export function parseScratchUrl(text: string): string | null {
  const first = (text.split('\n')[0] ?? '').trim();
  if (!SCRATCH_URL_PATTERN.test(first)) {
    return null;
  }
  try {
    new URL(first);
  } catch {
    return null;
  }
  return first;
}

export type NotifyJob = { name: 'notify.push' | 'notify.email'; id: string };
export type DeletionOutcome = 'applied' | 'already_deleting' | 'user_missing';
export type ModerationOutcome = 'applied' | 'unchanged' | 'target_missing';
export type SessionOutcome = 'applied' | 'unchanged';
/** Stores of one account that were set aside together, with the list of devices of then as hex. */
export type StoresAside = {
  accountId: string;
  stores: readonly string[];
  identity: string | null;
  cause?: 'fresh_start' | undefined;
};
/** Stores that were given back together (D-1265). */
export type StoresBack = Pick<StoresAside, 'accountId' | 'stores'>;
/** What the entries of the lists of devices came to, each counted once. */
export type ReplayedLists = Record<Replayed, number>;
/** What was emptied, how many chats were marked, and how many sealed copies of them were set aside. */
export type SettledChats = {
  packages: number;
  pairings: number;
  proofs: number;
  marked: number;
  copies: number;
};

export interface ReconcileStore {
  findNotifyJobs(before: Date): Promise<NotifyJob[]>;
  cancelJobs(jobs: readonly NotifyJob[]): Promise<void>;
  /** users.id in id order after `after`, at most `limit` (keyset on the primary key). */
  scanUserIds(after: string | null, limit: number): Promise<string[]>;
  applyDeletion(userId: string, at: Date, apply: boolean): Promise<DeletionOutcome>;
  applyModeration(
    entry: ModerationReplayEntry,
    userId: string | null,
    apply: boolean,
  ): Promise<ModerationOutcome>;
  /**
   * Ends a session as it had ended. Only one the person closed is remembered as closed (D-1200): a device
   * that is told so erases what it has, so no other session may ever answer that.
   */
  endSession(entry: SessionReplayEntry, apply: boolean): Promise<SessionOutcome>;
  /**
   * Sets stores of browsers aside as they were, for thirty days from now: how many of them. None for an
   * account that is gone.
   */
  setStoresAside(entry: StoresAside, apply: boolean): Promise<number>;
  /** Gives stores back that the backup has as closed by a fresh start: how many. */
  giveStoresBack(entry: StoresBack, apply: boolean): Promise<number>;
  /**
   * Thirty days from now for every store that was aside in the backup and not over: a yes that was given
   * since is lost, and the person gets the time to say it again. How many.
   */
  renewStoresAside(since: Date, apply: boolean): Promise<number>;
  /**
   * Puts back what one account's lists of devices lost, oldest first, all or nothing. Each entry's
   * signature is checked again. It ends no session.
   */
  replayDeviceLists(entries: readonly LostEntry[], apply: boolean): Promise<ReplayedLists>;
  /**
   * Empties what may be used once, marks every chat (D-1200) and sets every sealed copy of them aside, in
   * one transaction and once: null when it was done for this `since` before.
   */
  settleChats(since: Date, apply: boolean): Promise<SettledChats | null>;
  /**
   * Turns the switches of private chats on that the backup has off, where something outside it says they were in
   * use since (D-1260). For groups nothing does.
   */
  openUsedParts(used: { chats: boolean; files: boolean }): Promise<PartSwitches>;
  /** post_media rows of posts with status live or held, in id order after `after`. */
  scanLiveMedia(
    after: string | null,
    limit: number,
  ): Promise<{ mediaId: string; postId: string; keys: string[] }[]>;
  removePostForMissingMedia(postId: string, apply: boolean): Promise<boolean>;
  /**
   * Leaves every file checked before its post to the usual way: its objects may have been deleted
   * since the backup, and no post may go live on them. Returns how many.
   */
  leaveEarlyMedia(apply: boolean): Promise<number>;
}

/** `on`: before too. `off`: nothing says that it was in use. `not_known`: nothing could say it. */
export type PartSwitches = Record<
  'protected_chats' | 'protected_files' | 'protected_groups',
  'on' | 'turned_on' | 'off' | 'not_known'
>;

export type ReplayListPrefix =
  | 'replay/deletions/'
  | 'replay/moderation/'
  | 'replay/sessions/'
  | 'replay/devices/'
  | 'replay/stores/';

export interface ReconcileObjects {
  listReplayKeys(prefix: ReplayListPrefix): AsyncIterable<string>; // backups bucket
  readReplayObject(key: string): Promise<unknown>; // parsed JSON
  mediaExists(key: string): Promise<boolean>; // HeadObject on media
  hasSealedFile(): Promise<boolean>; // an encrypted file of a private chat in media
  listTrashDates(): Promise<string[]>; // YYYY-MM-DD, newest first
  copyFromTrash(trashKey: string, key: string): Promise<void>; // CopyObject inside media
}

export type ReconcileDeps = {
  store: ReconcileStore;
  objects: ReconcileObjects;
  keys: KeyRing;
  /** Compares the names of the key log with the restored database; null without a key log. */
  compareNames: (options: ReconcileOptions) => Promise<ComparedNames | null>;
  /** Lets private chats open on this database. */
  acceptDatabase: () => Promise<void>;
  /** When the restored database last counted its mark, null for one that never did. */
  lastCounted: () => Promise<Date | null>;
  log: Logger;
  now: () => Date;
};

export type ReconcileReport = {
  since: string;
  target: ReconcileTarget;
  apply: boolean;
  notifyJobs: { push: number; email: number };
  deletions: { entries: number; applied: number; alreadyDeleting: number; userMissing: number };
  moderation: { entries: number; applied: number; unchanged: number; targetMissing: number };
  media: {
    rows: number;
    objects: number;
    missing: number;
    copiedBack: number;
    copyBackSkipped: number;
    postsRemoved: number;
  };
  sessions: { entries: number; applied: number; unchanged: number };
  /** `renewed`: how many were aside in the backup. `aside`: how many more the entries set aside. */
  stores: { entries: number; renewed: number; aside: number; back: number };
  deviceLists: { entries: number } & ReplayedLists;
  /** False: the restore point is older than what is kept of ended sessions and of lists of devices. */
  shortLogComplete: boolean;
  /** Null: they had been settled since the restore. */
  chats: SettledChats | null;
  keyLog: ComparedNames | null;
  invalidEntries: number;
};

/** Whether every entry of the log was read and found its place, and the log reached back far enough. */
export function isWhole({
  invalidEntries,
  shortLogComplete,
  deviceLists,
}: ReconcileReport): boolean {
  return (
    invalidEntries === 0 && shortLogComplete && deviceLists.gap === 0 && deviceLists.refused === 0
  );
}

/**
 * The restore point is later than the last count of the mark, which is from before the backup: what the log
 * says between the two would be passed over without a word. Nothing was read and nothing changed.
 */
export class SinceTooLateError extends Error {
  override readonly name = 'SinceTooLateError';
  readonly lastCounted: Date;

  constructor(lastCounted: Date) {
    super('The restore point is later than the backup.');
    this.lastCounted = lastCounted;
  }
}

/** A step threw; carries the step number and the error's class only, never its message. */
export class ReconcileStepError extends Error {
  override readonly name = 'ReconcileStepError';
  readonly step: number;
  readonly errorClass: string;

  constructor(step: number, errorClass: string) {
    super('A reconciliation step failed.');
    this.step = step;
    this.errorClass = errorClass;
  }
}

function errorClassOf(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'name' in error) {
    const name = error.name;
    if (typeof name === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name)) {
      return name;
    }
  }
  return 'Error';
}

type Kept<E> = { key: string; at: number; entry: E };

const USER_KINDS: ReadonlySet<ModerationReplayEntry['kind']> = new Set([
  'user_suspended',
  'user_restored',
  'room_sanctioned',
  'room_sanction_lifted',
]);

function targetTypeOf(kind: ModerationReplayEntry['kind']): ModerationReplayEntry['targetType'] {
  switch (kind) {
    case 'post_removed':
    case 'post_restored':
    case 'post_deleted':
      return 'post';
    case 'comment_removed':
    case 'comment_restored':
    case 'comment_deleted':
      return 'comment';
    case 'message_removed':
      return 'message';
    case 'room_message_removed':
    case 'room_message_restored':
      return 'room_message';
    case 'room_state_set':
      return 'room';
    case 'user_suspended':
    case 'user_restored':
    case 'room_sanctioned':
    case 'room_sanction_lifted':
      return 'user';
  }
}

// A moderation entry whose target fields fit its kind: a user kind names a hash, the others an id. A
// sanction names its room, and the state of a room says which.
function fitsKind(entry: ModerationReplayEntry): boolean {
  const type = targetTypeOf(entry.kind);
  if (entry.targetType !== type) {
    return false;
  }
  const sanctions = entry.kind === 'room_sanctioned' || entry.kind === 'room_sanction_lifted';
  if (sanctions !== (entry.sanction !== undefined)) {
    return false;
  }
  if ((entry.kind === 'room_state_set') !== (entry.roomState !== undefined)) {
    return false;
  }
  return type === 'user' ? entry.userHash !== null : entry.targetId !== null;
}

function byTimeThenKey<E>(a: Kept<E>, b: Kept<E>): number {
  if (a.at !== b.at) {
    return a.at - b.at;
  }
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

// Reads every object under the prefix, whatever its folder unless `fromFolder` names the first date;
// keeps the entries at or after since, sorted by time, then key. An object that fails its shape is
// counted and skipped.
async function readEntries<E extends { at: string }>(
  objects: ReconcileObjects,
  prefix: ReplayListPrefix,
  parse: (value: unknown) => E | null,
  since: Date,
  fromFolder = '',
): Promise<{ kept: Kept<E>[]; invalid: number }> {
  const keys: string[] = [];
  for await (const key of objects.listReplayKeys(prefix)) {
    if (key.slice(prefix.length) >= fromFolder) {
      keys.push(key);
    }
  }
  const kept: Kept<E>[] = [];
  let invalid = 0;
  await eachLimited(keys, REPLAY_READ_CONCURRENCY, async (key) => {
    const entry = parse(await objects.readReplayObject(key));
    if (entry === null) {
      invalid += 1;
      return;
    }
    const at = Date.parse(entry.at);
    if (at >= since.getTime()) {
      kept.push({ key, at, entry });
    }
  });
  kept.sort(byTimeThenKey);
  return { kept, invalid };
}

function parseDeletion(value: unknown): DeletionReplayEntry | null {
  const parsed = DeletionReplayEntrySchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function parseModeration(value: unknown): ModerationReplayEntry | null {
  const parsed = ModerationReplayEntrySchema.safeParse(value);
  return parsed.success && fitsKind(parsed.data) ? parsed.data : null;
}

function parseSession(value: unknown): SessionReplayEntry | null {
  const parsed = SessionReplayEntrySchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

// The users whose keyed id hash (current key, then previous) is one of `wanted`: one walk of the
// users table, hashing each id once.
async function usersByHash(
  store: ReconcileStore,
  keys: KeyRing,
  wanted: ReadonlySet<string>,
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (wanted.size === 0) {
    return found;
  }
  let after: string | null = null;
  for (;;) {
    const ids = await store.scanUserIds(after, USER_SCAN_PAGE);
    for (const id of ids) {
      for (const hash of keyedHashCandidates(keys, { kind: 'user', userId: id })) {
        if (wanted.has(hash)) {
          found.set(hash, id);
        }
      }
    }
    const last = ids.at(-1);
    if (last === undefined || ids.length < USER_SCAN_PAGE) {
      return found;
    }
    after = last;
  }
}

// Runs `task` over `items` with at most `limit` in flight; the first error is thrown after the
// tasks in flight settle.
async function eachLimited<T>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const errors: unknown[] = [];
  const worker = async (): Promise<void> => {
    while (errors.length === 0 && next < items.length) {
      const item = items[next] as T;
      next += 1;
      try {
        await task(item);
      } catch (error) {
        errors.push(error);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  if (errors.length > 0) {
    throw errors[0];
  }
}

/** No entry of any outcome yet. */
export const noLists = (): ReplayedLists => ({
  applied: 0,
  unchanged: 0,
  gap: 0,
  refused: 0,
  account_missing: 0,
});

function emptyReport(options: ReconcileOptions): ReconcileReport {
  return {
    since: options.since.toISOString(),
    target: options.target,
    apply: options.apply,
    notifyJobs: { push: 0, email: 0 },
    deletions: { entries: 0, applied: 0, alreadyDeleting: 0, userMissing: 0 },
    moderation: { entries: 0, applied: 0, unchanged: 0, targetMissing: 0 },
    media: {
      rows: 0,
      objects: 0,
      missing: 0,
      copiedBack: 0,
      copyBackSkipped: 0,
      postsRemoved: 0,
    },
    sessions: { entries: 0, applied: 0, unchanged: 0 },
    stores: { entries: 0, renewed: 0, aside: 0, back: 0 },
    deviceLists: { entries: 0, ...noLists() },
    shortLogComplete: true,
    chats: null,
    keyLog: null,
    invalidEntries: 0,
  };
}

// The notice counts under names the logger keeps: it drops any field named `email` (CTL-38).
function noticeCounts(report: ReconcileReport): { pushJobs: number; emailJobs: number } {
  return { pushJobs: report.notifyJobs.push, emailJobs: report.notifyJobs.email };
}

// Step 1 (PC9-40): queued push and email jobs from before the restore point.
async function cancelNotices(
  deps: ReconcileDeps,
  options: ReconcileOptions,
  report: ReconcileReport,
): Promise<void> {
  const jobs = await deps.store.findNotifyJobs(options.since);
  if (options.apply && jobs.length > 0) {
    await deps.store.cancelJobs(jobs);
  }
  report.notifyJobs.push = jobs.filter((job) => job.name === 'notify.push').length;
  report.notifyJobs.email = jobs.filter((job) => job.name === 'notify.email').length;
  deps.log.info('reconcile.step', { step: 1, ...noticeCounts(report) });
}

// Steps 2 and 3: the deletions, then the moderation entries, each in `at` order.
async function replayLog(
  deps: ReconcileDeps,
  options: ReconcileOptions,
  report: ReconcileReport,
  setStep: (step: number) => void,
): Promise<void> {
  const deletions = await readEntries(
    deps.objects,
    'replay/deletions/',
    parseDeletion,
    options.since,
  );
  const moderation = await readEntries(
    deps.objects,
    'replay/moderation/',
    parseModeration,
    options.since,
  );
  report.invalidEntries = deletions.invalid + moderation.invalid;

  const wanted = new Set<string>();
  for (const { entry } of deletions.kept) {
    wanted.add(entry.userHash);
  }
  for (const { entry } of moderation.kept) {
    if (USER_KINDS.has(entry.kind) && entry.userHash !== null) {
      wanted.add(entry.userHash);
    }
  }
  const users = await usersByHash(deps.store, deps.keys, wanted);

  const counts = report.deletions;
  counts.entries = deletions.kept.length;
  for (const { at, entry } of deletions.kept) {
    const userId = users.get(entry.userHash);
    if (userId === undefined) {
      counts.userMissing += 1;
      continue;
    }
    const outcome = await deps.store.applyDeletion(userId, new Date(at), options.apply);
    if (outcome === 'applied') counts.applied += 1;
    else if (outcome === 'already_deleting') counts.alreadyDeleting += 1;
    else counts.userMissing += 1;
  }
  deps.log.info('reconcile.step', { step: 2, ...counts, invalid: deletions.invalid });

  setStep(3);
  const moderated = report.moderation;
  moderated.entries = moderation.kept.length;
  for (const { entry } of moderation.kept) {
    let userId: string | null = null;
    if (USER_KINDS.has(entry.kind)) {
      userId = entry.userHash === null ? null : (users.get(entry.userHash) ?? null);
      if (userId === null) {
        moderated.targetMissing += 1;
        continue;
      }
    }
    const outcome = await deps.store.applyModeration(entry, userId, options.apply);
    if (outcome === 'applied') moderated.applied += 1;
    else if (outcome === 'unchanged') moderated.unchanged += 1;
    else moderated.targetMissing += 1;
  }
  deps.log.info('reconcile.step', { step: 3, ...moderated, invalid: moderation.invalid });
}

// Step 4: every object a live or held post needs; put back from the trash (live target only) or
// the post removed.
async function checkMedia(
  deps: ReconcileDeps,
  options: ReconcileOptions,
  report: ReconcileReport,
): Promise<void> {
  const trashPrefixes = [...(await deps.objects.listTrashDates())]
    .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
    .flatMap((date) => {
      try {
        return [mediaTrashDatePrefix(date)];
      } catch {
        return [];
      }
    });
  const counts = report.media;
  const handled = new Set<string>();
  let after: string | null = null;
  for (;;) {
    const rows = await deps.store.scanLiveMedia(after, MEDIA_SCAN_PAGE);
    counts.rows += rows.length;
    const checks = rows.flatMap((row) => row.keys.map((key) => ({ postId: row.postId, key })));
    const lost = new Set<string>();
    await eachLimited(checks, MEDIA_CHECK_CONCURRENCY, async ({ postId, key }) => {
      counts.objects += 1;
      if (await deps.objects.mediaExists(key)) {
        return;
      }
      counts.missing += 1;
      for (const prefix of trashPrefixes) {
        const trashKey = prefix + key;
        if (await deps.objects.mediaExists(trashKey)) {
          if (options.target === 'scratch') {
            counts.copyBackSkipped += 1;
          } else {
            if (options.apply) {
              await deps.objects.copyFromTrash(trashKey, key);
            }
            counts.copiedBack += 1;
          }
          return;
        }
      }
      lost.add(postId);
    });
    // In row order, so the removals run in a stable order.
    for (const row of rows) {
      if (!lost.has(row.postId) || handled.has(row.postId)) {
        continue;
      }
      handled.add(row.postId);
      if (await deps.store.removePostForMissingMedia(row.postId, options.apply)) {
        counts.postsRemoved += 1;
      }
    }
    const last = rows.at(-1);
    if (last === undefined || rows.length < MEDIA_SCAN_PAGE) {
      break;
    }
    after = last.mediaId;
  }
  const earlyLeft = await deps.store.leaveEarlyMedia(options.apply);
  deps.log.info('reconcile.step', { step: 4, ...counts, earlyLeft });
}

/** The entries of a prefix that may hold many: a folder of an earlier day is not read at all. */
function readRecent<E extends { at: string }>(
  deps: ReconcileDeps,
  options: ReconcileOptions,
  prefix: ReplayListPrefix,
  parse: (value: unknown) => E | null,
): Promise<{ kept: Kept<E>[]; invalid: number }> {
  const { since } = options;
  return readEntries(deps.objects, prefix, parse, since, since.toISOString().slice(0, 10));
}

// Step 5 (D-1200): the sessions that ended since the backup end again. Nobody else is signed out.
async function endSessionsAgain(
  deps: ReconcileDeps,
  options: ReconcileOptions,
  report: ReconcileReport,
): Promise<void> {
  const { kept, invalid } = await readRecent(deps, options, 'replay/sessions/', parseSession);
  const counts = report.sessions;
  counts.entries = kept.length;
  report.invalidEntries += invalid;
  const keptFrom = deps.now().getTime() - REPLAY_SHORT_KEEP_DAYS * DAY_MS;
  report.shortLogComplete = options.since.getTime() >= keptFrom;
  for (const { entry } of kept) {
    const outcome = await deps.store.endSession(entry, options.apply);
    counts[outcome] += 1;
  }
  const invalidStores = await setStoresAsideAgain(deps, options, report);
  const { shortLogComplete, stores } = report;
  deps.log.info('reconcile.step', {
    ...{ step: 5, ...counts, invalid: invalid + invalidStores, shortLogComplete },
    ...{ storeEntries: stores.entries, storesRenewed: stores.renewed, storesAside: stores.aside },
    storesBack: stores.back,
  });
}

// With step 5 (D-1232): the browsers that were signed out from elsewhere get no part of their key again.
async function setStoresAsideAgain(
  deps: ReconcileDeps,
  options: ReconcileOptions,
  report: ReconcileReport,
): Promise<number> {
  const parse = (
    value: unknown,
  ): { aside: StoresAside | null; back: StoresBack | null; at: string } | null => {
    const parsed = StoresReplayEntrySchema.safeParse(value);
    if (!parsed.success) {
      return null;
    }
    const { kind, sealed, at } = parsed.data;
    const said = openSealed(deps.keys, sealed, kind);
    if (said === null) {
      return null;
    }
    return kind === 'stores_back'
      ? { aside: null, back: StoresBackSealedSchema.parse(said), at }
      : { aside: StoresAsideSealedSchema.parse(said), back: null, at };
  };
  const { kept, invalid } = await readRecent(deps, options, 'replay/stores/', parse);
  const counts = report.stores;
  counts.entries = kept.length;
  report.invalidEntries += invalid;
  // The last one says how a store is, if there is more than one of it: whether it is aside, under which list
  // and why. A yes that lifted an earlier one is not in the log.
  kept.sort((a, b) => b.at - a.at);
  counts.renewed = await deps.store.renewStoresAside(options.since, options.apply);
  const settled = new Set<string>();
  const unsettled = <T extends StoresBack>(entry: T): T => {
    const stores = entry.stores.filter((store) => !settled.has(`${entry.accountId} ${store}`));
    for (const store of stores) {
      settled.add(`${entry.accountId} ${store}`);
    }
    return { ...entry, stores };
  };
  for (const {
    entry: { aside, back },
  } of kept) {
    if (aside !== null) {
      counts.aside += await deps.store.setStoresAside(unsettled(aside), options.apply);
    } else if (back !== null) {
      counts.back += await deps.store.giveStoresBack(unsettled(back), options.apply);
    }
  }
  return invalid;
}

/** What this application sealed beside its backups, or null when none of its keys opens it. */
function openSealed(keys: KeyRing, sealed: string, boundTo: string): unknown {
  const bytes = openBytes(keys, 'replay-seal', Buffer.from(sealed, 'base64'), boundTo);
  return bytes === null ? null : JSON.parse(new TextDecoder().decode(bytes));
}

/** An opened entry: what is sealed names the account, so nothing of it is reported. */
type OpenedEntry = Omit<LostEntry, 'at'> & { at: string };

function openedWith(keys: KeyRing): (value: unknown) => OpenedEntry | null {
  return (value) => {
    const parsed = DeviceListReplayEntrySchema.safeParse(value);
    if (!parsed.success) {
      return null;
    }
    const { sealed, at } = parsed.data;
    const opened = openSealed(keys, sealed, DEVICE_LIST_SEAL);
    if (opened === null) {
      return null;
    }
    const said = DeviceListSealedSchema.parse(opened);
    return { ...said, entry: Buffer.from(said.entry, 'base64'), at };
  };
}

// Step 6 (D-1200): the lists of devices as they were, so that a device that was taken off stays off.
async function replayLists(
  deps: ReconcileDeps,
  options: ReconcileOptions,
  report: ReconcileReport,
): Promise<void> {
  const parse = openedWith(deps.keys);
  const { kept, invalid } = await readRecent(deps, options, 'replay/devices/', parse);
  const counts = report.deviceLists;
  counts.entries = kept.length;
  report.invalidEntries += invalid;
  kept.sort((a, b) => a.at - b.at || a.entry.number - b.entry.number);
  const lists = new Map<string, typeof kept>();
  for (const one of kept) {
    const { accountId } = one.entry;
    lists.set(accountId, [...(lists.get(accountId) ?? []), one]);
  }
  for (const entries of lists.values()) {
    const lost = entries.map(({ entry, at }) => ({ ...entry, at: new Date(at) }));
    const outcomes = await deps.store.replayDeviceLists(lost, options.apply);
    for (const outcome of Object.keys(outcomes) as Replayed[]) {
      counts[outcome] += outcomes[outcome];
    }
  }
  deps.log.info('reconcile.step', { step: 6, ...counts, invalid });
}

// Step 7 (D-1200): what may be used once goes, every chat gets its mark, and the sealed copies, which are as
// old as the backup, are set aside. Once for each restore.
async function settleChats(
  deps: ReconcileDeps,
  options: ReconcileOptions,
  report: ReconcileReport,
): Promise<void> {
  const settled = await deps.store.settleChats(options.since, options.apply);
  report.chats = settled;
  deps.log.info('reconcile.step', { step: 7, wasDone: settled === null, ...settled });
}

/**
 * Runs the steps of OPS-restore-reconcile in order and returns the counts, which name nobody. A
 * step that throws ends the run with ReconcileStepError (its step and error class).
 */
export async function runReconcile(
  deps: ReconcileDeps,
  options: ReconcileOptions,
): Promise<ReconcileReport> {
  const lastCounted = await deps.lastCounted();
  if (lastCounted !== null && options.since > lastCounted) {
    throw new SinceTooLateError(lastCounted);
  }
  const report = emptyReport(options);
  let step = 1;
  const setStep = (next: number): void => {
    step = next;
  };
  try {
    await cancelNotices(deps, options, report);
    setStep(2);
    await replayLog(deps, options, report, setStep);
    setStep(4);
    await checkMedia(deps, options, report);
    setStep(5);
    await endSessionsAgain(deps, options, report);
    setStep(6);
    await replayLists(deps, options, report);
    setStep(7);
    await settleChats(deps, options, report);
    // Last: what is true of a name is what the steps before it left.
    setStep(8);
    report.keyLog = await deps.compareNames(options);
    deps.log.info('reconcile.step', {
      step: 8,
      hasKeyLog: report.keyLog !== null,
      ...report.keyLog,
    });
    // Only now, and never for a scratch database: the server answers no device of a private chat before.
    setStep(9);
    const chatsMayOpen =
      options.apply &&
      options.target === 'live' &&
      (isWhole(report) || options.acceptMissing === true);
    let switches: PartSwitches | null = null;
    if (chatsMayOpen) {
      const files = await deps.objects.hasSealedFile();
      const chats = files || report.deviceLists.entries > 0;
      switches = await deps.store.openUsedParts({ chats, files });
      await deps.acceptDatabase();
    }
    deps.log.info('reconcile.step', { step: 9, chatsMayOpen, switches });
  } catch (error) {
    throw new ReconcileStepError(step, errorClassOf(error));
  }
  deps.log.info('reconcile.done', { ...report, notifyJobs: noticeCounts(report) });
  return report;
}
