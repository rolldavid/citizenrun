// PIPE-expand step 2's pay join (PIPE-pay, D-942): the pay, pay maximum, benefits, full-time and
// hours of one office from the template entry, its state's county pay rule, the statute pay file
// and every register row of its unit and type, each resolved once by PIPE-confidence with the
// sources kept (D-944). A disagreement stays in the field's proof and becomes a conflict row. Every
// year a register states is kept apart as the office's pay by year (D-1024); the current pay is the
// newest year's.
import { isDeepStrictEqual } from 'node:util';
import { BOfficePayYearSchema, FieldMetaRowSchema } from '@citizenrun/shared';
import type { BOffice, BOfficePayYear, FieldMetaRow } from '@citizenrun/shared';
import { EVIDENCE_RANK, canonicalJson, resolve } from '../../lib/confidence.ts';
import type { Evidence } from '../../lib/confidence.ts';
import type { ConflictRow } from '../../lib/conflicts.ts';
import { checkPayAgainstMaximum, checkPayAgainstMinimum } from '../../lib/plausibility.ts';
import type { RunContext } from '../../lib/runner.ts';
import { riIssues, riRate } from '../../pay/rhode-island.ts';
import { nhOffice } from '../../pay/new-hampshire-county.ts';
import { arkansasOffice } from '../../pay/arkansas-county.ts';
import {
  PA_EXECUTIVES,
  PA_FIRST_CLASS_COMMISSIONERS_45000_KEY,
  PA_FIRST_CLASS_COMMISSIONERS_URL,
  paFirstClassCommissionersMaxCents,
  pennsylvaniaSalary,
} from '../../pay/pennsylvania-salary.ts';
import {
  ARIZONA_JP_STATUTE,
  ARIZONA_PAY,
  arizonaJpBounds,
  arizonaSalary,
} from '../../pay/arizona-salary.ts';
import { membershipOnly, ordinaryBoardService } from '../../pay/board-service.ts';
import { normalizePosition } from '../../pay/units.ts';
import { registerPayInForce } from '../../pay/county-period.ts';
import { UT_BUDGET, UT_JUDGES, utahCourtCheck } from '../../pay/utah-salary.ts';
import { KS_JUDICIARY, kansasJudicialCheck } from '../../pay/kansas-salary.ts';
import { CO_PREVIOUS_COUNTIES, maximumInForce, payInForce } from '../../pay/appropriations.ts';
import { NE_COURTS, nebraskaSalary } from '../../pay/nebraska-salary.ts';
import { verifiedServiceSchedule, type VerifiedSchedule } from '../../pay/service-schedule.ts';
import { WA_ADJUSTMENT, serviceCheck } from '../../pay/washington-service.ts';
import { miStateBoardCheck } from '../../pay/michigan-service.ts';
import { OHIO_JUDICIAL_CHART, ohioJudicialSalary } from '../../pay/ohio-judicial.ts';
import {
  findPayAuthorityFallback,
  findPayAuthorityStructuredPay,
  isDisplayablePayStage,
  loadPayAuthorityRules,
} from '../../pay/authority-rules.ts';
import type { PayAuthorityRule } from '../../pay/authority-rules.ts';
import { loadPayLawRules, resolvePayLawAuthorityFallback } from '../../pay/law-rules.ts';
import type { PayLawRuleEntry } from '../../pay/law-rules.ts';
import {
  formatEvidenceQuote,
  loadPayEvidenceTables,
  payEvidenceForState,
  selectEvidenceForOfficeSlug,
} from '../../pay/evidence-tables.ts';
import type { PayEvidenceIndex } from '../../pay/evidence-tables.ts';
import { moCountyBasePay } from '../../pay/mo-county-bases.ts';
import { sdCountyMinimumPay } from '../../pay/sd-county-minimums.ts';
import { tnCountyMinimumPay } from '../../pay/tn-county-minimums.ts';
import { loadStatutePayFile } from '../../pay/data-files.ts';
import type { StatutePayFile } from '../../pay/data-files.ts';
import {
  citedParts,
  PAY_FILES,
  PayRegisterRowSchema,
  StatutePayRowSchema,
} from '../../pay/schema.ts';
import type { PayRegisterRow, StatuteMark, StatutePart, StatutePayRow } from '../../pay/schema.ts';
import type { MergedUnitStaff, StaffYearEntry } from '../../sources/gov-employment.ts';
import { loadStageRows } from '../shared/stage-io.ts';
import { patternMatches } from './match.ts';

export type PayInputs = {
  readonly register: readonly PayRegisterRow[];
  readonly statute: readonly StatutePayRow[];
  /** Census Public Employment & Payroll unit counts keyed by 6-digit PID6 (third source for full_time). */
  readonly employment?: ReadonlyMap<string, MergedUnitStaff>;
  /** Optional state/kind statutory pay-authority fallback rules (`data/pay/authority-rules.yaml`). */
  readonly authorityRules?: readonly PayAuthorityRule[];
  /** Optional live statutory pay law rules (`data/pay/law-rules.yaml`). */
  readonly lawRules?: readonly PayLawRuleEntry[];
  /** Optional verified official pay evidence tables (`data/pay/evidence/`). */
  readonly evidenceTables?: PayEvidenceIndex;
};

/** No register row and no statute entry: every office keeps its template and county pay. */
export const NO_PAY_INPUTS: PayInputs = Object.freeze({
  register: [],
  statute: [],
  authorityRules: [],
  lawRules: [],
});

/**
 * The statute rows the join reads: one per entry of the state's statute pay file as the repository
 * holds it now, each part keeping the grounding mark `s03-pay` gave it when that run read the same
 * page and quote. An entry or part the pay stage has not grounded yet (added or changed since its
 * last run) carries no mark, so it joins as an ungrounded entry does: `template_default` with its
 * https source, at low confidence (PIPE-pay step 5). An entry the file no longer holds is dropped.
 * With no file, the stored rows stand as they are.
 */
export function currentStatuteRows(
  stored: readonly StatutePayRow[],
  file: StatutePayFile | null,
  state: string,
): { readonly rows: readonly StatutePayRow[]; readonly unmarkedParts: number } {
  if (file === null) {
    // A withdrawn multi-rate schedule must not survive solely in a
    // historical stage. Preserve the legacy behavior for ordinary entries.
    return { rows: stored.filter((row) => !row.service_schedule), unmarkedParts: 0 };
  }
  const byKey = new Map(stored.map((row) => [row.key, row]));
  let unmarkedParts = 0;
  const rows = file.entries.map((entry) => {
    const before = byKey.get(entry.key);
    const changedSchedule =
      entry.service_schedule &&
      (before?.state !== state ||
        !isDeepStrictEqual(before.service_schedule, entry.service_schedule));
    const earlier = !before || changedSchedule ? [] : citedParts(before);
    const grounded: Partial<Record<StatutePart, StatuteMark>> = {};
    for (const [part, node] of citedParts(entry)) {
      const old = earlier.find(([name]) => name === part)?.[1];
      const mark = before?.grounded[part];
      if (
        old !== undefined &&
        mark !== undefined &&
        old.source_url === node.source_url &&
        old.quote === node.quote
      ) {
        grounded[part] = mark;
      } else {
        unmarkedParts += 1;
      }
    }
    return StatutePayRowSchema.parse({ ...entry, state, grounded });
  });
  return { rows, unmarkedParts };
}

/**
 * The state's newest complete `s03-pay` output, else no rows. Its statute rows are brought up to
 * the repository's statute pay file (currentStatuteRows), so an entry added since the pay stage
 * last ran still reaches its offices.
 */
export async function readPayInputs(
  ctx: RunContext,
  state: string,
  statuteFile: (state: string) => Promise<StatutePayFile | null> = (code) =>
    loadStatutePayFile(code),
): Promise<PayInputs & { readonly registerPresent: boolean }> {
  const [register, statute, file] = await Promise.all([
    loadStageRows(ctx, 's03-pay', state, PAY_FILES.register, PayRegisterRowSchema),
    loadStageRows(ctx, 's03-pay', state, PAY_FILES.statute, StatutePayRowSchema),
    statuteFile(state),
  ]);
  const current = currentStatuteRows(statute ?? [], file, state);
  // Counts only: never an amount or a quote (D-116).
  ctx.log.info('s04_expand.statute_pay', {
    state,
    statuteRows: current.rows.length,
    unmarkedParts: current.unmarkedParts,
  });
  const authorityRules = loadPayAuthorityRules().filter((rule) => rule.state === state);
  let lawRules: readonly PayLawRuleEntry[] = [];
  try {
    const loadedLaw = await loadPayLawRules();
    lawRules = loadedLaw.entries.filter((entry) => entry.state === state && entry.live);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }
  const evidenceTables = payEvidenceForState(loadPayEvidenceTables(), state);
  return {
    register: register ?? [],
    registerPresent: register !== null,
    statute: current.rows,
    authorityRules,
    lawRules,
    evidenceTables,
  };
}

