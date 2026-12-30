/**
 * Exa gap-closure pilot & verified lead discovery (5 proven high-ROI gap classes):
 *   1. missing_site         (lite, $0.004): missing/dead official sites for pop >= 2,500 units
 *   2. canvass_filing       (auto, $0.007): odd-year municipal canvasses & blind-state filing portals
 *   3. off_ballot_notice    (auto, $0.007): Class A cancellation/acclamation/appointment-in-lieu PDFs
 *   4. directory_gis_portal (auto, $0.007): county directories, CivicClerk portals, ArcGIS layers
 *   5. vacancy_writ         (auto, $0.007, last 30d): governor special-election writs & appointment
 *                                                     notices (leads only — NEVER mutates holders)
 *
 * Every candidate URL passes pre-fetch hygiene guards (safeHttpsUrl, isForbiddenHost /
 * forbiddenPlatformOfUrl, isSuspiciousDomain / isKnownParkedHost, isStaticNonRosterUrl where
 * applicable) plus optional live CitizenRunBot verification (--verify via validateWebsite +
 * confirmSiteIdentity). Raw Exa snippets are NEVER treated as ground truth.
 */
import { EXA_MICRO_USD_PER_USD } from '@citizenrun/ai';
import type { ExaSearchRequest, ExaSearchResult, ExaSearchType } from '@citizenrun/ai';
import { BJurisdictionSchema, IsoInstantSchema, SafeUrlSchema } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { z } from 'zod';
import { safeHttpsUrl } from '../crawl/bodies-discover.ts';
import { forbiddenPlatformOfUrl } from '../crawl/registry-schema.ts';
import { isSuspiciousDomain } from '../crawlers/domain-guard.ts';
import { confirmSiteIdentity } from '../crawlers/site-identity.ts';
import type { SiteIdentityUnit, SiteIdentityUnitKind } from '../crawlers/site-identity.ts';
import { decodeHtml } from '../crawlers/text-decode.ts';
import { isKnownParkedHost } from '../crawlers/website-hygiene.ts';
import { validateWebsite } from '../crawlers/website-validate.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { loadSources, sourceHostRules } from '../lib/data-files.ts';
import { isForbiddenHost } from '../lib/fetch/hosts.ts';
import type { SourceHostRules } from '../lib/fetch/hosts.ts';
import type { Fetcher } from '../lib/fetch/types.ts';
import { createPipelineExa, verifyExaHtmlNotBotBlocked } from '../lib/exa.ts';
import type { ExaBlockReason, PipelineExa } from '../lib/exa.ts';
import { ExaClockReasonSchema, evaluateExaSeatClock } from '../lib/exa-clock.ts';
import type { ExaSeatClockInput } from '../lib/exa-clock.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';
import { isStaticNonRosterUrl } from './collection/gap-ledger.ts';

export const EXA_GAP_CLASSES = [
  'missing_site',
  'canvass_filing',
  'off_ballot_notice',
  'directory_gis_portal',
  'vacancy_writ',
] as const;
export type ExaGapClass = (typeof EXA_GAP_CLASSES)[number];

/** Minimum population threshold for missing_site targets (skips tiny site-less rural townships). */
export const EXA_MIN_MISSING_SITE_POPULATION = 2_500;

/** Class A cancellation / acclamation / appointment-in-lieu statutory states. */
export const OFF_BALLOT_STATES: readonly string[] = Object.freeze([
  'CA',
  'CO',
  'AZ',
  'TX',
  'MT',
  'UT',
  'NV',
  'ID',
]);

/** Default lookback window in days for vacancy_writ freshness filtering. */
export const VACANCY_WRIT_LOOKBACK_DAYS = 30;

const STATE_NAME_BY_CODE: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(PIPELINE_STATES.map((row) => [row.code, row.name])),
);

const ALLOWED_LIVE_CONTENT_TYPE =
  /^(?:text\/html|application\/xhtml\+xml|application\/pdf|application\/json|application\/geo\+json|text\/plain|text\/csv|application\/xml|text\/xml)\b/i;

export type ExaPilotTarget = {
  readonly id: string;
  readonly gapClass: ExaGapClass;
  readonly state: string;
  /** Non-PII jurisdiction or topic label. */
  readonly label: string;
  readonly unitKind?: SiteIdentityUnitKind;
  readonly population?: number | null;
  readonly unit?: SiteIdentityUnit;
  readonly query: string;
  readonly searchType: ExaSearchType;
  readonly numResults?: number;
  readonly includeDomains?: readonly string[];
  readonly excludeDomains?: readonly string[];
  readonly startPublishedDate?: string;
  /** Optional time-bound seat/data-lane clock input evaluated before any Exa call. */
  readonly clock?: ExaSeatClockInput;
  /** Resolved seat-flip clock reason carried onto emitted leads. */
  readonly clockReason?: string;
  /** Free/discovered held URLs for this body/unit (enforces held-address-first gate). */
  readonly heldUrls?: readonly string[];
  /** Held URLs already read/attempted for free. */
  readonly readUrls?: ReadonlySet<string> | readonly string[];
  /** Optional unitKey or county GEOID for held-address registry lookup. */
  readonly unitKey?: string;
};

