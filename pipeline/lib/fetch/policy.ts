// Host and path policy resolution for source collection modes and terms gating.
// Hard compliance blocks (`forbidden`, `link_only`, `terms_forbid`, `mode: manual`) always win.
// Among non-blocking rules sharing a host, the most specific URL/path match wins so an unrelated
// provisional entry on another path cannot shadow a reviewed path-specific source. Pure.
import type { ModeReason, ModeRule, ModeRules, SourceMode } from './modes.ts';
import { modeRank, normaliseUrl } from './modes.ts';

/** How a register rule matched a request URL, from least to most specific. */
export type PolicyMatchKind = 'host_fallback' | 'host_root' | 'path_prefix' | 'exact';

const MATCH_RANK: Readonly<Record<PolicyMatchKind, number>> = {
  host_fallback: 0,
  host_root: 1,
  path_prefix: 2,
  exact: 3,
};

export type MatchedPolicyRule = {
  readonly rule: ModeRule;
  readonly matchKind: PolicyMatchKind;
  readonly pathLength: number;
  readonly order: number;
};

export type HostPolicyDecision = {
  readonly mode: SourceMode;
  readonly sourceId: string | null;
  readonly reason: ModeReason | null;
  readonly matchKind: PolicyMatchKind | null;
  readonly hardBlocked: boolean;
  readonly termsReadOn: string | null;
  readonly termsUnread: boolean;
};

const DEFAULT_DECISION: HostPolicyDecision = Object.freeze({
  mode: 'http',
  sourceId: null,
  reason: null,
  matchKind: null,
  hardBlocked: false,
  termsReadOn: null,
  termsUnread: false,
});

const DYNAMIC_SEGMENT = /[{<>}*]|%(?:7b|7d|3c|3e)/i;

