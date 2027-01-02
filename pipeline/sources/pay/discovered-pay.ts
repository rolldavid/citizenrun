// Deterministic pay-schedule reader for verified official HTML and PDF compensation pages in
// `data/discovered/exa-civic-lanes.json` (`city_elected_pay`, `county_elected_pay`) plus
// `bulk_afr_payroll` discovery accessors from `data/discovered/exa-vendor-mirrors-and-portals.json`.
//
// Strict invariants:
// - ZERO paid Exa calls; reads only committed verified official URLs via the polite fetcher.
// - Lifts the HTML-only body-discovery PDF filter specifically for verified official pay PDFs
//   while strictly honoring robots, refusal/disallowed status, byte caps, and per-run URL budgets.
// - ZERO PII (D-084, D-116): strips all inline PII and never records person names, emails,
//   phones, addresses, or employee IDs in any record, quote, or bucket artifact.
// - Elected local offices only; rejects deputy/assistant/staff/appointed roles, hourly/biweekly
//   or percentage-only lines, and proposed/draft compensation schedules (`classifyPayDecisionStage`).
import { looksPersonal } from '@citizenrun/shared';
import { extractHtmlText } from '../../crawlers/text-html.ts';
import { PdfUnreadable, extractPdfText } from '../../crawlers/text-pdf.ts';
import {
  loadDiscoveredPaySourcesSync,
  type DiscoveredPaySource,
} from '../../lib/exa-discovered.ts';
import type { RunContext } from '../../lib/runner.ts';
import { PIPELINE_STATES } from '../../lib/states.ts';
import { classifyPayDecisionStage, isDisplayablePayStage } from '../../pay/authority-rules.ts';
import type { TitleMapRow } from '../../pay/group.ts';
import type {
  PayRegister,
  RegisterEdition,
  RegisterRate,
  RegisterRecord,
} from '../../pay/register.ts';
import type { UnitKind } from '../../pay/units.ts';
import { containsAnyPii, stripInlinePii } from '../audit-rosters/officer-page-extract.ts';
import { EXCLUDED_PREPARER_STAFF_RE } from '../audit-rosters/state-afr-shared.ts';

export const SOURCE_IDS = ['discovered-official-pay-schedules'] as const;
export const DISCOVERED_PAY_REGISTER_ID = SOURCE_IDS[0];
export const DISCOVERED_AFR_PAY_REGISTER_ID = 'discovered-afr-payroll-portals';
export const DISCOVERED_PAY_INDEX_URL = 'https://www.census.gov/programs-surveys/gus.html';

const HTML_MAX_BYTES = 5_000_000;
const PDF_MAX_BYTES = 12_000_000;
export const DEFAULT_MAX_URLS_PER_STATE = 40;
export const DEFAULT_MAX_AFR_PORTALS_PER_STATE = 20;
const DISCOVERED_PAY_BUCKET_PREFIX = 'pay/discovered-official-pay';
const DISCOVERED_AFR_BUCKET_PREFIX = 'pay/discovered-afr-pay';
const DAY_MS = 86_400_000;
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/u;

type DiscoveredRoleSpec = {
  readonly position: string;
  readonly officeTypeId: string;
  readonly titleContains: string | null;
  readonly pattern: RegExp;
  readonly annualMinCents: number;
  readonly annualMaxCents: number;
  readonly unitKinds: readonly UnitKind[];
};

const STAFF_EXCLUDED_RE =
  /\b(?:deputy|dep\.?|assistant|asst\.?|chief\s+deputy|under\s*sheriff|secretary|custodian|dispatcher|jailer|corrections|patrol|sergeant|lieutenant|captain|corporal|detective|investigator|superintendent|foreman|mechanic|operator|maintenance|janitor|librarian|nurse|director|administrator|manager|city\s+attorney|county\s+administrator|zoning|planner|building\s+inspector|engineer|appraiser|paralegal|receptionist|bookkeeper|payroll|human\s+resources|it\s+specialist|technician|intern|seasonal|employee|staff|police\s+chief|fire\s+chief|bailiff|court\s+reporter|probation|teacher|principal|counselor|coach)\b/iu;

