// Shared parsing helpers for statewide appellate and trial-court judicial roster adapters.
// Keeps only non-contact judicial roster facts (judge name, court, district/division, role, and
// term dates); skips vacant, senior, retired, temporary, and non-judge entries.
import { nameKey } from '@citizenrun/shared';
import type { FetchClass } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { failureOf, hasUnsafeComma, holderName, words } from './types.ts';
import type { FetchedBody, HolderName } from './types.ts';

const BLOCKED_JUDGE_TEXT =
  /\b(?:vacant|vacancy|unfilled|open\s+seat|to\s+be\s+announced|tbd|tba|unknown|none|pending|senior|retired|retiring|emeritus|pro\s+tem|pro\s+tempore|temporary|interim|acting|commissioner|special\s+water\s+master|special\s+judge|hearing\s+officer|referee|mediator|administrator|clerk|staff|deceased|resigned)\b/iu;

const LEADING_HONORIFIC =
  /^(?:(?:The\s+)?Hon(?:orable)?\.?\s+|(?:Associate\s+|Deputy\s+|Vice\s+)?Chief\s+(?:Justice|Judge)\s+|Presiding\s+(?:Chief\s+)?Judge\s+|Acting\s+Chief\s+Judge\s+|Justice\s+|Judge\s+)+/iu;

const SUFFIX_RE = /^(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu;

const LOWER_PARTICLES = new Set([
  'de',
  'del',
  'della',
  'der',
  'di',
  'du',
  'da',
  'das',
  'dos',
  'el',
  'la',
  'las',
  'le',
  'los',
  'van',
  'von',
]);

/** Deterministic byte-order string comparator for stable row sorting. */
export function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** True when a raw name or title string indicates a vacancy, senior/retired status, or non-judge. */
export function isBlockedJudgeText(raw: string): boolean {
  return BLOCKED_JUDGE_TEXT.test(words(raw));
}

function titleCaseToken(token: string, isFirst: boolean): string {
  if (SUFFIX_RE.test(token.replace(/,$/u, ''))) {
    const clean = token.replace(/,$/u, '');
    const trailingComma = token.endsWith(',') ? ',' : '';
    if (/^jr\.?$/iu.test(clean)) return `Jr.${trailingComma}`;
    if (/^sr\.?$/iu.test(clean)) return `Sr.${trailingComma}`;
    return `${clean.toUpperCase()}${trailingComma}`;
  }
  if (/^[A-Z]\.(?:[A-Z]\.)*$/u.test(token)) return token;
  if (/^[A-Z]$/u.test(token)) return `${token}.`;
  const lower = token.toLowerCase();
  if (!isFirst && LOWER_PARTICLES.has(lower)) return lower;
  if (/^mc[a-z]{2,}$/u.test(lower)) {
    return `Mc${lower.charAt(2).toUpperCase()}${lower.slice(3)}`;
  }
  if (/^o'[a-z]{2,}$/u.test(lower)) {
    return `O'${lower.charAt(2).toUpperCase()}${lower.slice(3)}`;
  }
  return token
    .split('-')
    .map((part) => (part ? `${part.charAt(0).toUpperCase()}${part.slice(1).toLowerCase()}` : part))
    .join('-');
}

/** Converts an ALL-CAPS name (such as `SARAH HAWKINS WARREN` or `ADLEMAN, Jay`) to clean case. */
export function normalizeCasing(raw: string): string {
  const cleaned = words(raw);
  if (cleaned === '') return '';
  const letters = cleaned.replace(/[^A-Za-z]/gu, '');
  const isAllCaps = letters.length >= 2 && letters === letters.toUpperCase();
  if (!isAllCaps) return cleaned;
  return cleaned
    .split(' ')
    .map((tok, idx) => titleCaseToken(tok, idx === 0))
    .join(' ');
}

/**
 * Converts a `LAST, First [Middle]` string (including optional suffix) into `First [Middle] Last`.
 */
export function flipLastFirst(raw: string): string {
  const cleaned = words(raw);
  const commaIdx = cleaned.indexOf(',');
  if (commaIdx < 0) return normalizeCasing(cleaned);
  const lastPart = cleaned.slice(0, commaIdx).trim();
  const restPart = cleaned.slice(commaIdx + 1).trim();
  if (lastPart === '' || restPart === '') return normalizeCasing(cleaned);
  if (SUFFIX_RE.test(restPart)) {
    return `${normalizeCasing(lastPart)}, ${titleCaseToken(restPart, false)}`;
  }
  const normLast = normalizeCasing(lastPart);
  const normRest = normalizeCasing(restPart);
  return words(`${normRest} ${normLast}`);
}

/**
 * Strips leading judicial honorifics and parses a judge name into a validated `HolderName`.
 * Returns null if blocked, missing first/last name, or carrying an unsafe comma.
 */
export function parseJudgeName(raw: string): HolderName | null {
  const trimmed = words(raw).replace(/\s*\([^)]*\)\s*/gu, ' ');
  if (trimmed === '' || isBlockedJudgeText(trimmed)) return null;
  const stripped = words(trimmed.replace(LEADING_HONORIFIC, ''));
  if (stripped === '' || isBlockedJudgeText(stripped)) return null;
  const normalized = normalizeCasing(stripped).replace(/([A-Z]\.)([A-Z]\.)/gu, '$1 $2');
  const holder = holderName(normalized);
  if (
    holder === null ||
    holder.first === null ||
    holder.last === null ||
    hasUnsafeComma(normalized, holder) ||
    !nameKey(holder.first, holder.last)
  ) {
    return null;
  }
  return holder;
}

/** Extracts a `YYYY-MM-DD` ISO date from an ISO timestamp string, or null when absent/invalid. */
export function isoDatePrefix(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const match = /^(\d{4}-\d{2}-\d{2})/u.exec(raw.trim());
  return match?.[1] ?? null;
}

/** Fetches a URL with optional request headers and returns the stored body bytes. */
export async function fetchBodyWithHeaders(
  ctx: RunContext,
  url: string,
  opts: {
    readonly class: FetchClass;
    readonly maxBytes: number;
    readonly state: string;
    readonly headers?: Readonly<Record<string, string>>;
  },
): Promise<FetchedBody> {
  const result = await ctx.fetcher.fetch({
    url,
    class: opts.class,
    maxBytes: opts.maxBytes,
    state: opts.state,
    ...(opts.headers ? { headers: opts.headers } : {}),
  });
  if (result.kind === 'not_modified') return { kind: 'fetch_error', url };
  if (result.kind !== 'ok') return failureOf(url, result);
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) return { kind: 'fetch_error', url };
  return { kind: 'ok', url, finalUrl: result.finalUrl, bytes, contentType: result.contentType };
}
