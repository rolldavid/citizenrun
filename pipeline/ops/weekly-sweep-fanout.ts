// Weekly known-address sweep address recovery, state routing, and shared-URL multi-unit fan-out.
// Preserves raw rows, publisher attribution, case-sensitive normalized fetch URLs, and all
// separate scope links so deduplicated HTTP fetches answer every attached unit and check.
import { createHash } from 'node:crypto';
import { IsoDateSchema, IsoInstantSchema, StateCodeSchema } from '@citizenrun/shared';
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { z } from 'zod';
import {
  classifySuspiciousDomain,
  classifySuspiciousPage,
  hasGovernmentWord,
} from '../crawlers/domain-guard.ts';

export const WEEKLY_SWEEP_SHARD_COUNT = 7;

/** States whose local boards turn over in early January; applies to turnover roster reads only. */
export const EARLY_JANUARY_TURNOVER_STATES: ReadonlySet<string> = new Set([
  'TX',
  'IN',
  'GA',
  'SD',
  'OK',
  'AR',
]);

export const EARLY_JANUARY_HANDOVER_AFTER_MD = '01-08';

export const SweepAddressSourceClassSchema = z.enum([
  'own',
  'list',
  'vendor',
  'new_discovery',
  'other',
]);
export type SweepAddressSourceClass = z.infer<typeof SweepAddressSourceClassSchema>;

export const SweepNewAddressKindSchema = z.enum([
  'roster page of one body',
  'board or meeting page',
  'home page',
]);
export type SweepNewAddressKind = z.infer<typeof SweepNewAddressKindSchema>;

export const SweepOfficeFamilySchema = z.enum([
  'municipal_board',
  'township_board',
  'school_board',
  'special_district_board',
  'county_board',
  'county_office',
  'court',
  'other',
]);
export type SweepOfficeFamily = z.infer<typeof SweepOfficeFamilySchema>;

export const SweepBodyKindSchema = z.enum([
  'city',
  'village',
  'town',
  'township',
  'borough',
  'county',
  'school_district',
  'special_district',
]);
export type SweepBodyKind = z.infer<typeof SweepBodyKindSchema>;

export const SweepExclusionReasonSchema = z.enum([
  'blank_state',
  'invalid_state',
  'invalid_url',
  'static_non_roster_url',
  'early_january_turnover_deferral',
  'access_refused_host',
]);
export type SweepExclusionReason = z.infer<typeof SweepExclusionReasonSchema>;

export const SweepNextActionSchema = z.enum([
  'identify_state_and_unit',
  'review_state_code',
  'repair_or_retire_url',
  'keep_excluded_non_roster',
  'recheck_after_handover',
  'seek_alternate_publisher',
  'verify_issuer_page_body_and_date',
]);
export type SweepNextAction = z.infer<typeof SweepNextActionSchema>;

const STATE_NAMES: Readonly<Record<string, string>> = Object.freeze({
  AL: 'alabama',
  AK: 'alaska',
  AZ: 'arizona',
  AR: 'arkansas',
  CA: 'california',
  CO: 'colorado',
  CT: 'connecticut',
  DE: 'delaware',
  DC: 'district of columbia',
  FL: 'florida',
  GA: 'georgia',
  HI: 'hawaii',
  ID: 'idaho',
  IL: 'illinois',
  IN: 'indiana',
  IA: 'iowa',
  KS: 'kansas',
  KY: 'kentucky',
  LA: 'louisiana',
  ME: 'maine',
  MD: 'maryland',
  MA: 'massachusetts',
  MI: 'michigan',
  MN: 'minnesota',
  MS: 'mississippi',
  MO: 'missouri',
  MT: 'montana',
  NE: 'nebraska',
  NV: 'nevada',
  NH: 'new hampshire',
  NJ: 'new jersey',
  NM: 'new mexico',
  NY: 'new york',
  NC: 'north carolina',
  ND: 'north dakota',
  OH: 'ohio',
  OK: 'oklahoma',
  OR: 'oregon',
  PA: 'pennsylvania',
  RI: 'rhode island',
  SC: 'south carolina',
  SD: 'south dakota',
  TN: 'tennessee',
  TX: 'texas',
  UT: 'utah',
  VT: 'vermont',
  VA: 'virginia',
  WA: 'washington',
  WV: 'west virginia',
  WI: 'wisconsin',
  WY: 'wyoming',
});

const STATIC_RESULTS_PATH_RE =
  /(?:\/(?:election[-_]?results?|canvass|ballot[-_]?results?|official[-_]?results?|certified[-_]?results?|historical[-_]?results?|past[-_]?elections?)(?:\/|$|\.)|(?:canvass|election[-_]?results?|statement[-_]?of[-_]?votes?).*\.(?:pdf|xlsx?|csv|txt)$)/iu;

const STATIC_LAW_PATH_RE =
  /(?:^|\/)(?:statutes?|ordinances?|municipal[-_]?code|city[-_]?code|town[-_]?code|charter|bylaws?|revised[-_]?code|compiled[-_]?statutes?|laws?|legislation|codified)(?:\/|$|\.)/iu;

const STATIC_LAW_HOST_RE =
  /(?:^|\.)(?:municode\.com|amlegal\.com|ecode360\.com|codepublishing\.com|generalcode\.com|justia\.com|law\.cornell\.edu|leginfo\.legislature\.ca\.gov|revisor\.mn\.gov)$/iu;

const STATIC_NEWS_PATH_RE =
  /(?:^|\/)(?:news|press[-_]?releases?|newsroom|articles?|blog|stories|media[-_]?releases?|announcements?\/\d{4}\/)(?:\/|$)/iu;

const STATIC_NEWS_HOST_RE =
  /(?:^|\.)(?:patch\.com|localnews|herald|tribune|gazette|chronicle|dailynews|newspaper|journal|press|sentinel|register|observer|telegraph|times)\.(?:com|org|net)$/iu;

/**
 * Normalizes an HTTP(S) URL for fetch deduplication and exact-URL lead recovery:
 * - lowercases scheme and hostname,
 * - omits default ports (`:80` for http, `:443` for https),
 * - supplies a missing root slash (`/`),
 * - preserves path case and query string verbatim,
 * - strips URL fragments (`#...`) because fragments are not transmitted over HTTP.
 */
export function normalizeSweepFetchUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (trimmed === '') return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  const scheme = parsed.protocol.toLowerCase();
  if (scheme !== 'http:' && scheme !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  if (host === '') return null;
  const defaultPort = scheme === 'http:' ? '80' : '443';
  const port = parsed.port !== '' && parsed.port !== defaultPort ? `:${parsed.port}` : '';
  const pathname = parsed.pathname === '' ? '/' : parsed.pathname;
  const search = parsed.search;
  return `${scheme}//${host}${port}${pathname}${search}`;
}

