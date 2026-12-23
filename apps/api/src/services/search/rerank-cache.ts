import type { Db } from '@citizenrun/db';
import {
  GbdtModelFileSchema,
  SEARCH_RERANK_MODEL,
  compileGbdt,
  expectedModel,
} from '@citizenrun/shared';
import type { Clock, CompiledGbdt, GbdtModelFile, Logger } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { errorClassOf } from '../../lib/process-errors.ts';

// L-search step 4: the active search re-rank model of one API replica, read from model_versions at
// start and every 60 seconds. The read runs on the pool, never inside a request's transaction.
// Nothing is logged but the version and an error's class; a model's content never.

/** How often a running replica reads the active model. */
export const SEARCH_RERANK_POLL_MS = 60_000; // L-search, as L-model-cache

export type SearchRerankState = { version: string | null; model: CompiledGbdt | null };
export type SearchRerankCache = {
  /** The last model loaded; both null until an active search_rerank row parses and compiles. */
  current(): SearchRerankState;
  /**
   * Reloads when no load was attempted in the 60 seconds up to `now` (a load exactly 60 seconds
   * old still counts) or `now` is before the last attempt.
   */
  ensureFresh(now: Date): Promise<void>;
  /** One read now; joins a read already in flight. */
  reload(): Promise<void>;
  /** Reads once, then every SEARCH_RERANK_POLL_MS on an unref'd interval. */
  start(): void;
  /** Clears the interval. */
  stop(): void;
};

const BINARY_OBJECTIVE_PREFIX = 'binary sigmoid:'; // L-model-cache

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function sameCategories(
  actual: Readonly<Record<string, readonly string[]>>,
  expected: Readonly<Record<string, readonly string[]>>,
): boolean {
  const keys = Object.keys(expected).sort();
  return (
    sameList(Object.keys(actual).sort(), keys) &&
    keys.every((key) => sameList(actual[key] ?? [], expected[key] ?? []))
  );
}

/**
 * The file of an active row as a model the search may score with: a valid gbdt-v1 file named
 * search_rerank whose feature names (in order) and categories are those expectedModel gives, and
 * whose objective is binary. Anything else is null.
 */
export function toSearchRerankModel(value: unknown): GbdtModelFile | null {
  const parsed = GbdtModelFileSchema.safeParse(value);
  const expected = expectedModel(SEARCH_RERANK_MODEL);
  if (!parsed.success || expected === null) {
    return null;
  }
  const model = parsed.data;
  return model.name === SEARCH_RERANK_MODEL &&
    sameList(model.feature_names, expected.featureNames) &&
    sameCategories(model.categories, expected.categories) &&
    model.objective.startsWith(BINARY_OBJECTIVE_PREFIX)
    ? model
    : null;
}

/** The model cache over `deps.db` (the pool); importing or creating it starts nothing. */
export function createSearchRerankCache(deps: {
  db: Db;
  log: Logger;
  clock: Clock;
}): SearchRerankCache {
  let state: SearchRerankState = { version: null, model: null };
  let lastAttemptMs: number | null = null;
  let inFlight: Promise<void> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;

  const keepPrevious = (errorClass: string): void => {
    deps.log.warn('search_rerank_cache.reload_failed', { errorClass });
  };

  const read = async (): Promise<void> => {
    lastAttemptMs = deps.clock.now().getTime();
    let next: SearchRerankState = { version: null, model: null };
    try {
      const [row] = await deps.db.execute<{ version: string; model: unknown }>(
        sql`-- index: model_versions_one_active
select version, model from model_versions where status = 'active' and name = ${SEARCH_RERANK_MODEL}`,
        'objects',
      );
      if (row !== undefined) {
        const model = toSearchRerankModel(row.model);
        if (model === null) {
          keepPrevious('invalid_model');
          return;
        }
        next = { version: row.version, model: compileGbdt(model) };
      }
    } catch (error) {
      keepPrevious(errorClassOf(error));
      return;
    }
    if (next.version !== state.version) {
      deps.log.info('search_rerank_cache.changed', { version: next.version ?? 'none' });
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
      if (lastAttemptMs !== null) {
        const ageMs = now.getTime() - lastAttemptMs;
        if (ageMs >= 0 && ageMs <= SEARCH_RERANK_POLL_MS) {
          return;
        }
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
      }, SEARCH_RERANK_POLL_MS);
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
