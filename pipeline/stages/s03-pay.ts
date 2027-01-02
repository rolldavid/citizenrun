// Stage 3b (PIPE-pay): each pay register's records grouped into per-unit pay rows, and each statute
// pay file entry grounded against its page with change detection (D-945). PIPE-expand joins both
// files to the offices (D-942). No row, log line or file holds a person's name (D-084, D-116).
import { isDeepStrictEqual } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { z } from 'zod';
import { decodeHtml } from '../crawlers/text-decode.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { PdfUnreadable, extractPdfText } from '../crawlers/text-pdf.ts';
import { storeText, textSha256 } from '../crawlers/text-store.ts';
import { isQuoteGrounded, textKeys, tightKey } from '../extract/grounding.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { isReadSource, loadSources } from '../lib/data-files.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import { dataDir } from '../lib/paths.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import {
  loadSocrataPayroll,
  loadStatutePayFiles,
  loadTitleMap,
  payDir,
} from '../pay/data-files.ts';
import type { SocrataPayrollFile, StatutePayEntry, StatutePayFile } from '../pay/data-files.ts';
import {
  NE_BASE,
  NE_COURTS,
  NE_DISTRICT_ROLES,
  requiresDistrictRoles,
} from '../pay/nebraska-salary.ts';
import { riIssues, RI_TITLE, RI_LIMIT } from '../pay/rhode-island.ts';
import { PA_EXECUTIVES, PA_COLUMNS, PA_ISSUE } from '../pay/pennsylvania-salary.ts';
import { ARIZONA_COLUMNS, ARIZONA_PAY } from '../pay/arizona-salary.ts';
import { KY_CLERKS_FY27, MI_SALARY_ISSUE, NC_SALARY_ISSUE } from '../pay/appropriations.ts';
import { countySurveys, IA_ISAC_REGISTER } from '../pay/county-period.ts';
import { AR_REGISTER } from '../pay/arkansas-county.ts';
import { nhProof } from '../sources/pay/nh-nhac.ts';
import { arkansasProof } from '../sources/pay/ar-aac.ts';
import { iowaProof } from '../sources/pay/ia-isac.ts';
import { citationText } from '../collect/citation-pages.ts';
import { savedSalaryText } from '../pay/saved-salary.ts';
import { groupRegister, payGroupKey } from '../pay/group.ts';
import type { MatchedRecord, TitleMapRow } from '../pay/group.ts';
import { schoolRegisterEvidence, schoolRegisterQuote } from '../pay/school-register.ts';
import type { RegisterEdition } from '../pay/register.ts';
import {
  PAY_FILES,
  citedParts,
  PayRegisterRowSchema,
  StatutePageRowSchema,
  StatutePayRowSchema,
} from '../pay/schema.ts';
import type {
  CitedPart,
  PayRegisterRow,
  StatuteMark,
  StatutePageRow,
  StatutePart,
  StatutePayRow,
} from '../pay/schema.ts';
import { buildUnitIndex, inState, matchUnit, unitByPid6 } from '../pay/units.ts';
import type { UnitIndex } from '../pay/units.ts';
import { LISTING_DATASET, readParsedListing } from '../sources/census-gus.ts';
import type { ParsedListingRow } from '../sources/census-gus.ts';
import { PAY_REGISTER_ENTRIES } from '../sources/pay/index.ts';
import type { RegisteredPayRegister } from '../sources/pay/index.ts';
import {
  SENATE_SALARIES_ID,
  fetchSenateSalaries,
  senateSalaryYears,
} from '../sources/pay/senate-salaries.ts';
import { titleMapOf } from '../sources/pay/socrata-payroll.ts';
import { loadStageRows } from './shared/stage-io.ts';
import { appendAll } from '../lib/arrays.ts';
import {
  countMatchedUnitsByRegister,
  evaluatePayRegisterHealth,
  formatPayHealthDetail,
  payObservationsFromStageRun,
  shouldPreservePreviousPayRows,
} from '../ops/pay-health.ts';

/** The files this stage writes, by their `writeRows` names. */
export const S03_PAY_FILES = PAY_FILES;

/** The non-blocking check that carries the stage's counters. */
export const PAY_STAGE_CHECK = 'pay';
/** The non-blocking check that lists the statute parts whose page changed under them. */
export const STATUTE_REVIEW_CHECK = 'statute_review';
/** The non-blocking check that reports register matched-unit drift and freshness alarms. */
export const PAY_HEALTH_CHECK = 'pay_health';

const CoverageRowSchema = z.strictObject({
  name: z.string().min(1).max(200),
  value: z.int().min(0),
});

const DETAIL_MAX = 2000;

export type S03PayDeps = {
  readonly registers: readonly RegisteredPayRegister[];
  /** The folder of the statute pay files (`data/pay/statutes/`). */
  readonly statutesDir: string;
  /** The data folder the office types, title maps and payroll datasets are read from. */
  readonly dataDir: string;
  /** The data/sources.yaml rows: their ids and whether they may be read. */
  readonly sources: () => Promise<readonly SourceRow[]>;
};