/** Returns the normalized lowercase hostname (without leading `www.`) for host-level policies. */
export function normalizedHostOf(rawUrl: string): string | null {
  const normalized = normalizeSweepFetchUrl(rawUrl);
  if (normalized === null) return null;
  try {
    return new URL(normalized).hostname.toLowerCase().replace(/^www\./u, '');
  } catch {
    return null;
  }
}

/** Returns true for static results, statutes/code, or news URLs that are not live rosters. */
export function isStaticNonRosterUrl(rawUrl: string): boolean {
  const normalized = normalizeSweepFetchUrl(rawUrl);
  if (normalized === null) return true;
  const parsed = new URL(normalized);
  const host = parsed.hostname.toLowerCase();
  const path = `${parsed.pathname}${parsed.search}`.toLowerCase();
  if (STATIC_LAW_HOST_RE.test(host) || STATIC_NEWS_HOST_RE.test(host)) return true;
  if (STATIC_RESULTS_PATH_RE.test(path)) return true;
  if (STATIC_LAW_PATH_RE.test(path)) return true;
  if (STATIC_NEWS_PATH_RE.test(path)) return true;
  return false;
}

/**
 * Returns the deferral release date (`YYYY-01-08`) for early-January turnover states during
 * Dec 20 through Jan 7, or null outside that window. Specific to turnover roster reads.
 */
export function earlyJanuaryDeferralDate(state: string, today: string): string | null {
  const upper = state.trim().toUpperCase();
  if (!EARLY_JANUARY_TURNOVER_STATES.has(upper)) return null;
  if (!IsoDateSchema.safeParse(today).success) return null;
  const year = Number.parseInt(today.slice(0, 4), 10);
  const md = today.slice(5, 10);
  if (md >= '12-20') {
    return `${String(year + 1)}-${EARLY_JANUARY_HANDOVER_AFTER_MD}`;
  }
  if (md >= '01-01' && md < EARLY_JANUARY_HANDOVER_AFTER_MD) {
    return `${String(year)}-${EARLY_JANUARY_HANDOVER_AFTER_MD}`;
  }
  return null;
}

/** True when an office family belongs to county offices or courts, scheduled strictly last. */
export function isCountyOfficeOrCourt(officeFamily: SweepOfficeFamily): boolean {
  return officeFamily === 'county_office' || officeFamily === 'court';
}

/**
 * Populates an explicit `SweepOfficeFamily` before applying the county/court priority rule,
 * using explicit input, unit-key metadata, body kind, office role, and URL hints in order.
 */
export function inferSweepOfficeFamily(input: {
  readonly explicit?: SweepOfficeFamily | null;
  readonly unitKey?: string | null;
  readonly officeFamilyByUnitKey?: ReadonlyMap<string, SweepOfficeFamily>;
  readonly bodyKind?: SweepBodyKind | null;
  readonly officeRole?: string | null;
  readonly url?: string | null;
}): SweepOfficeFamily {
  if (input.explicit !== undefined && input.explicit !== null) {
    return input.explicit;
  }
  if (input.unitKey !== undefined && input.unitKey !== null) {
    const mapped = input.officeFamilyByUnitKey?.get(input.unitKey);
    if (mapped !== undefined) return mapped;
  }

  const role = (input.officeRole ?? '').toLowerCase();
  if (
    /\b(?:court|judge|justice|magistrate|probate|surrogate|circuit|district\s+court)\b/u.test(role)
  ) {
    return 'court';
  }
  if (
    /\b(?:sheriff|assessor|treasurer|coroner|auditor|recorder|register\s+of\s+deeds|county\s+clerk|prosecutor|district\s+attorney|county\s+attorney)\b/u.test(
      role,
    )
  ) {
    return 'county_office';
  }
  if (
    /\b(?:county\s+commission|county\s+board|board\s+of\s+supervisors|fiscal\s+court)\b/u.test(role)
  ) {
    return 'county_board';
  }
  if (
    /\b(?:school\s+board|board\s+of\s+education|school\s+director|school\s+committee)\b/u.test(role)
  ) {
    return 'school_board';
  }
  if (/\b(?:township|trustee|supervisor)\b/u.test(role) && input.bodyKind === 'township') {
    return 'township_board';
  }
  if (
    /\b(?:selectboard|selectmen|city\s+council|town\s+council|village\s+board|borough\s+council|alderman|mayor)\b/u.test(
      role,
    )
  ) {
    return 'municipal_board';
  }

  if (input.bodyKind !== undefined && input.bodyKind !== null) {
    switch (input.bodyKind) {
      case 'city':
      case 'village':
      case 'town':
      case 'borough':
        return 'municipal_board';
      case 'township':
        return 'township_board';
      case 'school_district':
        return 'school_board';
      case 'special_district':
        return 'special_district_board';
      case 'county':
        break;
    }
  }

  const urlLow = (input.url ?? '').toLowerCase();
  if (/(?:\/courts?\/|judicial|superior-?court|probate-?court|district-?court)/u.test(urlLow)) {
    return 'court';
  }
  if (
    /(?:\/(?:sheriff|assessor|treasurer|coroner|recorder|county-?clerk|auditor|prosecutor)(?:\/|$|-))/u.test(
      urlLow,
    )
  ) {
    return 'county_office';
  }
  if (/(?:school|isd|usd|boe|board-of-education)/u.test(urlLow)) {
    return 'school_board';
  }
  if (/(?:township|twp)/u.test(urlLow)) {
    return 'township_board';
  }
  if (input.bodyKind === 'county') {
    return 'county_board';
  }
  return 'other';
}

export type ParsedStateCell =
  | { readonly kind: 'blank' }
  | { readonly kind: 'single'; readonly state: string }
  | {
      readonly kind: 'multi';
      readonly states: readonly string[];
      readonly invalidTokens: readonly string[];
    }
  | { readonly kind: 'invalid'; readonly invalidTokens: readonly string[] };

const VALID_STATE_CODES: ReadonlySet<string> = new Set(Object.keys(STATE_NAMES));

function isKnownStateCode(token: string): boolean {
  return StateCodeSchema.safeParse(token).success && VALID_STATE_CODES.has(token);
}

/**
 * Parses a sweep state cell without discarding blank or multi-state values.
 * Recognizes delimiters `;`, `,`, `|`, `/`, and whitespace.
 */
