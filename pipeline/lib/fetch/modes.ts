// The collection mode of a URL (D-1005): the register's rules (PIPE-data-registers) and the host
// modes the runs recorded (PIPE-host-registry). Pure: no clock, no I/O.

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
};

/** The register's rules, indexed for lookup. */
export type ModeRules = {
  readonly byUrl: ReadonlyMap<string, readonly ModeRule[]>;
  readonly templates: readonly { readonly pattern: RegExp; readonly rule: ModeRule }[];
  readonly byHost: ReadonlyMap<string, readonly ModeRule[]>;
};

export const NO_MODE_RULES: ModeRules = Object.freeze({
  byUrl: new Map<string, readonly ModeRule[]>(),
  templates: Object.freeze([]),
  byHost: new Map<string, readonly ModeRule[]>(),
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

function pushTo<K>(map: Map<K, ModeRule[]>, key: K, rule: ModeRule): void {
  const list = map.get(key) ?? [];
  list.push(rule);
  map.set(key, list);
}

/** Indexes the rules for `effectiveMode`, keeping their order. */
export function compileModeRules(rules: readonly ModeRule[]): ModeRules {
  const byUrl = new Map<string, ModeRule[]>();
  const byHost = new Map<string, ModeRule[]>();
  const templates: { readonly pattern: RegExp; readonly rule: ModeRule }[] = [];
  for (const rule of rules) {
    const url = normaliseUrl(rule.url);
    if (url !== null) {
      pushTo(byUrl, url, rule);
    }
    if (rule.urlTemplate !== null) {
      templates.push(Object.freeze({ pattern: templatePattern(rule.urlTemplate), rule }));
    }
    for (const host of new Set(rule.hosts.map((name) => name.toLowerCase()))) {
      pushTo(byHost, host, rule);
    }
  }
  return Object.freeze({ byUrl, templates: Object.freeze(templates), byHost });
}

/** One host's entry of `pipeline-state/browser/host-modes.json` (PIPE-host-registry). */
export type HostModeEntry = {
  readonly mode: 'browser' | 'browser-local';
  readonly consecutive_challenges: number;
  readonly last_result: 'ok' | 'challenge' | 'error';
  readonly last_checked_at: string;
  /** When the host took its current `mode`. */
  readonly since: string;
};

/** The host modes by lower-case host name. */
export type HostModes = Readonly<Record<string, HostModeEntry>>;

/** Consecutive challenges in CI that make a host `browser-local`. */
export const BROWSER_LOCAL_STRIKES = 2;

/**
 * A host's entry after one more result in CI (PIPE-host-registry): a challenge adds a strike, an
 * `ok` resets the count and an error changes neither. The first strike makes the host `browser`,
 * the second `browser-local`, and the mode then stays until a register row checked later than
 * `since` decides the host again (see `effectiveMode`). A host with no entry and no challenge has
 * nothing to record: null.
 */
export function nextHostMode(
  previous: HostModeEntry | null,
  result: 'ok' | 'challenge' | 'error',
  nowIso: string,
): HostModeEntry | null {
  if (result !== 'challenge') {
    if (previous === null) {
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
  return {
    mode,
    consecutive_challenges: strikes,
    last_result: 'challenge',
    last_checked_at: nowIso,
    since: previous !== null && previous.mode === mode ? previous.since : nowIso,
  };
}

export type EffectiveMode = {
  readonly mode: SourceMode;
  readonly sourceId: string | null;
  readonly reason: ModeReason | null;
};

const HTTP: EffectiveMode = Object.freeze({ mode: 'http', sourceId: null, reason: null });

type Candidate = { readonly rule: ModeRule; readonly exact: boolean };

/**
 * The mode a URL is collected in (D-1005). A register row's mode covers its `url`, the URLs its
 * `url_template` matches and, on a `crawl_host` row, every URL on its hosts. When several rows
 * match, the strictest wins; between equally strict rows a URL match beats a host match, then the
 * register's order decides. A URL no row matches is `http`. The host's recorded mode then applies
 * when it is stricter, unless a matching row was checked on a later day than the host took that
 * mode: a stage has decided the host again.
 */
export function effectiveMode(url: string, rules: ModeRules, hostModes: HostModes): EffectiveMode {
  const normalised = normaliseUrl(url);
  if (normalised === null) {
    return HTTP;
  }
  const host = new URL(normalised).hostname.toLowerCase();
  const candidates: Candidate[] = [
    ...(rules.byUrl.get(normalised) ?? []).map((rule) => ({ rule, exact: true })),
    ...rules.templates
      .filter((entry) => entry.pattern.test(normalised))
      .map((entry) => ({ rule: entry.rule, exact: true })),
    ...(rules.byHost.get(host) ?? []).map((rule) => ({ rule, exact: false })),
  ];
  let best: Candidate | null = null;
  for (const candidate of candidates) {
    if (best === null) {
      best = candidate;
      continue;
    }
    const rank = modeRank(candidate.rule.mode) - modeRank(best.rule.mode);
    if (rank > 0 || (rank === 0 && candidate.exact && !best.exact)) {
      best = candidate;
    }
  }
  const fromRegister: EffectiveMode =
    best === null
      ? HTTP
      : { mode: best.rule.mode, sourceId: best.rule.sourceId, reason: best.rule.reason };
  const recorded = Object.hasOwn(hostModes, host) ? hostModes[host] : undefined;
  if (recorded === undefined || modeRank(recorded.mode) <= modeRank(fromRegister.mode)) {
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
