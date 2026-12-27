// Open pull requests on `openstates/people` as a secondary early-change signal for state
// legislators. Lists open pull requests and paginates their changed-file lists across 100-file
// pages, recording only state-level counts and pull-request numbers.
//
// IMPORTANT: Automated pull requests in `openstates/people` contain errors (including prematurely
// retiring sitting members or assigning new ids). This module NEVER extracts or returns member
// names or person ids and NEVER creates, renames, replaces, or retires an officeholder on its own.
// Signals are strictly secondary corroboration alongside an official state roster or primary check.
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';

export const SOURCE_IDS = ['openstates-people'] as const;

export const OPENSTATES_PULLS_PER_PAGE = 100;
export const OPENSTATES_PULLS_URL =
  'https://api.github.com/repos/openstates/people/pulls?state=open&per_page=100';

/** Defensive page caps to bound GitHub API usage while covering multi-page PR file lists. */
const MAX_PULL_LIST_PAGES = 5;
const MAX_FILES_PAGES_PER_PULL = 30;
const DEFAULT_MAX_PULLS_TO_INSPECT = 50;

const LEGISLATURE_FILE = /^data\/([a-z]{2})\/legislature\/[^/]+\.yml$/;
const RETIRED_FILE = /^data\/([a-z]{2})\/retired\/[^/]+\.yml$/;

export type PullChangeKind = 'new_member' | 'retired_member' | 'modified_member' | 'removed_member';

/** One open pull request header from the GitHub pulls endpoint. */
export type OpenStatesPullMeta = {
  readonly number: number;
  readonly updatedAt: string;
  readonly draft: boolean;
};

/**
 * One state-level file-change signal from an open pull request. Carries state, pull number,
 * and change kind only — never a member's name or person id.
 */
export type OpenStatesPullSignal = {
  readonly pullNumber: number;
  readonly updatedAt: string;
  readonly state: string;
  readonly kind: PullChangeKind;
  /** Always true: pull-request signals may only corroborate an independent official source. */
  readonly secondRecordOnly: true;
};

/** Aggregated open pull-request signals for one state. */
export type StatePullSignalCounts = {
  readonly state: string;
  readonly openPullNumbers: readonly number[];
  readonly newestPullNumber: number;
  readonly newMember: number;
  readonly retiredMember: number;
  readonly modifiedMember: number;
  readonly removedMember: number;
  readonly totalSignals: number;
};

/** Result of one morning scan of open `openstates/people` pull requests. */
export type OpenStatesPullSummary = {
  readonly newestPullNumber: number | null;
  readonly inspectedPulls: number;
  readonly truncatedPulls: readonly number[];
  readonly byState: ReadonlyMap<string, StatePullSignalCounts>;
};

const PullMetaSchema = z.object({
  number: z.int().min(1),
  updated_at: z.string().min(10).max(40),
  draft: z.boolean().optional(),
});

const PullFileSchema = z.object({
  filename: z.string().min(1).max(500),
  status: z.enum(['added', 'removed', 'modified', 'renamed', 'copied', 'changed', 'unchanged']),
  previous_filename: z.string().min(1).max(500).optional(),
});

export function openStatesPullsPageUrl(page: number): string {
  return page <= 1 ? OPENSTATES_PULLS_URL : `${OPENSTATES_PULLS_URL}&page=${String(page)}`;
}

export function openStatesPullFilesUrl(pullNumber: number, page: number): string {
  return `https://api.github.com/repos/openstates/people/pulls/${String(pullNumber)}/files?per_page=${String(OPENSTATES_PULLS_PER_PAGE)}&page=${String(page)}`;
}

/** Parses one JSON page of open pull requests, dropping titles, bodies, and user handles. */
export function parseOpenStatesPullsPage(jsonText: string): OpenStatesPullMeta[] | null {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!Array.isArray(raw)) return null;
  const out: OpenStatesPullMeta[] = [];
  for (const item of raw) {
    const parsed = PullMetaSchema.safeParse(item);
    if (!parsed.success) continue;
    out.push({
      number: parsed.data.number,
      updatedAt: parsed.data.updated_at,
      draft: parsed.data.draft === true,
    });
  }
  return out;
}

/**
 * Classifies one changed file in an `openstates/people` pull request into a state-level signal,
 * dropping the file path (which embeds the person's name and UUID) immediately upon classification.
 */
