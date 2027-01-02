// South Carolina Municipal Association (MASC) Compensation Survey reader
// (https://apps.masc.sc/CompensationSurvey/Reports/).
// Parses municipal Mayor and Council Member annual pay from the survey report HTML table.
// Municipal Judges are appointed in South Carolina and are excluded. Blank salary cells are
// omitted rather than treated as $0. Because the survey has no county column, municipalities
// are matched to Census units strictly by unique normalized name within SC; ambiguous names
// are refused rather than guessed.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import { bucketKeyParts, bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { TitleMapRow } from '../../pay/group.ts';
import type { PayRegister, RegisterEdition, RegisterRecord } from '../../pay/register.ts';
import { normalizeUnitName } from '../../pay/units.ts';
import type { UnitIndex } from '../../pay/units.ts';
import {
  DatasetFileMissingError,
  EDITION_RECORD_FILE,
  EditionRecordSchema,
  readEditionRecord,
} from '../dataset.ts';

export const SOURCE_IDS = ['sc-masc-compensation'] as const;
export const SC_MASC_DATASET = 'sc-masc-compensation';
export const SC_MASC_REPORTS_URL = 'https://apps.masc.sc/CompensationSurvey/Reports/';

export type ScMascPosition = 'Mayor' | 'Council Member';

const ELECTED_POSITIONS: ReadonlySet<string> = new Set<ScMascPosition>(['Mayor', 'Council Member']);

export type ScMascSalaryRow = {
  readonly state: 'SC';
  readonly town: string;
  readonly population: number | null;
  readonly position: ScMascPosition;
  readonly headcount: number | null;
  readonly annualSalaryCents: number;
  readonly surveyYear: number;
  readonly sourceUrl: string;
  readonly quote: string;
};

export type ScMascParseResult = {
  readonly records: readonly ScMascSalaryRow[];
  readonly skippedBlankSalary: number;
  readonly skippedAppointed: number;
  readonly droppedContact: number;
};

export type ScMascParseOptions = {
  readonly surveyYear: number;
  readonly sourceUrl?: string;
};

