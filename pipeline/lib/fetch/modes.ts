// The collection mode of a URL: the register's rules and the host modes the runs recorded. Pure: no clock, no I/O.
import { collectPolicyCandidates, extractStaticPathPrefix, resolveModePolicy } from './policy.ts';

/** The collection modes, from the least strict to the strictest. */
export const SOURCE_MODES = ['http', 'browser', 'browser-local', 'manual'] as const;
export type SourceMode = (typeof SOURCE_MODES)[number];

/** Why a source has its mode, or why an `http` source has a gap (PIPE-data-registers). */
export const MODE_REASONS = [
  'script_rendered',
  'form_export',
  'postback_export',
  'json_app',
  'refused_plain_client',
  'challenge_honest_browser',
  'terms_forbid',
  'login_or_captcha',
  'not_enabled',
  'server_error',
  'page_missing',
  'unreachable',
] as const;
export type ModeReason = (typeof MODE_REASONS)[number];

/** The reasons an `http` row may carry: each explains a gap, not a mode. */
export const HTTP_GAP_REASONS: readonly ModeReason[] = [
  'not_enabled',
  'server_error',
  'page_missing',
  'unreachable',
];

/** The order of strictness: `manual` > `browser-local` > `browser` > `http`. */
export function modeRank(mode: SourceMode): number {
  return SOURCE_MODES.indexOf(mode);
}

/** The stricter of two modes. */
export function stricterMode(a: SourceMode, b: SourceMode): SourceMode {
  return modeRank(a) >= modeRank(b) ? a : b;
}

/** One register row's mode, as the URL-to-mode rules carry it. */
export type ModeRule = {
  readonly sourceId: string;
  readonly mode: SourceMode;
  readonly reason: ModeReason | null;
  /** The row's `mode_checked_on` (YYYY-MM-DD), or null. */
  readonly checkedOn: string | null;
  /** The row's `url`. */
  readonly url: string;
  /** The row's `url_template`, or null. */
  readonly urlTemplate: string | null;
  /** A `crawl_host` row's hosts, whose every URL the mode covers; empty for any other kind. */
  readonly hosts: readonly string[];
  /** The row's `terms_read_on` (YYYY-MM-DD), null when unread, or undefined when omitted. */
  readonly termsReadOn?: string | null;
  /** True when the register row sets `forbidden: true`. */
  readonly forbidden?: boolean;
  /** True when the register row sets `link_only: true`. */
  readonly linkOnly?: boolean;
};

export type PathPrefixRule = {
  readonly prefix: string;
  readonly rule: ModeRule;
};

/** The register's rules, indexed for lookup. */
export type ModeRules = {
  readonly byUrl: ReadonlyMap<string, readonly ModeRule[]>;
  readonly templates: readonly { readonly pattern: RegExp; readonly rule: ModeRule }[];
  readonly byHost: ReadonlyMap<string, readonly ModeRule[]>;
  readonly byPathPrefix?: ReadonlyMap<string, readonly PathPrefixRule[]>;
};

export const NO_MODE_RULES: ModeRules = Object.freeze({
  byUrl: new Map<string, readonly ModeRule[]>(),
  templates: Object.freeze([]),
  byHost: new Map<string, readonly ModeRule[]>(),
  byPathPrefix: new Map<string, readonly PathPrefixRule[]>(),
});

/** The pattern each URL template placeholder stands for (PIPE-data-registers). */
const PLACEHOLDER_PATTERNS: Readonly<Record<string, string>> = {
  '{yyyy}': '\\d{4}',
  '{yy}': '\\d{2}',
  '{yyyymmdd}': '\\d{8}',
  '{yyyy_mm_dd}': '\\d{4}_\\d{2}_\\d{2}',
};