export type S03PayModule = StageModule & {
  /** Before expansion check only new or edited citations. Never refresh registers here. */
  repair: StageModule['run'];
  /** PIPE-pay step 1 (`--fetch`): every register that may be read, once for the run. */
  fetchRegisters(ctx: RunContext): Promise<Readonly<Record<string, RegisterEdition | null>>>;
  /** The counters of the state's last run in this process, for the command's dry-run line. */
  countsOf(state: string): Readonly<Record<string, number>> | null;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, name: string, by = 1): void {
  counts[name] = (counts[name] ?? 0) + by;
}

/** True when at least one of the register's data/sources.yaml rows may be read (D-331). */
export type SourceRow = Pick<SourceEntry, 'id' | 'forbidden' | 'adapter' | 'link_only'>;

function mayReadSourceId(id: string, sources: readonly SourceRow[]): boolean {
  const row = sources.find((source) => source.id === id);
  return row !== undefined && isReadSource(row);
}

function mayRead(entry: RegisteredPayRegister, sources: readonly SourceRow[]): boolean {
  return entry.sourceIds.some((id) => mayReadSourceId(id, sources));
}

/** The state's unit index from its newest complete base load's listing edition; null without one. */
async function unitIndexOf(ctx: RunContext, state: string): Promise<UnitIndex | null> {
  const meta = await readStageMeta(ctx.bucket, 's01-base', state);
  const edition = meta?.datasets[LISTING_DATASET]?.edition;
  if (edition === undefined) {
    return null;
  }
  const rows: ParsedListingRow[] = [];
  for await (const row of readParsedListing(ctx, edition)) {
    if (inState(row, state)) {
      rows.push(row);
    }
  }
  return buildUnitIndex(rows, state);
}

/**
 * The title map of a register (PIPE-pay step 3): the one it carries when it lists its positions
 * itself; else its `data/pay/title-maps/<id>.yaml`; else, for a payroll dataset of
 * `data/pay/socrata-payroll.yaml`, that dataset's positions. A register with none maps nothing.
 */
async function registerTitleMap(
  entry: RegisteredPayRegister,
  dataDir: string,
  socrata: () => Promise<SocrataPayrollFile>,
): Promise<readonly TitleMapRow[]> {
  if (entry.register.titleMap !== undefined) {
    return entry.register.titleMap();
  }
  const id = entry.register.id;
  const file = await loadTitleMap(id, dataDir);
  if (file !== null) {
    return file.rows;
  }
  const dataset = (await socrata()).datasets.find((row) => row.id === id);
  return dataset === undefined ? [] : titleMapOf(dataset);
}

/** PIPE-pay steps 2 to 4 for one register: its records joined to units and grouped. */
async function registerRows(
  ctx: RunContext,
  state: string,
  entry: RegisteredPayRegister,
  units: UnitIndex,
  previous: readonly PayRegisterRow[],
  deps: S03PayDeps,
  socrata: () => Promise<SocrataPayrollFile>,
): Promise<{ rows: readonly PayRegisterRow[]; counts: Record<string, number> }> {
  const id = entry.register.id;
  const counts: Record<string, number> = {
    [`units_unmatched:${id}`]: 0,
    [`units_ambiguous:${id}`]: 0,
  };
  const titleMap = await registerTitleMap(entry, deps.dataDir, socrata);
  const schoolMatch = await schoolRegisterEvidence(ctx, id, units, previous);
  const schoolIds = new Map<string, string>();
  const matched: MatchedRecord[] = [];
  for await (const record of entry.register.rows(ctx, state, units)) {
    let key: string | null;
    let agency: string | null = null;
    if ('pid6' in record.unit) {
      key = unitByPid6(units, record.unit.pid6)?.key ?? null;
      if (key === null) bump(counts, `units_unmatched:${id}`);
    } else if ('state' in record.unit) {
      key = record.unit.state === state ? `state:${state}` : null;
      if (key === null) bump(counts, `units_unmatched:${id}`);
    } else {
      const found = schoolMatch
        ? schoolMatch(record.unit, record.year)
        : matchUnit(units, record.unit);
      if (typeof found !== 'string' && 'leaid' in found) {
        agency = found.leaid;
        schoolIds.set(found.key + '|' + String(record.year), agency);
        bump(counts, `school_name_records:${id}`);
      }
      key = typeof found === 'string' ? null : found.key;
      if (found === 'unmatched') bump(counts, `units_unmatched:${id}`);
      if (found === 'ambiguous') bump(counts, `units_ambiguous:${id}`);
    }
    if (key === null) {
      continue;
    }
    // Only the fields of the record type are copied: a reader's extra field never reaches a row.
    matched.push({
      year: record.year,
      jurisdiction_key: key,
      position: record.position,
      rate: record.rate,
      // A secondary school name match authorizes a stated rate only.
      annual_observed: agency === null && record.annual_observed === true,
      // The extra district-name proof permits a stated position rate only.
      // Keep missing rates in the group, so mixed rows still veto a salary.
      paid_cents: agency === null ? record.paid_cents : null,
      health_cents: record.health_cents,
      retirement_cents: record.retirement_cents,
      source_url: record.source_url,
    });
  }
  const previousYear = new Map<string, number>();
  for (const row of previous) {
    if (row.pay !== null && row.pay.period === 'year') {
      previousYear.set(
        payGroupKey(row.jurisdiction_key, row.office_type_id, row.title_contains, row.year),
        row.pay.amount_cents,
      );
    }
  }
  const grouped = groupRegister(matched, titleMap, previousYear, {
    register: id,
    checkedAt: ctx.now.toISOString(),
  });
  if (countySurveys.has(id)) {
    if (grouped.rows.length !== matched.length || matched.length === 0)
      throw new Error('Incomplete county salary join');
    const proof =
      id === IA_ISAC_REGISTER ? iowaProof : id === AR_REGISTER ? arkansasProof : nhProof;
    return {
      rows: grouped.rows.map((row) => proof(row, units)),
      counts: { ...counts, ...grouped.counts },
    };
  }
  const rows = !schoolIds.size
    ? grouped.rows
    : grouped.rows.map((row) => {
        const leaid = schoolIds.get(row.jurisdiction_key + '|' + String(row.year));
        return leaid ? schoolRegisterQuote(row, leaid) : row;
      });
  return { rows, counts: { ...counts, ...grouped.counts } };
}