const NON_DISPLAYABLE_PERIOD_RE =
  /\b(?:bi-?weekly|every\s+two\s+weeks|two\s+weeks|2\s+weeks|per\s+pay\s+period|pay\s+period|semi-?monthly|twice\s+a\s+month|per\s+hour|hourly|\/\s*hr\b|\/\s*hour\b)\b/iu;

const PERCENT_ONLY_LINE_RE =
  /\b\d+(?:\.\d+)?\s*(?:%|percent)\s*(?:raise|increase|cola|adjustment|step)\b/iu;

const DISCOVERED_ELECTED_ROLES: readonly DiscoveredRoleSpec[] = Object.freeze([
  {
    position: 'Mayor',
    officeTypeId: 'mayor',
    titleContains: null,
    pattern: /\bmayor\b/iu,
    annualMinCents: 50_000,
    annualMaxCents: 35_000_000,
    unitKinds: ['city'],
  },
  {
    position: 'City Council Member',
    officeTypeId: 'city-council',
    titleContains: null,
    pattern:
      /\b(?:city\s+)?(?:council\s*(?:member|man|woman|person)|councilmember|council(?:l)?or|alder(?:person|man|woman)|village\s+trustee|borough\s+council(?:member)?)\b/iu,
    annualMinCents: 20_000,
    annualMaxCents: 25_000_000,
    unitKinds: ['city'],
  },
  {
    position: 'County Commissioner',
    officeTypeId: 'county-commission',
    titleContains: null,
    pattern:
      /\b(?:county\s+(?:commissioner|supervisor|legislator|board\s+member|council\s*member)|board\s+of\s+(?:county\s+)?(?:commissioners?|supervisors?)\s+member)\b/iu,
    annualMinCents: 50_000,
    annualMaxCents: 30_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'County Executive',
    officeTypeId: 'county-executive',
    titleContains: null,
    pattern: /\bcounty\s+executive\b/iu,
    annualMinCents: 2_000_000,
    annualMaxCents: 35_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'Sheriff',
    officeTypeId: 'sheriff',
    titleContains: null,
    pattern: /\b(?:county\s+)?sheriff\b/iu,
    annualMinCents: 2_500_000,
    annualMaxCents: 40_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'District Attorney',
    officeTypeId: 'district-attorney',
    titleContains: null,
    pattern:
      /\b(?:district\s+attorney|county\s+attorney|state['’]?s\s+attorney|prosecuting\s+attorney|commonwealth['’]?s\s+attorney)\b/iu,
    annualMinCents: 2_500_000,
    annualMaxCents: 40_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'County Clerk',
    officeTypeId: 'county-clerk',
    titleContains: null,
    pattern: /\bcounty\s+clerk(?:\s*(?:and|&)\s*recorder)?\b/iu,
    annualMinCents: 2_000_000,
    annualMaxCents: 30_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'County Treasurer',
    officeTypeId: 'county-treasurer',
    titleContains: null,
    pattern: /\bcounty\s+treasurer(?:\s*(?:and|&)\s*tax\s+collector)?\b/iu,
    annualMinCents: 2_000_000,
    annualMaxCents: 30_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'County Assessor',
    officeTypeId: 'county-assessor',
    titleContains: null,
    pattern: /\bcounty\s+assessor\b/iu,
    annualMinCents: 2_000_000,
    annualMaxCents: 30_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'County Auditor',
    officeTypeId: 'county-row-other',
    titleContains: 'Auditor',
    pattern: /\bcounty\s+auditor(?:\s*[-/]\s*controller)?\b/iu,
    annualMinCents: 2_000_000,
    annualMaxCents: 30_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'County Recorder',
    officeTypeId: 'county-row-other',
    titleContains: 'Recorder',
    pattern: /\b(?:county\s+recorder|register\s+of\s+deeds)\b/iu,
    annualMinCents: 2_000_000,
    annualMaxCents: 30_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'County Coroner',
    officeTypeId: 'county-row-other',
    titleContains: 'Coroner',
    pattern: /\b(?:county\s+)?coroner\b/iu,
    annualMinCents: 100_000,
    annualMaxCents: 25_000_000,
    unitKinds: ['county'],
  },
  {
    position: 'Township Supervisor',
    officeTypeId: 'township-board',
    titleContains: null,
    pattern: /\btownship\s+(?:supervisor|trustee|commissioner)\b/iu,
    annualMinCents: 10_000,
    annualMaxCents: 15_000_000,
    unitKinds: ['township'],
  },
  {
    position: 'Township Clerk',
    officeTypeId: 'township-officer',
    titleContains: 'Clerk',
    pattern: /\btownship\s+clerk\b/iu,
    annualMinCents: 10_000,
    annualMaxCents: 15_000_000,
    unitKinds: ['township'],
  },
  {
    position: 'School Board Member',
    officeTypeId: 'school-board',
    titleContains: null,
    pattern: /\bschool\s+board\s+(?:member|director|trustee)\b/iu,
    annualMinCents: 10_000,
    annualMaxCents: 6_000_000,
    unitKinds: ['school_district'],
  },
]);

