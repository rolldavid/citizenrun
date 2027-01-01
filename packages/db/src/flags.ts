import { sql } from 'drizzle-orm';
import type { Db } from './client.ts';
import { feedOpen } from './feed-gate.ts';
import { isMarkCompared } from './restore-mark.ts';

export const FLAG_CACHE_MS = 30_000; // the one server flag helper caches 30 seconds

/** Every key `app_flags_key_check` allows (T-app_flags). */
export const APP_FLAG_KEYS = [
  'signups_open',
  'posting_open',
  'uploads_open',
  'web_video_open',
  'dms_open',
  'ai_screening_on',
  'feed_events_on',
  'feed_features_on',
  'safety_registrations_done',
  'outside_media_seen',
  'funding_on',
  'records_on',
  'topic_lines_on',
  'disclosures_on',
  'lobbying_on',
  'shares_open',
  'room_joins_open',
  'room_sends_open',
  'room_files_open',
  'activity_reader_on',
  'data_engine_on',
  'protected_chats',
  'protected_files',
  'protected_groups',
  'protected_linking',
  'protected_recovery',
  'protected_key_log',
] as const;
export type AppFlagKey = (typeof APP_FLAG_KEYS)[number];

/**
 * The kill switches; the two notice rows are not switches (D-556), and the data engine has its own
 * card in the admin.
 */
export const KILL_SWITCH_KEYS = [
  'signups_open',
  'posting_open',
  'uploads_open',
  'web_video_open',
  'dms_open',
  'ai_screening_on',
  'feed_events_on',
  'feed_features_on',
  'funding_on',
  'records_on',
  'topic_lines_on',
  'disclosures_on',
  'lobbying_on',
  'shares_open',
  'room_joins_open',
  'room_sends_open',
  'room_files_open',
  'activity_reader_on',
  'protected_chats',
  'protected_files',
  'protected_groups',
  'protected_linking',
  'protected_recovery',
  'protected_key_log',
] as const;
export type KillSwitchKey = (typeof KILL_SWITCH_KEYS)[number];

/** The user-facing switches `Me.flags` carries. */
export const CLIENT_FLAG_KEYS = [
  'signups_open',
  'posting_open',
  'uploads_open',
  'web_video_open',
  'dms_open',
  'shares_open',
  'protected_chats',
  'protected_files',
  'protected_groups',
  'protected_linking',
  'protected_recovery',
] as const;
export type ClientFlagKey = (typeof CLIENT_FLAG_KEYS)[number];

/**
 * The switches that say closed while the feed is not part of the app, whatever their rows hold: here,
 * in the one reader, so that `Me.flags` tells an installed app the same as the refusal does.
 */
const CLOSED_WITH_FEED: ReadonlySet<AppFlagKey> = new Set(['posting_open', 'shares_open']);

/**
 * The switches of private chats, which say closed until the worker has made sure that this database did not
 * come back from a backup, or the reconciliation after a restore is through.
 */
const CLOSED_UNTIL_COMPARED: ReadonlySet<AppFlagKey> = new Set([
  'protected_chats',
  'protected_files',
  'protected_groups',
  'protected_linking',
  'protected_recovery',
]);

export type AppFlagState = { readonly enabled: boolean; readonly message: string | null };

/** An `app_flags` row the migration inserts is missing: an invariant failure, never a default. */
export class AppFlagMissingError extends Error {
  override readonly name = 'AppFlagMissingError';
  readonly key: AppFlagKey;

  constructor(key: AppFlagKey) {
    super('app flag row missing');
    this.key = key;
  }
}

export type StateSignup = 'allow' | 'withhold';
export type StateAgeMethod = 'store_signal_or_none' | 'store_signal_required';
export type StateRule = {
  state: string;
  signup: StateSignup;
  ageMethod: StateAgeMethod;
  candidateTools: boolean;
};

export type FlagReader = {
  /** The rules row of a state code, or null when the table has no row for it. */
  stateRule(state: string): Promise<StateRule | null>;
  /** True while every state_rules row has signup 'allow' and the age method 'store_signal_or_none' (candidate_tools plays no part, CTL-76). */
  stateRulesAtLaunchDefault(): Promise<boolean>;
  /** A switch's state; throws AppFlagMissingError when its row is missing. */
  appFlag(key: KillSwitchKey): Promise<AppFlagState>;
  /** True when the switch is on; throws AppFlagMissingError when its row is missing. */
  isOn(key: KillSwitchKey): Promise<boolean>;
  /** The seven user-facing switches, keyed by their app_flags key. */
  clientFlags(): Promise<Readonly<Record<ClientFlagKey, AppFlagState>>>;
  /** True once the first outside upload was recorded (D-556); read only before the one-time update. */
  outsideMediaSeen(): Promise<boolean>;
  /**
   * The state rules and switches as they are now, for a transaction to ask: call it before the
   * transaction opens. A cache reload takes a pool connection of its own, so enough transactions that
   * each hold one and wait for a reload would wait on each other for ever.
   */
  readAhead(): Promise<FlagsAhead>;
  /** Forgets both caches, so the next read loads its table again. */
  invalidate(): void;
};

/** What `readAhead` read; its answers come from memory and take no connection. */
export type FlagsAhead = Pick<FlagReader, 'stateRule' | 'isOn'>;