const PLACEHOLDER = /(\{yyyy_mm_dd\}|\{yyyymmdd\}|\{yyyy\}|\{yy\})/;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A URL template as an anchored pattern over a URL's normalised form. */
export function templatePattern(template: string): RegExp {
  const source = template
    .split(PLACEHOLDER)
    .map((part) => PLACEHOLDER_PATTERNS[part] ?? escapeRegExp(part))
    .join('');
  return new RegExp(`^${source}$`);
}

/** A URL as the rules compare it: https, without its fragment; null when it is not a URL. */
export function normaliseUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol === 'http:') {
    url.protocol = 'https:';
  }
  url.hash = '';
  return url.href;
}

function pushValue<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key) ?? [];
  list.push(value);
  map.set(key, list);
}

/** Indexes the rules for `effectiveMode`, keeping their order. */
export function compileModeRules(rules: readonly ModeRule[]): ModeRules {
  const byUrl = new Map<string, ModeRule[]>();
  const byHost = new Map<string, ModeRule[]>();
  const byPathPrefix = new Map<string, PathPrefixRule[]>();
  const templates: { readonly pattern: RegExp; readonly rule: ModeRule }[] = [];
  for (const rule of rules) {
    const url = normaliseUrl(rule.url);
    if (url !== null) {
      pushValue(byUrl, url, rule);
    }
    const staticPrefix = extractStaticPathPrefix(rule.url);
    if (staticPrefix !== null && staticPrefix.path !== '/') {
      pushValue(
        byPathPrefix,
        staticPrefix.host,
        Object.freeze({ prefix: staticPrefix.path, rule }),
      );
    }
    if (rule.urlTemplate !== null) {
      templates.push(Object.freeze({ pattern: templatePattern(rule.urlTemplate), rule }));
    }
    for (const host of new Set(rule.hosts.map((name) => name.toLowerCase()))) {
      pushValue(byHost, host, rule);
    }
  }
  return Object.freeze({ byUrl, templates: Object.freeze(templates), byHost, byPathPrefix });
}

/** One host's entry of `pipeline-state/browser/host-modes.json`. */
export type HostModeEntry = {
  readonly mode: 'browser' | 'browser-local';
  readonly consecutive_challenges: number;
  readonly last_result: 'ok' | 'challenge' | 'error';
  readonly last_checked_at: string;
  /** When the host took its current `mode`. */
  readonly since: string;
  /** When a `browser-local` host becomes eligible for a single CI re-probe (1 day after `since`). */
  readonly next_probe_at?: string | undefined;
};

/** The host modes by lower-case host name. */
export type HostModes = Readonly<Record<string, HostModeEntry>>;

/** Consecutive challenges in CI that make a host `browser-local`. */
export const BROWSER_LOCAL_STRIKES = 2;

/** Cooldown before a `browser-local` host is eligible for a single clean CI re-probe (1 day). */
export const BROWSER_LOCAL_PROBE_MS = 24 * 60 * 60 * 1000;

/** Epoch ms when a `browser-local` host is next due for a clean CI re-probe (earlier of stored date and 1-day cooldown). */
export function browserLocalProbeAtMs(
  entry: Pick<HostModeEntry, 'since' | 'next_probe_at'> & {
    readonly last_checked_at?: string;
    readonly last_result?: HostModeEntry['last_result'];
    readonly consecutive_challenges?: number;
  },
): number {
  const anchor =
    entry.last_result === 'ok' && entry.consecutive_challenges === 0
      ? entry.since
      : (entry.last_checked_at ?? entry.since);
  const byCooldown = Date.parse(anchor) + BROWSER_LOCAL_PROBE_MS;
  return entry.next_probe_at !== undefined
    ? Math.min(Date.parse(entry.next_probe_at), byCooldown)
    : byCooldown;
}

/** True when a `browser-local` host's 1-day cooldown has expired and it may be re-probed once. */
export function isBrowserLocalProbeDue(entry: HostModeEntry, nowMs: number): boolean {
  return entry.mode === 'browser-local' && nowMs >= browserLocalProbeAtMs(entry);
}