export const DISCOVERED_PAY_TITLE_MAP: readonly TitleMapRow[] = Object.freeze(
  DISCOVERED_ELECTED_ROLES.map((r) => ({
    position: r.position,
    office_type_id: r.officeTypeId,
    title_contains: r.titleContains,
  })),
);

export type DiscoveredPayRecord = {
  readonly state: string;
  readonly year: number;
  readonly unitKey: string | null;
  readonly unitName: string;
  readonly unitKind: UnitKind;
  readonly county: string;
  readonly position: string;
  readonly rate: RegisterRate;
  readonly sourceUrl: string;
  readonly format: 'pdf' | 'html';
};

export type DiscoveredPayExtractResult = {
  readonly records: readonly DiscoveredPayRecord[];
  readonly stage: 'proposed' | 'decided' | 'paid';
  readonly skippedProposed: boolean;
  readonly skippedLines: number;
};

/**
 * Deterministic nightly rotating slice over a sorted target list so large states sweep every
 * verified official URL across consecutive nights instead of re-reading the same leading slice.
 * When `day` is omitted, returns the first `maxItems` entries.
 */
export function rotateSliceWindow<T>(
  items: readonly T[],
  maxItems: number,
  day?: string,
): readonly T[] {
  if (maxItems <= 0 || items.length === 0) return [];
  if (items.length <= maxItems) return items;
  if (day === undefined || !ISO_DAY_RE.test(day)) {
    return items.slice(0, maxItems);
  }
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  if (!Number.isFinite(ms)) return items.slice(0, maxItems);
  const dayNumber = Math.floor(ms / DAY_MS);
  const numSlices = Math.ceil(items.length / maxItems);
  const sliceIndex = ((dayNumber % numSlices) + numSlices) % numSlices;
  const start = sliceIndex * maxItems;
  return items.slice(start, start + maxItems);
}