// `store_signal_or_dob` is the earlier name of `store_signal_or_none` (D-897). The table still stores
// the default under it, because the previous version of the code knows only that name, and it reads as
// the new one.
type StoredAgeMethod = StateAgeMethod | 'store_signal_or_dob';

type StateRuleDbRow = {
  state: string;
  signup: StateSignup;
  age_method: StoredAgeMethod;
  candidate_tools: boolean;
};

function ageMethodOf(stored: StoredAgeMethod): StateAgeMethod {
  return stored === 'store_signal_required' ? 'store_signal_required' : 'store_signal_or_none';
}

type AppFlagDbRow = { key: string; enabled: boolean; message: string | null; compared: boolean };

/**
 * One table read whole and kept for FLAG_CACHE_MS, timed by `clock`. Concurrent callers during a
 * reload share one query; a failed load rejects every waiting caller and keeps the previous
 * value, so the next call retries.
 */
function cachedTable<T>(
  clock: { now(): Date },
  load: () => Promise<T>,
): { current(): Promise<T>; invalidate(): void } {
  let loaded: { value: T; loadedAt: Date } | null = null;
  let inFlight: Promise<T> | null = null;
  return {
    current: () => {
      if (loaded !== null && clock.now().getTime() - loaded.loadedAt.getTime() < FLAG_CACHE_MS) {
        return Promise.resolve(loaded.value);
      }
      if (inFlight === null) {
        const loadedAt = clock.now();
        inFlight = load().then(
          (value) => {
            loaded = { value, loadedAt };
            inFlight = null;
            return value;
          },
          (error: unknown) => {
            inFlight = null;
            throw error;
          },
        );
      }
      return inFlight;
    },
    invalidate: () => {
      loaded = null;
    },
  };
}

const APP_FLAG_KEY_SET: ReadonlySet<string> = new Set(APP_FLAG_KEYS);

function isAppFlagKey(key: string): key is AppFlagKey {
  return APP_FLAG_KEY_SET.has(key);
}

/**
 * The one server reader of flags and per-state rules: each table is read whole and kept for
 * FLAG_CACHE_MS, timed by `clock`. Concurrent readers during a reload share one query; a failed
 * load rejects every waiting caller and keeps the previous values, so the next call retries.
 */
export function createFlagReader(db: Db, clock: { now(): Date }): FlagReader {
  const stateRules = cachedTable(clock, async (): Promise<ReadonlyMap<string, StateRule>> => {
    // The whole table, at most 57 rows: a full read is the plan, no index is needed.
    const rows = await db.execute<StateRuleDbRow>(
      sql`select state, signup, age_method, candidate_tools from state_rules`,
      'objects',
    );
    const rules = new Map<string, StateRule>();
    for (const row of rows) {
      rules.set(row.state, {
        state: row.state,
        signup: row.signup,
        ageMethod: ageMethodOf(row.age_method),
        candidateTools: row.candidate_tools,
      });
    }
    return rules;
  });

  const appFlags = cachedTable(clock, async (): Promise<ReadonlyMap<AppFlagKey, AppFlagState>> => {
    // The whole table, a dozen rows: a full read is the plan, no index is needed.
    const rows = await db.execute<AppFlagDbRow>(
      sql`select key, enabled, message, ${isMarkCompared} as compared from app_flags`,
      'objects',
    );
    const flags = new Map<AppFlagKey, AppFlagState>();
    for (const row of rows) {
      if (isAppFlagKey(row.key)) {
        const enabled = row.enabled && (row.compared || !CLOSED_UNTIL_COMPARED.has(row.key));
        flags.set(row.key, { enabled, message: row.message });
      }
    }
    return flags;
  });

  const stateIn = (flags: ReadonlyMap<AppFlagKey, AppFlagState>, key: AppFlagKey): AppFlagState => {
    const state = flags.get(key);
    if (state === undefined) {
      throw new AppFlagMissingError(key);
    }
    return CLOSED_WITH_FEED.has(key) && !feedOpen() ? { ...state, enabled: false } : state;
  };

  const flagOf = async (key: AppFlagKey): Promise<AppFlagState> =>
    stateIn(await appFlags.current(), key);

  return {
    stateRule: async (state) => (await stateRules.current()).get(state) ?? null,
    stateRulesAtLaunchDefault: async () => {
      for (const rule of (await stateRules.current()).values()) {
        if (rule.signup !== 'allow' || rule.ageMethod !== 'store_signal_or_none') {
          return false;
        }
      }
      return true;
    },
    appFlag: (key) => flagOf(key),
    isOn: async (key) => (await flagOf(key)).enabled,
    clientFlags: async () => {
      const entries = await Promise.all(
        CLIENT_FLAG_KEYS.map(async (key) => [key, await flagOf(key)] as const),
      );
      return Object.fromEntries(entries) as Record<ClientFlagKey, AppFlagState>;
    },
    outsideMediaSeen: async () => (await flagOf('outside_media_seen')).enabled,
    readAhead: async () => {
      const [rules, flags] = await Promise.all([stateRules.current(), appFlags.current()]);
      return {
        stateRule: (state) => Promise.resolve(rules.get(state) ?? null),
        // A missing row rejects, as it does on the reader itself.
        isOn: (key) =>
          new Promise((resolve) => {
            resolve(stateIn(flags, key).enabled);
          }),
      };
    },
    invalidate: () => {
      stateRules.invalidate();
      appFlags.invalidate();
    },
  };
}