export function parseSweepStateCell(rawState: string | null | undefined): ParsedStateCell {
  const trimmed = (rawState ?? '').trim();
  if (trimmed === '') return { kind: 'blank' };

  const tokens = trimmed
    .split(/[;,|/\s]+/u)
    .map((t) => t.trim().toUpperCase())
    .filter((t) => t !== '');

  const valid = new Set<string>();
  const invalid: string[] = [];
  for (const token of tokens) {
    if (isKnownStateCode(token)) {
      valid.add(token);
    } else {
      invalid.push(token);
    }
  }

  const sortedValid = [...valid].sort();
  if (sortedValid.length === 0) {
    return { kind: 'invalid', invalidTokens: invalid };
  }
  if (sortedValid.length === 1 && invalid.length === 0) {
    return { kind: 'single', state: sortedValid[0] ?? '' };
  }
  return { kind: 'multi', states: sortedValid, invalidTokens: invalid };
}

export type SweepUnitCheck = {
  readonly checkId: string;
  readonly field: string;
  readonly expectedHeading?: string;
  readonly expectedPlaceName?: string;
  readonly expectedState: string;
  readonly expectedBodyKind?: SweepBodyKind;
  readonly expectedOfficeRole?: string;
  readonly expectedDistrict?: string;
  readonly expectedReportingPeriod?: string;
};

export type RawSweepAddressRow = {
  readonly rowId?: string;
  readonly address: string;
  readonly state: string;
  readonly unitKey?: string | null;
  readonly publisher?: string | null;
  readonly addressClass?: SweepAddressSourceClass;
  readonly turn?: 1 | 2 | 3;
  readonly openSeats?: number;
  readonly hostInCode?: boolean;
  readonly officeFamily?: SweepOfficeFamily | null;
  readonly bodyKind?: SweepBodyKind | null;
  readonly placeName?: string | null;
  readonly officeRole?: string | null;
  readonly district?: string | null;
  readonly reportingPeriod?: string | null;
  readonly newAddressKind?: SweepNewAddressKind;
  readonly requiresSiteCheck?: boolean;
  readonly checks?: readonly SweepUnitCheck[];
  readonly rawRow?: Readonly<Record<string, string>>;
};

export type SweepScopeLink = {
  readonly scopeId: string;
  readonly normalizedFetchUrl: string;
  readonly rawAddress: string;
  readonly publisher: string | null;
  readonly state: string;
  readonly unitKey: string | null;
  readonly officeFamily: SweepOfficeFamily;
  readonly bodyKind: SweepBodyKind | null;
  readonly placeName: string | null;
  readonly officeRole: string | null;
  readonly district: string | null;
  readonly reportingPeriod: string | null;
  readonly addressClass: SweepAddressSourceClass;
  readonly turn: 1 | 2 | 3;
  readonly openSeats: number;
  readonly hostInCode: boolean;
  readonly requiresSiteCheck: boolean;
  readonly sourceOrigin: 'direct' | 'split_multi_state' | 'recovered_exact_url';
  readonly newAddressKind?: SweepNewAddressKind;
  readonly checks: readonly SweepUnitCheck[];
  readonly rawRow: Readonly<Record<string, string>>;
};

export type SweepExcludedRow = {
  readonly rowId: string;
  readonly rawAddress: string;
  readonly normalizedFetchUrl: string | null;
  readonly publisher: string | null;
  readonly stateRaw: string;
  readonly unitKey: string | null;
  readonly reason: SweepExclusionReason;
  readonly nextAction: SweepNextAction;
  readonly deferredUntil: string | null;
  readonly detail: string;
  readonly rawRow: Readonly<Record<string, string>>;
};

export type SweepIngestResult = {
  readonly totalInputRows: number;
  readonly scopeLinks: readonly SweepScopeLink[];
  /** Blank-state inputs routed for explicit state & unit identification rather than dropped. */
  readonly needsStateIdentification: readonly SweepExcludedRow[];
  /** All other excluded or deferred rows with explicit reason and next action. */
  readonly excluded: readonly SweepExcludedRow[];
  readonly splitMultiStateInputCount: number;
  readonly splitMultiStateChildCount: number;
};

function defaultCheckForScope(input: {
  readonly scopeId: string;
  readonly state: string;
  readonly placeName: string | null;
  readonly bodyKind: SweepBodyKind | null;
  readonly officeRole: string | null;
  readonly district: string | null;
  readonly reportingPeriod: string | null;
}): SweepUnitCheck {
  return {
    checkId: `${input.scopeId}:roster`,
    field: 'officeholders',
    expectedState: input.state,
    ...(input.placeName !== null ? { expectedPlaceName: input.placeName } : {}),
    ...(input.bodyKind !== null ? { expectedBodyKind: input.bodyKind } : {}),
    ...(input.officeRole !== null ? { expectedOfficeRole: input.officeRole } : {}),
    ...(input.district !== null ? { expectedDistrict: input.district } : {}),
    ...(input.reportingPeriod !== null ? { expectedReportingPeriod: input.reportingPeriod } : {}),
  };
}

function buildRefusedHostSet(refusedHosts?: ReadonlySet<string> | readonly string[]): Set<string> {
  const set = new Set<string>();
  if (refusedHosts === undefined) return set;
  for (const host of refusedHosts) {
    const cleaned = host
      .trim()
      .toLowerCase()
      .replace(/^www\./u, '');
    if (cleaned !== '') set.add(cleaned);
  }
  return set;
}

/**
 * Ingests raw weekly-sweep rows without silently dropping blank-state or multi-state inputs:
 * - Preserves raw row, publisher, normalized fetch URL, and every scope link;
 * - Routes blank-state rows to `needsStateIdentification` with explicit reason and next action;
 * - Splits multi-state scopes into child scope links sharing one deduplicated fetch URL;
 * - Populates `officeFamily` for every admitted scope link before priority sorting.
 */