/** Selects prioritized official HTML + PDF pay schedule URLs (excluding bulk AFR indexes) for a state using a deterministic nightly rotating slice. */
export function selectDiscoveredPayTargets(
  state: string,
  opts: {
    readonly maxUrls?: number;
    readonly day?: string;
    readonly excludedHosts?: ReadonlySet<string>;
    readonly baseDataDir?: string;
    readonly sources?: readonly DiscoveredPaySource[];
  } = {},
): readonly DiscoveredPaySource[] {
  const maxUrls = opts.maxUrls ?? DEFAULT_MAX_URLS_PER_STATE;
  const all =
    opts.sources ??
    loadDiscoveredPaySourcesSync({
      state,
      ...(opts.excludedHosts !== undefined ? { excludedHosts: opts.excludedHosts } : {}),
      ...(opts.baseDataDir !== undefined ? { baseDataDir: opts.baseDataDir } : {}),
      includeAfrPortals: false,
    });
  const eligible = all.filter(
    (entry) =>
      entry.state === state.toUpperCase() &&
      (entry.lane === 'city_elected_pay' || entry.lane === 'county_elected_pay'),
  );
  // Deterministic priority: canonical census unitKey first, then direct PDF schedules, then URL byte order.
  const sorted = [...eligible].sort((a, b) => {
    const aHasKey = a.unitKey !== undefined ? 1 : 0;
    const bHasKey = b.unitKey !== undefined ? 1 : 0;
    if (bHasKey !== aHasKey) return bHasKey - aHasKey;
    const aPdf = a.isPdf ? 1 : 0;
    const bPdf = b.isPdf ? 1 : 0;
    if (bPdf !== aPdf) return bPdf - aPdf;
    return a.url < b.url ? -1 : a.url > b.url ? 1 : 0;
  });
  return rotateSliceWindow(sorted, maxUrls, opts.day);
}

/** Selects verified official `bulk_afr_payroll` portals for a state (or nationwide when omitted). */
export function selectDiscoveredAfrPayrollPortals(
  opts: {
    readonly state?: string;
    readonly excludedHosts?: ReadonlySet<string>;
    readonly baseDataDir?: string;
  } = {},
): readonly DiscoveredPaySource[] {
  return loadDiscoveredPaySourcesSync({
    ...(opts.state !== undefined ? { state: opts.state } : {}),
    ...(opts.excludedHosts !== undefined ? { excludedHosts: opts.excludedHosts } : {}),
    ...(opts.baseDataDir !== undefined ? { baseDataDir: opts.baseDataDir } : {}),
    lanes: new Set(['bulk_afr_payroll']),
    includeAfrPortals: true,
  });
}

/** Selects a deterministic nightly rotating slice of verified official `bulk_afr_payroll` portals for a state. */
export function selectDiscoveredAfrPayrollTargets(
  state: string,
  opts: {
    readonly maxUrls?: number;
    readonly day?: string;
    readonly excludedHosts?: ReadonlySet<string>;
    readonly baseDataDir?: string;
    readonly sources?: readonly DiscoveredPaySource[];
  } = {},
): readonly DiscoveredPaySource[] {
  const maxUrls = opts.maxUrls ?? DEFAULT_MAX_AFR_PORTALS_PER_STATE;
  const st = state.toUpperCase();
  const all =
    opts.sources ??
    selectDiscoveredAfrPayrollPortals({
      state: st,
      ...(opts.excludedHosts !== undefined ? { excludedHosts: opts.excludedHosts } : {}),
      ...(opts.baseDataDir !== undefined ? { baseDataDir: opts.baseDataDir } : {}),
    });
  const eligible = all.filter((entry) => entry.state === st && entry.lane === 'bulk_afr_payroll');
  const sorted = [...eligible].sort((a, b) => {
    const aPdf = a.isPdf ? 1 : 0;
    const bPdf = b.isPdf ? 1 : 0;
    if (bPdf !== aPdf) return bPdf - aPdf;
    return a.url < b.url ? -1 : a.url > b.url ? 1 : 0;
  });
  return rotateSliceWindow(sorted, maxUrls, opts.day);
}

function inferUnitKindFromSource(source: Pick<DiscoveredPaySource, 'lane' | 'name'>): UnitKind {
  const lowerName = (source.name ?? '').toLowerCase();
  if (source.lane === 'county_elected_pay' || /\b(?:county|parish|borough)\b/u.test(lowerName)) {
    return 'county';
  }
  if (/\btownship\b/u.test(lowerName)) return 'township';
  if (/\bschool\s+district\b/u.test(lowerName)) return 'school_district';
  return 'city';
}

