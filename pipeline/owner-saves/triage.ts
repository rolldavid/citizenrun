// Programmatic triage for open `data/owner-saves.yaml` items: classifies every `closed: false`
// entry against `terms-decisions.yaml`, `sources.yaml`, and known blocked legal-code publishers
// so owner queues distinguish genuine legal/terms boundaries, CAPTCHA/WAF blocks, blocked third-
// party charter publishers, and items that warrant checking for automated open-data alternatives.
import { isBlockedLegalPublisherHost } from '../crawlers/charter-fallback.ts';
import type { OwnerSaveItem } from '../lib/data-files-owner-saves.ts';

export type TriageBucket =
  'terms_or_legal' | 'blocked_publisher' | 'captcha_or_waf' | 'needs_review';

export type SourceTriageHint = {
  readonly id: string;
  readonly url: string;
  readonly hosts?: readonly string[] | undefined;
  readonly owner_item?: string | null | undefined;
  readonly mode?: string | null | undefined;
  readonly mode_reason?: string | null | undefined;
  readonly reason?: string | null | undefined;
  readonly basis?: string | null | undefined;
};

export type TriagedOwnerItem = {
  readonly id: string;
  readonly state: string;
  readonly title: string;
  readonly url: string;
  readonly host: string | null;
  readonly bucket: TriageBucket;
  readonly rationale: string;
};

export type OwnerTriageSummary = {
  readonly total: number;
  readonly closed: number;
  readonly open: number;
  readonly byBucket: Readonly<Record<TriageBucket, readonly TriagedOwnerItem[]>>;
};

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

const TERMS_REASON_RE = /terms|copyright|5-14-3-3|prohibit|forbid/i;
const CHALLENGE_REASON_RE = /challenge|captcha|cloudflare|akamai|blocked|403/i;

function matchesSource(
  item: OwnerSaveItem,
  itemHost: string | null,
  source: SourceTriageHint,
): boolean {
  if (source.owner_item === item.id) return true;
  if (itemHost === null) return false;
  if (hostOf(source.url) === itemHost) return true;
  return (source.hosts ?? []).some((h) => h.toLowerCase() === itemHost);
}

/**
 * Classifies all open (`closed: false`) items from `owner-saves.yaml` into auditable buckets.
 * `termsRefusedHosts` comes from `data/crawl-registries/terms-decisions.yaml`; `sources` comes
 * from `data/sources.yaml`.
 */
export function triageOwnerSaves(input: {
  readonly items: readonly OwnerSaveItem[];
  readonly termsRefusedHosts: readonly string[];
  readonly sources: readonly SourceTriageHint[];
}): OwnerTriageSummary {
  const refused = new Set(input.termsRefusedHosts.map((h) => h.toLowerCase()));
  const byBucket: Record<TriageBucket, TriagedOwnerItem[]> = {
    terms_or_legal: [],
    blocked_publisher: [],
    captcha_or_waf: [],
    needs_review: [],
  };

  let closed = 0;
  for (const item of input.items) {
    if (item.closed) {
      closed += 1;
      continue;
    }
    const host = hostOf(item.url);
    const matched = input.sources.filter((s) => matchesSource(item, host, s));

    let bucket: TriageBucket = 'needs_review';
    let rationale =
      'No recorded terms refusal or WAF/CAPTCHA block; check for open-data automation.';

    if (host !== null && refused.has(host)) {
      bucket = 'terms_or_legal';
      rationale = `Host ${host} is explicitly refused in terms-decisions.yaml.`;
    } else if (host !== null && isBlockedLegalPublisherHost(host)) {
      bucket = 'blocked_publisher';
      rationale = `Commercial legal-code publisher (${host}) is Cloudflare/terms-blocked; prefer direct .gov PDFs or state bulk statute archives.`;
    } else if (
      matched.some(
        (s) =>
          s.mode_reason === 'terms_forbid' ||
          s.reason === 'terms' ||
          TERMS_REASON_RE.test(s.basis ?? ''),
      )
    ) {
      bucket = 'terms_or_legal';
      rationale = 'Matched source entry records a terms-of-use or statutory reuse restriction.';
    } else if (
      matched.some(
        (s) =>
          CHALLENGE_REASON_RE.test(s.mode_reason ?? '') ||
          CHALLENGE_REASON_RE.test(s.reason ?? '') ||
          CHALLENGE_REASON_RE.test(s.basis ?? ''),
      )
    ) {
      bucket = 'captcha_or_waf';
      rationale = 'Matched source entry records a CAPTCHA, Cloudflare, or Akamai access block.';
    }

    byBucket[bucket].push({
      id: item.id,
      state: item.state,
      title: item.title,
      url: item.url,
      host,
      bucket,
      rationale,
    });
  }

  return {
    total: input.items.length,
    closed,
    open: input.items.length - closed,
    byBucket: Object.freeze({
      terms_or_legal: Object.freeze(byBucket.terms_or_legal),
      blocked_publisher: Object.freeze(byBucket.blocked_publisher),
      captcha_or_waf: Object.freeze(byBucket.captcha_or_waf),
      needs_review: Object.freeze(byBucket.needs_review),
    }),
  };
}
