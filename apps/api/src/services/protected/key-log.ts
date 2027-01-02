import { Buffer } from 'node:buffer';
import { users } from '@citizenrun/db';
import { LogError } from '@citizenrun/key-log';
import type { KeyLog, LogErrorCode, LogName, Proof, SignedState } from '@citizenrun/key-log';
import { ApiError } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { enqueueOf, flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { countWindow, userKey } from '../../middleware/rate-limit-store.ts';
import type { Viewer } from '../../middleware/session.ts';
import type { KeyLogOwn, KeyLogState, ProtectedDeviceList } from './wire.ts';

// What the key log says, to whoever asks (contracts/04). It is a help and never a condition: while it is
// off, stands still or does not answer, everything else goes on, and a device says "could not be checked".

/** Values of other people the log is asked for by one person in an hour. Beyond it their lists come without. */
export const LOOKUPS_PER_HOUR = 600;
/** The log gets this long for one answer. All who ask the same reader of a process share its connection. */
const WAIT_MS = 3000;
/** After a time in which it answered nobody, nobody waits for it again for so long. */
const REST_MS = 30_000;
const restsUntil = new WeakMap<KeyLog, number>();
/** When each reader last gave an answer: one that is only slow does not rest. */
const answeredAt = new WeakMap<KeyLog, number>();
/** A question about many people ends after so long, and the rest of them come without a proof. */
const MANY_MS = 1000;
/** So many ask for steps at once. They are the longest answers, and a state waits behind them. */
const FOLLOWS_AT_ONCE = 3;
let follows = 0;
/** The newest state is read once for all who ask for it within this time. */
const NEWEST_MS = 1000;
const newestOf = new WeakMap<KeyLog, { until: number; state: Promise<SignedState | null> }>();
/** So many proofs of the newest state stay in memory, about 6 MB: a group asks for the same people at once. */
const PROOFS_KEPT = 500;
type Kept = { state: string; proofs: Map<string, NonNullable<Proofs['proof']>> };
const keptOf = new WeakMap<KeyLog, Kept>();
/** A proof with its signature as it stands on the wire, at most; with a handle there are two. */
const PROOF_BYTES = 12_000;

const base64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url');
const stateOf = ({ state, time, signer, signature }: SignedState): KeyLogState => ({
  state: { epoch: state.epoch, root: state.root },
  time,
  signer,
  signature: base64url(signature),
});
const proofOf = (proof: Proof): NonNullable<ProtectedDeviceList['proof']> => ({
  type: proof.type,
  ...stateOf(proof),
  bytes: base64url(proof.bytes),
});

const isOn = (deps: Deps): Promise<boolean> => flagsOf(deps).isOn('protected_key_log');

/**
 * Asks the log, `openKeyLog` for whoever has no account. Whatever goes wrong with it is `unavailable`, with
 * one line that names nobody.
 */
async function ask<T>(
  deps: Deps,
  work: (log: KeyLog) => Promise<T>,
  log: KeyLog | null = deps.keyLog,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (log === null) {
      throw new LogError('no_log');
    }
    if ((restsUntil.get(log) ?? 0) > performance.now()) {
      throw new Error('The key log gave no answer a moment ago.');
    }
    const began = performance.now();
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        if ((answeredAt.get(log) ?? 0) < began) {
          restsUntil.set(log, performance.now() + REST_MS);
        }
        reject(new Error('The key log took too long.'));
      }, WAIT_MS);
    });
    const answer = await Promise.race([work(log), late]);
    answeredAt.set(log, performance.now());
    return answer;
  } catch (error) {
    const why = error instanceof LogError ? error.code : 'no_answer';
    deps.logger.warn('keylog.unavailable', { why });
    // The job in the worker tells of everything else. Only the API sees that its own secret is not there.
    if (log === null || why === 'wrong_key') {
      await tellOnce(deps, 'key_log_unset');
    } else if (why === 'damaged') {
      await tellOnce(deps, 'key_log_damaged');
    }
    throw new ApiError('unavailable');
  } finally {
    clearTimeout(timer);
  }
}