export function ingestSweepAddressRows(
  rows: readonly RawSweepAddressRow[],
  options?: {
    readonly day?: string;
    readonly officeFamilyByUnitKey?: ReadonlyMap<string, SweepOfficeFamily>;
    readonly refusedHosts?: ReadonlySet<string> | readonly string[];
    readonly applyEarlyJanuaryDeferral?: boolean;
  },
): SweepIngestResult {
  const scopeLinks: SweepScopeLink[] = [];
  const needsStateIdentification: SweepExcludedRow[] = [];
  const excluded: SweepExcludedRow[] = [];
  const refusedSet = buildRefusedHostSet(options?.refusedHosts);
  const applyDeferral = options?.applyEarlyJanuaryDeferral ?? true;

  let splitMultiStateInputCount = 0;
  let splitMultiStateChildCount = 0;

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (row === undefined) continue;
    const rowId = row.rowId ?? `row-${String(i + 1)}`;
    const rawRow: Readonly<Record<string, string>> = row.rawRow ?? {
      address: row.address,
      state: row.state,
      ...(row.unitKey ? { unit_key: row.unitKey } : {}),
      ...(row.publisher ? { publisher: row.publisher } : {}),
    };
    const publisher =
      row.publisher !== undefined && row.publisher !== null && row.publisher.trim() !== ''
        ? row.publisher.trim()
        : normalizedHostOf(row.address);
    const normalizedUrl = normalizeSweepFetchUrl(row.address);

    if (normalizedUrl === null) {
      excluded.push({
        rowId,
        rawAddress: row.address,
        normalizedFetchUrl: null,
        publisher,
        stateRaw: row.state,
        unitKey: row.unitKey ?? null,
        reason: 'invalid_url',
        nextAction: 'repair_or_retire_url',
        deferredUntil: null,
        detail: 'address is empty or not a valid http(s) URL',
        rawRow,
      });
      continue;
    }

    const host = normalizedHostOf(normalizedUrl);
    if (host !== null && refusedSet.has(host)) {
      excluded.push({
        rowId,
        rawAddress: row.address,
        normalizedFetchUrl: normalizedUrl,
        publisher,
        stateRaw: row.state,
        unitKey: row.unitKey ?? null,
        reason: 'access_refused_host',
        nextAction: 'seek_alternate_publisher',
        deferredUntil: null,
        detail: `host ${host} is access-refused; 0 retries permitted`,
        rawRow,
      });
      continue;
    }

    if (isStaticNonRosterUrl(normalizedUrl)) {
      excluded.push({
        rowId,
        rawAddress: row.address,
        normalizedFetchUrl: normalizedUrl,
        publisher,
        stateRaw: row.state,
        unitKey: row.unitKey ?? null,
        reason: 'static_non_roster_url',
        nextAction: 'keep_excluded_non_roster',
        deferredUntil: null,
        detail: 'static results, statute, or news URL excluded from live roster sweep',
        rawRow,
      });
      continue;
    }

    const parsedState = parseSweepStateCell(row.state);
    if (parsedState.kind === 'blank') {
      needsStateIdentification.push({
        rowId,
        rawAddress: row.address,
        normalizedFetchUrl: normalizedUrl,
        publisher,
        stateRaw: row.state,
        unitKey: row.unitKey ?? null,
        reason: 'blank_state',
        nextAction: 'identify_state_and_unit',
        deferredUntil: null,
        detail: 'blank state cell routed to state identification queue instead of discarded',
        rawRow,
      });
      continue;
    }

    if (parsedState.kind === 'invalid') {
      excluded.push({
        rowId,
        rawAddress: row.address,
        normalizedFetchUrl: normalizedUrl,
        publisher,
        stateRaw: row.state,
        unitKey: row.unitKey ?? null,
        reason: 'invalid_state',
        nextAction: 'review_state_code',
        deferredUntil: null,
        detail: `unrecognized state token(s): ${parsedState.invalidTokens.join(', ')}`,
        rawRow,
      });
      continue;
    }

    const statesToEmit = parsedState.kind === 'single' ? [parsedState.state] : parsedState.states;
    const isMulti = parsedState.kind === 'multi';
    if (isMulti) {
      splitMultiStateInputCount += 1;
      if (parsedState.invalidTokens.length > 0) {
        excluded.push({
          rowId: `${rowId}:invalid-tokens`,
          rawAddress: row.address,
          normalizedFetchUrl: normalizedUrl,
          publisher,
          stateRaw: row.state,
          unitKey: row.unitKey ?? null,
          reason: 'invalid_state',
          nextAction: 'review_state_code',
          deferredUntil: null,
          detail: `multi-state cell included invalid token(s): ${parsedState.invalidTokens.join(', ')}`,
          rawRow,
        });
      }
    }

    for (const state of statesToEmit) {
      if (applyDeferral && options?.day !== undefined) {
        const deferredUntil = earlyJanuaryDeferralDate(state, options.day);
        if (deferredUntil !== null) {
          excluded.push({
            rowId: isMulti ? `${rowId}:${state}` : rowId,
            rawAddress: row.address,
            normalizedFetchUrl: normalizedUrl,
            publisher,
            stateRaw: state,
            unitKey: row.unitKey ?? null,
            reason: 'early_january_turnover_deferral',
            nextAction: 'recheck_after_handover',
            deferredUntil,
            detail: `turnover roster read deferred until ${deferredUntil}`,
            rawRow,
          });
          continue;
        }
      }

      const unitKey =
        row.unitKey !== undefined && row.unitKey !== null && row.unitKey.trim() !== ''
          ? row.unitKey.trim()
          : null;
      const officeFamily = inferSweepOfficeFamily({
        explicit: row.officeFamily ?? null,
        unitKey,
        ...(options?.officeFamilyByUnitKey !== undefined
          ? { officeFamilyByUnitKey: options.officeFamilyByUnitKey }
          : {}),
        bodyKind: row.bodyKind ?? null,
        officeRole: row.officeRole ?? null,
        url: normalizedUrl,
      });
      const scopeId = isMulti ? `${rowId}:${state}` : rowId;
      const hostInCode = row.hostInCode ?? false;
      const addressClass = row.addressClass ?? 'other';
      const turn: 1 | 2 | 3 = row.turn ?? (hostInCode ? 2 : 1);
      const openSeats =
        row.openSeats !== undefined && Number.isFinite(row.openSeats) && row.openSeats >= 0
          ? Math.floor(row.openSeats)
          : 0;
      const placeName = row.placeName ?? null;
      const bodyKind = row.bodyKind ?? null;
      const officeRole = row.officeRole ?? null;
      const district = row.district ?? null;
      const reportingPeriod = row.reportingPeriod ?? null;
      const checks =
        row.checks !== undefined && row.checks.length > 0
          ? row.checks.filter((c) => c.expectedState.toUpperCase() === state)
          : [
              defaultCheckForScope({
                scopeId,
                state,
                placeName,
                bodyKind,
                officeRole,
                district,
                reportingPeriod,
              }),
            ];

      if (isMulti) splitMultiStateChildCount += 1;
      scopeLinks.push({
        scopeId,
        normalizedFetchUrl: normalizedUrl,
        rawAddress: row.address,
        publisher,
        state,
        unitKey,
        officeFamily,
        bodyKind,
        placeName,
        officeRole,
        district,
        reportingPeriod,
        addressClass,
        turn,
        openSeats,
        hostInCode,
        requiresSiteCheck: row.requiresSiteCheck ?? !hostInCode,
        sourceOrigin: isMulti ? 'split_multi_state' : 'direct',
        ...(row.newAddressKind !== undefined ? { newAddressKind: row.newAddressKind } : {}),
        checks:
          checks.length > 0
            ? checks
            : [
                defaultCheckForScope({
                  scopeId,
                  state,
                  placeName,
                  bodyKind,
                  officeRole,
                  district,
                  reportingPeriod,
                }),
              ],
        rawRow,
      });
    }
  }

  return {
    totalInputRows: rows.length,
    scopeLinks,
    needsStateIdentification,
    excluded,
    splitMultiStateInputCount,
    splitMultiStateChildCount,
  };
}