export type GuardDecision =
  | {
      readonly accepted: true;
      readonly normalizedUrl: string;
      readonly crawlable: boolean;
      readonly portalOnly: boolean;
    }
  | {
      readonly accepted: false;
      readonly reason:
        | 'invalid_url'
        | 'suspicious_domain'
        | 'parked_host'
        | 'forbidden_platform'
        | 'forbidden_host'
        | 'static_non_roster';
    };

export const ExaLeadVerificationSchema = z.enum([
  'identity_confirmed',
  'live_verified',
  'guard_passed_unverified',
  'portal_metadata_only',
]);
export type ExaLeadVerification = z.infer<typeof ExaLeadVerificationSchema>;

export const ExaLeadSchema = z.strictObject({
  target_id: z.string().min(1).max(120),
  gap_class: z.enum(EXA_GAP_CLASSES),
  state: z.string().regex(/^[A-Z]{2}$/),
  label: z.string().min(1).max(200),
  url: SafeUrlSchema,
  host: z.string().min(1).max(253),
  found_via: z.literal('exa_search'),
  search_type: z.enum(['lite', 'auto']),
  published_date: z.string().max(40).nullable(),
  verification: ExaLeadVerificationSchema,
  crawlable: z.boolean(),
  /** Time-bound seat-flip clock reason explaining why Exa fired for this target. */
  clock_reason: ExaClockReasonSchema.optional(),
  /** Safety invariant: Exa discovery emits leads only and NEVER mutates holders directly. */
  mutates_holders: z.literal(false),
  discovered_at: IsoInstantSchema,
});
export type ExaLead = z.infer<typeof ExaLeadSchema>;

export const ExaLeadsFileSchema = z.strictObject({
  run_id: z.string().min(1).max(64),
  generated_at: IsoInstantSchema,
  dry_run: z.boolean(),
  verify_live: z.boolean(),
  lead_count: z.number().int().min(0),
  leads: z.array(ExaLeadSchema).max(20_000),
});
export type ExaLeadsFile = z.infer<typeof ExaLeadsFileSchema>;

export const ExaGapClassSummarySchema = z.strictObject({
  gap_class: z.enum(EXA_GAP_CLASSES),
  search_type: z.enum(['lite', 'auto']),
  targets_selected: z.number().int().min(0),
  queries_attempted: z.number().int().min(0),
  cache_hits: z.number().int().min(0),
  live_requests: z.number().int().min(0),
  dry_run_planned: z.number().int().min(0),
  candidates_seen: z.number().int().min(0),
  guard_passed: z.number().int().min(0),
  guard_rejected: z.number().int().min(0),
  live_verified: z.number().int().min(0),
  identity_confirmed: z.number().int().min(0),
  verification_rejected: z.number().int().min(0),
  leads_emitted: z.number().int().min(0),
  cost_micro_usd: z.number().int().min(0),
  estimated_dry_run_micro_usd: z.number().int().min(0),
});
export type ExaGapClassSummary = z.infer<typeof ExaGapClassSummarySchema>;

export const ExaPilotReportSchema = z.strictObject({
  run_id: z.string().min(1).max(64),
  generated_at: IsoInstantSchema,
  dry_run: z.boolean(),
  verify_live: z.boolean(),
  states: z.array(z.string().regex(/^[A-Z]{2}$/)).max(60),
  gap_classes: z.array(z.enum(EXA_GAP_CLASSES)).max(10),
  total_targets: z.number().int().min(0),
  clock_skipped: z.number().int().min(0).optional(),
  total_live_requests: z.number().int().min(0),
  total_cache_hits: z.number().int().min(0),
  total_dry_run_planned: z.number().int().min(0),
  total_candidates: z.number().int().min(0),
  total_guard_passed: z.number().int().min(0),
  total_live_verified: z.number().int().min(0),
  total_leads: z.number().int().min(0),
  verified_hit_rate: z.number().min(0).max(1),
  spent_micro_usd: z.number().int().min(0),
  estimated_dry_run_micro_usd: z.number().int().min(0),
  stopped_reason: z.string().max(64).nullable(),
  by_class: z.array(ExaGapClassSummarySchema),
});
export type ExaPilotReport = z.infer<typeof ExaPilotReportSchema>;

export type ExaPilotOptions = {
  readonly states: readonly string[] | 'all';
  readonly gapClasses: readonly ExaGapClass[] | 'all';
  readonly maxRequests?: number;
  readonly maxDollars?: number;
  readonly verifyLive: boolean;
  readonly dryRun: boolean;
  /** Optional pre-built targets (for deterministic tests or custom target lists). */
  readonly targets?: readonly ExaPilotTarget[];
  /** Enforce free-first seat-flip clock gating on every target with a `clock` input (default true). */
  readonly freeFirst?: boolean;
  /** Optional injected budget-safe Exa client (defaults to createPipelineExa). */
  readonly exa?: PipelineExa;
  /** Optional injected host rules (defaults to loading data/sources.yaml). */
  readonly hostRules?: SourceHostRules;
  /** Optional fetcher override for live verification. */
  readonly fetcher?: Fetcher | null;
};