function inferYearFromText(text: string, fallbackYear: number): number {
  const fyMatch =
    /\b(?:FY|Fiscal\s+Year|Effective|Calendar\s+Year|Schedule|Ordinance\s+No\.?[^0-9]{0,12})\s*(202[0-9]|203[0-5])\b/iu.exec(
      text,
    );
  if (fyMatch?.[1] !== undefined) {
    const parsed = Number.parseInt(fyMatch[1], 10);
    if (parsed >= 2018 && parsed <= 2035) return parsed;
  }
  const years = [...text.matchAll(/\b(202[2-9])\b/gu)].map((m) => Number.parseInt(m[1] ?? '0', 10));
  if (years.length > 0) {
    return Math.max(...years);
  }
  return fallbackYear;
}

function parseDollarRateOnLine(line: string, role: DiscoveredRoleSpec): RegisterRate | null {
  if (NON_DISPLAYABLE_PERIOD_RE.test(line)) return null;
  if (PERCENT_ONLY_LINE_RE.test(line) && !/\$[\d,]+/u.test(line)) return null;

  const amountMatch =
    /\$\s*([0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]{2})?|[0-9]{3,6}(?:\.[0-9]{2})?)/u.exec(line);
  if (amountMatch?.[1] === undefined) return null;
  const numeric = Number(amountMatch[1].replaceAll(',', ''));
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  const cents = Math.round(numeric * 100);

  if (/\b(?:per\s+meeting|\/\s*meeting|each\s+meeting)\b/iu.test(line)) {
    if (cents < 1_000 || cents > 200_000) return null;
    return { kind: 'per_meeting', amount_cents: cents, period: 'meeting' };
  }
  if (/\b(?:per\s+month|monthly|\/\s*mo(?:nth)?)\b/iu.test(line)) {
    const annualized = cents * 12;
    if (annualized < role.annualMinCents || annualized > role.annualMaxCents) return null;
    return { kind: 'stipend', amount_cents: cents, period: 'month' };
  }
  if (/\b(?:per\s+day|per\s+diem|\/\s*day)\b/iu.test(line)) {
    if (cents < 1_500 || cents > 200_000) return null;
    return { kind: 'stipend', amount_cents: cents, period: 'day' };
  }
  // Annual rate: require explicit annual cue or a clearly annual salary table line.
  if (cents < role.annualMinCents || cents > role.annualMaxCents) return null;
  const kind = /\bstipend\b/iu.test(line) ? 'stipend' : 'salary';
  return { kind, amount_cents: cents, period: 'year' };
}

/**
 * Extracts zero-PII elected-official pay rates from extracted text of an official municipal or
 * county pay schedule (HTML or PDF). Fails closed on `proposed` / draft documents and strips all
 * inline PII before pattern matching.
 */
export function parseDiscoveredPayText(input: {
  readonly text: string;
  readonly source: Pick<
    DiscoveredPaySource,
    'state' | 'lane' | 'format' | 'url' | 'unitKey' | 'name'
  >;
  readonly fallbackYear: number;
}): DiscoveredPayExtractResult {
  const { cleaned: piiFree } = stripInlinePii(input.text);
  const stage = classifyPayDecisionStage(piiFree);
  if (!isDisplayablePayStage(stage)) {
    return { records: [], stage, skippedProposed: true, skippedLines: 0 };
  }

  const unitKind = inferUnitKindFromSource(input.source);
  const unitName = (input.source.name ?? '').trim();
  const unitKey =
    input.source.unitKey !== undefined && /^census:\d{6}$/u.test(input.source.unitKey)
      ? input.source.unitKey
      : null;
  if (unitKey === null && unitName === '') {
    return { records: [], stage, skippedProposed: false, skippedLines: 0 };
  }
  const county = unitKind === 'county' ? unitName.replace(/\s+county$/iu, '').trim() : '';
  const year = inferYearFromText(piiFree, input.fallbackYear);

  const lines = piiFree
    .split(/\r?\n|(?<=\.)\s+(?=[A-Z])/u)
    .map((line) => line.replace(/\s+/gu, ' ').trim())
    .filter((line) => line.length >= 8 && line.includes('$'));

  const records: DiscoveredPayRecord[] = [];
  const seenPositions = new Set<string>();
  let skippedLines = 0;

  for (const line of lines) {
    if (STAFF_EXCLUDED_RE.test(line) || EXCLUDED_PREPARER_STAFF_RE.test(line)) {
      skippedLines += 1;
      continue;
    }
    const role = DISCOVERED_ELECTED_ROLES.find(
      (candidate) => candidate.unitKinds.includes(unitKind) && candidate.pattern.test(line),
    );
    if (role === undefined) {
      skippedLines += 1;
      continue;
    }
    const rate = parseDollarRateOnLine(line, role);
    if (rate === null) {
      skippedLines += 1;
      continue;
    }
    const dedupeKey = `${role.position}|${rate.period}`;
    if (seenPositions.has(dedupeKey)) continue;
    if (looksPersonal(role.position) || containsAnyPii(role.position)) continue;
    seenPositions.add(dedupeKey);

    records.push({
      state: input.source.state,
      year,
      unitKey,
      unitName,
      unitKind,
      county,
      position: role.position,
      rate,
      sourceUrl: input.source.url,
      format: input.source.format,
    });
  }

  return { records, stage, skippedProposed: false, skippedLines };
}

