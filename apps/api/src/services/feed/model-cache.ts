import type { Db } from '@citizenrun/db';
import {
  FEED_RANKER_MODELS,
  GbdtModelFileSchema,
  compileGbdt,
  expectedModel,
} from '@citizenrun/shared';
import type { Clock, CompiledGbdt, FeedRanker, GbdtModelFile, Logger } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { errorClassOf } from '../../lib/process-errors.ts';

// L-model-cache: the active feed ranker models of one API replica, read from model_versions at
// start and every 60 seconds (R-033). The read runs on the pool, never inside a request's
// transaction. Nothing is logged but the versions and an error's class; a model's content never.

/** How often a running replica reads the active models. */
export const MODEL_CACHE_POLL_MS = 60_000; // L-model-cache

export type ActiveRankerVersions = { engage: string; deep: string; hide: string };
export type ModelCacheState = {
  active: ActiveRankerVersions | null;
  ranker: FeedRanker | null;
};
export type ModelCache = {
  /** The last set loaded; both null until three active models exist. */
  current(): ModelCacheState;
  /** Reloads when the last attempt is 60 seconds of the clock old or older, or there was none. */
  ensureFresh(now: Date): Promise<void>;
  /** One read now; joins a read already in flight. */
  reload(): Promise<void>;
  /** Reads once, then every MODEL_CACHE_POLL_MS on an unref'd interval. */
  start(): void;
  /** Clears the interval. */
  stop(): void;
};

/** A present active row whose model the cache cannot use; carries no model content. */
class ModelParseError extends Error {
  override readonly name = 'ModelParseError';

  constructor() {
    super('An active ranker model failed to parse.');
  }
}

const BINARY_OBJECTIVE_PREFIX = 'binary sigmoid:'; // L-model-cache

type RankerName = (typeof FEED_RANKER_MODELS)[number];

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function sameCategories(
  actual: Readonly<Record<string, readonly string[]>>,
  expected: Readonly<Record<string, readonly string[]>>,
): boolean {
  const actualKeys = Object.keys(actual).sort();
  const expectedKeys = Object.keys(expected).sort();
  if (!sameList(actualKeys, expectedKeys)) {
    return false;
  }
  return expectedKeys.every((key) => sameList(actual[key] ?? [], expected[key] ?? []));
}

/**
 * The model file of an active row when it is one the ranker can score: a valid gbdt-v1 file whose
 * name is the row's, whose feature names (in order) and categories are those expectedModel gives
 * for the name, and whose objective is binary. Anything else is null.
 */
export function toRankerModel(name: string, value: unknown): GbdtModelFile | null {
  const parsed = GbdtModelFileSchema.safeParse(value);
  if (!parsed.success) {
    return null;
  }
  const model = parsed.data;
  const expected = expectedModel(name);
  if (
    expected === null ||
    model.name !== name ||
    !sameList(model.feature_names, expected.featureNames) ||
    !sameCategories(model.categories, expected.categories) ||
    !model.objective.startsWith(BINARY_OBJECTIVE_PREFIX)
  ) {
    return null;
  }
  return model;
}

function compileRanker(name: string, value: unknown): CompiledGbdt {
  const model = toRankerModel(name, value);
  if (model === null) {
    throw new ModelParseError();
  }
  try {
    return compileGbdt(model);
  } catch {
    throw new ModelParseError();
  }
}

type ActiveRow = { name: string; version: string; model: unknown };

/** The state a successful read gives, or a throw when a present row fails to parse. */
function stateOf(rows: readonly ActiveRow[]): ModelCacheState {
  const byName = new Map<string, ActiveRow>();
  for (const row of rows) {
    byName.set(row.name, row);
  }
  // A present row that fails to parse keeps the previous set, even when the set is incomplete.
  const compiled = new Map<string, CompiledGbdt>();
  for (const row of byName.values()) {
    compiled.set(row.name, compileRanker(row.name, row.model));
  }
  const pick = (name: RankerName): { version: string; model: CompiledGbdt } | null => {
    const row = byName.get(name);
    const model = compiled.get(name);
    return row === undefined || model === undefined ? null : { version: row.version, model };
  };
  const engage = pick('feed_engage');
  const deep = pick('feed_deep');
  const hide = pick('feed_hide');
  if (engage === null || deep === null || hide === null) {
    return { active: null, ranker: null };
  }
  return {
    active: { engage: engage.version, deep: deep.version, hide: hide.version },
    ranker: { engage: engage.model, deep: deep.model, hide: hide.model },
  };
}

function sameActive(a: ActiveRankerVersions | null, b: ActiveRankerVersions | null): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return a.engage === b.engage && a.deep === b.deep && a.hide === b.hide;
}

/** The model cache over `deps.db` (the pool); importing or creating it starts nothing. */
export function createModelCache(deps: { db: Db; log: Logger; clock: Clock }): ModelCache {
  let state: ModelCacheState = { active: null, ranker: null };
  let lastAttemptMs: number | null = null;
  let inFlight: Promise<void> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;

  const read = async (): Promise<void> => {
    lastAttemptMs = deps.clock.now().getTime();
    let next: ModelCacheState;
    try {
      // index: model_versions_one_active (name where status = 'active')
      const rows = await deps.db.execute<ActiveRow>(
        sql`select name, version, model from model_versions
            where status = 'active' and name = any(${sql.param([...FEED_RANKER_MODELS])}::text[])`,
        'objects',
      );
      next = stateOf(rows);
    } catch (error) {
      deps.log.warn('model_cache.reload_failed', { errorClass: errorClassOf(error) });
      return;
    }
    if (!sameActive(state.active, next.active)) {
      deps.log.info('model_cache.changed', {
        engage: next.active?.engage ?? 'none',
        deep: next.active?.deep ?? 'none',
        hide: next.active?.hide ?? 'none',
      });
    }
    state = next;
  };

  const reload = (): Promise<void> => {
    if (inFlight === null) {
      inFlight = read().finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  };

  return {
    current: () => state,
    ensureFresh: async (now) => {
      if (lastAttemptMs !== null && now.getTime() - lastAttemptMs < MODEL_CACHE_POLL_MS) {
        return;
      }
      await reload();
    },
    reload,
    start: () => {
      if (timer !== null) {
        return;
      }
      void reload();
      timer = setInterval(() => {
        void reload();
      }, MODEL_CACHE_POLL_MS);
      timer.unref();
    },
    stop: () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    },
  };
}