export type ExaPilotOutcome = {
  readonly report: ExaPilotReport;
  readonly leads: readonly ExaLead[];
  readonly markdown: string;
};

const EMPTY_HOST_RULES: SourceHostRules = Object.freeze({
  forbiddenHosts: [],
  resultsHosts: [],
  keyedApis: [],
});

/** Parses `--gap-classes` (`all` or comma-separated subset of EXA_GAP_CLASSES). */
export function parseGapClasses(raw: string | undefined): readonly ExaGapClass[] | null {
  if (raw === undefined || raw === 'all') {
    return EXA_GAP_CLASSES;
  }
  const allowed = new Set<string>(EXA_GAP_CLASSES);
  const out: ExaGapClass[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!allowed.has(trimmed)) {
      return null;
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed as ExaGapClass);
    }
  }
  return out.length === 0 ? null : out;
}

/** ISO YYYY-MM-DD date `days` before `at` in UTC. */
export function utcDateDaysAgo(at: Date, days: number): string {
  return new Date(at.getTime() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function isCivicClerkPortalHost(host: string): boolean {
  const lower = host.toLowerCase().replace(/\.$/, '');
  return lower.endsWith('.portal.civicclerk.com');
}

/**
 * Evaluates a single Exa candidate URL against all pre-fetch hygiene guards:
 *   1. safeHttpsUrl (https, valid URL, no credentials, no personal data)
 *   2. isSuspiciousDomain / isKnownParkedHost
 *   3. forbiddenPlatformOfUrl / isForbiddenHost (BoardDocs always rejected; CivicClerk portals
 *      never crawled directly and only recorded as metadata-only leads in directory_gis_portal)
 *   4. isStaticNonRosterUrl (applied to missing_site and directory_gis_portal)
 */
export function evaluateCandidateUrl(
  rawUrl: string,
  gapClass: ExaGapClass,
  hostRules: SourceHostRules,
): GuardDecision {
  const normalizedUrl = safeHttpsUrl(rawUrl);
  if (normalizedUrl === null) {
    return { accepted: false, reason: 'invalid_url' };
  }
  const host = new URL(normalizedUrl).hostname.toLowerCase();

  if (isSuspiciousDomain(host)) {
    return { accepted: false, reason: 'suspicious_domain' };
  }
  if (isKnownParkedHost(host)) {
    return { accepted: false, reason: 'parked_host' };
  }

  const forbiddenPlatform = forbiddenPlatformOfUrl(normalizedUrl);
  if (forbiddenPlatform !== null) {
    if (
      gapClass === 'directory_gis_portal' &&
      forbiddenPlatform === 'civicclerk' &&
      isCivicClerkPortalHost(host)
    ) {
      return { accepted: true, normalizedUrl, crawlable: false, portalOnly: true };
    }
    return { accepted: false, reason: 'forbidden_platform' };
  }

  if (isForbiddenHost(host, hostRules)) {
    return { accepted: false, reason: 'forbidden_host' };
  }

  if (
    (gapClass === 'missing_site' || gapClass === 'directory_gis_portal') &&
    isStaticNonRosterUrl(normalizedUrl)
  ) {
    return { accepted: false, reason: 'static_non_roster' };
  }

  return { accepted: true, normalizedUrl, crawlable: true, portalOnly: false };
}

function isMissingSiteEligible(unit: BJurisdiction): boolean {
  if (unit.ended_on !== null && unit.ended_on !== undefined) return false;
  if (unit.census_active === false) return false;
  if (
    unit.kind !== 'city' &&
    unit.kind !== 'county' &&
    unit.kind !== 'school_district' &&
    unit.kind !== 'special_district' &&
    unit.kind !== 'township'
  ) {
    return false;
  }
  if (unit.population === null || unit.population < EXA_MIN_MISSING_SITE_POPULATION) {
    return false;
  }
  if (unit.website === null) return true;
  return isSuspiciousDomain(unit.website) || isKnownParkedHost(unit.website);
}

function buildStateClassTargets(
  state: string,
  gapClasses: readonly ExaGapClass[],
  now: Date,
): ExaPilotTarget[] {
  const stateName = STATE_NAME_BY_CODE[state] ?? state;
  const targets: ExaPilotTarget[] = [];

  if (gapClasses.includes('canvass_filing')) {
    targets.push({
      id: `canvass:${state}:municipal`,
      gapClass: 'canvass_filing',
      state,
      label: `${stateName} odd-year municipal certified canvass and candidate filing portal`,
      query: `${stateName} municipal election certified canvass official results candidate filing list 2025 OR 2026`,
      searchType: 'auto',
      numResults: 5,
      includeDomains: ['.gov', '.us'],
    });
  }

  if (gapClasses.includes('off_ballot_notice') && OFF_BALLOT_STATES.includes(state)) {
    targets.push({
      id: `off-ballot:${state}:notices`,
      gapClass: 'off_ballot_notice',
      state,
      label: `${stateName} off-ballot election cancellation and appointment-in-lieu notices`,
      query: `${stateName} "notice of cancellation" OR "appointed in lieu of election" OR "elected by acclamation" municipal OR district 2025 OR 2026 filetype:pdf`,
      searchType: 'auto',
      numResults: 5,
      includeDomains: ['.gov', '.us'],
    });
  }

  if (gapClasses.includes('directory_gis_portal')) {
    targets.push({
      id: `directory-gis:${state}:elected-officials`,
      gapClass: 'directory_gis_portal',
      state,
      label: `${stateName} county elected officials directory and ArcGIS district layers`,
      query: `${stateName} county elected officials directory OR "FeatureServer" OR "MapServer" council districts OR wards 2025 OR 2026`,
      searchType: 'auto',
      numResults: 5,
      includeDomains: ['.gov', '.us', 'arcgis.com'],
    });
    targets.push({
      id: `directory-gis:${state}:civicclerk`,
      gapClass: 'directory_gis_portal',
      state,
      label: `${stateName} CivicClerk public meeting portals`,
      query: `${stateName} city council OR board of commissioners agenda`,
      searchType: 'auto',
      numResults: 5,
      includeDomains: ['portal.civicclerk.com'],
    });
  }

  if (gapClasses.includes('vacancy_writ')) {
    targets.push({
      id: `vacancy:${state}:writ`,
      gapClass: 'vacancy_writ',
      state,
      label: `${stateName} governor special election writ and council vacancy appointment notices`,
      query: `${stateName} governor "writ of election" OR "proclamation" "special election" OR "city council" "vacancy" "appointment" official`,
      searchType: 'auto',
      numResults: 5,
      includeDomains: ['.gov', '.us'],
      startPublishedDate: utcDateDaysAgo(now, VACANCY_WRIT_LOOKBACK_DAYS),
    });
  }

  return targets;
}

/**
 * Interleaves targets across gap classes so a single large class (e.g. missing_site) does not
 * starve the other 4 gap classes within a bounded pilot request cap.
 */
export function interleaveTargetsByClass(
  targets: readonly ExaPilotTarget[],
  gapClasses: readonly ExaGapClass[],
): ExaPilotTarget[] {
  const buckets = new Map<ExaGapClass, ExaPilotTarget[]>();
  for (const cls of gapClasses) {
    buckets.set(cls, []);
  }
  for (const target of targets) {
    buckets.get(target.gapClass)?.push(target);
  }
  const ordered: ExaPilotTarget[] = [];
  let remaining = true;
  let index = 0;
  while (remaining) {
    remaining = false;
    for (const cls of gapClasses) {
      const list = buckets.get(cls);
      const item = list?.[index];
      if (item !== undefined) {
        ordered.push(item);
        remaining = true;
      }
    }
    index += 1;
  }
  return ordered;
}

async function seedDefaultTargets(
  ctx: RunContext,
  states: readonly string[],
  gapClasses: readonly ExaGapClass[],
): Promise<ExaPilotTarget[]> {
  const seeded: ExaPilotTarget[] = [];

  if (gapClasses.includes('missing_site')) {
    const missingUnits: BJurisdiction[] = [];
    for (const state of states) {
      const rows = await loadStageRows(
        ctx,
        's01-base',
        state,
        'jurisdictions',
        BJurisdictionSchema,
      );
      if (rows === null) continue;
      for (const row of rows) {
        if (isMissingSiteEligible(row)) {
          missingUnits.push(row);
        }
      }
    }
    missingUnits.sort((a, b) => (b.population ?? 0) - (a.population ?? 0));
    for (const unit of missingUnits) {
      const stateName = STATE_NAME_BY_CODE[unit.state] ?? unit.state;
      const unitKind = unit.kind as SiteIdentityUnitKind;
      seeded.push({
        id: `missing-site:${unit.source_key}`,
        gapClass: 'missing_site',
        state: unit.state,
        label: `${unit.name}, ${unit.state}`,
        unitKind,
        population: unit.population,
        unit: {
          id: unit.source_key,
          name: unit.name,
          kind: unitKind,
          state: unit.state,
        },
        query: `${unit.name} ${stateName} official website`,
        searchType: 'lite',
        numResults: 5,
      });
    }
  }

  for (const state of states) {
    seeded.push(...buildStateClassTargets(state, gapClasses, ctx.now));
  }

  return interleaveTargetsByClass(seeded, gapClasses);
}

function significantNameTokens(name: string): string[] {
  const stop = new Set([
    'city',
    'town',
    'village',
    'borough',
    'county',
    'township',
    'district',
    'school',
    'unified',
    'independent',
    'public',
    'water',
    'fire',
    'special',
    'of',
    'the',
    'and',
  ]);
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/gu, ' ')
    .split(/\s+/u)
    .filter((t) => t.length >= 3 && !stop.has(t));
}

function engineNameMatchesHtml(name: string, html: string, finalUrl: string): boolean {
  const tokens = significantNameTokens(name);
  if (tokens.length === 0) return false;
  const hay = `${finalUrl.toLowerCase()} ${html.slice(0, 20_000).toLowerCase()}`;
  return tokens.every((token) => hay.includes(token));
}

async function verifyCandidateLive(
  ctx: RunContext,
  fetcher: Fetcher,
  target: ExaPilotTarget,
  candidateUrl: string,
  hostRules: SourceHostRules,
  exa: PipelineExa,
): Promise<
  | { readonly ok: true; readonly finalUrl: string; readonly verification: ExaLeadVerification }
  | { readonly ok: false; readonly reason: string }
> {
  if (exa.isBotBlockedHost(candidateUrl)) {
    return { ok: false, reason: 'bot_blocked' };
  }

  if (target.gapClass === 'missing_site') {
    const verdict = await validateWebsite(fetcher, candidateUrl, target.state, {
      bucket: ctx.bucket,
    });
    if (verdict.kind !== 'valid') {
      return { ok: false, reason: verdict.kind === 'unchecked' ? verdict.reason : 'invalid_site' };
    }
    if (exa.isBotBlockedHost(verdict.website)) {
      return { ok: false, reason: 'bot_blocked' };
    }
    if (target.unit !== undefined) {
      const fetched = await fetcher.fetch({
        url: verdict.website,
        class: 'crawl',
        state: target.state,
      });
      if (fetched.kind === 'ok' && fetched.status === 200) {
        const bytes = await ctx.bucket.getBytes(fetched.cacheKey);
        if (bytes !== null) {
          const html = decodeHtml(bytes, fetched.contentType);
          const botCheck = verifyExaHtmlNotBotBlocked(verdict.website, fetched.status, html, exa);
          if (!botCheck.ok) {
            return { ok: false, reason: 'bot_blocked' };
          }
          const identity = confirmSiteIdentity({
            unit: target.unit,
            finalUrl: verdict.website,
            homeHtml: html,
            engineNameOk: engineNameMatchesHtml(target.unit.name, html, verdict.website),
          });
          if (identity.accept) {
            return { ok: true, finalUrl: verdict.website, verification: 'identity_confirmed' };
          }
          return { ok: false, reason: identity.refused[0] ?? 'identity_unconfirmed' };
        }
      }
    }
    return { ok: true, finalUrl: verdict.website, verification: 'live_verified' };
  }

  // Non-missing_site document / portal / GIS / writ URLs: fetch via CitizenRunBot and verify HTTP 200 + guards.
  const fetched = await fetcher.fetch({
    url: candidateUrl,
    class: 'crawl',
    state: target.state,
  });
  if (fetched.kind !== 'ok') {
    return { ok: false, reason: fetched.kind };
  }
  if (fetched.status !== 200) {
    return { ok: false, reason: `http_${String(fetched.status)}` };
  }
  if (
    fetched.contentType !== null &&
    fetched.contentType !== '' &&
    !ALLOWED_LIVE_CONTENT_TYPE.test(fetched.contentType)
  ) {
    return { ok: false, reason: 'unexpected_content_type' };
  }
  // Soft-200 bot-challenge guard: inspect HTML even on HTTP 200 and mark bot-blocked hosts.
  if (
    fetched.contentType === null ||
    fetched.contentType === '' ||
    /html/i.test(fetched.contentType)
  ) {
    const bytes = await ctx.bucket.getBytes(fetched.cacheKey);
    if (bytes !== null) {
      const html = decodeHtml(bytes, fetched.contentType);
      const botCheck = verifyExaHtmlNotBotBlocked(fetched.finalUrl, fetched.status, html, exa);
      if (!botCheck.ok) {
        return { ok: false, reason: 'bot_blocked' };
      }
    }
  }
  const finalGuard = evaluateCandidateUrl(fetched.finalUrl, target.gapClass, hostRules);
  if (!finalGuard.accepted || !finalGuard.crawlable) {
    return { ok: false, reason: finalGuard.accepted ? 'non_crawlable_final' : finalGuard.reason };
  }
  return { ok: true, finalUrl: finalGuard.normalizedUrl, verification: 'live_verified' };
}

function toExaSearchRequest(target: ExaPilotTarget, now: Date): ExaSearchRequest {
  // Empirical lab rule: use startPublishedDate ONLY on vacancy_writ; omitting it on PDF/directory/
  // canvass/cancellation queries raises direct .gov certified PDF hit rate from 0% to ~90%.
  const startPublishedDate =
    target.gapClass === 'vacancy_writ'
      ? (target.startPublishedDate ?? utcDateDaysAgo(now, VACANCY_WRIT_LOOKBACK_DAYS))
      : undefined;
  // Empirical lab rule: keep missing_site as an open lite search (no .gov/.us domain restriction)
  // so legitimate .com/.org municipal sites are not dropped.
  const includeDomains = target.gapClass === 'missing_site' ? undefined : target.includeDomains;
  return {
    query: target.query,
    type: target.searchType,
    numResults: Math.min(target.numResults ?? 5, 10),
    ...(includeDomains !== undefined ? { includeDomains } : {}),
    ...(target.excludeDomains !== undefined ? { excludeDomains: target.excludeDomains } : {}),
    ...(startPublishedDate !== undefined ? { startPublishedDate } : {}),
  };
}

function formatUsd(microUsd: number): string {
  return `$${(microUsd / EXA_MICRO_USD_PER_USD).toFixed(4)}`;
}

/** Renders a concise, PII-free Markdown summary suitable for stdout and $GITHUB_STEP_SUMMARY. */
export function renderExaPilotMarkdown(report: ExaPilotReport): string {
  const mode = report.dry_run ? 'dry-run' : 'live';
  const hitPct = (report.verified_hit_rate * 100).toFixed(1);
  const lines = [
    `## Exa Discovery Pilot (\`${report.run_id}\`)`,
    '',
    `- **Mode:** \`${mode}\` | **Live verification:** \`${String(report.verify_live)}\` | **States:** ${String(report.states.length)}`,
    `- **Requests:** ${String(report.total_live_requests)} live, ${String(report.total_cache_hits)} cache hits, ${String(report.total_dry_run_planned)} dry-run planned`,
    `- **Leads:** ${String(report.total_leads)} emitted (${String(report.total_live_verified)} live-verified, ${hitPct}% verified hit rate)`,
    `- **Spend:** ${formatUsd(report.spent_micro_usd)}${report.dry_run ? ` (estimated dry-run: ${formatUsd(report.estimated_dry_run_micro_usd)})` : ''}${report.stopped_reason !== null ? ` | **Stopped:** \`${report.stopped_reason}\`` : ''}`,
    '',
    '| Gap Class | Type | Queries | Cache | Live | Candidates | Guard Pass | Verified | Leads | Cost (USD) |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];

  for (const row of report.by_class) {
    lines.push(
      `| \`${row.gap_class}\` | \`${row.search_type}\` | ${String(row.queries_attempted)} | ${String(row.cache_hits)} | ${String(row.live_requests)} | ${String(row.candidates_seen)} | ${String(row.guard_passed)} | ${String(row.live_verified)} | ${String(row.leads_emitted)} | ${formatUsd(row.cost_micro_usd)} |`,
    );
  }

  lines.push(
    `| **Total** | — | **${String(report.by_class.reduce((s, r) => s + r.queries_attempted, 0))}** | **${String(report.total_cache_hits)}** | **${String(report.total_live_requests)}** | **${String(report.total_candidates)}** | **${String(report.total_guard_passed)}** | **${String(report.total_live_verified)}** | **${String(report.total_leads)}** | **${formatUsd(report.spent_micro_usd)}** |`,
  );

  return `${lines.join('\n')}\n`;
}