function collapseSpaces(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

function parseDollarCents(raw: string): number | null {
  const cleaned = collapseSpaces(raw).replace(/^\$/u, '').replace(/,/gu, '');
  if (cleaned === '') return null;
  if (!/^\d+(?:\.\d{1,2})?$/u.test(cleaned)) return null;
  const parsed = Number.parseFloat(cleaned);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.round(parsed * 100);
}

function parsePositiveInt(raw: string): number | null {
  const cleaned = collapseSpaces(raw).replace(/,/gu, '');
  if (!/^\d+$/u.test(cleaned)) return null;
  const n = Number.parseInt(cleaned, 10);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function formatDollars(cents: number): string {
  const dollars = Math.floor(cents / 100);
  const rem = cents % 100;
  return rem === 0
    ? `$${dollars.toLocaleString('en-US')}`
    : `$${dollars.toLocaleString('en-US')}.${String(rem).padStart(2, '0')}`;
}

/**
 * Parses an HTML report from the South Carolina MASC Compensation Survey.
 * Extracts Mayor and Council Member annual salaries; skips Municipal Judge (appointed)
 * and blank or non-positive salary cells.
 */
export function parseScMascReportHtml(html: string, opts: ScMascParseOptions): ScMascParseResult {
  const sourceUrl = opts.sourceUrl ?? SC_MASC_REPORTS_URL;
  const $ = load(html);
  const records: ScMascSalaryRow[] = [];
  let skippedBlankSalary = 0;
  let skippedAppointed = 0;
  let droppedContact = 0;

  let currentTown: string | null = null;
  let currentPop: number | null = null;

  $('tr').each((_, tr) => {
    const cells = $(tr)
      .children('th,td')
      .map((__, cell) => collapseSpaces($(cell).text()))
      .get();

    if (cells.length === 1) {
      const heading = cells[0] ?? '';
      if (heading !== '' && !heading.startsWith('Search') && !heading.startsWith('Position')) {
        currentTown = heading;
        currentPop = null;
      }
      return;
    }

    if (cells.length >= 2 && cells[0] === 'Population:') {
      currentPop = parsePositiveInt(cells[1] ?? '');
      return;
    }

    if (cells.length >= 5 && currentTown !== null) {
      const title = cells[0] ?? '';
      if (title === 'Municipal Judge') {
        skippedAppointed += 1;
        return;
      }
      if (!ELECTED_POSITIONS.has(title)) return;

      if (looksPersonal(currentTown) || looksPersonal(title)) {
        droppedContact += 1;
        return;
      }

      const amountCents = parseDollarCents(cells[3] ?? '');
      if (amountCents === null) {
        skippedBlankSalary += 1;
        return;
      }

      const headcount = parsePositiveInt(cells[1] ?? '');
      const position = title as ScMascPosition;
      records.push({
        state: 'SC',
        town: currentTown,
        population: currentPop,
        position,
        headcount,
        annualSalaryCents: amountCents,
        surveyYear: opts.surveyYear,
        sourceUrl,
        quote: `MASC ${String(opts.surveyYear)} Compensation Survey, ${currentTown}, ${position}: ${formatDollars(amountCents)}/yr`,
      });
    }
  });

  return { records, skippedBlankSalary, skippedAppointed, droppedContact };
}

/**
 * Resolves a South Carolina municipality name to its unique Census PID6 in `units`.
 * Returns null if zero or multiple SC municipalities share the normalized name.
 */
export function resolveUniqueScTownPid6(town: string, units: UnitIndex): string | null {
  const target = normalizeUnitName(town);
  if (target === '') return null;
  const matches: string[] = [];
  for (const [pid6, unit] of units.byPid6) {
    if (unit.kind !== 'city') continue;
    if (normalizeUnitName(unit.name) === target) {
      matches.push(pid6);
    }
  }
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

/**
 * Converts parsed SC MASC rows into pipeline `RegisterRecord` entries by uniquely matching
 * each municipality name against the SC Census unit index.
 */
export function toScMascRegisterRecords(
  rows: readonly ScMascSalaryRow[],
  units: UnitIndex,
): { readonly records: RegisterRecord[]; readonly unmatched: number } {
  const records: RegisterRecord[] = [];
  let unmatched = 0;
  for (const row of rows) {
    const pid6 = resolveUniqueScTownPid6(row.town, units);
    if (pid6 === null) {
      unmatched += 1;
      continue;
    }
    records.push({
      year: row.surveyYear,
      unit: { pid6 },
      position: row.position,
      annual_observed: true,
      rate: {
        kind: 'salary',
        amount_cents: row.annualSalaryCents,
        period: 'year',
      },
      paid_cents: null,
      health_cents: null,
      retirement_cents: null,
      source_url: row.sourceUrl,
    });
  }
  return { records, unmatched };
}

export const SC_MASC_TITLE_MAP: readonly TitleMapRow[] = Object.freeze([
  { position: 'Mayor', office_type_id: 'mayor', title_contains: null },
  { position: 'Council Member', office_type_id: 'city-council', title_contains: null },
]);

async function* scMascRows(
  ctx: RunContext,
  state: string,
  units: UnitIndex,
): AsyncIterable<RegisterRecord> {
  if (state !== 'SC') return;
  const editions = new Set<string>();
  for await (const info of ctx.bucket.list(bucketKeys.datasetPrefix(SC_MASC_DATASET))) {
    const parts = bucketKeyParts.dataset(info.key);
    if (
      parts !== null &&
      info.key.endsWith(`/${EDITION_RECORD_FILE}`) &&
      /^\d{4}$/u.test(parts.edition)
    ) {
      editions.add(parts.edition);
    }
  }
  for (const edition of [...editions].sort()) {
    const record = await readEditionRecord(ctx, SC_MASC_DATASET, edition);
    if (record === null) continue;
    for (const file of record.files) {
      const key = bucketKeys.dataset(SC_MASC_DATASET, edition, file.name);
      const bytes = await ctx.bucket.getBytes(key);
      if (bytes === null) throw new DatasetFileMissingError(key);
      const html = new TextDecoder('utf-8').decode(bytes);
      const parsed = parseScMascReportHtml(html, {
        surveyYear: Number(edition),
        sourceUrl: file.url ?? record.source_url,
      });
      yield* toScMascRegisterRecords(parsed.records, units).records;
    }
  }
}

const SC_MASC_ALLOWED_HOSTS: ReadonlySet<string> = new Set(['apps.masc.sc', 'www.masc.sc']);

/** Discovers a direct report subpage link on `apps.masc.sc` when the landing page links to one. */
export function findScMascReportUrl(
  html: string,
  baseUrl: string = SC_MASC_REPORTS_URL,
): string | null {
  const $ = load(html);
  let chosen: string | null = null;
  $('a[href]').each((_, el) => {
    if (chosen !== null) return;
    const href = ($(el).attr('href') ?? '').trim();
    if (href === '' || href.startsWith('#') || href.startsWith('javascript:')) return;
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return;
    if (!SC_MASC_ALLOWED_HOSTS.has(resolved.hostname.toLowerCase())) return;
    if (/CompensationSurvey\/Reports\/.+/iu.test(resolved.pathname + resolved.search)) {
      chosen = resolved.toString().replace(/^http:/u, 'https:');
    }
  });
  return chosen;
}

function inferScMascYear(html: string, fallbackDay: string): number {
  const match = /\b(202[0-9]|203[0-5])\s+Compensation\s+Survey\b/iu.exec(html);
  if (match?.[1] !== undefined) return Number.parseInt(match[1], 10);
  return Number.parseInt(fallbackDay.slice(0, 4), 10);
}

/**
 * Fetches the MASC Compensation Survey report page (and any linked report subpage), parses
 * Mayor and Council Member annual salaries, persists the edition on success, and emits a
 * structured 0-row alarm if zero rows are extracted.
 */
export async function fetchScMascEdition(ctx: RunContext): Promise<RegisterEdition | null> {
  const res = await ctx.fetcher.fetch({
    url: SC_MASC_REPORTS_URL,
    class: 'adapter',
    state: 'SC',
    maxBytes: 5_000_000,
  });
  if (res.kind !== 'ok' || res.status !== 200) {
    ctx.log.warn('pay_register.zero_rows', {
      register: SC_MASC_DATASET,
      state: 'SC',
      reason: 'report_fetch_failed',
    });
    return null;
  }
  const bytes = await ctx.bucket.getBytes(res.cacheKey);
  if (bytes === null) {
    ctx.log.warn('pay_register.zero_rows', {
      register: SC_MASC_DATASET,
      state: 'SC',
      reason: 'report_cache_missing',
    });
    return null;
  }
  let html = new TextDecoder('utf-8').decode(bytes);
  let sourceUrl = res.finalUrl;
  let surveyYear = inferScMascYear(html, ctx.today);
  let parsed = parseScMascReportHtml(html, { surveyYear, sourceUrl });

  if (parsed.records.length === 0) {
    const linked = findScMascReportUrl(html, sourceUrl);
    if (linked !== null && linked !== sourceUrl) {
      const subRes = await ctx.fetcher.fetch({
        url: linked,
        class: 'adapter',
        state: 'SC',
        maxBytes: 5_000_000,
      });
      if (subRes.kind === 'ok' && subRes.status === 200) {
        const subBytes = await ctx.bucket.getBytes(subRes.cacheKey);
        if (subBytes !== null) {
          html = new TextDecoder('utf-8').decode(subBytes);
          sourceUrl = subRes.finalUrl;
          surveyYear = inferScMascYear(html, ctx.today);
          parsed = parseScMascReportHtml(html, { surveyYear, sourceUrl });
        }
      }
    }
  }

  const edition = String(surveyYear);
  if (parsed.records.length === 0) {
    ctx.log.warn('pay_register.zero_rows', {
      register: SC_MASC_DATASET,
      state: 'SC',
      edition,
      reason: 'zero_parsed_rows',
    });
    return null;
  }

  const payload = new TextEncoder().encode(html);
  const fileName = 'masc-report.html';
  await ctx.bucket.putBytes(
    bucketKeys.dataset(SC_MASC_DATASET, edition, fileName),
    payload,
    'text/html; charset=utf-8',
  );
  const sha256 = createHash('sha256').update(payload).digest('hex');
  const editionRecord = EditionRecordSchema.parse({
    dataset: SC_MASC_DATASET,
    edition,
    downloaded_on: ctx.today,
    source_url: sourceUrl,
    seeded: false,
    files: [
      {
        name: fileName,
        url: sourceUrl,
        sha256,
        bytes: payload.byteLength,
        etag: res.etag,
        last_modified: res.lastModified,
      },
    ],
  });
  await ctx.bucket.putBytes(
    bucketKeys.dataset(SC_MASC_DATASET, edition, EDITION_RECORD_FILE),
    new TextEncoder().encode(JSON.stringify(editionRecord)),
    'application/json',
  );
  return {
    edition,
    downloaded_on: ctx.today,
    source_url: sourceUrl,
  };
}

export const scMascRegister: PayRegister = {
  id: SC_MASC_DATASET,
  states: ['SC'],
  fetch: (ctx) => fetchScMascEdition(ctx),
  rows: (ctx, state, units) => scMascRows(ctx, state, units),
  titleMap: () => Promise.resolve(SC_MASC_TITLE_MAP),
};