/** True when either a `browser-local` or `browser` mark is due for a 1-day probe back to the register/http mode. */
export function isHostModeProbeDue(entry: HostModeEntry, nowMs: number): boolean {
  if (entry.mode === 'browser-local') return isBrowserLocalProbeDue(entry, nowMs);
  const anchor =
    entry.last_result === 'ok' && entry.consecutive_challenges === 0
      ? entry.since
      : entry.last_checked_at;
  return nowMs >= Date.parse(anchor) + BROWSER_LOCAL_PROBE_MS;
}

/**
 * A host's entry after one more result in CI: a challenge adds a strike, an `ok` resets the count
 * (and immediately clears a stale `browser` or `browser-local` mark when plain HTTP succeeded, or
 * after the 1-day cooldown expires), and an error changes neither. The first strike makes the host
 * `browser`, the second `browser-local` with a 1-day `next_probe_at` cooldown. A host with no entry
 * and no challenge has nothing to record: null.
 */
export function nextHostMode(
  previous: HostModeEntry | null,
  result: 'ok' | 'challenge' | 'error',
  nowIso: string,
  options?: { readonly via?: 'http' | 'browser' },
): HostModeEntry | null {
  if (result !== 'challenge') {
    if (previous === null) {
      return null;
    }
    if (
      result === 'ok' &&
      (options?.via === 'http' || isHostModeProbeDue(previous, Date.parse(nowIso)))
    ) {
      return null;
    }
    return {
      ...previous,
      consecutive_challenges: result === 'ok' ? 0 : previous.consecutive_challenges,
      last_result: result,
      last_checked_at: nowIso,
    };
  }
  const strikes = (previous?.consecutive_challenges ?? 0) + 1;
  const mode: HostModeEntry['mode'] =
    strikes >= BROWSER_LOCAL_STRIKES ? 'browser-local' : (previous?.mode ?? 'browser');
  const since = previous !== null && previous.mode === mode ? previous.since : nowIso;
  const nextProbeAt =
    mode === 'browser-local'
      ? new Date(Date.parse(nowIso) + BROWSER_LOCAL_PROBE_MS).toISOString()
      : undefined;
  return {
    mode,
    consecutive_challenges: strikes,
    last_result: 'challenge',
    last_checked_at: nowIso,
    since,
    ...(nextProbeAt === undefined ? {} : { next_probe_at: nextProbeAt }),
  };
}

export type EffectiveMode = {
  readonly mode: SourceMode;
  readonly sourceId: string | null;
  readonly reason: ModeReason | null;
};

const HTTP: EffectiveMode = Object.freeze({ mode: 'http', sourceId: null, reason: null });

export function effectiveMode(
  url: string,
  rules: ModeRules,
  hostModes: HostModes,
  nowMs?: number,
): EffectiveMode {
  const normalised = normaliseUrl(url);
  if (normalised === null) {
    return HTTP;
  }
  const host = new URL(normalised).hostname.toLowerCase();
  const candidates = collectPolicyCandidates(normalised, rules);
  const resolved = resolveModePolicy(normalised, rules);
  const fromRegister: EffectiveMode =
    resolved.sourceId === null
      ? HTTP
      : { mode: resolved.mode, sourceId: resolved.sourceId, reason: resolved.reason };
  const recorded = Object.hasOwn(hostModes, host) ? hostModes[host] : undefined;
  if (recorded === undefined || modeRank(recorded.mode) <= modeRank(fromRegister.mode)) {
    return fromRegister;
  }
  if (nowMs !== undefined && isHostModeProbeDue(recorded, nowMs)) {
    return fromRegister;
  }
  const since = recorded.since.slice(0, 10);
  if (candidates.some(({ rule }) => rule.checkedOn !== null && rule.checkedOn > since)) {
    return fromRegister;
  }
  return {
    mode: recorded.mode,
    sourceId: fromRegister.sourceId,
    reason: recorded.mode === 'browser-local' ? 'challenge_honest_browser' : 'refused_plain_client',
  };
}