function defaultClockReasonForGapClass(gapClass: ExaGapClass): string {
  switch (gapClass) {
    case 'missing_site':
      return 'dead_domain:missing_site_pilot';
    case 'canvass_filing':
      return 'post_certification:canvass_filing_pilot';
    case 'off_ballot_notice':
      return 'off_ballot_cancel:class_a_pilot';
    case 'directory_gis_portal':
      return 'annual_structural:directory_gis_portal_pilot';
    case 'vacancy_writ':
      return 'mid_term_vacancy:vacancy_writ_pilot';
  }
}

/**
 * Applies the Seat-Flip & Data-Lane Time-Bound Clock (`evaluateExaSeatClock`) to pilot targets,
 * enforcing free-first gating and stamping each accepted target with its exact `clockReason`.
 */
export function gatePilotTargetsByClock(
  targets: readonly ExaPilotTarget[],
  opts: { readonly freeFirst?: boolean } = {},
): {
  readonly accepted: readonly ExaPilotTarget[];
  readonly skipped: readonly { readonly targetId: string; readonly clockReason: string }[];
} {
  const freeFirst = opts.freeFirst ?? true;
  const accepted: ExaPilotTarget[] = [];
  const skipped: { targetId: string; clockReason: string }[] = [];

  for (const target of targets) {
    if (target.clock !== undefined && freeFirst) {
      const decision = evaluateExaSeatClock(target.clock);
      if (!decision.fire) {
        skipped.push({ targetId: target.id, clockReason: decision.clockReason });
        continue;
      }
      accepted.push({
        ...target,
        searchType: decision.searchType,
        ...(target.includeDomains === undefined && decision.includeDomains !== undefined
          ? { includeDomains: decision.includeDomains }
          : {}),
        ...(target.startPublishedDate === undefined && decision.startPublishedDate !== undefined
          ? { startPublishedDate: decision.startPublishedDate }
          : {}),
        clockReason: decision.clockReason,
      });
      continue;
    }
    accepted.push({
      ...target,
      clockReason: target.clockReason ?? defaultClockReasonForGapClass(target.gapClass),
    });
  }

  return { accepted, skipped };
}