export function classifyPullFile(file: {
  readonly filename: string;
  readonly status: string;
  readonly previous_filename?: string | undefined;
}): { readonly state: string; readonly kind: PullChangeKind } | null {
  const curLeg = LEGISLATURE_FILE.exec(file.filename);
  const curRet = RETIRED_FILE.exec(file.filename);
  const prevLeg = file.previous_filename ? LEGISLATURE_FILE.exec(file.previous_filename) : null;
  const prevRet = file.previous_filename ? RETIRED_FILE.exec(file.previous_filename) : null;

  // Ignore federal (`us`) files: Congress comes from congress-legislators and the House Clerk.
  const stateOf = (match: RegExpExecArray | null): string | null => {
    const st = match?.[1]?.toUpperCase() ?? null;
    return st === null || st === 'US' ? null : st;
  };

  if (file.status === 'renamed') {
    const prevLegState = stateOf(prevLeg);
    const curRetState = stateOf(curRet);
    if (prevLegState !== null && curRetState === prevLegState) {
      return { state: prevLegState, kind: 'retired_member' };
    }
    const prevRetState = stateOf(prevRet);
    const curLegState = stateOf(curLeg);
    if (prevRetState !== null && curLegState === prevRetState) {
      return { state: curLegState, kind: 'new_member' };
    }
    if (curLegState !== null) {
      return { state: curLegState, kind: 'modified_member' };
    }
    return null;
  }

  const legState = stateOf(curLeg);
  if (legState !== null) {
    if (file.status === 'added') return { state: legState, kind: 'new_member' };
    if (file.status === 'removed') return { state: legState, kind: 'removed_member' };
    if (file.status === 'modified' || file.status === 'changed') {
      return { state: legState, kind: 'modified_member' };
    }
    return null;
  }

  const retState = stateOf(curRet);
  if (retState !== null && file.status === 'added') {
    return { state: retState, kind: 'retired_member' };
  }

  return null;
}

/**
 * Parses one JSON page of a pull request's changed files. Returns `{ signals, rawCount }` where
 * `rawCount` is the total file count on the page (used to detect 100-file pagination boundaries).
 */
export function parseOpenStatesPullFilesPage(
  jsonText: string,
  pull: Pick<OpenStatesPullMeta, 'number' | 'updatedAt'>,
): { readonly signals: readonly OpenStatesPullSignal[]; readonly rawCount: number } | null {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!Array.isArray(raw)) return null;
  const signals: OpenStatesPullSignal[] = [];
  for (const item of raw) {
    const parsed = PullFileSchema.safeParse(item);
    if (!parsed.success) continue;
    const classified = classifyPullFile(parsed.data);
    if (classified === null) continue;
    signals.push({
      pullNumber: pull.number,
      updatedAt: pull.updatedAt,
      state: classified.state,
      kind: classified.kind,
      secondRecordOnly: true,
    });
  }
  return { signals, rawCount: raw.length };
}