function parseTurnValue(raw: string | undefined, fallback: 1 | 2 | 3): 1 | 2 | 3 {
  if (raw === '1') return 1;
  if (raw === '2') return 2;
  if (raw === '3') return 3;
  return fallback;
}

function parseOptionalOfficeFamily(raw: string | undefined): SweepOfficeFamily | null {
  const cleaned = (raw ?? '').trim().toLowerCase();
  if (cleaned === '') return null;
  const parsed = SweepOfficeFamilySchema.safeParse(cleaned);
  return parsed.success ? parsed.data : null;
}

function parseOptionalBodyKind(raw: string | undefined): SweepBodyKind | null {
  const cleaned = (raw ?? '').trim().toLowerCase();
  if (cleaned === '') return null;
  const parsed = SweepBodyKindSchema.safeParse(cleaned);
  return parsed.success ? parsed.data : null;
}

/** Parses known sweep addresses CSV while preserving blank-state and multi-state rows. */
export function parseKnownSweepAddressesCsv(
  csvText: string,
  options?: Parameters<typeof ingestSweepAddressRows>[1],
): SweepIngestResult {
  const records = parseCsv(csvText, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  }) as readonly Record<string, string>[];

  const rows: RawSweepAddressRow[] = records.map((row, idx) => {
    const rawClass = (row['class'] ?? 'other').trim().toLowerCase();
    const addressClass: SweepAddressSourceClass =
      rawClass === 'own' || rawClass === 'list' || rawClass === 'vendor' ? rawClass : 'other';
    const hostInCode = (row['host_in_code'] ?? '').trim().toLowerCase() === 'host';
    const openSeatsParsed = Number.parseInt(row['open_seats'] ?? '0', 10);
    return {
      rowId: `known-${String(idx + 1)}`,
      address: row['address'] ?? '',
      state: row['state'] ?? '',
      unitKey: (row['unit_key'] ?? '').trim() || null,
      publisher: (row['publisher'] ?? '').trim() || null,
      addressClass,
      turn: parseTurnValue(row['turn'], hostInCode ? 2 : 1),
      openSeats: Number.isFinite(openSeatsParsed) && openSeatsParsed >= 0 ? openSeatsParsed : 0,
      hostInCode,
      officeFamily: parseOptionalOfficeFamily(row['office_family']),
      bodyKind: parseOptionalBodyKind(row['body_kind']),
      placeName: (row['place_name'] ?? '').trim() || null,
      officeRole: (row['office_role'] ?? '').trim() || null,
      requiresSiteCheck: !hostInCode,
      rawRow: { ...row },
    };
  });
  return ingestSweepAddressRows(rows, options);
}

/** Parses newly discovered sweep addresses CSV while preserving blank-state and multi-state rows. */
export function parseNewSweepAddressesCsv(
  csvText: string,
  options?: Parameters<typeof ingestSweepAddressRows>[1],
): SweepIngestResult {
  const records = parseCsv(csvText, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  }) as readonly Record<string, string>[];

  const rows: RawSweepAddressRow[] = records.map((row, idx) => {
    const rawKind = (row['kind'] ?? '').trim().toLowerCase();
    const newAddressKind: SweepNewAddressKind =
      rawKind === 'roster page of one body'
        ? 'roster page of one body'
        : rawKind === 'board or meeting page'
          ? 'board or meeting page'
          : 'home page';
    const fallbackTurn: 1 | 2 | 3 =
      newAddressKind === 'roster page of one body'
        ? 1
        : newAddressKind === 'board or meeting page'
          ? 2
          : 3;
    return {
      rowId: `new-${String(idx + 1)}`,
      address: row['address'] ?? '',
      state: row['state'] ?? '',
      unitKey: (row['unit_key'] ?? '').trim() || null,
      publisher: (row['publisher'] ?? '').trim() || null,
      addressClass: 'new_discovery',
      turn: parseTurnValue(row['turn'], fallbackTurn),
      openSeats: 0,
      hostInCode: false,
      officeFamily: parseOptionalOfficeFamily(row['office_family']),
      bodyKind: parseOptionalBodyKind(row['body_kind']),
      placeName: (row['place_name'] ?? '').trim() || null,
      officeRole: (row['office_role'] ?? '').trim() || null,
      newAddressKind,
      requiresSiteCheck: true,
      rawRow: { ...row },
    };
  });
  return ingestSweepAddressRows(rows, options);
}

// ---------------------------------------------------------------------------------------------
// Exact-URL scope recovery with strict anti-hostname-only guard.

export type SweepReferenceLead = {
  readonly url: string;
  readonly state: string;
  readonly unitKey: string;
  readonly officeFamily?: SweepOfficeFamily;
  readonly publisher?: string | null;
};

export type SweepRecoveryCandidate = {
  readonly candidateId: string;
  readonly rawAddress: string;
  readonly state: string | null;
  readonly unitKey: string | null;
};

export type RecoveredScopeLead = {
  readonly candidateId: string;
  readonly normalizedFetchUrl: string;
  readonly state: string;
  readonly unitKey: string;
  readonly officeFamily: SweepOfficeFamily;
  readonly publisher: string | null;
  readonly reviewRequired: true;
  readonly nextAction: 'verify_issuer_page_body_and_date';
};

export type HostnameOnlyRejection = {
  readonly candidateId: string;
  readonly normalizedFetchUrl: string;
  readonly candidateState: string | null;
  readonly referenceHost: string;
  readonly referenceStates: readonly string[];
  readonly crossStateConflict: boolean;
  readonly reason: 'hostname_only_match_forbidden';
};

export type ExactUrlRecoveryResult = {
  readonly recoveredUniqueLeads: readonly RecoveredScopeLead[];
  readonly ambiguousExactUrlIds: readonly string[];
  readonly hostnameOnlyRejections: readonly HostnameOnlyRejection[];
  readonly unmatchedIds: readonly string[];
};

/**
 * Recovers review leads for blank-state or unkeyed URLs strictly by exact normalized fetch URL
 * (lowercased scheme + host, root slash supplied, path case and query preserved).
 * Enforces a strict anti-hostname-only guard: never attaches an unkeyed URL to a unit by hostname
 * alone (blocking cross-state and same-host-different-path contamination).
 */