/** Runs the Exa gap-closure pilot across selected states and gap classes and persists report + leads. */
export async function runExaPilot(
  ctx: RunContext,
  opts: ExaPilotOptions,
): Promise<ExaPilotOutcome> {
  const states: readonly string[] =
    opts.states === 'all' ? PIPELINE_STATES.map((s) => s.code) : opts.states;
  const gapClasses: readonly ExaGapClass[] =
    opts.gapClasses === 'all' ? EXA_GAP_CLASSES : opts.gapClasses;

  let hostRules = opts.hostRules;
  if (hostRules === undefined) {
    try {
      hostRules = sourceHostRules(await loadSources());
    } catch {
      hostRules = EMPTY_HOST_RULES;
    }
  }

  const exa =
    opts.exa ??
    createPipelineExa({
      bucket: ctx.bucket,
      env: ctx.env,
      log: ctx.log,
      runId: ctx.runId,
      dryRun: opts.dryRun,
      ...(opts.maxRequests !== undefined ? { maxRequestsPerRun: opts.maxRequests } : {}),
      ...(opts.maxDollars !== undefined ? { maxDollarsPerRun: opts.maxDollars } : {}),
      now: () => ctx.now,
    });

  const fetcher = opts.fetcher !== undefined ? opts.fetcher : ctx.fetcher;
  const rawTargets =
    opts.targets !== undefined ? opts.targets : await seedDefaultTargets(ctx, states, gapClasses);

  // Enforce population >= 2,500 filter on missing_site and state/class scoping even for custom targets.
  const stateSet = new Set(states);
  const classSet = new Set(gapClasses);
  const scopedTargets = rawTargets.filter((target) => {
    if (!stateSet.has(target.state) || !classSet.has(target.gapClass)) return false;
    if (
      target.gapClass === 'missing_site' &&
      target.population !== undefined &&
      (target.population === null || target.population < EXA_MIN_MISSING_SITE_POPULATION)
    ) {
      return false;
    }
    return true;
  });

  // Enforce free-first seat-flip clock gating on every target carrying a clock descriptor.
  const gated = gatePilotTargetsByClock(scopedTargets, {
    ...(opts.freeFirst !== undefined ? { freeFirst: opts.freeFirst } : {}),
  });
  const targets = gated.accepted;
  const clockSkipped = gated.skipped.length;

  type MutableSummary = {
    gap_class: ExaGapClass;
    search_type: ExaSearchType;
    targets_selected: number;
    queries_attempted: number;
    cache_hits: number;
    live_requests: number;
    dry_run_planned: number;
    candidates_seen: number;
    guard_passed: number;
    guard_rejected: number;
    live_verified: number;
    identity_confirmed: number;
    verification_rejected: number;
    leads_emitted: number;
    cost_micro_usd: number;
    estimated_dry_run_micro_usd: number;
  };

  const summaries = new Map<ExaGapClass, MutableSummary>();
  for (const cls of gapClasses) {
    summaries.set(cls, {
      gap_class: cls,
      search_type: cls === 'missing_site' ? 'lite' : 'auto',
      targets_selected: 0,
      queries_attempted: 0,
      cache_hits: 0,
      live_requests: 0,
      dry_run_planned: 0,
      candidates_seen: 0,
      guard_passed: 0,
      guard_rejected: 0,
      live_verified: 0,
      identity_confirmed: 0,
      verification_rejected: 0,
      leads_emitted: 0,
      cost_micro_usd: 0,
      estimated_dry_run_micro_usd: 0,
    });
  }
  for (const target of targets) {
    const s = summaries.get(target.gapClass);
    if (s !== undefined) s.targets_selected += 1;
  }

  const leads: ExaLead[] = [];
  const seenLeadKeys = new Set<string>();
  let stoppedReason: ExaBlockReason | null = null;

  for (const target of targets) {
    const summary = summaries.get(target.gapClass);
    if (summary === undefined) continue;

    summary.queries_attempted += 1;
    const outcome = await exa.search(toExaSearchRequest(target, ctx.now), {
      ...(target.heldUrls !== undefined ? { heldUrls: target.heldUrls } : {}),
      ...(target.readUrls !== undefined ? { readUrls: target.readUrls } : {}),
      ...(target.unitKey !== undefined ? { unitKey: target.unitKey } : {}),
    });
    if (!outcome.ok) {
      summary.cost_micro_usd += outcome.costMicroUsd;
      if (
        outcome.blocked &&
        outcome.reason !== 'held_address_unread' &&
        outcome.reason !== 'bot_blocked_host'
      ) {
        stoppedReason = outcome.reason;
        break;
      }
      continue;
    }

    if (outcome.cached) {
      summary.cache_hits += 1;
    } else if (outcome.dryRun) {
      summary.dry_run_planned += 1;
      summary.estimated_dry_run_micro_usd += outcome.estimatedMicroUsd;
    } else {
      summary.live_requests += 1;
      summary.cost_micro_usd += outcome.costMicroUsd;
    }

    const candidates: readonly ExaSearchResult[] = outcome.results;
    for (const candidate of candidates) {
      summary.candidates_seen += 1;
      const decision = evaluateCandidateUrl(candidate.url, target.gapClass, hostRules);
      if (!decision.accepted) {
        summary.guard_rejected += 1;
        continue;
      }
      summary.guard_passed += 1;

      let finalUrl = decision.normalizedUrl;
      let verification: ExaLeadVerification = decision.portalOnly
        ? 'portal_metadata_only'
        : 'guard_passed_unverified';

      if (opts.verifyLive && !opts.dryRun && decision.crawlable && fetcher !== null) {
        const verified = await verifyCandidateLive(
          ctx,
          fetcher,
          target,
          decision.normalizedUrl,
          hostRules,
          exa,
        );
        if (!verified.ok) {
          summary.verification_rejected += 1;
          continue;
        }
        finalUrl = verified.finalUrl;
        verification = verified.verification;
        summary.live_verified += 1;
        if (verification === 'identity_confirmed') {
          summary.identity_confirmed += 1;
        }
      }

      const dedupKey = `${target.gapClass}|${target.state}|${finalUrl}`;
      if (seenLeadKeys.has(dedupKey)) continue;
      seenLeadKeys.add(dedupKey);

      leads.push({
        target_id: target.id,
        gap_class: target.gapClass,
        state: target.state,
        label: target.label,
        url: finalUrl,
        host: new URL(finalUrl).hostname.toLowerCase(),
        found_via: 'exa_search',
        search_type: target.searchType,
        published_date: candidate.publishedDate,
        verification,
        crawlable: decision.crawlable,
        ...(target.clockReason !== undefined ? { clock_reason: target.clockReason } : {}),
        mutates_holders: false,
        discovered_at: ctx.now.toISOString(),
      });
      summary.leads_emitted += 1;
    }
  }

  await exa.flushAudit();

  const stats = exa.stats();
  const byClass = gapClasses.map((cls) => {
    const s = summaries.get(cls);
    if (s === undefined) {
      throw new Error(`missing summary for ${cls}`);
    }
    return s;
  });

  const totalCandidates = byClass.reduce((s, r) => s + r.candidates_seen, 0);
  const totalGuardPassed = byClass.reduce((s, r) => s + r.guard_passed, 0);
  const totalLiveVerified = byClass.reduce((s, r) => s + r.live_verified, 0);
  const verifiedHitRate =
    totalGuardPassed > 0
      ? opts.verifyLive && !opts.dryRun
        ? totalLiveVerified / totalGuardPassed
        : leads.length / totalGuardPassed
      : 0;

  const report: ExaPilotReport = {
    run_id: ctx.runId,
    generated_at: ctx.now.toISOString(),
    dry_run: opts.dryRun,
    verify_live: opts.verifyLive,
    states: [...states],
    gap_classes: [...gapClasses],
    total_targets: targets.length,
    clock_skipped: clockSkipped,
    total_live_requests: stats.liveRequests,
    total_cache_hits: stats.cacheHits,
    total_dry_run_planned: stats.dryRunPlanned,
    total_candidates: totalCandidates,
    total_guard_passed: totalGuardPassed,
    total_live_verified: totalLiveVerified,
    total_leads: leads.length,
    verified_hit_rate: Math.min(1, Math.max(0, verifiedHitRate)),
    spent_micro_usd: stats.spentMicroUsd,
    estimated_dry_run_micro_usd: stats.estimatedDryRunMicroUsd,
    stopped_reason: stoppedReason ?? stats.stoppedReason,
    by_class: byClass,
  };

  if (!opts.dryRun) {
    await ctx.bucket.putJson(bucketKeys.exaPilotReport(ctx.runId), report, ExaPilotReportSchema);
    await ctx.bucket.putJson(
      bucketKeys.exaLeads(ctx.runId),
      {
        run_id: ctx.runId,
        generated_at: ctx.now.toISOString(),
        dry_run: opts.dryRun,
        verify_live: opts.verifyLive,
        lead_count: leads.length,
        leads,
      },
      ExaLeadsFileSchema,
    );
  }

  ctx.log.info('exa_pilot.done', {
    dryRun: opts.dryRun,
    verifyLive: opts.verifyLive,
    liveRequests: report.total_live_requests,
    cacheHits: report.total_cache_hits,
    leads: report.total_leads,
    liveVerified: report.total_live_verified,
    spentMicroUsd: report.spent_micro_usd,
  });

  return {
    report,
    leads,
    markdown: renderExaPilotMarkdown(report),
  };
}