/** Extracts zero-PII pay records from a fetched official HTML pay schedule page. */
export function parseDiscoveredPayHtml(input: {
  readonly html: string;
  readonly source: Pick<
    DiscoveredPaySource,
    'state' | 'lane' | 'format' | 'url' | 'unitKey' | 'name'
  >;
  readonly fallbackYear: number;
}): DiscoveredPayExtractResult {
  const text = extractHtmlText(input.html);
  return parseDiscoveredPayText({
    text,
    source: input.source,
    fallbackYear: input.fallbackYear,
  });
}

/** Extracts zero-PII pay records from a fetched official PDF pay schedule (text-layer PDFs only). */
export async function parseDiscoveredPayPdfBytes(input: {
  readonly bytes: Uint8Array;
  readonly source: Pick<
    DiscoveredPaySource,
    'state' | 'lane' | 'format' | 'url' | 'unitKey' | 'name'
  >;
  readonly fallbackYear: number;
}): Promise<DiscoveredPayExtractResult> {
  try {
    const pdf = await extractPdfText(input.bytes);
    if (!pdf.hasTextLayer) {
      return { records: [], stage: 'proposed', skippedProposed: false, skippedLines: 0 };
    }
    return parseDiscoveredPayText({
      text: pdf.text,
      source: input.source,
      fallbackYear: input.fallbackYear,
    });
  } catch (error) {
    if (error instanceof PdfUnreadable) {
      return { records: [], stage: 'proposed', skippedProposed: false, skippedLines: 0 };
    }
    throw error;
  }
}

/** Converts zero-PII `DiscoveredPayRecord`s into `s03-pay` `RegisterRecord`s. */
export function discoveredPayToRegisterRecords(
  records: readonly DiscoveredPayRecord[],
): readonly RegisterRecord[] {
  return records.map((rec) => ({
    year: rec.year,
    unit:
      rec.unitKey !== null && rec.unitKey.startsWith('census:')
        ? { pid6: rec.unitKey.slice('census:'.length) }
        : { name: rec.unitName, county: rec.county, kind: rec.unitKind },
    position: rec.position,
    ...(rec.rate.period === 'year' ? { annual_observed: true } : {}),
    rate: rec.rate,
    paid_cents: null,
    health_cents: null,
    retirement_cents: null,
    source_url: rec.sourceUrl,
  }));
}

function stateBucketKey(state: string, prefix: string = DISCOVERED_PAY_BUCKET_PREFIX): string {
  return `${prefix}/${state.toUpperCase()}.json`;
}

function recordMergeKey(rec: DiscoveredPayRecord): string {
  return `${rec.sourceUrl}|${rec.unitKey ?? rec.unitName}|${rec.position}|${String(rec.year)}|${rec.rate.period}`;
}