const TELL_ONCE_SECONDS = 86_400;
type Told = 'key_log_unset' | 'key_log_damaged';
// The day in which this process told of each, so that not every request writes a job.
const toldAt = new Map<Told, number>();

async function tellOnce(deps: Deps, kind: Told): Promise<void> {
  const now = deps.clock.now().getTime();
  if (Math.abs(now - (toldAt.get(kind) ?? Number.NEGATIVE_INFINITY)) < TELL_ONCE_SECONDS * 1000) {
    return;
  }
  try {
    await enqueueOf(deps)(
      'ops.alert',
      { kind, values: {} },
      { throttle: { seconds: TELL_ONCE_SECONDS, key: kind } },
    );
    toldAt.set(kind, now);
  } catch {
    // The answer matters more. The line above is there.
    deps.logger.warn('keylog.alert_failed', {});
  }
}

async function requireLog(deps: Deps): Promise<void> {
  if (!(await isOn(deps))) {
    throw new ApiError('unavailable');
  }
}

function newestState(log: KeyLog): Promise<SignedState | null> {
  const known = newestOf.get(log);
  if (known !== undefined && known.until > performance.now()) {
    return known.state;
  }
  const state = log.state();
  newestOf.set(log, { until: performance.now() + NEWEST_MS, state });
  return state;
}

/** The state of an epoch, or the newest; 404 when the log has not come that far. */
export async function readLogState(deps: Deps, epoch: number | null): Promise<KeyLogState> {
  await requireLog(deps);
  const state = await ask(
    deps,
    (log) => (epoch === null ? newestState(log) : log.state(epoch)),
    deps.openKeyLog,
  );
  if (state === null) {
    throw new ApiError('not_found');
  }
  return stateOf(state);
}

/** That nothing was taken out between two epochs. */
export async function followLog(
  deps: Deps,
  { from, to }: { from: number; to: number },
): Promise<{ proof: string }> {
  await requireLog(deps);
  if (follows >= FOLLOWS_AT_ONCE) {
    throw new ApiError('unavailable');
  }
  follows += 1;
  try {
    const steps = await ask(deps, (log) => log.follow(from, to), deps.openKeyLog);
    return { proof: base64url(steps) };
  } finally {
    follows -= 1;
  }
}

/** What stands under the own account and the own handle; 404 until the first of it is logged. */
export async function readOwnLog(
  deps: Deps,
  { userId }: Viewer,
  known: { account?: number | undefined; handle?: number | undefined },
): Promise<KeyLogOwn> {
  await requireLog(deps);
  // index: users_pkey
  const [row] = await deps.db
    .select({ handle: sql<string | null>`lower(${users.handle}::text)` })
    .from(users)
    .where(eq(users.id, userId));
  const handle = row?.handle ?? null;
  const [account, ofHandle] = await ask(deps, async (log) => [
    await log.history({ type: 'account', account: userId }, known.account ?? null),
    handle === null ? null : await log.history({ type: 'handle', handle }, known.handle ?? null),
  ]);
  if (account === null) {
    throw new ApiError('not_found');
  }
  return { account: proofOf(account), handle: ofHandle === null ? null : proofOf(ofHandle) };
}

/** The proofs that were made for this very state, with the time it was signed. */
function keptFor(log: KeyLog, newest: SignedState | null): Kept['proofs'] {
  const state = newest === null ? '' : `${String(newest.state.epoch)} ${String(newest.time)}`;
  const kept = keptOf.get(log);
  if (kept?.state === state) {
    return kept.proofs;
  }
  const proofs: Kept['proofs'] = new Map();
  keptOf.set(log, { state, proofs });
  return proofs;
}

/** What says that the log as a whole gives out nothing. Anything else is about the one name. */
const OF_ALL: ReadonlySet<LogErrorCode> = new Set(['stopped', 'no_log', 'wrong_key']);