/** What the join reads of an office. `source_key` is the key its conflict rows name. */
export type DraftOfficeForPay = {
  readonly state?: string;
  readonly census_active?: boolean | null;
  readonly seats?: number | null;
  readonly seat_count_known?: boolean | null;
  readonly body_size?: number | null;
  readonly source_key: string;
  readonly template_key?: string;
  readonly jurisdiction_key: string;
  readonly jurisdiction_kind: string;
  readonly special_district_function: string | null;
  readonly unit_name: string;
  readonly population: number | null;
  readonly office_type_id: string;
  readonly title: string;
  readonly placeholder: boolean;
};

/** A pay as a source states it (T-offices). */
export type StatedPay = {
  readonly kind: 'salary' | 'stipend' | 'per_meeting' | 'none';
  readonly amount_cents: number;
  readonly period: 'year' | 'month' | 'meeting' | 'day';
};

export type PayColumns = Pick<
  BOffice,
  | 'pay_kind'
  | 'pay_amount_cents'
  | 'pay_period'
  | 'pay_annual_cents'
  | 'pay_max_cents'
  | 'pay_max_period'
  | 'pay_max_annual_cents'
  | 'pay_min_cents'
  | 'pay_min_period'
  | 'pay_min_annual_cents'
  | 'benefits'
  | 'full_time'
  | 'hours_per_week'
>;

export type FieldMetaMap = Record<string, FieldMetaRow>;

/** The counters of the join, summed over a state's offices (PIPE-expand step 2). */
export const PAY_COUNTS = [
  'pay_from_register',
  'pay_from_statute_file',
  'pay_two_sources',
  'pay_conflict',
  'pay_above_max',
  'pay_max_known',
  'pay_below_min',
  'pay_min_known',
  'service_schedule_verified',
  'benefits_known',
  'benefits_partial',
  'full_time_known',
  'hours_known',
] as const;

const NO_COLUMNS: PayColumns = Object.freeze({
  pay_kind: null,
  pay_amount_cents: null,
  pay_period: null,
  pay_annual_cents: null,
  pay_max_cents: null,
  pay_max_period: null,
  pay_max_annual_cents: null,
  benefits: null,
  full_time: null,
  hours_per_week: null,
});

const PAY_FIELDS = ['pay_kind', 'pay_amount_cents', 'pay_period', 'pay_annual_cents'] as const;
const MAX_FIELDS = ['pay_max_cents', 'pay_max_period', 'pay_max_annual_cents'] as const;
const MIN_FIELDS = ['pay_min_cents', 'pay_min_period', 'pay_min_annual_cents'] as const;
const NO_CONFLICT_KINDS: ReadonlySet<Evidence['kind']> = new Set(['template_default', 'estimate']);

type Source = 'template' | 'county' | 'statute_file' | 'register';
type Item<T> = { readonly evidence: Evidence; readonly stated: T; readonly source: Source };

/** The yearly amount of a pay: the amount for `year`, twelve times it for `month`, none per day or meeting. */
export function annualCents(amount: number, period: StatedPay['period']): number | null {
  switch (period) {
    case 'year':
      return amount;
    case 'month':
      return amount * 12;
    case 'meeting':
    case 'day':
      return null;
  }
}

/** How two pays are compared: by kind and yearly amount for `year` and `month`, else as stated. */
function payKey(pay: StatedPay): unknown {
  return pay.period === 'meeting' || pay.period === 'day'
    ? { kind: pay.kind, amount_cents: pay.amount_cents, period: pay.period }
    : { kind: pay.kind, annual_cents: annualCents(pay.amount_cents, pay.period) };
}