export function recoverSweepScopeLeads(input: {
  readonly candidates: readonly SweepRecoveryCandidate[];
  readonly referenceIndex: readonly SweepReferenceLead[];
}): ExactUrlRecoveryResult {
  const byExactUrl = new Map<string, Map<string, SweepReferenceLead>>();
  const byHost = new Map<string, Set<string>>();

  for (const ref of input.referenceIndex) {
    const norm = normalizeSweepFetchUrl(ref.url);
    const state = ref.state.trim().toUpperCase();
    const unitKey = ref.unitKey.trim();
    if (norm === null || !isKnownStateCode(state) || unitKey === '') continue;

    let urlTargets = byExactUrl.get(norm);
    if (urlTargets === undefined) {
      urlTargets = new Map<string, SweepReferenceLead>();
      byExactUrl.set(norm, urlTargets);
    }
    const targetKey = `${state}|${unitKey}`;
    if (!urlTargets.has(targetKey)) {
      urlTargets.set(targetKey, { ...ref, state, unitKey });
    }

    const host = normalizedHostOf(norm);
    if (host !== null) {
      let hostStates = byHost.get(host);
      if (hostStates === undefined) {
        hostStates = new Set<string>();
        byHost.set(host, hostStates);
      }
      hostStates.add(state);
    }
  }

  const recoveredUniqueLeads: RecoveredScopeLead[] = [];
  const ambiguousExactUrlIds: string[] = [];
  const hostnameOnlyRejections: HostnameOnlyRejection[] = [];
  const unmatchedIds: string[] = [];

  for (const candidate of input.candidates) {
    if (candidate.unitKey !== null && candidate.unitKey.trim() !== '') continue;
    const norm = normalizeSweepFetchUrl(candidate.rawAddress);
    if (norm === null) {
      unmatchedIds.push(candidate.candidateId);
      continue;
    }

    const candidateState =
      candidate.state !== null && isKnownStateCode(candidate.state.trim().toUpperCase())
        ? candidate.state.trim().toUpperCase()
        : null;

    const exactMatches = byExactUrl.get(norm);
    if (exactMatches !== undefined && exactMatches.size > 0) {
      const compatible =
        candidateState === null
          ? [...exactMatches.values()]
          : [...exactMatches.values()].filter((m) => m.state === candidateState);

      if (compatible.length === 1 && exactMatches.size === 1) {
        const match = compatible[0];
        if (match !== undefined) {
          recoveredUniqueLeads.push({
            candidateId: candidate.candidateId,
            normalizedFetchUrl: norm,
            state: match.state,
            unitKey: match.unitKey,
            officeFamily: match.officeFamily ?? 'other',
            publisher: match.publisher ?? normalizedHostOf(norm),
            reviewRequired: true,
            nextAction: 'verify_issuer_page_body_and_date',
          });
          continue;
        }
      }

      if (compatible.length === 0 && candidateState !== null) {
        const host = normalizedHostOf(norm) ?? '';
        hostnameOnlyRejections.push({
          candidateId: candidate.candidateId,
          normalizedFetchUrl: norm,
          candidateState,
          referenceHost: host,
          referenceStates: [...new Set([...exactMatches.values()].map((m) => m.state))].sort(),
          crossStateConflict: true,
          reason: 'hostname_only_match_forbidden',
        });
        continue;
      }

      ambiguousExactUrlIds.push(candidate.candidateId);
      continue;
    }

    // Strict anti-hostname-only guard: never attach by hostname alone.
    const host = normalizedHostOf(norm);
    const hostStates = host !== null ? byHost.get(host) : undefined;
    if (host !== null && hostStates !== undefined && hostStates.size > 0) {
      const sortedHostStates = [...hostStates].sort();
      const crossStateConflict =
        candidateState !== null && sortedHostStates.some((refState) => refState !== candidateState);
      hostnameOnlyRejections.push({
        candidateId: candidate.candidateId,
        normalizedFetchUrl: norm,
        candidateState,
        referenceHost: host,
        referenceStates: sortedHostStates,
        crossStateConflict,
        reason: 'hostname_only_match_forbidden',
      });
      continue;
    }

    unmatchedIds.push(candidate.candidateId);
  }

  return {
    recoveredUniqueLeads,
    ambiguousExactUrlIds,
    hostnameOnlyRejections,
    unmatchedIds,
  };
}

// ---------------------------------------------------------------------------------------------
// Deduplicated shard planning & multi-unit fan-out execution.

/**
 * Deterministic 0..(shardCount - 1) shard index computed from the exact normalized fetch URL
 * (preserving path case and query string so distinct resources do not collide).
 */
export function shardIndexForFetchUrl(
  rawOrNormalizedUrl: string,
  shardCount: number = WEEKLY_SWEEP_SHARD_COUNT,
): number {
  const normalized = normalizeSweepFetchUrl(rawOrNormalizedUrl) ?? rawOrNormalizedUrl.trim();
  const digest = createHash('sha256').update(normalized).digest();
  return digest.readUInt32BE(0) % Math.max(1, Math.floor(shardCount));
}

export type DeduplicatedSweepFetchJob = {
  readonly normalizedFetchUrl: string;
  readonly host: string;
  readonly shard: number;
  readonly priorityTurn: 1 | 2 | 3;
  readonly maxOpenSeats: number;
  readonly countyOrCourtLast: boolean;
  readonly refusedHost: boolean;
  /** Every distinct candidate unit/scope attached to this deduplicated HTTP fetch. */
  readonly scopeLinks: readonly SweepScopeLink[];
  /** Flattened count of individual checks fanned out from this single fetch. */
  readonly totalChecks: number;
};

export type WeeklySweepFanOutPlan = {
  readonly day: string;
  readonly shard: number;
  readonly shardCount: number;
  readonly totalScopeLinks: number;
  readonly uniqueFetchUrlsInShard: number;
  readonly refusedFetchJobsInShard: number;
  readonly jobs: readonly DeduplicatedSweepFetchJob[];
};

/**
 * Deduplicates HTTP fetch requests by normalized fetch URL while preserving EVERY attached scope
 * link (government unit) and check, populates `officeFamily` if absent, and schedules county
 * offices and courts strictly after non-county/non-court bodies.
 */