/** The proof of a name, or null also when the log is damaged at this very name: the others have theirs. */
async function lookup(deps: Deps, log: KeyLog, name: LogName): Promise<Proof | null> {
  try {
    return await log.lookup(name);
  } catch (error) {
    if (!(error instanceof LogError) || OF_ALL.has(error.code)) {
      throw error;
    }
    deps.logger.warn('keylog.unavailable', { why: error.code });
    await tellOnce(deps, 'key_log_damaged');
    return null;
  }
}

type Proofs = Pick<ProtectedDeviceList, 'proof' | 'handleProof' | 'provenHandle'>;

/** What the proofs of so many people take in an answer. */
export async function proofBytesOf(deps: Deps, people: number): Promise<number> {
  return deps.keyLog !== null && (await isOn(deps)) ? 2 * PROOF_BYTES * people : 0;
}

/**
 * What the log says of these people, whose lists the viewer may see. Never an error: whoever is not in
 * the answer comes without a proof, and so do all when the viewer has asked for too many. Of very many it
 * answers for the first ones, and counts only those; the app asks for the others again.
 */
export async function proofsOf(
  deps: Deps,
  viewer: Viewer,
  { accounts, handles }: { accounts: readonly string[]; handles: boolean },
): Promise<ReadonlyMap<string, Proofs>> {
  const said = new Map<string, Proofs>();
  if (accounts.length === 0 || !(await isOn(deps))) {
    return said;
  }
  const each = handles ? 2 : 1;
  const units = accounts.length * each;
  const now = deps.clock.now();
  const key = userKey(viewer.userId, 'keylog_lookups', '1h');
  if ((await countWindow(deps.db, key, '1h', now, units)) > LOOKUPS_PER_HOUR) {
    return said;
  }
  // index: users_pkey
  const rows = handles
    ? await deps.db.execute<{ id: string; handle: string }>(
        sql`select id, lower(handle::text) as handle from users
            where id = any(${sql.param([...accounts])}::uuid[]) and handle is not null`,
        'objects',
      )
    : [];
  const handleOf = new Map(rows.map(({ id, handle }) => [id, handle]));
  try {
    await ask(deps, async (log) => {
      const until = performance.now() + MANY_MS;
      const newest = await newestState(log);
      const kept = keptFor(log, newest);
      const look = async (name: LogName): Promise<Proofs['proof']> => {
        const key = name.type === 'account' ? name.account : `@${name.handle}`;
        const before = kept.get(key);
        if (before !== undefined) {
          return before;
        }
        const read = await lookup(deps, log, name);
        answeredAt.set(log, performance.now());
        if (read === null) {
          // Not kept: it may be in the log with the next question.
          return null;
        }
        const proof = proofOf(read);
        // One of a state that came meanwhile is given, and not kept with those of this one.
        const isOfThis = read.state.epoch === newest?.state.epoch && read.time === newest.time;
        if (isOfThis && kept.size < PROOFS_KEPT) {
          kept.set(key, proof);
        }
        return proof;
      };
      for (const account of accounts) {
        if (performance.now() > until) {
          return;
        }
        const handle = handleOf.get(account);
        const proof = await look({ type: 'account', account });
        const handleProof = handle === undefined ? null : await look({ type: 'handle', handle });
        const isProven = handle !== undefined && handleProof !== null;
        said.set(account, { proof, handleProof, ...(isProven && { provenHandle: handle }) });
      }
    });
  } catch (error) {
    // Said in the log already. What came in time is good, and the rest comes without a proof.
    if (!(error instanceof ApiError)) {
      throw error;
    }
  }
  // A copy: what is still under way after the time ran out changes no answer.
  const given = new Map(said);
  if (given.size < accounts.length) {
    await countWindow(deps.db, key, '1h', now, (given.size - accounts.length) * each);
  }
  return given;
}