function mergeDiscoveredPayRecords(
  previous: readonly DiscoveredPayRecord[],
  incoming: readonly DiscoveredPayRecord[],
): readonly DiscoveredPayRecord[] {
  const byKey = new Map<string, DiscoveredPayRecord>();
  for (const rec of previous) {
    byKey.set(recordMergeKey(rec), rec);
  }
  for (const rec of incoming) {
    byKey.set(recordMergeKey(rec), rec);
  }
  return [...byKey.values()];
}

async function fetchTargetsIntoBucket(
  ctx: RunContext,
  state: string,
  targets: readonly DiscoveredPaySource[],
  bucketPrefix: string,
): Promise<{
  readonly records: readonly DiscoveredPayRecord[];
  readonly attempted: number;
  readonly pdfsRead: number;
  readonly htmlRead: number;
  readonly refusedHosts: number;
}> {
  const fallbackYear = Number.parseInt(ctx.today.slice(0, 4), 10);
  const records: DiscoveredPayRecord[] = [];
  const refusedHosts = new Set<string>();
  let attempted = 0;
  let pdfsRead = 0;
  let htmlRead = 0;

  for (const target of targets) {
    if (refusedHosts.has(target.host)) continue;
    attempted += 1;
    const fetched = await ctx.fetcher.fetch({
      url: target.url,
      class: 'crawl',
      method: 'GET',
      state: target.state,
      maxBytes: target.isPdf ? PDF_MAX_BYTES : HTML_MAX_BYTES,
    });
    if (fetched.kind === 'disallowed') {
      refusedHosts.add(target.host);
      continue;
    }
    if (fetched.kind === 'error') {
      if (fetched.status === 403 || fetched.status === 429) {
        refusedHosts.add(target.host);
      }
      continue;
    }
    if (fetched.kind !== 'ok') continue;
    const bytes = await ctx.bucket.getBytes(fetched.cacheKey);
    if (bytes === null) continue;

    const media = (fetched.contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    let extracted: DiscoveredPayExtractResult;
    if (target.isPdf || media === 'application/pdf') {
      pdfsRead += 1;
      extracted = await parseDiscoveredPayPdfBytes({
        bytes,
        source: target,
        fallbackYear,
      });
    } else if (media === '' || media === 'text/html' || media === 'application/xhtml+xml') {
      htmlRead += 1;
      extracted = parseDiscoveredPayHtml({
        html: new TextDecoder('utf-8').decode(bytes),
        source: target,
        fallbackYear,
      });
    } else if (media === 'text/plain' || media === 'text/csv') {
      htmlRead += 1;
      extracted = parseDiscoveredPayText({
        text: new TextDecoder('utf-8').decode(bytes),
        source: target,
        fallbackYear,
      });
    } else {
      continue;
    }

    for (const rec of extracted.records) {
      records.push(rec);
    }
  }

  if (records.length > 0) {
    const previous = await readStoredStateRecords(ctx, state, bucketPrefix);
    const merged = mergeDiscoveredPayRecords(previous, records);
    await ctx.bucket.putBytes(
      stateBucketKey(state, bucketPrefix),
      new TextEncoder().encode(JSON.stringify({ edition: ctx.today, records: merged })),
      'application/json',
    );
  }

  return {
    records,
    attempted,
    pdfsRead,
    htmlRead,
    refusedHosts: refusedHosts.size,
  };
}

/**
 * Fetches and extracts verified official pay HTML + PDF schedules for one state's nightly rotating
 * slice, obeying robots, refusal/403/429 stops per host, byte caps, and URL budget caps, and
 * merging zero-PII records across consecutive nights so prior slices are never dropped.
 */
export async function fetchDiscoveredPayForState(
  ctx: RunContext,
  state: string,
  opts: {
    readonly maxUrls?: number;
    readonly day?: string;
    readonly sources?: readonly DiscoveredPaySource[];
  } = {},
): Promise<{
  readonly records: readonly DiscoveredPayRecord[];
  readonly attempted: number;
  readonly pdfsRead: number;
  readonly htmlRead: number;
  readonly refusedHosts: number;
}> {
  const targets = selectDiscoveredPayTargets(state, {
    ...opts,
    day: opts.day ?? ctx.today,
  });
  return fetchTargetsIntoBucket(ctx, state, targets, DISCOVERED_PAY_BUCKET_PREFIX);
}

/**
 * Fetches and extracts verified official `bulk_afr_payroll` portals for one state's nightly
 * rotating slice, obeying robots, per-host stops, byte caps, and zero-PII invariants.
 */
export async function fetchDiscoveredAfrPayForState(
  ctx: RunContext,
  state: string,
  opts: {
    readonly maxUrls?: number;
    readonly day?: string;
    readonly sources?: readonly DiscoveredPaySource[];
  } = {},
): Promise<{
  readonly records: readonly DiscoveredPayRecord[];
  readonly attempted: number;
  readonly pdfsRead: number;
  readonly htmlRead: number;
  readonly refusedHosts: number;
}> {
  const targets = selectDiscoveredAfrPayrollTargets(state, {
    ...opts,
    day: opts.day ?? ctx.today,
  });
  return fetchTargetsIntoBucket(ctx, state, targets, DISCOVERED_AFR_BUCKET_PREFIX);
}

async function readStoredStateRecords(
  ctx: RunContext,
  state: string,
  prefix: string = DISCOVERED_PAY_BUCKET_PREFIX,
): Promise<readonly DiscoveredPayRecord[]> {
  const bytes = await ctx.bucket.getBytes(stateBucketKey(state, prefix));
  if (bytes === null) return [];
  try {
    const parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as {
      records?: DiscoveredPayRecord[];
    };
    return Array.isArray(parsed.records) ? parsed.records : [];
  } catch {
    return [];
  }
}

export const discoveredPayRegister: PayRegister = {
  id: DISCOVERED_PAY_REGISTER_ID,
  states: PIPELINE_STATES.map((s) => s.code),
  async fetch(ctx: RunContext): Promise<RegisterEdition | null> {
    let totalRecords = 0;
    for (const { code } of PIPELINE_STATES) {
      const result = await fetchDiscoveredPayForState(ctx, code);
      totalRecords += result.records.length;
    }
    if (totalRecords === 0) return null;
    return {
      edition: ctx.today,
      downloaded_on: ctx.today,
      source_url: DISCOVERED_PAY_INDEX_URL,
    };
  },
  async *rows(ctx: RunContext, state: string): AsyncIterable<RegisterRecord> {
    const stored = await readStoredStateRecords(ctx, state, DISCOVERED_PAY_BUCKET_PREFIX);
    for (const record of discoveredPayToRegisterRecords(stored)) {
      yield record;
    }
  },
  titleMap(): Promise<readonly TitleMapRow[]> {
    return Promise.resolve(DISCOVERED_PAY_TITLE_MAP);
  },
};

export const discoveredAfrPayRegister: PayRegister = {
  id: DISCOVERED_AFR_PAY_REGISTER_ID,
  states: PIPELINE_STATES.map((s) => s.code),
  async fetch(ctx: RunContext): Promise<RegisterEdition | null> {
    let totalRecords = 0;
    for (const { code } of PIPELINE_STATES) {
      const result = await fetchDiscoveredAfrPayForState(ctx, code);
      totalRecords += result.records.length;
    }
    if (totalRecords === 0) return null;
    return {
      edition: ctx.today,
      downloaded_on: ctx.today,
      source_url: DISCOVERED_PAY_INDEX_URL,
    };
  },
  async *rows(ctx: RunContext, state: string): AsyncIterable<RegisterRecord> {
    const stored = await readStoredStateRecords(ctx, state, DISCOVERED_AFR_BUCKET_PREFIX);
    for (const record of discoveredPayToRegisterRecords(stored)) {
      yield record;
    }
  },
  titleMap(): Promise<readonly TitleMapRow[]> {
    return Promise.resolve(DISCOVERED_PAY_TITLE_MAP);
  },
};
