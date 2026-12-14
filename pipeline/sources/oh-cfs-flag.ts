import { appendAll } from '../lib/arrays.ts';
// Ohio's campaign finance system (launched 2026-11) is a single-page application whose public
// browse module (candidates, committees, contributions, expenditures, downloads) is switched off by
// the state behind a feature flag. Its menu answer, `PublicRole/GetPublicMenus`, carries the flag
// as `isFeatureEnable`. Until a flag is on, no answer exists to build a parser against: the check
// reads the flags and nothing else, and its source reads `not_enabled` (D-1005 item 1). The
// state's data portal also links voter files, which are never requested (refuse_paths).

/** The application's page, whose script asks for the menus. */
export const OH_CFS_APP_URL = 'https://campaignfinance.ohiosos.gov/';
/** The menu answer the application reads (the path read from the application in a capture). */
export const OH_CFS_MENUS_URL =
  'https://campaignfinanceapi.ohiosos.gov/api/PublicRole/GetPublicMenus';
export const OH_CFS_STATE = 'OH';
/** The menu answer is small: anything larger is not it. */
export const OH_CFS_MENUS_MAX_BYTES = 1_000_000;

/**
 * The register row's `refuse_paths` (regex sources, matched case-insensitively against a request's
 * path and query): the voter files and voter lists the state's portal links are never requested.
 */
export const OH_CFS_REFUSE_PATHS: readonly string[] = [
  'voter[-_ ]?(file|files|list|lists|roster|rosters|ftp|data)',
  'registered[-_ ]?voters?',
];

/** True when a request to `url` would be refused by OH_CFS_REFUSE_PATHS. */
export function ohRefusedPath(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const target = `${parsed.pathname}${parsed.search}`;
  return OH_CFS_REFUSE_PATHS.some((source) => new RegExp(source, 'i').test(target));
}

/** The feature flags of a menu answer: how many are on and how many off. */
export type FeatureFlags = { readonly enabled: number; readonly disabled: number };

/** Every boolean `isFeatureEnable` in the parsed answer, counted; null when the answer has none or is not JSON. */
export function readFeatureFlags(bytes: Uint8Array): FeatureFlags | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    return null;
  }
  let enabled = 0;
  let disabled = 0;
  const stack: unknown[] = [parsed];
  let visited = 0;
  while (stack.length > 0 && visited < 100_000) {
    const value = stack.pop();
    visited += 1;
    if (Array.isArray(value)) {
      appendAll(stack, value as unknown[]);
    } else if (typeof value === 'object' && value !== null) {
      for (const [key, inner] of Object.entries(value)) {
        if (key === 'isFeatureEnable' && typeof inner === 'boolean') {
          if (inner) {
            enabled += 1;
          } else {
            disabled += 1;
          }
        } else if (typeof inner === 'object' && inner !== null) {
          stack.push(inner);
        }
      }
    }
  }
  return enabled + disabled === 0 ? null : { enabled, disabled };
}

/**
 * The check's verdict: `enabled` when any flag is on (a follow-up package builds the parser),
 * `not_enabled` when every flag is off, `unreadable` when the answer carries no flag.
 */
export function ohCfsVerdict(bytes: Uint8Array): 'enabled' | 'not_enabled' | 'unreadable' {
  const flags = readFeatureFlags(bytes);
  if (flags === null) {
    return 'unreadable';
  }
  return flags.enabled > 0 ? 'enabled' : 'not_enabled';
}