export function planWeeklySweepShard(input: {
  readonly day: string;
  readonly shard: number;
  readonly scopeLinks: readonly SweepScopeLink[];
  readonly shardCount?: number;
  readonly refusedHosts?: ReadonlySet<string> | readonly string[];
  readonly officeFamilyByUnitKey?: ReadonlyMap<string, SweepOfficeFamily>;
}): WeeklySweepFanOutPlan {
  IsoDateSchema.parse(input.day);
  const shardCount = Math.max(1, Math.floor(input.shardCount ?? WEEKLY_SWEEP_SHARD_COUNT));
  const shard = ((Math.floor(input.shard) % shardCount) + shardCount) % shardCount;
  const refusedSet = buildRefusedHostSet(input.refusedHosts);

  const byUrl = new Map<string, SweepScopeLink[]>();
  for (const rawLink of input.scopeLinks) {
    const norm = normalizeSweepFetchUrl(rawLink.normalizedFetchUrl);
    if (norm === null) continue;
    const populatedFamily =
      rawLink.officeFamily !== 'other'
        ? rawLink.officeFamily
        : inferSweepOfficeFamily({
            unitKey: rawLink.unitKey,
            ...(input.officeFamilyByUnitKey !== undefined
              ? { officeFamilyByUnitKey: input.officeFamilyByUnitKey }
              : {}),
            bodyKind: rawLink.bodyKind,
            officeRole: rawLink.officeRole,
            url: norm,
          });
    const link: SweepScopeLink =
      populatedFamily === rawLink.officeFamily
        ? { ...rawLink, normalizedFetchUrl: norm }
        : { ...rawLink, normalizedFetchUrl: norm, officeFamily: populatedFamily };

    const list = byUrl.get(norm);
    if (list === undefined) {
      byUrl.set(norm, [link]);
    } else {
      list.push(link);
    }
  }

  const jobs: DeduplicatedSweepFetchJob[] = [];
  let refusedFetchJobsInShard = 0;

  for (const [normalizedFetchUrl, links] of byUrl) {
    const urlShard = shardIndexForFetchUrl(normalizedFetchUrl, shardCount);
    if (urlShard !== shard) continue;

    const sortedLinks = [...links].sort(
      (a, b) =>
        a.state.localeCompare(b.state) ||
        (a.unitKey ?? '').localeCompare(b.unitKey ?? '') ||
        a.scopeId.localeCompare(b.scopeId),
    );
    const host = normalizedHostOf(normalizedFetchUrl) ?? '';
    const refusedHost = host !== '' && refusedSet.has(host);
    if (refusedHost) refusedFetchJobsInShard += 1;

    let priorityTurn: 1 | 2 | 3 = 3;
    let maxOpenSeats = 0;
    let totalChecks = 0;
    for (const link of sortedLinks) {
      if (link.turn < priorityTurn) priorityTurn = link.turn;
      if (link.openSeats > maxOpenSeats) maxOpenSeats = link.openSeats;
      totalChecks += link.checks.length;
    }

    const countyOrCourtLast = sortedLinks.every((link) => isCountyOfficeOrCourt(link.officeFamily));

    jobs.push({
      normalizedFetchUrl,
      host,
      shard: urlShard,
      priorityTurn,
      maxOpenSeats,
      countyOrCourtLast,
      refusedHost,
      scopeLinks: sortedLinks,
      totalChecks,
    });
  }

  jobs.sort(
    (a, b) =>
      Number(a.countyOrCourtLast) - Number(b.countyOrCourtLast) ||
      a.priorityTurn - b.priorityTurn ||
      b.maxOpenSeats - a.maxOpenSeats ||
      a.normalizedFetchUrl.localeCompare(b.normalizedFetchUrl),
  );

  return {
    day: input.day,
    shard,
    shardCount,
    totalScopeLinks: input.scopeLinks.length,
    uniqueFetchUrlsInShard: jobs.length,
    refusedFetchJobsInShard,
    jobs,
  };
}

export type SweepFetchResponse = {
  readonly status: number;
  readonly html: string;
  readonly contentType?: string;
  readonly accessRefused?: boolean;
};

export type SweepFetchReceipt = {
  readonly normalizedFetchUrl: string;
  readonly host: string;
  readonly checkedAt: string;
  readonly status: number | null;
  readonly contentSha256: string | null;
  readonly fetched: boolean;
  readonly retries: number;
  readonly skippedReason: 'access_refused_host' | null;
  readonly scopeCount: number;
  readonly checkCount: number;
};

export const SweepCheckOutcomeStatusSchema = z.enum([
  'verified_match',
  'heading_mismatch',
  'jurisdiction_mismatch',
  'role_mismatch',
  'district_mismatch',
  'period_mismatch',
  'site_check_failed',
  'http_error',
  'access_refused',
]);
export type SweepCheckOutcomeStatus = z.infer<typeof SweepCheckOutcomeStatusSchema>;

export type SweepCheckOutcome = {
  readonly normalizedFetchUrl: string;
  readonly scopeId: string;
  readonly state: string;
  readonly unitKey: string | null;
  readonly officeFamily: SweepOfficeFamily;
  readonly checkId: string;
  readonly field: string;
  readonly status: SweepCheckOutcomeStatus;
  readonly matched: boolean;
  readonly detail: string;
};