type PageText = { readonly kind: 'text'; readonly text: string } | { readonly kind: 'none' };

function mediaType(contentType: string | null): string {
  return (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

/** A fetched page's text by its media type, as PIPE-templates step 3 reads it. */
async function pageText(
  ctx: RunContext,
  result: Extract<FetchResult, { kind: 'ok' }>,
  schedule: boolean,
): Promise<PageText> {
  const body = await ctx.bucket.getBytes(result.cacheKey);
  if (body === null) {
    return { kind: 'none' };
  }
  switch (mediaType(result.contentType)) {
    case 'text/html':
    case 'application/xhtml+xml':
      // Follow the declared encoding for exact schedule proofs. Mississippi
      // uses Windows-1252 spaces even in the effective date. Leave the
      // existing text digests of unrelated statute pages untouched.
      return {
        kind: 'text',
        text: extractHtmlText(
          schedule ? decodeHtml(body, result.contentType) : new TextDecoder('utf-8').decode(body),
        ),
      };
    case 'application/pdf': {
      try {
        const pdf = await extractPdfText(body);
        return pdf.hasTextLayer ? { kind: 'text', text: pdf.text } : { kind: 'none' };
      } catch (error) {
        if (error instanceof PdfUnreadable) {
          return { kind: 'none' };
        }
        throw error;
      }
    }
    case 'text/plain':
      return { kind: 'text', text: new TextDecoder('utf-8').decode(body).normalize('NFC') };
    default:
      return { kind: 'none' };
  }
}

/** The text a page had at its last read, from the text cache; null when it is not there. */
async function cachedText(ctx: RunContext, sha: string | null): Promise<string | null> {
  if (sha === null) {
    return null;
  }
  const bytes = await ctx.bucket.getBytes(bucketKeys.textCache(sha));
  if (bytes === null) return null;
  const text = gunzipSync(bytes).toString('utf8');
  return textSha256(text) === sha ? text : null;
}

function priorMark(rows: readonly StatutePayRow[], entries: readonly StatutePayEntry[]) {
  // A condition, eligibility limit or effective date may change even
  // when the quoted rate stays the same. Review all parts together.
  const schedules = new Map(
    entries.filter((row) => row.service_schedule).map((row) => [row.key, row.service_schedule]),
  );
  const previousRows = new Map(rows.map((row) => [row.key, row]));
  /** The earlier mark of a part when the earlier entry cited the same page and quote. */
  return (key: string, part: StatutePart, node: CitedPart): StatuteMark | null => {
    const row = previousRows.get(key);
    if (
      row === undefined ||
      (schedules.has(key) && !isDeepStrictEqual(row.service_schedule, schedules.get(key)))
    )
      return null;
    const old = citedParts(row).find(([name]) => name === part)?.[1];
    if (old === undefined || old.source_url !== node.source_url || old.quote !== node.quote) {
      return null;
    }
    return row.grounded[part] ?? null;
  };
}

class RepairDeferred extends Error {}

export type StatuteGrounding = {
  readonly rows: readonly StatutePayRow[];
  readonly pages: readonly StatutePageRow[];
  readonly counts: Record<string, number>;
  /** `<entry key>:<part>` of every part whose quote no longer grounds on its changed page. */
  readonly review: readonly string[];
};

/**
 * PIPE-pay step 5: every cited part of the state's entries checked against its page. Each page is
 * requested with the validators of its last read; an unchanged answer (304, or the same extracted
 * text) is not re-grounded and keeps each part's earlier mark with today's check. A changed page is
 * re-grounded: a part whose quote no longer grounds on it is `ungrounded`, counted
 * `statute_changed` and listed for review. A page that cannot be read carries an earlier grounded
 * mark of the same quote with its own check time (`carried`); any other part is `unreachable`.
 */
export async function groundStatutes(
  ctx: RunContext,
  state: string,
  entries: readonly StatutePayEntry[],
  previous: { readonly rows: readonly StatutePayRow[]; readonly pages: readonly StatutePageRow[] },
  repairOnly?: { readonly urls: ReadonlySet<string>; readonly until: number },
): Promise<StatuteGrounding> {
  const now = ctx.now.toISOString();
  const counts: Record<string, number> = {
    statute_entries: entries.length,
    statute_pages: 0,
    statute_unchanged: 0,
    statute_regrounded: 0,
    statute_unreachable: 0,
    statute_changed: 0,
    statute_quote_ungrounded: 0,
    statute_benefits_partial: 0,
  };
  const review: string[] = [];
  const earlier = priorMark(previous.rows, entries);
  const previousPages = new Map(previous.pages.map((page) => [page.url, page]));

  const scheduleKeys = new Set(entries.filter((row) => row.service_schedule).map((row) => row.key));
  const byUrl = new Map<string, { key: string; part: StatutePart; node: CitedPart }[]>();
  for (const entry of entries) {
    const health = entry.benefits?.health ?? null;
    const retirement = entry.benefits?.retirement ?? null;
    if ((health === null) !== (retirement === null)) {
      // One benefit only: kept in the record, never written as benefits (ruling R4).
      bump(counts, 'statute_benefits_partial');
    }
    for (const [part, node] of citedParts(entry)) {
      const list = byUrl.get(node.source_url) ?? [];
      list.push({ key: entry.key, part, node });
      byUrl.set(node.source_url, list);
    }
  }

  const marks = new Map<string, Partial<Record<StatutePart, StatuteMark>>>();
  const setMark = (key: string, part: StatutePart, mark: StatuteMark) => {
    const entryMarks = marks.get(key) ?? {};
    entryMarks[part] = mark;
    marks.set(key, entryMarks);
  };
  const pages: StatutePageRow[] = [];
  for (const url of [...byUrl.keys()].sort(byteOrder)) {
    const parts = byUrl.get(url) ?? [];
    const before = previousPages.get(url) ?? null;
    if (repairOnly !== undefined && !repairOnly.urls.has(url)) {
      // Never advance the check time of an unrequested page or any part it supplied.
      for (const { key, part, node } of parts) {
        const mark = earlier(key, part, node);
        if (mark === null) throw new Error('Missing prior statute mark');
        setMark(key, part, mark);
      }
      if (before !== null) pages.push(before);
      continue;
    }
    if (repairOnly && Date.now() >= repairOnly.until) throw new RepairDeferred();
    // A previous network failure on a new quote has no usable answer.
    // A conditional 304 alone would turn it into a permanent unsupported mark.
    const retry = parts.some(
      ({ key, part, node }) => earlier(key, part, node)?.reason === 'unreachable',
    );
    const validators =
      !retry && before !== null && (before.etag !== null || before.last_modified !== null)
        ? { conditional: { etag: before.etag, lastModified: before.last_modified } }
        : {};
    const result = await ctx.fetcher.fetch({
      url,
      class: 'crawl',
      method: 'GET',
      state,
      ...(state === 'NV' ? { checkCitation: true as const } : {}),
      ...validators,
    });
    bump(counts, 'statute_pages');
    let text: string | null = null;
    let unchanged = false;
    let readable = true;
    let checkedAt = now;
    if (result.kind === 'not_modified') {
      unchanged = before !== null;
      pages.push(
        before === null
          ? { url, etag: null, last_modified: null, text_sha256: null, checked_at: now }
          : { ...before, checked_at: now },
      );
    } else if (result.kind === 'ok') {
      const page = await pageText(
        ctx,
        result,
        parts.some(({ key }) => scheduleKeys.has(key)),
      );
      if (page.kind === 'text') {
        const sha = await storeText(ctx.bucket, page.text);
        text = page.text;
        unchanged = before?.text_sha256 === sha;
        pages.push({
          url,
          etag: result.etag,
          last_modified: result.lastModified,
          text_sha256: sha,
          checked_at: now,
        });
      } else {
        readable = false;
        pages.push({ url, etag: null, last_modified: null, text_sha256: null, checked_at: now });
      }
    } else {
      const saved =
        result.kind === 'disallowed' && result.reason === 'local_only' && result.localBrowser
          ? await citationText(ctx, state, url, before?.checked_at ?? null)
          : (result.kind === 'disallowed' && result.reason === 'local_only') ||
              ((url === MI_SALARY_ISSUE || url === NC_SALARY_ISSUE) &&
                result.kind === 'error' &&
                result.reason === 'network' &&
                result.status === null)
            ? await savedSalaryText(ctx, state, url, before?.checked_at ?? null)
            : null;
      if (saved === null) {
        readable = false;
        if (before !== null) pages.push(before);
      } else {
        checkedAt = saved.savedAt;
        text = saved.text;
        pages.push({
          url,
          etag: null,
          last_modified: null,
          text_sha256: await storeText(ctx.bucket, text),
          checked_at: checkedAt,
        });
        bump(counts, 'statute_saved');
      }
    }
    if (!readable) {
      bump(counts, 'statute_unreachable');
      for (const { key, part, node } of parts) {
        const mark = earlier(key, part, node);
        setMark(
          key,
          part,
          mark?.grounded === true
            ? { grounded: true, checked_at: mark.checked_at, reason: 'carried' }
            : { grounded: false, checked_at: now, reason: 'unreachable' },
        );
      }
      continue;
    }
    if (unchanged) {
      bump(counts, 'statute_unchanged');
    }
    let keys: ReturnType<typeof textKeys> | null = null;
    const ground = async (quote: string, schedule: boolean): Promise<boolean | null> => {
      if (keys === null) {
        const source = text ?? (await cachedText(ctx, before?.text_sha256 ?? null));
        if (source === null) return null;
        // The annual-rate quote alone cannot prove the county's group. This
        // digest covers the reviewed FY2027 rate table AND all 120 assigned
        // counties on the three extracted pages. Recheck both on any change.
        if (
          url === KY_CLERKS_FY27 &&
          textSha256(source) !== 'b0792baaf6cb5152368a38cd9d8d5fd29951a95e2454089d20593227c3605bb6'
        )
          return false;
        keys = textKeys(source);
      }
      if (
        url === NE_COURTS &&
        (!isQuoteGrounded(NE_BASE, keys) ||
          (requiresDistrictRoles(quote) && !isQuoteGrounded(NE_DISTRICT_ROLES, keys)))
      )
        return false;
      if (
        url === PA_EXECUTIVES &&
        (!isQuoteGrounded(PA_COLUMNS, keys) || !isQuoteGrounded(PA_ISSUE, keys))
      )
        return false;
      const ri = riIssues.get(url);
      if (ri) {
        for (const fragment of [RI_TITLE, RI_LIMIT, '* Effective ' + ri.effective, quote]) {
          if (!keys.tight.includes(tightKey(fragment))) return false;
        }
      }
      if (url === ARIZONA_PAY && !isQuoteGrounded(ARIZONA_COLUMNS, keys)) return false;
      // Do not let a punctuation-insensitive match change a monetary
      // amount or convert a discretionary ceiling to an entitlement.
      if (schedule) return keys.tight.includes(tightKey(quote));
      return isQuoteGrounded(quote, keys);
    };
    let regrounded = false;
    for (const { key, part, node } of parts) {
      const mark = earlier(key, part, node);
      if (unchanged && mark !== null && mark.reason !== 'unreachable') {
        // D-945: an unchanged page is not re-grounded; the check is today's.
        setMark(key, part, {
          grounded: mark.grounded,
          checked_at: now,
          reason: mark.grounded ? 'grounded' : 'ungrounded',
        });
        continue;
      }
      regrounded = true;
      const grounded = await ground(node.quote, scheduleKeys.has(key));
      if (grounded === null) {
        setMark(key, part, { grounded: false, checked_at: now, reason: 'unreachable' });
        continue;
      }
      setMark(key, part, {
        grounded,
        checked_at: checkedAt,
        reason: grounded ? 'grounded' : 'ungrounded',
      });
      if (!grounded && mark?.grounded === true) {
        bump(counts, 'statute_changed');
        review.push(`${key}:${part}`);
      }
    }
    if (regrounded) {
      bump(counts, 'statute_regrounded');
    }
  }

  const rows = entries.map((entry) => {
    const grounded = marks.get(entry.key) ?? {};
    for (const mark of Object.values(grounded)) {
      if (!mark.grounded) bump(counts, 'statute_quote_ungrounded');
    }
    return StatutePayRowSchema.parse({ ...entry, state, grounded });
  });
  return {
    rows: rows.sort((a, b) => byteOrder(a.key, b.key)),
    pages: pages
      .sort((a, b) => byteOrder(a.url, b.url))
      .map((page) => StatutePageRowSchema.parse(page)),
    counts,
    review: review.sort(byteOrder),
  };
}

function compareRegisterRows(a: PayRegisterRow, b: PayRegisterRow): number {
  return (
    byteOrder(a.register, b.register) ||
    byteOrder(a.jurisdiction_key, b.jurisdiction_key) ||
    byteOrder(a.office_type_id, b.office_type_id) ||
    byteOrder(a.title_contains ?? '', b.title_contains ?? '') ||
    a.year - b.year
  );
}

/** The repository's registers, statute files and source register. */
export function defaultS03PayDeps(): S03PayDeps {
  return {
    registers: PAY_REGISTER_ENTRIES,
    statutesDir: join(payDir(), 'statutes'),
    dataDir: dataDir(),
    sources: () => loadSources(),
  };
}

/** Stage 3b over `deps`: every state, a state with no register row and no statute file writes empty files. */
export function makeS03Pay(deps: S03PayDeps = defaultS03PayDeps()): S03PayModule {
  const fetchRequested = new WeakSet<RunContext>();
  const editions = new Map<string, RegisterEdition>();
  const lastCounts = new Map<string, Record<string, number>>();
  let statuteFiles: Promise<Map<string, StatutePayFile>> | null = null;
  let readable: Promise<readonly RegisteredPayRegister[]> | null = null;
  let socrataFile: Promise<SocrataPayrollFile> | null = null;
  const socrata = () => {
    socrataFile ??= loadSocrataPayroll(deps.dataDir);
    return socrataFile;
  };
  const readableRegisters = () => {
    readable ??= deps
      .sources()
      .then((sources) => deps.registers.filter((entry) => mayRead(entry, sources)));
    return readable;
  };

  // Leave most of the preflight job timeout for setup, in-flight requests and promotion.
  // One process owns the budget for all planned states.
  let repairUntil: number | undefined;
  let remainingPages = 16;
  async function repair(
    ctx: RunContext,
    state: string,
    opts: Parameters<StageModule['run']>[2],
  ): Promise<StageResult> {
    repairUntil ??= Date.now() + 240_000;
    const counts: Record<string, number> = {};
    const skip = (reason?: string): StageResult => {
      if (reason) counts[reason] = 1;
      lastCounts.set(state, counts);
      return { skipped: true, checks: [], files: [], datasets: {} };
    };
    statuteFiles ??= loadStatutePayFiles(deps.statutesDir, deps.dataDir);
    const file = (await statuteFiles).get(state);
    if (!file?.entries.length) return skip();
    const snapshot = await readStageMeta(ctx.bucket, 's03-pay', state);
    // Never turn a missing or unfamiliar stage into an empty register.
    if (
      snapshot === null ||
      snapshot.state !== state ||
      snapshot.stage !== 's03-pay' ||
      !isDeepStrictEqual(snapshot.files.map((f) => f.name).sort(), Object.values(PAY_FILES).sort())
    )
      return skip('repair_incomplete');
    const stored = await loadStageRows(
      ctx,
      's03-pay',
      state,
      PAY_FILES.statute,
      StatutePayRowSchema,
      snapshot,
    );
    if (!stored || stored.some((r) => r.state !== state)) return skip('repair_incomplete');
    const earlier = priorMark(stored, file.entries);
    const urls = new Set<string>();
    for (const entry of file.entries) {
      for (const [part, node] of citedParts(entry)) {
        const mark = earlier(entry.key, part, node);
        if (!mark) {
          urls.add(node.source_url);
          bump(counts, 'repair_missing');
        } else if (!mark.grounded) bump(counts, 'statute_quote_ungrounded');
        else if (mark.reason === 'carried') bump(counts, 'repair_carried');
      }
    }
    if (urls.size === 0) return skip();
    if (urls.size > remainingPages || Date.now() >= repairUntil) return skip('repair_deferred');
    const pages = await loadStageRows(
      ctx,
      's03-pay',
      state,
      PAY_FILES.pages,
      StatutePageRowSchema,
      snapshot,
    );
    const coverage = await loadStageRows(
      ctx,
      's03-pay',
      state,
      PAY_FILES.coverage,
      CoverageRowSchema,
      snapshot,
    );
    const register = await loadStageRows(
      ctx,
      's03-pay',
      state,
      PAY_FILES.register,
      PayRegisterRowSchema,
      snapshot,
    );
    if (!pages || !coverage || !register) return skip('repair_incomplete');
    // Keep all register counters, edition receipts and row dates verbatim.
    for (const row of coverage)
      if (!row.name.startsWith('statute_') && !row.name.startsWith('repair_'))
        counts[row.name] = row.value;
    remainingPages -= urls.size;
    let grounding: StatuteGrounding;
    try {
      grounding = await groundStatutes(
        ctx,
        state,
        file.entries,
        { rows: stored, pages },
        { urls, until: repairUntil },
      );
    } catch (error) {
      if (error instanceof RepairDeferred) return skip('repair_deferred');
      throw error;
    }
    const result = await output(ctx, state, opts, counts, register, grounding, snapshot.datasets);
    const registerFile = (f: { name: string }) => f.name === PAY_FILES.register;
    if (!isDeepStrictEqual(snapshot.files.find(registerFile), result.files.find(registerFile)))
      return skip('repair_incomplete');
    // Both hosted writers also share the same job lock. If a separate writer
    // finished during this check, discard our parts under runner rule 4.
    if (!isDeepStrictEqual(snapshot, await readStageMeta(ctx.bucket, 's03-pay', state)))
      return skip('repair_raced');
    return result;
  }

  async function run(
    ctx: RunContext,
    state: string,
    opts: Parameters<StageModule['run']>[2],
  ): Promise<StageResult> {
    const counts: Record<string, number> = {};
    const index = await unitIndexOf(ctx, state);
    if (index === null) {
      counts['units_missing'] = 1;
    }
    const units = index ?? buildUnitIndex([], state);
    const previousRegister =
      (await loadStageRows(ctx, 's03-pay', state, PAY_FILES.register, PayRegisterRowSchema)) ?? [];
    const previousStatute =
      (await loadStageRows(ctx, 's03-pay', state, PAY_FILES.statute, StatutePayRowSchema)) ?? [];
    const previousPages =
      (await loadStageRows(ctx, 's03-pay', state, PAY_FILES.pages, StatutePageRowSchema)) ?? [];

    // Registers (steps 2 to 4). A register that fails or silently drops to zero keeps its previous good rows.
    const registerOut: PayRegisterRow[] = [];
    const datasets: Record<string, RegisterEdition> = {};
    const stateRegisterIds: string[] = [];
    for (const entry of await readableRegisters()) {
      const id = entry.register.id;
      if (!entry.register.states.includes(state)) {
        continue;
      }
      stateRegisterIds.push(id);
      const previous = previousRegister.filter((row) => row.register === id);
      let survey: RegisterEdition | null = null;
      try {
        // One monthly survey request, only on the relevant state's run with --fetch.
        // The last successful stage is the cache. Never refresh its timestamps.
        const issue = countySurveys.get(id);
        if (issue) {
          const checked = previous[0]?.checked_at;
          const current =
            checked !== undefined &&
            checked <= ctx.now.toISOString() &&
            previous.every(
              (r) =>
                r.year === issue.year && r.source_url === issue.url && r.checked_at === checked,
            );
          if (current)
            datasets[id] = {
              edition: issue.edition,
              downloaded_on: checked.slice(0, 10),
              source_url: issue.url,
            };
          const fetchThrough = issue.fetchThrough ?? issue.through;
          if (
            !fetchRequested.has(ctx) ||
            ctx.today < issue.from ||
            (fetchThrough !== null && ctx.today > fetchThrough) ||
            (current && ctx.now.getTime() - Date.parse(checked) < 30 * 86_400_000)
          ) {
            appendAll(registerOut, previous);
            counts[`register_rows:${id}`] = previous.length;
            counts[`matched_units:${id}`] = countMatchedUnitsByRegister(previous).get(id) ?? 0;
            continue;
          }
          survey = await entry.register.fetch(ctx);
          if (!survey) throw new Error('Missing county salary survey');
        }
        const result = await registerRows(ctx, state, entry, units, previous, deps, socrata);
        if (survey) datasets[id] = survey;
        Object.assign(counts, result.counts);
        if (shouldPreservePreviousPayRows(result.rows.length, previous.length)) {
          counts[`register_preserved_on_zero:${id}`] = 1;
          counts[`register_rows:${id}`] = previous.length;
          counts[`matched_units:${id}`] = 0;
          appendAll(registerOut, previous);
          ctx.log.warn('s03_pay.register_preserved_on_zero', {
            register: id,
            state,
            previousRows: previous.length,
          });
        } else {
          counts[`matched_units:${id}`] = countMatchedUnitsByRegister(result.rows).get(id) ?? 0;
          if (result.rows.length === 0) {
            counts[`register_zero_rows:${id}`] = 1;
            ctx.log.warn('s03_pay.register_zero_rows', {
              register: id,
              state,
            });
          }
          appendAll(registerOut, result.rows);
        }
        counts[`register_failed:${id}`] = 0;
      } catch (error) {
        counts[`register_failed:${id}`] = 1;
        counts[`matched_units:${id}`] = countMatchedUnitsByRegister(previous).get(id) ?? 0;
        appendAll(registerOut, previous);
        ctx.log.warn('s03_pay.register_failed', {
          register: id,
          state,
          errorClass: error instanceof Error ? error.name : 'UnknownError',
        });
      }
      const edition = editions.get(id);
      if (edition !== undefined) {
        datasets[id] = edition;
      }
    }

    let healthReport: ReturnType<typeof evaluatePayRegisterHealth> | undefined;
    if (stateRegisterIds.length > 0) {
      const healthObservations = payObservationsFromStageRun({
        state,
        observedOn: ctx.today,
        registerIds: stateRegisterIds,
        currentRows: registerOut,
        previousRows: previousRegister,
        counts,
        datasets,
      });
      healthReport = evaluatePayRegisterHealth(healthObservations);
      counts['pay_health_alarms'] = healthReport.alarms.length;
    }

    const sources = await deps.sources();
    if (mayReadSourceId(SENATE_SALARIES_ID, sources)) {
      try {
        const years = await senateSalaryYears(ctx);
        if (years.length > 0) {
          counts['senate_salary_years'] = years.length;
          const senateEdition = editions.get(SENATE_SALARIES_ID);
          if (senateEdition !== undefined) {
            datasets[SENATE_SALARIES_ID] = senateEdition;
          }
        }
      } catch (error) {
        counts[`register_failed:${SENATE_SALARIES_ID}`] = 1;
        ctx.log.warn('s03_pay.register_failed', {
          register: SENATE_SALARIES_ID,
          state,
          errorClass: error instanceof Error ? error.name : 'UnknownError',
        });
      }
    }

    // Statute pay files (step 5).
    statuteFiles ??= loadStatutePayFiles(deps.statutesDir, deps.dataDir);
    const file = (await statuteFiles).get(state) ?? null;
    const grounding = await groundStatutes(ctx, state, file?.entries ?? [], {
      rows: previousStatute,
      pages: previousPages,
    });
    return output(
      ctx,
      state,
      opts,
      counts,
      registerOut.sort(compareRegisterRows),
      grounding,
      datasets,
      healthReport,
    );
  }
  async function output(
    ctx: RunContext,
    state: string,
    opts: Parameters<StageModule['run']>[2],
    counts: Record<string, number>,
    registerOut: readonly PayRegisterRow[],
    grounding: StatuteGrounding,
    datasets: StageResult['datasets'],
    healthReport?: ReturnType<typeof evaluatePayRegisterHealth>,
  ): Promise<StageResult> {
    Object.assign(counts, grounding.counts);

    // Write (step 6).
    const coverage = Object.entries(counts)
      .map(([name, value]) => CoverageRowSchema.parse({ name, value }))
      .sort((a, b) => byteOrder(a.name, b.name));
    const files = [
      await opts.out.writeRows(PAY_FILES.register, registerOut),
      await opts.out.writeRows(PAY_FILES.statute, grounding.rows),
      await opts.out.writeRows(PAY_FILES.pages, grounding.pages),
      await opts.out.writeRows(PAY_FILES.coverage, coverage),
    ];
    lastCounts.set(state, counts);
    // Counts only: never a position, an amount or a quote (D-116).
    ctx.log.info('s03_pay.state', { state, ...counts });
    const reviewDetail = `changed=${String(grounding.review.length)} ${grounding.review.join(',')}`;
    return {
      files,
      checks: [
        {
          name: PAY_STAGE_CHECK,
          passed: true,
          detail: coverage
            .map((row) => `${row.name}=${String(row.value)}`)
            .join(' ')
            .slice(0, DETAIL_MAX),
        },
        {
          name: STATUTE_REVIEW_CHECK,
          passed: true,
          detail: reviewDetail.trim().slice(0, DETAIL_MAX),
        },
        ...(healthReport !== undefined
          ? [
              {
                name: PAY_HEALTH_CHECK,
                passed: healthReport.alarms.length === 0,
                detail: formatPayHealthDetail(healthReport, DETAIL_MAX),
              },
            ]
          : []),
      ],
      datasets,
    };
  }

  return {
    id: 's03-pay',
    milestone: 11,
    blockingChecks: [],
    states() {
      return Promise.resolve(PIPELINE_STATES.map((row) => row.code));
    },
    run,
    repair,
    async fetchRegisters(ctx) {
      const out: Record<string, RegisterEdition | null> = {};
      fetchRequested.add(ctx);
      for (const entry of await readableRegisters()) {
        const id = entry.register.id;
        if (countySurveys.has(id)) continue;
        try {
          const edition = await entry.register.fetch(ctx);
          out[id] = edition;
          if (edition !== null) {
            editions.set(id, edition);
          } else {
            ctx.log.warn('s03_pay.fetch_zero_rows', { register: id });
          }
        } catch (error) {
          out[id] = null;
          ctx.log.warn('s03_pay.fetch_failed', {
            register: id,
            errorClass: error instanceof Error ? error.name : 'UnknownError',
          });
        }
      }
      if (mayReadSourceId(SENATE_SALARIES_ID, await deps.sources())) {
        try {
          const edition = await fetchSenateSalaries(ctx);
          out[SENATE_SALARIES_ID] = edition;
          if (edition !== null) {
            editions.set(SENATE_SALARIES_ID, edition);
          } else {
            ctx.log.warn('s03_pay.fetch_zero_rows', { register: SENATE_SALARIES_ID });
          }
        } catch (error) {
          out[SENATE_SALARIES_ID] = null;
          ctx.log.warn('s03_pay.fetch_failed', {
            register: SENATE_SALARIES_ID,
            errorClass: error instanceof Error ? error.name : 'UnknownError',
          });
        }
      }
      return out;
    },
    countsOf(state) {
      return lastCounts.get(state) ?? null;
    },
  };
}

/** Stage 3b with the repository's registers and statute files. */
export const s03Pay: S03PayModule = makeS03Pay();