/** Summarises classified pull-request signals by state code, dropping every raw file detail. */
export function summarizeOpenStatesPullSignals(
  signals: readonly OpenStatesPullSignal[],
  meta: {
    readonly newestPullNumber: number | null;
    readonly inspectedPulls: number;
    readonly truncatedPulls: readonly number[];
  },
): OpenStatesPullSummary {
  type Bucket = {
    pulls: Set<number>;
    newestPullNumber: number;
    newMember: number;
    retiredMember: number;
    modifiedMember: number;
    removedMember: number;
  };
  const acc = new Map<string, Bucket>();
  for (const signal of signals) {
    let bucket = acc.get(signal.state);
    if (bucket === undefined) {
      bucket = {
        pulls: new Set(),
        newestPullNumber: signal.pullNumber,
        newMember: 0,
        retiredMember: 0,
        modifiedMember: 0,
        removedMember: 0,
      };
      acc.set(signal.state, bucket);
    }
    bucket.pulls.add(signal.pullNumber);
    if (signal.pullNumber > bucket.newestPullNumber) {
      bucket.newestPullNumber = signal.pullNumber;
    }
    if (signal.kind === 'new_member') bucket.newMember += 1;
    else if (signal.kind === 'retired_member') bucket.retiredMember += 1;
    else if (signal.kind === 'modified_member') bucket.modifiedMember += 1;
    else bucket.removedMember += 1;
  }
  const byState = new Map<string, StatePullSignalCounts>();
  for (const [state, bucket] of [...acc.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    byState.set(state, {
      state,
      openPullNumbers: [...bucket.pulls].sort((a, b) => a - b),
      newestPullNumber: bucket.newestPullNumber,
      newMember: bucket.newMember,
      retiredMember: bucket.retiredMember,
      modifiedMember: bucket.modifiedMember,
      removedMember: bucket.removedMember,
      totalSignals:
        bucket.newMember + bucket.retiredMember + bucket.modifiedMember + bucket.removedMember,
    });
  }
  return {
    newestPullNumber: meta.newestPullNumber,
    inspectedPulls: meta.inspectedPulls,
    truncatedPulls: [...meta.truncatedPulls].sort((a, b) => a - b),
    byState,
  };
}

export type PullCorroborationResult = {
  /** Number of open PR signals touching this state. */
  readonly pullSignals: number;
  /** Highest open PR number touching this state, or null. */
  readonly newestPullNumber: number | null;
  /**
   * True ONLY when an independent official/primary record ALSO reports a change for this state
   * (`primaryChangeCount > 0`) AND an open PR has matching signals. Never true from a PR alone.
   */
  readonly corroborated: boolean;
  /**
   * Always false: open pull requests are never allowed to supply a standalone name or person id.
   */
  readonly canSeatAlone: false;
};

/**
 * Evaluates open pull-request signals for `state` alongside an independent primary change count
 * (from an official state list or merged archive comparison). Enforces that an open PR alone
 * never seats or retires a legislator.
 */
export function corroborateWithOpenStatesPulls(
  state: string,
  primaryChangeCount: number,
  pulls: OpenStatesPullSummary | null | undefined,
): PullCorroborationResult {
  const entry = pulls?.byState.get(state.toUpperCase());
  const pullSignals = entry?.totalSignals ?? 0;
  return {
    pullSignals,
    newestPullNumber: entry?.newestPullNumber ?? null,
    corroborated: primaryChangeCount > 0 && pullSignals > 0,
    canSeatAlone: false,
  };
}

export type LoadOpenStatesPullsOptions = {
  /** Only inspect pull requests with number strictly greater than this cursor. */
  readonly sincePullNumber?: number;
  /** Maximum number of open pull requests whose file lists are fetched in one run. */
  readonly maxPulls?: number;
};

async function fetchJsonText(ctx: RunContext, url: string): Promise<string | null> {
  const result = await ctx.fetcher.fetch({ url, class: 'api' });
  if (result.kind !== 'ok') {
    return null;
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    return null;
  }
  return Buffer.from(bytes).toString('utf8');
}

const memo = new WeakMap<object, Map<string, Promise<OpenStatesPullSummary | null>>>();

async function fetchOpenStatesPullSignals(
  ctx: RunContext,
  opts: LoadOpenStatesPullsOptions = {},
): Promise<OpenStatesPullSummary | null> {
  const sincePullNumber = opts.sincePullNumber ?? 0;
  const maxPulls = opts.maxPulls ?? DEFAULT_MAX_PULLS_TO_INSPECT;

  const openPulls: OpenStatesPullMeta[] = [];
  for (let page = 1; page <= MAX_PULL_LIST_PAGES; page += 1) {
    const text = await fetchJsonText(ctx, openStatesPullsPageUrl(page));
    if (text === null) {
      if (page === 1) return null;
      break;
    }
    const parsed = parseOpenStatesPullsPage(text);
    if (parsed === null) {
      if (page === 1) return null;
      break;
    }
    openPulls.push(...parsed);
    if (parsed.length < OPENSTATES_PULLS_PER_PAGE) break;
  }

  let newestPullNumber: number | null = null;
  for (const pr of openPulls) {
    if (newestPullNumber === null || pr.number > newestPullNumber) {
      newestPullNumber = pr.number;
    }
  }

  const toInspect = openPulls
    .filter((pr) => !pr.draft && pr.number > sincePullNumber)
    .sort((a, b) => b.number - a.number)
    .slice(0, maxPulls);

  const signals: OpenStatesPullSignal[] = [];
  const truncatedPulls: number[] = [];

  for (const pr of toInspect) {
    let hitCap = false;
    for (let page = 1; page <= MAX_FILES_PAGES_PER_PULL; page += 1) {
      const text = await fetchJsonText(ctx, openStatesPullFilesUrl(pr.number, page));
      if (text === null) break;
      const parsed = parseOpenStatesPullFilesPage(text, pr);
      if (parsed === null) break;
      signals.push(...parsed.signals);
      if (parsed.rawCount < OPENSTATES_PULLS_PER_PAGE) {
        break;
      }
      if (page === MAX_FILES_PAGES_PER_PULL) {
        hitCap = true;
      }
    }
    if (hitCap) {
      truncatedPulls.push(pr.number);
    }
  }

  return summarizeOpenStatesPullSignals(signals, {
    newestPullNumber,
    inspectedPulls: toInspect.length,
    truncatedPulls,
  });
}

/**
 * Loads open `openstates/people` pull-request change signals once per run id and bucket.
 * Never throws on GitHub API unavailability or rate limiting — returns null so the official
 * lists and merged repository archive proceed uninterrupted.
 */
export function loadOpenStatesPullSignals(
  ctx: RunContext,
  opts: LoadOpenStatesPullsOptions = {},
): Promise<OpenStatesPullSummary | null> {
  let runs = memo.get(ctx.bucket);
  if (runs === undefined) {
    runs = new Map();
    memo.set(ctx.bucket, runs);
  }
  const cacheKey = `${ctx.runId}:${String(opts.sincePullNumber ?? 0)}:${String(opts.maxPulls ?? DEFAULT_MAX_PULLS_TO_INSPECT)}`;
  let pending = runs.get(cacheKey);
  if (pending === undefined) {
    pending = fetchOpenStatesPullSignals(ctx, opts).catch(() => null);
    runs.set(cacheKey, pending);
  }
  return pending;
}