export type SweepFanOutExecutionResult = {
  readonly fetchesExecuted: number;
  readonly retriesExecuted: number;
  readonly skippedRefusedHosts: number;
  readonly receipts: readonly SweepFetchReceipt[];
  readonly outcomes: readonly SweepCheckOutcome[];
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function pageMatchesState(state: string, pageText: string, url: string): boolean {
  const code = state.trim().toUpperCase();
  const fullName = STATE_NAMES[code];
  if (fullName === undefined) return false;
  if (new RegExp(`\\b${escapeRegExp(fullName)}\\b`, 'iu').test(pageText)) return true;
  if (new RegExp(`(?:,\\s*|\\s)${code}(?:\\s+\\d{5}|\\b)`, 'u').test(pageText)) return true;
  try {
    const host = new URL(url).hostname.toLowerCase();
    const lc = code.toLowerCase();
    return (
      host.endsWith(`.${lc}.us`) ||
      host.endsWith(`.${lc}.gov`) ||
      new RegExp(`${lc}\\.gov$`, 'u').test(host) ||
      host.includes(`.${lc}.`)
    );
  } catch {
    return false;
  }
}

function defaultEvaluateSweepCheck(input: {
  readonly job: DeduplicatedSweepFetchJob;
  readonly scope: SweepScopeLink;
  readonly check: SweepUnitCheck;
  readonly response: SweepFetchResponse;
}): Omit<
  SweepCheckOutcome,
  'normalizedFetchUrl' | 'scopeId' | 'state' | 'unitKey' | 'officeFamily' | 'checkId' | 'field'
> {
  if (input.response.accessRefused === true || input.response.status === 403) {
    return {
      status: 'access_refused',
      matched: false,
      detail: `host refused access (HTTP ${String(input.response.status)}); no retry`,
    };
  }
  if (input.response.status < 200 || input.response.status >= 300) {
    return {
      status: 'http_error',
      matched: false,
      detail: `HTTP status ${String(input.response.status)}`,
    };
  }

  const domainVerdict = classifySuspiciousDomain(input.job.normalizedFetchUrl);
  if (domainVerdict !== null) {
    return {
      status: 'site_check_failed',
      matched: false,
      detail: `suspicious domain: ${domainVerdict.reason}`,
    };
  }
  const pageVerdict = classifySuspiciousPage(input.response.html);
  if (pageVerdict !== null) {
    return {
      status: 'site_check_failed',
      matched: false,
      detail: `suspicious page: ${pageVerdict.reason}`,
    };
  }
  if (!hasGovernmentWord(input.response.html)) {
    return {
      status: 'site_check_failed',
      matched: false,
      detail: 'page lacks civic or government markers',
    };
  }

  const $ = load(input.response.html);
  $('script, style, noscript').remove();
  const headingsText = $('title, h1, h2, h3, h4, caption, th')
    .map((_, el) => $(el).text().replace(/\s+/gu, ' ').trim())
    .get()
    .join(' ');
  const fullText = `${headingsText} ${$('body').text().replace(/\s+/gu, ' ').trim()}`.trim();

  if (
    input.check.expectedHeading !== undefined &&
    !new RegExp(escapeRegExp(input.check.expectedHeading), 'iu').test(headingsText)
  ) {
    return {
      status: 'heading_mismatch',
      matched: false,
      detail: `heading "${input.check.expectedHeading}" not found`,
    };
  }

  if (!pageMatchesState(input.check.expectedState, fullText, input.job.normalizedFetchUrl)) {
    return {
      status: 'jurisdiction_mismatch',
      matched: false,
      detail: `state ${input.check.expectedState} not confirmed on page`,
    };
  }

  if (
    input.check.expectedPlaceName !== undefined &&
    !new RegExp(`\\b${escapeRegExp(input.check.expectedPlaceName)}\\b`, 'iu').test(fullText)
  ) {
    return {
      status: 'jurisdiction_mismatch',
      matched: false,
      detail: `jurisdiction "${input.check.expectedPlaceName}" not found on page`,
    };
  }

  if (
    input.check.expectedOfficeRole !== undefined &&
    !new RegExp(`\\b${escapeRegExp(input.check.expectedOfficeRole)}\\b`, 'iu').test(fullText)
  ) {
    return {
      status: 'role_mismatch',
      matched: false,
      detail: `office role "${input.check.expectedOfficeRole}" not found on page`,
    };
  }

  if (
    input.check.expectedDistrict !== undefined &&
    !new RegExp(`\\b${escapeRegExp(input.check.expectedDistrict)}\\b`, 'iu').test(fullText)
  ) {
    return {
      status: 'district_mismatch',
      matched: false,
      detail: `district "${input.check.expectedDistrict}" not found on page`,
    };
  }

  if (
    input.check.expectedReportingPeriod !== undefined &&
    !new RegExp(`\\b${escapeRegExp(input.check.expectedReportingPeriod)}\\b`, 'iu').test(fullText)
  ) {
    return {
      status: 'period_mismatch',
      matched: false,
      detail: `reporting period "${input.check.expectedReportingPeriod}" not found on page`,
    };
  }

  return {
    status: 'verified_match',
    matched: true,
    detail: 'document verified for unit heading, jurisdiction, role, district, and period',
  };
}

/**
 * Executes a deduplicated weekly-sweep shard plan using an injected fetcher:
 * - Refused hosts receive ZERO HTTP fetches and ZERO retries;
 * - Each authorized URL executes EXACTLY ONE HTTP fetch and fans the returned document out to
 *   EVERY attached candidate unit and EVERY individual check independently.
 */
export async function executeWeeklySweepFanOut(input: {
  readonly jobs: readonly DeduplicatedSweepFetchJob[];
  readonly fetcher: (normalizedFetchUrl: string) => Promise<SweepFetchResponse>;
  readonly checkedAt: string;
  readonly refusedHosts?: ReadonlySet<string> | readonly string[];
  readonly evaluateCheck?: typeof defaultEvaluateSweepCheck;
}): Promise<SweepFanOutExecutionResult> {
  IsoInstantSchema.parse(input.checkedAt);
  const refusedSet = buildRefusedHostSet(input.refusedHosts);
  const evaluator = input.evaluateCheck ?? defaultEvaluateSweepCheck;

  const receipts: SweepFetchReceipt[] = [];
  const outcomes: SweepCheckOutcome[] = [];
  let fetchesExecuted = 0;
  let skippedRefusedHosts = 0;

  // Guard against duplicate jobs for the same normalized fetch URL within one execution batch.
  const cachedResponses = new Map<string, SweepFetchResponse>();

  for (const job of input.jobs) {
    const isRefused = job.refusedHost || (job.host !== '' && refusedSet.has(job.host));
    if (isRefused) {
      skippedRefusedHosts += 1;
      receipts.push({
        normalizedFetchUrl: job.normalizedFetchUrl,
        host: job.host,
        checkedAt: input.checkedAt,
        status: null,
        contentSha256: null,
        fetched: false,
        retries: 0,
        skippedReason: 'access_refused_host',
        scopeCount: job.scopeLinks.length,
        checkCount: job.totalChecks,
      });
      for (const scope of job.scopeLinks) {
        for (const check of scope.checks) {
          outcomes.push({
            normalizedFetchUrl: job.normalizedFetchUrl,
            scopeId: scope.scopeId,
            state: scope.state,
            unitKey: scope.unitKey,
            officeFamily: scope.officeFamily,
            checkId: check.checkId,
            field: check.field,
            status: 'access_refused',
            matched: false,
            detail: `host ${job.host} is access-refused; 0 fetches and 0 retries`,
          });
        }
      }
      continue;
    }

    let response = cachedResponses.get(job.normalizedFetchUrl);
    if (response === undefined) {
      response = await input.fetcher(job.normalizedFetchUrl);
      fetchesExecuted += 1;
      cachedResponses.set(job.normalizedFetchUrl, response);
      if (response.accessRefused === true || response.status === 403) {
        // Record host as refused immediately so subsequent jobs on the same host get 0 retries.
        if (job.host !== '') refusedSet.add(job.host);
      }
    }

    const contentSha256 = createHash('sha256').update(response.html, 'utf8').digest('hex');
    receipts.push({
      normalizedFetchUrl: job.normalizedFetchUrl,
      host: job.host,
      checkedAt: input.checkedAt,
      status: response.status,
      contentSha256,
      fetched: true,
      retries: 0,
      skippedReason: null,
      scopeCount: job.scopeLinks.length,
      checkCount: job.totalChecks,
    });

    for (const scope of job.scopeLinks) {
      for (const check of scope.checks) {
        const result = evaluator({ job, scope, check, response });
        outcomes.push({
          normalizedFetchUrl: job.normalizedFetchUrl,
          scopeId: scope.scopeId,
          state: scope.state,
          unitKey: scope.unitKey,
          officeFamily: scope.officeFamily,
          checkId: check.checkId,
          field: check.field,
          status: result.status,
          matched: result.matched,
          detail: result.detail,
        });
      }
    }
  }

  return {
    fetchesExecuted,
    retriesExecuted: 0,
    skippedRefusedHosts,
    receipts,
    outcomes,
  };
}