/** A pay in cents of the period it is compared in: its yearly amount, or the daily or per-meeting amount. */
function payText(pay: StatedPay): string {
  return String(annualCents(pay.amount_cents, pay.period) ?? pay.amount_cents);
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function isHttps(url: string | null): boolean {
  return url !== null && url.startsWith('https://');
}

/** PIPE-confidence's proof order: rank, newest check, then canonical bytes. */
function proofOrder<T>(a: Item<T>, b: Item<T>): number {
  return (
    EVIDENCE_RANK[b.evidence.kind] - EVIDENCE_RANK[a.evidence.kind] ||
    Date.parse(b.evidence.checked_at) - Date.parse(a.evidence.checked_at) ||
    byteOrder(canonicalJson(a.evidence), canonicalJson(b.evidence))
  );
}

/** The item whose stated form the winning group gives: its proof, else its first in proof order. */
function formOf<T>(members: readonly Item<T>[]): Item<T> | undefined {
  const sorted = [...members].sort(proofOrder);
  return sorted.find((item) => isHttps(item.evidence.source_url)) ?? sorted[0];
}

/** The meta of a cited template value as stage 4 has always written it (PIPE-expand step 2). */
function citedMetaOf(evidence: Evidence): FieldMetaRow {
  return FieldMetaRowSchema.parse({
    source_url: evidence.source_url,
    quote: evidence.quote,
    confidence:
      evidence.kind === 'statute' && evidence.source_url !== null && evidence.quote !== null
        ? 'medium'
        : 'low',
    checked_at: evidence.checked_at,
    rule_citation: evidence.rule_citation,
  });
}

function markEvidence(
  mark: StatuteMark | undefined,
  value: unknown,
  proof: { readonly source_url: string; readonly quote: string; readonly citation: string },
  now: Date,
): Evidence {
  return {
    // An ungrounded entry keeps its https URL, so an act-on value reads Low with it.
    kind: mark?.grounded === true ? 'statute' : 'template_default',
    value,
    source_url: proof.source_url,
    quote: proof.quote,
    rule_citation: proof.citation,
    checked_at: mark?.checked_at ?? now.toISOString(),
  };
}

function normaliseFunction(name: string): string {
  return name
    .toLowerCase()
    .replace(/^\s*\d+\s*-\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** True when a statute entry's `applies_to` holds for the office's unit. */
export function statuteApplies(
  appliesTo: StatutePayRow['applies_to'],
  office: DraftOfficeForPay,
): boolean {
  if (
    appliesTo.jurisdiction_kind !== null &&
    appliesTo.jurisdiction_kind !== office.jurisdiction_kind
  ) {
    return false;
  }
  if (appliesTo.template_key_pattern !== undefined) {
    if (office.template_key === undefined) return false;
    try {
      if (!patternMatches(appliesTo.template_key_pattern, office.template_key)) return false;
    } catch {
      return false;
    }
  }
  if (appliesTo.special_district_functions !== null) {
    const own = office.special_district_function;
    if (
      own === null ||
      !appliesTo.special_district_functions.some(
        (name) => normaliseFunction(name) === normaliseFunction(own),
      )
    ) {
      return false;
    }
  }
  if (appliesTo.name_pattern !== null) {
    try {
      if (!patternMatches(appliesTo.name_pattern, office.unit_name)) {
        return false;
      }
    } catch {
      return false;
    }
  }
  if (appliesTo.population_min !== null || appliesTo.population_max !== null) {
    if (office.population === null) {
      return false;
    }
    if (appliesTo.population_min !== null && office.population < appliesTo.population_min) {
      return false;
    }
    if (appliesTo.population_max !== null && office.population > appliesTo.population_max) {
      return false;
    }
  }
  return true;
}

/** Dedicated single-board office types where an unnamed board title (blank or equal to unit name) may still match generic board fragments. */
const DEDICATED_BOARD_TYPES: ReadonlySet<string> = new Set([
  'school-board',
  'city-council',
  'county-commission',
  'township-board',
  'fire-district-board',
  'water-district-board',
  'hospital-district-board',
  'library-board',
  'park-district-board',
  'soil-water-conservation-board',
  'special-district-other',
  'public-power-board',
]);

const GENERIC_BOARD_TITLE_FRAGMENT_RE =
  /^(?:board|council|commission|commissioners?|trustees?|directors?|alder(?:man|men|woman|women|person|persons)?|supervisors?|members?)$/iu;

function isUnnamedBoardOffice(office: DraftOfficeForPay): boolean {
  if (!DEDICATED_BOARD_TYPES.has(office.office_type_id)) return false;
  const trimmedTitle = office.title.trim().toLowerCase();
  const trimmedUnit = office.unit_name.trim().toLowerCase();
  return trimmedTitle === '' || (trimmedUnit !== '' && trimmedTitle === trimmedUnit);
}

function titleContainsMatch(titleLower: string, fragment: string): boolean {
  const needle = fragment.toLowerCase();
  if (!/\d$/u.test(needle)) {
    return titleLower.includes(needle);
  }
  let idx = titleLower.indexOf(needle);
  while (idx !== -1) {
    const next = titleLower[idx + needle.length];
    if (next === undefined || !/[0-9]/u.test(next)) {
      return true;
    }
    idx = titleLower.indexOf(needle, idx + 1);
  }
  return false;
}

/** The register rows of the office's unit and type whose title fragment its title holds, every year. */
function matchedRegisterRows(
  rows: readonly PayRegisterRow[],
  office: DraftOfficeForPay,
): PayRegisterRow[] {
  const title = office.title.toLowerCase();
  const unnamedBoard = isUnnamedBoardOffice(office);
  return rows.filter(
    (row) =>
      isDisplayablePayStage(row.pay_stage) &&
      row.jurisdiction_key === office.jurisdiction_key &&
      row.office_type_id === office.office_type_id &&
      arkansasOffice(row, office) &&
      nhOffice(row, office) &&
      (row.title_contains === null ||
        titleContainsMatch(title, row.title_contains) ||
        (unnamedBoard && GENERIC_BOARD_TITLE_FRAGMENT_RE.test(row.title_contains.trim()))),
  );
}

/** The register rows of the office's unit and type whose title fragment its title holds: each register's newest year. */
function registerRowsFor(
  today: string,
  rows: readonly PayRegisterRow[],
  office: DraftOfficeForPay,
): PayRegisterRow[] {
  const matched = matchedRegisterRows(rows, office).filter((row) => registerPayInForce(row, today));
  const newest = new Map<string, number>();
  const observations: PayRegisterRow[] = [];
  for (const row of matched) {
    if (row.pay === null && row.benefits === null) {
      if (row.year <= Number(today.slice(0, 4))) observations.push(row);
      continue;
    }
    newest.set(row.register, Math.max(newest.get(row.register) ?? row.year, row.year));
  }
  const current = matched.filter((row) => newest.get(row.register) === row.year);
  if (!observations.length) return current;
  // Keep history and benefits intact. The newer group vetoes only the same
  // register's earlier salary for this exact office definition.
  return current.map((row) =>
    row.pay?.kind === 'salary' &&
    row.pay.period === 'year' &&
    observations.some(
      (newer) =>
        newer.register === row.register &&
        newer.title_contains === row.title_contains &&
        normalizePosition(newer.position) === normalizePosition(row.position) &&
        newer.rows_reported >= row.rows_reported &&
        newer.year > row.year,
    )
      ? { ...row, pay: null }
      : row,
  );
}

/** One year of an office's pay as its source states it: a B-office_pay_years row without its keys. */
export type OfficePayYear = Omit<BOfficePayYear, 'source_key' | 'office_key'>;

/** An instant in the bundle's form (`YYYY-MM-DDTHH:MM:SS.sssZ`). */
function isoInstant(value: string): string {
  return new Date(Date.parse(value)).toISOString();
}

/**
 * The office's pay for each year and period its registers state (D-1024): one per year and
 * period, the amount as the register states it, never annualised, with the register's page and
 * quote. Where two registers state the same year and period, the one checked last gives it, then the
 * register id in byte order. A register row with no pay gives no year. Oldest year first.
 */
export function registerPayYears(
  rows: readonly PayRegisterRow[],
  office: DraftOfficeForPay,
): OfficePayYear[] {
  if (office.placeholder) {
    return [];
  }
  const chosen = new Map<string, { readonly row: PayRegisterRow; readonly year: OfficePayYear }>();
  for (const row of matchedRegisterRows(rows, office)) {
    if (row.pay === null) continue;
    const key = `${String(row.year)}|${row.pay.period}`;
    const before = chosen.get(key);
    if (
      before !== undefined &&
      // Positive when `row` comes first: checked later, else the earlier register id, else bytes.
      (Date.parse(row.checked_at) - Date.parse(before.row.checked_at) ||
        byteOrder(before.row.register, row.register) ||
        byteOrder(canonicalJson(before.row), canonicalJson(row))) <= 0
    ) {
      continue;
    }
    chosen.set(key, {
      row,
      year: {
        year: row.year,
        period: row.pay.period,
        amount_cents: row.pay.amount_cents,
        basis: 'register',
        source_url: row.source_url,
        quote: row.quote,
        checked_at: isoInstant(row.checked_at),
      },
    });
  }
  return [...chosen.values()]
    .map((entry) => entry.year)
    .sort((a, b) => a.year - b.year || byteOrder(a.period, b.period));
}

/** The B-office_pay_years rows of one office from its years, each keyed `<office key>|<year>|<period>`. */
export function officePayYearRows(
  officeKey: string,
  years: readonly OfficePayYear[],
): BOfficePayYear[] {
  return years.map((year) =>
    BOfficePayYearSchema.parse({
      source_key: `${officeKey}|${String(year.year)}|${year.period}`,
      office_key: officeKey,
      ...year,
    }),
  );
}

type Resolved<T> = {
  readonly stated: T;
  readonly meta: FieldMetaRow;
  readonly members: readonly Item<T>[];
  readonly losers: readonly (readonly Item<T>[])[];
};

/** One composite resolved with the sources kept; null when no value has its proof. */
function resolveComposite<T>(
  field: string,
  items: readonly Item<T>[],
  keyOf: (stated: T) => unknown,
  now: Date,
): Resolved<T> | null {
  if (items.length === 0) {
    return null;
  }
  const keyed = items.map((item) => ({ ...item.evidence, value: keyOf(item.stated) }));
  const result = resolve(field, keyed, now, { keepSources: true });
  if (result.value === null || result.meta === null) {
    return null;
  }
  const winner = canonicalJson(result.value);
  const groups = new Map<string, Item<T>[]>();
  for (const item of items) {
    const json = canonicalJson(keyOf(item.stated));
    const list = groups.get(json) ?? [];
    list.push(item);
    groups.set(json, list);
  }
  const members = groups.get(winner) ?? [];
  const form = formOf(members);
  if (form === undefined) {
    return null;
  }
  const losers = [...groups.entries()]
    .filter(([json]) => json !== winner)
    .sort(([a], [b]) => byteOrder(a, b))
    .map(([, list]) => list.filter((item) => !NO_CONFLICT_KINDS.has(item.evidence.kind)))
    .filter((list) => list.length > 0);
  return { stated: form.stated, meta: result.meta, members, losers };
}

/** The conflict row of a resolved composite with grounded losers; null when nothing disagrees. */
function conflictRow<T>(
  rowKey: string,
  field: string,
  resolved: Resolved<T>,
  text: (stated: T) => string,
): ConflictRow | null {
  if (resolved.losers.length === 0) {
    return null;
  }
  const others = resolved.losers.slice(0, 5).map((list) => {
    const best = [...list].sort(proofOrder)[0];
    if (best === undefined) {
      throw new Error('a losing group has an item');
    }
    return {
      value: text(best.stated),
      source_url: isHttps(best.evidence.source_url) ? best.evidence.source_url : null,
      quote: best.evidence.quote,
      checked_at: new Date(Date.parse(best.evidence.checked_at)).toISOString(),
    };
  });
  return {
    table: 'offices',
    row_key: rowKey,
    field,
    chosen: {
      value: text(resolved.stated),
      source_url: resolved.meta.source_url,
      checked_at: resolved.meta.checked_at,
    },
    others,
  };
}

type StatedMax = {
  readonly amount_cents: number;
  readonly period: 'meeting' | 'day' | 'month' | 'year';
  readonly annual_cap_cents: number | null;
};

type StatedMin = {
  readonly amount_cents: number;
  readonly period: 'meeting' | 'day' | 'month' | 'year';
  readonly annual_floor_cents: number | null;
};

/** `pay_max_annual_cents` (A1): the statute's own yearly cap, else 12 times a month, the year, or none. */
function maxAnnual(max: StatedMax): number | null {
  if (max.annual_cap_cents !== null) {
    return max.annual_cap_cents;
  }
  switch (max.period) {
    case 'year':
      return max.amount_cents;
    case 'month':
      return max.amount_cents * 12;
    case 'meeting':
    case 'day':
      return null;
  }
}

/** Annual equivalent of a statutory minimum floor: explicit yearly floor, else 12x month or year. */
function minAnnual(min: StatedMin): number | null {
  if (min.annual_floor_cents !== null) {
    return min.annual_floor_cents;
  }
  switch (min.period) {
    case 'year':
      return min.amount_cents;
    case 'month':
      return min.amount_cents * 12;
    case 'meeting':
    case 'day':
      return null;
  }
}

type Benefit = 'health' | 'retirement' | 'other';

function sortedBenefits(list: readonly Benefit[]): Benefit[] {
  return [...new Set(list)].sort();
}

function benefitsText(list: readonly Benefit[]): string {
  return list.length === 0 ? 'none' : sortedBenefits(list).join('_');
}

/** The older of two instants, so a two-part proof is as fresh as its staler part. */
function older(a: string | undefined, b: string | undefined): string | undefined {
  if (a === undefined || b === undefined) {
    return undefined;
  }
  return Date.parse(a) <= Date.parse(b) ? a : b;
}

export type OfficePayInput = {
  readonly office: DraftOfficeForPay;
  /** The entry's own pay (statute when grounded, else template_default), its value a StatedPay. */
  readonly template: readonly Evidence[];
  /** The entry's own benefits list, as cited. */
  readonly templateBenefits?: Evidence | null;
  /** `rules.countyPay()` as computed evidence, its value a StatedPay. */
  readonly county: Evidence | null;
  /** Optional upper statutory schedule from `rules.countyPay()` when staggered seats hold two rates. */
  readonly countyMax?: Evidence | null;
  readonly inputs: PayInputs;
  readonly now: Date;
};

export type OfficePay = {
  readonly serviceSchedule?: VerifiedSchedule;
  readonly columns: PayColumns;
  /** The office's pay by year from its registers (registerPayYears); the columns stay the current pay. */
  readonly years: readonly OfficePayYear[];
  readonly meta: FieldMetaMap;
  readonly conflicts: ConflictRow[];
  readonly counts: Record<string, number>;
};

/** The county rule alone, field by field, as stage 4 has always resolved it (D-317). */
function countyOnly(
  county: Evidence,
  now: Date,
): { columns: Partial<PayColumns>; meta: FieldMetaMap } | null {
  const stated = county.value as StatedPay;
  const values: Record<(typeof PAY_FIELDS)[number], unknown> = {
    pay_kind: stated.kind,
    pay_amount_cents: stated.amount_cents,
    pay_period: stated.period,
    pay_annual_cents: annualCents(stated.amount_cents, stated.period),
  };
  const meta: FieldMetaMap = {};
  for (const field of PAY_FIELDS) {
    const result = resolve(field, [{ ...county, value: values[field] }], now);
    if (result.value === null || result.meta === null) {
      return null;
    }
    meta[field] = result.meta;
  }
  // Each value resolved is the one given: the rule's own.
  const columns: Partial<PayColumns> = {
    pay_kind: stated.kind,
    pay_amount_cents: stated.amount_cents,
    pay_period: stated.period,
    pay_annual_cents: annualCents(stated.amount_cents, stated.period),
  };
  return { columns, meta };
}

/** Office types that never receive a Census employment part-time mark. */
const EMPLOYMENT_PART_TIME_EXCLUDED_TYPES: ReadonlySet<string> = new Set([
  'sheriff',
  'district-attorney',
  'trial-judge',
  'state-appellate-judge',
  'justice-of-the-peace',
  'county-row-other',
  'county-treasurer',
  'county-clerk',
  'county-assessor',
  'county-executive',
]);

/** Multi-seat local board types eligible for Census function 029 part-time rules. */
const LINE_029_BOARD_TYPES: ReadonlySet<string> = new Set([
  'city-council',
  'township-board',
  'county-commission',
]);

/** Titles excluded from all Census employment part-time rules. */
const EMPLOYMENT_EXCLUDED_TITLE =
  /\b(?:constable|tax\s+collector|collector|justice\s+of\s+the\s+peace|justice|sheriff|prosecutor|district\s+attorney|county\s+attorney|state'?s\s+attorney|judge|magistrate|first\s+selectman)\b/i;

/** Single-officer titles excluded from Census function 029 part-time rules. */
const LINE_029_SINGLE_OFFICER_TITLE = /\b(?:mayor|president|first\s+selectman)\b/i;

/** Singular supervisor title (distinct from multi-seat "Board of Supervisors"). */
const SINGULAR_SUPERVISOR_TITLE = /\b(?:township|town|county)?\s*supervisor\b/i;
const BOARD_WORD = /\b(?:board|council|commission|commissioners|trustees|select\s+board)\b/i;

/** Population ceiling for one-person offices under whole-government zero-full-time rule A. */
const RULE_A_SINGLE_SEAT_MAX_POP = 15_000;

export type EmploymentPartTimeRule =
  'unit_zero_full_time' | 'line_029_zero_full_time' | 'line_029_below_seats';

/**
 * Conservative third-source part-time (`full_time: false`) derivation from Census Public Employment
 * & Payroll counts. Only consulted when statute and template did not set `full_time`:
 * - Rule A (`unit_zero_full_time`): function 000 reports 0 full-time and >= 1 part-time workers.
 * - Rule B (`line_029_zero_full_time`): function 029 reports 0 full-time workers (multi-seat boards only).
 * - Rule C (`line_029_below_seats`): function 029 reports fewer full-time workers than known board seats (>= 3).
 * Never applies to constables, tax collectors, justices of the peace, sheriffs, prosecutors/district
 * attorneys, judges, county row offices, or (for line 029) mayors and one-seat supervisors.
 */
export function employmentPartTimeMark(
  office: DraftOfficeForPay,
  employment: ReadonlyMap<string, MergedUnitStaff> | undefined,
): { readonly rule: EmploymentPartTimeRule; readonly meta: FieldMetaRow } | null {
  if (office.placeholder || employment === undefined || employment.size === 0) {
    return null;
  }
  if (!office.jurisdiction_key.startsWith('census:')) {
    return null;
  }
  if (
    EMPLOYMENT_PART_TIME_EXCLUDED_TYPES.has(office.office_type_id) ||
    EMPLOYMENT_EXCLUDED_TITLE.test(office.title)
  ) {
    return null;
  }
  const pid6 = office.jurisdiction_key.slice('census:'.length);
  const unit = employment.get(pid6);
  if (unit === undefined) {
    return null;
  }

  const knownSeats =
    office.seat_count_known === false ? null : (office.body_size ?? office.seats ?? null);
  const isSingleSeat = knownSeats === 1;
  const isMayor = office.office_type_id === 'mayor' || /\bmayor\b/i.test(office.title);

  const buildProof = (
    rule: EmploymentPartTimeRule,
    fnCode: '000' | '029',
    entry: StaffYearEntry,
  ) => ({
    rule,
    meta: FieldMetaRowSchema.parse({
      source_url: entry.sourceUrl,
      quote: `Census Public Employment & Payroll (${String(entry.year)}), unit ${pid6}, function ${fnCode}: ${String(entry.fullTime)} full-time, ${String(entry.partTime)} part-time`,
      confidence: 'low',
      checked_at: entry.checkedAt,
    }),
  });

  // Rule A: whole government reports 0 full-time and >= 1 part-time workers.
  if (unit.total !== null && unit.total.fullTime === 0 && unit.total.partTime >= 1) {
    const overPopSingleSeat =
      (isSingleSeat || isMayor) &&
      office.population !== null &&
      office.population > RULE_A_SINGLE_SEAT_MAX_POP;
    if (!overPopSingleSeat) {
      return buildProof('unit_zero_full_time', '000', unit.total);
    }
  }

  // Rules B & C (line 029): strictly multi-seat local boards only; never mayors or 1-seat supervisors.
  const govAdmin = unit.govAdmin ?? null;
  if (govAdmin === null) {
    return null;
  }
  if (
    isMayor ||
    !LINE_029_BOARD_TYPES.has(office.office_type_id) ||
    LINE_029_SINGLE_OFFICER_TITLE.test(office.title)
  ) {
    return null;
  }
  const singularSupervisor =
    SINGULAR_SUPERVISOR_TITLE.test(office.title) && !BOARD_WORD.test(office.title);
  if (isSingleSeat || singularSupervisor) {
    return null;
  }

  // Rule B: line 029 reports 0 full-time workers on a multi-seat board (known >= 2 seats or
  // unsized board whose seat count varies locally).
  const eligibleBoardForB =
    office.seat_count_known === false || (knownSeats !== null && knownSeats >= 2);
  if (govAdmin.fullTime === 0 && eligibleBoardForB) {
    return buildProof('line_029_zero_full_time', '029', govAdmin);
  }

  // Rule C: line 029 reports fewer full-time workers than the board's known seats (>= 3).
  if (knownSeats !== null && knownSeats >= 3 && govAdmin.fullTime < knownSeats) {
    return buildProof('line_029_below_seats', '029', govAdmin);
  }

  return null;
}

/**
 * PIPE-expand step 2's pay join for one office (amendment A2 under D-942). A placeholder takes
 * nothing (B-offices). Pay is one composite `{ kind, amount_cents, period }` resolved as
 * `pay_amount_cents`, compared by kind and yearly amount for `year` and `month` and as stated
 * otherwise; the winning group's own stated form sets the four pay columns and its proof is written
 * for all four. When the template entry or the county rule is the only pay evidence, its proof is
 * the one stage 4 has always written. The maximum (statute only), benefits (both parts known,
 * ruling R4), full-time and hours are resolved the same way. A pay above the office's maximum is
 * dropped (PIPE-plausibility). Every composite keeps its sources; every disagreement is a conflict
 * row keyed by `office.source_key`.
 */
export function officePay(input: OfficePayInput): OfficePay {
  const { office, inputs, now } = input;
  const counts: Record<string, number> = Object.fromEntries(PAY_COUNTS.map((name) => [name, 0]));
  if (office.placeholder) {
    return { columns: { ...NO_COLUMNS }, years: [], meta: {}, conflicts: [], counts };
  }
  const statute = inputs.statute.filter(
    (row) =>
      row.office_types.includes(office.office_type_id) &&
      (row.applies_to.jurisdiction_kind !== 'state' ||
        office.jurisdiction_key === `state:${row.state}`) &&
      statuteApplies(row.applies_to, office),
  );
  const register = registerRowsFor(now.toISOString().slice(0, 10), inputs.register, office);
  const columns: { -readonly [K in keyof PayColumns]: PayColumns[K] } = { ...NO_COLUMNS };
  // The pay columns' proof is kept apart so a dropped pay takes it along, and comes first.
  let payMeta: FieldMetaMap = {};
  const meta: FieldMetaMap = {};
  const conflicts: ConflictRow[] = [];

  // Pay.
  const payItems: Item<StatedPay>[] = [
    ...input.template.map((evidence) => ({
      evidence,
      stated: evidence.value as StatedPay,
      source: 'template' as const,
    })),
    ...(input.county === null
      ? []
      : [
          {
            evidence: input.county,
            stated: input.county.value as StatedPay,
            source: 'county' as const,
          },
        ]),
  ];
  for (const row of statute) {
    if (row.pay !== null) {
      // A new schedule can reach expansion before its first grounded pay-stage run.
      if (
        (row.applies_to.template_key_pattern !== undefined ||
          row.pay.source_url === CO_PREVIOUS_COUNTIES) &&
        (row.grounded.pay?.grounded !== true ||
          !payInForce(row.pay.source_url, now.toISOString().slice(0, 10), office.office_type_id))
      )
        continue;
      if (
        riIssues.has(row.pay.source_url) &&
        (row.state !== 'RI' ||
          office.jurisdiction_key !== 'state:RI' ||
          !office.template_key ||
          row.grounded.pay?.grounded !== true ||
          !payInForce(row.pay.source_url, now.toISOString().slice(0, 10)) ||
          row.pay.kind !== 'salary' ||
          row.pay.period !== 'year' ||
          row.pay.amount_cents !==
            riRate(
              row.pay.source_url,
              row.pay.quote,
              office.office_type_id,
              office.template_key,
              false,
            ))
      )
        continue;
      // Membership alone cannot displace a specific district or office rate.
      if (
        membershipOnly(row.pay.source_url) &&
        (row.grounded.pay?.grounded !== true ||
          row.pay.kind !== 'none' ||
          row.pay.amount_cents !== 0 ||
          row.pay.period !== 'year' ||
          !ordinaryBoardService(
            row.pay.source_url,
            row.state,
            office.title,
            now.toISOString().slice(0, 10),
          ) ||
          payItems.some((item) => item.stated.amount_cents > 0) ||
          register.some((item) => (item.pay?.amount_cents ?? 0) > 0) ||
          statute.some((item) => (item.pay?.amount_cents ?? 0) > 0))
      )
        continue;
      let mark = row.grounded.pay;
      if (row.pay.period === 'day' || row.pay.source_url === WA_ADJUSTMENT) {
        const day = now.toISOString().slice(0, 10);
        const checked =
          row.state === 'MI' ? miStateBoardCheck(row, office, day) : serviceCheck(row, office, day);
        // A separately reported rate, including zero, needs its own resolution.
        if (!checked || !mark || payItems.length || register.some((r) => r.pay !== null)) continue;
        mark = { ...mark, checked_at: checked };
      }
      if (row.pay.source_url === UT_BUDGET || row.pay.source_url === UT_JUDGES) {
        const checked = utahCourtCheck(row, inputs.statute);
        if (checked === null || !mark) continue;
        mark = { ...mark, checked_at: checked };
      }
      if (row.pay.source_url === KS_JUDICIARY) {
        const checked = kansasJudicialCheck(row, inputs.statute);
        if (checked === null || !mark) continue;
        mark = { ...mark, checked_at: checked };
      }
      let proof = row.pay;
      let cents = row.pay.amount_cents;
      if (row.pay.source_url === PA_EXECUTIVES) {
        if (
          row.state !== 'PA' ||
          row.grounded.pay?.grounded !== true ||
          row.pay.kind !== 'salary' ||
          row.pay.period !== 'year' ||
          !office.template_key ||
          row.key !== 'pa-' + office.template_key ||
          pennsylvaniaSalary(
            row.pay.quote,
            '2026-01-01',
            office.office_type_id,
            office.template_key,
          ) !== cents
        )
          continue;
        const current = pennsylvaniaSalary(
          row.pay.quote,
          now.toISOString().slice(0, 10),
          office.office_type_id,
          office.template_key,
        );
        if (current === null) continue;
        cents = current;
        proof = {
          ...row.pay,
          citation:
            row.pay.citation +
            ', annual salary effective January 1, ' +
            String(now.getUTCFullYear()),
        };
      }
      if (row.pay.source_url === ARIZONA_PAY) {
        const fromColumn = (day: string) =>
          arizonaSalary(row.pay?.quote, day, office.office_type_id, row.key);
        const current = fromColumn(now.toISOString().slice(0, 10));
        if (
          row.state !== 'AZ' ||
          row.grounded.pay?.grounded !== true ||
          row.pay.kind !== 'salary' ||
          row.pay.period !== 'year' ||
          fromColumn('2026-01-01') !== cents ||
          current === null
        )
          continue;
        cents = current;
        proof = {
          ...row.pay,
          citation: row.pay.citation + ', January 1, ' + String(now.getUTCFullYear()) + ' column',
        };
      }
      if (
        row.pay.source_url === NE_COURTS &&
        (row.state !== 'NE' ||
          row.grounded.pay?.grounded !== true ||
          row.pay.kind !== 'salary' ||
          row.pay.period !== 'year' ||
          row.applies_to.template_key_pattern === undefined ||
          nebraskaSalary(row.pay.quote, office.office_type_id, row.pay.citation, row.key) !== cents)
      )
        continue;
      if (row.pay.source_url === OHIO_JUDICIAL_CHART) {
        if (
          row.state !== 'OH' ||
          row.grounded.pay?.grounded !== true ||
          row.pay.kind !== 'salary' ||
          row.pay.period !== 'year' ||
          ohioJudicialSalary(row.pay.quote, '2026-01-01', row.key) !== cents
        )
          continue;
        const active = ohioJudicialSalary(row.pay.quote, now.toISOString(), row.key);
        if (active === null) continue;
        cents = active;
        proof = { ...row.pay, citation: row.pay.citation + ', ' + String(now.getUTCFullYear()) };
      }
      const stated: StatedPay = {
        kind: row.pay.kind,
        amount_cents: cents,
        period: row.pay.period,
      };
      payItems.push({
        evidence: markEvidence(mark, stated, proof, now),
        stated,
        source: 'statute_file',
      });
    }
  }
  for (const row of register) {
    if (row.pay !== null) {
      payItems.push({
        evidence: {
          kind: 'dataset',
          value: row.pay,
          source_url: row.source_url,
          quote: row.quote,
          rule_citation: null,
          checked_at: row.checked_at,
        },
        stated: row.pay,
        source: 'register',
      });
    }
  }
  let payProof: { source_url: string | null; quote: string | null; checked_at: string } | null =
    null;
  const only = payItems.length === 1 ? payItems[0] : undefined;
  if (only?.source === 'template') {
    const proof = citedMetaOf(only.evidence);
    columns.pay_kind = only.stated.kind;
    columns.pay_amount_cents = only.stated.amount_cents;
    columns.pay_period = only.stated.period;
    columns.pay_annual_cents = annualCents(only.stated.amount_cents, only.stated.period);
    for (const field of PAY_FIELDS) payMeta[field] = proof;
    payProof = proof;
  } else if (only?.source === 'county') {
    const legacy = countyOnly(only.evidence, now);
    if (legacy !== null) {
      Object.assign(columns, legacy.columns);
      payMeta = { ...legacy.meta };
      payProof = legacy.meta['pay_amount_cents'] ?? null;
    }
  } else {
    const resolved = resolveComposite('pay_amount_cents', payItems, payKey, now);
    if (resolved !== null) {
      columns.pay_kind = resolved.stated.kind;
      columns.pay_amount_cents = resolved.stated.amount_cents;
      columns.pay_period = resolved.stated.period;
      columns.pay_annual_cents = annualCents(resolved.stated.amount_cents, resolved.stated.period);
      // The general resolver cites computed rules only. Keep the schedule's
      // own office and period citation when it supplied this exact proof.
      const schedules = resolved.members.filter(
        (item) =>
          item.source === 'statute_file' &&
          item.evidence.kind === 'statute' &&
          (item.stated.kind === 'salary' ||
            item.stated.period === 'day' ||
            membershipOnly(item.evidence.source_url)) &&
          item.evidence.source_url === resolved.meta.source_url &&
          item.evidence.quote === resolved.meta.quote,
      );
      const citation = schedules.length === 1 ? schedules[0]?.evidence.rule_citation : null;
      const meta =
        citation && resolved.meta.rule_citation === undefined
          ? { ...resolved.meta, rule_citation: citation }
          : resolved.meta;
      for (const field of PAY_FIELDS) {
        if (field === 'pay_annual_cents' && resolved.stated.period === 'day') continue;
        payMeta[field] = meta;
      }
      payProof = meta;
      const sources = new Set(resolved.members.map((item) => item.source));
      if (sources.has('register')) counts['pay_from_register'] = 1;
      if (sources.has('statute_file')) counts['pay_from_statute_file'] = 1;
      if (resolved.meta.second_source_url !== undefined) counts['pay_two_sources'] = 1;
      const row = conflictRow(office.source_key, 'pay_amount_cents', resolved, payText);
      if (row !== null) {
        counts['pay_conflict'] = 1;
        conflicts.push(row);
      }
    }
  }

  const authorityInput =
    office.state !== undefined
      ? {
          state: office.state,
          jurisdiction_kind: office.jurisdiction_kind,
          office_type_id: office.office_type_id,
          special_district_function: office.special_district_function,
          unit_name: office.unit_name,
          population: office.population,
          placeholder: office.placeholder,
        }
      : null;
  const evidenceMatch = selectEvidenceForOfficeSlug(inputs.evidenceTables, office.source_key);
  const structuredAuthority =
    authorityInput !== null && (inputs.authorityRules?.length ?? 0) > 0
      ? findPayAuthorityStructuredPay(authorityInput, inputs.authorityRules ?? [], now)
      : null;

  // Step 1 precedence (exact/paid and unpaid-by-law first): supplement from verified official
  // pay evidence tables or official-text unpaid authority rules only when primary sources had none.
  if (columns.pay_kind === null && evidenceMatch.pay !== null) {
    const entry = evidenceMatch.pay;
    const isUnpaid = entry.form === 'unpaid_by_law';
    const statedKind: StatedPay['kind'] = isUnpaid
      ? 'none'
      : entry.period === 'meeting'
        ? 'per_meeting'
        : entry.period === 'day'
          ? 'stipend'
          : 'salary';
    const annual = annualCents(entry.amount_cents, entry.period);
    const proof = FieldMetaRowSchema.parse({
      source_url: entry.source_url,
      quote: formatEvidenceQuote(entry),
      confidence: 'medium',
      checked_at: now.toISOString(),
      rule_citation: entry.source,
    });
    columns.pay_kind = statedKind;
    columns.pay_amount_cents = entry.amount_cents;
    columns.pay_period = entry.period;
    columns.pay_annual_cents = annual;
    for (const field of PAY_FIELDS) {
      if (field === 'pay_annual_cents' && entry.period === 'day') continue;
      payMeta[field] = proof;
    }
    payProof = proof;
    if (isUnpaid) {
      counts['pay_from_statute_file'] = 1;
    } else {
      counts['pay_from_register'] = 1;
    }
  } else if (columns.pay_kind === null && structuredAuthority?.kind === 'unpaid') {
    columns.pay_kind = 'none';
    columns.pay_amount_cents = 0;
    columns.pay_period = 'year';
    columns.pay_annual_cents = 0;
    for (const field of PAY_FIELDS) {
      payMeta[field] = structuredAuthority.meta;
    }
    payProof = structuredAuthority.meta;
    counts['pay_from_statute_file'] = 1;
  }

  // The maximum: statute or multi-schedule county rule, never register pay.
  const maxItems: Item<StatedMax>[] = [
    ...(input.countyMax == null
      ? []
      : [
          {
            evidence: input.countyMax,
            stated: input.countyMax.value as StatedMax,
            source: 'county' as const,
          },
        ]),
    ...statute.flatMap((row) => {
      if (row.pay_max === null) return [];
      if (!maximumInForce(row.pay_max.source_url, now.toISOString().slice(0, 10))) return [];
      if (
        riIssues.has(row.pay_max.source_url) &&
        (row.state !== 'RI' ||
          office.jurisdiction_key !== 'state:RI' ||
          !office.template_key ||
          row.grounded.pay_max?.grounded !== true ||
          row.pay_max.period !== 'year' ||
          row.pay_max.annual_cap_cents !== row.pay_max.amount_cents ||
          row.pay_max.amount_cents !==
            riRate(
              row.pay_max.source_url,
              row.pay_max.quote,
              office.office_type_id,
              office.template_key,
              true,
            ))
      )
        return [];
      // Like a template-specific rate, a scoped ceiling requires a checked quote.
      // An unverified ceiling must not suppress actual pay in the comparison below.
      if (
        row.applies_to.template_key_pattern !== undefined &&
        row.grounded.pay_max?.grounded !== true
      )
        return [];
      if (row.pay_max.source_url === ARIZONA_JP_STATUTE) {
        const bounds = arizonaJpBounds(row, inputs.statute, now.toISOString().slice(0, 10));
        if (bounds === null || !row.grounded.pay_max) return [];
        const stated: StatedMax = {
          amount_cents: bounds.max_cents,
          period: row.pay_max.period,
          annual_cap_cents: bounds.max_cents,
        };
        const proof = {
          ...row.pay_max,
          citation: row.pay_max.citation + ', January 1, ' + bounds.year + ' column',
        };
        return [
          {
            evidence: markEvidence(
              { ...row.grounded.pay_max, checked_at: bounds.maxCheckedAt },
              stated,
              proof,
              now,
            ),
            stated,
            source: 'statute_file' as const,
          },
        ];
      }
      if (
        row.key === PA_FIRST_CLASS_COMMISSIONERS_45000_KEY &&
        row.pay_max.source_url === PA_FIRST_CLASS_COMMISSIONERS_URL
      ) {
        const capCents = paFirstClassCommissionersMaxCents(office.population);
        if (capCents === null) return [];
        const stated: StatedMax = {
          amount_cents: capCents,
          period: 'year',
          annual_cap_cents: capCents,
        };
        return [
          {
            evidence: markEvidence(row.grounded.pay_max, stated, row.pay_max, now),
            stated,
            source: 'statute_file' as const,
          },
        ];
      }
      const stated: StatedMax = {
        amount_cents: row.pay_max.amount_cents,
        period: row.pay_max.period,
        annual_cap_cents: row.pay_max.annual_cap_cents,
      };
      return [
        {
          evidence: markEvidence(row.grounded.pay_max, stated, row.pay_max, now),
          stated,
          source: 'statute_file' as const,
        },
      ];
    }),
  ];
  const max = resolveComposite('pay_max_cents', maxItems, (stated) => stated, now);
  let resolvedMaxMeta: FieldMetaRow | null = null;
  if (max !== null) {
    columns.pay_max_cents = max.stated.amount_cents;
    columns.pay_max_period = max.stated.period;
    columns.pay_max_annual_cents = maxAnnual(max.stated);
    // A shared limit can cover several kinds of boards. Keep the applicability
    // citation only if one verified statute supplied the selected proof.
    const [only] = max.members;
    const citation =
      max.members.length === 1 &&
      only?.evidence.kind === 'statute' &&
      only.evidence.source_url === max.meta.source_url &&
      only.evidence.quote === max.meta.quote
        ? only.evidence.rule_citation
        : null;
    const proof =
      citation && max.meta.rule_citation === undefined
        ? { ...max.meta, rule_citation: citation }
        : max.meta;
    for (const field of MAX_FIELDS) meta[field] = proof;
    resolvedMaxMeta = proof;
    counts['pay_max_known'] = 1;
    const row = conflictRow(office.source_key, 'pay_max_cents', max, (stated) =>
      String(stated.amount_cents),
    );
    if (row !== null) conflicts.push(row);
  } else if (evidenceMatch.max !== null) {
    const entry = evidenceMatch.max;
    const stated: StatedMax = {
      amount_cents: entry.amount_cents,
      period: entry.period,
      annual_cap_cents: entry.annual_limit_cents,
    };
    const proof = FieldMetaRowSchema.parse({
      source_url: entry.source_url,
      quote: formatEvidenceQuote(entry),
      confidence: 'medium',
      checked_at: now.toISOString(),
      rule_citation: entry.source,
    });
    columns.pay_max_cents = stated.amount_cents;
    columns.pay_max_period = stated.period;
    columns.pay_max_annual_cents = maxAnnual(stated);
    for (const field of MAX_FIELDS) meta[field] = proof;
    resolvedMaxMeta = proof;
    counts['pay_max_known'] = 1;
  } else if (structuredAuthority?.kind === 'max') {
    columns.pay_max_cents = structuredAuthority.amount_cents;
    columns.pay_max_period = structuredAuthority.period;
    columns.pay_max_annual_cents = structuredAuthority.annual_cap_cents;
    for (const field of MAX_FIELDS) meta[field] = structuredAuthority.meta;
    resolvedMaxMeta = structuredAuthority.meta;
    counts['pay_max_known'] = 1;
  }

  // PIPE-plausibility: a pay above the maximum, like with like, is dropped.
  if (
    resolvedMaxMeta !== null &&
    payProof !== null &&
    columns.pay_amount_cents !== null &&
    columns.pay_period !== null &&
    columns.pay_max_cents !== null &&
    columns.pay_max_period !== null
  ) {
    const above = checkPayAgainstMaximum(
      {
        pay_amount_cents: columns.pay_amount_cents,
        pay_period: columns.pay_period,
        pay_annual_cents: columns.pay_annual_cents,
        source_url: payProof.source_url,
        quote: payProof.quote,
        checked_at: payProof.checked_at,
      },
      {
        pay_max_cents: columns.pay_max_cents,
        pay_max_period: columns.pay_max_period,
        pay_max_annual_cents: columns.pay_max_annual_cents,
        source_url: resolvedMaxMeta.source_url,
        checked_at: resolvedMaxMeta.checked_at,
      },
      office.source_key,
    );
    if (above !== null) {
      for (const field of PAY_FIELDS) {
        columns[field] = null;
      }
      payMeta = {};
      payProof = null;
      counts['pay_above_max'] = 1;
      counts['pay_from_register'] = 0;
      counts['pay_from_statute_file'] = 0;
      counts['pay_two_sources'] = 0;
      conflicts.push(above.conflict);
    }
  }

  // Step 3 precedence (floors/minimums loaded LAST: exact/paid > max > min).
  // BOfficeSchema requires a pay minimum's field_meta to carry both source_url and quote,
  // so only grounded statute quotes or verified official schedule proofs may populate pay_min_*.
  const minItems: Item<StatedMin>[] = statute.flatMap((row) => {
    const payMin = row.pay_min ?? null;
    if (payMin === null) return [];
    if (!maximumInForce(payMin.source_url, now.toISOString().slice(0, 10))) return [];
    if (row.grounded.pay_min?.grounded !== true) return [];
    if (payMin.source_url === ARIZONA_JP_STATUTE) {
      const bounds = arizonaJpBounds(row, inputs.statute, now.toISOString().slice(0, 10));
      if (bounds === null) return [];
      const stated: StatedMin = {
        amount_cents: bounds.min_cents,
        period: payMin.period,
        annual_floor_cents: bounds.min_cents,
      };
      const proof = {
        ...payMin,
        citation: payMin.citation + ', January 1, ' + bounds.year + ' column',
      };
      return [
        {
          evidence: markEvidence(
            { ...row.grounded.pay_min, checked_at: bounds.minCheckedAt },
            stated,
            proof,
            now,
          ),
          stated,
          source: 'statute_file' as const,
        },
      ];
    }
    const stated: StatedMin = {
      amount_cents: payMin.amount_cents,
      period: payMin.period,
      annual_floor_cents: payMin.annual_floor_cents,
    };
    return [
      {
        evidence: markEvidence(row.grounded.pay_min, stated, payMin, now),
        stated,
        source: 'statute_file' as const,
      },
    ];
  });
  const min = resolveComposite('pay_min_cents', minItems, (stated) => stated, now);
  let candidateMin: { readonly stated: StatedMin; readonly meta: FieldMetaRow } | null = null;
  if (min !== null && min.meta.source_url !== null && min.meta.quote !== null) {
    const [onlyMin] = min.members;
    const citation =
      min.members.length === 1 &&
      onlyMin?.evidence.kind === 'statute' &&
      onlyMin.evidence.source_url === min.meta.source_url &&
      onlyMin.evidence.quote === min.meta.quote
        ? onlyMin.evidence.rule_citation
        : null;
    const proof =
      citation && min.meta.rule_citation === undefined
        ? { ...min.meta, rule_citation: citation }
        : min.meta;
    candidateMin = { stated: min.stated, meta: proof };
    const row = conflictRow(office.source_key, 'pay_min_cents', min, (stated) =>
      String(stated.amount_cents),
    );
    if (row !== null) conflicts.push(row);
  } else if (evidenceMatch.min !== null) {
    const entry = evidenceMatch.min;
    const stated: StatedMin = {
      amount_cents: entry.amount_cents,
      period: entry.period,
      annual_floor_cents: entry.annual_limit_cents,
    };
    candidateMin = {
      stated,
      meta: FieldMetaRowSchema.parse({
        source_url: entry.source_url,
        quote: formatEvidenceQuote(entry),
        confidence: 'medium',
        checked_at: now.toISOString(),
        rule_citation: entry.source,
      }),
    };
  } else if (structuredAuthority?.kind === 'min') {
    candidateMin = {
      stated: {
        amount_cents: structuredAuthority.amount_cents,
        period: structuredAuthority.period,
        annual_floor_cents: structuredAuthority.annual_floor_cents,
      },
      meta: structuredAuthority.meta,
    };
  } else {
    const recurringFloor =
      tnCountyMinimumPay(office, now) ??
      sdCountyMinimumPay(office, now) ??
      moCountyBasePay(office, now);
    if (recurringFloor !== null) {
      candidateMin = {
        stated: {
          amount_cents: recurringFloor.amount_cents,
          period: recurringFloor.period,
          annual_floor_cents: recurringFloor.annual_floor_cents,
        },
        meta: recurringFloor.meta,
      };
    }
  }

  let resolvedMinMeta: FieldMetaRow | null = null;
  if (candidateMin !== null) {
    const floorAnnual = minAnnual(candidateMin.stated);
    const exceedsMax =
      columns.pay_max_cents !== null &&
      ((floorAnnual !== null &&
        columns.pay_max_annual_cents !== null &&
        floorAnnual > columns.pay_max_annual_cents) ||
        (columns.pay_max_period === candidateMin.stated.period &&
          candidateMin.stated.amount_cents > columns.pay_max_cents));
    if (!exceedsMax) {
      columns.pay_min_cents = candidateMin.stated.amount_cents;
      columns.pay_min_period = candidateMin.stated.period;
      columns.pay_min_annual_cents = floorAnnual;
      for (const field of MIN_FIELDS) meta[field] = candidateMin.meta;
      resolvedMinMeta = candidateMin.meta;
      counts['pay_min_known'] = 1;
    }
  }

  // Floors are loaded last: real paid/exact pay sitting below a statutory floor is NEVER dropped.
  // Record the discrepancy as a conflict row and counter while preserving the observed pay.
  if (
    resolvedMinMeta !== null &&
    payProof !== null &&
    columns.pay_amount_cents !== null &&
    columns.pay_period !== null &&
    columns.pay_min_cents !== undefined &&
    columns.pay_min_cents !== null &&
    columns.pay_min_period !== undefined &&
    columns.pay_min_period !== null
  ) {
    const below = checkPayAgainstMinimum(
      {
        pay_amount_cents: columns.pay_amount_cents,
        pay_period: columns.pay_period,
        pay_annual_cents: columns.pay_annual_cents,
        source_url: payProof.source_url,
        quote: payProof.quote,
        checked_at: payProof.checked_at,
      },
      {
        pay_min_cents: columns.pay_min_cents,
        pay_min_period: columns.pay_min_period,
        pay_min_annual_cents: columns.pay_min_annual_cents ?? null,
        source_url: resolvedMinMeta.source_url,
        checked_at: resolvedMinMeta.checked_at,
      },
      office.source_key,
    );
    if (below !== null) {
      counts['pay_below_min'] = 1;
      conflicts.push(below.conflict);
    }
  }

  // Benefits: the full list, only from a source that knows both parts (ruling R4).
  const benefitItems: Item<Benefit[]>[] = [];
  const templateBenefits = input.templateBenefits ?? null;
  if (templateBenefits !== null) {
    benefitItems.push({
      evidence: templateBenefits,
      stated: templateBenefits.value as Benefit[],
      source: 'template',
    });
  }
  for (const row of statute) {
    const health = row.benefits?.health ?? null;
    const retirement = row.benefits?.retirement ?? null;
    if (health === null || retirement === null) {
      if (health !== null || retirement !== null) counts['benefits_partial'] = 1;
      continue;
    }
    const stated = sortedBenefits([
      ...(health.value ? (['health'] as const) : []),
      ...(retirement.value ? (['retirement'] as const) : []),
    ]);
    const healthMark = row.grounded['benefits.health'];
    const retirementMark = row.grounded['benefits.retirement'];
    const both = healthMark?.grounded === true && retirementMark?.grounded === true;
    const checkedAt = older(healthMark?.checked_at, retirementMark?.checked_at);
    const combinedCitation =
      health.citation === retirement.citation
        ? health.citation
        : `${health.citation}; ${retirement.citation}`;
    benefitItems.push({
      evidence: {
        kind: both ? 'statute' : 'template_default',
        value: stated,
        source_url: health.source_url,
        quote: health.quote,
        rule_citation: combinedCitation,
        checked_at: checkedAt ?? now.toISOString(),
      },
      stated,
      source: 'statute_file',
    });
  }
  for (const row of register) {
    if (row.benefits !== null) {
      const stated = sortedBenefits([
        ...(row.benefits.health ? (['health'] as const) : []),
        ...(row.benefits.retirement ? (['retirement'] as const) : []),
      ]);
      benefitItems.push({
        evidence: {
          kind: 'dataset',
          value: stated,
          source_url: row.source_url,
          quote: row.quote,
          rule_citation: null,
          checked_at: row.checked_at,
        },
        stated,
        source: 'register',
      });
    }
  }
  const onlyBenefits = benefitItems.length === 1 ? benefitItems[0] : undefined;
  if (onlyBenefits?.source === 'template') {
    columns.benefits = onlyBenefits.stated;
    meta['benefits'] = citedMetaOf(onlyBenefits.evidence);
  } else {
    const benefits = resolveComposite('benefits', benefitItems, sortedBenefits, now);
    if (benefits !== null) {
      columns.benefits = sortedBenefits(benefits.stated);
      const [onlyBenefit] = benefits.members;
      const citation =
        benefits.members.length === 1 &&
        onlyBenefit?.source === 'statute_file' &&
        onlyBenefit.evidence.source_url === benefits.meta.source_url &&
        onlyBenefit.evidence.quote === benefits.meta.quote
          ? onlyBenefit.evidence.rule_citation
          : null;
      meta['benefits'] =
        citation && benefits.meta.rule_citation === undefined
          ? { ...benefits.meta, rule_citation: citation }
          : benefits.meta;
      const row = conflictRow(office.source_key, 'benefits', benefits, benefitsText);
      if (row !== null) conflicts.push(row);
    }
  }
  if (columns.benefits !== null) counts['benefits_known'] = 1;

  // Full-time and weekly hours: statute only; hours are never derived from full-time.
  const fullTime = resolveComposite(
    'full_time',
    statute.flatMap((row) =>
      row.full_time === null ||
      (row.applies_to.template_key_pattern !== undefined &&
        row.grounded.full_time?.grounded !== true)
        ? []
        : [
            {
              evidence: markEvidence(
                row.grounded.full_time,
                row.full_time.value,
                row.full_time,
                now,
              ),
              stated: row.full_time.value,
              source: 'statute_file' as const,
            },
          ],
    ),
    (stated) => stated,
    now,
  );
  if (fullTime !== null) {
    columns.full_time = fullTime.stated;
    meta['full_time'] = fullTime.meta;
    counts['full_time_known'] = 1;
    const row = conflictRow(office.source_key, 'full_time', fullTime, String);
    if (row !== null) conflicts.push(row);
  } else {
    // Third source after statute and template: Census Public Employment & Payroll part-time mark.
    const employmentMark = employmentPartTimeMark(office, inputs.employment);
    if (employmentMark !== null) {
      columns.full_time = false;
      meta['full_time'] = employmentMark.meta;
      counts['full_time_known'] = 1;
    }
  }
  const hours = resolveComposite(
    'hours_per_week',
    statute.flatMap((row) =>
      row.hours_per_week === null
        ? []
        : [
            {
              evidence: markEvidence(
                row.grounded.hours_per_week,
                row.hours_per_week.value,
                row.hours_per_week,
                now,
              ),
              stated: row.hours_per_week.value,
              source: 'statute_file' as const,
            },
          ],
    ),
    (stated) => stated,
    now,
  );
  if (hours !== null) {
    columns.hours_per_week = hours.stated;
    meta['hours_per_week'] = hours.meta;
    counts['hours_known'] = 1;
    const row = conflictRow(office.source_key, 'hours_per_week', hours, String);
    if (row !== null) conflicts.push(row);
  }

  // A variable schedule is evidence only. It cannot supply a flat
  // office value, a cap, a historical register row or a filing input.
  const schedule =
    statute[0]?.service_schedule &&
    input.template.length === 0 &&
    !input.county &&
    !register.some((r) => r.pay !== null)
      ? verifiedServiceSchedule(office, statute, now)
      : null;
  if (schedule) counts['service_schedule_verified'] = 1;
  return {
    ...(schedule ? { serviceSchedule: schedule } : {}),
    columns,
    years: registerPayYears(inputs.register, office),
    meta: { ...payMeta, ...meta },
    conflicts,
    counts,
  };
}

/**
 * Resolves a verified statutory `pay_set_by` fallback from `authority-rules.yaml`, falling back
 * to live `law-rules.yaml` entries when no authority rule applies.
 */
export function resolvePaySetByFallback(
  office: {
    readonly state: string;
    readonly jurisdiction_kind: string;
    readonly office_type_id: string;
    readonly special_district_function: string | null;
    readonly unit_name?: string | null;
    readonly population: number | null;
    readonly placeholder: boolean;
  },
  inputs: PayInputs,
  now: Date,
): { readonly set_by: NonNullable<BOffice['pay_set_by']>; readonly meta: FieldMetaRow } | null {
  const fromAuthority = findPayAuthorityFallback(office, inputs.authorityRules ?? [], now);
  if (fromAuthority !== null) {
    return { set_by: fromAuthority.set_by, meta: fromAuthority.meta };
  }
  const fromLaw = resolvePayLawAuthorityFallback(inputs.lawRules ?? [], office, now);
  if (fromLaw !== null) {
    return { set_by: fromLaw.set_by, meta: fromLaw.meta };
  }
  return null;
}

/**
 * Re-joins pay onto non-placeholder offices that graduated out of placeholder status after step 2
 * (for example via hydrated charters or verified board sizes) and therefore dropped their pay
 * during initial expansion. Never modifies placeholder offices or offices that already hold pay.
 */
export function attachGraduatedPay(input: {
  readonly state: string;
  readonly offices: readonly BOffice[];
  readonly units: ReadonlyMap<
    string,
    {
      readonly kind: string;
      readonly name: string;
      readonly population: number | null;
      readonly functionName: string | null;
    }
  >;
  readonly pay: PayInputs;
  readonly now: Date;
}): {
  readonly offices: readonly BOffice[];
  readonly payYears: readonly BOfficePayYear[];
  readonly conflicts: readonly ConflictRow[];
  readonly counts: Readonly<Record<string, number>>;
  readonly graduatedWithPay: number;
} {
  const counts: Record<string, number> = Object.fromEntries(PAY_COUNTS.map((name) => [name, 0]));
  const conflicts: ConflictRow[] = [];
  const payYears: BOfficePayYear[] = [];
  let graduatedWithPay = 0;

  const updated = input.offices.map((office) => {
    if (office.placeholder) return office;
    const alreadyHasPay =
      office.pay_kind !== null ||
      office.pay_max_cents !== null ||
      (office.pay_min_cents ?? null) !== null ||
      (office.pay_set_by ?? null) !== null;
    if (alreadyHasPay) return office;

    const unit = input.units.get(office.jurisdiction_key);
    if (unit === undefined) return office;

    const result = officePay({
      office: {
        state: input.state,
        source_key: office.slug,
        seats: office.seats,
        seat_count_known: office.seat_count_known ?? true,
        body_size: office.body_size,
        jurisdiction_key: office.jurisdiction_key,
        jurisdiction_kind: unit.kind,
        special_district_function: unit.functionName,
        unit_name: unit.name,
        population: unit.population,
        office_type_id: office.office_type_id,
        title: office.title,
        placeholder: false,
      },
      template: [],
      county: null,
      inputs: input.pay,
      now: input.now,
    });

    const fallbackSetBy =
      result.columns.pay_kind === null
        ? resolvePaySetByFallback(
            {
              state: input.state,
              jurisdiction_kind: unit.kind,
              office_type_id: office.office_type_id,
              special_district_function: unit.functionName,
              unit_name: unit.name,
              population: unit.population,
              placeholder: false,
            },
            input.pay,
            input.now,
          )
        : null;

    const gainedPay =
      result.columns.pay_kind !== null ||
      result.columns.pay_max_cents !== null ||
      (result.columns.pay_min_cents ?? null) !== null ||
      fallbackSetBy !== null;

    if (!gainedPay && result.years.length === 0) {
      return office;
    }

    if (gainedPay) graduatedWithPay += 1;
    conflicts.push(...result.conflicts);
    for (const [name, value] of Object.entries(result.counts)) {
      counts[name] = (counts[name] ?? 0) + value;
    }
    if (result.years.length > 0) {
      payYears.push(...officePayYearRows(office.slug, result.years));
    }

    const fieldMeta: Record<string, FieldMetaRow> = { ...office.field_meta, ...result.meta };
    if (result.columns.benefits === null) {
      delete fieldMeta['benefits'];
    }
    if (fallbackSetBy !== null) {
      fieldMeta['pay_set_by'] = fallbackSetBy.meta;
    }

    return {
      ...office,
      ...result.columns,
      ...(fallbackSetBy === null ? {} : { pay_set_by: fallbackSetBy.set_by }),
      field_meta: fieldMeta,
    };
  });

  return { offices: updated, payYears, conflicts, counts, graduatedWithPay };
}