function normalisePath(pathname: string): string {
  if (pathname === '' || pathname === '/') {
    return '/';
  }
  const trimmed = pathname.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

/**
 * Extracts the lower-case host and static path prefix of a source URL, stopping before any
 * placeholder segment (`{yyyy}`, `<YYYY_MM>`, `*`). Returns null for invalid URLs.
 */
export function extractStaticPathPrefix(
  rawUrl: string,
): { readonly host: string; readonly path: string } | null {
  const normalised = normaliseUrl(rawUrl);
  if (normalised === null) {
    return null;
  }
  const parsed = new URL(normalised);
  const rawSegments = parsed.pathname.split('/').filter((segment) => segment !== '');
  const staticSegments: string[] = [];
  for (const segment of rawSegments) {
    if (DYNAMIC_SEGMENT.test(segment)) {
      break;
    }
    staticSegments.push(segment);
  }
  const path = staticSegments.length === 0 ? '/' : `/${staticSegments.join('/')}`;
  return { host: parsed.hostname.toLowerCase(), path };
}

/**
 * True when `requestPath` equals `prefix` or sits under `prefix/` at a path segment boundary.
 * A root prefix (`/`) returns false because root matches are represented as `host_root`.
 */
export function pathMatchesPrefix(requestPath: string, prefix: string): boolean {
  const normPrefix = normalisePath(prefix);
  if (normPrefix === '/') {
    return false;
  }
  const normRequest = normalisePath(requestPath);
  return normRequest === normPrefix || normRequest.startsWith(`${normPrefix}/`);
}

/**
 * True when a rule represents a hard compliance or access block that must never be weakened by
 * another rule on the same host.
 */
export function isHardBlockRule(rule: ModeRule): boolean {
  return (
    rule.forbidden === true ||
    rule.linkOnly === true ||
    rule.mode === 'manual' ||
    rule.reason === 'terms_forbid'
  );
}

/** True when an `http` rule records a gap explanation rather than a working plain-HTTP override. */
export function isHttpGapRule(rule: ModeRule): boolean {
  return rule.mode === 'http' && rule.reason !== null;
}

function hardBlockStrength(rule: ModeRule): number {
  if (rule.forbidden === true || rule.linkOnly === true) {
    return 2;
  }
  if (rule.reason === 'terms_forbid') {
    return 1;
  }
  return 0;
}

function isRuleUnread(rule: ModeRule, unreadSourceIds?: ReadonlySet<string>): boolean {
  return (
    rule.termsReadOn === null ||
    (unreadSourceIds !== undefined && unreadSourceIds.has(rule.sourceId))
  );
}

function isRuleReviewed(rule: ModeRule, unreadSourceIds?: ReadonlySet<string>): boolean {
  return (
    typeof rule.termsReadOn === 'string' &&
    !(unreadSourceIds !== undefined && unreadSourceIds.has(rule.sourceId))
  );
}

function recordCandidate(
  byRule: Map<ModeRule, MatchedPolicyRule>,
  rule: ModeRule,
  matchKind: PolicyMatchKind,
  pathLength: number,
  order: number,
): void {
  const existing = byRule.get(rule);
  if (existing === undefined) {
    byRule.set(rule, { rule, matchKind, pathLength, order });
    return;
  }
  const rankDiff = MATCH_RANK[matchKind] - MATCH_RANK[existing.matchKind];
  if (rankDiff > 0 || (rankDiff === 0 && pathLength > existing.pathLength)) {
    byRule.set(rule, { rule, matchKind, pathLength, order: existing.order });
  }
}

/** Collects every rule in `rules` matching `url`, deduplicated per rule by highest specificity. */
export function collectPolicyCandidates(
  url: string,
  rules: ModeRules,
): readonly MatchedPolicyRule[] {
  const normalised = normaliseUrl(url);
  if (normalised === null) {
    return [];
  }
  const parsed = new URL(normalised);
  const host = parsed.hostname.toLowerCase();
  const requestPath = normalisePath(parsed.pathname);
  const requestPathLen = requestPath === '/' ? 0 : requestPath.length;
  const byRule = new Map<ModeRule, MatchedPolicyRule>();
  let order = 0;

  for (const rule of rules.byUrl.get(normalised) ?? []) {
    recordCandidate(byRule, rule, 'exact', requestPathLen, order);
    order += 1;
  }
  for (const entry of rules.templates) {
    if (entry.pattern.test(normalised)) {
      recordCandidate(byRule, entry.rule, 'exact', requestPathLen, order);
      order += 1;
    }
  }
  for (const entry of rules.byPathPrefix?.get(host) ?? []) {
    if (pathMatchesPrefix(requestPath, entry.prefix)) {
      recordCandidate(byRule, entry.rule, 'path_prefix', entry.prefix.length, order);
      order += 1;
    }
  }
  for (const rule of rules.byHost.get(host) ?? []) {
    const rulePrefix = extractStaticPathPrefix(rule.url);
    const kind: PolicyMatchKind =
      rulePrefix !== null && rulePrefix.host === host && rulePrefix.path === '/'
        ? 'host_root'
        : 'host_fallback';
    recordCandidate(byRule, rule, kind, 0, order);
    order += 1;
  }

  return [...byRule.values()].sort((a, b) => a.order - b.order);
}

function compareHardBlocks(a: MatchedPolicyRule, b: MatchedPolicyRule): number {
  const strength = hardBlockStrength(a.rule) - hardBlockStrength(b.rule);
  if (strength !== 0) {
    return strength;
  }
  const spec = MATCH_RANK[a.matchKind] - MATCH_RANK[b.matchKind];
  if (spec !== 0) {
    return spec;
  }
  const len = a.pathLength - b.pathLength;
  if (len !== 0) {
    return len;
  }
  return b.order - a.order;
}

function compareWorkingRules(
  a: MatchedPolicyRule,
  b: MatchedPolicyRule,
  unreadSourceIds?: ReadonlySet<string>,
): number {
  const spec = MATCH_RANK[a.matchKind] - MATCH_RANK[b.matchKind];
  if (spec !== 0) {
    return spec;
  }
  const len = a.pathLength - b.pathLength;
  if (len !== 0) {
    return len;
  }
  const rank = modeRank(a.rule.mode) - modeRank(b.rule.mode);
  if (rank !== 0) {
    return rank;
  }
  const reviewedDiff =
    Number(isRuleReviewed(a.rule, unreadSourceIds)) -
    Number(isRuleReviewed(b.rule, unreadSourceIds));
  if (reviewedDiff !== 0) {
    return reviewedDiff;
  }
  return b.order - a.order;
}

/**
 * Resolves the governing policy decision for `url` from register rules alone (before recorded
 * runtime host modes):
 * 1. Hard compliance blocks (`forbidden`, `link_only`, `terms_forbid`, `mode: manual`) always win.
 * 2. Among non-blocking rules, more specific path matches (`exact` > `path_prefix` > `host_root` >
 *    `host_fallback`, with longer prefixes beating shorter ones) win over less specific host rules,
 *    ignoring `http` gap-reason entries when a working rule applies.
 * 3. For `browser` decisions, `termsUnread` is false if an explicitly reviewed rule matches at
 *    equal or higher specificity on the same host.
 */
export function resolveModePolicy(
  url: string,
  rules: ModeRules,
  unreadSourceIds?: ReadonlySet<string>,
): HostPolicyDecision {
  const candidates = collectPolicyCandidates(url, rules);
  if (candidates.length === 0) {
    return DEFAULT_DECISION;
  }

  const hardBlocks = candidates.filter((candidate) => isHardBlockRule(candidate.rule));
  if (hardBlocks.length > 0) {
    const firstHard = hardBlocks[0];
    if (firstHard === undefined) {
      return DEFAULT_DECISION;
    }
    let best = firstHard;
    for (const next of hardBlocks.slice(1)) {
      if (compareHardBlocks(next, best) > 0) {
        best = next;
      }
    }
    return {
      mode: best.rule.mode,
      sourceId: best.rule.sourceId,
      reason: best.rule.reason,
      matchKind: best.matchKind,
      hardBlocked: true,
      termsReadOn: best.rule.termsReadOn ?? null,
      termsUnread: false,
    };
  }

  const working = candidates.filter((candidate) => !isHttpGapRule(candidate.rule));
  const pool = working.length > 0 ? working : candidates;
  const firstCandidate = pool[0];
  if (firstCandidate === undefined) {
    return DEFAULT_DECISION;
  }
  let best = firstCandidate;
  for (const next of pool.slice(1)) {
    if (compareWorkingRules(next, best, unreadSourceIds) > 0) {
      best = next;
    }
  }

  let termsUnread = false;
  if (best.rule.mode === 'browser' && isRuleUnread(best.rule, unreadSourceIds)) {
    const bestRank = MATCH_RANK[best.matchKind];
    const coveredByReviewed = working.some(
      (candidate) =>
        isRuleReviewed(candidate.rule, unreadSourceIds) &&
        (MATCH_RANK[candidate.matchKind] > bestRank ||
          (MATCH_RANK[candidate.matchKind] === bestRank &&
            candidate.pathLength >= best.pathLength)),
    );
    termsUnread = !coveredByReviewed;
  }

  return {
    mode: best.rule.mode,
    sourceId: best.rule.sourceId,
    reason: best.rule.reason,
    matchKind: best.matchKind,
    hardBlocked: false,
    termsReadOn: best.rule.termsReadOn ?? null,
    termsUnread,
  };
}

/** True when `url` is governed by an unread `browser` rule with no matching reviewed rule. */
export function isUrlTermsUnread(
  url: string,
  rules: ModeRules,
  unreadSourceIds: ReadonlySet<string>,
): boolean {
  if (unreadSourceIds.size === 0) {
    return false;
  }
  return resolveModePolicy(url, rules, unreadSourceIds).termsUnread;
}
